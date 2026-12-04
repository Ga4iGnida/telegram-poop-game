import { describe, expect, it } from "vitest";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import {
  addTugriki,
  awardRunRewards,
  claimDailyQuest,
  ensureDailyQuests,
  getOrCreateMetaProfile,
  getPlayerAchievements,
  handleCosmeticAction,
} from "../src/db/meta";
import { openCaseBanner } from "../src/db/shop";

function writeStats(env: TestEnv, uid: number, stats: Record<string, unknown>): void {
  env.__db
    .prepare("INSERT INTO player_meta (user_id, stats) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET stats = excluded.stats")
    .run(uid, JSON.stringify(stats));
}

function readStats(env: TestEnv, uid: number): Record<string, any> {
  const row = queryTestDb<{ stats: string }>(env, "SELECT stats FROM player_meta WHERE user_id = ?", uid)[0];
  return row ? JSON.parse(row.stats) : {};
}

describe("meta economy regressions", () => {
  it("does not consume free cases when a paid x5 open fails", async () => {
    const env = createTestEnv();
    writeStats(env, 701, { free_standard_cases: 2 });

    const res = await openCaseBanner(env, 701, "standard", 5);
    expect(res.ok).toBe(false);
    expect(String(res.error)).toContain("Тугриков");
    expect(readStats(env, 701).free_standard_cases).toBe(2);
    expect(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_cards WHERE user_id = ?", 701)[0].c).toBe(0);
  });

  it("claims a daily quest after a case open", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 702);
    const dq = ensureDailyQuests(prof.stats);
    for (const q of dq.quests) q.progress = q.goal;
    writeStats(env, 702, { ...prof.stats, daily_quests: dq });

    const opened = await openCaseBanner(env, 702, "standard");
    expect(opened.ok).toBe(true);
    expect(readStats(env, 702).cases_opened).toBe(1);

    const claim = await claimDailyQuest(env, 702, String(dq.quests[0].id));
    expect(claim.ok).toBe(true);
    expect(claim.reward).toBe(Number(dq.quests[0].reward));
    expect((await claimDailyQuest(env, 702, String(dq.quests[0].id))).ok).toBe(false);
  });

  it("awards run rewards without wiping purchased cosmetics", async () => {
    const env = createTestEnv();
    await addTugriki(env, 703, 1000);
    const bought = await handleCosmeticAction(env, 703, "frames", "frame_biysk");
    expect(bought.ok).toBe(true);

    await awardRunRewards(env, { user_id: 703, damage: 500, mode: "story", won: true, stage: 1 });

    const prof = await getOrCreateMetaProfile(env, 703);
    expect(prof.owned_cosmetics).toContain("frame_biysk");
    expect(prof.selected_cosmetics.frames).toBe("frame_biysk");
  });

  it("progresses the Sonya achievement only for the Sonya event", async () => {
    const env = createTestEnv();
    await awardRunRewards(env, { user_id: 704, mode: "event_active", event_id: "vlad_husband", damage: 500, run_id: "vlad-1" });
    expect((await getOrCreateMetaProfile(env, 704)).stats.sonya_runs).toBeUndefined();
    expect((await getPlayerAchievements(env, 704)).find((a) => a.id === "ach_event_sonya")!.progress).toBe(0);

    await awardRunRewards(env, { user_id: 704, mode: "event_active", event_id: "sonya_syphilis", damage: 500, run_id: "sonya-1" });
    expect((await getOrCreateMetaProfile(env, 704)).stats.sonya_runs).toBe(1);
    expect((await getPlayerAchievements(env, 704)).find((a) => a.id === "ach_event_sonya")!.progress).toBe(1);
  });

  it("pays endless gold only for won battles and caps it per day", async () => {
    const env = createTestEnv();
    const lost = await awardRunRewards(env, {
      user_id: 705,
      damage: 400,
      mode: "endless",
      battle_won: false,
      endless_wave: 20,
    });
    expect(lost.gained_tugriki).toBe(0);
    expect((await getOrCreateMetaProfile(env, 705)).stats.max_endless_wave).toBe(20);

    const win = { user_id: 705, damage: 400, mode: "endless", battle_won: true, enemy_kind: "boss", endless_wave: 20 };
    const first = await awardRunRewards(env, win);
    const second = await awardRunRewards(env, win);
    const third = await awardRunRewards(env, win);
    expect(first.gained_tugriki).toBeGreaterThan(0);
    expect(second.gained_tugriki).toBeLessThan(first.gained_tugriki);
    expect(third.gained_tugriki).toBe(0);
    const stats = (await getOrCreateMetaProfile(env, 705)).stats;
    expect(stats.endless_reward_tug).toBe(800);
  });
});
