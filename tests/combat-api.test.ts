import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { signGameToken } from "../src/lib/token";
import { baseGameConfig } from "../src/game/config";
import { simulateBattle, type CombatAction, type CombatSetup } from "../src/combat/sim";
import { battleRolls } from "../src/combat/battle";
import { getCombatTicketSeed } from "../src/db/combat";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function call(env: TestEnv, path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`https://example.test${path}`, init), env, ctx);
}

async function post(env: TestEnv, path: string, body: unknown, tok: string): Promise<Response> {
  return call(env, path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
    body: JSON.stringify(body),
  });
}

function seedFor(env: TestEnv, battleId: string): number {
  const row = queryTestDb<{ rng_seed: string }>(env, "SELECT rng_seed FROM combat_tickets WHERE battle_id = ?", battleId)[0];
  return parseInt(String(row?.rng_seed || "0").slice(0, 8), 16) >>> 0;
}

async function serverSim(env: TestEnv, userId: number, runId: string, battleId: string, setupValue: CombatSetup, actions: CombatAction[]) {
  const seed = await getCombatTicketSeed(env, { userId, runId, battleId });
  const records = [];
  for (let index = 0; index < actions.length; index += 1) {
    records.push({
      action: actions[index],
      rolls: await battleRolls(seed, battleId, index + 1),
      has_rolls: true,
    });
  }
  return simulateBattle(setupValue, records);
}

function setup(seed: number): CombatSetup {
  const creep = (baseGameConfig().bosses as any[])[0].creeps[0];
  return {
    seed,
    hero: { id: "tanya", hp: 88, max_hp: 88, energy: 3, energy_per_turn: 3, block: 0, rage: 0 },
    boss: {
      id: creep.id,
      hp: 10,
      max_hp: creep.max_hp,
      block: Number(creep.mechanic?.val) || 0,
      atk: 0,
      stage: 1,
      rating: 1,
      is_creep: true,
      moves: creep.moves.map((m: any) => ({
        id: m.id, type: m.type, dmg: m.dmg || 0, block: m.block || 0, self_dmg: m.self_dmg || 0,
        poison: m.poison || 0, burn: m.burn || 0, weak: m.weak || 0, vuln: m.vuln || 0,
        hits: m.hits || 0, atk_up: m.atk_up || 0, heal: m.heal || 0, tax: m.tax || 0,
        drain: m.drain || 0, frost: m.frost || 0,
      })),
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

describe("combat shadow API", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  it("issues a stage-1 ticket and stores a verified shadow verdict", async () => {
    const tok = await signGameToken({ uid: 42, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-1",
      battle_id: "battle-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
    }, tok);
    expect(start.status).toBe(200);
    const issued = await start.json() as any;
    expect(issued.ok).toBe(true);
    expect(issued.ticket).toContain(".");

    const finalSetup = setup(0);
    const sim = await serverSim(env, 42, "run-1", "battle-1", finalSetup, [{ type: "play", card: "chair_pgvgv" }]);
    const battleTurns = sim.turns + 1;
    const score = await post(env, "/api/game/score", {
      token: tok,
      run_id: "run-1",
      mode: "story",
      stage: 1,
      difficulty: 0,
      won: false,
      turns: battleTurns,
      battle_turns: battleTurns,
      damage: sim.damage,
      battle_damage: sim.damage,
      battle_log: [{ t: 1, d: sim.damage, hp: sim.hero_hp, e: 1 }],
      battle_won: true,
      enemy_kind: "creep",
      score: 100,
      act_score: 100,
      combat: {
        ticket: issued.ticket,
        run_id: "run-1",
        battle_id: "battle-1",
        setup: finalSetup,
        actions: [{ type: "play", card: "chair_pgvgv" }],
        claimed: { battle_damage: sim.damage, battle_turns: battleTurns, won: true },
      },
    }, tok);
    expect(score.status).toBe(200);
    const body = await score.json() as any;
    expect(body.ok).toBe(true);
    expect(body.combat_shadow).toMatchObject({ verdict: "verified", reason: "ok" });
    expect(body.combat_shadow.encounter).toEqual({ id: "creep_vanya_1", kind: "creep", stage: 1 });
    const rows = queryTestDb<{ verdict: string; setup_json: string }>(env, "SELECT verdict, setup_json FROM combat_runs WHERE user_id = 42 AND run_id = 'run-1'");
    expect(rows[0]?.verdict).toBe("verified");
    expect(rows[0]?.setup_json).toContain('"hero"');
  });

  it("rejects a client-inflated hero max HP", async () => {
    const tok = await signGameToken({ uid: 46, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-fake-hp", battle_id: "battle-fake-hp",
      mode: "story", stage: 1, difficulty: 0, hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const forged = setup(seedFor(env, "battle-fake-hp"));
    forged.hero.max_hp = 5000;
    forged.hero.hp = 5000;
    const score = await post(env, "/api/game/score", {
      token: tok, run_id: "run-fake-hp", mode: "story", stage: 1, difficulty: 0,
      turns: 1, battle_turns: 1, damage: 1, battle_damage: 1,
      battle_log: [{ t: 1, d: 1, hp: 5000, e: 1 }], battle_won: true, score: 0,
      combat: {
        ticket: issued.ticket, run_id: "run-fake-hp", battle_id: "battle-fake-hp",
        setup: forged, actions: [{ type: "play", card: "chair_pgvgv" }],
        claimed: { battle_damage: 1, battle_turns: 1, won: true },
      },
    }, tok);
    const body = await score.json() as any;
    expect(body.combat_shadow).toMatchObject({ verdict: "mismatch", reason: "hero_max_hp_mismatch" });
  });

  it("rejects a client-inflated boss attack", async () => {
    const tok = await signGameToken({ uid: 47, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-fake-atk", battle_id: "battle-fake-atk",
      mode: "story", stage: 1, difficulty: 0, hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const forged = setup(seedFor(env, "battle-fake-atk"));
    forged.boss.atk = 500;
    const score = await post(env, "/api/game/score", {
      token: tok, run_id: "run-fake-atk", mode: "story", stage: 1, difficulty: 0,
      turns: 1, battle_turns: 1, damage: 1, battle_damage: 1,
      battle_log: [{ t: 1, d: 1, hp: 88, e: 1 }], battle_won: true, score: 0,
      combat: {
        ticket: issued.ticket, run_id: "run-fake-atk", battle_id: "battle-fake-atk",
        setup: forged, actions: [{ type: "play", card: "chair_pgvgv" }],
        claimed: { battle_damage: 1, battle_turns: 1, won: true },
      },
    }, tok);
    const body = await score.json() as any;
    expect(body.combat_shadow).toMatchObject({ verdict: "mismatch", reason: "boss_atk_invalid" });
  });

  it("replays a verified ticket but rejects a different payload", async () => {
    const tok = await signGameToken({ uid: 48, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-replay", battle_id: "battle-replay",
      mode: "story", stage: 1, difficulty: 0, hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const finalSetup = setup(0);
    const sim = await serverSim(env, 48, "run-replay", "battle-replay", finalSetup, [{ type: "play", card: "chair_pgvgv" }]);
    const turns = sim.turns + 1;
    const makeBody = (setupVariant: CombatSetup) => ({
      token: tok, run_id: "run-replay", mode: "story", stage: 1, difficulty: 0,
      turns, battle_turns: turns, damage: sim.damage, battle_damage: sim.damage,
      battle_log: [{ t: 1, d: sim.damage, hp: sim.hero_hp, e: 1 }],
      battle_won: true, enemy_kind: "creep", score: 100,
      combat: {
        ticket: issued.ticket, run_id: "run-replay", battle_id: "battle-replay",
        setup: setupVariant, actions: [{ type: "play", card: "chair_pgvgv" }],
        claimed: { battle_damage: sim.damage, battle_turns: turns, won: true },
      },
    });
    const first = await (await post(env, "/api/game/score", makeBody(finalSetup), tok)).json() as any;
    expect(first.combat_shadow.verdict).toBe("verified");

    const replay = await (await post(env, "/api/game/score", makeBody(finalSetup), tok)).json() as any;
    expect(replay.combat_shadow.verdict).toBe("verified");

    const altered = setup(seedFor(env, "battle-replay"));
    altered.boss.hp = Math.max(1, altered.boss.hp - 1);
    const conflict = await (await post(env, "/api/game/score", makeBody(altered), tok)).json() as any;
    expect(conflict.combat_shadow).toMatchObject({ verdict: "mismatch", reason: "ticket_reused" });
  });

  it("rejects a ticket bound to another difficulty", async () => {
    const tok = await signGameToken({ uid: 50, un: "user", fn: "User" }, env.BOT_TOKEN);
    env.__db.prepare("INSERT INTO player_meta (user_id, stats) VALUES (50, '{\"hardmode_best_tier\":0}')").run();
    const start = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-tier", battle_id: "battle-tier",
      mode: "story", stage: 1, difficulty: 0, hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const score = await post(env, "/api/game/score", {
      token: tok, run_id: "run-tier", mode: "story", stage: 1, difficulty: 1,
      turns: 1, battle_turns: 1, damage: 1, battle_damage: 1,
      battle_log: [{ t: 1, d: 1, hp: 88, e: 1 }], battle_won: true, score: 0,
      combat: {
        ticket: issued.ticket, run_id: "run-tier", battle_id: "battle-tier",
        setup: setup(seedFor(env, "battle-tier")), actions: [{ type: "play", card: "chair_pgvgv" }],
        claimed: { battle_damage: 1, battle_turns: 1, won: true },
      },
    }, tok);
    const body = await score.json() as any;
    expect(body.combat_shadow).toMatchObject({ verdict: "mismatch", reason: "ticket_mismatch" });
  });

  it("rejects a ticket issued for another run", async () => {
    const tok = await signGameToken({ uid: 49, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-original", battle_id: "battle-original",
      mode: "story", stage: 1, difficulty: 0, hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const score = await post(env, "/api/game/score", {
      token: tok, run_id: "run-other", mode: "story", stage: 1, difficulty: 0,
      turns: 1, battle_turns: 1, damage: 1, battle_damage: 1,
      battle_log: [{ t: 1, d: 1, hp: 88, e: 1 }], battle_won: true, score: 0,
      combat: {
        ticket: issued.ticket, run_id: "run-original", battle_id: "battle-original",
        setup: setup(seedFor(env, "battle-original")), actions: [{ type: "play", card: "chair_pgvgv" }],
        claimed: { battle_damage: 1, battle_turns: 1, won: true },
      },
    }, tok);
    const body = await score.json() as any;
    expect(body.combat_shadow).toMatchObject({ verdict: "mismatch", reason: "run_mismatch" });
  });

  it("issues stage-1 tickets for every configured hero", async () => {
    const tok = await signGameToken({ uid: 43, un: "user", fn: "User" }, env.BOT_TOKEN);
    const heroes = Object.keys((baseGameConfig().heroes || {}) as Record<string, unknown>);
    for (const hero of heroes) {
      const start = await post(env, "/api/game/run/start", {
        token: tok,
        run_id: `run-${hero}`,
        battle_id: `battle-${hero}`,
        mode: "story",
        stage: 1,
        difficulty: 0,
        hero_id: hero,
      }, tok);
      expect(start.status, hero).toBe(200);
      const issued = await start.json() as any;
      expect(issued.ok, hero).toBe(true);
    }
  });

  it("issues tickets for later story stages but keeps them shadow-only", async () => {
    const tok = await signGameToken({ uid: 44, un: "user", fn: "User" }, env.BOT_TOKEN);
    env.__db.prepare("INSERT INTO game_scores (user_id, max_stage) VALUES (44, 1)").run();
    const start = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-stage-2",
      battle_id: "battle-stage-2",
      mode: "story",
      stage: 2,
      difficulty: 0,
      hero_id: "tanya",
    }, tok);
    expect(start.status).toBe(200);
    const issued = await start.json() as any;
    expect(issued.ok).toBe(true);
    expect(issued.ticket).toContain(".");
  });

  it("issues endless tickets for the endless shadow", async () => {
    const tok = await signGameToken({ uid: 45, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-endless",
      battle_id: "battle-endless",
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
    }, tok);
    expect(start.status).toBe(200);
    const issued = await start.json() as any;
    expect(issued.ok).toBe(true);
    expect(issued.ticket).toContain(".");
  });

  it("does not accept a combat ticket as a session token", async () => {
    const tok = await signGameToken({ uid: 42, un: "user", fn: "User" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-2",
      battle_id: "battle-2",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const denied = await call(env, "/api/game/meta/state", { headers: { authorization: `Bearer ${issued.ticket}` } });
    expect(denied.status).toBe(403);
  });

  it("treats a combat ticket as anonymous on config and rejects it on profile/avatar", async () => {
    const tok = await signGameToken({ uid: 43, un: "user2", fn: "User Two" }, env.BOT_TOKEN);
    const start = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-3",
      battle_id: "battle-3",
      mode: "story",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
    }, tok);
    const issued = await start.json() as any;
    const auth = { authorization: `Bearer ${issued.ticket}` };

    const config = await call(env, "/api/game/config", { headers: auth });
    expect(config.status).toBe(200);
    const body = await config.json() as any;
    expect(body.player.authorized).toBe(false);
    expect(body.player.user_id).toBe(0);

    const profile = await call(env, "/api/game/profile/42", { headers: auth });
    expect(profile.status).toBe(403);
    const avatar = await call(env, "/api/game/avatar/42", { headers: auth });
    expect(avatar.status).toBe(403);
  });
});
