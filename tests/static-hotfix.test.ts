import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("post-hotfix static regressions", () => {
  it("uses the existing ally cooldown helper in combo synergy", () => {
    const battle = read("static/game/js/battle.js");
    expect(battle).not.toContain("reduceAllAllyCooldowns(");
    expect(battle).toContain("reduceAllyCooldowns(1)");
  });

  it("guards iOS ghost clicks and does not play on pointercancel", () => {
    const battle = read("static/game/js/battle.js");
    expect(battle).toContain("lastHandSwipeAt");
    expect(battle).toContain("performance.now() - lastHandSwipeAt < 700");
    expect(battle).toContain("if (cancelled) return;");
  });

  it("puts a raid reward card into the current draw pile", () => {
    const battle = read("static/game/js/battle.js");
    expect(battle).toContain('state.mode === "raid" && Array.isArray(state.drawPile)');
    expect(battle).toContain("state.drawPile.push(card.id)");
  });

  it("requires all converging ascendancy prerequisites in client and server", () => {
    expect(read("static/game/js/profile_tree.js")).toContain("n.requires.every");
    expect(read("src/db/meta.ts")).toContain("requires.every");
  });

  it("marks legacy saves and provisional results in the existing UI", () => {
    const deck = read("static/game/js/deck.js");
    expect(deck).toContain("Number(saved.combatProtocol || 0) !== 3");
    expect(deck).toContain("if (state.legacyRun)");
    const battle = read("static/game/js/battle.js");
    expect(battle).toContain("Legacy-забег: результат не попал в verified-рейтинг");
    expect(battle).toContain("Provisional-результат");
    const dossier = read("static/game/js/story_dossier.js");
    expect(dossier).toContain("provisional_client_damage");
    expect(dossier).toContain(">legacy</span>");
  });

  it("keeps the compact battle hand from shrinking on short phones", () => {
    const css = read("static/game/style.css");
    expect(css).toContain("@media (max-height: 900px)");
    expect(css).toContain("#screen-battle .hand-cards { flex: 0 0 auto; min-height: 88px;");
  });
});
