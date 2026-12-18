import type { Env } from "../env";
import { run } from "../db/client";
import { enrichLeaderboardDifficulty } from "../db/meta";
import { getRaidEvent, getRaidLeaderboard } from "../db/raid";
import { getEndlessLeaderboard, getGameLeaderboard, getGameLeaderboardMeta } from "../db/scores";
import { isAdmin } from "../db/settings";
import { apiError, json, readJson, safeInt } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, resolveEventId } from "./common";

// Leaderboard reads and the admin visibility toggle.

export async function handleLeaderboard(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!allowRate(`leaderboard:ip:${ip}`, 60, 10_000)) return apiError(429, "rate_limited");
  const eventId = await resolveEventId(env, url.searchParams.get("event_id"));
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, url));
  const [lbMeta, leaderboard, endless, raid, raidLb] = await Promise.all([
    getGameLeaderboardMeta(env, user?.uid || null),
    getGameLeaderboard(env, 50, eventId),
    getEndlessLeaderboard(env, 50, eventId),
    getRaidEvent(env, eventId),
    getRaidLeaderboard(env, eventId, 50),
  ]);
  return json({
    ok: true,
    leaderboard: await enrichLeaderboardDifficulty(env, leaderboard),
    endless_leaderboard: endless,
    raid,
    raid_leaderboard: raidLb,
    total_players: lbMeta.total_players,
    player_rank: lbMeta.player_rank,
  });
}

export async function handleAdminLeaderboardHide(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 4096);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), body.token));
  if (!user) return apiError(403, "unauthorized");
  if (!(await isAdmin(env, user.uid))) return apiError(403, "forbidden");
  const targetUid = safeInt(body.user_id, 0, Number.MAX_SAFE_INTEGER, 0);
  const targetUsername = String(body.username || "").trim().replace(/^@/, "").toLowerCase();
  const hidden = body.hidden === false || Number(body.hidden) === 0 ? 0 : 1;
  if (!targetUid && !targetUsername) return apiError(400, "bad_target");
  if (targetUid > 0) {
    await run(env, "UPDATE game_scores SET hidden_from_leaderboard = ? WHERE user_id = ?", hidden, targetUid);
  } else {
    await run(env, "UPDATE game_scores SET hidden_from_leaderboard = ? WHERE LOWER(username) = ?", hidden, targetUsername);
  }
  return json({ ok: true, hidden: Boolean(hidden) });
}
