import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function loadCombatFormulas() {
  const src = fs.readFileSync(path.resolve("static/game/js/combat_ults.js"), "utf8");
  const ctx: Record<string, any> = { window: {} };
  vm.runInNewContext(src, ctx);
  return ctx.window.CombatFormulas;
}

describe("CombatFormulas (JS client pure formulas)", () => {
  const F = loadCombatFormulas();

  it("calculates ult multiplier with raid phase 5, talents, combo, and dmg buff", () => {
    const mult = F.calcUltMultiplier({
      raidUltMult: 0.2,
      isRaidPhase5: true,
      talentUltMult: 0.15,
      atkPct: 0.1,
      comboAtkPct: 0.05,
      combo: 3, // (3-1)*0.05 = 0.10
      heroDmgBuffPct: 0.5,
      heroDmgBuffTurns: 1,
    });
    // (1.2 * 1.25) * 1.15 * (1 + 0.1 + 0.1 + 0.5) = 1.5 * 1.15 * 1.7 = 2.9325
    expect(mult).toBeCloseTo(2.9325, 4);
  });

  it("calculates boss incoming damage with weak, multi-hit, extra hit, and lightning", () => {
    const normal = F.calcBossIncomingDamage({ baseDmg: 10, atkBonus: 2, weakTurns: 1, hits: 2 });
    // round(12 * 0.65) = 8; 8 * 2 = 16
    expect(normal).toEqual({ single: 8, total: 16 });

    const lightning = F.calcBossIncomingDamage({
      baseDmg: 10,
      hits: 1,
      hasExtraHit: true,
      isLightning: true,
      heroBlock: 14,
    });
    // single = 10; total = 10 + 5 + 14 = 29
    expect(lightning).toEqual({ single: 10, total: 29 });
  });

  it("tracks synergy progress and resets on threshold", () => {
    expect(F.calcSynergyNext(0)).toEqual({ triggered: false, nextCount: 1 });
    expect(F.calcSynergyNext(1)).toEqual({ triggered: false, nextCount: 2 });
    expect(F.calcSynergyNext(2)).toEqual({ triggered: true, nextCount: 0 });
  });
});

function loadCombatDotFormulas() {
  const src = fs.readFileSync(path.resolve("static/game/js/combat_dots.js"), "utf8");
  const ctx: Record<string, any> = { window: {} };
  vm.runInNewContext(src, ctx);
  return ctx.window.CombatDotFormulas;
}

describe("CombatDotFormulas (real combat_dots.js)", () => {
  const F = loadCombatDotFormulas();

  it("calculates burn duration from the same helper used by applyBurn", () => {
    expect(F.burnTurnsFor(0)).toBe(0);
    expect(F.burnTurnsFor(4)).toBe(2);
    expect(F.burnTurnsFor(12)).toBe(4);
    expect(F.burnTurnsFor(25)).toBe(7);
  });

  it("calculates poison tick and decay used by dotPoisonTick", () => {
    expect(F.poisonTickDamage(0)).toBe(0);
    expect(F.poisonTickDamage(5)).toBe(5);
    expect(F.poisonTickDamage(5, 1.5)).toBe(8);
    expect(F.poisonDecay(0)).toBe(0);
    expect(F.poisonDecay(5)).toBe(3);
    expect(F.poisonDecay(2)).toBe(0);
  });
});
