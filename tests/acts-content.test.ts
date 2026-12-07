import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";

describe("GDD v1.0 Phase 4: Acts I-III content", () => {
  it("defines 6 bosses in Act II (Liza) and 4 bosses in Act III (Rita)", () => {
    const cfg = baseGameConfig() as any;
    expect(Array.isArray(cfg.act2_liza_bosses)).toBe(true);
    expect(cfg.act2_liza_bosses.length).toBe(6);
    expect(cfg.act2_liza_bosses.every((b: any) => b.hero_id === "liza" && b.phase2)).toBe(true);

    expect(Array.isArray(cfg.act3_rita_bosses)).toBe(true);
    expect(cfg.act3_rita_bosses.length).toBe(4);
    expect(cfg.act3_rita_bosses[0].id).toBe("rita_ex_husband");
  });

  it("includes story.json intros for all 5 PHASE 8.2 creeps and Acts II-III", () => {
    const story = JSON.parse(readFileSync(resolve(__dirname, "../static/game/data/story.json"), "utf8"));
    for (const id of [
      "creep_vova_perforator",
      "creep_denis_aptechka",
      "creep_tolya_vakhta",
      "creep_nikita_torgovka",
      "creep_alena_taxi",
    ]) {
      expect(story.creeps?.[id]?.lines?.length, `missing story for ${id}`).toBeGreaterThan(0);
    }
    expect(story.interludes?.act2_liza?.lines?.length).toBeGreaterThan(0);
    expect(story.interludes?.act3_rita?.lines?.length).toBeGreaterThan(0);
    expect(story.interludes?.act4_boys?.lines?.length).toBeGreaterThan(0);
    expect(story.interludes?.act5_super_ex?.lines?.length).toBeGreaterThan(0);
  });
});

import { simulateBattle } from "../src/combat/sim";

describe("GDD v1.0 Phase 5: Act IV solo & Act V team-swap", () => {
  it("defines Act IV solo mechanics, 7 Act IV bosses, and Act V Super-Ex with 4 stages & 6 heroes", () => {
    const cfg = baseGameConfig() as any;
    expect(Object.keys(cfg.act4_solo_mechanics || {})).toEqual(["jenya", "artem", "ruslan"]);
    expect(Array.isArray(cfg.act4_bosses)).toBe(true);
    expect(cfg.act4_bosses.length).toBe(7);
    expect(cfg.act5_super_ex?.stages?.length).toBe(4);
    expect(cfg.act5_super_ex?.team_roster?.length).toBe(6);
  });

  it("rejects ally actions in solo_mode (Act IV)", () => {
    const res = simulateBattle({
      seed: 7,
      solo_mode: true,
      hero: { id: "jenya", hp: 80, max_hp: 80, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", name: "Ваня", hp: 80, max_hp: 80, block: 0, atk: 6, moves: [{ type: "attack", dmg: 6 }], mechanic: null, phase2: null },
      deck: [], hand: [], draw_pile: [], discard_pile: [], card_levels: {}, items: [],
      ally_levels: { liza: 1 },
    } as any, [{ action: { type: "ally", ally: "liza", skill: "liza_shield" }, rolls: [] }]);
    expect(res.supported).toBe(false);
    expect(res.reason).toBe("solo_no_allies");
  });

  it("swaps to next hero in team_roster on lethal hit in Act V", () => {
    const res = simulateBattle({
      seed: 7,
      team_roster: ["tanya", "liza"],
      hero: { id: "tanya", hp: 5, max_hp: 80, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", name: "Ваня", hp: 80, max_hp: 80, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }], mechanic: null, phase2: null },
      deck: [], hand: [], draw_pile: [], discard_pile: [], card_levels: {}, items: [],
    } as any, [{ action: { type: "end" }, rolls: [0.5, 0.5, 0.5, 0.5] }]);
    expect(res.snapshot?.hero.id).toBe("liza");
    expect(res.snapshot?.hero.max_hp).toBe(76);
    expect(res.snapshot?.hero.hp).toBe(57);
  });
});
