import { beforeEach, describe, expect, it } from "vitest";
import { issueCombatTicket, parseCombatPayload, verifyCombatTicket } from "../src/combat/protocol";
import { evaluateCombatShadow } from "../src/combat/shadow";
import { battleRolls } from "../src/combat/battle";
import { getCombatTicketSeed } from "../src/db/combat";
import { baseGameConfig } from "../src/game/config";
import { signGameToken } from "../src/lib/token";
import { simulateBattle, type CombatAction, type CombatSetup } from "../src/combat/sim";
import { validateCombatSetup } from "../src/combat/trust";
import { createTestEnv, type TestEnv } from "./helpers/d1";

let env: TestEnv;
beforeEach(() => {
  env = createTestEnv();
});

function setup(seed = 0): CombatSetup {
  const creep = (baseGameConfig().bosses as any[])[0].creeps[0];
  return {
    seed,
    hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
    boss: {
      id: creep.id,
      hp: 10,
      max_hp: Number(creep.max_hp),
      block: Number(creep.mechanic?.val) || 0,
      atk: 0,
      stage: 1,
      rating: 1,
      is_creep: true,
      moves: (creep.moves || []).map((move: any) => ({ ...move })),
    },
    // 8-card starter deck: the server rejects anything shorter (trust.ts deck_too_small).
    // Protocol setup requires hand + draw + discard to add up to the deck exactly.
    deck: ["chair_pgvgv", "idi_v_pen", "fact", "tarelochnitsa", "steal_plates", "balms_6", "true_crime", "idi_v_pen"],
    hand: ["chair_pgvgv"],
    draw_pile: ["idi_v_pen", "fact", "tarelochnitsa", "steal_plates", "balms_6", "true_crime", "idi_v_pen"],
    discard_pile: [],
    card_levels: { chair_pgvgv: 1 },
    items: [],
  };
}

async function serverSim(ticket: any, setupValue: CombatSetup, actions: CombatAction[]) {
  const seed = await getCombatTicketSeed(env, {
    userId: Number(ticket.uid),
    runId: String(ticket.run_id),
    battleId: String(ticket.battle_id),
  });
  const records = [];
  for (let index = 0; index < actions.length; index += 1) {
    const rolls = await battleRolls(seed, String(ticket.battle_id), index + 1);
    records.push({ action: actions[index], rolls, has_rolls: true });
  }
  return simulateBattle(setupValue, records);
}

async function issue(runId = "run-1", battleId = "battle-1") {
  return issueCombatTicket(env, {
    userId: 42,
    runId,
    battleId,
    mode: "story",
    stage: 1,
    difficulty: 0,
    hero: "tanya",
  });
}

describe("combat protocol", () => {
  it("issues and verifies a signed stage-1 ticket", async () => {
    const issued = await issue();
    expect(issued.ticket).toContain(".");
    expect(issued).not.toHaveProperty("seed");
    const verified = await verifyCombatTicket(env, issued.ticket);
    expect(verified?.uid).toBe(42);
    expect(verified?.run_id).toBe("run-1");
    expect(verified?.battle_id).toBe("battle-1");
    expect(verified).not.toHaveProperty("seed");
  });

  it("overwrites client-supplied talent bonuses with the server snapshot", async () => {
    const candidate = setup();
    candidate.talents = { atk_pct: 9, crit: 9 };
    const result = await validateCombatSetup(env, candidate, {
      userId: 42,
      runId: "run-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
    });
    expect(result.ok).toBe(true);
    expect(candidate.talents).not.toHaveProperty("atk_pct", 9);
    expect(candidate.talents).not.toHaveProperty("crit", 9);
  });

  it("rejects a tampered ticket", async () => {
    const issued = await issue();
    expect(await verifyCombatTicket(env, `${issued.ticket.slice(0, -1)}x`)).toBeNull();
  });

  it("rejects a combat ticket from the previous protocol version", async () => {
    const old = await signGameToken({
      typ: "combat_ticket", v: 2, uid: 42, run_id: "run-old", battle_id: "battle-old",
      mode: "story", stage: 1, difficulty: 0, hero: "tanya", sim: 20, cfg: "old",
    }, env.BOT_TOKEN);
    expect(await verifyCombatTicket(env, old)).toBeNull();
  });

  it("ignores client-supplied rolls and uses the server vector", async () => {
    const issued = await issue("run-rolls", "battle-rolls");
    const finalSetup = setup(0);
    const sim = await serverSim(issued.payload, finalSetup, [{ type: "play", card: "chair_pgvgv" }]);
    const payload = {
      ticket: issued.ticket,
      run_id: "run-rolls",
      battle_id: "battle-rolls",
      setup: finalSetup,
      actions: [{ type: "play", card: "chair_pgvgv", rolls: [0.999, 0.999, 0.999] }],
      claimed: { battle_damage: sim.damage, battle_turns: sim.turns + 1, won: sim.winner === "hero" },
    };
    const result = await evaluateCombatShadow(env, payload, {
      userId: 42, runId: "run-rolls", mode: "story", stage: 1, difficulty: 0,
    });
    expect(result).toMatchObject({ verdict: "verified", reason: "ok" });
  });

  it("parses a closed-world transcript and fails closed on malformed actions", async () => {
    const issued = await issue();
    const base = {
      ticket: issued.ticket,
      run_id: "run-1",
      battle_id: "battle-1",
      setup: setup(0),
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
      setup: { ...setup(0), ally_levels: { liza: 3 } },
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

  it("re-simulates a matching shadow transcript with server RNG", async () => {
    const issued = await issue();
    const finalSetup = setup(0);
    const sim = await serverSim(issued.payload, finalSetup, [{ type: "play", card: "chair_pgvgv" }]);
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
    expect(result).toMatchObject({ verdict: "verified", reason: "ok" });
  });

  it("verifies a shadow transcript that uses an ally skill", async () => {
    const issued = await issue("run-ally", "battle-ally");
    const finalSetup = { ...setup(0), ally_levels: { tanya: 1 } };
    const sim = await serverSim(issued.payload, finalSetup, [{ type: "ally", ally: "tanya", skill: "tanya_chair_hit" }]);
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
    expect(result).toMatchObject({ verdict: "verified", reason: "ok" });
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
    const finalSetup = setup(0);
    const sim = await serverSim(issued.payload, finalSetup, [{ type: "play", card: "chair_pgvgv" }]);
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
    expect(result).toMatchObject({ verdict: "verified", reason: "ok" });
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
    const issued = await issue();
    const finalSetup = setup(0);
    await serverSim(issued.payload, finalSetup, [{ type: "play", card: "chair_pgvgv" }]);
    const payload = {
      ticket: issued.ticket,
      run_id: "run-1",
      battle_id: "battle-1",
      setup: finalSetup,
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
