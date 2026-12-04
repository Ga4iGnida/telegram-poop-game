import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { issueCombatTicket, parseCombatPayload, verifyCombatTicket } from "../src/combat/protocol";
import { evaluateCombatShadow } from "../src/combat/shadow";
import { simulateBattle, type CombatSetup } from "../src/combat/sim";

const env = { BOT_TOKEN: "test-bot-token" } as Env;

function setup(seed = 0): CombatSetup {
  return {
    seed,
    hero: { id: "tanya", hp: 84, max_hp: 84, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
    boss: { id: "creep_vanya_1", hp: 10, max_hp: 30, block: 0, atk: 5, moves: [{ type: "attack", dmg: 5 }] },
    deck: ["chair_pgvgv"],
    hand: ["chair_pgvgv"],
    draw_pile: [],
    discard_pile: [],
    card_levels: { chair_pgvgv: 1 },
    items: [],
  };
}

describe("combat protocol", () => {
  it("issues and verifies a signed stage-1 ticket", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-1",
      battleId: "battle-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    expect(issued.ticket).toContain(".");
    expect(issued.seed).toBeGreaterThanOrEqual(0);
    const verified = await verifyCombatTicket(env, issued.ticket);
    expect(verified?.uid).toBe(42);
    expect(verified?.run_id).toBe("run-1");
    expect(verified?.battle_id).toBe("battle-1");
    expect(verified?.seed).toBe(issued.seed);
  });

  it("rejects a tampered ticket", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-1",
      battleId: "battle-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    expect(await verifyCombatTicket(env, `${issued.ticket.slice(0, -1)}x`)).toBeNull();
  });

  it("parses a closed-world transcript and fails closed on malformed actions", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-1",
      battleId: "battle-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    const base = {
      ticket: issued.ticket,
      run_id: "run-1",
      battle_id: "battle-1",
      setup: setup(issued.seed),
      actions: [{ type: "play", card: "chair_pgvgv" }],
      claimed: { battle_damage: 10, battle_turns: 0, won: true },
    };
    expect(parseCombatPayload(base).ok).toBe(true);
    const rolled = parseCombatPayload({ ...base, actions: [{ type: "play", card: "chair_pgvgv", rolls: [0.25], tutorial: true }] });
    expect(rolled.ok && rolled.payload.actions[0]).toMatchObject({ rolls: [0.25], has_rolls: true, tutorial: true });
    expect(parseCombatPayload({ ...base, actions: [{ type: "play", card: "chair_pgvgv", rolls: [2] }] })).toEqual({ ok: false, reason: "malformed" });
    expect(parseCombatPayload({ ...base, actions: [{ type: "cast" }] })).toEqual({ ok: false, reason: "unsupported_action" });
    expect(parseCombatPayload({ ...base, actions: [{ type: "ult" }] }).ok).toBe(true);
    const ally = parseCombatPayload({
      ...base,
      setup: { ...setup(issued.seed), ally_levels: { liza: 3 } },
      actions: [{ type: "ally", ally: "liza", skill: "liza_shield" }],
    });
    expect(ally.ok).toBe(true);
    if (ally.ok) {
      expect(ally.payload.actions[0].action).toEqual({ type: "ally", ally: "liza", skill: "liza_shield" });
      expect(ally.payload.setup.ally_levels).toEqual({ liza: 3 });
    }
    expect(parseCombatPayload({ ...base, actions: [{ type: "ally", ally: "liza" }] })).toEqual({ ok: false, reason: "malformed" });
    expect(parseCombatPayload({ ...base, run_id: "" })).toEqual({ ok: false, reason: "malformed" });
  });

  it("re-simulates a matching shadow transcript", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-1",
      battleId: "battle-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    const finalSetup = setup(issued.seed);
    const actions = [{ action: { type: "play", card: "chair_pgvgv" } as const, rolls: [] }];
    const sim = simulateBattle(finalSetup, actions);
    const payload = {
      ticket: issued.ticket,
      run_id: "run-1",
      battle_id: "battle-1",
      setup: finalSetup,
      actions: [{ type: "play", card: "chair_pgvgv" }],
      claimed: { battle_damage: sim.damage, battle_turns: sim.turns + 1, won: sim.winner === "hero" },
    };
    const result = await evaluateCombatShadow(env, payload, {
      userId: 42,
      runId: "run-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
    });
    expect(result).toEqual({ verdict: "verified", reason: "ok" });
  });

  it("verifies a shadow transcript that uses an ally skill", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-ally",
      battleId: "battle-ally",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    const finalSetup = { ...setup(issued.seed), ally_levels: { tanya: 1 } };
    const sim = simulateBattle(finalSetup, [{ action: { type: "ally", ally: "tanya", skill: "tanya_chair_hit" }, rolls: [] }]);
    const payload = {
      ticket: issued.ticket,
      run_id: "run-ally",
      battle_id: "battle-ally",
      setup: finalSetup,
      actions: [{ type: "ally", ally: "tanya", skill: "tanya_chair_hit" }],
      claimed: { battle_damage: sim.damage, battle_turns: sim.turns + 1, won: sim.winner === "hero" },
    };
    const result = await evaluateCombatShadow(env, payload, {
      userId: 42,
      runId: "run-ally",
      mode: "story",
      stage: 1,
      difficulty: 0,
    });
    expect(result).toEqual({ verdict: "verified", reason: "ok" });
  });

  it("accepts an endless ticket whose wave is not the ticket stage", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-endless",
      battleId: "battle-endless",
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    const finalSetup = setup(issued.seed);
    const actions = [{ action: { type: "play", card: "chair_pgvgv" } as const, rolls: [] }];
    const sim = simulateBattle(finalSetup, actions);
    const payload = {
      ticket: issued.ticket,
      run_id: "run-endless",
      battle_id: "battle-endless",
      setup: finalSetup,
      actions: [{ type: "play", card: "chair_pgvgv" }],
      claimed: { battle_damage: sim.damage, battle_turns: sim.turns + 1, won: sim.winner === "hero" },
    };
    const result = await evaluateCombatShadow(env, payload, {
      userId: 42,
      runId: "run-endless",
      mode: "endless",
      stage: 37,
      difficulty: 0,
    });
    expect(result).toEqual({ verdict: "verified", reason: "ok" });
  });

  it("rejects implausible client-supplied setup stats", () => {
    const base = {
      ticket: "x.y",
      run_id: "run-1",
      battle_id: "battle-1",
      setup: setup(1),
      actions: [{ type: "play", card: "chair_pgvgv" }],
      claimed: { battle_damage: 10, battle_turns: 1, won: true },
    };
    expect(parseCombatPayload(base).ok).toBe(true);
    const invalid = [
      { ...base, setup: { ...base.setup, hero: { ...base.setup.hero, hp: 999999, max_hp: 1 } } },
      { ...base, setup: { ...base.setup, hero: { ...base.setup.hero, energy: 101 } } },
      { ...base, setup: { ...base.setup, boss: { ...base.setup.boss, hp: 2, max_hp: 1 } } },
      { ...base, setup: { ...base.setup, hand: ["chair_pgvgv", "chair_pgvgv"] } },
      { ...base, setup: { ...base.setup, hand: ["chair_pgvgv", "fact"] } },
      { ...base, setup: { ...base.setup, items: ["zolotoy_kastet_94", "zolotoy_kastet_94"] } },
      { ...base, setup: { ...base.setup, items: Array.from({ length: 15 }, () => "zolotoy_kastet_94") } },
    ];
    for (const payload of invalid) {
      expect(parseCombatPayload(payload)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("marks a forged claim as a mismatch", async () => {
    const issued = await issueCombatTicket(env, {
      userId: 42,
      runId: "run-1",
      battleId: "battle-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    const payload = {
      ticket: issued.ticket,
      run_id: "run-1",
      battle_id: "battle-1",
      setup: setup(issued.seed),
      actions: [{ type: "play", card: "chair_pgvgv" }],
      claimed: { battle_damage: 999, battle_turns: 0, won: true },
    };
    const result = await evaluateCombatShadow(env, payload, {
      userId: 42,
      runId: "run-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
    });
    expect(result.verdict).toBe("mismatch");
    expect(result.reason).toBe("damage_mismatch");
  });
});
