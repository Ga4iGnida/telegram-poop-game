import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { combatCardSupport, combatHeroSupport, simulateBattle, type CombatSetup } from "../src/combat/sim";

function setup(heroId: string, hand: string, bossRating = 8): CombatSetup {
  return {
    seed: 7,
    hero: { id: heroId, hp: 1000, max_hp: 1000, energy: 99, energy_per_turn: 3, block: 0, rage: 100 },
    boss: {
      id: "vanya",
      hp: 100000,
      max_hp: 100000,
      block: 0,
      atk: 0,
      rating: bossRating,
      moves: [{ type: "attack", dmg: 1 }],
    },
    deck: [hand, "chair_pgvgv"],
    hand: [hand, "chair_pgvgv"],
    draw_pile: [],
    discard_pile: [],
    card_levels: { [hand]: 1, chair_pgvgv: 1 },
    items: [],
  };
}

describe("all-hero simulation", () => {
  it("supports every configured hero and its ultimate", () => {
    for (const heroId of Object.keys((baseGameConfig().heroes || {}) as Record<string, unknown>)) {
      expect(combatHeroSupport(heroId), heroId).toEqual({ supported: true });
      const result = simulateBattle(setup(heroId, "chair_pgvgv"), [
        { action: { type: "ult" }, rolls: [] },
        { action: { type: "end" }, rolls: [] },
      ]);
      expect(result.reason, heroId).not.toBe("hero_not_supported");
      expect(result.reason, heroId).not.toBe("hero_ult_missing");
      expect(result.reason, heroId).not.toBe("ult_not_ready");
    }
  });

  it("applies threat_contract rating scaling", () => {
    expect(combatCardSupport("threat_contract").supported).toBe(true);
    const low = simulateBattle(setup("tanya", "threat_contract", 1), [
      { action: { type: "play", card: "threat_contract" }, rolls: [] },
    ]);
    const high = simulateBattle(setup("tanya", "threat_contract", 8), [
      { action: { type: "play", card: "threat_contract" }, rolls: [] },
    ]);
    expect(low.damage).toBeGreaterThan(0);
    expect(high.damage).toBeGreaterThan(low.damage);
  });

  it("fires the shark deathrattle when its taunt body dies", () => {
    const state = setup("tanya", "leg_akula_pirat_156");
    state.boss.moves = [{ type: "attack", dmg: 100 }];
    const result = simulateBattle(state, [
      { action: { type: "play", card: "leg_akula_pirat_156" }, rolls: [] },
      { action: { type: "end" }, rolls: [] },
    ]);
    // 13 summon attack + 20 deathrattle.
    expect(result.damage).toBeGreaterThanOrEqual(33);
  });
});
