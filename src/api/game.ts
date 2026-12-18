import type { Env } from "../env";
import { all, jparse, run } from "../db/client";
import { getDmBlockedUids, getGameOverrides, isAdmin } from "../db/settings";
import { getGameDeck, getGameLeaderboard, getGameLeaderboardMeta, getEndlessLeaderboard, getPlayerGameStats, getGameRun } from "../db/scores";
import { getRaidEvent, getRaidLeaderboard, getRaidParticipant, getRaidTop3Ids } from "../db/raid";
import { getOrCreateMetaProfile, getTalentsState, getPlayerAllies, getPlayerAchievements, enrichLeaderboardDifficulty, ensureDailyQuests, ensureWeeklyQuests } from "../db/meta";
import { getPlayerRelations } from "../db/relations";
import { getPlayerCards, getDailyShop, getPityStates } from "../db/shop";
import { getCampaignProgress } from "../db/campaign";
import { getMonetizationState } from "../db/monetization";
import { buildGameConfig } from "../game/config";
import {
  handleEndlessChoose,
  handleEndlessComplete,
  handleEndlessStart,
  handleEndlessState,
  handleEndlessTrader,
} from "./endless";
import { apiError, json } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { getBotUsername } from "../lib/telegram";
import { extractToken, jsonWithSerializedField, maintenanceState, resolveEventId, sessionPayload } from "./common";
import { handleAdminLeaderboardHide, handleLeaderboard } from "./leaderboard";
import { handleAdminAnalytics, handleAnalytics, handleAnalyticsToday, handleCspReport } from "./analytics";
import { handleAuthLoginWidget, handleAuthTelegram, handleAvatar, handleDeck, handlePublicProfile, handleSave } from "./player";
import { handleRiskChoice } from "./risk";
import { handleRunStart } from "./run-start";
import { handleScore } from "./score";

const GAME_JSON_CACHE = new Map<string, string>();

// Cache validators must change with the body, not only with its length: a config edit
// that keeps the same byte count would otherwise leave clients on a stale ETag.
function configTag(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export async function getGameConfigJson(_env: Env, overrides: Record<string, any>, eventId: string): Promise<string> {
  const key = `${eventId}|${JSON.stringify(overrides || {})}`;
  const cached = GAME_JSON_CACHE.get(key);
  if (cached) return cached;
  const raw = JSON.stringify(buildGameConfig(overrides || {}, eventId));
  if (GAME_JSON_CACHE.size > 8) GAME_JSON_CACHE.clear();
  GAME_JSON_CACHE.set(key, raw);
  return raw;
}

export async function buildMetaBundle(env: Env, uid: number): Promise<Record<string, unknown>> {
  const profile = await getOrCreateMetaProfile(env, uid);
  const [talents, allies, cards, daily, pity, achievements, campaign, relations, monetization] = await Promise.all([
    getTalentsState(env, uid),
    getPlayerAllies(env, uid),
    getPlayerCards(env, uid),
    getDailyShop(env, uid),
    getPityStates(env, uid),
    getPlayerAchievements(env, uid),
    getCampaignProgress(env, uid, profile),
    getPlayerRelations(env, uid),
    getMonetizationState(env, uid),
  ]);
  return { profile, talents, allies, cards, daily_shop: daily, pity, achievements, daily_quests: ensureDailyQuests(profile.stats), weekly_quests: ensureWeeklyQuests(profile.stats), campaign, relations, monetization };
}

export async function handleGameConfig(req: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const payload = await sessionPayload(env, extractToken(req, url));
  const uid = payload ? Number(payload.uid || 0) || 0 : 0;
  const username = payload ? String(payload.un || "") : "";
  const displayName = payload ? String(payload.fn || "Р“РѕСЃС‚СЊ") : "Р“РѕСЃС‚СЊ";
  // Rate-limit before touching D1: the config payload is large and this path is public.
  const rateKey = uid ? `config:u:${uid}` : `config:ip:${req.headers.get("cf-connecting-ip") || "local"}`;
  if (!allowRate(rateKey, 60, 60_000)) return apiError(429, "rate_limited");

  const eventId = await resolveEventId(env, url.searchParams.get("event_id"));
  if (!eventId) return apiError(400, "bad_event");

  const overrides = await getGameOverrides(env);
  const maint = await maintenanceState(env, overrides);

  const [stats, lbMeta, savedRunRaw, deckRaw, raid, participant, raidLb, crowns, dmBlocked] = await Promise.all([
    uid ? getPlayerGameStats(env, uid) : Promise.resolve(null),
    getGameLeaderboardMeta(env, uid || null),
    uid ? getGameRun(env, uid) : Promise.resolve(null),
    uid ? getGameDeck(env, uid) : Promise.resolve(null),
    getRaidEvent(env, eventId),
    uid ? getRaidParticipant(env, eventId, uid, true, username, displayName) : Promise.resolve(null),
    getRaidLeaderboard(env, eventId, 50),
    // Crowns are shared by the story and Endless boards; compute them once.
    getRaidTop3Ids(env, eventId),
    uid ? getDmBlockedUids(env) : Promise.resolve(new Set<number>()),
  ]);
  const [leaderboard, endless] = await Promise.all([
    getGameLeaderboard(env, 50, eventId, crowns),
    getEndlessLeaderboard(env, 50, eventId, crowns),
  ]);

  const [meta, adminFlag, botUsername, enriched] = await Promise.all([
    uid ? buildMetaBundle(env, uid) : Promise.resolve(null),
    uid ? isAdmin(env, uid) : Promise.resolve(false),
    getBotUsername(env),
    enrichLeaderboardDifficulty(env, leaderboard),
  ]);

  const gameJson = await getGameConfigJson(env, overrides, eventId);
  const etag = `"cfg-${eventId}-${configTag(gameJson)}"`;
  const cacheHeaders = {
    ETag: etag,
    Vary: "Authorization",
    "Cache-Control": uid ? "private, no-store" : "public, max-age=60, s-maxage=60",
  };
  if (!uid && req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: cacheHeaders });
  }
  return jsonWithSerializedField(
    {
      ok: true,
      player: {
        user_id: uid || 0,
        username,
        display_name: displayName,
        authorized: Boolean(payload),
        is_admin: adminFlag,
        is_tester: Boolean(maint.settings.maintenance_testers?.some((t: any) => (t.uid && Number(t.uid) === uid) || (t.username && String(t.username).toLowerCase() === username.toLowerCase()))),
        dm_blocked: dmBlocked.has(uid),
        bot_username: botUsername,
        stats: stats || null,
      },
      saved_run: savedRunRaw ? jparse<Record<string, unknown> | null>(savedRunRaw, null) : null,
      custom_deck: deckRaw ? jparse<Record<string, unknown> | null>(deckRaw, null) : null,
      raid,
      raid_participant: participant,
      raid_leaderboard: raidLb,
      meta,
      leaderboard: enriched,
      endless_leaderboard: endless,
      total_players: lbMeta.total_players,
      player_rank: lbMeta.player_rank,
    },
    "game",
    gameJson,
    { headers: cacheHeaders },
  );
}


export async function handleGameApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;
  if (m === "POST" && p === "/api/game/csp-report") return handleCspReport(req, env);
  if (m === "POST" && p === "/api/game/analytics") return handleAnalytics(req, env);
  if (m === "GET" && p === "/api/game/analytics/today") return handleAnalyticsToday(req, env);
  if (m === "GET" && p === "/api/game/admin/analytics") return handleAdminAnalytics(req, env);
  if (m === "POST" && p === "/api/game/admin/leaderboard/hide") return handleAdminLeaderboardHide(req, env);
  if (m === "GET" && p === "/api/game/config") return handleGameConfig(req, env, ctx);
  if (m === "GET" && p === "/api/game/leaderboard") return handleLeaderboard(req, env);
  if (m === "POST" && p === "/api/game/run/risk") return handleRiskChoice(req, env);
  if (m === "POST" && p === "/api/game/run/start") return handleRunStart(req, env);
  if (m === "POST" && p === "/api/game/endless/start") return handleEndlessStart(req, env);
  if (m === "GET" && p === "/api/game/endless/state") return handleEndlessState(req, env);
  if (m === "POST" && p === "/api/game/endless/choose") return handleEndlessChoose(req, env);
  if (m === "POST" && p === "/api/game/endless/trader") return handleEndlessTrader(req, env);
  if (m === "POST" && p === "/api/game/endless/complete") return handleEndlessComplete(req, env);
  if (m === "POST" && p === "/api/game/score") return handleScore(req, env);
  if (m === "POST" && p === "/api/game/save") return handleSave(req, env);
  if (m === "POST" && p === "/api/game/deck") return handleDeck(req, env);
  if (m === "POST" && p === "/api/game/auth/telegram") return handleAuthTelegram(req, env);
  if (m === "POST" && p === "/api/game/auth/login-widget") return handleAuthLoginWidget(req, env);
  if (m === "GET" && p.startsWith("/api/game/profile/")) return handlePublicProfile(req, env);
  if (m === "GET" && p.startsWith("/api/game/avatar/")) return handleAvatar(req, env);
  return null;
}



