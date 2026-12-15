import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { baseGameConfig } from "../src/game/config";

const ROOT = process.cwd();
const STORY = JSON.parse(
  fs.readFileSync(path.join(ROOT, "static", "game", "data", "story.json"), "utf8"),
) as any;
const CFG = baseGameConfig() as any;

type ActId = { legacy_id: number; runtime_id: string; order: number; stages: number[] };
type ChapterId = { legacy_key: string; runtime_id: string; act: string; boss: string };
type SceneId = { legacy_path: string; act: string; chapter?: string | null; boss?: string | null };
type BossId = {
  legacy_id: string;
  kind: "story" | "extra";
  stage: number | null;
  act: string | null;
  chapter: string | null;
  ex: string | null;
  aftermath: string | null;
};
type ExId = { legacy_id: string; boss: string };
type ContentIds = {
  version: number;
  namespaces: Record<string, string>;
  runtime_ids: Record<string, string>;
  rules: string[];
  acts: Record<string, ActId>;
  chapters: Record<string, ChapterId>;
  scenes: Record<string, SceneId>;
  bosses: Record<string, BossId>;
  exes: Record<string, ExId>;
};

const IDS = CFG.content_ids as ContentIds;

// Frozen legacy order. A new act/chapter/boss/scene may be appended, but none may be renamed or removed.
const STORY_BOSS_IDS = [
  "vanya",
  "vova",
  "egor",
  "denis",
  "vlad1",
  "tolya",
  "vlad2",
  "nikita",
  "kidala_bilety",
  "alena_ploskogubcy",
  "arina_vozvrat",
  "pyatiletnyaya",
] as const;
const FINAL_BOSS_ID = STORY_BOSS_IDS[STORY_BOSS_IDS.length - 1];
const AFTERMATH_IDS = STORY_BOSS_IDS.slice(0, -1);

function entries<T>(map: Record<string, T> | undefined): Array<[string, T]> {
  return Object.entries(map || {});
}

function atPath(root: any, dotted: string): any {
  return dotted.split(".").reduce((node, key) => (node == null ? node : node[key]), root);
}

describe("content id contract", () => {
  it("publishes explicit namespaces and keeps every legacy story id", () => {
    expect(IDS.version).toBe(1);
    expect(IDS.namespaces).toEqual({
      act: "act:<legacy_act_id>",
      chapter: "chapter:<legacy_chapter_key>",
      scene: "scene:<legacy_path>",
      boss: "boss:<legacy_boss_id>",
      ex: "ex:<legacy_boss_id>",
    });
    expect(IDS.runtime_ids).toEqual({
      act: "act_<legacy_act_id>",
      chapter: "chapter_<legacy_chapter_key>",
    });
    expect(IDS.rules.length).toBeGreaterThan(0);

    expect(entries(IDS.acts).map(([id]) => id)).toEqual(["act:1", "act:2", "act:3", "act:4", "act:5"]);
    expect(Object.keys(STORY.chapters)).toEqual([...STORY_BOSS_IDS]);
    expect(Object.keys(STORY.boss_aftermath)).toEqual([...AFTERMATH_IDS]);
    expect((CFG.bosses || []).map((boss: any) => boss.id)).toEqual([...STORY_BOSS_IDS]);
    expect(entries(IDS.chapters).map(([, chapter]) => chapter.legacy_key)).toEqual([...STORY_BOSS_IDS]);
    expect(entries(IDS.exes).map(([, ex]) => ex.legacy_id)).toEqual([...STORY_BOSS_IDS]);
  });

  it("keeps acts and chapters aligned with campaign config", () => {
    const sourceActs = (CFG.campaign?.acts || []) as any[];
    expect(entries(IDS.acts).length).toBeGreaterThanOrEqual(sourceActs.length);

    const stages: number[] = [];
    for (const [id, act] of entries(IDS.acts).slice(0, sourceActs.length)) {
      expect(id).toBe(`act:${act.legacy_id}`);
      expect(act.runtime_id).toBe(`act_${act.legacy_id}`);
      const source = sourceActs.find((candidate) => candidate.id === act.legacy_id);
      expect(source, id).toBeTruthy();
      expect(act.order).toBe(source.order);
      expect(act.stages).toEqual(source.stages);
      stages.push(...act.stages);
    }
    expect(stages.slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(entries(IDS.acts).map(([, act]) => act.runtime_id)).toEqual(["act_1", "act_2", "act_3", "act_4", "act_5"]);

    const runtimeIds: string[] = [];
    for (const [id, chapter] of entries(IDS.chapters)) {
      expect(id).toBe(`chapter:${chapter.legacy_key}`);
      expect(chapter.runtime_id).toBe(`chapter_${chapter.legacy_key}`);
      runtimeIds.push(chapter.runtime_id);
      expect(STORY.chapters[chapter.legacy_key], id).toBeTruthy();

      const boss = IDS.bosses[chapter.boss];
      expect(boss, id).toBeTruthy();
      expect(boss.kind).toBe("story");
      expect(boss.legacy_id).toBe(chapter.legacy_key);
      expect(boss.chapter).toBe(id);
      expect(chapter.act).toBe(boss.act);
      expect(IDS.acts[chapter.act].stages).toContain(boss.stage);
    }

    expect(runtimeIds).toEqual(STORY_BOSS_IDS.map((id) => `chapter_${id}`));
    const allRuntimeIds = [...entries(IDS.acts).map(([, act]) => act.runtime_id), ...runtimeIds];
    expect(new Set(allRuntimeIds).size).toBe(allRuntimeIds.length);
    for (const runtimeId of allRuntimeIds) {
      expect(runtimeId).toMatch(/^(?:act_\d+|chapter_[a-z0-9_]+)$/);
    }
  });

  it("maps every boss and former without replacing legacy ids", () => {
    const storyBossIds = new Set((CFG.bosses || []).map((boss: any) => boss.id));
    const configBosses = [...(CFG.bosses || []), ...(CFG.extra_bosses || [])] as any[];
    expect(entries(IDS.bosses)).toHaveLength(configBosses.length);

    const seen = new Set<string>();
    for (const boss of configBosses) {
      const id = `boss:${boss.id}`;
      const entry = IDS.bosses[id];
      expect(entry, id).toBeTruthy();
      expect(entry.legacy_id).toBe(boss.id);
      expect(seen.has(id)).toBe(false);
      seen.add(id);

      if (storyBossIds.has(boss.id)) {
        expect(entry.kind).toBe("story");
        expect(entry.stage).toBe(boss.stage);
        expect(entry.chapter).toBe(`chapter:${boss.id}`);
        expect(entry.ex).toBe(`ex:${boss.id}`);
        expect(IDS.chapters[entry.chapter as string].boss).toBe(id);
      } else {
        expect(entry.kind).toBe("extra");
        expect(entry.stage).toBe(null);
        expect(entry.chapter).toBe(null);
        expect(entry.ex).toBe(null);
        expect(entry.aftermath).toBe(null);
      }
    }

    expect(entries(IDS.exes)).toHaveLength(STORY_BOSS_IDS.length);
    for (const [id, ex] of entries(IDS.exes)) {
      expect(id).toBe(`ex:${ex.legacy_id}`);
      const boss = IDS.bosses[ex.boss];
      expect(boss, id).toBeTruthy();
      expect(boss.legacy_id).toBe(ex.legacy_id);
      expect(boss.ex).toBe(id);
    }
  });

  it("resolves every scene id to an existing story scene and owner", () => {
    const expectedPaths = [
      "intercom",
      "prologue",
      ...Object.keys(STORY.interludes || {}).map((key) => `interludes.${key}`),
      ...Object.keys(STORY.chapters || {}).map((key) => `chapters.${key}`),
      ...Object.keys(STORY.creeps || {}).map((key) => `creeps.${key}`),
      ...Object.keys(STORY.boss_aftermath || {}).map((key) => `boss_aftermath.${key}`),
      "epilogue",
      "epilogue_hard",
      "epilogue_hardcore",
      "epilogue_archive",
    ];
    const tablePaths = entries(IDS.scenes).map(([, scene]) => scene.legacy_path);
    expect(tablePaths.slice().sort()).toEqual(expectedPaths.slice().sort());
    expect(new Set(tablePaths).size).toBe(tablePaths.length);

    for (const [id, scene] of entries(IDS.scenes)) {
      expect(id).toBe(`scene:${scene.legacy_path}`);
      const source = atPath(STORY, scene.legacy_path);
      expect(source, id).toBeTruthy();
      expect(Array.isArray(source.lines) && source.lines.length > 0, id).toBe(true);
      expect(IDS.acts[scene.act], id).toBeTruthy();

      if (scene.chapter) {
        expect(IDS.chapters[scene.chapter], id).toBeTruthy();
        expect(IDS.chapters[scene.chapter].boss).toBe(scene.boss);
      }
      if (scene.boss) {
        const boss = IDS.bosses[scene.boss];
        expect(boss, id).toBeTruthy();
        expect(boss.chapter).toBe(scene.chapter);
        expect(IDS.acts[scene.act].stages).toContain(boss.stage);
      }
    }

    for (const [, chapter] of entries(IDS.chapters)) {
      expect(IDS.scenes[`scene:chapters.${chapter.legacy_key}`], chapter.legacy_key).toBeTruthy();
    }

    for (const creepId of Object.keys(STORY.creeps || {})) {
      const scene = IDS.scenes[`scene:creeps.${creepId}`];
      expect(scene, creepId).toBeTruthy();
      const owners = (CFG.bosses || []).filter((boss: any) =>
        (boss.creeps || []).some((creep: any) => creep.id === creepId));
      expect(owners, creepId).toHaveLength(1);
      expect(scene.boss).toBe(`boss:${owners[0].id}`);
    }

    for (const boss of (CFG.bosses || []) as any[]) {
      for (const creep of boss.creeps || []) {
        if (!STORY.creeps[creep.id]) continue;
        expect(IDS.scenes[`scene:creeps.${creep.id}`]?.boss, creep.id).toBe(`boss:${boss.id}`);
      }
    }
  });

  it("covers every non-final boss with aftermath and keeps archive achievements intact", () => {
    for (const id of STORY_BOSS_IDS) {
      const boss = IDS.bosses[`boss:${id}`];
      expect(boss, id).toBeTruthy();
      if (id === FINAL_BOSS_ID) {
        // The final boss closes into epilogue, not into an aftermath reaction.
        expect(boss.aftermath).toBe(null);
        expect(STORY.boss_aftermath[id]).toBeUndefined();
      } else {
        expect(boss.aftermath).toBe(`scene:boss_aftermath.${id}`);
        const scene = IDS.scenes[boss.aftermath as string];
        expect(scene, id).toBeTruthy();
        expect(scene.legacy_path).toBe(`boss_aftermath.${id}`);
        expect(scene.boss).toBe(`boss:${id}`);
        expect(STORY.boss_aftermath[id]).toBeTruthy();
      }
    }

    expect(Object.keys(STORY.boss_aftermath)).toEqual([...AFTERMATH_IDS]);
    expect(STORY.epilogue_archive?.lines?.length).toBeGreaterThan(0);
    expect(IDS.scenes["scene:epilogue_archive"]).toBeTruthy();

    const achievements = ((CFG.meta_config?.achievements || []) as any[]);
    expect(achievements.find((achievement) => achievement.id === "ach_story_clear")).toBeTruthy();
    expect(achievements.find((achievement) => achievement.id === "ach_archive_12")?.target).toBe(
      (CFG.bosses || []).length,
    );
  });
});
