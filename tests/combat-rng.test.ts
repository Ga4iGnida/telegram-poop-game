import { describe, expect, it } from "vitest";
import { simulateBattle, type CombatSetup } from "../src/combat/sim";

function setup(): CombatSetup {
  return {
    seed: 123,
    hero: { id: "tanya", hp: 1000, max_hp: 1000, energy: 99, energy_per_turn: 3, block: 0, rage: 0 },
    boss: {
      id: "vanya",
      hp: 10000,
      max_hp: 10000,
      block: 0,
      atk: 0,
      rating: 8,
      moves: [{ type: "attack", dmg: 1 }],
    },
    deck: ["threat_contract"],
    hand: ["threat_contract"],
    draw_pile: [],
    discard_pile: [],
    card_levels: { threat_contract: 1 },
    items: [],
  };
}

describe("combat RNG replay", () => {
  it("uses the recorded rolls for the critical hit decision", () => {
    const crit = simulateBattle(setup(), [
      { action: { type: "play", card: "threat_contract" }, rolls: [0], has_rolls: true },
    ]);
    const normal = simulateBattle(setup(), [
      { action: { type: "play", card: "threat_contract" }, rolls: [1], has_rolls: true },
    ]);
    expect(crit.reason).not.toBe("rng_rolls_missing");
    expect(normal.reason).not.toBe("rng_rolls_missing");
    expect(crit.damage).toBeGreaterThan(normal.damage);
  });

  it("fails closed when a recorded action is missing a required roll", () => {
    const result = simulateBattle(setup(), [
      { action: { type: "play", card: "threat_contract" }, rolls: [], has_rolls: true },
    ]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("rng_rolls_missing");
  });

  it("keeps seeded fallback for legacy actions without rolls", () => {
    const result = simulateBattle(setup(), [
      { action: { type: "play", card: "threat_contract" }, rolls: [] },
    ]);
    expect(result.reason).not.toBe("rng_rolls_missing");
  });

  it("steals shield before dealing steal_plates damage", () => {
    const state = setup();
    state.boss.hp = 30;
    state.boss.max_hp = 30;
    state.boss.block = 6;
    state.deck = ["steal_plates"];
    state.hand = ["steal_plates"];
    state.card_levels = { steal_plates: 1 };
    const result = simulateBattle(state, [
      { action: { type: "play", card: "steal_plates" }, rolls: [1], has_rolls: true },
    ]);
    expect(result.boss_hp).toBe(21);
  });
});
