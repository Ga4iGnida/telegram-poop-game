import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("gameplay UX improvements", () => {
  it("offers card search in the deck builder", () => {
    const deck = read("static/game/js/deck.js");
    const html = read("static/game/index.html");
    expect(html).toContain('id="db-search"');
    expect(html).toContain('aria-label="Поиск карт по названию, эффекту или типу"');
    expect(deck).toContain("matchesDeckSearch");
    expect(deck).toContain("dbSearch");
  });

  it("shows reward-card synergy and duplicate info", () => {
    const battle = read("static/game/js/battle.js");
    expect(battle).toContain("rewardCardMetaHtml");
    expect(battle).toContain("CONFIG.synergies");
    expect(battle).toContain("reward-card-meta");
  });

  it("explains fully blocked hits and marks dangerous boss intents", () => {
    const battle = read("static/game/js/battle.js");
    expect(battle).toContain("absorbedDmg");
    expect(battle).toContain("БЛОК -");
    expect(battle).toContain("intent-danger-badge");
  });

  it("exposes the hero passive from the battle name", () => {
    expect(read("static/game/js/battle.js")).toContain("Пассивка:");
  });

  it("guarantees a synergy card and offers a risk reward", () => {
    const battle = read("static/game/js/battle.js");
    expect(battle).toContain("cardSynergyPool");
    expect(battle).toContain("Одна из них гарантированно соберёт синергию");
    expect(battle).toContain("Второе дыхание");
    expect(battle).toContain("_riskDmgBuff");
    expect(battle).toContain("heroDmgBuffPct");
  });
});
