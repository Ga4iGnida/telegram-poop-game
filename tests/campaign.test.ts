import { describe, expect, it } from "vitest";
import { baseGameConfig, buildGameConfig } from "../src/game/config";
import { actForStage, campaignActs, finalCampaignStage, firstStageOfAct, lastStageOfAct } from "../src/game/campaign";

describe("campaign act metadata", () => {
  const cfg = baseGameConfig();

  it("is exposed to the client config", () => {
    expect(buildGameConfig({}, "").campaign).toEqual(cfg.campaign);
  });

  it("covers every story stage exactly once", () => {
    const acts = campaignActs(cfg);
    expect(acts.map((act) => act.id)).toEqual([1, 2]);
    expect(acts.map((act) => act.order)).toEqual([1, 2]);

    const stages = acts.flatMap((act) => act.stages);
    expect(stages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(stages.length).toBe(((cfg.bosses || []) as any[]).length);
    expect(new Set(stages).size).toBe(stages.length);
  });

  it("maps stage boundaries from config instead of a hardcoded 9", () => {
    expect(actForStage(1, cfg)).toBe(1);
    expect(actForStage(0, cfg)).toBe(1);
    expect(actForStage(8, cfg)).toBe(1);
    expect(actForStage(9, cfg)).toBe(2);
    expect(actForStage(12, cfg)).toBe(2);
    expect(firstStageOfAct(2, cfg)).toBe(9);
    expect(lastStageOfAct(1, cfg)).toBe(8);
    expect(lastStageOfAct(2, cfg)).toBe(12);
    expect(finalCampaignStage(cfg)).toBe(12);

    const custom = { campaign: { acts: [{ id: 7, order: 1, name: "Test", stages: [1, 2] }] } };
    expect(actForStage(2, custom)).toBe(7);
    expect(firstStageOfAct(7, custom)).toBe(1);
    expect(finalCampaignStage(custom)).toBe(2);
  });
});
