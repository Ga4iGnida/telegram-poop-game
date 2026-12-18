import type { Env } from "../env";
import { ANALYTICS_EVENTS, analyticsDay, getAnalyticsReport, getTodayAnalytics, recordAnalyticsEvent } from "../db/analytics";
import { all, first, jparse, run } from "../db/client";
import { getDmBlockedUids, getGameOverrides, isAdmin } from "../db/settings";
import { getGameDeck, getGameLeaderboard, getGameLeaderboardMeta, getEndlessLeaderboard, getPlayerGameStats, getGameRun, saveGameDeck, saveGameRun, clearGameRun, claimRunReward, saveBattleLog, acquireScoreLock, releaseScoreLock } from "../db/scores";
import { recordVerifiedBattle, getVerifiedBattleResult } from "../db/verified-scores";
import { getRaidEvent, getRaidLeaderboard, getRaidParticipant, getRaidTop3Ids } from "../db/raid";
import { getOrCreateMetaProfile, getTalentsState, awardRunRewards, markActCleared, unlockHeroesForAct, getPlayerAllies, getPlayerAchievements, getPublicPlayerProfile, enrichLeaderboardDifficulty, ensureDailyQuests, ensureWeeklyQuests } from "../db/meta";
import { getPlayerRelations } from "../db/relations";
import { getPlayerCards, getDailyShop, getPityStates } from "../db/shop";
import { getCampaignProgress, recordCampaignProgress } from "../db/campaign";
import { getMonetizationState } from "../db/monetization";
import { beginRiskPurchase, claimRiskToken, completeRiskPurchase, getRiskResult, type RiskResult } from "../db/risk";
import { baseGameConfig, buildGameConfig } from "../game/config";
import { actForStage, finalCampaignStage, firstStageOfAct } from "../game/campaign";
import { LEGACY_POLICY } from "../game/features";
import { issueCombatTicket } from "../combat/protocol";
import { getActiveBattle, getFinishedBattleOutcome, startBattle } from "../combat/battle";
import { evaluateCombatShadow, type CombatShadowResult } from "../combat/shadow";
import { applyRunCombatState, bindEndlessBattle, claimEndlessBattle, completeEndlessBattle, endlessWaveFor, getEndlessRoute, releaseEndlessBattleClaim, startEndlessRoute, type RunCombatState } from "../combat/endless";
import {
  getEndlessNodeForBattle,
  handleEndlessChoose,
  handleEndlessComplete,
  handleEndlessStart,
  handleEndlessState,
  handleEndlessTrader,
} from "./endless";
import { apiError, json, readJson, safeInt } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { getBotUsername, tgApi, downloadTelegramFile } from "../lib/telegram";
import { signGameToken } from "../lib/token";
import { verifyLoginWidget, verifyWebAppInitData } from "../lib/telegram-auth";
import { extractToken, gameUser, hasMaintenanceAccess, jsonWithSerializedField, maintenanceState, resolveEventId, sessionPayload } from "./common";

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

function emptyStats(user: { uid: number; username: string; displayName: string }): Record<string, any> {
  return {
    user_id: user.uid,
    username: user.username,
    display_name: user.displayName,
    best_score: 0,
    max_stage: 0,
    wins_count: 0,
    best_turns: null,
    total_runs: 0,
    total_damage: 0,
    endless_best_score: 0,
    endless_best_wave: 0,
    act1_best_score: 0,
    act1_best_difficulty: 0,
    act1_max_stage: 0,
    act2_best_score: 0,
    act2_best_difficulty: 0,
    act2_max_stage: 0,
    leaderboard_score: 0,
    verified_battles: 0,
    verified_damage: 0,
    verified_score: 0,
    verified_max_stage: 0,
    verified_endless_score: 0,
    verified_endless_wave: 0,
    verification_status: "legacy",
  };
}

function applyHardmodeScore(score: number, tier: number): number {
  const t = Math.max(0, Math.min(10, Math.trunc(tier || 0)));
  return Math.max(0, Math.round(Math.max(0, Math.trunc(score)) * Math.round((1 + 0.3 * t) * 10000) / 10000));
}

function unlockedHardmodeTier(stats: Record<string, any> | null | undefined): number {
  const best = Number(stats?.hardmode_best_tier ?? -1);
  if (stats?.act2_cleared || stats?.act5_cleared) return Math.min(5, Math.max(1, best + 1));
  return best >= 0 ? Math.min(5, Math.max(0, best + 1)) : 0;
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
  const displayName = payload ? String(payload.fn || "Гость") : "Гость";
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

interface CombatLogCounters {
  s: number;
  u: number;
  k: number;
}

function sanitizeCombatLog(
  raw: unknown,
  battleTurns: number,
  battleDamage: number,
): { log: Array<Record<string, number>>; counters: CombatLogCounters | null } | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const turnLimit = Math.min(9999, Math.max(1, battleTurns));
  if (raw.length > Math.min(320, turnLimit + 1)) return null;
  // The log covers the current battle, possibly resumed mid-fight: size the
  // expected window from the first logged turn, not from turn 1.
  const firstT = Number((raw[0] as any)?.t);
  if (!Number.isInteger(firstT)) return null;
  const window = Math.max(1, turnLimit - firstT + 1);
  if (raw.length < Math.min(window, 5)) return null;
  const out: Array<Record<string, number>> = [];
  const total = { s: 0, u: 0, k: 0 };
  let hasCounters = false;
  let sum = 0;
  let lastT = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    const t = Number(row.t);
    const d = Number(row.d);
    const hp = Number(row.hp);
    const e = Number(row.e);
    if (![t, d, hp, e].every((n) => Number.isFinite(n) && Number.isInteger(n))) return null;
    if (t < 1 || t > turnLimit || t < lastT || d < 0 || d > 50000 || hp < 0 || hp > 99999 || e < 0 || e > 99) return null;
    lastT = t;
    sum += d;
    const clean: Record<string, number> = { t, d, hp, e };
    // Optional per-turn counters: synergy triggers (s), summons (u), kent kills (k).
    for (const [key, max] of [["s", 20], ["u", 20], ["k", 5]] as const) {
      if (row[key] === undefined || row[key] === null) continue;
      const n = Number(row[key]);
      if (!Number.isInteger(n) || n < 0 || n > max) return null;
      clean[key] = n;
      total[key] += n;
      hasCounters = true;
    }
    out.push(clean);
  }
  if (sum !== battleDamage) return null;
  // Summons are cards, so a turn can legitimately spawn more than one.
  if (total.s > turnLimit * 2 || total.u > turnLimit * 2 || total.k > turnLimit) return null;
  return { log: out, counters: hasCounters ? total : null };
}

/** Server-authoritative "second wind" choice. The client only chooses whether
 * to spend HP; the deduction, one-shot token and buff are written here. */
export async function handleRiskChoice(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), body.token));
  if (!user) return apiError(403, "unauthorized");
  if (!allowRate(`${user.uid}:risk`, 10, 60_000)) return apiError(429, "rate_limited");

  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const purchaseId = String(body.purchase_id || crypto.randomUUID()).trim().slice(0, 64);
  if (!purchaseId) return apiError(400, "bad_purchase_id");

  const saved = await getRiskResult(env, user.uid, purchaseId);
  if (saved?.status === "completed" && saved.result) {
    const r = saved.result;
    return json({ ok: true, purchase_id: r.purchase_id, token: r.purchase_id, run_id: r.run_id, mode: r.mode, hp: r.hp, buff: r.buff });
  }

  const saveRaw = await getGameRun(env, user.uid);
  const save = jparse<Record<string, any> | null>(saveRaw, null);
  const endlessRoute = await getEndlessRoute(env, user.uid, runId);
  if (endlessRoute && (!save || String(save.mode || "") === "endless" || save.endlessServer)) {
    if (endlessRoute.status !== "active") return apiError(400, "risk_run_inactive");
    if (endlessRoute.active_battle_id) return apiError(409, "risk_in_battle");
    const hpBefore = Math.trunc(Number(endlessRoute.hero_hp));
    if (!Number.isFinite(hpBefore) || hpBefore <= 10) return apiError(400, "risk_hp_too_low");
    const combat = jparse<Record<string, any>>(endlessRoute.combat_state_json, {});
    if (combat.risk_buff && String(combat.risk_buff.token || "") !== purchaseId) {
      return apiError(409, "risk_already_active");
    }
    let hp = hpBefore;
    if (String(combat.risk_buff?.token || "") !== purchaseId) {
      hp = hpBefore - 10;
      const nextCombat = { ...combat, risk_buff: { pct: 0.15, turns: 2, token: purchaseId } };
      const changed = await run(
        env,
        `UPDATE game_endless_runs
            SET hero_hp = ?, combat_state_json = ?, state_version = state_version + 1,
                updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND run_id = ? AND status = 'active'
            AND active_battle_id IS NULL AND hero_hp = ?`,
        hp,
        JSON.stringify(nextCombat),
        user.uid,
        runId,
        hpBefore,
      );
      if (!changed) {
        const latest = await getEndlessRoute(env, user.uid, runId);
        const latestCombat = jparse<Record<string, any>>(latest?.combat_state_json, {});
        if (!latest || String(latestCombat.risk_buff?.token || "") !== purchaseId) {
          return apiError(409, "risk_state_conflict");
        }
        hp = Math.trunc(Number(latest.hero_hp) || hp);
      }
    }
    const result: RiskResult = {
      purchase_id: purchaseId,
      run_id: runId,
      mode: "endless",
      hp,
      buff: { pct: 0.15, turns: 2 },
    };
    await beginRiskPurchase(env, user.uid, purchaseId, runId);
    await completeRiskPurchase(env, user.uid, result);
    return json({ ok: true, token: purchaseId, ...result });
  }

  if (!save || String(save.runId || save.run_id || "") !== runId) {
    return apiError(400, "risk_no_active_run");
  }
  if (String(save.mode || "story") === "raid" || save.raid) return apiError(400, "risk_not_raid");
  const hero = save.hero && typeof save.hero === "object" ? save.hero as Record<string, any> : null;
  if (!hero) return apiError(400, "risk_no_hero");
  const hpBefore = Math.trunc(Number(hero.hp));
  if (!Number.isFinite(hpBefore) || hpBefore <= 10) return apiError(400, "risk_hp_too_low");
  if (String(save.riskPurchaseId || "") !== purchaseId
    && (save.riskDmgBuff || Number(hero.heroDmgBuffTurns) > 0)) {
    return apiError(409, "risk_already_active");
  }

  let hp = hpBefore;
  if (String(save.riskPurchaseId || "") !== purchaseId) {
    hp = hpBefore - 10;
    const next = {
      ...save,
      hero: { ...hero, hp },
      riskDmgBuff: { pct: 0.15, turns: 2, token: purchaseId },
      riskPurchaseId: purchaseId,
    };
    const changed = await run(
      env,
      `UPDATE game_saves SET save_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND save_json = ?`,
      JSON.stringify(next),
      user.uid,
      saveRaw,
    );
    if (!changed) {
      const latestRaw = await getGameRun(env, user.uid);
      const latest = jparse<Record<string, any> | null>(latestRaw, null);
      if (!latest || String(latest.riskPurchaseId || "") !== purchaseId) {
        return apiError(409, "risk_state_conflict");
      }
      hp = Math.trunc(Number(latest.hero?.hp) || hp);
    }
  }

  const result: RiskResult = {
    purchase_id: purchaseId,
    run_id: runId,
    mode: "story",
    hp,
    buff: { pct: 0.15, turns: 2 },
  };
  await beginRiskPurchase(env, user.uid, purchaseId, runId);
  await completeRiskPurchase(env, user.uid, result);
  return json({ ok: true, token: purchaseId, ...result });
}

export async function handleRunStart(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 32768);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), body.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:run-start`, 30, 60_000)) return apiError(429, "rate_limited");

  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const mode = String(body.mode || "story");
  const finalStage = finalCampaignStage() || 12;
  const act2Start = firstStageOfAct(2) || 9;
  const maxStage = mode === "endless" ? 9999 : finalStage;
  const stage = safeInt(body.stage, 0, maxStage, 0);
  const difficulty = safeInt(body.difficulty, 0, 10, 0);
  const wave = safeInt(body.wave_index, 0, 3, 0);
  let endlessWave = safeInt(body.endless_wave, 0, 9999, 0);
  const endlessRouteNode = mode === "endless"
    ? await getEndlessNodeForBattle(env, user.uid, runId)
    : null;
  let endlessRun = mode === "endless" ? await getEndlessRoute(env, user.uid, runId) : null;
  if (endlessRun && !String(endlessRun.deck_json || "").match(/\[\s*"/)) {
    // Legacy active runs predate the canonical snapshot. Hydrate before combat
    // so they cannot fall back to a client-supplied deck or relic list.
    await startEndlessRoute(env, {
      userId: user.uid,
      runId,
      hero: endlessRun.hero,
      heroHp: endlessRun.hero_hp,
      heroMaxHp: endlessRun.hero_max_hp,
    });
    endlessRun = await getEndlessRoute(env, user.uid, runId);
  }
  const hero = String(body.hero_id || "tanya").trim().slice(0, 32);
  const heroes = (baseGameConfig().heroes || {}) as Record<string, unknown>;
  if ((mode !== "story" && mode !== "endless" && mode !== "raid") || stage < 1 || stage > maxStage || !heroes[hero]) {
    return apiError(400, "out_of_scope");
  }
  // Hardmode has its own progression gate; endless and raid never carry a hardmode tier.
  if ((mode === "endless" || mode === "raid") && difficulty !== 0) return apiError(400, "out_of_scope");
  const runProfile = await getOrCreateMetaProfile(env, user.uid);
  if (mode === "story" && difficulty > 0 && difficulty > unlockedHardmodeTier(runProfile.stats)) {
    return apiError(400, "hardmode_locked");
  }
  const specialGate = Boolean(
    body.setup && typeof body.setup === "object" && !Array.isArray(body.setup)
    && (((body.setup as any).act_id && String((body.setup as any).act_id) !== "act1" && String((body.setup as any).act_id) !== "1")
      || (body.setup as any).secret_boss_id),
  );
  if (mode === "story" && specialGate) {
    const reqAct = String((body.setup as any)?.act_id || "");
    const st = (runProfile.stats || {}) as Record<string, any>;
    if (reqAct === "act2" && !runProfile.story_cleared_tanya) return apiError(403, "act_locked");
    if (reqAct === "act3" && !st.act2_cleared) return apiError(403, "act_locked");
    if (reqAct === "act4" && !st.act3_cleared) return apiError(403, "act_locked");
    if (reqAct === "act5" && !st.act4_cleared) return apiError(403, "act_locked");
  }
  if (mode === "story" && stage > 1 && !specialGate) {
    const prior = await getPlayerGameStats(env, user.uid);
    const priorMaxStage = Math.max(0, Number(prior?.max_stage || 0));
    const act1Or2Unlocked = stage <= act2Start && Boolean(runProfile.story_cleared_tanya);
    if (!act1Or2Unlocked && priorMaxStage < stage - 1) return apiError(403, "stage_locked");
  }
  const battleId = String(body.battle_id || crypto.randomUUID()).trim().slice(0, 64);
  if (!battleId) return apiError(400, "bad_battle_id");
  if (mode === "story") {
    const bossId = String((body.setup as Record<string, any> | undefined)?.boss?.id || "").trim().slice(0, 64);
    if (bossId) {
      const encounterKey = `story:${stage}:${wave}:${bossId}`;
      const clearedSlot = await first<{ battle_id: string }>(
        env,
        "SELECT battle_id FROM game_battle_results WHERE user_id = ? AND run_id = ? AND encounter_key = ? AND battle_id != ? LIMIT 1",
        user.uid,
        runId,
        encounterKey,
        battleId,
      );
      if (clearedSlot) return apiError(409, "encounter_already_cleared");
    }
  }
  let session: Awaited<ReturnType<typeof startBattle>> | null = null;
  let consumedCombatState: RunCombatState | null = null;
  if (body.setup && typeof body.setup === "object" && !Array.isArray(body.setup)) {
    const setup = body.setup as Record<string, any>;
    if (!setup.boss || typeof setup.boss !== "object" || !Array.isArray(setup.deck)) {
      return apiError(400, "invalid_setup");
    }
    setup.hero = { ...(setup.hero || {}) };
    setup.hero.hero_dmg_buff_pct = 0;
    setup.hero.hero_dmg_buff_turns = 0;
    const riskToken = String(body.risk_token || "").trim().slice(0, 64);
    if (riskToken) {
      const risk = await claimRiskToken(env, {
        userId: user.uid,
        purchaseId: riskToken,
        runId,
        mode,
        battleId,
      });
      if (!risk.ok) return apiError(400, risk.error);
      setup.hero.hero_dmg_buff_pct = risk.buff.pct;
      setup.hero.hero_dmg_buff_turns = risk.buff.turns;
    }
    if (endlessRouteNode) {
      // The route owns the encounter. A client can submit its hero/deck state,
      // but it cannot replace the boss or start summons returned by the server.
      setup.boss = { ...(endlessRouteNode.node.boss || {}) };
      setup.start_summons = Array.isArray(endlessRouteNode.node.start_summons)
        ? endlessRouteNode.node.start_summons
        : [];
      setup.enemy_summons = [];
      endlessWave = endlessWaveFor(endlessRouteNode.cycle, endlessRouteNode.nodeIndex);
    }
    if (endlessRun) {
      // Deck, card levels and relics come from the immutable server run
      // snapshot. A forged setup can never add a card or relic to Endless.
      const runDeck = JSON.parse(endlessRun.deck_json || "[]") as string[];
      const runLevels = JSON.parse(endlessRun.deck_levels_json || "{}") as Record<string, number>;
      const runItems = JSON.parse(endlessRun.items_json || "[]") as string[];
      if (Array.isArray(runDeck) && runDeck.length) setup.deck = runDeck.slice();
      if (runLevels && typeof runLevels === "object" && Object.keys(runLevels).length) setup.card_levels = { ...runLevels };
      setup.items = Array.isArray(runItems) ? runItems.slice() : [];

      // Endless cooldowns/rage are owned by the route, never by the client.
      // A purchased trader effect is applied once and cleared after the battle
      // session is created; the same battle id returns the existing session.
      const activeBattle = await getActiveBattle(env, user.uid);
      const activeSnapshot = activeBattle
        && activeBattle.run_id === runId
        && activeBattle.mode === "endless"
        ? activeBattle.snapshot
        : null;
      const activeState = activeSnapshot
        ? {
            rage: Number(activeSnapshot.hero?.rage) || 0,
            cooldowns: activeSnapshot.cooldowns || {},
            ally_cd: Object.fromEntries(Object.entries(activeSnapshot.allies || {})
              .map(([id, ally]) => [id, Math.max(0, Number((ally as any)?.cd) || 0)])),
            pending_rage: 0,
            pending_cd_reset: 0,
          }
        : endlessRun.combat_state_json;
      consumedCombatState = applyRunCombatState(setup, activeState);
    }
    if (mode === "story") {
      setup.hero.block = 0;
      setup.hero.rage = 0;
      const maxHp = Math.max(1, Number(setup.hero.max_hp) || 1);
      const prevBattle = await first<{ snapshot_json: string }>(
        env,
        "SELECT snapshot_json FROM game_battles WHERE user_id = ? AND run_id = ? AND mode = 'story' AND status = 'finished' ORDER BY updated_at DESC LIMIT 1",
        user.uid,
        runId,
      );
      if (!prevBattle) {
        setup.items = [];
        setup.hero.hp = maxHp;
      } else {
        const prevSnap = jparse<Record<string, any> | null>(prevBattle.snapshot_json, null);
        const prevItems: string[] = Array.isArray(prevSnap?.items) ? prevSnap.items.map(String) : [];
        const prevSet = new Set(prevItems);
        const clientItems: string[] = Array.isArray(setup.items) ? setup.items.map(String) : [];
        const newItem = clientItems.find((id) => !prevSet.has(id));
        setup.items = newItem ? [...prevItems, newItem] : prevItems;
        const clientHp = Math.trunc(Number(setup.hero.hp));
        setup.hero.hp = Number.isFinite(clientHp) && clientHp > 0 ? Math.min(maxHp, clientHp) : maxHp;
      }
    }
    if (endlessRouteNode) {
      const claim = await claimEndlessBattle(env, {
        userId: user.uid,
        runId,
        nodeIndex: endlessRouteNode.nodeIndex,
        battleId,
      });
      if (!claim.ok) {
        return apiError(409, "endless_battle_already_started", {
          battle_id: claim.battleId || undefined,
        });
      }
    }
    session = await startBattle(env, {
      userId: user.uid,
      battleId,
      runId,
      mode,
      stage,
      difficulty,
      hero,
      wave,
      endlessWave,
      endlessNode: endlessRouteNode?.nodeIndex || 0,
      endlessCycle: endlessRouteNode?.cycle || 0,
    }, setup as any);
    if (!session.ok) {
      if (endlessRouteNode) {
        await releaseEndlessBattleClaim(env, {
          userId: user.uid,
          runId,
          nodeIndex: endlessRouteNode.nodeIndex,
          battleId,
        });
      }
      return apiError(400, session.error);
    }
    if (endlessRouteNode && session.ok && session.battle.status === "active") {
      await bindEndlessBattle(env, {
        userId: user.uid,
        runId,
        nodeIndex: endlessRouteNode.nodeIndex,
        battleId,
        combatState: consumedCombatState || undefined,
      });
    }
  }
  const issued = await issueCombatTicket(env, {
    userId: user.uid,
    runId,
    battleId,
    mode,
    stage,
    difficulty,
    hero,
  });
  return json({
    ok: true,
    ticket: issued.ticket,
    run_id: runId,
    battle_id: battleId,
    protocol: issued.payload.v,
    sim_version: issued.payload.sim,
    config_tag: issued.payload.cfg,
    expires_in: 21600,
    ...(session && session.ok ? {
      battle: {
        battle_id: session.battle.battle_id,
        state_version: session.battle.state_version,
        status: session.battle.status,
        snapshot: session.battle.snapshot,
      },
    } : {}),
  });
}

export async function handleScore(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), body.token));
  if (!user) return apiError(403, "Invalid or expired game token");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:score`, 15, 10_000)) return apiError(429, "rate_limited");

  // Crowns feed both leaderboards; resolve them once per request instead of in
  // each getGameLeaderboard/getEndlessLeaderboard call.
  let crownsCache: Record<number, number> | null = null;
  const crownsOnce = async (): Promise<Record<number, number>> =>
    (crownsCache ??= await getRaidTop3Ids(env));

  let mode = String(body.mode || "story") === "endless" ? "endless" : "story";
  let difficulty = safeInt(body.difficulty, 0, 10, 0);
  const finalStage = finalCampaignStage() || 12;
  const act2Start = firstStageOfAct(2) || 9;
  let stage = safeInt(body.stage, 0, finalStage, 0);
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const postedBattleId = String(
    body.battle_id || (body.combat && typeof body.combat === "object" ? body.combat.battle_id : "") || "",
  ).trim().slice(0, 96);

  // The action API's finished battle is the only source of truth for a new
  // score submission. Body values are ignored whenever this row exists.
  const finished = postedBattleId ? await getFinishedBattleOutcome(env, user.uid, postedBattleId) : null;
  const finishedMismatch = Boolean(finished && finished.battle.run_id !== runId);
  if (finished) {
    mode = finished.battle.mode === "endless" ? "endless" : "story";
    stage = finished.battle.stage;
    difficulty = finished.battle.difficulty;
  }

  // Serialize every score/reward mutation for this user.
  const scoreLockKey = "__score__";
  const scoreLock = await acquireScoreLock(env, user.uid, scoreLockKey);
  if (!scoreLock) return apiError(429, "score_busy");
  try {
    const prevProfile = await getOrCreateMetaProfile(env, user.uid);
    const prevStats: Record<string, any> = prevProfile.stats;
    const priorScore = mode === "story" ? await getPlayerGameStats(env, user.uid) : null;
    const priorMaxStage = Math.max(0, Number(priorScore?.max_stage || 0));
    const specialFinished = Boolean(
      (finished?.battle?.setup as any)?.act_id && String((finished?.battle?.setup as any)?.act_id) !== "act1" && String((finished?.battle?.setup as any)?.act_id) !== "1"
      || (finished?.battle?.setup as any)?.secret_boss_id,
    );
    const act1Or2Unlocked = stage <= act2Start && Boolean(prevProfile.story_cleared_tanya);
    const invalidStage = mode === "story" && stage > 1 && !act1Or2Unlocked && !specialFinished && priorMaxStage < stage - 1;
    if (mode === "story" && difficulty > 0 && difficulty > unlockedHardmodeTier(prevStats)) difficulty = 0;

    if (maint.frozen) {
      const lbMeta = await getGameLeaderboardMeta(env, user.uid);
      return json({
        ok: true,
        accepted: false,
        frozen: true,
        stats: (await getPlayerGameStats(env, user.uid)) || emptyStats(user),
        tg_synced: false,
        leaderboard: await enrichLeaderboardDifficulty(env, await getGameLeaderboard(env, 50, undefined, await crownsOnce())),
        endless_leaderboard: await getEndlessLeaderboard(env, 50, undefined, await crownsOnce()),
        total_players: lbMeta.total_players,
        player_rank: lbMeta.player_rank,
      });
    }

    let combatShadow: CombatShadowResult | null = null;
    if (finished) {
      combatShadow = {
        verdict: "verified",
        reason: "ok",
        battle_id: finished.battle.battle_id,
        encounter: finished.encounter,
        battle_damage: finished.scored.damage,
        battle_turns: finished.scored.turns,
        battle_won: finished.scored.won,
        battle_score: finished.scored.score,
      };
    } else if (body.combat !== undefined) {
      // Audit/telemetry only: this verdict is never used to write the score
      // ledger or rewards. New scores require a finished action battle.
      try {
        combatShadow = await evaluateCombatShadow(env, body.combat, {
          userId: user.uid,
          runId,
          mode,
          stage,
          difficulty,
          endlessWave: mode === "endless" ? safeInt(body.endless_wave, 1, 9999, 1) : 0,
        });
      } catch (e) {
        console.error("combat shadow audit:", e);
      }
    }

    const unavailable = async (reason: string, opts: { legacy?: boolean } = {}): Promise<Response> => {
      const legacy = opts.legacy === true;
      const lbMeta = await getGameLeaderboardMeta(env, user.uid);
      return json({
        ok: true,
        accepted: false,
        verification: legacy ? (LEGACY_POLICY.verified_scores ? "verified" : "legacy") : "unverified",
        legacy,
        reward_blocked: legacy && !LEGACY_POLICY.rewards ? "legacy" : null,
        reason,
        stats: (await getPlayerGameStats(env, user.uid)) || emptyStats(user),
        meta_rewards: null,
        tg_synced: false,
        combat_shadow: combatShadow,
        leaderboard: await enrichLeaderboardDifficulty(env, await getGameLeaderboard(env, 50, undefined, await crownsOnce())),
        endless_leaderboard: await getEndlessLeaderboard(env, 50, undefined, await crownsOnce()),
        total_players: lbMeta.total_players,
        player_rank: lbMeta.player_rank,
      });
    };

    if (finishedMismatch) return unavailable("battle_run_mismatch");
    if (invalidStage) return unavailable("stage_locked");
    if (!postedBattleId) {
      try {
        await recordAnalyticsEvent(env, "legacy_score_blocked", user.uid, JSON.stringify({
          mode,
          stage,
          reason: "combat_unverified",
        }));
      } catch {}
      return unavailable("combat_unverified", { legacy: true });
    }
    if (mode === "endless") {
      const route = await getEndlessRoute(env, user.uid, runId);
      if (!route) {
        // New Endless scores must come from a server-owned route. Legacy
        // local-generation battles stay readable in history but cannot write
        // verified score/rewards.
        return unavailable("endless_route_required", { legacy: true });
      }
      if (finished && Number(finished.battle.endless_cycle) <= 0) {
        return unavailable("endless_route_required");
      }
    }

    const finalAlreadyCleared = Number(prevStats?.story_stage_clears?.[String(finalStage)] || 0) > 0;
    let ledger: Awaited<ReturnType<typeof recordVerifiedBattle>> | null = null;
    if (finished && combatShadow?.verdict === "verified" && combatShadow.battle_damage !== undefined
      && combatShadow.battle_score !== undefined && combatShadow.battle_id) {
      const encounter = combatShadow.encounter;
      if (!encounter) return unavailable("encounter_unverified");
      const battleWon = Boolean(combatShadow.battle_won);
      const enemyKind = encounter.kind === "endless" ? "endless" : encounter.kind;
      const setupObj = ((finished.battle as Record<string, any>).setup && typeof (finished.battle as Record<string, any>).setup === "object"
        ? (finished.battle as Record<string, any>).setup
        : {}) as Record<string, any>;
      const isSpecialNonFinal = Boolean(
        setupObj.secret_boss_id
        || (setupObj.act_id && setupObj.act_id !== "act1" && setupObj.act_id !== "1" && setupObj.act_id !== "act5"),
      );
      const clearedStage = mode === "story" && battleWon && encounter.kind === "boss" && !isSpecialNonFinal
        ? stage
        : 0;
      const finalWon = mode === "story" && stage >= finalStage && battleWon && encounter.kind === "boss" && !finalAlreadyCleared && !isSpecialNonFinal;
      ledger = await recordVerifiedBattle(env, {
        userId: user.uid,
        username: user.username,
        displayName: user.displayName,
        runId,
        battleId: combatShadow.battle_id,
        mode,
        stage,
        difficulty,
        enemyKind,
        damage: combatShadow.battle_damage,
        turns: combatShadow.battle_turns || 1,
        score: applyHardmodeScore(combatShadow.battle_score, mode === "story" ? difficulty : 0),
        won: battleWon,
        finalWon,
        clearedStage,
        act: actForStage(stage),
        endlessWave: mode === "endless"
          ? (Number(finished.battle.endless_cycle) > 0
            ? endlessWaveFor(Number(finished.battle.endless_cycle), Number(finished.battle.endless_node))
            : Number(finished.battle.endless_wave || 0))
          : 0,
        endlessWaveTrusted: mode === "endless" && Number(finished.battle.endless_cycle) > 0,
        encounterKey: mode === "story"
          ? `story:${stage}:${Number(finished.battle.wave || 0)}:${encounter.id}`
          : undefined,
      });
    } else {
      // A retry may arrive after the combat ticket was consumed and the body is
      // no longer available. Trust only a ledger row created by a verified replay.
      const stored = await getVerifiedBattleResult(env, user.uid, runId, postedBattleId);
      if (!stored) return unavailable(combatShadow?.verdict === "verified" ? "ledger_missing" : "combat_unverified");
      if (stored.mode !== mode || stored.stage !== stage || stored.difficulty !== difficulty
        || (mode === "endless") !== (stored.enemy_kind === "endless")) {
        return unavailable("ledger_mismatch");
      }
      // Reconcile the aggregate from the ledger even on a retry/crash window.
      ledger = await recordVerifiedBattle(env, {
        userId: user.uid,
        username: user.username,
        displayName: user.displayName,
        runId,
        battleId: postedBattleId,
        mode,
        stage,
        difficulty,
        enemyKind: stored.enemy_kind,
        damage: stored.battle_damage,
        turns: stored.battle_turns,
        score: stored.battle_score,
        won: stored.battle_won,
        finalWon: Boolean(stored.final_won),
        clearedStage: Number(stored.ended_cleared_stage || 0),
        act: actForStage(stage),
        endlessWave: mode === "endless" ? stored.endless_wave : 0,
        endlessWaveTrusted: mode === "endless",
      });
      if (!ledger) return unavailable("ledger_missing");
    }
    if (!ledger) return unavailable("ledger_missing");

    // Move the server-owned route only after the verified ledger accepted the
    // battle. A duplicate score hits the already-completed node and is a no-op.
    let endlessRoute: Awaited<ReturnType<typeof completeEndlessBattle>> = null;
    if (mode === "endless" && finished && Number(finished.battle.endless_cycle) > 0) {
      endlessRoute = await completeEndlessBattle(env, {
        userId: user.uid,
        runId,
        nodeIndex: Number(finished.battle.endless_node) || 0,
        cycle: Number(finished.battle.endless_cycle) || 1,
        damage: Math.max(0, Number(ledger.battle_damage) || 0),
        won: Boolean(ledger.battle_won),
        heroHp: Number(finished.battle.snapshot?.hero?.hp) || undefined,
        heroMaxHp: Number(finished.battle.snapshot?.hero?.max_hp) || undefined,
        combatState: {
          rage: Math.max(0, Math.min(100, Number(finished.battle.snapshot?.hero?.rage) || 0)),
          cooldowns: (finished.battle.snapshot?.cooldowns && typeof finished.battle.snapshot.cooldowns === "object")
            ? finished.battle.snapshot.cooldowns
            : {},
          ally_cd: (finished.battle.snapshot?.allies && typeof finished.battle.snapshot.allies === "object")
            ? Object.fromEntries(Object.entries(finished.battle.snapshot.allies as Record<string, any>)
              .map(([id, ally]) => [id, Math.max(0, Number(ally?.cd) || 0)]))
            : {},
          pending_rage: 0,
          pending_cd_reset: 0,
        },
      });
    }

    const battleWon = Boolean(ledger.battle_won);
    const enemyKind = String(ledger.enemy_kind || "");
    const rewardWon = Boolean(ledger.won_claimed);
    // Observability only: the client log is never used for score, progression or rewards.
    const combatLogResult = body.battle_log === undefined
      ? null
      : sanitizeCombatLog(body.battle_log, Number(ledger.battle_turns || 1), Number(ledger.battle_damage || 0));
    const rewardDamage = Math.max(0, Number(ledger.battle_damage || 0));
    const endlessWave = mode === "endless" ? Math.max(1, Number(ledger.endless_wave || 0)) : 0;
    const serverStats = (await getPlayerGameStats(env, user.uid)) || emptyStats(user);

    let tgSynced = false;
    const cid = user.payload.cid, mid = user.payload.mid, imid = user.payload.imid;
    const telegramScore = Math.max(0, Number(serverStats?.leaderboard_score || serverStats?.best_score || ledger.score || 0));
    if (telegramScore > 0 && ((cid && mid) || imid)) {
      try {
        await tgApi(env, "setGameScore", {
          user_id: user.uid,
          score: telegramScore,
          force: true,
          disable_edit_message: false,
          ...(cid ? { chat_id: cid } : {}),
          ...(mid ? { message_id: mid } : {}),
          ...(imid ? { inline_message_id: imid } : {}),
        });
        tgSynced = true;
      } catch {
        // Telegram may reject a score for an inline message that no longer exists.
      }
    }

    let metaRewards: Record<string, any> | null = null;
    if (rewardDamage > 0 || rewardWon) {
      const claimKey = `verified:${postedBattleId}`;
      const claimed = await claimRunReward(env, user.uid, runId, claimKey);
      if (claimed) {
        try {
          metaRewards = await awardRunRewards(env, {
            user_id: user.uid,
            damage: rewardDamage,
            turns: Math.max(1, Number(ledger.turns || 1)),
            mode,
            won: rewardWon,
            stage: mode === "endless" ? 1 : stage,
            endless_wave: endlessWave,
            battle_won: battleWon,
            enemy_kind: enemyKind,
            combat_metrics_from_log: false,
            starter_lv1: false,
            fork_tug_pct: 0,
            run_id: runId,
            run_total: ledger.damage,
            difficulty: mode === "story" ? difficulty : 0,
          });
        } catch (err) {
          await run(env, "DELETE FROM game_run_reward_claims WHERE user_id = ? AND run_id = ? AND claim_key = ?", user.uid, runId, claimKey);
          throw err;
        }
        if (mode === "story" && battleWon) {
          const snapAct = String((finished?.battle?.snapshot as Record<string, any> | undefined)?.act_id || "");
          const snapBoss = String(finished?.battle?.snapshot?.boss?.id || "");
          const snapSecret = String((finished?.battle?.snapshot as Record<string, any> | undefined)?.secret_boss_id || "");
          if (snapSecret) {
            const pRow = await first<{ stats: string }>(env, "SELECT stats FROM player_meta WHERE user_id = ?", user.uid);
            const pStats = jparse<Record<string, any>>(pRow?.stats, {});
            const scMap = (pStats.secret_boss_clears && typeof pStats.secret_boss_clears === "object" ? pStats.secret_boss_clears : {}) as Record<string, number>;
            const firstSecret = !scMap[snapSecret];
            scMap[snapSecret] = Number(scMap[snapSecret] || 0) + 1;
            pStats.secret_boss_clears = scMap;
            await run(
              env,
              `UPDATE player_meta SET tugriki = tugriki + ?, stats = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
              firstSecret ? 60 : 0,
              JSON.stringify(pStats),
              user.uid,
            );
          } else if (snapBoss && (snapAct === "act2" || snapAct === "act3" || snapAct === "act4" || snapAct === "act5")) {
            const pRow = await first<{ stats: string }>(env, "SELECT stats FROM player_meta WHERE user_id = ?", user.uid);
            const pStats = jparse<Record<string, any>>(pRow?.stats, {});
            const spMap = (pStats.special_boss_clears && typeof pStats.special_boss_clears === "object" ? pStats.special_boss_clears : {}) as Record<string, number>;
            spMap[snapBoss] = Number(spMap[snapBoss] || 0) + 1;
            pStats.special_boss_clears = spMap;
            await run(env, `UPDATE player_meta SET stats = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`, JSON.stringify(pStats), user.uid);
          }
          let clearedAct = 0;
          if (snapAct === "act5" && snapBoss === "super_ex") clearedAct = 5;
          else if (snapAct === "act4" && snapBoss === "act4_common_entity") clearedAct = 4;
          else if (snapAct === "act3" && snapBoss === "rita_boss_4") clearedAct = 3;
          else if (snapAct === "act2" && snapBoss === "liza_ex_6") clearedAct = 2;
          else if (!snapAct && !snapSecret && (stage === 8 || (stage >= 12 && rewardWon))) clearedAct = actForStage(stage);
          if (clearedAct > 0) {
            await markActCleared(env, user.uid, clearedAct);
            await unlockHeroesForAct(env, user.uid, clearedAct);
            if (clearedAct >= 2) {
              await recordCampaignProgress(env, user.uid, {
                actId: `act_${clearedAct}`,
                heroId: String(finished?.battle?.snapshot?.hero?.id || prevProfile.active_hero || "tanya"),
                unlocked: true,
                cleared: true,
              });
            }
          }
          // Auto-shift sympathy on verified boss/secret clear (idempotent per boss+ally).
          const winHero = String(finished?.battle?.snapshot?.hero?.id || prevProfile.active_hero || "tanya");
          const winAllies = Object.keys((finished?.battle?.snapshot?.allies || {}) as Record<string, unknown>);
          if (winAllies.length && (snapBoss || snapSecret)) {
            const { adjustRelation } = await import("../db/relations");
            const delta = snapSecret ? 1 : 3;
            const keyBase = snapSecret ? `secret:${snapSecret}` : `boss:${snapBoss}`;
            for (const allyId of winAllies) {
              if (allyId && allyId !== winHero) {
                await adjustRelation(env, user.uid, winHero, allyId, delta, `win:${keyBase}:${winHero}:${allyId}`);
              }
            }
          }
        }
      }
    }
    if (combatLogResult) {
      await saveBattleLog(env, {
        userId: user.uid,
        runId,
        mode,
        stage,
        battleDamage: Number(ledger.battle_damage || 0),
        log: combatLogResult.log,
      });
    }

    const lbMeta = await getGameLeaderboardMeta(env, user.uid);
    return json({
      ok: true,
      accepted: true,
      verification: "verified",
      stats: serverStats,
      meta_rewards: metaRewards,
      tg_synced: tgSynced,
      combat_shadow: combatShadow,
      endless: endlessRoute,
      leaderboard: await enrichLeaderboardDifficulty(env, await getGameLeaderboard(env, 50, undefined, await crownsOnce())),
      endless_leaderboard: await getEndlessLeaderboard(env, 50, undefined, await crownsOnce()),
      total_players: lbMeta.total_players,
      player_rank: lbMeta.player_rank,
    });
  } finally {
    await releaseScoreLock(env, user.uid, scoreLockKey);
  }
}

export async function handleSave(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:save`, 30, 10_000)) return apiError(429, "rate_limited");
  if (data.clear) {
    await clearGameRun(env, user.uid);
    return json({ ok: true, cleared: true });
  }
  if (!data.save || typeof data.save !== "object" || Array.isArray(data.save)) return apiError(400, "bad_save");
  const raw = JSON.stringify(data.save);
  if (new TextEncoder().encode(raw).length > 32768) return apiError(413, "save_too_large");
  await saveGameRun(env, user.uid, raw);
  return json({ ok: true });
}

export async function handleDeck(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:deck`, 20, 10_000)) return apiError(429, "rate_limited");
  const deck = data.deck;
  if (!deck || typeof deck !== "object" || Array.isArray(deck) || !Array.isArray(deck.cards)) return apiError(400, "bad_deck");
  if (deck.cards.length < 8 || deck.cards.length > 10) return apiError(400, "bad_deck_size");
  const cardsCfg = (baseGameConfig().cards || {}) as Record<string, any>;
  const [owned, prof] = await Promise.all([getPlayerCards(env, user.uid), getOrCreateMetaProfile(env, user.uid)]);
  if (!prof.stats?.act5_cleared) return apiError(403, "deckbuilder_locked");
  const counts = new Map<string, number>();
  for (const rawCid of deck.cards) {
    const cid = String(rawCid || "");
    const c = Object.hasOwn(cardsCfg, cid) ? cardsCfg[cid] : null;
    if (!c || c.rarity === "legendary") return apiError(400, "invalid_deck_card");
    if (!Object.hasOwn(owned, cid) && !c.starter) return apiError(400, "unowned_card");
    const next = (counts.get(cid) || 0) + 1;
    const maxCop = Number(c.cooldown || 0) > 0 ? 1 : 2;
    if (next > maxCop) return apiError(400, "too_many_copies");
    counts.set(cid, next);
  }
  const checkLeg = (rawLeg: unknown) => {
    if (!rawLeg) return true;
    const lid = String(rawLeg);
    const lc = Object.hasOwn(cardsCfg, lid) ? cardsCfg[lid] : null;
    return Boolean(lc && lc.rarity === "legendary" && Object.hasOwn(owned, lid));
  };
  if (!checkLeg(deck.legendary)) return apiError(400, "invalid_legendary");
  if (deck.extraLegendary) {
    if (prof.active_hero !== "ruslan") return apiError(400, "extra_legendary_locked");
    if (!checkLeg(deck.extraLegendary) || String(deck.extraLegendary) === String(deck.legendary || "")) return apiError(400, "invalid_legendary");
  }
  const raw = JSON.stringify(deck);
  if (new TextEncoder().encode(raw).length > 32768) return apiError(413, "deck_too_large");
  await saveGameDeck(env, user.uid, raw);
  return json({ ok: true });
}

export async function handleAuthTelegram(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!allowRate(`auth:${ip}`, 10, 60_000)) return apiError(429, "rate_limited");
  let tgUser = null;
  if (body.initData) tgUser = await verifyWebAppInitData(String(body.initData), env.BOT_TOKEN);
  else if (body.user) tgUser = await verifyLoginWidget(body.user, env.BOT_TOKEN);
  if (!tgUser || !tgUser.id) return apiError(403, "unauthorized");
  const uid = Number(tgUser.id);
  const un = String(tgUser.username || "");
  const fn = String(tgUser.first_name || un || `Игрок #${uid}`);
  const token = await signGameToken({ uid, un, fn }, env.BOT_TOKEN);
  return json({ ok: true, token });
}

/** Handles Telegram Login Widget authentication: accepts raw widget payload and returns a game token. */
export async function handleAuthLoginWidget(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  // Rate-limit per IP: widget logins are unauthenticated until verified.
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!allowRate(`auth:w:${ip}`, 10, 60_000)) return apiError(429, "rate_limited");
  // Widget sends either `user` (JSON object) or `initData` (query-string).
  let tgUser = null;
  if (body.initData) tgUser = await verifyWebAppInitData(String(body.initData), env.BOT_TOKEN);
  else if (body.user) tgUser = await verifyLoginWidget(body.user, env.BOT_TOKEN);
  if (!tgUser || !tgUser.id) return apiError(403, "unauthorized");
  const uid = Number(tgUser.id);
  const un = String(tgUser.username || "");
  const fn = String(tgUser.first_name || un || `Игрок #${uid}`);
  const token = await signGameToken({ uid, un, fn }, env.BOT_TOKEN);
  return json({ ok: true, token });
}

export async function handlePublicProfile(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const payload = await sessionPayload(env, extractToken(req, url));
  if (!payload) return apiError(403, "unauthorized");
  const caller = Number(payload.uid || 0) || 0;
  if (!allowRate(`${caller}:profile`, 60, 10_000)) return apiError(429, "rate_limited");
  const uid = Number(url.pathname.split("/").pop() || 0);
  if (!Number.isInteger(uid) || uid <= 0) return apiError(404, "not_found");
  const profile = await getPublicPlayerProfile(env, uid);
  if (!profile) return apiError(404, "not_found");
  return json({ ok: true, profile });
}

export async function handleAvatar(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  // Header-only on purpose: query tokens end up in logs and referrers.
  const header = req.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const payload = await sessionPayload(env, token);
  if (!payload) return new Response(null, { status: 403 });
  const uid = Number(url.pathname.split("/").pop() || 0);
  if (!Number.isInteger(uid) || uid <= 0) return new Response(null, { status: 404 });
  const caller = Number(payload.uid || 0);
  if (!allowRate(`${caller}:avatar`, 30, 60_000)) return new Response(null, { status: 429 });
  if (uid !== caller) {
    const known = await all<{ user_id: number }>(
      env,
      "SELECT user_id FROM game_scores WHERE user_id = ? UNION SELECT user_id FROM player_meta WHERE user_id = ? UNION SELECT user_id FROM raid_participants WHERE user_id = ? LIMIT 1",
      uid, uid, uid,
    );
    if (!known.length) return new Response(null, { status: 404 });
  }

  let bytes: Uint8Array | null = null;
  try {
    const photos = await tgApi<any>(env, "getUserProfilePhotos", { user_id: uid, limit: 1 }, { signal: AbortSignal.timeout(5000) });
    const sizes = photos?.photos?.[0];
    if (Array.isArray(sizes) && sizes.length) {
      const fileId = sizes[sizes.length - 1].file_id;
      const file = await tgApi<any>(env, "getFile", { file_id: fileId }, { signal: AbortSignal.timeout(5000) });
      if (file?.file_path && Number(file.file_size || 0) <= 2 * 1024 * 1024) {
        bytes = await downloadTelegramFile(env, file.file_path);
      }
    }
  } catch {
    bytes = null;
  }

  if (!bytes) {
    return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  }
  // Private response: caches.default cannot store it, so no edge cache.
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, max-age=1800",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function handleCspReport(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  if (!allowRate(`csp:${ip}`, 30, 60_000)) return new Response(null, { status: 204 });
  const parsed = await readJson<Record<string, unknown>>(req, 8192);
  if (parsed.ok) {
    const report = (parsed.data["csp-report"] || parsed.data) as Record<string, unknown>;
    console.warn("csp-report", JSON.stringify(report).slice(0, 1500));
  }
  return new Response(null, { status: 204 });
}

const ANALYTICS_PROPS_MAX_BYTES = 2048;

export async function handleAnalytics(req: Request, env: Env): Promise<Response> {
  // uid comes from the signed game token only: never trust a body uid.
  const user = await gameUser(env, extractToken(req, new URL(req.url)));
  const rateKey = user ? `analytics:u:${user.uid}` : `analytics:ip:${req.headers.get("cf-connecting-ip") || "local"}`;
  if (!allowRate(rateKey, 60, 60_000)) return new Response(null, { status: 204 });
  const parsed = await readJson<Record<string, unknown>>(req, 4096);
  if (!parsed.ok) return new Response(null, { status: 204 });
  const event = String(parsed.data.event || "");
  if (!ANALYTICS_EVENTS.has(event)) return new Response(null, { status: 204 });
  let propsJson = "";
  const props = parsed.data.props;
  if (props !== undefined && props !== null) {
    if (typeof props !== "object" || Array.isArray(props)) return new Response(null, { status: 204 });
    propsJson = JSON.stringify(props);
    if (new TextEncoder().encode(propsJson).length > ANALYTICS_PROPS_MAX_BYTES) return apiError(413, "props_too_large");
  }
  await recordAnalyticsEvent(env, event, user ? user.uid : null, propsJson);
  return new Response(null, { status: 204 });
}

export async function handleAnalyticsToday(req: Request, env: Env): Promise<Response> {
  const user = await gameUser(env, extractToken(req, new URL(req.url)));
  if (!user) return apiError(403, "unauthorized");
  if (!allowRate(`analytics:today:${user.uid}`, 30, 60_000)) return apiError(429, "rate_limited");
  return json({
    ok: true,
    day: analyticsDay(),
    timezone: "UTC+7",
    events: await getTodayAnalytics(env, user.uid),
  });
}

export async function handleAdminAnalytics(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const user = await gameUser(env, extractToken(req, url));
  if (!user) return apiError(403, "unauthorized");
  // Owner check is ID-based (ADMIN_ID / saved admin_data), same as the rest of the game.
  if (!(await isAdmin(env, user.uid))) return apiError(403, "forbidden");
  if (!allowRate(`analytics:admin:${user.uid}`, 30, 60_000)) return apiError(429, "rate_limited");
  return json({ ok: true, ...(await getAnalyticsReport(env, url.searchParams.get("days"))) });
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



