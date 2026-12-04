import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { COMBAT_CARD_COVERAGE } from "../src/combat/coverage";
import { combatCardSupport, simulateBattle, type CombatSetup } from "../src/combat/sim";

function allCardIds(): string[] {
  const cfg = baseGameConfig();
  const ids = new Set(Object.keys((cfg.cards || {}) as Record<string, unknown>));
  for (const hero of Object.values((cfg.heroes || {}) as Record<string, any>)) {
    for (const card of (hero.unique_cards || []) as Array<Record<string, any>>) {
      if (card?.id) ids.add(String(card.id));
    }
  }
  return [...ids].sort();
}

function setup(cardId: string): CombatSetup {
  return {
    seed: 11,
    hero: { id: "tanya", hp: 10000, max_hp: 10000, energy: 99, energy_per_turn: 3, block: 0, rage: 0 },
    boss: { id: "vanya", hp: 10000, max_hp: 10000, block: 0, atk: 0, moves: [{ type: "attack", dmg: 0 }] },
    deck: [cardId],
    hand: [cardId],
    draw_pile: [],
    discard_pile: [],
    card_levels: { [cardId]: 1 },
    items: [],
  };
}

describe("automatic card simulation", () => {
  it("executes every supported card without a card-support failure", () => {
    for (const id of allCardIds()) {
      const status = COMBAT_CARD_COVERAGE[id];
      const support = combatCardSupport(id);
      expect(status, `${id} is missing from the coverage manifest`).toBeDefined();
      if (status === "pending") {
        expect(support.supported, `${id} must expose a pending reason`).toBe(false);
        continue;
      }
      expect(support.supported, `${id} is marked simulated but unsupported: ${support.reason}`).toBe(true);
      const result = simulateBattle(setup(id), [{ action: { type: "play", card: id }, rolls: [] }]);
      expect(["card_not_supported", "card_not_in_hand", "not_enough_energy"], `${id} failed before its effect: ${result.reason}`).not.toContain(result.reason);
    }
  });

  it("has no card outside the manifest", () => {
    expect(Object.keys(COMBAT_CARD_COVERAGE).sort()).toEqual(allCardIds());
  });
});
