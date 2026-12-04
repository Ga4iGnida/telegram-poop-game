import { describe, expect, it } from "vitest";
import { compareBattleClaim, simulateBattle, type CombatSetup } from "../src/combat/sim";

function setup(overrides: Partial<CombatSetup> = {}): CombatSetup {
  return {
    seed: 7,
    hero: {
      id: "tanya",
      hp: 84,
      max_hp: 84,
      energy: 3,
      energy_per_turn: 3,
      block: 0,
      rage: 0,
    },
    boss: {
      id: "vanya",
      hp: 10,
      max_hp: 78,
      block: 0,
      atk: 10,
      moves: [{ type: "attack", dmg: 10 }],
      mechanic: null,
      phase2: null,
    },
    deck: [],
    hand: ["chair_pgvgv"],
    draw_pile: [],
    discard_pile: [],
    card_levels: { chair_pgvgv: 1 },
    items: [],
    ...overrides,
  };
}

describe("server combat simulator", () => {
  it("kills a low-HP boss with a supported card and is deterministic", () => {
    const first = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    const second = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    expect(first).toEqual(second);
    expect(first.supported).toBe(true);
    expect(first.winner).toBe("hero");
    expect(first.boss_hp).toBe(0);
    expect(first.damage).toBe(22);
  });

  it("resolves a loss when the hero ends the turn at 1 HP", () => {
    const result = simulateBattle(setup({
      hero: { id: "tanya", hp: 1, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 10, moves: [{ type: "attack", dmg: 10 }] },
    }), [{ action: { type: "end" }, rolls: [] }]);
    expect(result.supported).toBe(true);
    expect(result.winner).toBe("boss");
    expect(result.hero_hp).toBe(0);
    expect(result.turns).toBe(1);
  });

  it("fails closed on an unsupported card", () => {
    const result = simulateBattle(setup({
      hand: ["sum_guard"],
      card_levels: { sum_guard: 1 },
    }), [{ action: { type: "play", card: "sum_guard" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("card_not_supported");
  });

  it("rejects a card that is not in hand", () => {
    const result = simulateBattle(setup(), [{ action: { type: "play", card: "fact" }, rolls: [] }]);
    expect(result.supported).toBe(false);
    expect(result.reason).toBe("card_not_in_hand");
  });

  it("compares battle damage, turns and winner", () => {
    const result = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    expect(compareBattleClaim(result, { battle_damage: 22, battle_turns: 1, won: true })).toEqual({ ok: true });
    expect(compareBattleClaim(result, { battle_damage: 23, battle_turns: 1, won: true })).toEqual({ ok: false, reason: "damage_mismatch" });
    expect(compareBattleClaim(result, { battle_damage: 22, battle_turns: 2, won: true })).toEqual({ ok: false, reason: "turns_mismatch" });
  });
});
