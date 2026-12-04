import type { Env } from "../env";
import { ANALYTICS_EVENTS, analyticsDay, getAnalyticsReport, getTodayAnalytics, recordAnalyticsEvent } from "../db/analytics";
import { all, jparse } from "../db/client";
import { getGameOverrides, isAdmin } from "../db/settings";
import { getGameDeck, getGameLeaderboard, getGameLeaderboardMeta, getEndlessLeaderboard, getPlayerGameStats, getGameRun, saveGameDeck, saveGameRun, clearGameRun, submitGameRun, getRunReceipt, claimRunReward, saveBattleLog, acquireScoreLock, releaseScoreLock } from "../db/scores";
import { getRaidEvent, getRaidLeaderboard, getRaidParticipant } from "../db/raid";
import { getDmBlockedUids } from "../db/targets";
import { getOrCreateMetaProfile, getTalentsState, awardRunRewards, getPlayerAllies, getPlayerAchievements, getPublicPlayerProfile, enrichLeaderboardDifficulty, ensureDailyQuests } from "../db/meta";
import { getPlayerCards, getDailyShop, getPityStates } from "../db/shop";
import { baseGameConfig, buildGameConfig } from "../game/config";
import { issueCombatTicket } from "../combat/protocol";
import { evaluateCombatShadow, type CombatShadowResult } from "../combat/shadow";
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

function applyHardmodeScore(score: number, tier: number): number {
  const t = Math.max(0, Math.min(10, Math.trunc(tier || 0)));
  return Math.max(0, Math.round(Math.max(0, Math.trunc(score)) * Math.round((1 + 0.3 * t) * 10000) / 10000));
}

// A story run cannot deal more damage than the enemies it actually fights.
// Generous slack (1.5x + 1000) keeps overkill/shields/hardmode safe while
// stopping the old 999999 ceiling from feeding total_damage and achievements.
function storyDamageBudget(stage: number, tier: number, crossAct = false): number {
  const bosses = (baseGameConfig().bosses || []) as Array<Record<string, any>>;
  const idx = Math.max(0, Math.min(bosses.length - 1, (Math.max(1, stage) || 1) - 1));
  // `damage` is cumulative for the whole run. Act II starts at stage 9, so its
  // budget covers 9..N; Act I covers 1..N. Per-stage HP would reject a legitimate
  // 12-stage run that accumulated more damage than the final boss alone. A run
  // that started in Act I carries that damage into Act II, so crossAct widens the
  // window back to stage 1 instead of zeroing the first Act II damage delta.
  const start = crossAct ? 0 : idx >= 8 ? 8 : 0;
  const enemyHp = bosses.slice(start, idx + 1).reduce((sum: number, boss: Record<string, any>) => {
    const creeps = Array.isArray(boss.creeps)
      ? boss.creeps.reduce((total: number, c: any) => total + (Number(c?.max_hp) || 0), 0)
      : 0;
    return sum + (Number(boss.max_hp) || 0) + creeps;
  }, 0);
  const hardmode = 1 + 0.3 * Math.max(0, Math.min(10, tier || 0));
  return Math.max(1000, Math.round(enemyHp * hardmode * 1.5) + 1000);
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
  const [talents, allies, cards, daily, pity, achievements] = await Promise.all([
    getTalentsState(env, uid),
    getPlayerAllies(env, uid),
    getPlayerCards(env, uid),
    getDailyShop(env, uid),
    getPityStates(env, uid),
    getPlayerAchievements(env, uid),
  ]);
  return { profile, talents, allies, cards, daily_shop: daily, pity, achievements, daily_quests: ensureDailyQuests(profile.stats) };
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

  const [stats, lbMeta, savedRunRaw, deckRaw, raid, participant, raidLb, leaderboard, endless, dmBlocked] = await Promise.all([
    uid ? getPlayerGameStats(env, uid) : Promise.resolve(null),
    getGameLeaderboardMeta(env, uid || null),
    uid ? getGameRun(env, uid) : Promise.resolve(null),
    uid ? getGameDeck(env, uid) : Promise.resolve(null),
    getRaidEvent(env, eventId),
    uid ? getRaidParticipant(env, eventId, uid, true, username, displayName) : Promise.resolve(null),
    getRaidLeaderboard(env, eventId, 50),
    getGameLeaderboard(env, 50, eventId),
    getEndlessLeaderboard(env, 50, eventId),
    uid ? getDmBlockedUids(env) : Promise.resolve(new Set<number>()),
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

export async function handleRunStart(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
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
  const maxStage = mode === "endless" ? 9999 : 12;
  const stage = safeInt(body.stage, 0, maxStage, 0);
  const difficulty = safeInt(body.difficulty, 0, 10, 0);
  const hero = String(body.hero_id || "tanya").trim().slice(0, 32);
  const heroes = (baseGameConfig().heroes || {}) as Record<string, unknown>;
  if ((mode !== "story" && mode !== "endless") || stage < 1 || stage > maxStage
    || difficulty !== 0 || !heroes[hero]) {
    return apiError(400, "out_of_scope");
  }
  const battleId = String(body.battle_id || crypto.randomUUID()).trim().slice(0, 64);
  if (!battleId) return apiError(400, "bad_battle_id");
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
    seed: issued.seed,
    run_id: runId,
    battle_id: battleId,
    protocol: issued.payload.v,
    sim_version: issued.payload.sim,
    config_tag: issued.payload.cfg,
    expires_in: 21600,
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

  const modeRaw = String(body.mode || "story");
  const mode = modeRaw === "endless" ? "endless" : "story";
  let difficulty = safeInt(body.difficulty, 0, 10, 0);
  const stage = safeInt(body.stage, 0, 12, 0);
  const won = Boolean(body.won);
  const turns = safeInt(body.turns, 1, 9999, 1);
  // New clients send the current battle's turn count; old ones fall back to the run total.
  const battleTurns = safeInt(body.battle_turns, 1, 9999, turns);
  const rawDamage = safeInt(body.damage, 0, 999999, 0);
  let endlessWave = safeInt(body.endless_wave, 0, 9999, 0);
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const battleDamage = safeInt(body.battle_damage, 0, 999999, 0);
  const combatLogResult = body.battle_log === undefined ? null : sanitizeCombatLog(body.battle_log, battleTurns, battleDamage);
  const combatLog = combatLogResult ? combatLogResult.log : null;
  const logCounters = combatLogResult ? combatLogResult.counters : null;

  // Receipts are the anti-replay source of truth: they track every run, not just the last one.
  const prevProfile = await getOrCreateMetaProfile(env, user.uid);
  const prevStats: Record<string, any> = prevProfile.stats;
  const receipt = await getRunReceipt(env, user.uid, runId);
  const sameRun = String(prevStats.score_run_id || "") === runId;
  const priorScore = mode === "story" ? await getPlayerGameStats(env, user.uid) : null;
  const priorMaxStage = Math.max(0, Number(priorScore?.max_stage || 0));
  // A fresh client may only enter the first stage; later stages need prior progression.
  // story_cleared_tanya (top-level profile field) only opens the Act II entrance at stage 9,
  // not a shortcut to later Act II stages or the final boss.
  const act2Entry = stage === 9 && Boolean(prevProfile.story_cleared_tanya);
  const invalidStage = mode === "story" && stage > 1 && !act2Entry && priorMaxStage < stage - 1;

  // Clamp difficulty before the damage budget: an unlocked tier must not raise the
  // budget for a player who cannot actually use it yet.
  if (mode === "story" && difficulty > 0) {
    const best = Number(prevStats?.hardmode_best_tier ?? -1);
    const unlockedTier = prevStats?.act2_cleared || best >= 0 ? Math.min(10, Math.max(0, best + 1)) : 0;
    if (difficulty > unlockedTier) difficulty = 0;
  }
  // A run that started in Act I carries its cumulative damage into Act II, so widen
  // the budget window instead of zeroing the first Act II damage delta.
  const crossAct = mode === "story" && stage >= 9 && Number(prevStats.score_run_damage || 0) > 0;
  const damage = mode === "story" ? Math.min(rawDamage, storyDamageBudget(stage, difficulty, crossAct)) : rawDamage;
  if (mode === "endless") {
    // The client owns the wave number, so cap it by reported damage; otherwise a single
    // 1-damage post could claim wave 9999 rewards and leaderboard rank.
    const plausibleWave = Math.max(1, 1 + Math.floor(damage / 250));
    endlessWave = Math.min(endlessWave || 1, plausibleWave);
  }
  // A wave takes at least one run turn: a 20-turn run cannot be on wave 4000.
  const endlessPlausible = mode !== "endless" || (endlessWave >= 1 && endlessWave <= Math.max(1, turns));
  // Mirror the reward cap: a wave cannot carry more than 4000 damage per wave.
  const endlessDamageCap = Math.max(3000, endlessWave * 4000);
  const endlessDamageOk = mode !== "endless" || rawDamage <= endlessDamageCap;
  const endlessValid = endlessPlausible && endlessDamageOk;

  const enemyKind = String(body.enemy_kind || "");
  // Final story clears are the highest-value target, so require a server replay
  // verdict before granting the stage/wins. Hardmode has no recorder yet.
  let combatShadow: CombatShadowResult | null = null;
  if (body.combat !== undefined) {
    try {
      combatShadow = await evaluateCombatShadow(env, body.combat, {
        userId: user.uid,
        runId,
        mode,
        stage,
        difficulty,
      });
    } catch (e) {
      console.error("combat shadow:", e);
    }
  }
  const finalCombatRequired = mode === "story" && stage >= 12 && difficulty === 0;
  const finalCombatOk = !finalCombatRequired || combatShadow?.verdict === "verified";
  const storyFinalWin = mode === "story" && won && stage >= 12 && finalCombatOk;
  const battleWonRaw = Boolean(body.battle_won) || (mode === "story" && won && !storyFinalWin);
  const bossWinClaim = enemyKind === "boss" && Boolean(body.battle_won);
  // A final clear needs a real run; a boss cannot die on the first battle turn.
  const impossibleSpeed = mode === "story"
    && ((won && stage >= 12 && turns < 24) || (bossWinClaim && battleTurns < 2));
  // No verified, plausible log means no progress at all: damage, score, stage
  // and rewards stay zero.
  const validCombatLog = combatLogResult !== null && battleDamage > 0 && battleDamage <= damage && endlessValid;
  const invalidCombatLog = !validCombatLog;
  const endlessBattleWon = mode !== "endless" || Boolean(body.battle_won);
  const battleWon = Boolean(validCombatLog && !impossibleSpeed && !invalidStage && battleWonRaw && endlessBattleWon);
  const effectiveDamage = validCombatLog && !impossibleSpeed && !invalidStage && endlessBattleWon ? damage : 0;
  const effectiveEndlessWave = mode !== "endless" || (validCombatLog && Boolean(body.battle_won)) ? endlessWave : 0;

  let damageDelta = 0;
  if (!receipt) damageDelta = effectiveDamage;
  else if (sameRun || !prevStats.score_run_id) {
    damageDelta = Math.max(0, effectiveDamage - (sameRun ? Number(prevStats.score_run_damage || 0) : 0));
  }
  if (invalidStage || impossibleSpeed || invalidCombatLog) damageDelta = 0;

  const maxRawScore = mode === "endless" ? Math.max(5000, (effectiveEndlessWave || 1) * 5000) : Math.max(2000, Math.max(1, stage) * 3500);
  const scoreBlocked = invalidCombatLog || invalidStage || impossibleSpeed
    || (mode === "endless" && !(validCombatLog && Boolean(body.battle_won)));
  const rawScore = scoreBlocked ? 0 : Math.min(safeInt(body.score, 0, 999999, 0), maxRawScore);
  let score = rawScore;
  if (mode === "story" && difficulty > 0) score = applyHardmodeScore(score, difficulty);
  // Per-act score is the points this run earned in its act. The client sends it as
  // raw base points, so sanitize it, clamp it to the run's raw total (a forged act
  // score cannot exceed the submitted score), then scale it like `score`.
  // The act comes from the reached stage, never from the request body.
  const act = stage >= 9 ? 2 : 1;
  const rawActScore = body.act_score === undefined || body.act_score === null
    ? rawScore
    : safeInt(body.act_score, 0, 999999, 0);
  let actScore = Math.min(rawActScore, rawScore);
  if (mode === "story" && difficulty > 0) actScore = applyHardmodeScore(actScore, difficulty);
  const wonDuplicate = Boolean(storyFinalWin && receipt && Number(receipt.won) === 1);
  // Only the stage-12 final boss is a full story win. An earlier "won" is just a battle
  // result: it keeps battle rewards but must not bump win counters or pay win rewards.
  const rewardWon = storyFinalWin && !wonDuplicate && !impossibleSpeed && !invalidStage && !invalidCombatLog;
  // max_stage advances only on a real boss clear or the stage-12 final; a
  // creep/elite post (even with a forged won:true) keeps stage 0.
  const clearedStage = storyFinalWin || (battleWon && enemyKind === "boss" && finalCombatOk);
  const stageToWrite = !invalidCombatLog && clearedStage && !invalidStage ? stage : 0;

  if (maint.frozen) {
    const lbMeta = await getGameLeaderboardMeta(env, user.uid);
    return json({
      ok: true,
      frozen: true,
      stats: await getPlayerGameStats(env, user.uid),
      tg_synced: false,
      leaderboard: await enrichLeaderboardDifficulty(env, await getGameLeaderboard(env, 50)),
      endless_leaderboard: await getEndlessLeaderboard(env, 50),
      total_players: lbMeta.total_players,
      player_rank: lbMeta.player_rank,
    });
  }

  const receiptState: { existed: boolean; created: boolean; winClaimed?: boolean } = { existed: false, created: false };
  const stats = await submitGameRun(env, {
    userId: user.uid,
    username: user.username,
    displayName: user.displayName,
    score,
    stage: stageToWrite,
    won: rewardWon,
    turns,
    damage: effectiveDamage,
    mode,
    endlessWave: effectiveEndlessWave,
    runId: runId || undefined,
    difficulty,
    act,
    actScore,
    damageDelta,
    receiptState,
  });
  // A concurrent duplicate can read an empty receipt, then lose the insert race.
  // It must not pay meta rewards even though it got past the initial check.
  const lostReceiptRace = !receiptState.existed && !receiptState.created;
  const lostWinClaim = mode === "story" && rewardWon && !receiptState.winClaimed;

  let tgSynced = false;
  const cid = user.payload.cid, mid = user.payload.mid, imid = user.payload.imid;
  if (score > 0 && ((cid && mid) || imid)) {
    try {
      await tgApi(env, "setGameScore", {
        user_id: user.uid,
        score: Math.max(score, Number(stats.leaderboard_score || stats.best_score || score)),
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

  // Serialize the reward half of one run. The score write above is idempotent;
  // without this lock two parallel posts can read the same watermark and both
  // compute a positive damage delta, paying twice.
  const scoreLock = await acquireScoreLock(env, user.uid, runId);
  if (!scoreLock) return apiError(429, "score_busy");
  try {
  let rewardDamage = mode === "endless"
    ? Math.min(damageDelta, Math.max(3000, (effectiveEndlessWave || stage) * 4000))
    : Math.min(damageDelta, Math.max(2000, stage * 3000));
  if (turns > 300 || impossibleSpeed || invalidStage || invalidCombatLog || !endlessValid) rewardDamage = 0;
  const forkPct = Math.max(0, Math.min(0.2, Number(body.fork_tug_pct) || 0));
  // Combat metrics are client-reported. Zero-damage battle posts cannot progress achievements/quests.
  const battleMetrics = battleWon && rewardDamage > 0 && !invalidStage && !impossibleSpeed;
  // New logs carry per-turn counters; old logs fall back to the capped body values.
  const logSynergies = logCounters ? logCounters.s : null;
  const logSummons = logCounters ? logCounters.u : null;
  const bodySynergies = Math.min(turns * 2, safeInt(body.synergies_triggered, 0, 20, 0));
  const bodySummons = Math.min(turns, safeInt(body.summons_spawned, 0, 10, 0));
  const synergiesTriggered = battleMetrics ? (logSynergies ?? bodySynergies) : 0;
  const summonsSpawned = battleMetrics ? (logSummons ?? bodySummons) : 0;

  let metaRewards: Record<string, any> | null = null;
  const shouldPayReward = !invalidStage && !invalidCombatLog && !impossibleSpeed && endlessValid && !lostReceiptRace && !lostWinClaim
    && (damageDelta > 0 || rewardWon || (mode === "story" && battleWon && rewardDamage > 0));
  const claimKey = `${Math.max(0, Math.round(effectiveDamage))}:${rewardWon ? 1 : 0}:${battleWon ? 1 : 0}:${enemyKind}`;
  const rewardClaimed = shouldPayReward
    ? (runId ? await claimRunReward(env, user.uid, runId, claimKey) : true)
    : false;
  if (shouldPayReward && rewardClaimed) {
    metaRewards = await awardRunRewards(env, {
      user_id: user.uid,
      damage: rewardDamage,
      turns,
      mode,
      won: rewardWon,
      stage,
      endless_wave: effectiveEndlessWave,
      battle_won: battleWon,
      enemy_kind: enemyKind,
      synergies_triggered: synergiesTriggered,
      summons_spawned: summonsSpawned,
      // Achievement progress only trusts counters that came from the battle log.
      combat_metrics_from_log: Boolean(logCounters),
      starter_lv1: Boolean(body.starter_lv1),
      fork_tug_pct: forkPct,
      run_id: runId,
      run_total: effectiveDamage,
      difficulty: mode === "story" ? difficulty : 0,
    });
  }
  if (combatLog) {
    await saveBattleLog(env, {
      userId: user.uid,
      runId,
      mode,
      stage,
      battleDamage,
      log: combatLog,
    });
  }
  const lbMeta = await getGameLeaderboardMeta(env, user.uid);
  return json({
    ok: true,
    stats,
    meta_rewards: metaRewards,
    tg_synced: tgSynced,
    combat_shadow: combatShadow,
    leaderboard: await enrichLeaderboardDifficulty(env, await getGameLeaderboard(env, 50)),
    endless_leaderboard: await getEndlessLeaderboard(env, 50),
    total_players: lbMeta.total_players,
    player_rank: lbMeta.player_rank,
  });
  } finally {
    await releaseScoreLock(env, user.uid, runId);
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

export async function handleGameApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;
  if (m === "POST" && p === "/api/game/csp-report") return handleCspReport(req, env);
  if (m === "POST" && p === "/api/game/analytics") return handleAnalytics(req, env);
  if (m === "GET" && p === "/api/game/analytics/today") return handleAnalyticsToday(req, env);
  if (m === "GET" && p === "/api/game/admin/analytics") return handleAdminAnalytics(req, env);
  if (m === "GET" && p === "/api/game/config") return handleGameConfig(req, env, ctx);
  if (m === "GET" && p === "/api/game/leaderboard") return handleLeaderboard(req, env);
  if (m === "POST" && p === "/api/game/run/start") return handleRunStart(req, env);
  if (m === "POST" && p === "/api/game/score") return handleScore(req, env);
  if (m === "POST" && p === "/api/game/save") return handleSave(req, env);
  if (m === "POST" && p === "/api/game/deck") return handleDeck(req, env);
  if (m === "POST" && p === "/api/game/auth/telegram") return handleAuthTelegram(req, env);
  if (m === "POST" && p === "/api/game/auth/login-widget") return handleAuthLoginWidget(req, env);
  if (m === "GET" && p.startsWith("/api/game/profile/")) return handlePublicProfile(req, env);
  if (m === "GET" && p.startsWith("/api/game/avatar/")) return handleAvatar(req, env);
  return null;
}



