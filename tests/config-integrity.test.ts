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
    for (const b of [...((cfg.bosses || []) as any[]), ...((cfg.extra_bosses || []) as any[])]) {
      if (b.art) {
        const fp = path.join(ROOT, "static", String(b.art).slice(1));
        expect(fs.existsSync(fp), `missing boss art ${b.art}`).toBe(true);
      }
      if (b.avatar) {
        const fp = path.join(ROOT, "static", String(b.avatar).slice(1));
        expect(fs.existsSync(fp), `missing boss avatar ${b.avatar}`).toBe(true);
      }
      for (const creep of (b.creeps || []) as any[]) {
        if (creep.avatar) {
          const fp = path.join(ROOT, "static", String(creep.avatar).slice(1));
          expect(fs.existsSync(fp), `missing creep avatar ${creep.avatar}`).toBe(true);
        }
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
    expect(tiers.length).toBe(6);
    expect(tiers[5].hp_mult).toBe(2);
    expect(tiers[5].dmg_mult).toBe(1.6);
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

  it("has an ally reaction after each non-final boss with unique lines", () => {
    const story = JSON.parse(fs.readFileSync(path.join(ROOT, "static", "game", "data", "story.json"), "utf8")) as any;
    const bosses = (cfg.bosses || []) as any[];
    const aftermath = story.boss_aftermath || {};
    const allies = new Set(["Лиза", "Рита", "Женя", "Руслан", "Таня"]);
    const texts: string[] = [];
    bosses.slice(0, -1).forEach((b) => {
      const scene = aftermath[b.id];
      expect(scene && scene.tag && scene.title, `missing aftermath scene for ${b.id}`).toBeTruthy();
      // Scenes may be a one-liner or a short multi-line beat (e.g. the Act I finale).
      expect(Array.isArray(scene.lines) && scene.lines.length > 0, `bad aftermath lines for ${b.id}`).toBe(true);
      for (const line of scene.lines) {
        expect(allies.has(line.speaker), `unexpected speaker for ${b.id}`).toBe(true);
        expect(Boolean(line.text && line.role && line.avatar), `incomplete aftermath line for ${b.id}`).toBe(true);
        const fp = path.join(ROOT, "static", String(line.avatar).slice(1));
        expect(fs.existsSync(fp), `missing aftermath avatar ${line.avatar}`).toBe(true);
        texts.push(line.text);
      }
    });
    expect(new Set(texts).size, "duplicate aftermath line").toBe(texts.length);
  });
});
