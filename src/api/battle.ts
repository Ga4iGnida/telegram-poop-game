import type { Env } from "../env";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState } from "./common";
import { getActiveBattle, getBattle, submitBattleAction } from "../combat/battle";
import type { CombatAction } from "../combat/sim";

async function auth(req: Request, env: Env): Promise<{ uid: number; username: string } | Response> {
  const user = await gameUser(env, extractToken(req, new URL(req.url)));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) {
    return apiError(503, "maintenance");
  }
  if (!allowRate(`${user.uid}:battle`, 120, 10_000)) return apiError(429, "rate_limited");
  return { uid: user.uid, username: user.username };
}

function actionFromBody(raw: unknown): CombatAction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const type = String(row.type || "");
  if (type === "play") {
    const card = String(row.card || "").trim().slice(0, 64);
    if (!card) return null;
    const targetSummonId = typeof row.target_summon_id === "string" ? row.target_summon_id.trim().slice(0, 64) : "";
    return targetSummonId ? { type: "play", card, target_summon_id: targetSummonId } : { type: "play", card };
  }
  if (type === "ult") return { type: "ult" };
  if (type === "end") return { type: "end" };
  if (type === "ally") {
    const ally = String(row.ally || "").trim().slice(0, 32);
    const skill = String(row.skill || "").trim().slice(0, 64);
    return ally && skill ? { type: "ally", ally, skill } : null;
  }
  if (type === "swap") {
    const hero = String(row.hero || "").trim().slice(0, 32);
    return hero ? { type: "swap", hero } : null;
  }
  return null;
}

export async function handleBattleApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  if (req.method === "GET" && url.pathname === "/api/game/battle/active") {
    const user = await auth(req, env);
    if (user instanceof Response) return user;
    return json({ ok: true, battle: await getActiveBattle(env, user.uid) });
  }
  if (req.method === "GET" && url.pathname.startsWith("/api/game/battle/")) {
    const user = await auth(req, env);
    if (user instanceof Response) return user;
    const battleId = url.pathname.slice("/api/game/battle/".length).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 96);
    if (!battleId) return apiError(400, "bad_battle_id");
    const battle = await getBattle(env, user.uid, battleId, true);
    return battle ? json({ ok: true, battle }) : apiError(404, "battle_not_found");
  }
  if (req.method === "POST" && url.pathname === "/api/game/battle/action") {
    const parsed = await readJson<Record<string, unknown>>(req, 16384);
    if (!parsed.ok) return parsed.response;
    const user = await gameUser(env, extractToken(req, url, parsed.data.token));
    if (!user) return apiError(403, "unauthorized");
    const maint = await maintenanceState(env);
    if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) {
      return apiError(503, "maintenance");
    }
    if (!allowRate(`${user.uid}:battle_action`, 120, 10_000)) return apiError(429, "rate_limited");
    const battleId = String(parsed.data.battle_id || "").trim().slice(0, 96);
    const runId = String(parsed.data.run_id || "").trim().slice(0, 64);
    const actionId = String(parsed.data.action_id || "").trim().slice(0, 96);
    const expected = Math.trunc(Number(parsed.data.expected_state_version));
    const action = actionFromBody(parsed.data.action);
    if (!battleId || !runId || !actionId || !action || !Number.isFinite(expected) || expected < 0) {
      return apiError(400, "bad_action");
    }
    const result = await submitBattleAction(env, {
      userId: user.uid,
      battleId,
      runId,
      actionId,
      expectedVersion: expected,
      action,
    });
    if (result.ok !== true) {
      const error = String(result.error || "battle_action_failed");
      const status = error === "battle_not_found" ? 404
        : error === "stale_state" || error === "action_conflict" || error === "run_mismatch"
          || error === "battle_version_mismatch" ? 409
          : error === "battle_finished" ? 410
            : error === "rng_unavailable" || error === "too_many_actions" ? 503
              : 422;
      return json(result, { status });
    }
    return json(result);
  }
  return null;
}
