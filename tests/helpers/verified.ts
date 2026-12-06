import type { Env } from "../../src/env";
import { verifyGameToken } from "../../src/lib/token";
import { recordVerifiedBattle } from "../../src/db/verified-scores";
import { startEndlessRoute } from "../../src/combat/endless";
import { baseGameConfig } from "../../src/game/config";
import { queryTestDb, type TestEnv } from "./d1";

function int(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? n : 0;
}

function hardmodeScore(score: number, tier: number): number {
  return Math.max(0, Math.round(score * Math.round((1 + 0.3 * tier) * 10000) / 10000));
}

function storyBudget(stage: number, tier: number): number {
  const bosses = (baseGameConfig().bosses || []) as Array<Record<string, any>>;
  const idx = Math.max(0, Math.min(bosses.length - 1, Math.max(1, stage) - 1));
  const enemyHp = bosses.slice(0, idx + 1).reduce((sum, boss) => {
    const creeps = Array.isArray(boss.creeps)
      ? boss.creeps.reduce((total: number, c: any) => total + (Number(c?.max_hp) || 0), 0)
      : 0;
    return sum + (Number(boss.max_hp) || 0) + creeps;
  }, 0);
  return Math.max(1000, Math.round(enemyHp * (1 + 0.3 * tier) * 1.5) + 1000);
}

function unlockedTier(env: TestEnv, userId: number): number {
  const row = queryTestDb<{ stats: string }>(env, "SELECT stats FROM player_meta WHERE user_id = ?", userId)[0];
  try {
    const stats = JSON.parse(String(row?.stats || "{}"));
    const best = Number(stats.hardmode_best_tier ?? -1);
    return stats.act2_cleared || best >= 0 ? Math.min(10, Math.max(0, best + 1)) : 0;
  } catch {
    return 0;
  }
}

function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/**
 * Test fixture: seeds the same ledger that a successful server replay writes.
 * It is not a client API and cannot be reached from production code.
 */
export async function seedVerifiedScore(
  env: TestEnv,
  token: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (body.__unverified) return body;
  const payload = await verifyGameToken(token, env.BOT_TOKEN);
  if (!payload) return body;
  const userId = int(payload.uid);
  if (!userId) return body;
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return body;
  const mode = String(body.mode || "story") === "endless" ? "endless" : "story";
  if (mode === "endless") {
    await startEndlessRoute(env, {
      userId,
      runId,
      hero: "tanya",
      heroHp: 88,
      heroMaxHp: 88,
    });
  }
  const stage = Math.max(0, Math.min(12, int(body.stage)));
  let difficulty = Math.max(0, Math.min(10, int(body.difficulty)));
  if (mode === "story" && difficulty > unlockedTier(env, userId)) difficulty = 0;
  if (mode === "story" && stage > 1) {
    const prior = queryTestDb<{ max_stage: number }>(env, "SELECT max_stage FROM game_scores WHERE user_id = ?", userId)[0];
    const profile = queryTestDb<{ story_cleared_tanya: number }>(
      env,
      "SELECT story_cleared_tanya FROM player_meta WHERE user_id = ?",
      userId,
    )[0];
    const act2Entry = stage === 9 && Boolean(profile?.story_cleared_tanya);
    if (!act2Entry && Number(prior?.max_stage || 0) < stage - 1) return body;
  }
  const battleTurns = Math.max(1, int(body.battle_turns || body.turns || 1));
  const wantsFinal = mode === "story" && stage >= 12 && Boolean(body.won);
  if (wantsFinal && battleTurns < 24) return body;
  const battleWon = body.battle_won === undefined
    ? Boolean(body.won) && mode === "story" && stage < 12
    : Boolean(body.battle_won);
  const reportedDamage = Math.max(0, int(body.damage));
  const reportedScore = Math.max(0, int(body.score));
  const receipt = queryTestDb<{ server_damage: number; server_score: number }>(
    env,
    "SELECT server_damage, server_score FROM game_run_receipts WHERE user_id = ? AND run_id = ?",
    userId,
    runId,
  )[0];
  const cappedDamage = mode === "story"
    ? Math.min(reportedDamage, storyBudget(stage, difficulty))
    : battleWon ? reportedDamage : 0;
  const battleDamage = Math.max(0, cappedDamage - Number(receipt?.server_damage || 0));
  const battleScore = mode === "endless"
    ? (battleWon ? cappedDamage : 0)
    : Math.max(0, hardmodeScore(reportedScore, difficulty) - Number(receipt?.server_score || 0));
  const battleId = `test-${fingerprint({ runId, stage, difficulty, reportedScore, reportedDamage, won: body.won, battle_won: body.battle_won, turns: body.turns, wave: body.endless_wave })}`;
  const enemyKind = mode === "endless"
    ? "endless"
    : String(body.__serverEnemyKind || body.enemy_kind || (battleWon ? "creep" : ""));
  const clearedStage = mode === "story" && battleWon && (enemyKind === "boss" || stage >= 12) ? stage : 0;
  await recordVerifiedBattle(env, {
    userId,
    username: String(payload.un || ""),
    displayName: String(payload.fn || payload.un || `Player ${userId}`),
    runId,
    battleId,
    mode,
    stage,
    difficulty,
    enemyKind,
    damage: battleDamage,
    turns: battleTurns,
    score: battleScore,
    won: battleWon || wantsFinal,
    finalWon: wantsFinal,
    clearedStage,
    act: stage >= 9 ? 2 : 1,
    endlessWave: mode === "endless" && battleWon ? int(body.endless_wave) : 0,
  });
  return { ...body, battle_id: battleId };
}
