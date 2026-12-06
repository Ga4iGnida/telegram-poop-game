import { describe, expect, it } from "vitest";
import { issueCombatTicket, verifyCombatTicket } from "../src/combat/protocol";
import { battleRolls } from "../src/combat/battle";
import type { Env } from "../src/env";

const env = { BOT_TOKEN: "rng-test-token" } as Env;

describe("secret server RNG", () => {
  it("never places the seed in the signed ticket or its payload", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42, runId: "r", battleId: "b", mode: "story", stage: 1, difficulty: 0, hero: "tanya",
    });
    const verified = await verifyCombatTicket(env, issued.ticket);
    expect(verified).not.toBeNull();
    expect(Object.keys(verified || {})).not.toContain("seed");
    expect(issued.ticket).not.toContain("rng_seed");
  });

  it("derives a repeatable action vector from server-only seed/context", async () => {
    const seed = "a".repeat(64);
    const first = await battleRolls(seed, "battle-a", 1);
    const same = await battleRolls(seed, "battle-a", 1);
    const next = await battleRolls(seed, "battle-a", 2);
    const otherBattle = await battleRolls(seed, "battle-b", 1);
    expect(first).toHaveLength(256);
    expect(same).toEqual(first);
    expect(next).not.toEqual(first);
    expect(otherBattle).not.toEqual(first);
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it("does not use mulberry32 or a client seed for action vectors", async () => {
    const a = await battleRolls("0".repeat(64), "b", 1);
    const b = await battleRolls("f".repeat(64), "b", 1);
    expect(a).not.toEqual(b);
    expect(a[0]).not.toBe(a[1]);
  });
});
