import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

// Load the real hero-selection helpers from deck.js without a DOM.
const ROOT = process.cwd();
const SRC = fs.readFileSync(path.join(ROOT, "static", "game", "js", "deck.js"), "utf8");
const START = SRC.indexOf("function getActiveHeroId");
const END = SRC.indexOf("function getActiveAllies");
const SNIPPET = SRC.slice(START, END);

function load(activeHero: string | null): any {
  const ctx: any = {
    META: { profile: { active_hero: activeHero } },
    CONFIG: {
      heroes: {
        tanya: { id: "tanya", name: "Таня" },
        rita: { id: "rita", name: "Рита" },
        ruslan: { id: "ruslan", name: "Руслан" },
      },
      hero: { id: "tanya", name: "Таня" },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(SNIPPET, ctx);
  return ctx;
}

describe("story hero selection", () => {
  it("uses the profile's active hero in story mode", () => {
    const ctx = load("rita");
    expect(ctx.getActiveHeroId("story")).toBe("rita");
    expect(ctx.getActiveHeroObj("story").name).toBe("Рита");
  });

  it("falls back to Tanya for unknown or missing heroes", () => {
    expect(load("unknown").getActiveHeroId("story")).toBe("tanya");
    expect(load(null).getActiveHeroId("story")).toBe("tanya");
  });
});
