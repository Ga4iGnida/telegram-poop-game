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

  it("routes hits into elite taunts before the boss", () => {
    const result = simulateBattle(setup({
      boss: {
        id: "elite_vanya",
        hp: 39,
        max_hp: 39,
        block: 0,
        atk: 5,
        moves: [{ type: "attack", dmg: 5 }],
      },
      hero: { id: "ruslan", hp: 108, max_hp: 108, energy: 4, energy_per_turn: 3, block: 6, rage: 36 },
      hand: ["biysk_fist", "biysk_bar", "ochered_v_pyaterochke"],
      card_levels: { biysk_fist: 10, biysk_bar: 10, ochered_v_pyaterochke: 10 },
      enemy_summons: [{
        id: "elite_vanya_a",
        name: "Кент с домофоном",
        atk: 3,
        hp: 10,
        tags: { taunt: 1 },
      }],
    }), [
      { action: { type: "play", card: "biysk_fist" }, rolls: [], has_rolls: true },
      { action: { type: "play", card: "biysk_bar" }, rolls: [0.9835836173272702], has_rolls: true },
      { action: { type: "play", card: "ochered_v_pyaterochke" }, rolls: [0.1670510299779574], has_rolls: true },
    ]);
    expect(result.supported).toBe(true);
    expect(result.winner).toBe("hero");
    expect(result.damage).toBe(45);
  });

  it("uses per-action tutorial state before the first crit roll", () => {
    const result = simulateBattle(setup({
      boss: { id: "creep_vanya_1", hp: 30, max_hp: 30, block: 6, atk: 6, is_creep: true, stage: 1, moves: [{ type: "attack", dmg: 6 }] },
      hand: ["u_tanya_chair"],
      card_levels: { u_tanya_chair: 1 },
    }), [{ action: { type: "play", card: "u_tanya_chair" }, rolls: [], has_rolls: true, tutorial: true }]);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.damage).toBe(13);
  });

  it("does not prime fact crit above half HP", () => {
    const result = simulateBattle(setup({
      boss: { id: "creep_vanya_1", hp: 30, max_hp: 30, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
      hand: ["fact", "idi_v_pen"],
      card_levels: { fact: 1, idi_v_pen: 1 },
    }), [
      { action: { type: "play", card: "fact" }, rolls: [0.9], has_rolls: true, tutorial: true },
      { action: { type: "play", card: "idi_v_pen" }, rolls: [0.2], has_rolls: true },
    ]);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.damage).toBe(11);
  });

  it("applies shield shatter even when the hit is fully absorbed", () => {
    const result = simulateBattle(setup({
      boss: { id: "creep_vanya_1", hp: 30, max_hp: 30, block: 6, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
      hand: ["idi_v_pen"],
      card_levels: { idi_v_pen: 1 },
    }), [{ action: { type: "play", card: "idi_v_pen" }, rolls: [0.9], has_rolls: true }]);
    expect(result.reason).toBe("battle_not_finished");
    expect(result.damage).toBe(4);
    expect(result.boss_hp).toBe(26);
  });

  it("applies the gold fist crit damage item", () => {
    const result = simulateBattle(setup({
      boss: { id: "vanya", hp: 50, max_hp: 100, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
      hand: ["biysk_fist"],
      card_levels: { biysk_fist: 10 },
      items: ["zolotoy_kastet_94"],
    }), [{ action: { type: "play", card: "biysk_fist" }, rolls: [0], has_rolls: true }]);
    expect(result.supported).toBe(true);
    expect(result.damage).toBe(65);
  });

  it("compares battle damage, turns and winner", () => {
    const result = simulateBattle(setup(), [{ action: { type: "play", card: "chair_pgvgv" }, rolls: [] }]);
    expect(compareBattleClaim(result, { battle_damage: 22, battle_turns: 1, won: true })).toEqual({ ok: true });
    expect(compareBattleClaim(result, { battle_damage: 23, battle_turns: 1, won: true })).toEqual({ ok: false, reason: "damage_mismatch" });
    expect(compareBattleClaim(result, { battle_damage: 22, battle_turns: 2, won: true })).toEqual({ ok: false, reason: "turns_mismatch" });
  });
});
