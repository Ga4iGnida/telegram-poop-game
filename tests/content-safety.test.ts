import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { baseGameConfig } from "../src/game/config";

const BANNED = /Хаванов|Владосос|Сифилис|сифилис|Пятилетняя|уёб|УЕБОК|тройнич|ЖММ|Тайсон|КВД|венерич|инфицир|инфекцион/;

describe("content safety", () => {
  it("does not ship the de-identified real-person and STI claims", () => {
    expect(JSON.stringify(baseGameConfig())).not.toMatch(BANNED);
    const story = readFileSync(resolve(__dirname, "../static/game/data/story.json"), "utf8");
    expect(story).not.toMatch(BANNED);
    const jsDir = resolve(__dirname, "../static/game/js");
    for (const file of readdirSync(jsDir)) {
      if (!file.endsWith(".js") || file.endsWith(".min.js")) continue;
      expect(readFileSync(resolve(jsDir, file), "utf8"), file).not.toMatch(BANNED);
    }
  });

  it("keeps the five-year ex clearly about the relationship length", () => {
    const boss = (baseGameConfig().bosses as any[]).find((b) => b.id === "pyatiletnyaya");
    expect(boss?.name).toBe("Бывшая, с которой пять лет");
    expect(String(boss?.intro)).toContain("Пять лет — это срок отношений");
  });
});
