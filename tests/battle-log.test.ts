import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

// Run the real counter helpers from battle.js (no duplicated logic, no DOM needed).
const ROOT = process.cwd();
const SRC = fs.readFileSync(path.join(ROOT, "static", "game", "js", "battle.js"), "utf8");
const START = SRC.indexOf("// Per-turn combat counters");
const END = SRC.indexOf("async function submitScoreToServer");
const SNIPPET = SRC.slice(START, END);

function load(state: any): any {
  const ctx: any = { state, Math, Number, Array };
  vm.createContext(ctx);
  vm.runInContext(SNIPPET, ctx);
  return ctx;
}

function baseState(extra: Record<string, unknown> = {}): any {
  return {
    battleLog: [], battleLogTotal: 0, battleTurn: 1, totalDamage: 0,
    hero: { hp: 50, energy: 3 }, synergiesTriggered: 0, summonsSpawned: 0, raid: null,
    ...extra,
  };
}

describe("battle log counters", () => {
  it("writes per-turn s/u/k deltas and keeps the legacy t/d/hp/e fields", () => {
    const state = baseState();
    const ctx = load(state);
    state.totalDamage = 10;
    state.synergiesTriggered = 1;
    state.summonsSpawned = 1;
    ctx.recordBattleTurn();

    state.battleTurn = 2;
    state.totalDamage = 25;
    state.synergiesTriggered = 3;
    state.summonsSpawned = 2;
    state.raid = { kentsKilled: 1 };
    ctx.recordBattleTurn();

    expect(state.battleLog).toEqual([
      { t: 1, d: 10, hp: 50, e: 3, s: 1, u: 1, k: 0 },
      { t: 2, d: 15, hp: 50, e: 3, s: 2, u: 1, k: 1 },
    ]);

    // Snapshot appends the final partial turn with its remaining counters once.
    state.totalDamage = 30;
    state.synergiesTriggered = 4;
    const snap = ctx.battleLogSnapshot();
    expect(snap.log[2]).toEqual({ t: 2, d: 5, hp: 50, e: 3, s: 1, u: 0, k: 0 });
    expect(snap.damage).toBe(30);
    // A repeated snapshot must not repeat the counters.
    expect(ctx.battleLogSnapshot().log[2]).toMatchObject({ s: 0, u: 0, k: 0 });
  });

  it("caps a single turn's counters to the server per-row limits", () => {
    const state = baseState({
      synergiesTriggered: 25, summonsSpawned: 25, raid: { kentsKilled: 9 },
    });
    const ctx = load(state);
    ctx.recordBattleTurn();
    expect(state.battleLog[0]).toMatchObject({ s: 20, u: 20, k: 5 });
  });
});
