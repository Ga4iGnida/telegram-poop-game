import type { Env } from "../env";
import { all, batch, run, stmt } from "../db/client";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState } from "./common";

const USER_TABLES = [
  "game_saves",
  "game_scores",
  "player_achievements",
  "player_allies",
  "player_cards",
  "player_daily_shop",
  "player_decks",
  "player_gacha_pity",
  "player_meta",
  "player_talents",
  "raid_daily",
  "raid_participants",
  "raid_solo_runs",
  "game_run_receipts",
  "game_run_reward_claims",
  "game_battle_logs",
  "game_battle_results",
  "game_battle_actions",
  "game_battles",
  "game_analytics_events",
  "combat_runs",
  "combat_tickets",
  "game_run_locks",
  "game_shop_purchases",
  "game_endless_runs",
  "game_endless_nodes",
  "game_endless_events",
  "player_relations",
  "player_campaign_progress",
  "player_monetization",
  "promo_redemptions",
  "content_flags",
] as const;

// Financial ledger rows are kept after account deletion for accounting and
// dispute handling. They are exported to the user, and deletion only removes
// the personal identifier (user_id) instead of the accounting record itself.
const RETAINED_PAYMENT_TABLES = ["game_payment_orders"] as const;
const EXPORT_TABLES = [...USER_TABLES, ...RETAINED_PAYMENT_TABLES] as const;

async function privacyUser(req: Request, env: Env, body: Record<string, any> | null): Promise<{ uid: number; username: string } | Response> {
  const url = new URL(req.url);
  const user = await gameUser(env, extractToken(req, url, body?.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  return { uid: user.uid, username: user.username };
}

export async function handlePrivacyApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  if (p !== "/api/game/privacy/export" && p !== "/api/game/privacy/delete") return null;

  if (req.method === "GET" && p === "/api/game/privacy/export") {
    const user = await privacyUser(req, env, null);
    if (user instanceof Response) return user;
    if (!allowRate(`${user.uid}:privacy_export`, 3, 60_000)) return apiError(429, "rate_limited");

    const tables: Record<string, unknown[]> = {};
    for (const table of EXPORT_TABLES) {
      tables[table] = await all<Record<string, unknown>>(
        env,
        `SELECT * FROM ${table} WHERE user_id = ? LIMIT 5000`,
        user.uid,
      );
    }
    return json({
      ok: true,
      exported_at: new Date().toISOString(),
      user_id: user.uid,
      note: "В экспорт входят игровые данные. Сообщения и настройки чатов бота хранятся отдельно.",
      tables,
    });
  }

  if (req.method === "POST" && p === "/api/game/privacy/delete") {
    const parsed = await readJson<Record<string, any>>(req, 4096);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const user = await privacyUser(req, env, body);
    if (user instanceof Response) return user;
    if (!allowRate(`${user.uid}:privacy_delete`, 2, 60_000)) return apiError(429, "rate_limited");
    if (String(body.confirm || "") !== "DELETE") return apiError(400, "confirmation_required");

    const statements = [
      ...USER_TABLES.map((table) => stmt(env, `DELETE FROM ${table} WHERE user_id = ?`, user.uid)),
      ...RETAINED_PAYMENT_TABLES.map((table) => stmt(env, `UPDATE ${table} SET user_id = 0 WHERE user_id = ?`, user.uid)),
    ];
    // The payment ledger has no SQL foreign keys, so the batch is atomic as a whole.
    const results = await batch(env, statements);
    const deleted = results.reduce((sum, result) => sum + Number((result as any)?.meta?.changes || 0), 0);
    await run(env, "DELETE FROM game_run_locks WHERE user_id = ?", user.uid);
    return json({
      ok: true,
      deleted_rows: deleted,
      note: "Игровой профиль удалён. Новый профиль создастся при следующем входе.",
    });
  }

  return null;
}
