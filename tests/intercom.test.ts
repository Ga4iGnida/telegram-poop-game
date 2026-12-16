import { describe, expect, it, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = readFileSync("static/game/js/story_dossier.js", "utf8");
const story = JSON.parse(readFileSync("static/game/data/story.json", "utf8"));

function client() {
  const context: Record<string, any> = {
    window: {}, state: { mode: "story" }, storySkipAll: false, storyQueue: null,
    CONFIG: { story, tutorial: [{ id: "pick_card" }, { id: "play_card" }, { id: "boss_intent" }] },
    tutActive: true, tutStepIdx: 0, syncMusicMood: vi.fn(), sfx: vi.fn(),
    $: () => ({ classList: { add() {}, remove() {} } }),
  };
  runInNewContext(script, context);
  context.renderStoryLine = vi.fn();
  context.renderTutorialStep = vi.fn();
  return context;
}

describe("Act I intercom", () => {
  it("keeps a short scene with valid portraits, releases the battle once and restores its music", () => {
    const c = client();
    const done = vi.fn();
    c.openStoryScene({ ...story.intercom, intercom: true }, "В БОЙ!", done);
    expect(c.storyQueue.lines).toHaveLength(4);
    for (const line of c.storyQueue.lines) expect(existsSync("static" + line.avatar)).toBe(true);
    expect(c.sfx).toHaveBeenCalledWith("doorCall");
    c.closeStoryModal(true);
    c.closeStoryModal(true);
    expect(done).toHaveBeenCalledTimes(1);
    expect(c.syncMusicMood.mock.calls).toEqual([["story"], ["battle"]]);
    c.openStoryScene(story.creeps.creep_vanya_2);
    expect(c.storyQueue.lines).toEqual(story.creeps.creep_vanya_2.lines);
  });

  it("advances a direct swipe just as far as preview then play", () => {
    const swipe = client();
    const tap = client();
    tap.advanceTutorial("pick_card");
    expect(tap.tutStepIdx).toBe(1);
    for (const c of [swipe, tap]) {
      c.advanceTutorial("play_card");
      expect(c.tutStepIdx).toBe(2);
    }
  });

  it("reads the current shield and energy without spending them", () => {
    const c = client();
    const hero = Object.freeze({ energy: 2 });
    expect(c.doorLesson("pick_card", { block: 3 }, hero).body).toContain("Щит двери: 3");
    expect(c.doorLesson("pick_card", { block: 0 }, hero).body).toContain("без щита");
    expect(c.doorLesson("end_turn", {}, hero).title).toContain("2 ОД");
  });

  it.each([[84, 0], [79, 5], [12, 29]])("caps camp healing at %i current HP", (hp, amount) => {
    expect(client().campHealAmount({ hp, maxHp: 84 })).toBe(amount);
  });
});

it("targets a playable direct hit and respects cooldown, lock and cost", () => {
  const c = client();
  c.getCardView = (id: string) => ({ id, cost: id === "chair_pgvgv" ? 2 : 1 });
  c.getCardCost = (card: {cost: number}) => card.cost;
  const run = {
    mode: "story", hand: ["fact", "chair_pgvgv", "idi_v_pen", "idi_v_pen"],
    hero: { energy: 3 }, boss: { id: "creep_vanya_1", block: 6 }, lockedCardIdx: 2,
    cardCooldowns: { idi_v_pen: 0 }
  };
  expect(c.tutorialHandIndex(run)).toBe(3);
  run.cardCooldowns.idi_v_pen = 1;
  expect(c.tutorialHandIndex(run)).toBe(1);
  run.hero.energy = 1;
  expect(c.tutorialHandIndex(run)).toBe(0);
  run.hero.energy = 0;
  expect(c.tutorialHandIndex(run)).toBe(-1);
});
