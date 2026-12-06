import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import { seedVerifiedScore } from "./helpers/verified";
import { signGameToken } from "../src/lib/token";
import { recordVerifiedBattle } from "../src/db/verified-scores";
import { scoreVerifiedBattle } from "../src/combat/scoring";
import { baseGameConfig } from "../src/game/config";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function token(env: TestEnv, uid: number) {
  return signGameToken({ uid, un: `user${uid}`, fn: `User ${uid}` }, env.BOT_TOKEN);
}

async function postRaw(env: TestEnv, tok: string, body: Record<string, unknown>) {
  const res = await worker.fetch(
    new Request("https://example.test/api/game/score", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: tok, ...body }),
    }),
    env,
    ctx,
  );
  return { status: res.status, data: await res.json() as any };
}

describe("PHASE 5 score integrity", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  it("rejects forged cumulative damage and score without verified combat", async () => {
    const uid = 201;
    const tok = await token(env, uid);
    const res = await postRaw(env, tok, {
      mode: "story", stage: 1, won: true, battle_won: true,
      turns: 30, battle_turns: 30, damage: 999999, battle_damage: 999999,
      score: 999999, act_score: 999999, run_id: "forged-cumulative",
    });
    expect(res.status).toBe(200);
    expect(res.data.accepted).toBe(false);
    expect(res.data.verification).toBe("legacy");
    expect(res.data.legacy).toBe(true);
    expect(res.data.reward_blocked).toBe("legacy");
    expect(res.data.stats.total_damage).toBe(0);
    expect(res.data.stats.best_score).toBe(0);
    expect(res.data.meta_rewards).toBeFalsy();
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM game_battle_results WHERE user_id = ?", uid)[0]).toEqual({ n: 0 });
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM game_scores WHERE user_id = ?", uid)[0]).toEqual({ n: 0 });
  });

  it("ignores the legacy body.combat transcript on /score", async () => {
    const uid = 205;
    const tok = await token(env, uid);
    const res = await postRaw(env, tok, {
      mode: "story",
      stage: 1,
      run_id: "legacy-transcript",
      battle_id: "legacy-battle",
      combat: {
        battle_id: "legacy-battle",
        ticket: "old-style-ticket",
        setup: {},
        actions: [],
        claimed: { damage: 9999, turns: 1, won: true },
      },
    });
    expect(res.status).toBe(200);
    expect(res.data.accepted).toBe(false);
    expect(res.data.verification).toBe("unverified");
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM game_battle_results WHERE user_id = ?", uid)[0]).toEqual({ n: 0 });
  });

  it("uses the verified ledger, not inflated body values, for a retry", async () => {
    const uid = 202;
    const tok = await token(env, uid);
    const seeded = await seedVerifiedScore(env, tok, {
      mode: "story", stage: 1, won: false, battle_won: true, enemy_kind: "creep",
      turns: 5, battle_turns: 5, damage: 100, score: 100, run_id: "ledger-body",
    });
    const res = await postRaw(env, tok, {
      ...seeded,
      damage: 999999,
      battle_damage: 999999,
      score: 999999,
      act_score: 999999,
    });
    expect(res.data.accepted).toBe(true);
    expect(res.data.stats.total_damage).toBe(100);
    expect(res.data.stats.best_score).toBe(100);
    expect(res.data.stats.total_runs).toBe(1);
    expect(res.data.stats.verified_battles).toBe(1);
    const lb = await (await worker.fetch(
      new Request("https://example.test/api/game/leaderboard"), env, ctx,
    )).json() as any;
    expect(lb.leaderboard.find((row: any) => row.user_id === uid).verification_status).toBe("verified");
  });

  it("does not add a duplicate battle result twice", async () => {
    const uid = 203;
    const tok = await token(env, uid);
    const seeded = await seedVerifiedScore(env, tok, {
      mode: "story", stage: 1, won: false, battle_won: true, enemy_kind: "creep",
      turns: 5, battle_turns: 5, damage: 175, score: 175, run_id: "ledger-duplicate",
    });
    const first = await postRaw(env, tok, seeded);
    const second = await postRaw(env, tok, seeded);
    expect(first.data.accepted).toBe(true);
    expect(second.data.accepted).toBe(true);
    expect(second.data.stats.total_damage).toBe(175);
    expect(second.data.stats.total_runs).toBe(1);
    expect(second.data.meta_rewards).toBeFalsy();
  });

  it("keeps legacy records visible but never upgrades them from a forged post", async () => {
    const uid = 204;
    const tok = await token(env, uid);
    env.__db.prepare(
      `INSERT INTO game_scores
         (user_id, username, display_name, best_score, total_damage, verification_status)
       VALUES (?, 'legacy', 'Legacy', 700, 1234, 'legacy')`,
    ).run(uid);
    const res = await postRaw(env, tok, {
      mode: "story", stage: 1, won: true, battle_won: true,
      turns: 10, damage: 5000, score: 5000, run_id: "legacy-forge",
    });
    expect(res.data.accepted).toBe(false);
    expect(res.data.verification).toBe("legacy");
    expect(res.data.legacy).toBe(true);
    expect(res.data.reward_blocked).toBe("legacy");
    expect(res.data.stats.best_score).toBe(700);
    expect(res.data.stats.total_damage).toBe(1234);
    expect(res.data.stats.verification_status).toBe("legacy");
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM game_battle_results WHERE user_id = ?", uid)[0]).toEqual({ n: 0 });
  });

  it("derives Endless wave from verified battle count, not body numbers", async () => {
    const uid = 205;
    const tok = await token(env, uid);
    const seeded = await seedVerifiedScore(env, tok, {
      mode: "endless", turns: 20, battle_turns: 20, damage: 1000,
      battle_won: true, endless_wave: 9999, score: 999999, run_id: "endless-server",
    });
    const res = await postRaw(env, tok, {
      ...seeded,
      damage: 999999,
      score: 999999,
      endless_wave: 9999,
    });
    // The route ignores body damage/score/wave. This fixture contains one
    // verified combat encounter, so the server-side wave floor is 1.
    expect(res.data.accepted).toBe(true);
    expect(res.data.stats.endless_best_wave).toBe(1);
    expect(res.data.stats.endless_best_score).toBe(1000);
  }, 15000);

  it("keeps cumulative damage equal to the sum of unique verified battles", async () => {
    const uid = 206;
    const base = {
      userId: uid,
      username: "user206",
      displayName: "User 206",
      runId: "run-sum",
      mode: "story",
      stage: 1,
      difficulty: 0,
      enemyKind: "creep",
      won: true,
      finalWon: false,
      clearedStage: 0,
      act: 1,
    };
    await recordVerifiedBattle(env, { ...base, battleId: "b-1", damage: 100, turns: 2, score: 100 });
    await recordVerifiedBattle(env, { ...base, battleId: "b-2", damage: 50, turns: 3, score: 60 });
    await recordVerifiedBattle(env, { ...base, battleId: "b-2", damage: 50, turns: 3, score: 60 });
    const row = queryTestDb<{ total_damage: number; verified_damage: number }>(
      env, "SELECT total_damage, verified_damage FROM game_scores WHERE user_id = ?", uid,
    )[0];
    expect(Number(row.total_damage)).toBe(150);
    expect(Number(row.verified_damage)).toBe(150);
  });

  it("keeps the same concurrent battle idempotent", async () => {
    const uid = 207;
    const base = {
      userId: uid,
      username: "user207",
      displayName: "User 207",
      runId: "run-race",
      battleId: "battle-race",
      mode: "story",
      stage: 1,
      difficulty: 0,
      enemyKind: "creep",
      damage: 90,
      turns: 2,
      score: 90,
      won: true,
      finalWon: false,
      clearedStage: 0,
      act: 1,
    };
    await Promise.all([
      recordVerifiedBattle(env, base),
      recordVerifiedBattle(env, base),
      recordVerifiedBattle(env, base),
    ]);
    const row = queryTestDb<{ total_damage: number; verified_battles: number }>(
      env, "SELECT total_damage, verified_battles FROM game_scores WHERE user_id = ?", uid,
    )[0];
    expect(Number(row.total_damage)).toBe(90);
    expect(Number(row.verified_battles)).toBe(1);
  });

  it("computes Endless score from config reward and server combat, not forged setup score_reward", () => {
    const setup = {
      boss: { id: "creep_vanya_1", is_creep: true, score_reward: 999999 },
    } as any;
    const result = { winner: "hero", damage: 30, turns: 3, hero_hp: 50 } as any;
    const scored = scoreVerifiedBattle(
      "endless",
      1,
      { id: "creep_vanya_1", kind: "creep", stage: 1 },
      setup,
      result,
      1,
    );
    // 60 config reward + 100 speed + floor(50/2) HP = 185.
    expect(scored.score).toBe(185);
    expect(scored.damage).toBe(30);
  });
});
