import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("story dossier follows the campaign structure", () => {
  const dossier = read("static/game/js/story_dossier.js");
  const battle = read("static/game/js/battle.js");
  const stateVfx = read("static/game/js/state_vfx.js");

  it("builds acts from CONFIG.campaign.acts with a legacy split fallback", () => {
    expect(dossier).toContain("CONFIG.campaign.acts");
    expect(dossier).toContain("function storyActs()");
    expect(dossier).toContain("const split = Math.min(8, last)");
    expect(dossier).not.toContain("actStart = storyAct === 2 ? 8");
    expect(dossier).not.toMatch(/for \(let stage = 1; stage <= 12/);
  });

  it("uses stable chapter ids from content_ids and keeps legacy stage progress", () => {
    expect(dossier).toContain("CONFIG.content_ids.chapters");
    expect(dossier).toContain("chapter_id");
    expect(dossier).toContain("chapter_${boss && boss.id}");
    expect(dossier).toContain("story_stage_seen");
    expect(dossier).toContain("story_stage_clears");
    expect(dossier).not.toContain("campaignChapter && campaignChapter.unlocked");
    expect(dossier).toContain("campaignProgressChapter(n, chapterId)");
  });

  it("counts archive totals from the actual cases and marks missing content", () => {
    expect(dossier).toContain("const total = progress.total");
    expect(dossier).not.toContain("const total = 12");
    expect(dossier).toContain("КОНТЕНТ НЕ ДОБАВЛЕН");
    expect(dossier).toContain("hp: Math.min(24, closed * 2)");
    expect(dossier).toContain("block: closed >= 6 ? 2 : 0");
    expect(dossier).toContain("energy: closed >= 9 ? 1 : 0");
  });

  it("shows the archive epilogue only when every actual case is closed", () => {
    expect(dossier).toContain("const { closed, total } = getCaseProgress()");
    expect(dossier).toContain("closed >= total");
  });

  it("keeps campaign act gates and the TASK 06 leaderboard proof badge", () => {
    expect(dossier).toContain("campaignProgressAct(current.id)");
    expect(dossier).toContain("story_cleared_tanya");
    expect(dossier).toContain("act2_cleared");
    expect(dossier).toContain("ranking_status === \"provisional_client_damage\"");
  });

  it("shows the actual archive total on the end screen", () => {
    expect(battle).toContain("archiveClosedCount >= archiveTotal");
    expect(battle).toContain("Архив: ${archiveClosedCount}/${archiveTotal}");
    expect(battle).not.toContain(">= 12");
  });

  it("shows the actual archive total on the main menu dossier button", () => {
    expect(stateVfx).toContain("const { closed, total } = getCaseProgress()");
    expect(stateVfx).toContain("АРХИВ ${closed}/${archiveTotal}");
    expect(stateVfx).toContain("ДЕЛА ${closed}/${archiveTotal}");
    expect(stateVfx).not.toContain("АРХИВ 12/12");
    expect(stateVfx).not.toContain(">= 12");
  });
});
