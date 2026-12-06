import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";

const cards = (baseGameConfig() as any).cards || {};

function levels(id: string): Array<Record<string, any>> {
  return cards[id]?.levels || [];
}

describe("card data encodes client effects for server replay", () => {
  it("keeps iron_nerves turn-based reflect data", () => {
    expect(levels("iron_nerves").map((level) => level.reflect)).toEqual([1, 1, 2, 2, 3, 3, 3, 3, 3, 4]);
    expect(levels("iron_nerves").every((level) => level.reflect_pct === undefined || level.reflect_pct === 0.5)).toBe(true);
  });

  it("keeps blacklist shield stripping on every level", () => {
    expect(levels("blacklist_ban").map((level) => level.strip_pct)).toEqual([0.6, 0.8, 1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("keeps the legendary bat stun and attack reset", () => {
    for (const level of levels("leg_grandma_bat")) {
      expect(level.dmg).toBeGreaterThan(0);
      expect(level.stun).toBe(1);
      expect(level.atk_strip_total).toBe(true);
      expect(level.pierce).toBe(true);
    }
  });

  it("keeps legendary cleanse/pierce/crit fields", () => {
    expect(levels("pohui").every((level) => level.cleanse === true)).toBe(true);
    expect(levels("leg_iron_sisterhood").every((level) => level.cleanse === true)).toBe(true);
    expect(levels("leg_venereal_storm").every((level) => level.pierce === true)).toBe(true);
    expect(levels("leg_biysk_queen").every((level) => level.pierce === true && level.crit_next === 1)).toBe(true);
  });

  it("keeps every synergy pair connected to real unique cards", () => {
    const synergies = ((baseGameConfig() as any).synergies || []) as Array<Record<string, any>>;
    expect(synergies.length).toBeGreaterThanOrEqual(30);
    const seen = new Set<string>();
    for (const pair of synergies) {
      expect(cards[pair.a], `missing card ${pair.a}`).toBeTruthy();
      expect(cards[pair.b], `missing card ${pair.b}`).toBeTruthy();
      const key = [pair.a, pair.b].sort().join("+");
      expect(seen.has(key), `duplicate synergy ${key}`).toBe(false);
      seen.add(key);
      expect(pair.name).toBeTruthy();
      expect(pair.bonus && Object.keys(pair.bonus).length, `empty bonus for ${pair.a}+${pair.b}`).toBeGreaterThan(0);
    }
    expect(synergies.some((pair) => pair.a === "frost_balkon" && pair.b === "nochnaya_smena_12_chasov")).toBe(true);
    expect(synergies.some((pair) => pair.a === "leg_vhs_glitch" && pair.b === "cassette_rewind")).toBe(true);
  });
});
