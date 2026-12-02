import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { baseGameConfig } from "../src/game/config";

const ROOT = process.cwd();

describe("config.json integrity", () => {
  const cfg = baseGameConfig();

  it("has valid card levels, descriptions, and existing art files", () => {
    const cards = cfg.cards as Record<string, any>;
    expect(Object.keys(cards).length).toBeGreaterThanOrEqual(68);
    for (const [id, c] of Object.entries(cards)) {
      expect(Array.isArray(c.levels) && c.levels.length > 0, `${id} missing levels`).toBe(true);
      for (const lv of c.levels) {
        expect(Boolean(lv.short_desc && lv.desc), `${id} missing level desc`).toBe(true);
      }
      if (c.art && String(c.art).startsWith("/game/")) {
        const fp = path.join(ROOT, "static", String(c.art).slice(1));
        expect(fs.existsSync(fp), `missing card art ${c.art}`).toBe(true);
      }
    }
  });

  it("has existing hero, ally, and boss avatars", () => {
    for (const h of Object.values(cfg.heroes || {}) as any[]) {
      if (h.avatar) {
        const fp = path.join(ROOT, "static", String(h.avatar).slice(1));
        expect(fs.existsSync(fp), `missing hero avatar ${h.avatar}`).toBe(true);
      }
    }
    for (const a of Object.values(cfg.allies || {}) as any[]) {
      if (a.avatar) {
        const fp = path.join(ROOT, "static", String(a.avatar).slice(1));
        expect(fs.existsSync(fp), `missing ally avatar ${a.avatar}`).toBe(true);
      }
    }
    for (const b of (cfg.bosses || []) as any[]) {
      if (b.art) {
        const fp = path.join(ROOT, "static", String(b.art).slice(1));
        expect(fs.existsSync(fp), `missing boss art ${b.art}`).toBe(true);
      }
    }
  });

  it("has 26+ tagged items and balanced hardmode tiers 0..10", () => {
    const items = (cfg.items || []) as any[];
    expect(items.length).toBeGreaterThanOrEqual(26);
    for (const it of items) {
      expect(Array.isArray(it.tags) && it.tags.length > 0, `${it.id} missing tags`).toBe(true);
    }
    const tiers = ((cfg.hardmode && cfg.hardmode.tiers) || []) as any[];
    expect(tiers.length).toBe(11);
    expect(tiers[10].hp_mult).toBe(3);
    expect(tiers[10].dmg_mult).toBe(2.2);
  });

  it("has all 12 stages with two creeps, a boss, and story chapters", () => {
    const bosses = (cfg.bosses || []) as any[];
    expect(bosses.length).toBe(12);
    bosses.forEach((b, i) => {
      expect(Array.isArray(b.creeps) && b.creeps.length >= 2, `stage ${i + 1} missing creeps`).toBe(true);
      expect(Boolean(b.name && (b.art || b.avatar)), `stage ${i + 1} missing boss identity`).toBe(true);
    });
    const story = JSON.parse(fs.readFileSync(path.join(ROOT, "static", "game", "data", "story.json"), "utf8")) as any;
    expect(Object.keys(story.chapters || {}).length).toBe(12);
    expect(Array.isArray(story.prologue.lines) && story.prologue.lines.length >= 7).toBe(true);
    expect(Array.isArray(story.epilogue.lines) && story.epilogue.lines.length >= 7).toBe(true);
    for (const key of ["epilogue_hard", "epilogue_hardcore"]) {
      expect(Array.isArray(story[key].lines) && story[key].lines.length >= 7, `${key} missing lines`).toBe(true);
      expect(story[key].title).not.toBe(story.epilogue.title);
    }
    expect(story.interludes && story.interludes.act2).toBeTruthy();
  });
});
