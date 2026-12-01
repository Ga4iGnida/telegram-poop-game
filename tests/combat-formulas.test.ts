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

  it("calculates burn turns and poison tick decay", () => {
    expect(F.calcBurnTurns(0)).toBe(0);
    expect(F.calcBurnTurns(4)).toBe(1);
    expect(F.calcBurnTurns(12, 1)).toBe(4);
    expect(F.calcBurnTurns(25)).toBe(4);

    expect(F.calcPoisonTick(0)).toEqual({ dmg: 0, nextPoison: 0 });
    expect(F.calcPoisonTick(5, 2)).toEqual({ dmg: 7, nextPoison: 4 });
  });

  it("tracks synergy progress and resets on threshold", () => {
    expect(F.calcSynergyNext(0)).toEqual({ triggered: false, nextCount: 1 });
    expect(F.calcSynergyNext(1)).toEqual({ triggered: false, nextCount: 2 });
    expect(F.calcSynergyNext(2)).toEqual({ triggered: true, nextCount: 0 });
  });
});
