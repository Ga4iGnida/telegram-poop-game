import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { signGameToken } from "../src/lib/token";
import { baseGameConfig } from "../src/game/config";
import { simulateBattle, type CombatSetup } from "../src/combat/sim";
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

function setup(seed: number): CombatSetup {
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

    const finalSetup = setup(Number(issued.seed));
    const actions = [{ action: { type: "play", card: "chair_pgvgv" } as const, rolls: [] }];
    const sim = simulateBattle(finalSetup, actions);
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
    expect(body.combat_shadow).toEqual({ verdict: "verified", reason: "ok" });
    const rows = queryTestDb<{ verdict: string; setup_json: string }>(env, "SELECT verdict, setup_json FROM combat_runs WHERE user_id = 42 AND run_id = 'run-1'");
    expect(rows[0]?.verdict).toBe("verified");
    expect(rows[0]?.setup_json).toContain('"hero"');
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
