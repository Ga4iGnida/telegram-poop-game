import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { COMBAT_CARD_COVERAGE, COMBAT_HERO_COVERAGE, cardCoverageSummary } from "../src/combat/coverage";
import { combatCardSupport, combatHeroSupport } from "../src/combat/sim";

function configuredCardIds(): string[] {
  const cfg = baseGameConfig();
  const ids = new Set(Object.keys((cfg.cards || {}) as Record<string, unknown>));
  for (const hero of Object.values((cfg.heroes || {}) as Record<string, any>)) {
    for (const card of (hero.unique_cards || []) as Array<Record<string, any>>) {
      if (card?.id) ids.add(String(card.id));
    }
  }
  return [...ids].sort();
}

describe("combat coverage manifest", () => {
  it("lists every configured hero and card", () => {
    const cfg = baseGameConfig();
    expect(Object.keys(COMBAT_HERO_COVERAGE).sort()).toEqual(Object.keys((cfg.heroes || {}) as Record<string, unknown>).sort());
    expect(Object.keys(COMBAT_CARD_COVERAGE).sort()).toEqual(configuredCardIds());
    expect(cardCoverageSummary().total).toBe(80);
  });

  it("does not claim coverage for an effect the reducer rejects", () => {
    const falseClaims = Object.entries(COMBAT_CARD_COVERAGE)
      .filter(([id, status]) => status === "simulated" && !combatCardSupport(id).supported)
      .map(([id]) => `${id}:${combatCardSupport(id).reason}`);
    expect(falseClaims).toEqual([]);
    for (const [id, status] of Object.entries(COMBAT_HERO_COVERAGE)) {
      if (status === "simulated") expect(combatHeroSupport(id).supported).toBe(true);
    }
  });
});
