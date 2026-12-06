import { describe, expect, it, vi } from "vitest";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import {
  adminDeleteGamePlayer,
  adminResetSinglePlayerKeepName,
  adminUpdatePlayerScore,
  clearGameRun,
  getEndlessLeaderboard,
  getGameAggregateStats,
  getGameDeck,
  getGameLeaderboard,
  getGameLeaderboardMeta,
  getGameRun,
  getPlayerGameStats,
  resetAllGameScoresKeepNames,
  resetAllPlayerProgressKeepNames,
  saveGameDeck,
  saveGameRun,
  submitGameRun,
  claimRunReward,
  acquireScoreLock,
  releaseScoreLock,
  type SubmitGameRunArgs,
} from "../src/db/scores";

function exec(env: TestEnv, sql: string, ...params: unknown[]): void {
  env.__db.prepare(sql).run(...(params as never[]));
}

function story(userId: number, overrides: Partial<SubmitGameRunArgs> = {}) {
  return {
    userId,
    username: `user${userId}`,
    displayName: `Игрок ${userId}`,
    score: 100,
    stage: 1,
    won: false,
    turns: 20,
    damage: 100,
    ...overrides,
  };
}

describe("submitGameRun", () => {
  it("accumulates story stats and keeps the best values", async () => {
    const env = createTestEnv();
    const first = await submitGameRun(env, story(1, {
      username: "@alice",
      displayName: "Alice",
      score: 1000,
      stage: 3,
      won: true,
      turns: 12,
      damage: 500,
    }));
    expect(first).toMatchObject({
      user_id: 1,
      username: "alice",
      display_name: "Alice",
      best_score: 1000,
      max_stage: 3,
      wins_count: 1,
      best_turns: 12,
      total_runs: 1,
      total_damage: 500,
      endless_best_score: 0,
      endless_best_wave: 0,
    });

    const second = await submitGameRun(env, story(1, { score: 400, stage: 2, turns: 4, damage: 200 }));
    expect(second).toMatchObject({
      best_score: 1000,
      max_stage: 3,
      wins_count: 1,
      best_turns: 12,
      total_runs: 2,
      total_damage: 700,
    });

    const third = await submitGameRun(env, story(1, {
      score: 1200,
      stage: 4,
      won: true,
      turns: 20,
      damage: 300,
    }));
    expect(third).toMatchObject({
      best_score: 1200,
      max_stage: 4,
      wins_count: 2,
      best_turns: 12,
      total_runs: 3,
      total_damage: 1000,
    });
  });

  it("keeps endless records separate from story records", async () => {
    const env = createTestEnv();
    const first = await submitGameRun(env, story(2, {
      mode: "endless",
      score: 5000,
      stage: 7,
      endlessWave: 7,
      damage: 900,
    }));
    expect(first).toMatchObject({
      best_score: 0,
      max_stage: 0,
      wins_count: 0,
      best_turns: null,
      total_runs: 1,
      total_damage: 900,
      endless_best_score: 5000,
      endless_best_wave: 7,
    });

    const second = await submitGameRun(env, story(2, {
      mode: "endless",
      score: 8000,
      stage: 5,
      endlessWave: 5,
      damage: 100,
    }));
    expect(second).toMatchObject({
      best_score: 0,
      total_runs: 2,
      total_damage: 1000,
      endless_best_score: 8000,
      endless_best_wave: 7,
    });
  });

  it("counts a run_id once but keeps its best score", async () => {
    const env = createTestEnv();
    const first = await submitGameRun(env, story(3, { score: 100, damage: 400, runId: "run-1" }));
    expect(first).toMatchObject({ best_score: 100, total_runs: 1, total_damage: 400 });

    const duplicate = await submitGameRun(env, story(3, { score: 999, damage: 400, runId: "run-1" }));
    expect(duplicate).toMatchObject({ best_score: 999, total_runs: 1, total_damage: 400 });

    const nextRun = await submitGameRun(env, story(3, { score: 150, damage: 50, runId: "run-2" }));
    expect(nextRun).toMatchObject({ best_score: 999, total_runs: 2, total_damage: 450 });

    expect(queryTestDb(env, "SELECT run_id FROM game_run_receipts WHERE user_id = ?", 3)).toEqual([
      { run_id: "run-1" },
      { run_id: "run-2" },
    ]);
    // The same run_id on another player is a different run.
    await submitGameRun(env, story(4, { runId: "run-1" }));
    expect(Number(queryTestDb<{ n: number }>(env, "SELECT COUNT(*) AS n FROM game_run_receipts")[0].n)).toBe(3);
  });

  it("reports whether this call created the run receipt", async () => {
    const env = createTestEnv();
    const createdState = { existed: false, created: false, winClaimed: false };
    const created = await submitGameRun(env, story(5, { runId: "race-1", won: true, receiptState: createdState }));
    expect(createdState.existed).toBe(false);
    expect(createdState.created).toBe(true);
    expect(createdState.winClaimed).toBe(true);
    expect(created.total_runs).toBe(1);

    const duplicateState = { existed: false, created: false, winClaimed: false };
    await submitGameRun(env, story(5, { runId: "race-1", won: true, receiptState: duplicateState }));
    expect(duplicateState.existed).toBe(true);
    expect(duplicateState.created).toBe(false);
    expect(duplicateState.winClaimed).toBe(false);
  });

  it("claims each reward payload once per run", async () => {
    const env = createTestEnv();
    expect(await claimRunReward(env, 7, "run-claim", "100:1:0:boss")).toBe(true);
    expect(await claimRunReward(env, 7, "run-claim", "100:1:0:boss")).toBe(false);
    expect(await claimRunReward(env, 7, "run-claim", "200:0:1:creep")).toBe(true);
  });

  it("fails closed when the claim cannot be recorded", async () => {
    const env = createTestEnv();
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    exec(env, "DROP TABLE game_run_reward_claims");
    expect(await claimRunReward(env, 7, "run-fail", "100:1:0:boss")).toBe(false);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("leaderboards", () => {
  function seedCrowns(env: TestEnv): void {
    exec(env, "INSERT INTO raid_participants (event_id, user_id, total_damage, verification_status) VALUES ('sonya_syphilis', 2, 900, 'verified')");
    exec(env, "INSERT INTO raid_participants (event_id, user_id, total_damage, verification_status) VALUES ('sonya_syphilis', 1, 500, 'verified')");
    exec(env, "INSERT INTO raid_participants (event_id, user_id, total_damage, verification_status) VALUES ('sonya_syphilis', 3, 100, 'verified')");
  }

  it("orders by score, wins and turns and attaches raid crowns", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { score: 300, won: true, turns: 10 }));
    await submitGameRun(env, story(2, { score: 500, won: true, turns: 30 }));
    await submitGameRun(env, story(3, { score: 400, won: true, turns: 10 }));
    await submitGameRun(env, story(4, { score: 400, won: true, turns: 5 }));
    seedCrowns(env);

    const lb = await getGameLeaderboard(env, 10);
    expect(lb.map((r) => r.user_id)).toEqual([2, 4, 3, 1]);
    expect(lb.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
    expect(lb.map((r) => r.raid_crown)).toEqual([1, 0, 3, 2]);
    expect(lb[0].best_turns).toBe(30);
    expect(lb[0].display_name).toBe("Игрок 2");
  });

  it("hides the 9999 best_turns sentinel in output", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { score: 10, won: false, turns: 5 }));
    const lb = await getGameLeaderboard(env);
    expect(lb[0].best_turns).toBeNull();

    exec(env, "INSERT INTO game_scores (user_id, username, best_score, best_turns) VALUES (2, 'nullturns', 5, NULL)");
    const rows = await getGameLeaderboard(env);
    expect(rows.find((r) => r.user_id === 2)?.best_turns).toBeNull();
  });

  it("fills a legacy NULL best_turns on the next win", async () => {
    const env = createTestEnv();
    exec(env, "INSERT INTO game_scores (user_id, username, best_score, best_turns) VALUES (2, 'legacy', 5, NULL)");
    await submitGameRun(env, story(2, { score: 500, won: true, turns: 7 }));
    const row = queryTestDb<{ best_turns: number }>(
      env, "SELECT best_turns FROM game_scores WHERE user_id = 2",
    )[0];
    expect(Number(row?.best_turns)).toBe(7);
  });

  it("orders the endless leaderboard by wave then score and attaches crowns", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(3, { mode: "endless", score: 1000, endlessWave: 3 }));
    await submitGameRun(env, story(1, { mode: "endless", score: 2000, endlessWave: 5 }));
    await submitGameRun(env, story(2, { mode: "endless", score: 9000, endlessWave: 5 }));
    seedCrowns(env);

    const lb = await getEndlessLeaderboard(env, 10);
    expect(lb.map((r) => r.user_id)).toEqual([2, 1, 3]);
    expect(lb.map((r) => r.endless_best_wave)).toEqual([5, 5, 3]);
    expect(lb.map((r) => r.endless_best_score)).toEqual([9000, 2000, 1000]);
    expect(lb.map((r) => r.raid_crown)).toEqual([1, 2, 3]);
  });

  it("keeps verified Endless rows above legacy client wave records", async () => {
    const env = createTestEnv();
    env.__db.prepare(
      `INSERT INTO game_scores
        (user_id, username, endless_best_score, endless_best_wave, verified_endless_score, verified_endless_wave, verification_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(30, "legacy", 30000, 30, 0, 0, "legacy");
    env.__db.prepare(
      `INSERT INTO game_scores
        (user_id, username, endless_best_score, endless_best_wave, verified_endless_score, verified_endless_wave, verification_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(31, "verified", 1641, 5, 1641, 5, "verified");
    const lb = await getEndlessLeaderboard(env, 10);
    expect(lb[0].user_id).toBe(31);
    expect(lb[0].endless_verified).toBe(true);
    expect(lb[1].user_id).toBe(30);
    expect(lb[1].endless_verified).toBe(false);
  });
});

describe("getGameLeaderboardMeta", () => {
  it("ranks with COALESCE(best_turns, 9999) and ties by user_id", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { score: 500, won: true, turns: 20 }));
    await submitGameRun(env, story(2, { score: 500, won: true, turns: 10 }));
    exec(env, "INSERT INTO game_scores (user_id, username, best_score, wins_count, best_turns) VALUES (3, 'legacy', 500, 1, NULL)");
    await submitGameRun(env, story(4, { score: 100, won: true, turns: 1 }));

    expect(await getGameLeaderboardMeta(env, 2)).toEqual({ total_players: 4, player_rank: 1 });
    expect(await getGameLeaderboardMeta(env, 1)).toEqual({ total_players: 4, player_rank: 2 });
    expect(await getGameLeaderboardMeta(env, 3)).toEqual({ total_players: 4, player_rank: 3 });
    expect(await getGameLeaderboardMeta(env, 4)).toEqual({ total_players: 4, player_rank: 4 });
    expect(await getGameLeaderboardMeta(env, 999)).toEqual({ total_players: 4, player_rank: null });
    expect(await getGameLeaderboardMeta(env, null)).toEqual({ total_players: 4, player_rank: null });
  });
});

describe("deck and run saves", () => {
  it("saves, updates and restores the deck", async () => {
    const env = createTestEnv();
    expect(await getGameDeck(env, 1)).toBeNull();

    await saveGameDeck(env, 1, '{"cards":[1,2]}');
    expect(await getGameDeck(env, 1)).toBe('{"cards":[1,2]}');

    await saveGameDeck(env, 1, '{"cards":[3]}');
    expect(await getGameDeck(env, 1)).toBe('{"cards":[3]}');

    // Negative Telegram ids are stored as abs(uid).
    await saveGameDeck(env, -7, '{"cards":[]}');
    expect(queryTestDb(env, "SELECT user_id FROM player_decks WHERE slot = 1 ORDER BY user_id")).toEqual([
      { user_id: 1 },
      { user_id: 7 },
    ]);
  });

  it("migrates a legacy deck out of game_saves(-uid) without deleting it", async () => {
    const env = createTestEnv();
    await saveGameRun(env, -5, '{"legacy":true}');

    expect(await getGameDeck(env, 5)).toBe('{"legacy":true}');
    expect(await getGameDeck(env, 5)).toBe('{"legacy":true}');
    expect(queryTestDb(env, "SELECT save_json FROM game_saves WHERE user_id = -5")).toEqual([
      { save_json: '{"legacy":true}' },
    ]);
    expect(queryTestDb(env, "SELECT deck_json FROM player_decks WHERE user_id = 5 AND slot = 1")).toEqual([
      { deck_json: '{"legacy":true}' },
    ]);
    expect(await getGameDeck(env, 0)).toBeNull();
  });

  it("saves, overwrites and clears a run", async () => {
    const env = createTestEnv();
    await saveGameRun(env, 9, '{"run":1}');
    expect(await getGameRun(env, 9)).toBe('{"run":1}');
    await saveGameRun(env, 9, '{"run":2}');
    expect(await getGameRun(env, 9)).toBe('{"run":2}');
    await clearGameRun(env, 9);
    expect(await getGameRun(env, 9)).toBeNull();
  });
});

describe("admin maintenance", () => {
  it("resets one player while keeping the name", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { username: "keeper", displayName: "Keeper", score: 700, won: true, turns: 8 }));

    const reset = await adminResetSinglePlayerKeepName(env, 1);
    expect(reset).toMatchObject({
      user_id: 1,
      display_name: "Keeper",
      best_score: 0,
      max_stage: 0,
      wins_count: 0,
      best_turns: null,
      total_runs: 0,
      total_damage: 0,
      endless_best_score: 0,
      endless_best_wave: 0,
    });
  });

  it("deletes a player once and reports missing players as false", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1));

    expect(await adminDeleteGamePlayer(env, 1)).toBe(true);
    expect(await getPlayerGameStats(env, 1)).toBeNull();
    expect(await adminDeleteGamePlayer(env, 1)).toBe(false);
  });

  it("drops run receipts on reset so a wiped run can be replayed", async () => {
    const env = createTestEnv();
    const run = story(1, { runId: "reset-run", won: true, score: 500, damage: 500 });
    await submitGameRun(env, run);
    expect(await adminResetSinglePlayerKeepName(env, 1)).toMatchObject({ total_runs: 0, wins_count: 0 });
    expect(Number(queryTestDb<{ n: number }>(env, "SELECT COUNT(*) AS n FROM game_run_receipts WHERE user_id = 1")[0].n)).toBe(0);

    const replay = await submitGameRun(env, run);
    expect(replay.total_runs).toBe(1);
    expect(replay.wins_count).toBe(1);
  });

  it("deletes receipts and player progress with the player", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { runId: "del-run" }));
    exec(env, "INSERT INTO player_meta (user_id) VALUES (1)");
    exec(env, "INSERT INTO player_cards (user_id, card_id) VALUES (1, 'card')");
    exec(env, "INSERT INTO raid_solo_runs (user_id, event_id) VALUES (1, 'x')");

    expect(await adminDeleteGamePlayer(env, 1)).toBe(true);
    for (const tbl of ["game_run_receipts", "player_meta", "player_cards", "raid_solo_runs"]) {
      expect(Number(queryTestDb<{ n: number }>(env, `SELECT COUNT(*) AS n FROM ${tbl}`)[0].n), tbl).toBe(0);
    }
  });

  it("resets all scores but keeps names", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { username: "one", score: 500, won: true }));
    await submitGameRun(env, story(2, { username: "two", score: 300 }));

    expect(await resetAllGameScoresKeepNames(env)).toBe(2);
    const rows = queryTestDb<Record<string, unknown>>(
      env,
      "SELECT username, best_score, total_runs, best_turns FROM game_scores ORDER BY user_id",
    );
    expect(rows).toEqual([
      { username: "one", best_score: 0, total_runs: 0, best_turns: 9999 },
      { username: "two", best_score: 0, total_runs: 0, best_turns: 9999 },
    ]);
  });

  it("wipes player meta progress but leaves raid tables alone", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { username: "one", runId: "wipe-run" }));
    exec(env, "INSERT INTO player_meta (user_id) VALUES (1)");
    exec(env, "INSERT INTO player_cards (user_id, card_id) VALUES (1, 'card')");
    exec(env, "INSERT INTO player_decks (user_id) VALUES (1)");
    await saveGameRun(env, 1, '{"run":1}');
    exec(env, "INSERT INTO raid_participants (event_id, user_id, total_damage) VALUES ('vlad_husband', 1, 50)");

    await resetAllPlayerProgressKeepNames(env);

    for (const tbl of [
      "player_meta",
      "player_talents",
      "player_cards",
      "player_allies",
      "player_achievements",
      "player_gacha_pity",
      "player_daily_shop",
      "player_decks",
      "game_saves",
      "game_run_receipts",
    ]) {
      const row = queryTestDb<{ n: number }>(env, `SELECT COUNT(*) AS n FROM ${tbl}`)[0];
      expect(Number(row.n), tbl).toBe(0);
    }
    expect(Number(queryTestDb<{ n: number }>(env, "SELECT COUNT(*) AS n FROM raid_participants")[0].n)).toBe(1);
    const stats = await getPlayerGameStats(env, 1);
    expect(stats).toMatchObject({ username: "one", best_score: 0, total_runs: 0 });
  });

  it("updates whitelisted fields with clamps and rejects anything else", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { displayName: "Old" }));

    const huge = await adminUpdatePlayerScore(env, 1, "best_score", 2_000_000);
    expect(huge?.best_score).toBe(999999);
    expect((await adminUpdatePlayerScore(env, 1, "max_stage", 99))?.max_stage).toBe(12);
    expect((await adminUpdatePlayerScore(env, 1, "best_turns", 0))?.best_turns).toBe(1);
    const named = await adminUpdatePlayerScore(env, 1, "display_name", "  New  ");
    expect(named?.display_name).toBe("New");

    await expect(adminUpdatePlayerScore(env, 1, "user_id", 2)).rejects.toThrow("Недопустимое поле");
    await expect(adminUpdatePlayerScore(env, 1, "display_name", "   ")).rejects.toThrow("Пустое имя");
  });
});

describe("getGameAggregateStats", () => {
  it("aggregates totals, stages and endless records", async () => {
    const env = createTestEnv();
    await submitGameRun(env, story(1, { score: 500, stage: 2, won: true, damage: 600 }));
    await submitGameRun(env, story(1, { mode: "endless", score: 900, endlessWave: 4, damage: 100 }));
    await submitGameRun(env, story(2, { score: 300, stage: 2, damage: 200 }));

    expect(await getGameAggregateStats(env)).toEqual({
      total_players: 2,
      total_runs: 3,
      total_wins: 1,
      total_damage: 900,
      verified_damage: 0,
      top_score: 500,
      winners_count: 1,
      active_players: 2,
      endless_players: 1,
      max_endless_wave: 4,
      top_endless_score: 900,
      stage_counts: { 2: 2 },
    });
  });
});

describe("score lock", () => {
  it("allows one holder per run and releases cleanly", async () => {
    const env = createTestEnv();
    expect(await acquireScoreLock(env, 7, "run-lock")).toBe(true);
    expect(await acquireScoreLock(env, 7, "run-lock")).toBe(false);
    await releaseScoreLock(env, 7, "run-lock");
    expect(await acquireScoreLock(env, 7, "run-lock")).toBe(true);
  });
});
