import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { signGameToken } from "../src/lib/token";
import { baseGameConfig } from "../src/game/config";
import { applyRunCombatState } from "../src/combat/endless";
import { startBattle } from "../src/combat/battle";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function call(env: TestEnv, path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`https://example.test${path}`, init), env, ctx);
}

async function post(env: TestEnv, path: string, body: unknown, tok: string): Promise<any> {
  const res = await call(env, path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function state(env: TestEnv, runId: string, tok: string): Promise<any> {
  const res = await call(env, `/api/game/endless/state?run_id=${encodeURIComponent(runId)}`, {
    headers: { authorization: `Bearer ${tok}` },
  });
  return { status: res.status, body: await res.json() };
}

function seedCanonicalDeck(env: TestEnv, uid: number): void {
  const deck = {
    cards: ["pohui", "chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "steal_plates", "balms_6"],
    legendary: "leg_grandma_bat",
    extraLegendary: null,
  };
  env.__db.prepare(
    "INSERT OR REPLACE INTO player_decks (user_id, slot, deck_json) VALUES (?, 1, ?)",
  ).run(uid, JSON.stringify(deck));
}

function heroSetup(): Record<string, any> {
  return {
    seed: 0,
    hero: {
      id: "tanya", hp: 88, max_hp: 88, energy: 9, energy_per_turn: 3, block: 0, rage: 100,
      combo: 0, crit_next: 0, crit_buff_turns: 0, crit_buff_pct: 0, crit_chance_bonus: 0,
      crit_dmg_bonus: 0, atk_transfer: 0, skip_enemy_turn: 0, hero_dmg_buff_pct: 0,
      hero_dmg_buff_turns: 0, pohuism: 0,
    },
    boss: { id: "placeholder", hp: 10, max_hp: 10, block: 0, atk: 0, moves: [] },
    deck: ["leg_grandma_bat", "pohui", "chair_pgvgv"],
    hand: ["leg_grandma_bat", "pohui", "chair_pgvgv"],
    draw_pile: [],
    discard_pile: [],
    card_levels: { leg_grandma_bat: 1, pohui: 1, chair_pgvgv: 1 },
    items: ["bronezhilet_chopa", "tolstyy_pled", "kassovyy_shchit", "termos_s_kofe"],
    enemy_summons: [],
    start_summons: [],
  };
}

async function finishBattle(env: TestEnv, tok: string, runId: string, battleId: string, preferredCard?: string, beforeStep?: () => void): Promise<any> {
  let version = 0;
  // Boss shields/phase changes can make the deterministic bat/pohui loop take
  // longer than 80 actions; keep a finite but generous cap so the test does not
  // flake on a valid RNG sequence.
  for (let i = 0; i < 800; i += 1) {
    beforeStep?.();
    const action = await post(env, "/api/game/battle/action", {
      token: tok,
      run_id: runId,
      battle_id: battleId,
      action_id: `${battleId}-a${i}`,
      expected_state_version: version,
      action: i % 3 === 2 ? { type: "end" } : { type: "play", card: preferredCard || (i % 2 === 0 ? "pohui" : "chair_pgvgv") },
    }, tok);
    if (action.status !== 200 || !action.body.ok) {
      if (action.body?.error === "stale_state" || action.body?.error === "battle_version_mismatch") {
        const active = await call(env, `/api/game/battle/active`, { headers: { authorization: `Bearer ${tok}` } });
        const activeBody = await active.json() as any;
        if (activeBody?.battle?.state_version !== undefined) {
          version = Number(activeBody.battle.state_version);
          continue;
        }
      }
      if (action.body?.error === "not_enough_energy" || action.body?.error === "card_not_in_hand" || action.body?.error === "card_on_cooldown") {
        let playedAlt = false;
        if (action.body?.error === "card_not_in_hand") {
          for (const fallback of ["leg_grandma_bat", "tarelochnitsa", "steal_plates", "chair_pgvgv", "fact", "idi_v_pen", "u_tanya_chair", "u_tanya_cutlets", "balms_6", "pohui"]) {
            const alt = await post(env, "/api/game/battle/action", {
              token: tok, run_id: runId, battle_id: battleId,
              action_id: `${battleId}-alt-${fallback}-${i}`, expected_state_version: version, action: { type: "play", card: fallback },
            }, tok);
            if (alt.status === 200 && alt.body.ok) {
              version = Number(alt.body.state_version ?? version);
              if (alt.body.status === "finished") return alt;
              playedAlt = true;
              break;
            }
          }
        }
        if (playedAlt) continue;
        const end = await post(env, "/api/game/battle/action", {
          token: tok, run_id: runId, battle_id: battleId,
          action_id: `${battleId}-end${i}`, expected_state_version: version, action: { type: "end" },
        }, tok);
        if (end.status !== 200 || !end.body.ok) return end;
        version = Number(end.body.state_version ?? version);
        if (end.body.status === "finished") return end;
        continue;
      }
      return action;
    }
    version = Number(action.body.state_version ?? version);
    if (action.body.status === "finished") return action;
    if (Number(action.body?.snapshot?.hero?.rage || 0) >= 100) {
      const ult = await post(env, "/api/game/battle/action", {
        token: tok, run_id: runId, battle_id: battleId,
        action_id: `${battleId}-ult${i}`, expected_state_version: version, action: { type: "ult" },
      }, tok);
      if (ult.status === 200 && ult.body.ok) {
        version = Number(ult.body.state_version ?? version);
        if (ult.body.status === "finished") return ult;
      }
    }

  }
  return null;
}

describe("server-authoritative Endless route", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  async function begin(uid: number, runId: string) {
    const tok = await signGameToken({ uid, un: "endless", fn: "Endless" }, env.BOT_TOKEN);
    const started = await post(env, "/api/game/endless/start", {
      token: tok,
      run_id: runId,
      hero_id: "tanya",
      hero_hp: 88,
      hero_max_hp: 88,
    }, tok);
    return { tok, started };
  }

  it("returns the same offers on repeated start and requested state", async () => {
    const { tok, started } = await begin(901, "run-route-idem");
    expect(started.status).toBe(200);
    expect(started.body.ok).toBe(true);
    expect(started.body.endless.offers.length).toBe(3);
    const first = JSON.stringify(started.body.endless.offers);
    const again = await state(env, "run-route-idem", tok);
    expect(again.status).toBe(200);
    expect(JSON.stringify(again.body.endless.offers)).toBe(first);
    expect(again.body.endless.node_status).toBe("offers");
  });

  it("rejects an unoffered branch and commits the offered node once", async () => {
    const { tok, started } = await begin(902, "run-route-choice");
    const offered = started.body.endless.offers.map((o: any) => o.id);
    const forbidden = ["camp", "trader", "event", "elite", "wave"].find((id) => !offered.includes(id));
    if (forbidden) {
      const bad = await post(env, "/api/game/endless/choose", {
        token: tok, run_id: "run-route-choice", choice: forbidden,
      }, tok);
      expect(bad.status).toBe(409);
    }
    const choice = offered.includes("wave") ? "wave" : offered.find((id: string) => id === "elite") || offered[0];
    const chosen = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: "run-route-choice", choice,
    }, tok);
    expect(chosen.status).toBe(200);
    expect(chosen.body.endless.node_status).toBe("active");
    expect(chosen.body.endless.node.kind).toBe(choice);
    expect(chosen.body.endless.node.boss.id).toBeTruthy();
    const repeated = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: "run-route-choice", choice,
    }, tok);
    expect(JSON.stringify(repeated.body.endless.node)).toBe(JSON.stringify(chosen.body.endless.node));
  });

  it("deducts and applies second wind through the server-owned route", async () => {
    const found = await findWave(971);
    const before = (await state(env, found.runId, found.tok)).body.endless;
    const risk = await post(env, "/api/game/run/risk", {
      token: found.tok, run_id: found.runId, purchase_id: "endless-risk-1",
    }, found.tok);
    expect(risk.status, JSON.stringify(risk.body)).toBe(200);
    expect(risk.body.hp).toBe(Number(before.hero_hp) - 10);
    const setup = await routeSetup(found.tok, found.runId);
    const started = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: "endless-risk-battle",
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya",
      risk_token: "endless-risk-1", setup,
    }, found.tok);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const row = queryTestDb<{ setup_json: string }>(env, "SELECT setup_json FROM game_battles WHERE battle_id = ?", "endless-risk-battle")[0];
    const stored = JSON.parse(row!.setup_json);
    expect(stored.hero.hero_dmg_buff_pct).toBe(0.15);
    expect(stored.hero.hero_dmg_buff_turns).toBe(2);
  });

  it("ignores a forged boss and binds the battle to the server node", async () => {
    env.__db.prepare("INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)").run(903, "leg_grandma_bat");
    env.__db.prepare("INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)").run(903, "pohui");
    seedCanonicalDeck(env, 903);
    const { tok, started } = await begin(903, "run-route-boss");
    const offered = started.body.endless.offers.map((o: any) => o.id);
    const choice = offered.includes("wave") ? "wave" : offered.includes("elite") ? "elite" : offered[0];
    expect(["wave", "elite"]).toContain(choice);
    const chosen = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: "run-route-boss", choice,
    }, tok);
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
    const node = chosen.body.endless.node;
    const forged = heroSetup();
    forged.boss = { ...forged.boss, id: "forged_boss", max_hp: 500000, hp: 500000 };
    const startedBattle = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-route-boss",
      battle_id: "run-route-boss-b1",
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup: forged,
    }, tok);
    expect(startedBattle.status, JSON.stringify(startedBattle.body)).toBe(200);
    const persisted = queryTestDb<{ setup_json: string }>(
      env, "SELECT setup_json FROM game_battles WHERE battle_id = ?", "run-route-boss-b1",
    )[0];
    const persistedSetup = JSON.parse(persisted.setup_json);
    expect(persistedSetup.items).toEqual([]);
    expect(persistedSetup.deck.length).toBeGreaterThan(3);
    expect(persistedSetup.boss.id).not.toBe("forged_boss");
    const secondBattle = await post(env, "/api/game/run/start", {
      token: tok,
      run_id: "run-route-boss",
      battle_id: "run-route-boss-b2",
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup: forged,
    }, tok);
    expect(secondBattle.status).toBe(409);
    expect(secondBattle.body.error).toBe("endless_battle_already_started");
    const row = queryTestDb<{ setup_json: string; endless_node: number; endless_cycle: number; endless_wave: number }>(
      env,
      "SELECT setup_json, endless_node, endless_cycle, endless_wave FROM game_battles WHERE battle_id = ?",
      "run-route-boss-b1",
    )[0];
    const stored = JSON.parse(row!.setup_json);
    expect(stored.boss.id).toBe(node.boss.id);
    expect(stored.boss.max_hp).toBe(node.boss.max_hp);
    expect(row?.endless_node).toBe(0);
    expect(row?.endless_cycle).toBe(1);
    expect(row?.endless_wave).toBe(1);
  });

  it("does not let a transition skip an active combat node", async () => {
    const { tok, started } = await begin(910, "run-route-skip");
    const offered = started.body.endless.offers.map((o: any) => o.id);
    const choice = offered.includes("wave") ? "wave" : "elite";
    expect(offered).toContain(choice);
    const chosen = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: "run-route-skip", choice,
    }, tok);
    expect(chosen.status).toBe(200);
    const skipped = await post(env, "/api/game/endless/complete", {
      token: tok, run_id: "run-route-skip", transition_id: "skip-1", choice: "heal",
    }, tok);
    expect(skipped.status).toBe(409);
    expect(skipped.body.error).toBe("endless_battle_node");
    const after = (await state(env, "run-route-skip", tok)).body.endless;
    expect(after.node_index).toBe(0);
    expect(after.node_status).toBe("active");
  });

  it("advances camp through the server and does not double-complete it", async () => {
    let tok = "";
    let runId = "";
    let offered: string[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      runId = `run-route-camp-${attempt}`;
      const begun = await begin(904 + attempt, runId);
      tok = begun.tok;
      offered = begun.started.body.endless.offers.map((o: any) => o.id);
      if (offered.includes("camp")) break;
    }
    expect(offered).toContain("camp");
    const chosen = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: runId, choice: "camp",
    }, tok);
    expect(chosen.status).toBe(200);
    const before = chosen.body.endless;
    const first = await post(env, "/api/game/endless/complete", {
      token: tok, run_id: runId, transition_id: "camp-1", choice: "heal",
    }, tok);
    expect(first.status).toBe(200);
    expect(first.body.endless.node_index).toBe(1);
    expect(first.body.endless.completed_nodes).toBe(1);
    expect(first.body.endless.hero_hp).toBeGreaterThanOrEqual(before.hero_hp);
    const second = await post(env, "/api/game/endless/complete", {
      token: tok, run_id: runId, transition_id: "camp-1", choice: "heal",
    }, tok);
    expect(second.status).toBe(200);
    expect(second.body.endless.node_index).toBe(1);
    expect(second.body.endless.completed_nodes).toBe(1);
  });

  async function findNode(uid: number, wanted: "camp" | "trader"): Promise<{ tok: string; runId: string; route: any }> {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const runId = `run-${wanted}-${uid}-${attempt}`;
      const begun = await begin(uid, runId);
      const offers = begun.started.body.endless.offers.map((o: any) => o.id);
      if (!offers.includes(wanted)) continue;
      const chosen = await post(env, "/api/game/endless/choose", {
        token: begun.tok, run_id: runId, choice: wanted,
      }, begun.tok);
      expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
      return { tok: begun.tok, runId, route: chosen.body.endless };
    }
    throw new Error(`no ${wanted} node offered`);
  }

  async function findWave(uid: number, preferElite = false): Promise<{ tok: string; runId: string; route: any }> {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const runId = `run-wave-${uid}-${attempt}`;
      const begun = await begin(uid, runId);
      const offers = begun.started.body.endless.offers.map((o: any) => o.id);
      const combat = preferElite && offers.includes("elite")
        ? "elite"
        : offers.includes("wave") ? "wave" : offers.includes("elite") ? "elite" : null;
      if (!combat) continue;
      const chosen = await post(env, "/api/game/endless/choose", {
        token: begun.tok, run_id: runId, choice: combat,
      }, begun.tok);
      expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
      return { tok: begun.tok, runId, route: chosen.body.endless };
    }
    throw new Error("no combat node offered");
  }

  async function routeSetup(tok: string, runId: string): Promise<Record<string, any>> {
    const route = (await state(env, runId, tok)).body.endless;
    const deck = Array.isArray(route.deck) ? route.deck : [];
    return {
      ...heroSetup(),
      deck,
      hand: deck.slice(0, 3),
      draw_pile: deck.slice(3),
      discard_pile: [],
      card_levels: route.deck_levels || {},
      items: route.items || [],
    };
  }

  it("allows one canonical battle id per Endless node", async () => {
    const uid = 950;
    const found = await findWave(uid);
    const setup = await routeSetup(found.tok, found.runId);
    const first = await post(env, "/api/game/run/start", {
      token: found.tok,
      run_id: found.runId,
      battle_id: `canonical-${uid}`,
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup,
    }, found.tok);
    expect(first.status, JSON.stringify(first.body)).toBe(200);

    const second = await post(env, "/api/game/run/start", {
      token: found.tok,
      run_id: found.runId,
      battle_id: `other-${uid}`,
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup,
    }, found.tok);
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("endless_battle_already_started");
    expect(second.body.battle_id).toBe(`canonical-${uid}`);
    const rows = queryTestDb<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM game_battles WHERE user_id = ? AND run_id = ? AND status = 'active'",
      uid,
      found.runId,
    )[0];
    expect(Number(rows.n)).toBe(1);
  });

  it("serializes concurrent different battle ids on one node", async () => {
    const uid = 951;
    const found = await findWave(uid);
    const setup = await routeSetup(found.tok, found.runId);
    const body = (battleId: string) => ({
      token: found.tok,
      run_id: found.runId,
      battle_id: battleId,
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup,
    });
    const [a, b] = await Promise.all([
      post(env, "/api/game/run/start", body(`race-a-${uid}`), found.tok),
      post(env, "/api/game/run/start", body(`race-b-${uid}`), found.tok),
    ]);
    expect([200, 409]).toContain(a.status);
    expect([200, 409]).toContain(b.status);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const rows = queryTestDb<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM game_battles WHERE user_id = ? AND run_id = ? AND status = 'active'",
      uid,
      found.runId,
    )[0];
    expect(Number(rows.n)).toBe(1);
  });

  it("returns the same active battle for concurrent identical ids", async () => {
    const uid = 952;
    const found = await findWave(uid);
    const setup = await routeSetup(found.tok, found.runId);
    const battleId = `same-${uid}`;
    const body = {
      token: found.tok,
      run_id: found.runId,
      battle_id: battleId,
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup,
    };
    const [a, b] = await Promise.all([
      post(env, "/api/game/run/start", body, found.tok),
      post(env, "/api/game/run/start", body, found.tok),
    ]);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(a.body.battle.battle_id).toBe(battleId);
    expect(b.body.battle.battle_id).toBe(battleId);
    const row = queryTestDb<{ status: string; n: number }>(
      env,
      "SELECT status, COUNT(*) OVER () AS n FROM game_battles WHERE user_id = ? AND battle_id = ?",
      uid,
      battleId,
    )[0];
    expect(row.status).toBe("active");
    expect(Number(row.n)).toBe(1);
  });

  it("recovers the same battle id when the battle exists but bind did not run", async () => {
    const uid = 954;
    const found = await findWave(uid);
    const setup = await routeSetup(found.tok, found.runId);
    const battleId = `crash-before-bind-${uid}`;
    const serverSetup = {
      ...setup,
      boss: { ...(found.route.node.boss || {}) },
      start_summons: Array.isArray(found.route.node.start_summons) ? found.route.node.start_summons : [],
      enemy_summons: [],
    };
    const direct = await startBattle(env as any, {
      userId: uid,
      battleId,
      runId: found.runId,
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero: "tanya",
      wave: 0,
      endlessWave: 1,
      endlessNode: Number(found.route.node_index) || 0,
      endlessCycle: Number(found.route.cycle) || 1,
    }, serverSetup as any);
    expect(direct.ok, JSON.stringify(direct)).toBe(true);
    expect(queryTestDb<{ active_battle_id: string | null }>(
      env,
      "SELECT active_battle_id FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0].active_battle_id).toBeNull();

    const retried = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: battleId,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(retried.status, JSON.stringify(retried.body)).toBe(200);
    expect(retried.body.battle.battle_id).toBe(battleId);
    expect(queryTestDb<{ active_battle_id: string | null }>(
      env,
      "SELECT active_battle_id FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0].active_battle_id).toBe(battleId);
  });

  it("does not consume pending effects when the battle claim conflicts", async () => {
    const uid = 953;
    const found = await findWave(uid);
    const setup = await routeSetup(found.tok, found.runId);
    env.__db.prepare("UPDATE game_endless_runs SET combat_state_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify({ pending_rage: 50, pending_cd_reset: 1, rage: 10 }), uid, found.runId);
    const first = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: `held-${uid}`,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    env.__db.prepare("UPDATE game_endless_runs SET combat_state_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify({ pending_rage: 50, pending_cd_reset: 1, rage: 10 }), uid, found.runId);
    const before = queryTestDb<{ combat_state_json: string }>(
      env,
      "SELECT combat_state_json FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0];
    const second = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: `lost-${uid}`,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(second.status).toBe(409);
    const after = queryTestDb<{ combat_state_json: string }>(
      env,
      "SELECT combat_state_json FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0];
    expect(after.combat_state_json).toBe(before.combat_state_json);
  });

  it("keeps the canonical exhausted rage through resume and rejects a second battle id", async () => {
    const uid = 956;
    const found = await findNode(uid, "trader");
    env.__db.prepare("UPDATE game_endless_runs SET tokens = 20, combat_state_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify({ rage: 50 }), uid, found.runId);
    const bought = await post(env, "/api/game/endless/trader", {
      token: found.tok, run_id: found.runId, item_id: "rage_boost",
    }, found.tok);
    expect(bought.status, JSON.stringify(bought.body)).toBe(200);
    const left = await post(env, "/api/game/endless/complete", {
      token: found.tok, run_id: found.runId, transition_id: `rage-leave:${uid}`, choice: "leave",
    }, found.tok);
    expect(left.status).toBe(200);
    const bossTemplate = (baseGameConfig() as any).bosses[0];
    const bossMax = Math.max(10, Math.round(Number(bossTemplate.max_hp || 125) * 1.6));
    const bossNode = {
      kind: "boss",
      node_index: 4,
      cycle: 1,
      wave: 5,
      encounter_id: String(bossTemplate.id),
      boss: {
        ...bossTemplate,
        hp: bossMax,
        max_hp: bossMax,
        atk: 0,
        is_creep: false,
        moves: (bossTemplate.moves || []).map((m: any) => ({ ...m })),
      },
      start_summons: [],
      mutator_id: null,
    };
    env.__db.prepare("UPDATE game_endless_runs SET node_index = 4, node_status = 'active', current_kind = 'boss', current_node_json = ?, offers_json = '[]' WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify(bossNode), uid, found.runId);
    const setup = await routeSetup(found.tok, found.runId);
    const battleId = `rage-resume-${uid}`;
    const started = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: battleId,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body.battle.snapshot.hero.rage).toBe(100);

    const ult = await post(env, "/api/game/battle/action", {
      token: found.tok, run_id: found.runId, battle_id: battleId, action_id: `ult-${uid}`,
      expected_state_version: 0, action: { type: "ult" },
    }, found.tok);
    expect(ult.status, JSON.stringify(ult.body)).toBe(200);
    expect(ult.body.status, JSON.stringify(ult.body)).toBe("active");
    const exhaustedRage = Number(ult.body.snapshot.hero.rage);
    expect(exhaustedRage).toBeLessThan(100);

    const active = await call(env, "/api/game/battle/active", { headers: { authorization: `Bearer ${found.tok}` } });
    const activeBody = await active.json() as any;
    expect(activeBody.battle.status).toBe("active");
    expect(activeBody.battle.snapshot.hero.rage).toBe(exhaustedRage);

    const resumed = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: battleId,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya",
      setup: { ...setup, hero: { ...setup.hero, rage: 100 } },
    }, found.tok);
    expect(resumed.status, JSON.stringify(resumed.body)).toBe(200);
    expect(resumed.body.battle.state_version).toBe(1);
    expect(resumed.body.battle.snapshot.hero.rage).toBe(exhaustedRage);

    const other = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: `rage-other-${uid}`,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(other.status).toBe(409);
    expect(other.body.error).toBe("endless_battle_already_started");
  });

  it("recovers a stale node claim when no active battle row exists", async () => {
    const uid = 957;
    const found = await findWave(uid);
    const setup = await routeSetup(found.tok, found.runId);
    env.__db.prepare("UPDATE game_endless_runs SET active_battle_id = 'ghost', active_battle_claimed_at = datetime('now', '-2 minutes') WHERE user_id = ? AND run_id = ?")
      .run(uid, found.runId);
    const started = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: `stale-${uid}`,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body.battle.battle_id).toBe(`stale-${uid}`);
  });

  it("does not let an old battle advance a newer Endless node", async () => {
    const uid = 955;
    const found = await findWave(uid);
    env.__db.prepare("INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)").run(uid, "leg_grandma_bat");
    const routeBefore = (await state(env, found.runId, found.tok)).body.endless;
    const strongDeck = ["leg_grandma_bat", ...(routeBefore.deck || []).filter((id: string) => id !== "leg_grandma_bat").slice(0, 9)];
    env.__db.prepare("UPDATE game_endless_runs SET deck_json = ?, deck_levels_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify(strongDeck), JSON.stringify(Object.fromEntries(strongDeck.map((id) => [id, 1]))), uid, found.runId);
    const setup = await routeSetup(found.tok, found.runId);
    const firstId = `old-${uid}`;
    const started = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: firstId,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup,
    }, found.tok);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const finished = await finishBattle(env, found.tok, found.runId, firstId, "leg_grandma_bat");
    expect(finished?.body?.status).toBe("finished");
    const scored = await post(env, "/api/game/score", {
      token: found.tok, run_id: found.runId, battle_id: firstId,
    }, found.tok);
    expect(scored.body.accepted).toBe(true);
    const advanced = (await state(env, found.runId, found.tok)).body.endless;
    expect(advanced.node_index).toBeGreaterThan(Number(found.route.node_index));

    env.__db.prepare("UPDATE game_endless_runs SET offers_json = ?, node_status = 'offers', current_kind = NULL, current_node_json = NULL WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify([{ id: "wave" }]), uid, found.runId);
    const chosen = await post(env, "/api/game/endless/choose", {
      token: found.tok, run_id: found.runId, choice: "wave",
    }, found.tok);
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
    const secondSetup = await routeSetup(found.tok, found.runId);
    const second = await post(env, "/api/game/run/start", {
      token: found.tok, run_id: found.runId, battle_id: `new-${uid}`,
      mode: "endless", stage: 1, difficulty: 0, hero_id: "tanya", setup: secondSetup,
    }, found.tok);
    expect(second.status, JSON.stringify(second.body)).toBe(200);

    const replay = await post(env, "/api/game/score", {
      token: found.tok, run_id: found.runId, battle_id: firstId,
    }, found.tok);
    expect(replay.body.accepted).toBe(true);
    const after = (await state(env, found.runId, found.tok)).body.endless;
    expect(after.node_index).toBe(advanced.node_index);
    expect(after.cycle).toBe(advanced.cycle);
  });

  it("removes the weakest card on the server, atomically and idempotently", async () => {
    const uid = 931;
    const found = await findNode(uid, "camp");
    const deck = ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "steal_plates", "balms_6", "true_crime"];
    const levels = Object.fromEntries(deck.map((id) => [id, 1]));
    env.__db.prepare("UPDATE game_endless_runs SET deck_json = ?, deck_levels_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify(deck), JSON.stringify(levels), uid, found.runId);

    const transition = `camp-remove:${uid}`;
    const removed = await post(env, "/api/game/endless/complete", {
      token: found.tok,
      run_id: found.runId,
      transition_id: transition,
      choice: "remove",
      expected_version: found.route.state_version,
    }, found.tok);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    const route = removed.body.endless;
    expect(route.deck).toHaveLength(9);
    expect(route.last_event.type).toBe("camp_remove");
    expect(route.last_event.card_id).toBeTruthy();
    expect(route.deck.filter((id: string) => id === route.last_event.card_id).length)
      .toBe(deck.filter((id) => id === route.last_event.card_id).length - 1);

    const replay = await post(env, "/api/game/endless/complete", {
      token: found.tok,
      run_id: found.runId,
      transition_id: transition,
      choice: "remove",
      expected_version: found.route.state_version,
    }, found.tok);
    expect(replay.status).toBe(200);
    expect(replay.body.endless.deck).toEqual(route.deck);
    expect(replay.body.endless.last_event).toEqual(route.last_event);

    const stale = await post(env, "/api/game/endless/complete", {
      token: found.tok,
      run_id: found.runId,
      transition_id: `${transition}:stale`,
      choice: "remove",
      expected_version: 0,
    }, found.tok);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("endless_state_conflict");

    const reload = await state(env, found.runId, found.tok);
    expect(reload.body.endless.deck).toEqual(route.deck);
    expect(reload.body.endless.items).toEqual(route.items);
  });

  it("serializes two concurrent Camp completions", async () => {
    const uid = 934;
    const found = await findNode(uid, "camp");
    const deck = ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "steal_plates", "balms_6", "true_crime"];
    env.__db.prepare("UPDATE game_endless_runs SET deck_json = ?, deck_levels_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify(deck), JSON.stringify(Object.fromEntries(deck.map((id) => [id, 1]))), uid, found.runId);
    const body = {
      token: found.tok,
      run_id: found.runId,
      transition_id: `camp-concurrent:${uid}`,
      choice: "remove",
      expected_version: found.route.state_version,
    };
    const [a, b] = await Promise.all([
      post(env, "/api/game/endless/complete", body, found.tok),
      post(env, "/api/game/endless/complete", body, found.tok),
    ]);
    expect([200, 409]).toContain(a.status);
    expect([200, 409]).toContain(b.status);
    const row = queryTestDb<{ deck_json: string }>(
      env, "SELECT deck_json FROM game_endless_runs WHERE user_id = ? AND run_id = ?", uid, found.runId,
    )[0];
    expect(JSON.parse(row.deck_json)).toHaveLength(9);
    expect(queryTestDb<{ n: number }>(
      env, "SELECT COUNT(*) AS n FROM game_endless_events WHERE user_id = ? AND run_id = ? AND event_id = ?",
      uid, found.runId, `camp-concurrent:${uid}`,
    )[0].n).toBe(1);
  });

  it("serializes two concurrent relic purchases", async () => {
    const uid = 935;
    const found = await findNode(uid, "trader");
    env.__db.prepare("UPDATE game_endless_runs SET tokens = 20 WHERE user_id = ? AND run_id = ?")
      .run(uid, found.runId);
    const body = { token: found.tok, run_id: found.runId, item_id: "relic" };
    const [a, b] = await Promise.all([
      post(env, "/api/game/endless/trader", body, found.tok),
      post(env, "/api/game/endless/trader", body, found.tok),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const row = queryTestDb<{ tokens: number; items_json: string }>(
      env, "SELECT tokens, items_json FROM game_endless_runs WHERE user_id = ? AND run_id = ?", uid, found.runId,
    )[0];
    expect(Number(row.tokens)).toBe(15);
    expect(JSON.parse(row.items_json)).toHaveLength(1);
  });

  it("applies camp heal and summon from the server snapshot", async () => {
    const uid = 932;
    const heal = await findNode(uid, "camp");
    const healed = await post(env, "/api/game/endless/complete", {
      token: heal.tok, run_id: heal.runId, transition_id: `camp-heal:${uid}`,
      choice: "heal", expected_version: heal.route.state_version,
    }, heal.tok);
    expect(healed.status, JSON.stringify(healed.body)).toBe(200);
    expect(healed.body.endless.hero_hp).toBeGreaterThanOrEqual(heal.route.hero_hp);
    expect(healed.body.endless.last_event.type).toBe("camp_heal");

    const summon = await findNode(uid + 1, "camp");
    const summoned = await post(env, "/api/game/endless/complete", {
      token: summon.tok, run_id: summon.runId, transition_id: `camp-summon:${uid}`,
      choice: "summon", expected_version: summon.route.state_version,
    }, summon.tok);
    expect(summoned.status, JSON.stringify(summoned.body)).toBe(200);
    expect(summoned.body.endless.buffs.summon).toBeGreaterThan(0);
    expect(summoned.body.endless.last_event.type).toBe("camp_summon");
  });

  it("rolls and persists the trader relic on the server", async () => {
    const uid = 933;
    const found = await findNode(uid, "trader");
    env.__db.prepare("UPDATE game_endless_runs SET tokens = 20 WHERE user_id = ? AND run_id = ?")
      .run(uid, found.runId);

    const purchase = await post(env, "/api/game/endless/trader", {
      token: found.tok,
      run_id: found.runId,
      item_id: "relic",
      relic: "forged_client_relic",
      price: 0,
    }, found.tok);
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(200);
    const route = purchase.body.endless;
    expect(route.tokens).toBe(15);
    expect(route.items).toHaveLength(1);
    expect(route.items[0]).not.toBe("forged_client_relic");
    expect(route.last_event.relic).toBe(route.items[0]);
    expect(route.node.bought).toContain("relic");

    const replay = await post(env, "/api/game/endless/trader", {
      token: found.tok, run_id: found.runId, item_id: "relic",
    }, found.tok);
    expect(replay.status).toBe(200);
    expect(replay.body.endless.tokens).toBe(15);
    expect(replay.body.endless.items).toEqual(route.items);
    expect(replay.body.endless.last_event.relic).toBe(route.items[0]);

    const reload = await state(env, found.runId, found.tok);
    expect(reload.body.endless.items).toEqual(route.items);
    expect(reload.body.endless.last_event.relic).toBe(route.items[0]);
  });

  it("deducts a trader purchase once and keeps the node open", async () => {
    let tok = "";
    let runId = "";
    let offered: string[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      runId = `run-route-trader-${attempt}`;
      const begun = await begin(920 + attempt, runId);
      tok = begun.tok;
      offered = begun.started.body.endless.offers.map((o: any) => o.id);
      if (offered.includes("trader")) break;
    }
    expect(offered).toContain("trader");
    const chosen = await post(env, "/api/game/endless/choose", {
      token: tok, run_id: runId, choice: "trader",
    }, tok);
    expect(chosen.status).toBe(200);
    const before = chosen.body.endless;
    const buy = await post(env, "/api/game/endless/trader", {
      token: tok, run_id: runId, item_id: "cd_reset",
    }, tok);
    expect(buy.status).toBe(409); // no tokens yet; cannot buy for free
    expect(buy.body.error).toBe("endless_insufficient_tokens");
    expect((await state(env, runId, tok)).body.endless.node_index).toBe(before.node_index);
    env.__db.prepare("UPDATE game_endless_runs SET tokens = 5 WHERE run_id = ?").run(runId);
    const paid = await post(env, "/api/game/endless/trader", {
      token: tok, run_id: runId, item_id: "cd_reset",
    }, tok);
    expect(paid.status).toBe(200);
    expect(paid.body.endless.tokens).toBe(3);
    expect(paid.body.endless.node_index).toBe(before.node_index);
    const repeat = await post(env, "/api/game/endless/trader", {
      token: tok, run_id: runId, item_id: "cd_reset",
    }, tok);
    expect(repeat.status).toBe(200);
    expect(repeat.body.endless.tokens).toBe(3);
  });

  it("stores trader combat effects in the durable run state", async () => {
    const uid = 940;
    const found = await findNode(uid, "trader");
    env.__db.prepare("UPDATE game_endless_runs SET tokens = 20, combat_state_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify({ rage: 40, cooldowns: { pohui: 4 }, ally_cd: { liza: 2 } }), uid, found.runId);

    const rage = await post(env, "/api/game/endless/trader", {
      token: found.tok, run_id: found.runId, item_id: "rage_boost",
    }, found.tok);
    expect(rage.status, JSON.stringify(rage.body)).toBe(200);
    const cd = await post(env, "/api/game/endless/trader", {
      token: found.tok, run_id: found.runId, item_id: "cd_reset",
    }, found.tok);
    expect(cd.status, JSON.stringify(cd.body)).toBe(200);

    const row = queryTestDb<{ combat_state_json: string; tokens: number }>(
      env,
      "SELECT combat_state_json, tokens FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0];
    expect(row.tokens).toBe(16);
    expect(JSON.parse(row.combat_state_json)).toEqual({
      rage: 40,
      cooldowns: { pohui: 4 },
      ally_cd: { liza: 2 },
      pending_rage: 50,
      pending_cd_reset: 1,
    });

    const replay = await post(env, "/api/game/endless/trader", {
      token: found.tok, run_id: found.runId, item_id: "rage_boost",
    }, found.tok);
    expect(replay.status).toBe(200);
    const afterReplay = queryTestDb<{ combat_state_json: string; tokens: number }>(
      env,
      "SELECT combat_state_json, tokens FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0];
    expect(afterReplay.tokens).toBe(16);
    expect(JSON.parse(afterReplay.combat_state_json)).toEqual(JSON.parse(row.combat_state_json));
  });

  it("applies purchased effects to the next server battle and consumes them", async () => {
    const uid = 941;
    const found = await findNode(uid, "trader");
    env.__db.prepare("UPDATE game_endless_runs SET tokens = 20, combat_state_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify({ rage: 40, cooldowns: { pohui: 4 }, ally_cd: { liza: 2 } }), uid, found.runId);
    for (const item of ["rage_boost", "cd_reset"]) {
      const bought = await post(env, "/api/game/endless/trader", {
        token: found.tok, run_id: found.runId, item_id: item,
      }, found.tok);
      expect(bought.status, JSON.stringify(bought.body)).toBe(200);
    }
    const left = await post(env, "/api/game/endless/complete", {
      token: found.tok, run_id: found.runId, transition_id: `leave:${uid}`, choice: "leave",
    }, found.tok);
    expect(left.status, JSON.stringify(left.body)).toBe(200);
    env.__db.prepare("UPDATE game_endless_runs SET offers_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify([{ id: "wave" }]), uid, found.runId);
    const chosen = await post(env, "/api/game/endless/choose", {
      token: found.tok, run_id: found.runId, choice: "wave",
    }, found.tok);
    expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
    expect(chosen.body.endless.node.kind).toBe("wave");
    const routeState = (await state(env, found.runId, found.tok)).body.endless;
    const routeDeck = Array.isArray(routeState.deck) ? routeState.deck : [];
    const routeSetup = {
      ...heroSetup(),
      deck: routeDeck,
      hand: routeDeck.slice(0, 3),
      draw_pile: routeDeck.slice(3),
      discard_pile: [],
      card_levels: routeState.deck_levels || {},
      items: routeState.items || [],
      cooldowns: { pohui: 4 },
      ally_cd: { liza: 2 },
      hero: { ...heroSetup().hero, rage: 100 },
    };

    const started = await post(env, "/api/game/run/start", {
      token: found.tok,
      run_id: found.runId,
      battle_id: `effect-battle-${uid}`,
      mode: "endless",
      stage: 1,
      difficulty: 0,
      hero_id: "tanya",
      setup: routeSetup,
    }, found.tok);
    expect(started.status, JSON.stringify(started.body)).toBe(200);

    const stored = queryTestDb<{ setup_json: string }>(
      env,
      "SELECT setup_json FROM game_battles WHERE user_id = ? AND battle_id = ?",
      uid,
      `effect-battle-${uid}`,
    )[0];
    const setup = JSON.parse(stored.setup_json);
    expect(setup.hero.rage).toBe(90);
    expect(setup.cooldowns).toEqual({});
    expect(setup.ally_cd).toEqual({});

    const route = queryTestDb<{ combat_state_json: string }>(
      env,
      "SELECT combat_state_json FROM game_endless_runs WHERE user_id = ? AND run_id = ?",
      uid,
      found.runId,
    )[0];
    expect(JSON.parse(route.combat_state_json)).toMatchObject({
      rage: 90,
      cooldowns: {},
      ally_cd: {},
      pending_rage: 0,
      pending_cd_reset: 0,
    });
  });

  it("applies server-owned rage/cooldowns and ignores unrelated client setup values", () => {
    const setup: Record<string, any> = {
      hero: { rage: 100 },
      cooldowns: { pohui: 4 },
      ally_cd: { liza: 2 },
    };
    const consumed = applyRunCombatState(setup, JSON.stringify({
      rage: 40,
      cooldowns: { pohui: 3 },
      ally_cd: { liza: 1 },
      pending_rage: 50,
      pending_cd_reset: 1,
    }));
    expect(setup.hero.rage).toBe(90);
    expect(setup.cooldowns).toEqual({});
    expect(setup.ally_cd).toEqual({});
    expect(consumed).toMatchObject({
      rage: 90,
      cooldowns: {},
      ally_cd: {},
      pending_rage: 0,
      pending_cd_reset: 0,
    });

    const bounded = applyRunCombatState(
      { hero: { rage: 0 }, cooldowns: {}, ally_cd: {} },
      JSON.stringify({ pending_rage: 999, pending_cd_reset: 9 }),
    );
    expect(bounded.rage).toBe(100);
    expect(bounded.pending_cd_reset).toBe(0);

    const fresh = applyRunCombatState(
      { hero: { rage: 100 }, cooldowns: { pohui: 4 }, ally_cd: { liza: 2 } },
      "{}",
    );
    expect(fresh.rage).toBe(0);
    expect(fresh.cooldowns).toEqual({});
    expect(fresh.ally_cd).toEqual({});
  });

  it("completes a full five-node cycle from the server route", async ({ onTestFinished }) => {
    // One simulated decision may probe ten fallback cards. Space decisions
    // out like player input so five fights do not share a single 10s burst.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => { vi.useRealTimers(); });
    env.__db.prepare("INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)").run(906, "leg_grandma_bat");
    env.__db.prepare("INSERT OR IGNORE INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)").run(906, "pohui");
    seedCanonicalDeck(env, 906);
    const { tok, started } = await begin(906, "run-route-clean");
    // Keep the full-cycle fixture survivable against the final boss while the
    // server still owns the item list.
    env.__db.prepare("UPDATE game_endless_runs SET items_json = ? WHERE user_id = ? AND run_id = ?")
      .run(JSON.stringify(["bronezhilet_chopa", "tolstyy_pled", "kassovyy_shchit", "termos_s_kofe"]), 906, "run-route-clean");
    expect(started.status).toBe(200);
    const table: Array<Record<string, unknown>> = [];
    for (let node = 0; node < 5; node += 1) {
      const route = (await state(env, "run-route-clean", tok)).body.endless;
      expect(route.node_index).toBe(node);
      const offers = route.offers.map((o: any) => o.id);
      let chosen: any;
      if (node === 4) {
        expect(route.node_status).toBe("active");
        expect(route.node.kind).toBe("boss");
        chosen = { status: 200, body: { endless: route } };
      } else {
        const combat = offers.includes("wave") ? "wave" : offers.includes("elite") ? "elite" : null;
        expect(combat, `node ${node}: ${offers.join(",")}`).toBeTruthy();
        chosen = await post(env, "/api/game/endless/choose", {
          token: tok, run_id: "run-route-clean", choice: combat,
        }, tok);
        expect(chosen.status).toBe(200);
        expect(chosen.body.endless.node.kind).toBe(combat);
      }
      const choice = node === 4 ? "boss" : chosen.body.endless.node.kind;
      if (choice === "wave" || choice === "elite" || node === 4) {
        const battleId = `clean-b${node}`;
        const battle = await post(env, "/api/game/run/start", {
          token: tok,
          run_id: "run-route-clean",
          battle_id: battleId,
          mode: "endless",
          stage: 1,
          difficulty: 0,
          hero_id: "tanya",
          setup: heroSetup(),
        }, tok);
        expect(battle.status, JSON.stringify(battle.body)).toBe(200);
        const finished = await finishBattle(env, tok, "run-route-clean", battleId, undefined,
          () => { vi.setSystemTime(Date.now() + 1500); });
        const battleRow = queryTestDb<Record<string, unknown>>(
          env, "SELECT status, winner, damage, turns FROM game_battles WHERE battle_id = ?", battleId,
        )[0];
        expect(finished?.body?.status, JSON.stringify({ http: finished?.status, error: finished?.body?.error, battleRow })).toBe("finished");
        const score = await post(env, "/api/game/score", {
          token: tok,
          run_id: "run-route-clean",
          battle_id: battleId,
          mode: "endless",
          score: 999999,
          endless_wave: 9999,
        }, tok);
        expect(score.body.accepted).toBe(true);
        expect(score.body.endless).toBeTruthy();
        const duplicate = await post(env, "/api/game/score", {
          token: tok,
          run_id: "run-route-clean",
          battle_id: battleId,
          mode: "endless",
          score: 999999,
          endless_wave: 1,
        }, tok);
        expect(duplicate.body.accepted).toBe(true);
        const afterDuplicate = (await state(env, "run-route-clean", tok)).body.endless;
        expect(afterDuplicate.node_index).toBe(node === 4 ? 0 : node + 1);
        expect(afterDuplicate.completed_nodes).toBe(node + 1);
        table.push({ node, kind: chosen.body.endless.node.kind, battle: battleId, verified: score.body.verification });
      } else {
        const completeChoice = chosen.body.endless.node.kind === "camp"
          ? "heal"
          : chosen.body.endless.node.kind === "trader" ? "leave" : chosen.body.endless.node.kind;
        const completed = await post(env, "/api/game/endless/complete", {
          token: tok, run_id: "run-route-clean", transition_id: `clean-n${node}`, choice: completeChoice,
        }, tok);
        expect(completed.status).toBe(200);
        table.push({ node, kind: chosen.body.endless.node.kind, battle: null, verified: "noncombat" });
      }
    }
    const final = (await state(env, "run-route-clean", tok)).body.endless;
    expect(table.length).toBe(5);
    expect(final.cycle).toBe(2);
    expect(final.node_index).toBe(0);
    expect(final.best_node).toBe(5);
    expect(final.completed_nodes).toBe(5);
    expect(final.battle_wins).toBeGreaterThanOrEqual(1);
    const abandoned = queryTestDb<{ n: number }>(
      env,
      "SELECT COUNT(*) AS n FROM game_battles WHERE run_id = 'run-route-clean' AND status = 'abandoned'",
    )[0];
    expect(Number(abandoned?.n || 0)).toBe(0);
    
  }, 60000);
});
