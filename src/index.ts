import type { Env } from "./env";
import { apiError, json, redirect, text } from "./lib/http";
import { handleGameApi } from "./api/game";
import { handleRaidApi } from "./api/raid";
import { handleMetaApi } from "./api/meta";
export { RaidFeed } from "./objects/raid_feed";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/health") return text("Game is running!");
      if (url.pathname === "/api/game/version") {
        return json({ ok: true, version: env.CF_VERSION_METADATA?.id || "dev" });
      }
      if (url.pathname === "/" || url.pathname === "/game") return redirect(`/game/${url.search}`);
      if (url.pathname.startsWith("/api/")) {
        const res = (await handleGameApi(req, env, ctx)) || (await handleRaidApi(req, env)) || (await handleMetaApi(req, env));
        return res || apiError(404, "not_found");
      }
      return await env.ASSETS.fetch(req);
    } catch (err) {
      console.error("unhandled", err);
      return json({ ok: false, error: "internal" }, { status: 500 });
    }
  },

  // Daily retention: battle logs are 30-day audit data; analytics and shadow
  // combat transcripts are 90-day calibration data.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      env.DB.batch([
        env.DB.prepare("DELETE FROM game_battle_logs WHERE created_at < datetime('now', '-30 days')"),
        env.DB.prepare("DELETE FROM game_analytics_events WHERE datetime(created_at) < datetime('now', '-90 days')"),
        env.DB.prepare("DELETE FROM combat_runs WHERE datetime(created_at) < datetime('now', '-90 days')"),
        // Anti-replay rows are kept long enough for support/disputes, not forever.
        env.DB.prepare("DELETE FROM game_run_receipts WHERE created_at < datetime('now', '-180 days')"),
        env.DB.prepare("DELETE FROM game_run_reward_claims WHERE created_at < datetime('now', '-180 days')"),
        env.DB.prepare("DELETE FROM raid_daily WHERE updated_at < datetime('now', '-180 days')"),
        env.DB.prepare("DELETE FROM admin_log WHERE ts < datetime('now', '-365 days')"),
        env.DB.prepare("DELETE FROM game_run_locks WHERE expires_at < CAST(strftime('%s','now') AS INTEGER) * 1000"),
      ]).then(() => undefined).catch((err) => {
        console.error("retention failed:", err);
      }),
    );
  },
};
