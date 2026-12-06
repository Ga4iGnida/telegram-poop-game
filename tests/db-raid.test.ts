import { describe, expect, it } from "vitest";
import { createTestEnv, queryTestDb } from "./helpers/d1";
import {
  adminSetRaidParticipantDamage,
  finishRaidSoloRun,
  freezeHallOfFame,
  getActiveEventId,
  getEventSoloStats,
  getRaidDailyBest,
  getRaidDailyStats,
  getRaidEvent,
  getRaidLeaderboard,
  getRaidParticipant,
  getRaidSoloRun,
  getRaidTop3Ids,
  raidEventConfig,
  raidPoolContribution,
  resetRaidEvent,
  saveRaidProgressState,
  saveRaidSoloProgress,
  setActiveEvent,
  setEventStatus,
  startRaidSoloRun,
  syncRaidDamage,
  updateRaidEvent,
} from "../src/db/raid";

function sync(
  env: ReturnType<typeof createTestEnv>,
  userId: number,
  runDamage: number,
  runId?: string,
  extra: Record<string, unknown> = {},
) {
  return syncRaidDamage(env, {
    eventId: "sonya_syphilis",
    userId,
    username: `u${userId}`,
    displayName: `User ${userId}`,
    runDamage,
    runId,
    ...extra,
  });
}

describe("raid events", () => {
  it("reads the seeded active event and falls back to static config", async () => {
    const env = createTestEnv();
    expect(await getActiveEventId(env)).toBe("sonya_syphilis");

    const ev = await getRaidEvent(env);
    expect(ev).toMatchObject({
      event_id: "sonya_syphilis",
      active: true,
      max_hp: 5000000,
      current_hp: 5000000,
      status: "active",
    });
    expect(ev.hall_of_fame).toEqual([]);

    const vlad = await getRaidEvent(env, "vlad_husband");
    expect(vlad).toMatchObject({ title: "Бывший из общего чата", boss_name: "Созвон-Босс", active: false });

    env.__db.exec("DELETE FROM raid_events WHERE event_id = 'vlad_husband'");
    const fallback = await getRaidEvent(env, "vlad_husband");
    expect(fallback.max_hp).toBe(500000);
    expect(fallback.status).toBe("active");
    expect(fallback.solo_config.hp).toBeGreaterThan(0);
    expect(raidEventConfig(env, "sonya_syphilis").kents.length).toBe(4);
  });

  it("switches the single active event", async () => {
    const env = createTestEnv();
    expect(await setActiveEvent(env, "nope")).toBe(false);
    expect(await setActiveEvent(env, "vlad_husband")).toBe(true);

    const vlad = await getRaidEvent(env, "vlad_husband");
    expect(vlad).toMatchObject({ active: true, status: "active", max_hp: 500000 });
    expect((await getRaidEvent(env, "sonya_syphilis")).status).toBe("archived");
    expect(await getActiveEventId(env)).toBe("vlad_husband");

    await setEventStatus(env, "vlad_husband", "archived");
    const off = await getRaidEvent(env, "vlad_husband");
    expect(off.active).toBe(false);
    expect(off.status).toBe("archived");
  });

  it("clamps event updates", async () => {
    const env = createTestEnv();
    await updateRaidEvent(env, "sonya_syphilis", { max_hp: 500, current_hp: 999999 });
    const ev = await getRaidEvent(env, "sonya_syphilis");
    expect(ev.max_hp).toBe(1000);
    expect(ev.current_hp).toBe(1000);
    await updateRaidEvent(env, "sonya_syphilis", { current_hp: -50 });
    expect((await getRaidEvent(env, "sonya_syphilis")).current_hp).toBe(0);
  });
});

describe("raid participants", () => {
  it("creates a participant once with a 4-cycle kent order", async () => {
    const env = createTestEnv();
    expect(await getRaidParticipant(env, "vlad_husband", 101)).toBeNull();

    const p = await getRaidParticipant(env, "vlad_husband", 101, true, "u101", "User 101");
    expect(p).not.toBeNull();
    expect(p!.kents_killed).toBe(0);
    expect(p!.unlocked_pct).toBe(100);
    expect(p!.kent_order.length).toBe(20);
    expect(p!.kent_order.every((k) => k >= 0 && k < 5)).toBe(true);
    expect(p!.raid_progress.roulette_history).toEqual([]);

    await getRaidParticipant(env, "vlad_husband", 101, true, "other", "Other");
    expect(queryTestDb(env, "SELECT user_id FROM raid_participants WHERE event_id = 'vlad_husband'")).toEqual([
      { user_id: 101 },
    ]);
    expect((await getRaidParticipant(env, "vlad_husband", 101))!.username).toBe("u101");
  });

  it("merges roulette history, card levels and cards within clamps", async () => {
    const env = createTestEnv();
    await sync(env, 300, 100, "r1", { kentsKilled: 2 });

    let p = await saveRaidProgressState(env, "sonya_syphilis", 300, "u300", "User 300", {
      append_roulette_id: "max_hp_15",
    });
    expect(p!.raid_progress.roulette_history).toEqual(["max_hp_15"]);
    expect(p!.raid_progress.bonuses.max_hp).toBe(15);

    p = await saveRaidProgressState(env, "sonya_syphilis", 300, "u300", "User 300", {
      append_roulette_id: "max_hp_15",
    });
    expect(p!.raid_progress.bonuses.max_hp).toBe(23);

    // Perk budget is capped by kents_killed (2 here), so the third one is ignored.
    p = await saveRaidProgressState(env, "sonya_syphilis", 300, "u300", "User 300", {
      append_roulette_id: "crit_15",
    });
    expect(p!.raid_progress.roulette_history.length).toBe(2);
    expect(p!.raid_progress.bonuses.crit).toBe(0);
    expect(p!.trimmed_roulettes).toBe(0);

    p = await saveRaidProgressState(env, "sonya_syphilis", 300, "u300", "User 300", {
      card_levels: { chair_pgvgv: 99, foo: "3", bar: "x" } as unknown as Record<string, number>,
      extra_cards: ["a", "a"],
      seen_story: ["s1", "s1", "s2"],
    });
    expect(p!.raid_progress.card_levels).toEqual({ chair_pgvgv: 10, foo: 3 });
    expect(p!.raid_progress.extra_cards).toEqual(["a", "a"]);
    expect(p!.raid_progress.seen_story).toEqual(["s1", "s2"]);

    p = await saveRaidProgressState(env, "sonya_syphilis", 300, "u300", "User 300", {
      card_levels: { chair_pgvgv: 3 },
      extra_cards: ["a", "b", "b"],
    });
    expect(p!.raid_progress.card_levels.chair_pgvgv).toBe(10);
    expect(p!.raid_progress.extra_cards).toEqual(["a", "a", "b", "b"]);
  });

  it("lets admins overwrite a participant's damage", async () => {
    const env = createTestEnv();
    await sync(env, 400, 5000, "r1");
    await adminSetRaidParticipantDamage(env, "sonya_syphilis", 400, 777);
    const p = await getRaidParticipant(env, "sonya_syphilis", 400);
    expect(p!.best_run_damage).toBe(777);
    expect(p!.total_damage).toBe(777);
  });
});

describe("raid damage sync", () => {
  it("only adds growth within a run and never rewards a decrease", async () => {
    const env = createTestEnv();
    const ev0 = await getRaidEvent(env);

    let r = await sync(env, 1, 1000, "run-1");
    expect(r.delta).toBe(1000);
    expect(r.todayDamage).toBe(1000);
    expect(r.participant!.total_damage).toBe(1000);

    r = await sync(env, 1, 1500, "run-1");
    expect(r.delta).toBe(500);
    expect(r.todayDamage).toBe(1500);

    // Same run, lower cumulative: an exploit attempt adds nothing.
    r = await sync(env, 1, 1200, "run-1");
    expect(r.delta).toBe(0);
    expect(r.todayDamage).toBe(1500);

    // New run: full cumulative counts.
    r = await sync(env, 1, 100, "run-2");
    expect(r.delta).toBe(100);
    expect(r.todayDamage).toBe(1600);

    r = await sync(env, 1, 100, "run-2");
    expect(r.delta).toBe(0);

    r = await sync(env, 1, 400, "run-2", { runFinished: true });
    expect(r.delta).toBe(300);
    expect(r.todayDamage).toBe(1900);
    expect(r.todayBestDamage).toBe(1500);
    expect(r.todayContribution).toBe(1900);
    expect(r.participant!.best_run_damage).toBe(1500);
    expect(r.participant!.total_damage).toBe(1900);
    expect(r.participant!.runs_count).toBe(1);
    expect(queryTestDb(env, "SELECT last_run_id FROM raid_participants WHERE user_id = 1")).toEqual([
      { last_run_id: "run-2" },
    ]);

    const ev = await getRaidEvent(env);
    expect(ev.current_hp).toBe(ev0.current_hp - 1900);
  });

  it("treats reports without a run id as same-run deltas", async () => {
    const env = createTestEnv();
    expect((await sync(env, 2, 500)).delta).toBe(500);
    // The reported watermark never goes down, so a decrease cannot be replayed for damage.
    expect((await sync(env, 2, 200)).delta).toBe(0);
    expect((await sync(env, 2, 800)).delta).toBe(300);
    expect((await sync(env, 2, 800)).delta).toBe(0);
    const daily = await getRaidDailyStats(env, "sonya_syphilis", 2);
    expect(daily).toEqual({ best_damage: 800, damage_sum: 800, last_run_damage: 800 });
  });

  it("ignores damage for an archived event", async () => {
    const env = createTestEnv();
    await setEventStatus(env, "sonya_syphilis", "archived");
    const r = await sync(env, 3, 1000, "r1");
    expect(r.delta).toBe(0);
    expect(r.participant).toBeNull();
    expect(await getRaidDailyStats(env, "sonya_syphilis", 3)).toEqual({
      best_damage: 0,
      damage_sum: 0,
      last_run_damage: 0,
    });
  });

  it("computes the daily pool contribution", () => {
    expect(raidPoolContribution(0)).toBe(0);
    expect(raidPoolContribution(1000)).toBe(1000);
    expect(raidPoolContribution(150000)).toBe(150000);
    expect(raidPoolContribution(400000)).toBe(162500);
  });

  it("caps a single run report and derives kent unlocks from boss HP", async () => {
    const env = createTestEnv();
    const ev0 = await getRaidEvent(env);

    const first = await sync(env, 70, 5_000_000, "farm-1");
    const second = await sync(env, 70, 5_000_000, "farm-2");
    expect(first.delta).toBeGreaterThan(0);
    expect(first.delta).toBeLessThan(250_000);
    expect(second.delta).toBeLessThan(250_000);
    expect(first.raid.current_hp - second.raid.current_hp).toBe(second.delta);
    expect(ev0.current_hp - second.raid.current_hp).toBe(first.delta + second.delta);

    // A plausible run still counts in full.
    expect((await sync(env, 71, 10_000, "normal-1")).delta).toBe(10_000);

    // Client kents are clamped to the server bracket (+ one cycle), not to 19 on a fresh boss.
    const fresh = await sync(env, 72, 0, "kents-1", { kentsKilled: 19 });
    expect(fresh.participant!.kents_killed).toBe(4);

    await updateRaidEvent(env, "sonya_syphilis", { current_hp: 4_500_000 });
    const late = await sync(env, 73, 0, "kents-2", { kentsKilled: 19 });
    expect(late.participant!.kents_killed).toBe(6);
  });

  it("returns today's best for a day key", async () => {
    const env = createTestEnv();
    await sync(env, 5, 4321, "r1");
    expect(await getRaidDailyBest(env, "sonya_syphilis", 5)).toBe(4321);
    expect(await getRaidDailyBest(env, "sonya_syphilis", 5, "2020-01-01")).toBe(0);
  });
});

describe("raid leaderboard", () => {
  it("orders by total damage, best run, then user id", async () => {
    const env = createTestEnv();
    await sync(env, 12, 3000, "r1");
    await sync(env, 10, 5000, "r1");
    await sync(env, 11, 5000, "r1");

    const lb = await getRaidLeaderboard(env, "sonya_syphilis");
    expect(lb.map((row) => row.user_id)).toEqual([10, 11, 12]);
    expect(lb.map((row) => row.rank)).toEqual([1, 2, 3]);
    expect(lb.every((row) => row.ranked === false)).toBe(true);
    expect(lb.every((row) => row.ranking_status === "provisional_client_damage")).toBe(true);
    expect(await getRaidLeaderboard(env, "sonya_syphilis", 2)).toHaveLength(2);
  });

  it("freezes the top-3 when the boss dies and keeps it idempotent", async () => {
    const env = createTestEnv();
    await sync(env, 10, 5000, "r1");
    await sync(env, 11, 5000, "r1");
    await sync(env, 12, 3000, "r1");
    await sync(env, 13, 1000, "r1");
    // Client-reported raid damage is provisional and must not mint new crowns.
    expect(await getRaidTop3Ids(env, "sonya_syphilis")).toEqual({});

    await updateRaidEvent(env, "sonya_syphilis", { max_hp: 100000, current_hp: 100 });
    const killing = await sync(env, 14, 1000, "r1");
    expect(killing.raid.current_hp).toBe(0);
    expect(killing.raid.status).toBe("archived");
    expect(killing.raid.active).toBe(false);
    expect(killing.raid.hall_of_fame).toEqual([
      { rank: 1, user_id: 10, username: "u10", display_name: "User 10", total_damage: 5000, verification_status: "unverified" },
      { rank: 2, user_id: 11, username: "u11", display_name: "User 11", total_damage: 5000, verification_status: "unverified" },
      { rank: 3, user_id: 12, username: "u12", display_name: "User 12", total_damage: 3000, verification_status: "unverified" },
    ]);
    expect(await getRaidTop3Ids(env, "sonya_syphilis")).toEqual({});
    expect(await freezeHallOfFame(env, "sonya_syphilis")).toBe(false);
    expect((await sync(env, 15, 1000, "r1")).delta).toBe(0);
  });

  it("resets damage, participants and daily rows", async () => {
    const env = createTestEnv();
    await sync(env, 10, 5000, "r1");
    await sync(env, 11, 3000, "r1");
    await resetRaidEvent(env, "sonya_syphilis");
    expect((await getRaidEvent(env, "sonya_syphilis")).current_hp).toBe(5000000);
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM raid_participants")[0]).toEqual({ n: 0 });
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM raid_daily")[0]).toEqual({ n: 0 });
    expect(await getRaidLeaderboard(env, "sonya_syphilis")).toEqual([]);
  });
});

describe("raid solo archive", () => {
  it("does not consume a daily reward for a provisional finish", async () => {
    const env = createTestEnv();
    await startRaidSoloRun(env, 501);
    const provisional = await finishRaidSoloRun(env, 501, "sonya_syphilis", true, false);
    expect(provisional.awarded).toBe(true);
    expect(provisional.reward_eligible).toBe(false);
    expect(provisional.run!.run_state.last_reward_day).toBe("");

    await startRaidSoloRun(env, 501);
    const trusted = await finishRaidSoloRun(env, 501, "sonya_syphilis", true, true);
    expect(trusted.reward_eligible).toBe(true);
    expect(trusted.run!.run_state.last_reward_day).not.toBe("");
  });

  it("runs start -> checkpoint -> finish with one reward per day", async () => {
    const env = createTestEnv();
    expect(await getRaidSoloRun(env, 500)).toBeNull();

    const started = await startRaidSoloRun(env, 500);
    expect(started.run_state).toMatchObject({
      kents_killed: 0,
      phase_index: 0,
      boss_hp: null,
      hero_hp: null,
      items: [],
      closed: false,
    });
    expect(started.completions_count).toBe(0);

    const saved = await saveRaidSoloProgress(env, 500, "sonya_syphilis", {
      kents_killed: 2,
      phase_index: 1,
      boss_hp: 900,
      hero_hp: 300,
      items: ["potion", 5, "", "x".repeat(60)],
      last_reward_day: "1999-01-01",
      closed: false,
    });
    expect(saved).not.toBeNull();
    expect(saved!.run_state).toMatchObject({
      kents_killed: 2,
      phase_index: 1,
      boss_hp: 900,
      hero_hp: 300,
      items: ["potion", "x".repeat(48)],
      closed: false,
      last_reward_day: "",
    });

    // An open, progressed run is resumed rather than restarted.
    const resumed = await startRaidSoloRun(env, 500);
    expect(resumed.run_state.kents_killed).toBe(2);

    const fin = await finishRaidSoloRun(env, 500, "sonya_syphilis", true);
    expect(fin.awarded).toBe(true);
    expect(fin.reward_eligible).toBe(true);
    expect(fin.completions_count).toBe(1);
    expect(fin.run!.run_state.closed).toBe(true);

    const repeat = await finishRaidSoloRun(env, 500, "sonya_syphilis", true);
    expect(repeat.awarded).toBe(false);
    expect(repeat.reward_eligible).toBe(false);
    expect(repeat.completions_count).toBe(1);

    // A closed run cannot be reopened by a progress save.
    const ignored = await saveRaidSoloProgress(env, 500, "sonya_syphilis", { kents_killed: 5 });
    expect(ignored!.run_state.closed).toBe(true);
    expect(ignored!.run_state.kents_killed).toBe(0);

    // New run keeps the paid-win day but clears progress.
    const run2 = await startRaidSoloRun(env, 500);
    expect(run2.completions_count).toBe(1);
    expect(run2.run_state.kents_killed).toBe(0);
    expect(run2.run_state.closed).toBe(false);
    expect(run2.run_state.last_reward_day).not.toBe("");

    const fin2 = await finishRaidSoloRun(env, 500, "sonya_syphilis", true);
    expect(fin2.awarded).toBe(true);
    expect(fin2.reward_eligible).toBe(false);
    expect(fin2.completions_count).toBe(2);

    const run3 = await startRaidSoloRun(env, 500);
    const lost = await finishRaidSoloRun(env, 500, "sonya_syphilis", false);
    expect(lost.awarded).toBe(false);
    expect(lost.reward_eligible).toBe(false);
    expect(lost.completions_count).toBe(2);
    expect(run3.completions_count).toBe(2);

    expect(await getEventSoloStats(env, "sonya_syphilis")).toEqual({ players: 1, completions: 2 });
    expect(await getEventSoloStats(env, "vlad_husband")).toEqual({ players: 0, completions: 0 });
  });
});
