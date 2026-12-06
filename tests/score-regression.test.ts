import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import { seedVerifiedScore } from "./helpers/verified";
import { signGameToken } from "../src/lib/token";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function token(env: TestEnv, uid: number) {
  return signGameToken({ uid, un: `user${uid}`, fn: `User ${uid}` }, env.BOT_TOKEN);
}

async function score(env: TestEnv, tok: string, body: Record<string, unknown>) {
  const payload = await seedVerifiedScore(env, tok, { token: tok, ...body });
  const res = await worker.fetch(
    new Request("https://example.test/api/game/score", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
    env,
    ctx,
  );
  return { status: res.status, data: await res.json() as any };
}

async function meta(env: TestEnv, tok: string) {
  const res = await worker.fetch(
    new Request("https://example.test/api/game/meta/state", { headers: { authorization: `Bearer ${tok}` } }),
    env,
    ctx,
  );
  return await res.json() as any;
}

// Valid per-battle log: `rows` damage-dealing turns inside the battle turn window.
function battleLog(damage: number, battleTurns: number, rows = 5): Array<Record<string, number>> {
  const count = Math.max(1, Math.min(rows, battleTurns));
  const base = Math.floor(damage / count);
  const out: Array<Record<string, number>> = [];
  let left = damage;
  for (let i = 0; i < count; i += 1) {
    const d = i === count - 1 ? left : base;
    out.push({ t: i + 1, d, hp: 10, e: 1 });
    left -= d;
  }
  return out;
}

function unlockAct1(env: TestEnv, uid: number, maxStage = 8): void {
  env.__db
    .prepare(
      `INSERT INTO player_meta (user_id, story_cleared_tanya) VALUES (?, 1)
       ON CONFLICT(user_id) DO UPDATE SET story_cleared_tanya = 1`,
    )
    .run(uid);
  env.__db
    .prepare(
      `INSERT INTO game_scores (user_id, max_stage) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET max_stage = excluded.max_stage`,
    )
    .run(uid, maxStage);
}

describe("score regression", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  it("does not advance stage or leaderboard from empty posts", async () => {
    const uid = 101;
    const tok = await token(env, uid);
    for (let stage = 1; stage <= 12; stage += 1) {
      const res = await score(env, tok, { mode: "story", stage, score: 0, damage: 0, won: false, run_id: `empty-${stage}` });
      expect(res.status).toBe(200);
      expect(res.data.meta_rewards).toBeFalsy();
    }
    const row = queryTestDb<{ max_stage: number; best_score: number }>(
      env,
      "SELECT max_stage, best_score FROM game_scores WHERE user_id = ?", uid,
    )[0];
    expect(Number(row?.max_stage || 0)).toBe(0);
    expect(Number(row?.best_score || 0)).toBe(0);
    const m = await meta(env, tok);
    expect(m.profile.stats.story_wins || 0).toBe(0);
  });

  it("rejects a one-row log for a 30-turn final", async () => {
    const uid = 102;
    unlockAct1(env, uid, 11);
    const tok = await token(env, uid);
    const res = await score(env, tok, {
      mode: "story", stage: 12, won: true, turns: 30, battle_turns: 30,
      score: 42000, damage: 42000, battle_damage: 42000,
      battle_log: [{ t: 1, d: 42000, hp: 1, e: 1 }], run_id: "forged-final", __unverified: true,
    });
    expect(res.status).toBe(200);
    expect(res.data.stats.best_score).toBe(0);
    expect(res.data.stats.max_stage).toBe(11);
    expect(res.data.stats.wins_count).toBe(0);
    expect(res.data.meta_rewards).toBeFalsy();
    const m = await meta(env, tok);
    expect(m.profile.stats.story_wins || 0).toBe(0);
  });

  it("derives the act from the reached stage and ignores body.act", async () => {
    const uid = 103;
    unlockAct1(env, uid, 8);
    const tok = await token(env, uid);

    const act1 = await score(env, tok, {
      mode: "story", stage: 1, won: false, battle_won: true, enemy_kind: "creep",
      turns: 5, battle_turns: 5, score: 1000, act: 2, act_score: 3500,
      damage: 1000, battle_damage: 1000, battle_log: battleLog(1000, 5), run_id: "act-forge-1",
    });
    expect(act1.data.stats.act1_best_score).toBe(1000);
    expect(act1.data.stats.act2_best_score).toBe(0);

    // A non-clearing Act II fight keeps max_stage at 8 but still scores in Act II.
    const act2 = await score(env, tok, {
      mode: "story", stage: 9, won: false, battle_won: true, enemy_kind: "creep",
      turns: 6, battle_turns: 5, score: 1000, act: 1, act_score: 1000,
      damage: 1000, battle_damage: 1000, battle_log: battleLog(1000, 5), run_id: "act-forge-2",
    });
    expect(act2.data.stats.act1_best_score).toBe(1000);
    expect(act2.data.stats.act2_best_score).toBe(1000);
    expect(act2.data.stats.max_stage).toBe(8);
    expect(act2.data.stats.leaderboard_score).toBe(2000);
  });

  it("accepts a resumed battle log that starts after turn 1", async () => {
    const uid = 105;
    const tok = await token(env, uid);
    const res = await score(env, tok, {
      mode: "story", stage: 1, won: false, battle_won: true, enemy_kind: "creep",
      turns: 20, battle_turns: 5, score: 100,
      damage: 100, battle_damage: 100,
      battle_log: [{ t: 5, d: 100, hp: 50, e: 2 }], run_id: "resumed-battle",
    });
    expect(res.status).toBe(200);
    expect(res.data.meta_rewards).toBeTruthy();
    expect(res.data.stats.best_score).toBe(100);
    expect(Number(queryTestDb<{ n: number }>(
      env, "SELECT COUNT(*) AS n FROM game_battle_logs WHERE user_id = ?", uid,
    )[0].n)).toBe(1);
  });

  it("does not advance max_stage past the prior stage on a forged non-boss win", async () => {
    const uid = 106;
    env.__db
      .prepare("INSERT INTO game_scores (user_id, max_stage) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET max_stage = 1")
      .run(uid);
    const tok = await token(env, uid);
    const res = await score(env, tok, {
      mode: "story", stage: 2, won: true, enemy_kind: "creep",
      turns: 10, battle_turns: 5, score: 700,
      damage: 700, battle_damage: 700, battle_log: battleLog(700, 5), run_id: "forged-creep-win",
    });
    expect(res.status).toBe(200);
    expect(res.data.stats.best_score).toBe(700);
    expect(res.data.stats.max_stage).toBe(1);
    const row = queryTestDb<{ max_stage: number }>(
      env, "SELECT max_stage FROM game_scores WHERE user_id = ?", uid,
    )[0];
    expect(Number(row?.max_stage || 0)).toBe(1);
  });

  it("blocks a stage-12 clear without a verified combat replay", async () => {
    const uid = 110;
    unlockAct1(env, uid, 11);
    const tok = await token(env, uid);
    const res = await score(env, tok, {
      mode: "story", stage: 12, won: true, enemy_kind: "boss",
      turns: 30, battle_turns: 2, score: 4000,
      damage: 1000, battle_damage: 1000, battle_log: battleLog(1000, 2, 2), run_id: "final-no-combat", __unverified: true,
    });
    expect(res.status).toBe(200);
    expect(res.data.stats.max_stage).toBe(11);
    expect(res.data.stats.wins_count).toBe(0);
  });

  it("rejects the forged 19x50k endless wave claim", async () => {
    const uid = 107;
    const tok = await token(env, uid);
    const before = await meta(env, tok);
    const res = await score(env, tok, {
      mode: "endless", turns: 20, damage: 999999, battle_damage: 950000,
      endless_wave: 9999, battle_won: true, __unverified: true,
      run_id: "forged-endless-probe",
    });
    expect(res.status).toBe(200);
    expect(res.data.meta_rewards).toBeFalsy();
    expect(res.data.stats.endless_best_score).toBe(0);
    expect(res.data.stats.endless_best_wave).toBe(0);
    const after = await meta(env, tok);
    expect(after.profile.xp).toBe(before.profile.xp);
    expect(after.profile.tugriki).toBe(before.profile.tugriki);
    expect(after.profile.stats.max_endless_wave || 0).toBe(0);
  });

  it("pays a plausible small endless post", async () => {
    const uid = 108;
    const tok = await token(env, uid);
    const res = await score(env, tok, {
      mode: "endless", turns: 5, battle_turns: 5, damage: 1000, battle_damage: 1000,
      endless_wave: 2, battle_won: true, score: 1000, run_id: "plausible-endless",
      battle_log: battleLog(1000, 5),
    });
    expect(res.status).toBe(200);
    expect(res.data.meta_rewards).toBeTruthy();
    expect(res.data.meta_rewards.gained_xp).toBeGreaterThan(0);
    expect(res.data.meta_rewards.gained_tugriki).toBeGreaterThan(0);
    expect(res.data.stats.endless_best_wave).toBe(1);
    const after = await meta(env, tok);
    expect(after.profile.stats.max_endless_wave || 0).toBe(1);
  });

  it("does not pay an endless post without battle_won", async () => {
    const uid = 104;
    const tok = await token(env, uid);
    const before = await meta(env, tok);
    const damage = 950000;
    const res = await score(env, tok, {
      mode: "endless", won: false, turns: 19, battle_turns: 19,
      score: 999999, endless_wave: 9999, damage, battle_damage: damage,
      battle_log: battleLog(damage, 19, 19), run_id: "endless-faucet",
    });
    expect(res.status).toBe(200);
    expect(res.data.meta_rewards).toBeFalsy();
    expect(res.data.stats.endless_best_score).toBe(0);
    expect(res.data.stats.endless_best_wave).toBe(0);
    const after = await meta(env, tok);
    expect(after.profile.xp).toBe(before.profile.xp);
    expect(after.profile.tugriki).toBe(before.profile.tugriki);
    expect(after.profile.stats.max_endless_wave || 0).toBe(0);
  });
});
