import { describe, expect, it } from "vitest";
import { createTestEnv, queryTestDb } from "./helpers/d1";
import { baseGameConfig } from "../src/game/config";
import {
  addTugriki,
  adminMetaAction,
  adminUpdateMeta,
  awardAllyXp,
  awardRunRewards,
  claimAchievement,
  claimDailyQuest,
  ensureDailyQuests,
  getHardmodeProgress,
  getMetaAggregateStats,
  getOrCreateMetaProfile,
  getPlayerAchievements,
  getPlayerAllies,
  getPublicPlayerProfile,
  getTalentsState,
  grantEventRewards,
  handleCosmeticAction,
  resetHeroAscendancy,
  resetTalents,
  setActiveLoadout,
  unlockAscendancyNode,
  unlockHero,
  unlockTalentNode,
} from "../src/db/meta";

describe("meta profile", () => {
  it("creates a default profile", async () => {
    const env = createTestEnv();
    const p = await getOrCreateMetaProfile(env, 501);
    expect(p.user_id).toBe(501);
    expect(p.level).toBe(1);
    expect(p.xp).toBe(0);
    expect(p.xp_next).toBe(1000);
    expect(p.tugriki).toBe(0);
    expect(p.unlocked_heroes).toEqual(["tanya"]);
    expect(p.active_hero).toBe("tanya");
    expect(p.active_allies).toEqual(["liza", "rita"]);
    expect(p.selected_cosmetics.frames).toBe("frame_default");
    expect(p.owned_cosmetics).toContain("frame_default");
    expect(p.stats).toEqual({ free_standard_cases: 1 });
  });

  it("adds tugriki atomically and clamps at zero", async () => {
    const env = createTestEnv();
    expect(await addTugriki(env, 502, 125)).toBe(125);
    expect(await addTugriki(env, 502, -500)).toBe(0);
    expect((await getOrCreateMetaProfile(env, 502)).tugriki).toBe(0);
  });
});

describe("heroes and cosmetics", () => {
  it("enforces story-only hero unlock and prevents double unlocks", async () => {
    const env = createTestEnv();
    await addTugriki(env, 503, 1200);
    let res = await unlockHero(env, 503, "rita");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("актов");

    res = await unlockHero(env, 503, "rita", { free: true });
    expect(res.ok).toBe(true);
    expect(res.profile.tugriki).toBe(1200);
    expect(res.profile.unlocked_heroes).toContain("rita");

    res = await unlockHero(env, 503, "rita", { free: true });
    expect(res.ok).toBe(false);

    res = await unlockHero(env, 503, "artem", { free: true });
    expect(res.ok).toBe(true);
    expect((await unlockHero(env, 503, "nobody", { free: true })).ok).toBe(false);

    const achs = await getPlayerAchievements(env, 503);
    const heroesAch = achs.find((a) => a.id === "ach_heroes_all")!;
    expect(heroesAch.progress).toBe(3);
  });

  it("buys cosmetics once and blocks event exclusives", async () => {
    const env = createTestEnv();
    await addTugriki(env, 504, 500);
    let res = await handleCosmeticAction(env, 504, "frames", "frame_biysk");
    expect(res.ok).toBe(true);
    expect(res.profile.tugriki).toBe(100);
    expect(res.profile.selected_cosmetics.frames).toBe("frame_biysk");

    res = await handleCosmeticAction(env, 504, "frames", "frame_biysk");
    expect(res.ok).toBe(true);
    expect(res.profile.tugriki).toBe(100);

    res = await handleCosmeticAction(env, 504, "frames", "frame_straponessa");
    expect(res.ok).toBe(false);
    res = await handleCosmeticAction(env, 504, "frames", "frame_top1_crown");
    expect(res.ok).toBe(false);
    res = await handleCosmeticAction(env, 504, "nope", "frame_biysk");
    expect(res.ok).toBe(false);
  });

  it("grants event rewards idempotently", async () => {
    const env = createTestEnv();
    const added = await grantEventRewards(env, 505, "sonya_syphilis", 1);
    expect(added.length).toBe(6);
    expect(await grantEventRewards(env, 505, "sonya_syphilis", 1)).toEqual([]);
    // Shared Top-3 items were already granted by Sonya; only the Vlad title is new.
    expect(await grantEventRewards(env, 505, "vlad_husband", 3)).toEqual(["title_vlad_top3"]);
  });
});

describe("talents", () => {
  it("unlocks adjacent nodes and escalates reset cost", async () => {
    const env = createTestEnv();
    await adminUpdateMeta(env, 506, "level", 5);

    let res = await unlockTalentNode(env, 506, "cr_k1");
    expect(res.ok).toBe(false);
    res = await unlockTalentNode(env, 506, "cr_1");
    expect(res.ok).toBe(true);
    expect(res.talents.unlocked_nodes).toContain("cr_1");
    expect(res.talents.skill_points_avail).toBe(3);
    expect((await unlockTalentNode(env, 506, "cr_1")).ok).toBe(false);

    const r1 = await resetTalents(env, 506);
    expect(r1.ok).toBe(true);
    expect(r1.tugriki).toBe(0);
    expect(r1.talents.reset_count).toBe(1);
    expect(r1.talents.reset_cost).toBe(100);
    expect(r1.talents.unlocked_nodes).toEqual(["origin"]);

    const r2 = await resetTalents(env, 506);
    expect(r2.ok).toBe(false);
    await addTugriki(env, 506, 500);
    const r3 = await resetTalents(env, 506);
    expect(r3.ok).toBe(true);
    expect(r3.tugriki).toBe(400);
    expect(r3.talents.reset_count).toBe(2);
    expect(r3.talents.reset_cost).toBe(200);
  });

  it("unlocks ascendancy nodes against the per-hero AP budget", async () => {
    const env = createTestEnv();
    await adminUpdateMeta(env, 507, "ascendancy_points_bonus", 2);

    let res = await unlockAscendancyNode(env, 507, "nope", "x");
    expect(res.ok).toBe(false);
    res = await unlockAscendancyNode(env, 507, "tanya_bouncer", "tanya_bouncer_2");
    expect(res.ok).toBe(false);
    res = await unlockAscendancyNode(env, 507, "tanya_bouncer", "tanya_bouncer_1");
    expect(res.ok).toBe(true);
    res = await unlockAscendancyNode(env, 507, "tanya_bouncer", "tanya_bouncer_2");
    expect(res.ok).toBe(true);
    res = await unlockAscendancyNode(env, 507, "tanya_bouncer", "tanya_bouncer_3");
    expect(res.ok).toBe(false);
    expect((await getTalentsState(env, 507)).ascendancy_points_avail).toBe(0);

    const reset = await resetHeroAscendancy(env, 507);
    expect(reset.ok).toBe(true);
    expect(reset.talents.ascendancy_nodes).toEqual([]);
    expect(reset.talents.ascendancy_points_avail).toBe(2);
  });

  it("requires every converging ascendancy prerequisite", async () => {
    const env = createTestEnv();
    await adminUpdateMeta(env, 508, "ascendancy_points_bonus", 5);
    for (const id of ["tanya_bouncer_1", "tanya_bouncer_2", "tanya_bouncer_3"]) {
      const res = await unlockAscendancyNode(env, 508, "tanya_bouncer", id);
      expect(res.ok).toBe(true);
    }
    // tanya_bouncer_5 lists both _3 and _4. One open branch must not be enough.
    const blocked = await unlockAscendancyNode(env, 508, "tanya_bouncer", "tanya_bouncer_5");
    expect(blocked.ok).toBe(false);
    expect(String(blocked.error)).toContain("соседние");
    const fourth = await unlockAscendancyNode(env, 508, "tanya_bouncer", "tanya_bouncer_4");
    expect(fourth.ok).toBe(true);
    const fifth = await unlockAscendancyNode(env, 508, "tanya_bouncer", "tanya_bouncer_5");
    expect(fifth.ok).toBe(true);
  });
});

describe("allies and loadout", () => {
  it("grants ally combat XP only to participating allies", async () => {
    const env = createTestEnv();
    const allies = await getPlayerAllies(env, 508);
    expect(Object.keys(allies).length).toBe(6);
    expect(allies.liza).toMatchObject({ level: 1, xp: 0, xp_next: 30 });

    let after = await awardAllyXp(env, 508, ["liza"], 30);
    expect(after.liza).toMatchObject({ level: 2, xp: 0, xp_next: 50 });
    expect(after.rita).toMatchObject({ level: 1, xp: 0 });

    after = await awardAllyXp(env, 508, ["liza"], 60);
    expect(after.liza).toMatchObject({ level: 3, xp: 10 });

    after = await awardAllyXp(env, 508, ["unknown"], 100);
    expect(after.liza).toMatchObject({ level: 3, xp: 10 });
  });

  it("validates hero ownership and hero/ally exclusion in loadout", async () => {
    const env = createTestEnv();
    let res = await setActiveLoadout(env, 509, "ruslan", ["liza"]);
    expect(res.ok).toBe(false);

    await unlockHero(env, 509, "liza", { free: true });
    res = await setActiveLoadout(env, 509, "liza", ["liza", "rita", "artem"]);
    expect(res.ok).toBe(true);
    expect(res.profile.active_hero).toBe("liza");
    expect(res.profile.active_allies).toEqual(["rita", "artem"]);
    expect(res.talents).toBeTruthy();
    expect(res.talents.ascendancy_map).toBeTruthy();
  });
});

describe("award run rewards", () => {
  it("pays story stage tugriki and the first stage-8 clear bonus once", async () => {
    const env = createTestEnv();
    let rew = await awardRunRewards(env, { user_id: 510, damage: 500, mode: "story", won: true, stage: 1 });
    expect(rew.gained_tugriki).toBe(45);
    expect(rew.gained_clear_bonus).toBe(0);
    expect(rew.tugriki).toBe(45);
    expect(rew.leveled_up).toBe(0);
    expect(rew.level).toBe(1);

    let prof = await getOrCreateMetaProfile(env, 510);
    expect(prof.stats.story_wins || 0).toBe(0);
    expect(prof.stats.total_damage).toBe(500);
    expect(prof.stats.story_stage_seen["1"]).toBe(1);

    rew = await awardRunRewards(env, { user_id: 511, damage: 500, mode: "story", won: true, stage: 8 });
    expect(rew.gained_tugriki).toBe(135);
    expect(rew.gained_clear_bonus).toBe(0);
    expect(rew.tugriki).toBe(735);
    prof = await getOrCreateMetaProfile(env, 511);
    expect(prof.story_cleared_tanya).toBe(true);
    expect(prof.ascendancy_points_bonus).toBe(2);

    rew = await awardRunRewards(env, { user_id: 511, damage: 500, mode: "story", won: true, stage: 8 });
    expect(rew.tugriki).toBe(755);

    // Creep (25%), elite (40%), boss (100%) split on stage 1 (base 45).
    // Only the first battle in a stage pays the full split; repeats pay 15%.
    const creepRew = await awardRunRewards(env, { user_id: 512, damage: 100, mode: "story", won: false, battle_won: true, enemy_kind: "creep", stage: 1 });
    expect(creepRew.gained_tugriki).toBe(11);
    const eliteRew = await awardRunRewards(env, { user_id: 512, damage: 100, mode: "story", won: false, battle_won: true, enemy_kind: "elite", stage: 1 });
    expect(eliteRew.gained_tugriki).toBe(3);
    // The first boss kill of a seen stage still pays the full boss reward and clears it.
    const bossRew = await awardRunRewards(env, { user_id: 512, damage: 100, mode: "story", won: false, battle_won: true, enemy_kind: "boss", stage: 1 });
    expect(bossRew.gained_tugriki).toBe(45);
    expect((await getOrCreateMetaProfile(env, 512)).stats.story_stage_clears["1"]).toBe(1);

    // event_active increments sonya_runs only for the Sonya event and once per run_id.
    await awardRunRewards(env, { user_id: 512, damage: 200, mode: "event_active", run_id: "raid-run-1", event_id: "sonya_syphilis" });
    await awardRunRewards(env, { user_id: 512, damage: 200, mode: "event_active", run_id: "raid-run-1", event_id: "sonya_syphilis" });
    // A different event must not touch Sonya's counter.
    await awardRunRewards(env, { user_id: 512, damage: 200, mode: "event_active", run_id: "raid-run-2" });
    const raidProf = await getOrCreateMetaProfile(env, 512);
    expect(raidProf.stats.sonya_runs).toBe(1);
  });

  it("pays endless waves, boss chest and ally XP", async () => {
    const env = createTestEnv();
    const rew = await awardRunRewards(env, {
      user_id: 512,
      damage: 400,
      mode: "endless",
      won: false,
      stage: 1,
      battle_won: true,
      enemy_kind: "boss",
      endless_wave: 5,
    });
    expect(rew.gained_tugriki).toBe(116); // 5*15*0.75 = 56 + boss chest 60
    expect(rew.ally_xp).toBe(35);
    expect(rew.allies.liza).toMatchObject({ level: 2, xp: 5 });

    const prof = await getOrCreateMetaProfile(env, 512);
    expect(prof.stats.max_endless_wave).toBe(5);
    expect(prof.stats.endless_wave20).toBeUndefined();
    expect(prof.ascendancy_points_bonus).toBe(0);

    await awardRunRewards(env, {
      user_id: 512,
      damage: 400,
      mode: "endless",
      won: false,
      stage: 1,
      battle_won: true,
      enemy_kind: "boss",
      endless_wave: 20,
    });
    const prof2 = await getOrCreateMetaProfile(env, 512);
    expect(prof2.stats.endless_wave20).toBe(1);
    expect(prof2.ascendancy_points_bonus).toBe(0);
    expect(prof2.stats.max_endless_wave).toBe(20);
  });

  it("zeroes damage rewards after 300 turns", async () => {
    const env = createTestEnv();
    const rew = await awardRunRewards(env, {
      user_id: 513,
      damage: 5000,
      mode: "story",
      won: false,
      stage: 1,
      turns: 301,
    });
    expect(rew.gained_xp).toBe(0);
    expect((await getOrCreateMetaProfile(env, 513)).stats.total_damage).toBe(0);
  });

  it("tracks hardmode Act I/II clears for act unlocking", async () => {
    const env = createTestEnv();
    await awardRunRewards(env, {
      user_id: 520,
      damage: 500,
      mode: "story",
      won: true,
      stage: 8,
      difficulty: 1,
    });
    const afterAct1 = await getOrCreateMetaProfile(env, 520);
    expect(afterAct1.stats.hardmode_act1_cleared).toBe(1);

    await awardRunRewards(env, {
      user_id: 520,
      damage: 500,
      mode: "story",
      won: true,
      stage: 12,
      difficulty: 1,
    });
    const afterAct2 = await getOrCreateMetaProfile(env, 520);
    expect(afterAct2.stats.hardmode_act2_cleared).toBe(1);
  });

  it("caps repeat story rewards per UTC+7 day", async () => {
    const env = createTestEnv();
    await awardRunRewards(env, { user_id: 521, damage: 100, mode: "story", won: false, battle_won: true, enemy_kind: "boss", stage: 1 });
    let repeats = 0;
    for (let i = 0; i < 30; i += 1) {
      const rew = await awardRunRewards(env, { user_id: 521, damage: 100, mode: "story", won: false, battle_won: true, enemy_kind: "boss", stage: 1 });
      repeats += Number(rew.gained_tugriki);
    }
    expect(repeats).toBe(120);
    const prof = await getOrCreateMetaProfile(env, 521);
    expect(prof.stats.story_repeat_tug).toBe(120);
    expect(prof.stats.story_repeat_day).toBe(new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10));
  });

  it("pays hardmode AP idempotently", async () => {
    const env = createTestEnv();
    const rew = await awardRunRewards(env, {
      user_id: 514,
      damage: 500,
      mode: "story",
      won: true,
      stage: 12,
      difficulty: 0,
    });
    expect(rew.hardmode_ap_gained).toBe(2);
    const prof = await getOrCreateMetaProfile(env, 514);
    expect(prof.stats.hardmode_ap).toBe(2);
    expect(prof.stats.act2_cleared).toBe(1);

    const again = await awardRunRewards(env, {
      user_id: 514,
      damage: 500,
      mode: "story",
      won: true,
      stage: 12,
      difficulty: 0,
    });
    expect(again.hardmode_ap_gained).toBe(0);

    const hm = await getHardmodeProgress(env, 514);
    expect(hm.best_tier).toBe(0);
    expect(hm.cleared_tiers).toEqual([0]);
    expect(hm.ap).toBe(2);
    expect(hm.ap_cap).toBe(12);
    expect(hm.next_tier).toBe(1);
  });

  it("pays hardmode AP on a repeat final boss kill", async () => {
    const env = createTestEnv();
    await getOrCreateMetaProfile(env, 523);
    const prof = await getOrCreateMetaProfile(env, 523);
    env.__db.prepare("UPDATE player_meta SET stats=? WHERE user_id=?").run(JSON.stringify({
      ...prof.stats,
      story_stage_clears: { "12": 1 },
      act2_cleared: 1,
      hardmode_cleared: [0],
      hardmode_ap: 2,
      hardmode_best_tier: 0,
    }), 523);
    const rew = await awardRunRewards(env, {
      user_id: 523,
      damage: 100,
      mode: "story",
      won: false,
      battle_won: true,
      enemy_kind: "boss",
      stage: 12,
      difficulty: 1,
    });
    expect(rew.hardmode_ap_gained).toBe(2);
    const after = await getOrCreateMetaProfile(env, 523);
    expect(after.stats.hardmode_ap).toBe(4);
    expect(after.stats.hardmode_best_tier).toBe(1);
  });

  it("reconciles AP for out-of-order hardmode clears", async () => {
    const env = createTestEnv();
    await getOrCreateMetaProfile(env, 522);
    const writeStats = (stats: Record<string, unknown>) => {
      env.__db.prepare("UPDATE player_meta SET stats=? WHERE user_id=?").run(JSON.stringify(stats), 522);
    };

    writeStats({ hardmode_cleared: [0, 10], hardmode_best_tier: 10, hardmode_ap: 2 });
    expect((await getTalentsState(env, 522)).ascendancy_points_total).toBe(2);

    writeStats({ hardmode_cleared: [0, 1, 2, 3, 4, 5, 10], hardmode_best_tier: 10, hardmode_ap: 2 });
    expect((await getTalentsState(env, 522)).ascendancy_points_total).toBe(12);
    expect((await getHardmodeProgress(env, 522)).ap).toBe(12);

    // Re-reading must not grant again or lower the reconciled value.
    expect((await getTalentsState(env, 522)).ascendancy_points_total).toBe(12);
  });
});

describe("achievements", () => {
  it("claims a reward exactly once", async () => {
    const env = createTestEnv();
    await awardRunRewards(env, { user_id: 515, damage: 6000, mode: "story", won: true, stage: 8 });

    const list = await getPlayerAchievements(env, 515);
    expect(list.length).toBe(26);
    expect(list.find((a) => a.id === "ach_dmg_5k")!.ready).toBe(true);

    const before = (await getOrCreateMetaProfile(env, 515)).tugriki;
    const first = await claimAchievement(env, 515, "ach_dmg_5k");
    expect(first.ok).toBe(true);
    // ach_dmg_5k pays 150 earned + 20 paid tugriki; the total balance includes both.
    expect(first.profile.tugriki).toBe(before + 170);
    expect(first.profile.tugriki_paid).toBe(20);
    // New profiles start with the FTUE free case, plus the achievement's case.
    expect(first.profile.stats.free_standard_cases).toBe(2);

    const second = await claimAchievement(env, 515, "ach_dmg_5k");
    expect(second.ok).toBe(false);
    expect(second.error).toContain("уже забрана");
    expect((await getOrCreateMetaProfile(env, 515)).tugriki).toBe(before + 170);

    const notDone = await claimAchievement(env, 515, "ach_heroes_all");
    expect(notDone.ok).toBe(false);
    expect((await claimAchievement(env, 515, "missing")).ok).toBe(false);
  });

  it("pays an achievement once when claims race", async () => {
    const env = createTestEnv();
    await awardRunRewards(env, { user_id: 516, damage: 6000, mode: "story", won: true, stage: 8 });
    const before = (await getOrCreateMetaProfile(env, 516)).tugriki;

    const results = await Promise.all([
      claimAchievement(env, 516, "ach_dmg_5k"),
      claimAchievement(env, 516, "ach_dmg_5k"),
      claimAchievement(env, 516, "ach_dmg_5k"),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const after = await getOrCreateMetaProfile(env, 516);
    expect(after.tugriki).toBe(before + 170); // 150 earned + 20 paid, exactly once
    expect(after.stats.free_standard_cases).toBe(2); // FTUE case + one achievement case
  });

  it("tracks closed case files and unlocks the archive title", async () => {
    const env = createTestEnv();
    for (let stage = 1; stage <= 12; stage += 1) {
      await awardRunRewards(env, { user_id: 530, damage: 100, mode: "story", won: true, stage });
    }

    const list = await getPlayerAchievements(env, 530);
    const archive = list.find((a) => a.id === "ach_archive_12")!;
    expect(archive.progress).toBe(12);
    expect(archive.ready).toBe(true);
    expect((await handleCosmeticAction(env, 530, "titles", "title_archive")).ok).toBe(false);

    const claimed = await claimAchievement(env, 530, "ach_archive_12");
    expect(claimed.ok).toBe(true);
    expect(claimed.profile.owned_cosmetics).toContain("title_archive");
  });

  it("backfills the archive achievement for existing 12/12 profiles", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 533);
    const clears: Record<string, number> = {};
    for (let stage = 1; stage <= 12; stage += 1) clears[String(stage)] = 1;
    env.__db
      .prepare("UPDATE player_meta SET stats = ? WHERE user_id = ?")
      .run(JSON.stringify({ ...prof.stats, story_stage_clears: clears }), 533);

    const list = await getPlayerAchievements(env, 533);
    const archive = list.find((a) => a.id === "ach_archive_12")!;
    expect(archive.target).toBe(12);
    expect(archive.progress).toBe(12);
    expect(archive.ready).toBe(true);
    expect((await claimAchievement(env, 533, "ach_archive_12")).ok).toBe(true);
  });

  it("counts closed cases by stable chapter ids and ignores aliases or unknown stages", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 536);
    const clears: Record<string, number> = { "1": 1, "01": 1, "1.0": 1, "13": 1 };
    for (let stage = 2; stage <= 11; stage += 1) clears[String(stage)] = 1;
    const writeStats = (stats: Record<string, unknown>) =>
      env.__db
        .prepare("UPDATE player_meta SET stats = ? WHERE user_id = ?")
        .run(JSON.stringify({ ...prof.stats, story_stage_clears: stats }), 536);

    writeStats(clears);
    // Eleven real chapters: the "1" aliases collapse into chapter one, stage 13 has no content id.
    let archive = (await getPlayerAchievements(env, 536)).find((a) => a.id === "ach_archive_12")!;
    expect(archive.ready).toBe(false);

    writeStats({ ...clears, "12": 1 });
    archive = (await getPlayerAchievements(env, 536)).find((a) => a.id === "ach_archive_12")!;
    expect(archive.progress).toBe(12);
    expect(archive.ready).toBe(true);
  });

  it("falls back to legacy stage keys when content_ids is missing", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 537);
    const clears: Record<string, number> = {};
    for (let stage = 1; stage <= 12; stage += 1) clears[String(stage)] = 1;
    env.__db
      .prepare("UPDATE player_meta SET stats = ? WHERE user_id = ?")
      .run(JSON.stringify({ ...prof.stats, story_stage_clears: clears }), 537);

    const cfg = baseGameConfig() as Record<string, any>;
    const savedContentIds = cfg.content_ids;
    delete cfg.content_ids;
    try {
      const archive = (await getPlayerAchievements(env, 537)).find((a) => a.id === "ach_archive_12")!;
      expect(archive.progress).toBe(12);
      expect(archive.ready).toBe(true);
    } finally {
      cfg.content_ids = savedContentIds;
    }
  });

  it("preserves a claimed archive achievement through progress backfill", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 538);
    const clears: Record<string, number> = {};
    for (let stage = 1; stage <= 12; stage += 1) clears[String(stage)] = 1;
    env.__db
      .prepare("UPDATE player_meta SET stats = ? WHERE user_id = ?")
      .run(JSON.stringify({ ...prof.stats, story_stage_clears: clears }), 538);
    // Old claimed row below the current target: backfill must raise progress, not re-award.
    env.__db
      .prepare("INSERT INTO player_achievements (user_id, achievement_id, progress, claimed) VALUES (?, ?, ?, ?)")
      .run(538, "ach_archive_12", 11, 1);

    const archive = (await getPlayerAchievements(env, 538)).find((a) => a.id === "ach_archive_12")!;
    expect(archive.progress).toBe(12);
    expect(archive.claimed).toBe(true);
    expect(archive.ready).toBe(false);
    expect(queryTestDb<{ progress: number; claimed: number }>(
      env,
      "SELECT progress, claimed FROM player_achievements WHERE user_id=? AND achievement_id=?",
      538,
      "ach_archive_12",
    )[0]).toEqual({ progress: 12, claimed: 1 });

    const claim = await claimAchievement(env, 538, "ach_archive_12");
    expect(claim.ok).toBe(false);
    expect(claim.error).toContain("уже забрана");
    expect((await getOrCreateMetaProfile(env, 538)).tugriki).toBe(prof.tugriki);
  });
});

describe("public profile", () => {
  it("is read-only and returns null for unknown players", async () => {
    const env = createTestEnv();
    expect(await getPublicPlayerProfile(env, 999)).toBeNull();

    env.__db.exec(
      "INSERT INTO game_scores (user_id, display_name, username, best_score, wins_count) VALUES (516, 'Вася', 'vasya', 1234, 2)",
    );
    const pub = await getPublicPlayerProfile(env, 516);
    expect(pub).not.toBeNull();
    expect(pub!.display_name).toBe("Вася");
    expect(pub!.best_score).toBe(1234);
    expect(pub!.wins_count).toBe(2);
    expect(pub!.level).toBe(1);
    expect(pub!.computed_stats.max_hp).toBe(4);
    expect(pub!.cards_owned).toBe(7);

    expect(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_meta WHERE user_id=?", 516)[0].c).toBe(0);
    expect(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_talents WHERE user_id=?", 516)[0].c).toBe(0);
    expect(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_achievements WHERE user_id=?", 516)[0].c).toBe(0);
  });

  it("reports an existing meta player", async () => {
    const env = createTestEnv();
    await getOrCreateMetaProfile(env, 517);
    const pub = await getPublicPlayerProfile(env, 517);
    expect(pub!.display_name).toBe("Игрок #517");
    expect(pub!.difficulty).toBe(0);
    expect(pub!.achievements_total).toBe(26);
    expect(pub!.achievements_done).toBe(0);
  });
});

describe("admin", () => {
  it("updates fields and runs bulk actions", async () => {
    const env = createTestEnv();
    let prof = await adminUpdateMeta(env, 518, "tugriki", 777);
    expect(prof.tugriki).toBe(777);
    prof = await adminUpdateMeta(env, 518, "level", 999);
    expect(prof.level).toBe(60);
    prof = await adminUpdateMeta(env, 518, "unknown", 1);
    expect(prof.tugriki).toBe(777);

    expect(await adminMetaAction(env, 518, "all_heroes")).toContain("Открыты");
    prof = await getOrCreateMetaProfile(env, 518);
    expect(prof.unlocked_heroes.length).toBe(6);
    expect(prof.story_cleared_tanya).toBe(true);

    expect(await adminMetaAction(env, 518, "cards_10")).toContain("Ур. 10");
    expect(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_cards WHERE user_id=? AND level=10", 518)[0].c).toBeGreaterThan(50);

    expect(await adminMetaAction(env, 518, "all_cosmetics")).toContain("косметика");
    expect(await adminMetaAction(env, 518, "???")).toBe("Неизвестное действие");
  });

  it("tracks and claims daily quests", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 519);
    const dq = ensureDailyQuests(prof.stats);
    expect(dq.quests.length).toBe(3);

    for (let i = 0; i < 3; i += 1) {
      await awardRunRewards(env, {
        user_id: 519,
        damage: 2000,
        mode: "endless",
        battle_won: true,
        enemy_kind: "boss",
        synergies_triggered: 5,
        summons_spawned: 5,
        endless_wave: 5,
      });
    }
    const after = await getOrCreateMetaProfile(env, 519);
    const ready = ensureDailyQuests(after.stats).quests.find((q) => q.metric !== "cases" && q.metric !== "case_files");
    expect(ready?.progress).toBe(ready?.goal);
    const claim = await claimDailyQuest(env, 519, String(ready?.id));
    expect(claim.ok).toBe(true);
    expect(claim.reward).toBeGreaterThan(0);
    const twice = await claimDailyQuest(env, 519, String(ready?.id));
    expect(twice.ok).toBe(false);
  });

  it("progresses the daily case-file quest only on the first boss clear", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 531);
    const dq = ensureDailyQuests(prof.stats);
    dq.quests[0] = {
      id: "dq_case_file",
      metric: "case_files",
      title: "Закрой 1 дело",
      goal: 1,
      reward: 120,
      progress: 0,
      claimed: false,
    };
    env.__db
      .prepare("UPDATE player_meta SET stats = ? WHERE user_id = ?")
      .run(JSON.stringify({ ...prof.stats, daily_quests: dq }), 531);

    const run = { user_id: 531, damage: 100, mode: "story", won: true, stage: 1, battle_won: true, enemy_kind: "boss" };
    await awardRunRewards(env, run);
    let after = await getOrCreateMetaProfile(env, 531);
    expect((after.stats.daily_quests.quests as any[]).find((q) => q.id === "dq_case_file")?.progress).toBe(1);

    await awardRunRewards(env, run);
    after = await getOrCreateMetaProfile(env, 531);
    expect((after.stats.daily_quests.quests as any[]).find((q) => q.id === "dq_case_file")?.progress).toBe(1);
  });

  it("keeps every claimed flag when quests are claimed one after another", async () => {
    const env = createTestEnv();
    const prof = await getOrCreateMetaProfile(env, 520);
    const dq = ensureDailyQuests(prof.stats);
    for (const q of dq.quests) q.progress = q.goal;
    env.__db
      .prepare("UPDATE player_meta SET stats = ? WHERE user_id = ?")
      .run(JSON.stringify({ ...prof.stats, daily_quests: dq }), 520);

    const first = await claimDailyQuest(env, 520, String(dq.quests[0].id));
    const second = await claimDailyQuest(env, 520, String(dq.quests[1].id));
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    const after = await getOrCreateMetaProfile(env, 520);
    const quests = after.stats.daily_quests.quests as any[];
    expect(quests.filter((q) => q.claimed).map((q) => q.id).sort()).toEqual(
      [dq.quests[0].id, dq.quests[1].id].sort(),
    );
    expect(after.tugriki).toBe(Number(dq.quests[0].reward) + Number(dq.quests[1].reward));
    expect((await claimDailyQuest(env, 520, String(dq.quests[0].id))).ok).toBe(false);
  });

  it("aggregates meta stats", async () => {
    const env = createTestEnv();
    await getOrCreateMetaProfile(env, 519);
    await addTugriki(env, 519, 50);
    const agg = await getMetaAggregateStats(env);
    expect(agg.meta_players).toBe(1);
    expect(agg.total_tugriki).toBe(50);
    expect(agg.max_level).toBe(1);
  });
});
