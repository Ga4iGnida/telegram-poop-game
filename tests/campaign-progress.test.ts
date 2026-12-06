import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { getCampaignProgress, recordCampaignProgress } from "../src/db/campaign";
import { awardRunRewards } from "../src/db/meta";
import { baseGameConfig } from "../src/game/config";
import { signGameToken } from "../src/lib/token";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const BOSSES = (baseGameConfig().bosses as Array<{ id: string }>) || [];

function seedMeta(env: TestEnv, uid: number, stats: Record<string, unknown>, hero = "liza"): void {
  env.__db
    .prepare(
      "INSERT INTO player_meta (user_id, story_cleared_tanya, active_hero, stats) VALUES (?, 1, ?, ?)",
    )
    .run(uid, hero, JSON.stringify(stats));
}

function progressRows(env: TestEnv, uid: number) {
  return queryTestDb<{
    act_id: string;
    chapter_id: string;
    unlocked: number;
    cleared: number;
    cleared_by_hero: string;
    cleared_at: string | null;
  }>(
    env,
    "SELECT act_id, chapter_id, unlocked, cleared, cleared_by_hero, cleared_at FROM player_campaign_progress WHERE user_id = ? ORDER BY act_id, chapter_id",
    uid,
  );
}

describe("campaign progress", () => {
  it("starts a new player on act 1 without seeding the table", async () => {
    const env = createTestEnv();
    const progress = await getCampaignProgress(env, 9001);

    expect(progress.legacy).toBe(false);
    expect(progress.acts.map((act) => act.act_id)).toEqual(["act_1", "act_2"]);
    expect(progress.acts[0]).toMatchObject({
      act: 1,
      order: 1,
      name: "Акт I",
      unlocked: true,
      cleared: false,
      cleared_by_hero: "",
    });
    expect(progress.acts[1]).toMatchObject({ act: 2, order: 2, unlocked: false, cleared: false });
    expect(progress.acts[0].chapters[0]).toEqual({
      chapter_id: "chapter_vanya",
      boss_id: "vanya",
      stage: 1,
      unlocked: true,
      cleared: false,
      cleared_by_hero: "",
    });
    expect(progress.acts[0].chapters.slice(1).every((chapter) => !chapter.unlocked)).toBe(true);
    expect(progress.acts[1].chapters.every((chapter) => !chapter.unlocked)).toBe(true);
    expect(progressRows(env, 9001)).toHaveLength(0);
  });

  it("imports legacy story flags as cleared acts and chapters with the active hero", async () => {
    const env = createTestEnv();
    const seen = Object.fromEntries(
      BOSSES.map((_, index) => [String(index + 1), 1]),
    );
    const clears = Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7, 8].map((stage) => [String(stage), 1]),
    );
    seedMeta(env, 9002, { story_stage_seen: seen, story_stage_clears: clears, act2_cleared: 1 });

    const progress = await getCampaignProgress(env, 9002);

    expect(progress.legacy).toBe(true);
    expect(progress.acts.map((act) => act.cleared)).toEqual([true, true]);
    expect(progress.acts.map((act) => act.cleared_by_hero)).toEqual(["tanya", "tanya"]);
    expect(progress.acts[0].chapters.every((chapter) => chapter.cleared)).toBe(true);
    expect(progress.acts[0].chapters[0]).toMatchObject({
      chapter_id: "chapter_vanya",
      cleared: true,
      cleared_by_hero: "tanya",
    });
    // Act II was cleared without per-stage stats: the act flag covers its chapters.
    expect(progress.acts[1].chapters.every((chapter) => chapter.cleared)).toBe(true);
    expect(progress.acts[1].chapters[0].cleared_by_hero).toBe("tanya");

    const rows = progressRows(env, 9002);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ act_id: "act_1", chapter_id: "", unlocked: 1, cleared: 1, cleared_by_hero: "tanya" }),
        expect.objectContaining({ act_id: "act_2", chapter_id: "", unlocked: 1, cleared: 1, cleared_by_hero: "tanya" }),
        expect.objectContaining({ act_id: "act_1", chapter_id: "chapter_vanya", cleared: 1, cleared_by_hero: "tanya" }),
      ]),
    );

    const again = await getCampaignProgress(env, 9002);
    expect(again).toEqual(progress);
    expect(progressRows(env, 9002)).toHaveLength(rows.length);
  });

  it("keeps one row, monotonic flags and the first clearing hero", async () => {
    const env = createTestEnv();
    const write = (heroId: string, unlocked: boolean, cleared: boolean) =>
      recordCampaignProgress(env, 9003, {
        actId: "act_1",
        chapterId: "chapter_vanya",
        heroId,
        unlocked,
        cleared,
      });

    await write("tanya", true, true);
    const [first] = progressRows(env, 9003);
    expect(first).toMatchObject({ unlocked: 1, cleared: 1, cleared_by_hero: "tanya" });
    expect(first.cleared_at).toBeTruthy();

    await write("liza", false, false);
    let rows = progressRows(env, 9003);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ unlocked: 1, cleared: 1, cleared_by_hero: "tanya" });
    expect(rows[0].cleared_at).toBe(first.cleared_at);

    await write("liza", true, true);
    rows = progressRows(env, 9003);
    expect(rows).toHaveLength(1);
    expect(rows[0].cleared_by_hero).toBe("tanya");
    expect(rows[0].cleared_at).toBe(first.cleared_at);

    await recordCampaignProgress(env, 9003, {
      actId: "act_1",
      chapterId: "",
      heroId: "tanya",
      unlocked: true,
      cleared: true,
    });
    expect(progressRows(env, 9003)).toHaveLength(2);
  });

  it("records chapter and act progress from story rewards", async () => {
    const env = createTestEnv();
    await awardRunRewards(env, { user_id: 9004, damage: 500, mode: "story", won: true, stage: 1 });

    let progress = await getCampaignProgress(env, 9004);
    expect(progress.acts[0].chapters[0]).toMatchObject({
      chapter_id: "chapter_vanya",
      cleared: true,
      cleared_by_hero: "tanya",
    });
    expect(progress.acts[0].cleared).toBe(false);

    await awardRunRewards(env, {
      user_id: 9004,
      damage: 500,
      mode: "story",
      won: true,
      battle_won: true,
      enemy_kind: "boss",
      stage: 8,
    });

    progress = await getCampaignProgress(env, 9004);
    expect(progress.acts[0].cleared).toBe(true);
    expect(progress.acts[0].cleared_by_hero).toBe("tanya");
    expect(progress.acts[1].unlocked).toBe(true);
  });

  it("exposes campaign progress through GET /api/game/meta/state", async () => {
    const env = createTestEnv();
    const token = await signGameToken({ uid: 9005, un: "campaign", fn: "Campaign" }, env.BOT_TOKEN);
    const res = await worker.fetch(
      new Request("https://example.test/api/game/meta/state", {
        headers: { authorization: `Bearer ${token}` },
      }),
      env,
      ctx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.campaign.legacy).toBe(false);
    expect(body.campaign.acts).toHaveLength(2);
    expect(body.campaign.acts[0]).toMatchObject({ act_id: "act_1", unlocked: true });
    expect(body.campaign.acts[1].unlocked).toBe(false);
  });
});
