import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { signGameToken } from "../src/lib/token";
import { baseGameConfig } from "../src/game/config";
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

function setup(): Record<string, any> {
  const creep = ((baseGameConfig().bosses as any[])[0].creeps as any[])[0];
  return {
    seed: 12345,
    hero: { id: "tanya", hp: 88, max_hp: 88, energy: 99, energy_per_turn: 3, block: 0, rage: 100 },
    boss: {
      id: creep.id, hp: creep.max_hp, max_hp: creep.max_hp, block: 0, atk: 0, stage: 1, rating: 1, is_creep: true,
      moves: creep.moves.map((m: any) => ({
        id: m.id, type: m.type, dmg: m.dmg || 0, block: m.block || 0, self_dmg: m.self_dmg || 0,
        poison: m.poison || 0, burn: m.burn || 0, weak: m.weak || 0, vuln: m.vuln || 0, hits: m.hits || 0,
        atk_up: m.atk_up || 0, heal: m.heal || 0, tax: m.tax || 0, drain: m.drain || 0, frost: m.frost || 0,
      })),
    },
    // 8-card starter deck: the server rejects anything shorter (trust.ts deck_too_small).
    deck: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "fact", "tarelochnitsa", "steal_plates", "balms_6", "true_crime"],
    hand: ["chair_pgvgv", "chair_pgvgv"], draw_pile: [], discard_pile: [],
    card_levels: { chair_pgvgv: 1 }, items: [],
  };
}

function hardmodeSetup(tier: number): Record<string, any> {
  const cfg = baseGameConfig() as any;
  const row = (cfg.hardmode?.tiers || []).find((r: any) => Number(r.tier) === tier) || {};
  const base = setup();
  const hpMult = Number(row.hp_mult) || 1;
  const dmgMult = Number(row.dmg_mult) || 1;
  const creep = (cfg.bosses[0].creeps || [])[0];
  return {
    ...base,
    boss: {
      ...base.boss,
      max_hp: Math.max(10, Math.round(Number(creep.max_hp) * hpMult)),
      hp: Math.max(10, Math.round(Number(creep.max_hp) * hpMult)),
      moves: (creep.moves || []).map((m: any) => ({
        ...m,
        dmg: Number(m.dmg) > 0 ? Math.max(1, Math.round(Number(m.dmg) * dmgMult)) : 0,
      })),
    },
  };
}

describe("server-authoritative battle API", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  async function begin(uid: number, battleId = "battle-a", runId = "run-a") {
    const tok = await signGameToken({ uid, un: "user", fn: "User" }, env.BOT_TOKEN);
    const res = await post(env, "/api/game/run/start", {
      token: tok, run_id: runId, battle_id: battleId, mode: "story", stage: 1,
      difficulty: 0, hero_id: "tanya", setup: setup(),
    }, tok);
    return { tok, res, body: await res.json() as any };
  }

  it("starts a battle without exposing the secret seed", async () => {
    const { res, body } = await begin(42);
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.battle.battle_id).toBe("battle-a");
    expect(body.battle.state_version).toBe(0);
    expect(JSON.stringify(body)).not.toContain("rng_seed");
    expect(JSON.stringify(body)).not.toContain("seed");
    const row = queryTestDb<{ rng_seed: string }>(env, "SELECT rng_seed FROM game_battles WHERE battle_id = 'battle-a'")[0];
    expect(row?.rng_seed?.length).toBe(64);
  });

  it("rejects an unbounded endless encounter before creating a session", async () => {
    const tok = await signGameToken({ uid: 80, un: "endless", fn: "Endless" }, env.BOT_TOKEN);
    const forged = setup();
    forged.boss.hp = 1_000_000_000;
    forged.boss.max_hp = 1_000_000_000;
    const res = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-endless-forged", battle_id: "battle-endless-forged",
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup: forged,
    }, tok);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe("boss_max_hp_mismatch");
  });

  it("sanitizes forged transient start stats before storing the battle", async () => {
    const tok = await signGameToken({ uid: 79, un: "forged", fn: "Forged" }, env.BOT_TOKEN);
    const forged = setup();
    forged.hero.atk_transfer = 1_000_000;
    forged.hero.block = 1_000_000;
    forged.hero.skip_enemy_turn = 99;
    forged.hero.energy = 99;
    forged.hero.hero_dmg_buff_pct = 5;
    forged.hero.hero_dmg_buff_turns = 99;
    forged.boss.block = 1_000_000;
    forged.boss.atk_bonus = 99;
    const res = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-forged", battle_id: "battle-forged", mode: "story", stage: 1,
      difficulty: 0, hero_id: "tanya", setup: forged,
    }, tok);
    expect(res.status).toBe(200);
    const row = queryTestDb<{ setup_json: string }>(env, "SELECT setup_json FROM game_battles WHERE battle_id = 'battle-forged'")[0];
    const stored = JSON.parse(row!.setup_json);
    expect(stored.hero.atk_transfer).toBe(0);
    expect(stored.hero.block).toBeLessThanOrEqual(100);
    expect(stored.hero.energy).toBeLessThanOrEqual(20);
    expect(stored.hero.skip_enemy_turn).toBe(0);
    // Starting buffs are server-issued only (the risk choice endpoint).
    expect(stored.hero.hero_dmg_buff_pct).toBe(0);
    expect(stored.hero.hero_dmg_buff_turns).toBe(0);
    expect(stored.boss.block).toBe(Number((baseGameConfig() as any).bosses[0].creeps[0].mechanic.val));
    expect(stored.boss.atk_bonus).toBe(0);
  });

  it("deducts risk HP once and consumes the token on the next battle", async () => {
    const tok = await signGameToken({ uid: 81, un: "risk", fn: "Risk" }, env.BOT_TOKEN);
    const save = { runId: "run-risk", mode: "story", hero: { hp: 84, maxHp: 84 }, stageIndex: 0 };
    env.__db.prepare("INSERT INTO game_saves (user_id, save_json) VALUES (?, ?)").run(81, JSON.stringify(save));
    const risk = await post(env, "/api/game/run/risk", {
      token: tok, run_id: "run-risk", purchase_id: "risk-purchase-1",
    }, tok);
    expect(risk.status).toBe(200);
    const riskBody = await risk.json() as any;
    expect(riskBody.ok).toBe(true);
    expect(riskBody.hp).toBe(74);
    const savedAfter = queryTestDb<{ save_json: string }>(env, "SELECT save_json FROM game_saves WHERE user_id = 81")[0];
    expect(JSON.parse(savedAfter!.save_json).hero.hp).toBe(74);

    const repeat = await post(env, "/api/game/run/risk", {
      token: tok, run_id: "run-risk", purchase_id: "risk-purchase-1",
    }, tok);
    expect(repeat.status).toBe(200);
    expect((await repeat.json() as any).hp).toBe(74);

    const second = await post(env, "/api/game/run/risk", {
      token: tok, run_id: "run-risk", purchase_id: "risk-purchase-2",
    }, tok);
    expect(second.status).toBe(409);

    const forged = setup();
    forged.hero.hp = 74;
    forged.hero.hero_dmg_buff_pct = 0.15;
    forged.hero.hero_dmg_buff_turns = 2;
    const started = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-risk", battle_id: "risk-battle-1", mode: "story", stage: 1,
      difficulty: 0, hero_id: "tanya", risk_token: "risk-purchase-1", setup: forged,
    }, tok);
    expect(started.status).toBe(200);
    const row = queryTestDb<{ setup_json: string }>(env, "SELECT setup_json FROM game_battles WHERE battle_id = 'risk-battle-1'")[0];
    const stored = JSON.parse(row!.setup_json);
    expect(stored.hero.hero_dmg_buff_pct).toBe(0.15);
    expect(stored.hero.hero_dmg_buff_turns).toBe(2);

    const reused = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-risk", battle_id: "risk-battle-2", mode: "story", stage: 1,
      difficulty: 0, hero_id: "tanya", risk_token: "risk-purchase-1", setup: { ...forged, hero: { ...forged.hero, hp: 74 } },
    }, tok);
    expect(reused.status).toBe(400);
    expect((await reused.json() as any).error).toBe("risk_already_used");
  });

  it("commits an action, then returns it idempotently on retry", async () => {
    const { tok, body } = await begin(42);
    const action = {
      token: tok, run_id: "run-a", battle_id: "battle-a", action_id: "a-1", expected_state_version: body.battle.state_version,
      // The server deals the opening hand from its own seeded shuffle, so use a card it actually dealt.
      action: { type: "play", card: body.battle.snapshot.hand[0] },
    };
    const first = await (await post(env, "/api/game/battle/action", action, tok)).json() as any;
    expect(first.ok).toBe(true);
    expect(first.state_version).toBe(1);
    expect(Array.isArray(first.rolls)).toBe(true);
    expect(first.rolls.length).toBe(256);
    const retry = await (await post(env, "/api/game/battle/action", action, tok)).json() as any;
    expect(retry.ok).toBe(true);
    expect(retry.idempotent).toBe(true);
    expect(retry.rolls).toEqual(first.rolls);
    expect(queryTestDb(env, "SELECT * FROM game_battle_actions WHERE battle_id = 'battle-a'")).toHaveLength(1);
  });

  it("rejects a reused action id with a different payload", async () => {
    const { tok, body } = await begin(42);
    const base = {
      token: tok, run_id: "run-a", battle_id: "battle-a", action_id: "a-1", expected_state_version: body.battle.state_version,
    };
    const first = await (await post(env, "/api/game/battle/action", { ...base, action: { type: "play", card: body.battle.snapshot.hand[0] } }, tok)).json() as any;
    expect(first.ok, JSON.stringify(first)).toBe(true);
    const conflict = await post(env, "/api/game/battle/action", { ...base, action: { type: "end" } }, tok);
    expect(conflict.status).toBe(409);
    expect((await conflict.json() as any).error).toBe("action_conflict");
  });

  it("rejects stale versions and does not advance RNG on rejected actions", async () => {
    const { tok, body } = await begin(42);
    const active = await call(env, "/api/game/battle/active", { headers: { authorization: `Bearer ${tok}` } });
    expect((await active.json() as any).battle.state_version).toBe(0);

    const bad = await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-a", battle_id: "battle-a", action_id: "bad", expected_state_version: 0,
      action: { type: "play", card: "not_in_hand" },
    }, tok);
    expect(bad.status).toBe(422);
    const afterBad = await (await call(env, "/api/game/battle/active", { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    expect(afterBad.battle.state_version).toBe(0);

    const ok = await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-a", battle_id: "battle-a", action_id: "ok", expected_state_version: 0,
      action: { type: "end" },
    }, tok);
    expect(ok.status).toBe(200);
    const stale = await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-a", battle_id: "battle-a", action_id: "old", expected_state_version: 0,
      action: { type: "end" },
    }, tok);
    expect(stale.status).toBe(409);
    expect((await stale.json() as any).error).toBe("stale_state");
  });

  it("resumes the latest confirmed snapshot and completed result", async () => {
    const { tok, body } = await begin(42, "battle-resume", "run-resume");
    const action = await (await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-resume", battle_id: "battle-resume", action_id: "a-1", expected_state_version: 0,
      action: { type: "end" },
    }, tok)).json() as any;
    const active = await (await call(env, "/api/game/battle/active", { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    expect(active.battle.battle_id).toBe("battle-resume");
    expect(active.battle.state_version).toBe(action.state_version);
    expect(active.battle.snapshot).toBeTruthy();
    expect(active.battle.snapshot.hero.hp).toBeLessThanOrEqual(88);
    expect(JSON.stringify(active)).not.toContain("rng_seed");

    const concrete = await (await call(env, "/api/game/battle/battle-resume", { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    expect(concrete.battle.status).toBe("active");
    expect(concrete.battle.snapshot).toBeTruthy();
  });

  it("uses independent RNG streams for different battles", async () => {
    const first = await begin(42, "battle-a", "run-a");
    const second = await begin(43, "battle-b", "run-b");
    const play = async (battleId: string, runId: string, body: any, tok: string) => (await post(env, "/api/game/battle/action", {
      token: tok, run_id: runId, battle_id: battleId, action_id: "a-1", expected_state_version: body.battle.state_version,
      action: { type: "play", card: body.battle.snapshot.hand[0] },
    }, tok)).json() as any;
    const a = await play("battle-a", "run-a", first.body, first.tok);
    const b = await play("battle-b", "run-b", second.body, second.tok);
    expect(a.rolls).not.toEqual(b.rolls);
  });

  it("verifies the score against the committed action log, not the client copy", async () => {
    const { tok, body } = await begin(42, "battle-final", "run-final");
    let action: any = null;
    let version = 0;
    let snapshot = body.battle.snapshot;
    // The server seed is random per battle: drive actions from the live hand.
    for (let seq = 0; seq < 60; seq += 1) {
      const nextAction = Array.isArray(snapshot?.hand) && snapshot.hand.length
        && Number(snapshot?.hero?.energy) >= 2
        ? { type: "play", card: snapshot.hand[0] }
        : { type: "end" };
      action = await (await post(env, "/api/game/battle/action", {
        token: tok, run_id: "run-final", battle_id: "battle-final", action_id: `a-${seq + 1}`, expected_state_version: version,
        action: nextAction,
      }, tok)).json() as any;
      expect(action.ok, JSON.stringify(action)).toBe(true);
      version = action.state_version ?? version;
      if (action.status === "finished") break;
      snapshot = action.snapshot;
    }
    expect(action?.status).toBe("finished");
    const score = await post(env, "/api/game/score", {
      token: tok, run_id: "run-final", mode: "story", stage: 1, difficulty: 0,
      turns: 1, battle_turns: action.turns + 1, damage: action.damage, battle_damage: action.damage,
      battle_log: [{ t: 1, d: action.damage, hp: 88, e: 1 }], battle_won: true,
      enemy_kind: "creep", score: 100, act_score: 100,
      combat: {
        ticket: body.ticket, run_id: "run-final", battle_id: "battle-final",
        setup: { ...setup(), seed: 999999 },
        actions: [{ type: "end" }],
        claimed: { battle_damage: action.damage, battle_turns: action.turns + 1, won: true },
      },
    }, tok);
    const result = await score.json() as any;
    expect(result.combat_shadow.verdict).toBe("verified");
    expect(result.accepted).toBe(true);
    expect(result.verification).toBe("verified");
    expect(result.stats.total_damage).toBe(action.damage);
    expect(result.stats.best_score).toBeGreaterThan(0);
  });

  it("opens trusted sessions for every hardmode tier 1-5", async () => {
    const tok = await signGameToken({ uid: 77, un: "hard", fn: "Hard" }, env.BOT_TOKEN);
    env.__db.prepare("INSERT OR REPLACE INTO player_meta (user_id, stats) VALUES (77, '{\"hardmode_best_tier\":5}')").run();
    for (let tier = 1; tier <= 5; tier += 1) {
      const res = await post(env, "/api/game/run/start", {
        token: tok, run_id: `hm-${tier}`, battle_id: `hm-battle-${tier}`,
        mode: "story", stage: 1, difficulty: tier, hero_id: "tanya", setup: hardmodeSetup(tier),
      }, tok);
      const body = await res.json() as any;
      expect(res.status, `tier ${tier}: ${JSON.stringify(body)}`).toBe(200);
      expect(body.battle?.state_version, `tier ${tier}`).toBe(0);
      expect(JSON.stringify(body)).not.toContain("rng_seed");
      const stored = queryTestDb<{ setup_json: string }>(
        env, "SELECT setup_json FROM game_battles WHERE battle_id = ?", `hm-battle-${tier}`,
      )[0];
      const setupRow = JSON.parse(stored!.setup_json);
      if (tier >= 1) expect(setupRow.boss.block, `tier ${tier}`).toBeGreaterThan(0);
    }
  });

  it("does not let another user resume or act on a battle", async () => {
    await begin(42, "battle-owned", "run-owned");
    const otherTok = await signGameToken({ uid: 43, un: "other", fn: "Other" }, env.BOT_TOKEN);
    const res = await call(env, "/api/game/battle/battle-owned", { headers: { authorization: `Bearer ${otherTok}` } });
    expect(res.status).toBe(404);
    const action = await post(env, "/api/game/battle/action", {
      token: otherTok, run_id: "run-owned", battle_id: "battle-owned", action_id: "foreign",
      expected_state_version: 0, action: { type: "end" },
    }, otherTok);
    expect(action.status).toBe(404);
    expect((await action.json() as any).error).toBe("battle_not_found");
  });

  it("rejects a run id that does not own the battle", async () => {
    const { tok } = await begin(44, "battle-run-bind", "run-right");
    const res = await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-wrong", battle_id: "battle-run-bind", action_id: "wrong-run",
      expected_state_version: 0, action: { type: "end" },
    }, tok);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe("run_mismatch");
  });

  it("lets only one concurrent action claim a state version", async () => {
    const { tok, body } = await begin(47, "battle-race", "run-race");
    const action = (actionId: string) => post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-race", battle_id: "battle-race", action_id: actionId,
      expected_state_version: body.battle.state_version, action: { type: "end" },
    }, tok);
    const [first, second] = await Promise.all([action("race-a"), action("race-b")]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(queryTestDb(env, "SELECT * FROM game_battle_actions WHERE battle_id = 'battle-race'")).toHaveLength(1);
    const active = await (await call(env, "/api/game/battle/active", { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    expect(active.battle.state_version).toBe(1);
  });

  it("resumes from the last confirmed version and accepts the next action", async () => {
    const { tok, body } = await begin(48, "battle-chain", "run-chain");
    const first = await (await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-chain", battle_id: "battle-chain", action_id: "chain-1",
      expected_state_version: body.battle.state_version, action: { type: "end" },
    }, tok)).json() as any;
    const active = await (await call(env, "/api/game/battle/active", { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    expect(active.battle.state_version).toBe(first.state_version);
    const next = await (await post(env, "/api/game/battle/action", {
      token: tok, run_id: "run-chain", battle_id: "battle-chain", action_id: "chain-2",
      expected_state_version: active.battle.state_version, action: { type: "end" },
    }, tok)).json() as any;
    expect(next.ok).toBe(true);
    expect(next.state_version).toBe(active.battle.state_version + 1);
  });

  it("retires the old session when a second window starts a new battle", async () => {
    const first = await begin(45, "window-a", "run-window");
    const second = await begin(45, "window-b", "run-window");
    const oldAction = await post(env, "/api/game/battle/action", {
      token: first.tok, run_id: "run-window", battle_id: "window-a", action_id: "old",
      expected_state_version: first.body.battle.state_version, action: { type: "end" },
    }, first.tok);
    expect(oldAction.status).toBe(410);
    const active = await (await call(env, "/api/game/battle/active", {
      headers: { authorization: `Bearer ${second.tok}` },
    })).json() as any;
    expect(active.battle.battle_id).toBe("window-b");
  });

  it("scores only the finished server battle and ignores forged body values", async () => {
    const { tok, body } = await begin(46, "battle-score-server", "run-score-server");
    let version = 0;
    let action: any = null;
    let snapshot = body.battle.snapshot;
    // The server seed is random per battle, so drive actions from the live hand
    // instead of a fixed script that assumes specific draws.
    for (let seq = 0; seq < 60; seq += 1) {
      const nextAction = Array.isArray(snapshot?.hand) && snapshot.hand.includes("chair_pgvgv")
        && Number(snapshot?.hero?.energy) >= 2
        ? { type: "play", card: "chair_pgvgv" }
        : { type: "end" };
      action = await (await post(env, "/api/game/battle/action", {
        token: tok, run_id: "run-score-server", battle_id: "battle-score-server",
        action_id: `score-${seq + 1}`, expected_state_version: version, action: nextAction,
      }, tok)).json() as any;
      version = action.state_version ?? version;
      if (action.status === "finished") break;
      snapshot = action.snapshot;
    }
    expect(action?.status).toBe("finished");
    expect(body.battle.state_version).toBe(0);

    const score = await post(env, "/api/game/score", {
      token: tok,
      run_id: "run-score-server",
      battle_id: "battle-score-server",
      // Deliberately forged: the server must use the battle row instead.
      mode: "endless",
      stage: 12,
      difficulty: 10,
      turns: 999,
      damage: 999999,
      battle_damage: 999999,
      battle_won: true,
      won: true,
      score: 999999,
      act_score: 999999,
    }, tok);
    const data = await score.json() as any;
    expect(score.status).toBe(200);
    expect(data.verification).toBe("verified");
    expect(data.accepted).toBe(true);
    expect(data.stats.max_stage).toBe(0);
    expect(data.stats.best_score).toBeGreaterThan(0);
    expect(data.meta_rewards).toBeTruthy();

    const retry = await (await post(env, "/api/game/score", {
      token: tok, run_id: "run-score-server", battle_id: "battle-score-server",
    }, tok)).json() as any;
    expect(retry.accepted).toBe(true);
    expect(retry.meta_rewards).toBeNull();
  });

  it("records a verified Endless encounter and its server wave", async () => {
    const tok = await signGameToken({ uid: 81, un: "endless", fn: "Endless" }, env.BOT_TOKEN);
    const routeRes = await post(env, "/api/game/endless/start", {
      token: tok, run_id: "run-endless-verified", hero_id: "tanya",
    }, tok);
    const route = await routeRes.json() as any;
    expect(routeRes.status).toBe(200);
    const offered = route.endless.offers.map((o: any) => o.id);
    const choice = offered.includes("wave") ? "wave" : "elite";
    const chosenRes = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: "run-endless-verified", choice,
    }, tok);
    expect(chosenRes.status).toBe(200);
    const endlessSetup = setup();
    const startRes = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-endless-verified", battle_id: "battle-endless-verified",
      mode: "endless", stage: 1, difficulty: 0, endless_wave: 5, /* forged: ignored */
      hero_id: "tanya", setup: endlessSetup,
    }, tok);
    const start = await startRes.json() as any;
    expect(startRes.status, JSON.stringify(start)).toBe(200);
    let version = 0;
    let finished = false;
    let snapshot = start.battle.snapshot;
    for (let i = 0; i < 40 && !finished; i += 1) {
      const card = Array.isArray(snapshot?.hand) && snapshot.hand.length ? snapshot.hand[0] : "";
      const action = await (await post(env, "/api/game/battle/action", {
        token: tok, run_id: "run-endless-verified", battle_id: "battle-endless-verified",
        action_id: `endless-${i + 1}`, expected_state_version: version,
        action: card ? { type: "play", card } : { type: "end" },
      }, tok)).json() as any;
      if (!action.ok) {
        const end = await (await post(env, "/api/game/battle/action", {
          token: tok, run_id: "run-endless-verified", battle_id: "battle-endless-verified",
          action_id: `endless-end-${i}`, expected_state_version: version, action: { type: "end" },
        }, tok)).json() as any;
        if (!end.ok) break;
        version = end.state_version ?? version;
        finished = end.status === "finished";
        snapshot = end.snapshot ?? snapshot;
        continue;
      }
      version = action.state_version ?? version;
      finished = action.status === "finished";
      snapshot = action.snapshot ?? snapshot;
    }
    expect(finished).toBe(true);
    const scored = await (await post(env, "/api/game/score", {
      token: tok, run_id: "run-endless-verified", battle_id: "battle-endless-verified",
      mode: "endless", score: 999999, endless_wave: 9999,
    }, tok)).json() as any;
    expect(scored.accepted).toBe(true);
    expect(scored.verification).toBe("verified");
    expect(scored.stats.verified_endless_wave).toBe(1);
    expect(scored.stats.verified_endless_score).toBeGreaterThan(0);
  });
});
