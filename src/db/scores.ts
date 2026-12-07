import type { Env } from "../env";
import type { AnyObj, GameStats } from "../types";
import { all, batch, first, run, stmt } from "./client";
import { getRaidTop3Ids } from "./raid";
import { actForStage, finalCampaignStage } from "../game/campaign";

const TURN_RECORD_NONE = 9999;

const SCORE_COLUMNS =
  "(user_id, username, display_name, best_score, max_stage, wins_count, best_turns, total_runs, total_damage, endless_best_score, endless_best_wave, act1_best_score, act1_best_difficulty, act1_max_stage, act2_best_score, act2_best_difficulty, act2_max_stage, updated_at)";
const SCORE_VALUES = "?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP";

// Per-act fields keep Act I and Act II apart: a score only ever lands in its own act.
// Difficulty follows the act's best score (ties keep the higher tier; deterministic).
const SCORE_CONFLICT = `ON CONFLICT(user_id) DO UPDATE SET
    username = excluded.username,
    display_name = excluded.display_name,
    best_score = MAX(game_scores.best_score, excluded.best_score),
    max_stage = MAX(game_scores.max_stage, excluded.max_stage),
    wins_count = game_scores.wins_count + excluded.wins_count,
    best_turns = MIN(COALESCE(game_scores.best_turns, excluded.best_turns), excluded.best_turns),
    total_runs = game_scores.total_runs + 1,
    total_damage = game_scores.total_damage + excluded.total_damage,
    endless_best_score = MAX(COALESCE(game_scores.endless_best_score, 0), excluded.endless_best_score),
    endless_best_wave = MAX(COALESCE(game_scores.endless_best_wave, 0), excluded.endless_best_wave),
    act1_best_score = MAX(COALESCE(game_scores.act1_best_score, 0), excluded.act1_best_score),
    act1_best_difficulty = CASE
      WHEN excluded.act1_best_score > COALESCE(game_scores.act1_best_score, 0) THEN excluded.act1_best_difficulty
      WHEN excluded.act1_best_score = COALESCE(game_scores.act1_best_score, 0)
        THEN MAX(COALESCE(game_scores.act1_best_difficulty, 0), excluded.act1_best_difficulty)
      ELSE COALESCE(game_scores.act1_best_difficulty, 0) END,
    act1_max_stage = MAX(COALESCE(game_scores.act1_max_stage, 0), excluded.act1_max_stage),
    act2_best_score = MAX(COALESCE(game_scores.act2_best_score, 0), excluded.act2_best_score),
    act2_best_difficulty = CASE
      WHEN excluded.act2_best_score > COALESCE(game_scores.act2_best_score, 0) THEN excluded.act2_best_difficulty
      WHEN excluded.act2_best_score = COALESCE(game_scores.act2_best_score, 0)
        THEN MAX(COALESCE(game_scores.act2_best_difficulty, 0), excluded.act2_best_difficulty)
      ELSE COALESCE(game_scores.act2_best_difficulty, 0) END,
    act2_max_stage = MAX(COALESCE(game_scores.act2_max_stage, 0), excluded.act2_max_stage),
    updated_at = CURRENT_TIMESTAMP`;

const SCORE_UPSERT = `INSERT INTO game_scores ${SCORE_COLUMNS} VALUES (${SCORE_VALUES}) ${SCORE_CONFLICT}`;

// Rows written outside the API (admin SQL, imports) may only have best_score.
// Count it as Act I, same as the 0004 backfill, so they never vanish from the board.
const LB_SCORE_SQL = `CASE
  WHEN COALESCE(act1_best_score, 0) = 0 AND COALESCE(act2_best_score, 0) = 0 AND best_score > 0 THEN best_score
  ELSE COALESCE(act1_best_score, 0) + COALESCE(act2_best_score, 0) END`;

// A run can submit progress after each battle and again at the end. Once the
// receipt exists, keep improving the run's records without counting the run,
// its wins or its damage twice.
const SCORE_PROGRESS = `UPDATE game_scores SET
    username = ?, display_name = ?,
    best_score = MAX(best_score, ?),
    max_stage = MAX(max_stage, ?),
    best_turns = MIN(COALESCE(best_turns, ?), ?),
    endless_best_score = MAX(COALESCE(endless_best_score, 0), ?),
    endless_best_wave = MAX(COALESCE(endless_best_wave, 0), ?),
    act1_best_score = MAX(COALESCE(act1_best_score, 0), ?),
    act1_best_difficulty = CASE
      WHEN ? > COALESCE(act1_best_score, 0) THEN ?
      WHEN ? = COALESCE(act1_best_score, 0) THEN MAX(COALESCE(act1_best_difficulty, 0), ?)
      ELSE COALESCE(act1_best_difficulty, 0) END,
    act1_max_stage = MAX(COALESCE(act1_max_stage, 0), ?),
    act2_best_score = MAX(COALESCE(act2_best_score, 0), ?),
    act2_best_difficulty = CASE
      WHEN ? > COALESCE(act2_best_score, 0) THEN ?
      WHEN ? = COALESCE(act2_best_score, 0) THEN MAX(COALESCE(act2_best_difficulty, 0), ?)
      ELSE COALESCE(act2_best_difficulty, 0) END,
    act2_max_stage = MAX(COALESCE(act2_max_stage, 0), ?),
    wins_count = wins_count + ?,
    total_damage = total_damage + ?,
    updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?`;

// Duplicate protection: the score UPSERT is gated on the run receipt not existing yet.
// The receipt itself is inserted in the same batch right after, so a retried run_id
// neither bumps counters nor leaves a receipt without a score (and vice versa).
const SCORE_UPSERT_ONCE = `INSERT INTO game_scores ${SCORE_COLUMNS}
    SELECT ${SCORE_VALUES}
    WHERE NOT EXISTS (SELECT 1 FROM game_run_receipts WHERE user_id = ? AND run_id = ?)
    ${SCORE_CONFLICT}`;

export interface SubmitGameRunArgs {
  userId: number;
  username: string;
  displayName: string;
  score: number;
  stage: number;
  won: boolean;
  turns: number;
  damage: number;
  mode?: string;
  endlessWave?: number;
  runId?: string;
  difficulty?: number;
  /** Story act the run is currently in (1 or 2). Defaults to the campaign stage mapping. */
  act?: number;
  /** Points earned within the current act; falls back to `score` for old clients. */
  actScore?: number;
  /** New cumulative damage since the previous post for this run. */
  damageDelta?: number;
  /** Filled by submitGameRun so the route can distinguish a new receipt from a concurrent duplicate. */
  receiptState?: { existed: boolean; created: boolean; winClaimed?: boolean };
}

function toInt(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
}

function bestTurns(row: Record<string, unknown>): number | null {
  const bt = Number(row.best_turns ?? 0);
  return bt > 0 && bt < TURN_RECORD_NONE ? bt : null;
}

function crownFor(crowns: unknown, userId: number): number {
  if (!crowns) return 0;
  if (crowns instanceof Map) return Number(crowns.get(userId) ?? 0);
  return Number((crowns as Record<number, number>)[userId] ?? 0);
}

export async function submitGameRun(env: Env, args: SubmitGameRunArgs): Promise<GameStats> {
  const userId = toInt(args.userId);
  const cleanUser = String(args.username || "").trim().replace(/^@+/, "");
  const cleanName = (String(args.displayName || "") || cleanUser || `Игрок ${userId}`).slice(0, 120);
  const score = Math.max(0, toInt(args.score));
  const maxStage = finalCampaignStage() || 12;
  const stage = Math.max(0, Math.min(maxStage, toInt(args.stage)));
  const turns = Math.max(1, toInt(args.turns));
  const damage = Math.max(0, toInt(args.damage));
  const isEndless = args.mode === "endless";
  const eScore = isEndless ? score : 0;
  const eWave = isEndless ? Math.max(0, toInt(args.endlessWave)) : 0;
  const sScore = isEndless ? 0 : score;
  const sStage = isEndless ? 0 : stage;
  const winInc = !isEndless && args.won ? 1 : 0;
  // The route sanitizes raw act_score, clamps it to the run's raw score and applies
  // the hardmode multiplier there; store the values as given.
  const difficulty = Math.max(0, Math.min(10, toInt(args.difficulty)));
  const actRaw = toInt(args.act);
  const act = actRaw === 1 || actRaw === 2 ? actRaw : actForStage(stage);
  const actScore = isEndless ? 0 : Math.max(0, Math.min(999999, toInt(args.actScore ?? args.score)));
  const actDifficulty = actScore > 0 ? difficulty : 0;
  const inAct1 = !isEndless && act === 1;
  const a1Score = inAct1 ? actScore : 0;
  const a1Diff = inAct1 ? actDifficulty : 0;
  const a1Stage = inAct1 ? stage : 0;
  const a2Score = !isEndless && act === 2 ? actScore : 0;
  const a2Diff = !isEndless && act === 2 ? actDifficulty : 0;
  const a2Stage = !isEndless && act === 2 ? stage : 0;
  const winTurns = !isEndless && args.won ? turns : TURN_RECORD_NONE;
  const runId = String(args.runId ?? "").trim().slice(0, 64);

  const params = [userId, cleanUser, cleanName, sScore, sStage, winInc, winTurns, damage, eScore, eWave, a1Score, a1Diff, a1Stage, a2Score, a2Diff, a2Stage];
  const existingReceipt = runId
    ? await first<{ won: number }>(env, "SELECT won FROM game_run_receipts WHERE user_id = ? AND run_id = ?", userId, runId)
    : null;
  if (args.receiptState) {
    args.receiptState.existed = Boolean(existingReceipt);
    args.receiptState.created = false;
  }
  if (runId && existingReceipt) {
    // The final win is often a second post for the same run: the first post
    // created the receipt without a win. Claim it once, then add it to the row.
    const claimedWin = !isEndless && args.won
      ? await run(env, "UPDATE game_run_receipts SET won = 1 WHERE user_id = ? AND run_id = ? AND won = 0", userId, runId)
      : 0;
    const winAdd = claimedWin === 1 ? 1 : 0;
    if (args.receiptState) args.receiptState.winClaimed = winAdd === 1;
    const damageAdd = Math.max(0, toInt(args.damageDelta));
    await run(
      env, SCORE_PROGRESS,
      cleanUser, cleanName, sScore, sStage, winTurns, winTurns, eScore, eWave,
      a1Score, a1Score, a1Diff, a1Score, a1Diff, a1Stage,
      a2Score, a2Score, a2Diff, a2Score, a2Diff, a2Stage,
      winAdd, damageAdd, userId,
    );
  } else {
    const statements = [
      runId
        ? stmt(env, SCORE_UPSERT_ONCE, ...params, userId, runId)
        : stmt(env, SCORE_UPSERT, ...params),
    ];
    if (runId) {
      statements.push(stmt(env, "INSERT OR IGNORE INTO game_run_receipts (user_id, run_id, won) VALUES (?, ?, ?)", userId, runId, winInc));
    }
    try {
      const results = await batch(env, statements);
      if (args.receiptState && runId) {
        args.receiptState.created = Number((results[1] as any)?.meta?.changes || 0) > 0;
        if (args.receiptState.created) args.receiptState.winClaimed = winInc > 0;
      }
    } catch (e) {
      console.error("submitGameRun:", e);
    }
  }

  return (
    (await getPlayerGameStats(env, userId)) ?? {
      user_id: userId,
      username: cleanUser,
      display_name: cleanName,
      best_score: sScore,
      max_stage: sStage,
      wins_count: winInc,
      best_turns: winTurns < TURN_RECORD_NONE ? winTurns : null,
      total_runs: 1,
      total_damage: damage,
      endless_best_score: eScore,
      endless_best_wave: eWave,
      act1_best_score: a1Score,
      act1_best_difficulty: a1Diff,
      act1_max_stage: a1Stage,
      act2_best_score: a2Score,
      act2_best_difficulty: a2Diff,
      act2_max_stage: a2Stage,
      leaderboard_score: a1Score + a2Score,
    }
  );
}

export async function getRunReceipt(
  env: Env,
  userId: number,
  runId: string,
): Promise<{ won: number } | null> {
  if (!runId) return null;
  return first<{ won: number }>(
    env,
    "SELECT won FROM game_run_receipts WHERE user_id = ? AND run_id = ?",
    toInt(userId),
    String(runId).slice(0, 64),
  );
}

// Returns true only for the request that won the INSERT. A concurrent duplicate
// with the same cumulative run total / win flags gets false and pays nothing.
// One score post at a time per run. The winner computes the damage delta and
// pays rewards; a concurrent duplicate waits for the next retry instead of
// double-paying. A stale lock expires after 30 seconds.
export async function acquireScoreLock(env: Env, userId: number, runId: string): Promise<boolean> {
  const uid = toInt(userId);
  const rid = String(runId || "").slice(0, 64);
  if (!uid || !rid) return false;
  const now = Date.now();
  try {
    const changed = await run(
      env,
      `INSERT INTO game_run_locks (user_id, run_id, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id, run_id) DO UPDATE SET expires_at = excluded.expires_at
       WHERE game_run_locks.expires_at < ?`,
      uid, rid, now + 30_000, now,
    );
    return changed > 0;
  } catch (e) {
    console.error("acquireScoreLock:", e);
    return false;
  }
}

export async function releaseScoreLock(env: Env, userId: number, runId: string): Promise<void> {
  const uid = toInt(userId);
  const rid = String(runId || "").slice(0, 64);
  if (!uid || !rid) return;
  try {
    await run(env, "DELETE FROM game_run_locks WHERE user_id = ? AND run_id = ?", uid, rid);
  } catch (e) {
    console.error("releaseScoreLock:", e);
  }
}

export async function claimRunReward(
  env: Env,
  userId: number,
  runId: string,
  claimKey: string,
): Promise<boolean> {
  const uid = toInt(userId);
  const rid = String(runId || "").slice(0, 64);
  const key = String(claimKey || "").slice(0, 120);
  if (!uid || !rid || !key) return false;
  try {
    const inserted = await run(
      env,
      "INSERT OR IGNORE INTO game_run_reward_claims (user_id, run_id, claim_key) VALUES (?, ?, ?)",
      uid, rid, key,
    );
    return inserted > 0;
  } catch (e) {
    // Fail closed: if the claim cannot be recorded, paying out risks a duplicate reward.
    console.error("claimRunReward:", e);
    return false;
  }
}

export async function saveBattleLog(
  env: Env,
  args: {
    userId: number;
    runId: string;
    mode: string;
    stage: number;
    battleDamage: number;
    log: Array<Record<string, number>>;
  },
): Promise<boolean> {
  try {
    const json = JSON.stringify(args.log).slice(0, 20_000);
    await run(
      env,
      `INSERT OR IGNORE INTO game_battle_logs
         (user_id, run_id, mode, stage, battle_damage, log_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      toInt(args.userId),
      String(args.runId || "").slice(0, 64),
      String(args.mode || "story").slice(0, 16),
      Math.max(0, Math.min(12, Math.trunc(args.stage || 0))),
      Math.max(0, Math.trunc(args.battleDamage || 0)),
      json,
    );
    return true;
  } catch (e) {
    // Observability must never block the reward path.
    console.error("saveBattleLog:", e);
    return false;
  }
}

export async function getPlayerGameStats(env: Env, userId: number): Promise<GameStats | null> {
  const row = await first<Record<string, unknown>>(
    env,
    `SELECT user_id, username, display_name, best_score, max_stage, wins_count, best_turns, total_runs, total_damage,
            COALESCE(endless_best_score, 0) AS endless_best_score, COALESCE(endless_best_wave, 0) AS endless_best_wave,
            COALESCE(act1_best_score, 0) AS act1_best_score,
            COALESCE(act1_best_difficulty, 0) AS act1_best_difficulty,
            COALESCE(act1_max_stage, 0) AS act1_max_stage,
            COALESCE(act2_best_score, 0) AS act2_best_score,
            COALESCE(act2_best_difficulty, 0) AS act2_best_difficulty,
            COALESCE(act2_max_stage, 0) AS act2_max_stage,
            COALESCE(verified_battles, 0) AS verified_battles,
            COALESCE(verified_damage, 0) AS verified_damage,
            COALESCE(verified_score, 0) AS verified_score,
            COALESCE(verified_max_stage, 0) AS verified_max_stage,
            COALESCE(verified_endless_score, 0) AS verified_endless_score,
            COALESCE(verified_endless_wave, 0) AS verified_endless_wave,
            COALESCE(verification_status, 'legacy') AS verification_status,
            ${LB_SCORE_SQL} AS leaderboard_score
     FROM game_scores WHERE user_id = ?`,
    toInt(userId),
  );
  if (!row) return null;
  return {
    user_id: Number(row.user_id),
    username: String(row.username || ""),
    display_name: String(row.display_name || "Игрок"),
    best_score: Number(row.best_score || 0),
    max_stage: Number(row.max_stage || 0),
    wins_count: Number(row.wins_count || 0),
    best_turns: bestTurns(row),
    total_runs: Number(row.total_runs || 0),
    total_damage: Number(row.total_damage || 0),
    endless_best_score: Number(row.endless_best_score || 0),
    endless_best_wave: Number(row.endless_best_wave || 0),
    act1_best_score: Number(row.act1_best_score || 0),
    act1_best_difficulty: Number(row.act1_best_difficulty || 0),
    act1_max_stage: Number(row.act1_max_stage || 0),
    act2_best_score: Number(row.act2_best_score || 0),
    act2_best_difficulty: Number(row.act2_best_difficulty || 0),
    act2_max_stage: Number(row.act2_max_stage || 0),
    leaderboard_score: Number(row.leaderboard_score || 0),
    verified_battles: Number(row.verified_battles || 0),
    verified_damage: Number(row.verified_damage || 0),
    verified_score: Number(row.verified_score || 0),
    verified_max_stage: Number(row.verified_max_stage || 0),
    verified_endless_score: Number(row.verified_endless_score || 0),
    verified_endless_wave: Number(row.verified_endless_wave || 0),
    verification_status: (String(row.verification_status || "legacy") as GameStats["verification_status"]),
  };
}

export async function getGameLeaderboard(env: Env, limit = 50, eventId?: string | null): Promise<AnyObj[]> {
  const rows = await all<Record<string, unknown>>(
    env,
    `SELECT user_id, username, display_name, best_score, max_stage, wins_count, best_turns, total_runs, total_damage,
            COALESCE(act1_best_score, 0) AS act1_best_score,
            COALESCE(act1_best_difficulty, 0) AS act1_best_difficulty,
            COALESCE(act1_max_stage, 0) AS act1_max_stage,
            COALESCE(act2_best_score, 0) AS act2_best_score,
            COALESCE(act2_best_difficulty, 0) AS act2_best_difficulty,
            COALESCE(act2_max_stage, 0) AS act2_max_stage,
            COALESCE(verified_battles, 0) AS verified_battles,
            COALESCE(verified_damage, 0) AS verified_damage,
            COALESCE(verified_score, 0) AS verified_score,
            COALESCE(verification_status, 'legacy') AS verification_status,
            ${LB_SCORE_SQL} AS leaderboard_score
     FROM game_scores
     WHERE COALESCE(hidden_from_leaderboard, 0) = 0
     ORDER BY leaderboard_score DESC, wins_count DESC, best_turns ASC, max_stage DESC, user_id ASC
     LIMIT ?`,
    Math.max(1, toInt(limit) || 50),
  );
  const crowns = await getRaidTop3Ids(env, eventId);
  return rows.map((row, idx) => ({
    rank: idx + 1,
    user_id: Number(row.user_id),
    username: String(row.username || ""),
    display_name: String(row.display_name || "Игрок"),
    best_score: Number(row.best_score || 0),
    max_stage: Number(row.max_stage || 0),
    wins_count: Number(row.wins_count || 0),
    best_turns: bestTurns(row),
    total_runs: Number(row.total_runs || 0),
    total_damage: Number(row.total_damage || 0),
    act1_best_score: Number(row.act1_best_score || 0),
    act1_best_difficulty: Number(row.act1_best_difficulty || 0),
    act1_max_stage: Number(row.act1_max_stage || 0),
    act2_best_score: Number(row.act2_best_score || 0),
    act2_best_difficulty: Number(row.act2_best_difficulty || 0),
    act2_max_stage: Number(row.act2_max_stage || 0),
    leaderboard_score: Number(row.leaderboard_score || 0),
    verified_battles: Number(row.verified_battles || 0),
    verified_damage: Number(row.verified_damage || 0),
    verified_score: Number(row.verified_score || 0),
    verification_status: String(row.verification_status || "legacy"),
    raid_crown: crownFor(crowns, Number(row.user_id)),
  }));
}

export async function getEndlessLeaderboard(env: Env, limit = 50, eventId?: string | null): Promise<AnyObj[]> {
  const rows = await all<Record<string, unknown>>(
    env,
    `SELECT user_id, username, display_name,
            COALESCE(endless_best_score, 0) AS endless_best_score,
            COALESCE(endless_best_wave, 0) AS endless_best_wave,
            COALESCE(verified_battles, 0) AS verified_battles,
            COALESCE(verified_endless_score, 0) AS verified_endless_score,
            COALESCE(verified_endless_wave, 0) AS verified_endless_wave,
            COALESCE(verification_status, 'legacy') AS verification_status
     FROM game_scores
     WHERE COALESCE(hidden_from_leaderboard, 0) = 0
       AND (COALESCE(endless_best_score, 0) > 0 OR COALESCE(endless_best_wave, 0) > 0)
     ORDER BY
       CASE WHEN COALESCE(verified_endless_wave, 0) > 0 THEN 0 ELSE 1 END ASC,
       CASE WHEN COALESCE(verified_endless_wave, 0) > 0 THEN verified_endless_wave ELSE 0 END DESC,
       CASE WHEN COALESCE(verified_endless_wave, 0) > 0 THEN verified_endless_score ELSE 0 END DESC,
       endless_best_wave DESC, endless_best_score DESC, user_id ASC
     LIMIT ?`,
    Math.max(1, toInt(limit) || 50),
  );
  const crowns = await getRaidTop3Ids(env, eventId);
  return rows.map((row, idx) => ({
    rank: idx + 1,
    user_id: Number(row.user_id),
    username: String(row.username || ""),
    display_name: String(row.display_name || "Игрок"),
    endless_best_score: Number(row.endless_best_score || 0),
    endless_best_wave: Number(row.endless_best_wave || 0),
    verified_battles: Number(row.verified_battles || 0),
    verified_endless_score: Number(row.verified_endless_score || 0),
    verified_endless_wave: Number(row.verified_endless_wave || 0),
    verification_status: String(row.verification_status || "legacy"),
    endless_verified: Number(row.verified_endless_wave || 0) > 0,
    endless_wave_source: Number(row.verified_endless_wave || 0) > 0 ? "verified" : "legacy",
    raid_crown: crownFor(crowns, Number(row.user_id)),
  }));
}

export async function getGameLeaderboardMeta(
  env: Env,
  userId?: number | null,
): Promise<{ total_players: number; player_rank: number | null }> {
  const countRow = await first<{ n: number }>(env, "SELECT COUNT(*) AS n FROM game_scores WHERE COALESCE(hidden_from_leaderboard, 0) = 0");
  const totalPlayers = Number(countRow?.n ?? 0);

  const uid = toInt(userId);
  if (!uid) return { total_players: totalPlayers, player_rank: null };

  const me = await first<Record<string, unknown>>(
    env,
    `SELECT ${LB_SCORE_SQL} AS lb_score,
            wins_count, COALESCE(best_turns, ${TURN_RECORD_NONE}) AS best_turns, max_stage
     FROM game_scores WHERE user_id = ?`,
    uid,
  );
  if (!me) return { total_players: totalPlayers, player_rank: null };

  const ls = Number(me.lb_score || 0);
  const wc = Number(me.wins_count || 0);
  const bt = Number(me.best_turns ?? TURN_RECORD_NONE);
  const ms = Number(me.max_stage || 0);
  const ahead = await first<{ n: number }>(
    env,
    `SELECT COUNT(*) AS n FROM (
       SELECT ${LB_SCORE_SQL} AS lb_score, wins_count,
              COALESCE(best_turns, ${TURN_RECORD_NONE}) AS best_turns, max_stage, user_id
       FROM game_scores
     )
     WHERE (
       lb_score > ?
       OR (lb_score = ? AND wins_count > ?)
       OR (lb_score = ? AND wins_count = ? AND best_turns < ?)
       OR (lb_score = ? AND wins_count = ? AND best_turns = ? AND max_stage > ?)
       OR (lb_score = ? AND wins_count = ? AND best_turns = ? AND max_stage = ? AND user_id < ?)
     )`,
    ls,
    ls,
    wc,
    ls,
    wc,
    bt,
    ls,
    wc,
    bt,
    ms,
    ls,
    wc,
    bt,
    ms,
    uid,
  );
  return { total_players: totalPlayers, player_rank: Number(ahead?.n ?? 0) + 1 };
}

export async function resetAllGameScoresKeepNames(env: Env): Promise<number> {
  const countRow = await first<{ n: number }>(env, "SELECT COUNT(*) AS n FROM game_scores WHERE COALESCE(hidden_from_leaderboard, 0) = 0");
  await run(
    env,
    `UPDATE game_scores
     SET best_score = 0,
         max_stage = 0,
         wins_count = 0,
         best_turns = ${TURN_RECORD_NONE},
         total_runs = 0,
         total_damage = 0,
         endless_best_score = 0,
         endless_best_wave = 0,
         act1_best_score = 0, act1_best_difficulty = 0, act1_max_stage = 0,
         act2_best_score = 0, act2_best_difficulty = 0, act2_max_stage = 0,
         verified_battles = 0, verified_damage = 0, verified_score = 0,
         verified_max_stage = 0, verified_endless_score = 0, verified_endless_wave = 0,
         verification_status = 'legacy',
         updated_at = CURRENT_TIMESTAMP`,
  );
  return Number(countRow?.n ?? 0);
}

// Raid tables are intentionally excluded: reset_raid_event owns them (completions_count
// is the barrier that prevents paying solo rewards twice).
const PLAYER_META_WIPE_TABLES = [
  "player_meta",
  "player_talents",
  "player_cards",
  "player_allies",
  "player_achievements",
  "player_gacha_pity",
  "player_daily_shop",
  "player_decks",
  "game_saves",
];

export async function resetAllPlayerProgressKeepNames(env: Env): Promise<void> {
  await resetAllGameScoresKeepNames(env);
  await batch(env, [
    ...PLAYER_META_WIPE_TABLES.map((tbl) => stmt(env, `DELETE FROM ${tbl}`)),
    // Old run receipts must go with the progress: otherwise a replay stays silent forever.
    stmt(env, "DELETE FROM game_run_receipts"),
    stmt(env, "DELETE FROM game_run_reward_claims"),
    stmt(env, "DELETE FROM game_battle_logs"),
    stmt(env, "DELETE FROM game_battle_results"),
  ]);
}

export async function adminResetSinglePlayerKeepName(env: Env, userId: number): Promise<AnyObj | null> {
  const uid = toInt(userId);
  await batch(env, [
    stmt(
      env,
      `UPDATE game_scores
       SET best_score = 0, max_stage = 0, wins_count = 0,
           best_turns = ${TURN_RECORD_NONE}, total_runs = 0, total_damage = 0,
           endless_best_score = 0, endless_best_wave = 0,
           act1_best_score = 0, act1_best_difficulty = 0, act1_max_stage = 0,
           act2_best_score = 0, act2_best_difficulty = 0, act2_max_stage = 0,
           verified_battles = 0, verified_damage = 0, verified_score = 0,
           verified_max_stage = 0, verified_endless_score = 0, verified_endless_wave = 0,
           verification_status = 'legacy',
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?`,
      uid,
    ),
    stmt(env, "DELETE FROM game_run_receipts WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_run_reward_claims WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_battle_logs WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_battle_results WHERE user_id = ?", uid),
  ]);
  return getPlayerGameStats(env, uid);
}

export async function adminDeleteGamePlayer(env: Env, userId: number): Promise<boolean> {
  const uid = toInt(userId);
  const before = await getPlayerGameStats(env, uid);
  if (!before) return false;
  await batch(env, [
    stmt(env, "DELETE FROM game_scores WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_run_receipts WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_run_reward_claims WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_battle_logs WHERE user_id = ?", uid),
    stmt(env, "DELETE FROM game_battle_results WHERE user_id = ?", uid),
    ...PLAYER_META_WIPE_TABLES.map((tbl) => stmt(env, `DELETE FROM ${tbl} WHERE user_id = ?`, uid)),
    stmt(env, "DELETE FROM raid_solo_runs WHERE user_id = ?", uid),
  ]);
  return true;
}

const PLAYER_EDITABLE_FIELDS: Record<string, { kind: "int" | "str"; lo: number; hi: number }> = {
  display_name: { kind: "str", lo: 1, hi: 120 },
  best_score: { kind: "int", lo: 0, hi: 999999 },
  max_stage: { kind: "int", lo: 0, hi: 12 },
  wins_count: { kind: "int", lo: 0, hi: 99999 },
  best_turns: { kind: "int", lo: 1, hi: 9999 },
  total_runs: { kind: "int", lo: 0, hi: 99999 },
  total_damage: { kind: "int", lo: 0, hi: 9999999 },
  endless_best_score: { kind: "int", lo: 0, hi: 9999999 },
  endless_best_wave: { kind: "int", lo: 0, hi: 999 },
  act1_best_score: { kind: "int", lo: 0, hi: 999999 },
  act1_best_difficulty: { kind: "int", lo: 0, hi: 10 },
  act1_max_stage: { kind: "int", lo: 0, hi: 12 },
  act2_best_score: { kind: "int", lo: 0, hi: 999999 },
  act2_best_difficulty: { kind: "int", lo: 0, hi: 10 },
  act2_max_stage: { kind: "int", lo: 0, hi: 12 },
};

export async function adminUpdatePlayerScore(
  env: Env,
  userId: number,
  field: string,
  value: unknown,
): Promise<AnyObj | null> {
  const spec = PLAYER_EDITABLE_FIELDS[field];
  if (!spec) throw new Error(`Недопустимое поле игрока: ${field}`);
  let clean: string | number;
  if (spec.kind === "int") {
    clean = Math.max(spec.lo, Math.min(spec.hi, toInt(value)));
  } else {
    clean = String(value ?? "").trim().slice(0, spec.hi);
    if (!clean) throw new Error("Пустое имя недопустимо");
  }
  const uid = toInt(userId);
  await run(env, `UPDATE game_scores SET ${field} = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`, clean, uid);
  return (await getPlayerGameStats(env, uid)) as AnyObj | null;
}

export async function getGameAggregateStats(env: Env): Promise<AnyObj> {
  const r =
    (await first<Record<string, unknown>>(
      env,
      `SELECT COUNT(*) AS total_players,
              COALESCE(SUM(total_runs), 0) AS total_runs,
              COALESCE(SUM(wins_count), 0) AS total_wins,
              COALESCE(SUM(total_damage), 0) AS total_damage,
              COALESCE(SUM(verified_damage), 0) AS verified_damage,
              COALESCE(MAX(best_score), 0) AS top_score,
              COALESCE(SUM(CASE WHEN wins_count > 0 THEN 1 ELSE 0 END), 0) AS winners_count,
              COALESCE(SUM(CASE WHEN total_runs > 0 THEN 1 ELSE 0 END), 0) AS active_players
       FROM game_scores`,
    )) ?? {};
  const stageRows = await all<Record<string, unknown>>(
    env,
    "SELECT max_stage, COUNT(*) AS n FROM game_scores GROUP BY max_stage ORDER BY max_stage",
  );
  const er =
    (await first<Record<string, unknown>>(
      env,
      `SELECT COUNT(*) AS endless_players,
              COALESCE(MAX(endless_best_wave), 0) AS max_endless_wave,
              COALESCE(MAX(endless_best_score), 0) AS top_endless_score
       FROM game_scores
       WHERE COALESCE(endless_best_score, 0) > 0 OR COALESCE(endless_best_wave, 0) > 0`,
    )) ?? {};

  const stageCounts: Record<number, number> = {};
  for (const row of stageRows) {
    stageCounts[Number(row.max_stage || 0)] = Number(row.n || 0);
  }
  return {
    total_players: toInt(r.total_players),
    total_runs: toInt(r.total_runs),
    total_wins: toInt(r.total_wins),
    total_damage: toInt(r.total_damage),
    verified_damage: toInt(r.verified_damage),
    top_score: toInt(r.top_score),
    winners_count: toInt(r.winners_count),
    active_players: toInt(r.active_players),
    endless_players: toInt(er.endless_players),
    max_endless_wave: toInt(er.max_endless_wave),
    top_endless_score: toInt(er.top_endless_score),
    stage_counts: stageCounts,
  };
}

export async function saveGameDeck(env: Env, userId: number, deckJson: string): Promise<void> {
  if (!userId) return;
  const uid = Math.abs(toInt(userId));
  await run(
    env,
    `INSERT INTO player_decks (user_id, slot, deck_json, updated_at)
     VALUES (?, 1, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, slot) DO UPDATE SET
       deck_json = excluded.deck_json,
       updated_at = CURRENT_TIMESTAMP`,
    uid,
    deckJson,
  );
}

export async function getGameDeck(env: Env, userId: number): Promise<string | null> {
  if (!userId) return null;
  const uid = Math.abs(toInt(userId));
  const row = await first<{ deck_json: string | null }>(
    env,
    "SELECT deck_json FROM player_decks WHERE user_id = ? AND slot = 1",
    uid,
  );
  if (row?.deck_json && row.deck_json !== "{}") return row.deck_json;

  // Legacy decks lived in game_saves at -abs(uid); copy (don't delete) for rollback safety.
  const legacy = await getGameRun(env, -uid);
  if (!legacy) return null;
  try {
    await saveGameDeck(env, uid, legacy);
  } catch (e) {
    console.error(`Ошибка переноса старой колоды игрока ${uid}:`, e);
  }
  return legacy;
}

export async function saveGameRun(env: Env, userId: number, saveJson: string): Promise<void> {
  if (!userId) return;
  await run(
    env,
    `INSERT INTO game_saves (user_id, save_json, updated_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id) DO UPDATE SET
       save_json = excluded.save_json,
       updated_at = CURRENT_TIMESTAMP`,
    toInt(userId),
    saveJson,
  );
}

export async function getGameRun(env: Env, userId: number): Promise<string | null> {
  if (!userId) return null;
  const row = await first<{ save_json: string | null }>(
    env,
    "SELECT save_json FROM game_saves WHERE user_id = ?",
    toInt(userId),
  );
  return row?.save_json ?? null;
}

export async function clearGameRun(env: Env, userId: number): Promise<void> {
  if (!userId) return;
  await run(env, "DELETE FROM game_saves WHERE user_id = ?", toInt(userId));
}
