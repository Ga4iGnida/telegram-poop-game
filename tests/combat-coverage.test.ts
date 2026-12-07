import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";
import { COMBAT_ALLY_COVERAGE, COMBAT_BOSS_COVERAGE, COMBAT_CARD_COVERAGE, COMBAT_HERO_COVERAGE, COMBAT_ITEM_COVERAGE, bossCoverageSummary, cardCoverageSummary } from "../src/combat/coverage";
import { combatAllySupport, combatBossSupport, combatCardSupport, combatHeroSupport, combatItemSupport } from "../src/combat/sim";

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

function configuredItemIds(): string[] {
  return ((baseGameConfig().items || []) as Array<Record<string, any>>)
    .map((item) => String(item.id || ""))
    .filter(Boolean)
    .sort();
}

function configuredBossIds(): string[] {
  const cfg = baseGameConfig();
  const ids = new Set<string>();
  for (const boss of [...((cfg.bosses || []) as Array<Record<string, any>>), ...((cfg.extra_bosses || []) as Array<Record<string, any>>)]) {
    if (boss?.id) ids.add(String(boss.id));
    for (const creep of (boss.creeps || []) as Array<Record<string, any>>) {
      if (creep?.id) ids.add(String(creep.id));
    }
    // Story elites are generated for the twelve stages. Extra endless bosses
    // do not have story elite variants.
    if ((cfg.bosses || []).some((b: any) => b.id === boss.id)) {
      const elite = String(boss.id || "");
      if (elite) ids.add(`elite_${elite}`);
    }
  }
  for (const b of [
    ...((cfg.act2_liza_bosses || []) as Array<Record<string, any>>),
    ...((cfg.act3_rita_bosses || []) as Array<Record<string, any>>),
    ...((cfg.act4_bosses || []) as Array<Record<string, any>>),
    ...(cfg.act5_super_ex ? [cfg.act5_super_ex as Record<string, any>] : []),
    ...((cfg.secret_bosses || []) as Array<Record<string, any>>),
  ]) {
    if (b?.id) ids.add(String(b.id));
  }
  return [...ids].sort();
}

describe("combat coverage manifest", () => {
  it("lists every configured hero and card", () => {
    const cfg = baseGameConfig();
    expect(Object.keys(COMBAT_HERO_COVERAGE).sort()).toEqual(Object.keys((cfg.heroes || {}) as Record<string, unknown>).sort());
    expect(Object.keys(COMBAT_CARD_COVERAGE).sort()).toEqual(configuredCardIds());
    expect(Object.keys(COMBAT_ITEM_COVERAGE).sort()).toEqual(configuredItemIds());
    expect(Object.keys(COMBAT_ALLY_COVERAGE).sort()).toEqual(Object.keys((cfg.allies || {}) as Record<string, unknown>).sort());
    expect(cardCoverageSummary().total).toBe(80);
    expect(Object.keys(COMBAT_BOSS_COVERAGE).sort()).toEqual(configuredBossIds());
    expect(bossCoverageSummary()).toEqual({ simulated: 79, pending: 0, total: 79 });
  });

  it("does not claim coverage for an effect the reducer rejects", () => {
    const falseClaims = Object.entries(COMBAT_CARD_COVERAGE)
      .filter(([id, status]) => status === "simulated" && !combatCardSupport(id).supported)
      .map(([id]) => `${id}:${combatCardSupport(id).reason}`);
    expect(falseClaims).toEqual([]);
    for (const [id, status] of Object.entries(COMBAT_HERO_COVERAGE)) {
      if (status === "simulated") expect(combatHeroSupport(id).supported).toBe(true);
    }
    for (const [id, status] of Object.entries(COMBAT_ITEM_COVERAGE)) {
      expect(combatItemSupport(id).supported, id).toBe(status === "simulated");
    }
    for (const [id, status] of Object.entries(COMBAT_ALLY_COVERAGE)) {
      expect(combatAllySupport(id).supported, id).toBe(status === "simulated");
    }
    for (const [id, status] of Object.entries(COMBAT_BOSS_COVERAGE)) {
      expect(combatBossSupport(id).supported, id).toBe(status === "simulated");
    }
  });
});
