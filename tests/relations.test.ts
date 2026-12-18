import { describe, expect, it } from "vitest";
import { adjustRelation, getPlayerRelations, relationTier } from "../src/db/relations";
import { createTestEnv } from "./helpers/d1";

describe("GDD v1.0 sympathy / relations system", () => {
  it("maps all 5 canonical tiers with exact multipliers and bratany bonus", () => {
    expect(relationTier(-50)).toEqual({ id: "hate", label: "Ненависть", mult: 0.75, bonus3: false });
    expect(relationTier(-15)).toEqual({ id: "dislike", label: "Неприязнь", mult: 0.85, bonus3: false });
    expect(relationTier(0)).toEqual({ id: "norm", label: "Норм", mult: 1.0, bonus3: false });
    expect(relationTier(25)).toEqual({ id: "friends", label: "Друзья", mult: 1.15, bonus3: false });
    expect(relationTier(60)).toEqual({ id: "bratany", label: "Братаны", mult: 1.25, bonus3: true });
  });

  it("persists asymmetric relations and enforces idempotent event flags", async () => {
    const env = createTestEnv();
    const r1 = await adjustRelation(env, 101, "tanya", "liza", 30, "act1_help");
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.applied).toBe(true);
      expect(r1.row.value).toBe(30);
      expect(r1.row.tier.label).toBe("Друзья");
    }

    const rDup = await adjustRelation(env, 101, "tanya", "liza", 30, "act1_help");
    expect(rDup.ok).toBe(true);
    if (rDup.ok) {
      expect(rDup.applied).toBe(false);
      expect(rDup.row.value).toBe(30);
    }

    await adjustRelation(env, 101, "liza", "tanya", -45, "act1_clash");
    const all = await getPlayerRelations(env, 101);
    expect(all.length).toBe(30);
    expect(all.find((r) => r.from_id === "tanya" && r.to_id === "liza")?.tier.label).toBe("Друзья");
    expect(all.find((r) => r.from_id === "liza" && r.to_id === "tanya")?.tier.label).toBe("Ненависть");
  });

  it("applies a flag event once even when requests race", async () => {
    const env = createTestEnv();
    const results = await Promise.all([
      adjustRelation(env, 102, "tanya", "rita", 2, "tg_chat:act1"),
      adjustRelation(env, 102, "tanya", "rita", 2, "tg_chat:act1"),
      adjustRelation(env, 102, "tanya", "rita", 2, "tg_chat:act1"),
    ]);
    expect(results.filter((r) => r.ok && r.applied)).toHaveLength(1);
    const rows = await getPlayerRelations(env, 102);
    expect(rows.find((r) => r.from_id === "tanya" && r.to_id === "rita")?.value).toBe(2);
  });
});

import { simulateBattle } from "../src/combat/sim";

describe("GDD v1.0 sympathy combat scaling", () => {
  it("scales ally skill damage by ally_sympathy_mult (0.75x vs 1.25x) without blocking", () => {
    const base = {
      seed: 7,
      hero: { id: "tanya", hp: 40, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: {
        id: "vanya", name: "Ваня", hp: 100, max_hp: 100, block: 0, atk: 6,
        moves: [{ type: "attack", dmg: 6 }], mechanic: null, phase2: null,
      },
      deck: [], hand: [], draw_pile: [], discard_pile: [],
      card_levels: {}, items: [],
      ally_levels: { liza: 5 },
    };

    const low = simulateBattle({ ...base, ally_sympathy_mult: { liza: 0.75 } } as any, [
      { action: { type: "ally", ally: "liza", skill: "liza_candle" }, rolls: [0.5] },
    ]);
    const high = simulateBattle({ ...base, ally_sympathy_mult: { liza: 1.25 } } as any, [
      { action: { type: "ally", ally: "liza", skill: "liza_candle" }, rolls: [0.5] },
    ]);

    expect(Number(low.snapshot?.hero.hp || 0)).toBeLessThan(Number(high.snapshot?.hero.hp || 0));
  });

  it("triggers bonus3 (+6 dmg, +4 block) on 3rd skill at tier 5 (bratany) and not at tier 4", () => {
    const base = {
      seed: 1,
      hero: { id: "tanya", hp: 80, max_hp: 80, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
      boss: { id: "vanya", hp: 100, max_hp: 100, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }], mechanic: null, phase2: null },
      deck: [], hand: [], draw_pile: [], discard_pile: [],
      card_levels: {}, items: [],
      ally_levels: { liza: 5 },
    };
    const tier4 = simulateBattle({ ...base, ally_sympathy_tier: { liza: 4 }, ally_sympathy_mult: { liza: 1.15 } } as any, [
      { action: { type: "ally", ally: "liza", skill: "liza_candle" }, rolls: [0.5] },
    ]);
    const tier5 = simulateBattle({ ...base, ally_sympathy_tier: { liza: 5 }, ally_sympathy_mult: { liza: 1.25 } } as any, [
      { action: { type: "ally", ally: "liza", skill: "liza_candle" }, rolls: [0.5] },
    ]);
    expect(Number(tier5.damage) - Number(tier4.damage)).toBe(6);
    expect(Number(tier5.snapshot?.hero.block || 0) - Number(tier4.snapshot?.hero.block || 0)).toBe(4);
  });
});
