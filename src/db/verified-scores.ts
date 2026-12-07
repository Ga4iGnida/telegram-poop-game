import type { Env } from "../env";
import { batch, first, run, stmt } from "./client";

export interface VerifiedBattleInput {
  userId: number;
  username: string;
  displayName: string;
  runId: string;
  battleId: string;
  mode: string;
  stage: number;
  difficulty: number;
  enemyKind: string;
  damage: number;
  turns: number;
  score: number;
  won: boolean;
  finalWon: boolean;
  clearedStage: number;
  act: number;
  endlessWave?: number;
  /** True only when the caller derived the wave from the server-owned route. */
  endlessWaveTrusted?: boolean;
  /** Server-derived encounter slot key (e.g. story:stage:wave:bossId) to prevent replay scoring. */
  encounterKey?: string;
}

export interface VerifiedRunTotals {
  damage: number;
  score: number;
  act1_score: number;
  act2_score: number;
  turns: number;
  battles: number;
  max_stage: number;
  final_won: number;
  ended_cleared_stage?: number;
  endless_wave: number;
}

export interface VerifiedBattleResult extends VerifiedRunTotals {
  applied_now: boolean;
  duplicate: boolean;
  won_claimed: boolean;
  battle_damage: number;
  battle_turns: number;
  battle_won: boolean;
  battle_score: number;
  enemy_kind: string;
  stage: number;
  difficulty: number;
}

interface ReceiptRow {
  won: number;
  verified: number;
  server_damage: number;
  server_score: number;
  server_battles: number;
  server_max_stage: number;
}

function int(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
}

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

async function runTotals(env: Env, userId: number, runId: string): Promise<VerifiedRunTotals> {
  const row = await first<Record<string, unknown>>(
    env,
    `SELECT COALESCE(SUM(damage), 0) AS damage,
            COALESCE(SUM(score), 0) AS score,
            COALESCE(SUM(CASE WHEN act = 1 THEN score ELSE 0 END), 0) AS act1_score,
            COALESCE(SUM(CASE WHEN act = 2 THEN score ELSE 0 END), 0) AS act2_score,
            COALESCE(SUM(turns), 0) AS turns,
            COUNT(*) AS battles,
            COALESCE(MAX(cleared_stage), 0) AS max_stage,
            COALESCE(MAX(final_won), 0) AS final_won,
            COALESCE(MAX(endless_wave), 0) AS endless_wave
       FROM game_battle_results
      WHERE user_id = ? AND run_id = ?`,
    userId,
    runId,
  );
  return {
    damage: int(row?.damage),
    score: int(row?.score),
    act1_score: int(row?.act1_score),
    act2_score: int(row?.act2_score),
    turns: int(row?.turns),
    battles: int(row?.battles),
    max_stage: int(row?.max_stage),
    final_won: int(row?.final_won),
    endless_wave: int(row?.endless_wave),
  };
}

/**
 * Persists one server-replayed battle and folds only its *new* share into the
 * aggregate row. The unique battle key makes retries idempotent; the receipt
 * stores how much has already been applied so a crash between the ledger insert
 * and the aggregate update is repaired on the next call.
 */
export async function recordVerifiedBattle(env: Env, args: VerifiedBattleInput): Promise<VerifiedBattleResult | null> {
  const userId = int(args.userId);
  const runId = clean(args.runId, 64);
  const battleId = clean(args.battleId, 96);
  if (!userId || !runId || !battleId) return null;

  const encounterKey = clean(args.encounterKey, 96);
  const inserted = await run(
    env,
    `INSERT OR IGNORE INTO game_battle_results
       (user_id, run_id, battle_id, mode, stage, difficulty, enemy_kind,
        damage, turns, score, won, final_won, cleared_stage, act, encounter_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    runId,
    battleId,
    clean(args.mode, 16) || "story",
    Math.max(0, Math.min(12, int(args.stage))),
    Math.max(0, Math.min(10, int(args.difficulty))),
    clean(args.enemyKind, 24),
    Math.max(0, int(args.damage)),
    Math.max(1, int(args.turns)),
    Math.max(0, int(args.score)),
    args.won ? 1 : 0,
    args.finalWon ? 1 : 0,
    Math.max(0, Math.min(12, int(args.clearedStage))),
    int(args.act) === 2 ? 2 : 1,
    encounterKey,
  );
  const existing = await first<{ applied: number }>(
    env,
    "SELECT applied FROM game_battle_results WHERE user_id = ? AND run_id = ? AND battle_id = ?",
    userId,
    runId,
    battleId,
  );
  if (!existing) return null;

  // Claim the single application slot atomically. A stale claim (crashed
  // worker) can be reclaimed after 30 seconds; completed rows stay at 2.
  const claimed = await run(
    env,
    `UPDATE game_battle_results
        SET applied = 1, applied_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND run_id = ? AND battle_id = ?
        AND (applied = 0 OR (applied = 1 AND applied_at < datetime('now', '-30 seconds')))`,
    userId,
    runId,
    battleId,
  );
  let totals = await runTotals(env, userId, runId);
  if (claimed <= 0) {
    return {
      ...totals,
      applied_now: false,
      duplicate: !inserted,
      won_claimed: Number(totals.final_won) > 0,
      battle_damage: Math.max(0, int(args.damage)),
      battle_turns: Math.max(1, int(args.turns)),
      battle_won: Boolean(args.won),
      battle_score: Math.max(0, int(args.score)),
      enemy_kind: clean(args.enemyKind, 24),
      stage: Math.max(0, Math.min(12, int(args.stage))),
      difficulty: Math.max(0, Math.min(10, int(args.difficulty))),
    };
  }
  if (args.mode === "endless") {
    // Count verified won encounters only. A posted wave (or damage) cannot
    // jump the leaderboard; camp/trader nodes are not counted, so this is a
    // conservative floor rather than a client-controlled number.
    const suppliedWave = Math.max(0, Math.min(9999, int(args.endlessWave)));
    const wave = args.won
      ? Math.max(1, args.endlessWaveTrusted ? suppliedWave : Math.min(9999, totals.battles))
      : Math.max(0, totals.endless_wave);
    await run(
      env,
      `UPDATE game_battle_results SET endless_wave = MAX(endless_wave, ?)
        WHERE user_id = ? AND run_id = ?`,
      wave,
      userId,
      runId,
    );
    totals = await runTotals(env, userId, runId);
  }

  const receipt = await first<ReceiptRow>(
    env,
    `SELECT won, verified, server_damage, server_score, server_battles, server_max_stage
       FROM game_run_receipts WHERE user_id = ? AND run_id = ?`,
    userId,
    runId,
  );
  const newRun = !receipt;
  const appliedBattles = Number(receipt?.server_battles || 0);
  const previousDamage = Number(receipt?.server_damage || 0);
  const newBattles = Math.max(0, totals.battles - appliedBattles);
  const deltaDamage = Math.max(0, totals.damage - previousDamage);
  const winAdd = Boolean(args.finalWon) && (newRun ? true : Number(receipt?.won || 0) === 0);

  const cleanUser = clean(args.username, 64).replace(/^@+/, "");
  const cleanName = (clean(args.displayName, 120) || cleanUser || `Player ${userId}`);
  const difficulty = Math.max(0, Math.min(10, int(args.difficulty)));
  const runWon = Number(totals.final_won) > 0;
  const winTurns = runWon ? Math.max(1, totals.turns) : 9999;
  const isEndless = args.mode === "endless";
  const storyScore = isEndless ? 0 : totals.score;
  const storyMaxStage = isEndless ? 0 : totals.max_stage;
  const act1 = !isEndless && Number(totals.act1_score) > 0;
  const act2 = !isEndless && Number(totals.act2_score) > 0;
  const act1Stage = act1 ? Math.min(totals.max_stage, 8) : 0;
  const act2Stage = act2 ? totals.max_stage : 0;
  const act1Score = isEndless ? 0 : totals.act1_score;
  const act2Score = isEndless ? 0 : totals.act2_score;

  const statements = [
    stmt(
      env,
      `INSERT OR IGNORE INTO game_scores
         (user_id, username, display_name, best_turns)
       VALUES (?, ?, ?, 9999)`,
      userId,
      cleanUser,
      cleanName,
    ),
    stmt(
      env,
      `UPDATE game_scores SET
         username = ?,
         display_name = ?,
         best_score = MAX(COALESCE(best_score, 0), ?),
         max_stage = MAX(COALESCE(max_stage, 0), ?),
         wins_count = COALESCE(wins_count, 0) + ?,
         best_turns = CASE WHEN ? > 0 THEN MIN(COALESCE(best_turns, 9999), ?) ELSE best_turns END,
         total_runs = COALESCE(total_runs, 0) + ?,
         total_damage = COALESCE(total_damage, 0) + ?,
         endless_best_score = CASE WHEN ? THEN MAX(COALESCE(endless_best_score, 0), ?) ELSE COALESCE(endless_best_score, 0) END,
         endless_best_wave = CASE WHEN ? THEN MAX(COALESCE(endless_best_wave, 0), ?) ELSE COALESCE(endless_best_wave, 0) END,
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
         verified_battles = COALESCE(verified_battles, 0) + ?,
         verified_damage = COALESCE(verified_damage, 0) + ?,
         verified_score = MAX(COALESCE(verified_score, 0), ?),
         verified_max_stage = MAX(COALESCE(verified_max_stage, 0), ?),
         verified_endless_score = CASE WHEN ? THEN MAX(COALESCE(verified_endless_score, 0), ?) ELSE COALESCE(verified_endless_score, 0) END,
         verified_endless_wave = CASE WHEN ? THEN MAX(COALESCE(verified_endless_wave, 0), ?) ELSE COALESCE(verified_endless_wave, 0) END,
         verification_status = CASE
           WHEN COALESCE(verification_status, 'legacy') = 'mixed' THEN 'mixed'
           WHEN COALESCE(verified_battles, 0) = 0
             AND (COALESCE(total_damage, 0) > 0 OR COALESCE(best_score, 0) > 0 OR COALESCE(total_runs, 0) > 0)
           THEN 'mixed' ELSE 'verified' END,
         updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?`,
      cleanUser,
      cleanName,
      storyScore,
      storyMaxStage,
      winAdd ? 1 : 0,
      runWon ? 1 : 0,
      winTurns,
      newRun ? 1 : 0,
      deltaDamage,
      isEndless ? 1 : 0,
      totals.score,
      isEndless ? 1 : 0,
      totals.endless_wave,
      act1Score,
      act1Score,
      difficulty,
      act1Score,
      difficulty,
      act1Stage,
      act2Score,
      act2Score,
      difficulty,
      act2Score,
      difficulty,
      act2Stage,
      newBattles,
      deltaDamage,
      storyScore,
      storyMaxStage,
      isEndless ? 1 : 0,
      totals.score,
      isEndless ? 1 : 0,
      totals.endless_wave,
      userId,
    ),
    stmt(
      env,
      `INSERT INTO game_run_receipts
         (user_id, run_id, won, verified, server_damage, server_score,
          server_act1_score, server_act2_score, server_turns, server_battles,
          server_max_stage, server_endless_wave)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, run_id) DO UPDATE SET
         won = CASE WHEN excluded.won = 1 THEN 1 ELSE game_run_receipts.won END,
         verified = 1,
         server_damage = excluded.server_damage,
         server_score = excluded.server_score,
         server_act1_score = excluded.server_act1_score,
         server_act2_score = excluded.server_act2_score,
         server_turns = excluded.server_turns,
         server_battles = excluded.server_battles,
         server_max_stage = excluded.server_max_stage,
         server_endless_wave = excluded.server_endless_wave`,
      userId,
      runId,
      winAdd || (newRun && args.finalWon) ? 1 : 0,
      totals.damage,
      totals.score,
      totals.act1_score,
      totals.act2_score,
      totals.turns,
      totals.battles,
      totals.max_stage,
      totals.endless_wave,
    ),
    stmt(
      env,
      "UPDATE game_battle_results SET applied = 2, applied_at = CURRENT_TIMESTAMP WHERE user_id = ? AND run_id = ? AND battle_id = ?",
      userId,
      runId,
      battleId,
    ),
  ];
  await batch(env, statements);

  return {
    ...totals,
    applied_now: true,
    duplicate: !inserted,
    won_claimed: winAdd,
    battle_damage: Math.max(0, int(args.damage)),
    battle_turns: Math.max(1, int(args.turns)),
    battle_won: Boolean(args.won),
    battle_score: Math.max(0, int(args.score)),
    enemy_kind: clean(args.enemyKind, 24),
    stage: Math.max(0, Math.min(12, int(args.stage))),
    difficulty: Math.max(0, Math.min(10, int(args.difficulty))),
  };
}

export async function getVerifiedBattleResult(
  env: Env,
  userId: number,
  runId: string,
  battleId: string,
): Promise<(VerifiedRunTotals & {
  applied: boolean;
  battle_won: boolean;
  battle_score: number;
  battle_damage: number;
  battle_turns: number;
  enemy_kind: string;
  mode: string;
  stage: number;
  difficulty: number;
}) | null> {
  const row = await first<Record<string, unknown>>(
    env,
    `SELECT damage, turns, score, won, final_won, cleared_stage, applied, enemy_kind, mode, stage, difficulty, endless_wave
       FROM game_battle_results
      WHERE user_id = ? AND run_id = ? AND battle_id = ?`,
    int(userId),
    clean(runId, 64),
    clean(battleId, 96),
  );
  if (!row) return null;
  return {
    damage: int(row.damage),
    score: int(row.score),
    act1_score: 0,
    act2_score: 0,
    turns: int(row.turns),
    battles: 1,
    max_stage: int(row.stage),
    final_won: int(row.final_won),
    ended_cleared_stage: int(row.cleared_stage),
    endless_wave: int(row.endless_wave),
    applied: Boolean(row.applied),
    battle_won: Boolean(row.won),
    battle_score: int(row.score),
    battle_damage: int(row.damage),
    battle_turns: int(row.turns),
    enemy_kind: String(row.enemy_kind || ""),
    mode: String(row.mode || ""),
    stage: int(row.stage),
    difficulty: int(row.difficulty),
  };
}
