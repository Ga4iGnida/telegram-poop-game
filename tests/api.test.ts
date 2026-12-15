import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import { seedVerifiedScore } from "./helpers/verified";
import { signGameToken } from "../src/lib/token";
import { createHash, createHmac } from "node:crypto";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function call(env: TestEnv, path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`https://example.test${path}`, init), env, ctx);
}

async function token(env: TestEnv, uid = 42, un = "user", fn = "User") {
  return signGameToken({ uid, un, fn }, env.BOT_TOKEN);
}

function authed(env: TestEnv, path: string, tok: string, init: RequestInit = {}): Promise<Response> {
  return call(env, path, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${tok}` } });
}

function testCombatLog(damage: number, turns: number): Array<Record<string, number>> {
  const rows: Array<Record<string, number>> = [];
  const total = Math.max(0, Math.trunc(damage));
  const turnCap = Math.max(1, Math.trunc(turns));
  // New server validation expects the current battle's window: a real log has
  // up to 5 damage rows inside the battle turns, and never more than one per turn.
  const window = Math.min(turnCap, 5);
  const rowsNeeded = Math.max(window, Math.ceil(total / 50000));
  const count = Math.max(1, Math.min(320, turnCap, rowsNeeded));
  let left = total;
  for (let i = 0; i < count; i += 1) {
    const d = i === count - 1 ? left : Math.min(50000, Math.floor(total / count));
    rows.push({ t: i + 1, d, hp: 1, e: 1 });
    left -= d;
  }
  return rows;
}

async function post(env: TestEnv, path: string, body: unknown, tok?: string) {
  let payload = body;
  if (path === "/api/game/score" && body && typeof body === "object" && !Array.isArray(body)) {
    const row = body as Record<string, unknown>;
    const reported = Math.max(0, Math.trunc(Number(row.damage) || 0));
    if (reported > 0 && row.battle_log === undefined) {
      const battleDamage = Math.max(0, Math.trunc(Number(row.battle_damage) || reported));
      const runTurns = Math.max(1, Math.trunc(Number(row.turns) || 1));
      const battleTurns = Math.max(1, Math.trunc(Number(row.battle_turns) || runTurns));
      payload = {
        ...row,
        battle_turns: battleTurns,
        battle_damage: battleDamage,
        battle_log: testCombatLog(battleDamage, battleTurns),
      };
    }
    const scoreToken = String((payload as Record<string, unknown>).token || tok || "");
    if (scoreToken) payload = await seedVerifiedScore(env, scoreToken, payload as Record<string, unknown>);
  }
  return call(env, path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(payload),
  });
}

function unlockAct1(env: TestEnv, uid = 42): void {
  env.__db
    .prepare(
      `INSERT INTO player_meta (user_id, story_cleared_tanya) VALUES (?, 1)
       ON CONFLICT(user_id) DO UPDATE SET story_cleared_tanya = 1`,
    )
    .run(uid);
}

describe("http api", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  it("serves health and redirects", async () => {
    expect(await (await call(env, "/health")).text()).toBe("Game is running!");
    const r = await call(env, "/game?x=1");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/game/?x=1");
  });

  it("serves a guest config with the full game payload", async () => {
    const r = await call(env, "/api/game/config");
    expect(r.status).toBe(200);
    const data = await r.json() as any;
    expect(data.ok).toBe(true);
    expect(data.player.authorized).toBe(false);
    expect(data.game.hero.id).toBe("tanya");
    expect(Object.keys(data.game.cards).length).toBeGreaterThan(50);
    expect(data.raid.event_id).toBe("sonya_syphilis");
    const etag = r.headers.get("etag");
    expect(etag).toMatch(/^"cfg-sonya_syphilis-[0-9a-f]{8}"$/);
    expect(r.headers.get("cache-control")).toContain("public");
    expect(r.headers.get("vary")).toContain("Authorization");
    const cached = await call(env, "/api/game/config", { headers: { "if-none-match": etag! } });
    expect(cached.status).toBe(304);
    expect(cached.headers.get("cache-control")).toContain("public");
  });

  it("serves an authorized config with meta and participant", async () => {
    const tok = await token(env);
    const r = await authed(env, "/api/game/config", tok);
    const data = await r.json() as any;
    expect(data.player.authorized).toBe(true);
    expect(data.player.user_id).toBe(42);
    expect(data.meta.profile.user_id).toBe(42);
    expect(data.meta.cards.chair_pgvgv).toBeGreaterThanOrEqual(1);
    expect(data.raid_participant.user_id).toBe(42);
    expect(r.headers.get("cache-control")).toContain("private");
  });

  it("rejects tokens in query strings", async () => {
    const tok = await token(env);
    const query = await call(env, `/api/game/meta/state?token=${encodeURIComponent(tok)}`);
    expect(query.status).toBe(403);
    const header = await authed(env, "/api/game/meta/state", tok);
    expect(header.status).toBe(200);
  });

  it("accepts CSP and product analytics events without auth", async () => {
    const csp = await post(env, "/api/game/csp-report", {
      "csp-report": { "violated-directive": "script-src", "blocked-uri": "inline" },
    });
    expect(csp.status).toBe(204);
    const analytics = await post(env, "/api/game/analytics", { event: "app_open", props: { guest: false } });
    expect(analytics.status).toBe(204);
    const ignored = await post(env, "/api/game/analytics", { event: "not_allowed" });
    expect(ignored.status).toBe(204);
  });

  it("serves leaderboards", async () => {
    const r = await call(env, "/api/game/leaderboard");
    const data = await r.json() as any;
    expect(data.ok).toBe(true);
    expect(Array.isArray(data.leaderboard)).toBe(true);
    expect(data.raid.event_id).toBe("sonya_syphilis");
  });

  it("submits a story run and awards meta progress", async () => {
    const tok = await token(env);
    const r = await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 500, stage: 1, won: true, turns: 12, damage: 900, run_id: "run-1",
    });
    expect(r.status).toBe(200);
    const data = await r.json() as any;
    expect(data.stats.best_score).toBe(500);
    expect(data.stats.wins_count).toBe(0);
    expect(data.meta_rewards).toBeTruthy();
    const meta = await (await authed(env, "/api/game/meta/state", tok)).json() as any;
    expect(meta.profile.xp).toBeGreaterThan(0);
    expect(meta.profile.tugriki).toBeGreaterThan(0);
    expect(meta.profile.stats.story_wins || 0).toBe(0);
    // The same run_id must not bump the counters twice.
    const again = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 500, stage: 1, won: true, turns: 12, damage: 900, run_id: "run-1",
    })).json() as any;
    expect(again.stats.total_runs).toBe(1);
    expect(again.stats.wins_count).toBe(0);
  });

  it("keeps damage after a per-battle progress post", async () => {
    const tok = await token(env);
    const progress = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 100, stage: 1, won: false, turns: 10, damage: 400, run_id: "run-progress",
      battle_won: true, enemy_kind: "creep",
    })).json() as any;
    expect(progress.stats.total_runs).toBe(1);
    expect(progress.stats.wins_count).toBe(0);
    expect(progress.stats.total_damage).toBe(400);
    const allyMeta = await (await authed(env, "/api/game/meta/state", tok)).json() as any;
    expect(allyMeta.allies.liza.xp).toBe(15);
    // The fixture skips the stage-1 boss post: only a boss clear advances max_stage now.
    env.__db.prepare("UPDATE game_scores SET max_stage = 1 WHERE user_id = 42").run();

    const finish = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 900, stage: 2, won: true, turns: 20, damage: 900, run_id: "run-progress",
    })).json() as any;
    expect(finish.stats.best_score).toBe(900);
    expect(finish.stats.wins_count).toBe(0);
    expect(finish.stats.total_runs).toBe(1);
    expect(finish.stats.total_damage).toBe(900);
    const meta = await (await authed(env, "/api/game/meta/state", tok)).json() as any;
    expect(meta.profile.stats.score_run_damage).toBe(900);
    expect(meta.profile.stats.story_wins || 0).toBe(0);
    expect(meta.profile.xp).toBeGreaterThan(0);
    expect(meta.profile.tugriki).toBeGreaterThan(0);
    expect(meta.achievements.find((a: any) => a.id === "ach_story_clear").progress).toBe(0);

    const retry = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 900, stage: 2, won: true, turns: 20, damage: 900, run_id: "run-progress",
    })).json() as any;
    expect(retry.stats.wins_count).toBe(0);
    expect(retry.stats.total_damage).toBe(900);
  });

  it("accepts login-widget authentication and returns game token", async () => {
    const authDate = Math.floor(Date.now() / 1000);
    const checkString = `auth_date=${authDate}\nfirst_name=Widget\nid=42\nusername=widgetuser`;
    // Test env BOT_TOKEN is "123456:TEST_TOKEN" (same as lib.test.ts)
    const secret = createHash("sha256").update("123456:TEST_TOKEN").digest();
    const hash = createHmac("sha256", secret).update(checkString).digest("hex");
    const widgetPayload = { id: "42", first_name: "Widget", username: "widgetuser", auth_date: String(authDate), hash };
    const r = await call(env, "/api/game/auth/login-widget", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: widgetPayload }),
    });
    expect(r.status).toBe(200);
    const data = await r.json() as any;
    expect(data.ok).toBe(true);
    expect(data.token).toBeTruthy();
    expect(data.token).toMatch(/^\w+\.\w{32}$/);
  });

  it("rejects login-widget with invalid HMAC", async () => {
    const authDate = Math.floor(Date.now() / 1000);
    // Wrong hash вЂ” should be rejected regardless of token used
    const widgetPayload = { id: "42", first_name: "Faker", auth_date: String(authDate), hash: "deadbeef".repeat(8) };
    const r = await call(env, "/api/game/auth/login-widget", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: widgetPayload }),
    });
    expect(r.status).toBe(403);
    const data = await r.json() as any;
    expect(data.error).toBe("unauthorized");
  });

  it("reports the deployed game version", async () => {
    const r = await call(env, "/api/game/version");
    expect(r.status).toBe(200);
    expect((await r.json() as any).version).toBe("dev");
  });

  it("saves and clears a run, and saves a deck", async () => {
    const tok = await token(env);
    const save = await post(env, "/api/game/save", { token: tok, save: { stage: 2, hp: 30 } });
    expect((await save.json() as any).ok).toBe(true);
    const cfg = await (await authed(env, "/api/game/config", tok)).json() as any;
    expect(cfg.saved_run.stage).toBe(2);
    const clear = await post(env, "/api/game/save", { token: tok, clear: true });
    expect((await clear.json() as any).cleared).toBe(true);
    await authed(env, "/api/game/meta/state", tok);
    const lockedDeck = await post(env, "/api/game/deck", { token: tok, deck: { cards: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "tarelochnitsa"] } });
    expect(lockedDeck.status).toBe(403);
    env.__db.prepare("UPDATE player_meta SET stats = '{\"act5_cleared\":true}' WHERE user_id = 42").run();
    const deck = await post(env, "/api/game/deck", { token: tok, deck: { cards: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "tarelochnitsa"] } });
    expect((await deck.json() as any).ok).toBe(true);
    const deckTooSmall = await post(env, "/api/game/deck", { token: tok, deck: { cards: [] } });
    expect(deckTooSmall.status).toBe(400);
  });

  it("serves meta state and daily shop", async () => {
    const tok = await token(env);
    const meta = await (await authed(env, "/api/game/meta/state", tok)).json() as any;
    expect(meta.ok).toBe(true);
    expect(meta.profile.user_id).toBe(42);
    expect(meta.daily_shop.slots.length).toBeGreaterThan(0);
    const buy = await post(env, "/api/game/shop/daily/buy", { token: tok, slot: 0 });
    const bought = await buy.json() as any;
    expect([200, 400]).toContain(buy.status);
    expect(bought.ok === true || bought.error).toBeTruthy();
  });

  it("serves raid state and syncs damage", async () => {
    const tok = await token(env);
    unlockAct1(env);
    const state = await (await authed(env, "/api/game/raid/state", tok)).json() as any;
    expect(state.raid.event_id).toBe("sonya_syphilis");
    expect(state.participant.user_id).toBe(42);
    // Unverified sync (no game_battles row) must not add world raid damage.
    const unverified = await post(env, "/api/game/raid/sync", {
      token: tok, event_id: "sonya_syphilis", run_damage: 1000, run_id: "raid-unverified", kents_killed: 1, run_finished: false,
    });
    expect(unverified.status).toBe(200);
    const unverifiedData = await unverified.json() as any;
    expect(unverifiedData.delta).toBe(0);
    expect(unverifiedData.verified).toBe(false);
    expect(unverifiedData.raid.current_hp).toBe(5_000_000);

    // Verified sync (with game_battles row) applies damage.
    env.__db.prepare(
      "INSERT INTO game_battles (user_id, battle_id, run_id, mode, stage, difficulty, hero, rng_seed, setup_json, state_version, snapshot_json, status, winner, damage, turns) VALUES (?, ?, ?, 'raid', 1, 0, 'tanya', 0, '{}', 1, '{}', 'finished', 'hero', ?, 1)",
    ).run(42, "b-raid-1", "raid-1", 1000);
    const sync = await post(env, "/api/game/raid/sync", {
      token: tok, event_id: "sonya_syphilis", run_damage: 1000, run_id: "raid-1", battle_id: "b-raid-1", kents_killed: 1, run_finished: false,
    });
    expect(sync.status).toBe(200);
    const data = await sync.json() as any;
    expect(data.delta).toBe(1000);
    expect(data.verified).toBe(true);
    expect(data.raid.current_hp).toBe(4_999_000);
    expect(data.participant.verification_status).toBe("unverified");
    // Lowering the cumulative damage within the same run must not add damage.
    const lower = await (await post(env, "/api/game/raid/sync", {
      token: tok, event_id: "sonya_syphilis", run_damage: 999, run_id: "raid-1", kents_killed: 1, run_finished: false,
    })).json() as any;
    expect(lower.delta).toBe(0);
    expect(lower.raid.current_hp).toBe(4_999_000);
  });

  it("rejects unauthorized score posts", async () => {
    const r = await post(env, "/api/game/score", { token: "bad", score: 1 });
    expect(r.status).toBe(403);
  });

  it("keeps hot authenticated endpoints under the D1 free 50-query budget", async () => {
    const e = createTestEnv();
    const tok = await token(e);
    const beforeConfig = e.__queries();
    const cfg = await authed(e, "/api/game/config", tok);
    expect(cfg.status).toBe(200);
    const configQueries = e.__queries() - beforeConfig;
    expect(configQueries, `config used ${configQueries} queries`).toBeLessThan(50);

    const scoreBody = await seedVerifiedScore(e, tok, {
      token: tok, score: 100, stage: 1, won: true, turns: 5, damage: 100, run_id: "q-1",
    });
    const beforeScore = e.__queries();
    await call(e, "/api/game/score", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(scoreBody),
    });
    const scoreQueries = e.__queries() - beforeScore;
    expect(scoreQueries, `score used ${scoreQueries} queries`).toBeLessThan(50);

    const beforeRaid = e.__queries();
    unlockAct1(e);
    await post(e, "/api/game/raid/sync", { token: tok, run_damage: 500, run_id: "r-1", kents_killed: 1 });
    const raidQueries = e.__queries() - beforeRaid;
    expect(raidQueries, `raid sync used ${raidQueries} queries`).toBeLessThan(50);

    const beforeShop = e.__queries();
    await post(e, "/api/game/shop/case/open", { token: tok, banner_id: "standard" });
    const shopQueries = e.__queries() - beforeShop;
    expect(shopQueries, `case open used ${shopQueries} queries`).toBeLessThan(50);
  });

  it("clamps locked hardmode difficulty and rejects invalid decks", async () => {
    const e = createTestEnv();
    const tok = await token(e, 999);
    const sc = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 1000, stage: 1, won: true, turns: 30, damage: 1000, difficulty: 10, run_id: "locked-hardmode",
    })).json() as any;
    expect(sc.ok).toBe(true);
    expect(sc.stats.best_score).toBe(1000);

    e.__db.prepare("UPDATE player_meta SET stats = '{\"act5_cleared\":true}' WHERE user_id = 999").run();
    const badDeck = await post(e, "/api/game/deck", {
      token: tok,
      deck: { cards: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tyson_bez_skidki", "tyson_bez_skidki"] },
    });
    expect(badDeck.status).toBe(400);
  });

  it("requires run_id on score posts", async () => {
    const e = createTestEnv();
    const tok = await token(e);
    const r = await post(e, "/api/game/score", { token: tok, mode: "story", score: 100, stage: 1, won: true, turns: 5, damage: 100 });
    expect(r.status).toBe(400);
    expect((await r.json() as any).error).toBe("bad_run_id");
    expect(Number(queryTestDb<{ n: number }>(e, "SELECT COUNT(*) AS n FROM game_scores")[0].n)).toBe(0);
  });

  it("blocks skipped story stages and caps implausible endless waves", async () => {
    const e = createTestEnv();
    const tok = await token(e);
    const skipped = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 999999, stage: 12, won: true, turns: 30, damage: 60000, run_id: "skip-12",
    })).json() as any;
    expect(skipped.stats.best_score).toBe(0);
    expect(skipped.meta_rewards).toBeFalsy();
    expect(skipped.stats.max_stage || 0).toBeLessThan(8);

    const endless = await (await post(e, "/api/game/score", {
      token: tok, mode: "endless", score: 999999, endless_wave: 9999, won: true, battle_won: true,
      turns: 30, damage: 100, run_id: "wave-9999",
    })).json() as any;
    expect(endless.stats.best_score).toBeLessThanOrEqual(5000);
    expect(endless.meta_rewards.gained_xp).toBeLessThan(1000);
    const meta = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    expect(meta.profile.stats.max_endless_wave).toBe(1);
  });

  it("opens only the Act II entrance after Act I, not the final stage", async () => {
    const e = createTestEnv();
    const uid = 83;
    const tok = await token(e, uid);
    unlockAct1(e, uid);
    // Act I is cleared: max_stage 8 is the prerequisite for the stage-9 entrance.
    e.__db
      .prepare("INSERT INTO game_scores (user_id, max_stage) VALUES (?, 8) ON CONFLICT(user_id) DO UPDATE SET max_stage = 8")
      .run(uid);
    const score = (body: Record<string, unknown>) => post(e, "/api/game/score", { token: tok, mode: "story", turns: 30, ...body });

    const skipped = await (await score({ score: 5000, stage: 12, won: true, damage: 5000, run_id: "act1-skip-12" })).json() as any;
    expect(skipped.stats.best_score).toBe(0);
    expect(skipped.stats.wins_count).toBe(0);
    expect(skipped.meta_rewards).toBeFalsy();

    const act2 = await (await score({ score: 100, stage: 9, won: false, battle_won: true, enemy_kind: "creep", damage: 100, run_id: "act1-entrance-9" })).json() as any;
    // A creep does not clear the stage; the entrance still records Act II points.
    expect(act2.stats.max_stage).toBe(8);
    expect(act2.stats.act2_best_score).toBe(100);
    expect(act2.meta_rewards).toBeTruthy();
  });

  it("blocks campaign progression without a verified combat replay", async () => {
    const e = createTestEnv();
    const tok = await token(e, 79);
    const score = (body: Record<string, unknown>) => post(e, "/api/game/score", { token: tok, mode: "story", turns: 10, ...body });

    const skipped = await (await score({ score: 500, stage: 2, won: true, damage: 500, run_id: "gate-skip" })).json() as any;
    expect(skipped.stats.best_score).toBe(0);
    expect(skipped.stats.wins_count).toBe(0);
    expect(skipped.stats.max_stage || 0).toBe(0);
    expect(skipped.meta_rewards).toBeFalsy();
    const meta = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    expect(meta.profile.stats.story_wins || 0).toBe(0);

    const first = await (await score({ score: 100, stage: 1, won: false, battle_won: true, enemy_kind: "boss", __serverEnemyKind: "creep", damage: 100, run_id: "gate-1" })).json() as any;
    expect(first.stats.best_score).toBe(100);
    expect(first.stats.max_stage).toBe(0); // trusted creep win does not advance the campaign

    const second = await (await score({ score: 200, stage: 2, won: true, damage: 200, run_id: "gate-2" })).json() as any;
    expect(second.stats.best_score).toBe(100);
    expect(second.stats.max_stage).toBe(0);
    expect(second.stats.wins_count).toBe(0);
  });

  it("does not pay win rewards for a replayed or already-won run", async () => {
    const e = createTestEnv();
    const tok = await token(e, 71);
    const metaUrl = "/api/game/meta/state";
    const score = (body: Record<string, unknown>) => post(e, "/api/game/score", { token: tok, mode: "story", turns: 10, ...body });

    // Stage 1 "wins" are battle results: the first pays the stage reward, later ones repeat.
    await score({ score: 100, stage: 1, won: true, damage: 300, run_id: "win-a" });
    await score({ score: 100, stage: 1, won: true, damage: 300, run_id: "win-b" });
    const before = await (await authed(e, metaUrl, tok)).json() as any;
    expect(before.profile.stats.story_wins || 0).toBe(0);

    // A then B then A again must not pay the win a second time.
    const replay = await (await score({ score: 100, stage: 1, won: true, damage: 300, run_id: "win-a" })).json() as any;
    expect(replay.stats.wins_count).toBe(0);
    const afterReplay = await (await authed(e, metaUrl, tok)).json() as any;
    expect(afterReplay.profile.stats.story_wins || 0).toBe(0);
    expect(afterReplay.profile.tugriki).toBe(before.profile.tugriki);

    // Extra damage on an already-paid run pays at most a small repeat reward.
    await (await score({ score: 100, stage: 1, won: true, damage: 301, run_id: "win-b" })).json();
    const afterBump = await (await authed(e, metaUrl, tok)).json() as any;
    expect(afterBump.profile.stats.story_wins || 0).toBe(0);
    expect(afterBump.profile.tugriki - before.profile.tugriki).toBeLessThanOrEqual(10);
  });

  it("caps repeated stage-1 story wins to battle rewards without story wins", async () => {
    const e = createTestEnv();
    const tok = await token(e, 80);
    const score = (runId: string) => post(e, "/api/game/score", {
      token: tok, mode: "story", score: 500, stage: 1, won: true, battle_won: true, enemy_kind: "boss", __serverEnemyKind: "creep",
      turns: 10, damage: 500, run_id: runId,
    });

    const first = await (await score("stage1-a")).json() as any;
    const second = await (await score("stage1-b")).json() as any;
    const third = await (await score("stage1-c")).json() as any;
    expect(first.meta_rewards.gained_tugriki).toBeGreaterThanOrEqual(10);
    expect(second.meta_rewards.gained_tugriki).toBeLessThan(first.meta_rewards.gained_tugriki / 3);
    expect(third.meta_rewards.gained_tugriki).toBeLessThanOrEqual(second.meta_rewards.gained_tugriki);

    const meta = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    expect(meta.profile.stats.story_wins || 0).toBe(0);
    expect(meta.profile.tugriki).toBeLessThan(100);
    expect(third.stats.max_stage).toBe(0);
    expect(third.stats.wins_count).toBe(0);
    // A forged `enemy_kind: "boss"` must not close a case file or open Act II.
    expect(meta.profile.stats.story_stage_clears || {}).toEqual({});
    expect(meta.profile.stats.story_cases_closed || 0).toBe(0);
    expect(Boolean(meta.profile.story_cleared_tanya)).toBe(false);
  });

  it("does not count zero-damage battle posts as combat progress", async () => {
    const e = createTestEnv();
    const tok = await token(e, 84);
    const before = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    const res = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 0, stage: 1, won: false, battle_won: true,
      enemy_kind: "creep", turns: 10, damage: 0, synergies_triggered: 20, summons_spawned: 10,
      run_id: "zero-combat",
    })).json() as any;
    expect(res.meta_rewards).toBeFalsy();
    const after = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    expect(after.profile.stats.synergies_triggered || 0).toBe(before.profile.stats.synergies_triggered || 0);
    expect(after.profile.stats.summons_spawned || 0).toBe(before.profile.stats.summons_spawned || 0);
    expect(after.profile.stats.total_damage || 0).toBe(before.profile.stats.total_damage || 0);
  });

  it("caps story damage by the stage enemy HP budget", async () => {
    const e = createTestEnv();
    const tok = await token(e, 87);
    const res = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 5000, stage: 1, won: false,
      battle_won: true, enemy_kind: "boss", turns: 20, damage: 5000,
      battle_damage: 1000, run_id: "hp-budget-1",
    })).json() as any;
    expect(res.meta_rewards).toBeTruthy();
    expect(res.stats.total_damage).toBeGreaterThan(0);
    expect(res.stats.total_damage).toBeLessThan(5000);
  });

  it("withholds meta rewards when a damage post omits the combat log", async () => {
    const e = createTestEnv();
    const tok = await token(e, 86);
    const body = {
      token: tok, mode: "story", score: 100, stage: 1, won: false,
      battle_won: true, enemy_kind: "creep", turns: 10, damage: 100,
    };
    // Bypass the test helper: this is the legacy/forged shape without battle_log.
    const noLog = await (await call(e, "/api/game/score", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, run_id: "no-log-1" }),
    })).json() as any;
    expect(noLog.meta_rewards).toBeFalsy();

    const withLog = await (await post(e, "/api/game/score", {
      ...body, run_id: "no-log-2",
    })).json() as any;
    expect(withLog.meta_rewards).toBeTruthy();
  });

  it("stores a consistent battle log and rejects a forged one", async () => {
    const e = createTestEnv();
    const tok = await token(e, 85);
    const score = (body: Record<string, unknown>) => post(e, "/api/game/score", { token: tok, mode: "story", stage: 1, turns: 10, ...body });

    const ok = await (await score({
      score: 100, won: false, battle_won: true, enemy_kind: "creep", damage: 100,
      battle_damage: 100, battle_turns: 1, battle_log: [{ t: 1, d: 100, hp: 80, e: 3 }], run_id: "log-ok",
    })).json() as any;
    expect(ok.meta_rewards).toBeTruthy();
    expect(Number(queryTestDb<{ n: number }>(e, "SELECT COUNT(*) AS n FROM game_battle_logs")[0].n)).toBe(1);

    const bad = await (await score({
      score: 100, won: false, battle_won: true, enemy_kind: "creep", damage: 100,
      battle_damage: 100, battle_turns: 1, battle_log: [{ t: 1, d: 50, hp: 80, e: 3 }],
      run_id: "log-bad", __unverified: true,
    })).json() as any;
    expect(bad.meta_rewards).toBeFalsy();
    expect(Number(queryTestDb<{ n: number }>(e, "SELECT COUNT(*) AS n FROM game_battle_logs")[0].n)).toBe(1);
  });

  it("counts synergies and summons from battle-log counters and ignores body values", async () => {
    const e = createTestEnv();
    const tok = await token(e, 88);
    const res = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 100, stage: 1, won: false, battle_won: true,
      enemy_kind: "creep", turns: 10, damage: 100, battle_damage: 100, battle_turns: 2,
      battle_log: [
        { t: 1, d: 60, hp: 80, e: 3, s: 2, u: 1, k: 0 },
        { t: 2, d: 40, hp: 70, e: 3, s: 1, u: 1, k: 0 },
      ],
      synergies_triggered: 20, summons_spawned: 10, run_id: "log-counters",
    })).json() as any;
    expect(res.meta_rewards).toBeTruthy();
    const meta = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    const ach = (id: string) => meta.achievements.find((a: any) => a.id === id);
    expect(ach("ach_synergy_100").progress).toBe(0);
    expect(ach("ach_summons_150").progress).toBe(0);
    const stored = JSON.parse(String(queryTestDb<{ log_json: string }>(
      e, "SELECT log_json FROM game_battle_logs WHERE user_id=?", 88,
    )[0].log_json));
    expect(stored[0].s).toBe(2);
    expect(stored[0].u).toBe(1);
    expect(stored[1].s).toBe(1);
  });

  it("keeps legacy logs working but does not grow combat achievements from body counters", async () => {
    const e = createTestEnv();
    const uid = 89;
    const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    e.__db
      .prepare("INSERT INTO player_meta (user_id, stats) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET stats = excluded.stats")
      .run(uid, JSON.stringify({ daily_quests: { date: day, quests: [
        { id: "dq_synergy", metric: "synergies", title: "syn", goal: 25, reward: 90, progress: 0, claimed: false },
        { id: "dq_summon", metric: "summons", title: "sum", goal: 25, reward: 90, progress: 0, claimed: false },
        { id: "dq_dmg", metric: "damage", title: "dmg", goal: 1500, reward: 110, progress: 0, claimed: false },
      ] } }));
    const tok = await token(e, uid);
    const res = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 100, stage: 1, won: false, battle_won: true,
      enemy_kind: "creep", turns: 10, damage: 100, battle_damage: 100, battle_turns: 1,
      battle_log: [{ t: 1, d: 100, hp: 80, e: 3 }],
      synergies_triggered: 999, summons_spawned: 999, run_id: "legacy-log",
    })).json() as any;
    // The legacy post still pays run rewards and advances daily quests (capped body path).
    expect(res.meta_rewards).toBeTruthy();
    const meta = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    const dq = meta.daily_quests.quests;
    expect(dq.find((q: any) => q.id === "dq_synergy").progress).toBe(0);
    expect(dq.find((q: any) => q.id === "dq_summon").progress).toBe(0);
    const ach = (id: string) => meta.achievements.find((a: any) => a.id === id);
    expect(ach("ach_synergy_100").progress).toBe(0);
    expect(ach("ach_summons_150").progress).toBe(0);
  });

  it("serializes two different concurrent runs without losing rewards", async () => {
    const e = createTestEnv();
    const seqTok = await token(e, 97);
    const parTok = await token(e, 98);
    const body = (tok: string, runId: string) => ({
      token: tok, mode: "story", score: 100, stage: 1, won: false, battle_won: true,
      enemy_kind: "creep", turns: 10, damage: 100, run_id: runId,
    });
    await post(e, "/api/game/score", body(seqTok, "seq-a"));
    await post(e, "/api/game/score", body(seqTok, "seq-b"));
    await Promise.all([
      post(e, "/api/game/score", body(parTok, "par-a")),
      post(e, "/api/game/score", body(parTok, "par-b")),
    ]);
    const seqMeta = await (await authed(e, "/api/game/meta/state", seqTok)).json() as any;
    const parMeta = await (await authed(e, "/api/game/meta/state", parTok)).json() as any;
    expect(parMeta.profile.tugriki).toBe(seqMeta.profile.tugriki);
    expect(parMeta.profile.stats.total_damage).toBe(seqMeta.profile.stats.total_damage);
    expect(queryTestDb<{ n: number }>(e, "SELECT COUNT(*) AS n FROM game_run_receipts WHERE user_id = 98")[0].n).toBe(2);
    expect(queryTestDb<{ n: number }>(e, "SELECT COUNT(*) AS n FROM game_run_locks WHERE user_id = 98")[0].n).toBe(0);
  });

  it("serializes identical concurrent score posts to one reward", async () => {
    const e = createTestEnv();
    const singleTok = await token(e, 95);
    const doubleTok = await token(e, 96);
    const body = (tok: string) => ({
      token: tok, mode: "story", score: 300, stage: 1, won: false, battle_won: true,
      enemy_kind: "creep", turns: 10, damage: 300, run_id: "race-same",
    });
    const single = await post(e, "/api/game/score", body(singleTok));
    expect(single.status).toBe(200);
    const [a, b] = await Promise.all([
      post(e, "/api/game/score", body(doubleTok)),
      post(e, "/api/game/score", body(doubleTok)),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const singleMeta = await (await authed(e, "/api/game/meta/state", singleTok)).json() as any;
    const doubleMeta = await (await authed(e, "/api/game/meta/state", doubleTok)).json() as any;
    expect(doubleMeta.profile.tugriki).toBe(singleMeta.profile.tugriki);
    expect(doubleMeta.profile.stats.total_damage).toBe(singleMeta.profile.stats.total_damage);
    expect(queryTestDb<{ n: number }>(
      e, "SELECT COUNT(*) AS n FROM game_run_receipts WHERE user_id = 96 AND run_id = 'race-same'",
    )[0].n).toBe(1);
    expect(queryTestDb<{ n: number }>(
      e, "SELECT COUNT(*) AS n FROM game_run_locks WHERE user_id = 96",
    )[0].n).toBe(0);
  });

  it("rejects battle logs with out-of-range or over-budget combat counters", async () => {
    const e = createTestEnv();
    const score = (body: Record<string, unknown>) =>
      post(e, "/api/game/score", {
        mode: "story", score: 100, stage: 1, won: false, battle_won: true,
        enemy_kind: "creep", damage: 100, battle_damage: 100, ...body,
      });
    const perRow = await (await score({
      token: await token(e, 90), turns: 10, battle_turns: 1, __unverified: true,
      battle_log: [{ t: 1, d: 100, hp: 80, e: 3, s: 21, u: 1, k: 0 }], run_id: "log-s21",
    })).json() as any;
    expect(perRow.meta_rewards).toBeFalsy();

    const overBudget = await (await score({
      token: await token(e, 91), turns: 2, battle_turns: 2, __unverified: true,
      battle_log: [
        { t: 1, d: 50, hp: 80, e: 3, s: 0, u: 3, k: 0 },
        { t: 2, d: 50, hp: 80, e: 3, s: 0, u: 2, k: 0 },
      ], run_id: "log-over",
    })).json() as any;
    expect(overBudget.meta_rewards).toBeFalsy();

    expect(Number(queryTestDb<{ n: number }>(
      e, "SELECT COUNT(*) AS n FROM game_battle_logs WHERE user_id IN (90, 91)",
    )[0].n)).toBe(0);
    for (const uid of [90, 91]) {
      const meta = await (await authed(e, "/api/game/meta/state", await token(e, uid))).json() as any;
      const ach = (id: string) => meta.achievements.find((a: any) => a.id === id);
      expect(ach("ach_synergy_100").progress).toBe(0);
      expect(ach("ach_summons_150").progress).toBe(0);
    }
  });

  it("pays nothing for impossible-speed story clears", async () => {
    const e = createTestEnv();
    const tok = await token(e, 72);
    const res = await (await post(e, "/api/game/score", {
      token: tok, mode: "story", score: 5000, stage: 12, won: true, turns: 10, damage: 5000, run_id: "speed-1",
    })).json() as any;
    expect(res.stats.best_score).toBe(0);
    expect(res.meta_rewards?.gained_tugriki ?? 0).toBe(0);
    const meta = await (await authed(e, "/api/game/meta/state", tok)).json() as any;
    expect(meta.profile.stats.story_wins ?? 0).toBe(0);
    expect(meta.profile.stats.act2_cleared).toBeUndefined();
  });

  it("ranks by best score per act and never lowers an act score", async () => {
    const e = createTestEnv();
    const uid = 81;
    e.__db
      .prepare(
        `INSERT INTO player_meta (user_id, story_cleared_tanya, stats) VALUES (?, 1, ?)
         ON CONFLICT(user_id) DO UPDATE SET story_cleared_tanya = 1, stats = excluded.stats`,
      )
      .run(uid, JSON.stringify({ hardmode_best_tier: 3, story_cleared_tanya: 1 }));
    // Act I clear also means stage 8 was reached; the gate still requires that progress.
    e.__db.prepare("INSERT INTO game_scores (user_id, max_stage) VALUES (?, 8) ON CONFLICT(user_id) DO UPDATE SET max_stage = 8").run(uid);
    const tok = await token(e, uid);
    const score = (body: Record<string, unknown>) => post(e, "/api/game/score", { token: tok, mode: "story", turns: 10, ...body });

    const act1 = await (await score({
      score: 1000, act_score: 1000, act: 1, stage: 8, won: false, damage: 1000, difficulty: 2, run_id: "act1-run",
    })).json() as any;
    // Both score and raw act_score get the x1.6 hardmode multiplier.
    expect(act1.stats.act1_best_score).toBe(1600);
    expect(act1.stats.act1_best_difficulty).toBe(2);
    expect(act1.stats.leaderboard_score).toBe(1600);

    const act2 = await (await score({
      score: 600, act_score: 600, act: 2, stage: 9, won: false, damage: 600, difficulty: 4, run_id: "act2-run",
    })).json() as any;
    expect(act2.stats.act1_best_score).toBe(1600);
    expect(act2.stats.act2_best_score).toBe(1320); // 600 * 2.2
    expect(act2.stats.act2_best_difficulty).toBe(4);
    expect(act2.stats.leaderboard_score).toBe(2920);
    // best_score keeps the legacy max-run value (Act I 1600 beats Act II 1320).
    expect(act2.stats.best_score).toBe(1600);

    // Old clients send no act_score: it falls back to the already-scaled score, not scaled twice.
    e.__db
      .prepare(
        `INSERT INTO player_meta (user_id, story_cleared_tanya, stats) VALUES (?, 1, ?)
         ON CONFLICT(user_id) DO UPDATE SET story_cleared_tanya = 1, stats = excluded.stats`,
      )
      .run(82, JSON.stringify({ hardmode_best_tier: 3, story_cleared_tanya: 1 }));
    const noActScore = await (await post(e, "/api/game/score", {
      token: await token(e, 82), mode: "story", score: 100, stage: 1, turns: 10, damage: 100, difficulty: 2, run_id: "no-act-score",
    })).json() as any;
    expect(noActScore.stats.act1_best_score).toBe(160);
    expect(noActScore.stats.leaderboard_score).toBe(160);

    // A forged act_score is clamped to the raw score (100) before the x1.6 multiplier.
    const forged = await (await post(e, "/api/game/score", {
      token: await token(e, 82), mode: "story", score: 100, act_score: 5000, stage: 1, turns: 10, damage: 100, difficulty: 2, run_id: "forged-act-score",
    })).json() as any;
    expect(forged.stats.act1_best_score).toBe(160);
    expect(forged.stats.leaderboard_score).toBe(160);

    // A bigger legacy best_score (hardmode total) must not outrank the act sum.
    e.__db
      .prepare(
        `INSERT INTO game_scores (user_id, username, display_name, best_score, act1_best_score, act2_best_score)
         VALUES (?, '', 'Hardmode', 1700, 800, 400)`,
      )
      .run(99);

    // Lower and equal replays keep the stored Act II best and difficulty.
    const lower = await (await score({
      score: 600, act_score: 500, act: 2, stage: 9, won: false, damage: 600, difficulty: 4, run_id: "act2-run",
    })).json() as any;
    expect(lower.stats.act2_best_score).toBe(1320);
    expect(lower.stats.leaderboard_score).toBe(2920);
    const equal = await (await score({
      score: 600, act_score: 600, act: 2, stage: 9, won: false, damage: 600, difficulty: 4, run_id: "act2-run-b",
    })).json() as any;
    expect(equal.stats.act2_best_score).toBe(1320);
    expect(equal.stats.act2_best_difficulty).toBe(4);
    expect(equal.stats.best_score).toBe(1600);

    const lb = await (await call(e, "/api/game/leaderboard", { headers: { authorization: `Bearer ${tok}` } })).json() as any;
    const row = lb.leaderboard.find((r: any) => r.user_id === uid);
    expect(row.act1_best_score).toBe(1600);
    expect(row.act2_best_score).toBe(1320);
    expect(row.leaderboard_score).toBe(2920);
    expect(row.act1_best_difficulty).toBe(2);
    expect(row.act2_best_difficulty).toBe(4);
    expect(lb.leaderboard[0].user_id).toBe(uid);
    expect(lb.player_rank).toBe(1);
  });

  it("accepts a Bearer token on the leaderboard", async () => {
    const e = createTestEnv();
    const tok = await token(e, 73);
    await post(e, "/api/game/score", { token: tok, mode: "story", score: 123, stage: 1, turns: 5, damage: 50, run_id: "lb-1" });
    const withHeader = await call(e, "/api/game/leaderboard", { headers: { authorization: `Bearer ${tok}` } });
    expect((await withHeader.json() as any).player_rank).toBe(1);
    const noToken = await call(e, "/api/game/leaderboard");
    expect((await noToken.json() as any).player_rank).toBeNull();
  });

  it("requires Ruslan to be the active hero for an extra legendary", async () => {
    const e = createTestEnv();
    const tok = await token(e, 74);
    e.__db
      .prepare(
        `INSERT INTO player_meta (user_id, unlocked_heroes, active_hero) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET unlocked_heroes = excluded.unlocked_heroes, active_hero = excluded.active_hero`,
      )
      .run(74, JSON.stringify(["tanya", "ruslan"]), "tanya");
    e.__db.prepare("UPDATE player_meta SET stats = '{\"act5_cleared\":true}' WHERE user_id = ?").run(74);
    const insertCard = e.__db.prepare("INSERT INTO player_cards (user_id, card_id, level) VALUES (?, ?, 1)");
    insertCard.run(74, "leg_biysk_queen");
    insertCard.run(74, "leg_venereal_storm");
    const deck = {
      cards: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "tarelochnitsa"],
      legendary: "leg_biysk_queen",
      extraLegendary: "leg_venereal_storm",
    };
    expect((await post(e, "/api/game/deck", { token: tok, deck })).status).toBe(400);
    e.__db.prepare("UPDATE player_meta SET active_hero = 'ruslan' WHERE user_id = ?").run(74);
    expect((await post(e, "/api/game/deck", { token: tok, deck })).status).toBe(200);
  });

  it("caps repeated max-damage raid runs and keeps a plausible run intact", async () => {
    const e = createTestEnv();
    unlockAct1(e, 75);
    const tok = await token(e, 75);
    const raid = (body: Record<string, unknown>) =>
      post(e, "/api/game/raid/sync", { token: tok, event_id: "sonya_syphilis", ...body });

    const insertBattle = e.__db.prepare(
      "INSERT INTO game_battles (user_id, battle_id, run_id, mode, stage, difficulty, hero, rng_seed, setup_json, state_version, snapshot_json, status, winner, damage, turns) VALUES (?, ?, ?, 'raid', 1, 0, 'tanya', 0, '{}', 1, '{}', 'finished', 'hero', ?, 1)",
    );
    insertBattle.run(75, "b-farm-1", "farm-1", 5_000_000);
    insertBattle.run(75, "b-farm-2", "farm-2", 5_000_000);
    const first = await (await raid({ run_damage: 5_000_000, run_id: "farm-1", battle_id: "b-farm-1" })).json() as any;
    const second = await (await raid({ run_damage: 5_000_000, run_id: "farm-2", battle_id: "b-farm-2" })).json() as any;
    expect(first.delta).toBeGreaterThan(0);
    expect(first.delta).toBeLessThan(250_000);
    expect(second.delta).toBeLessThan(250_000);
    expect(first.raid.current_hp - second.raid.current_hp).toBe(second.delta);
    expect(second.meta_rewards).toBeNull();

    unlockAct1(e, 76);
    const tok2 = await token(e, 76);
    insertBattle.run(76, "b-normal-1", "normal-1", 10_000);
    const normal = await (await post(e, "/api/game/raid/sync", {
      token: tok2, event_id: "sonya_syphilis", run_damage: 10_000, run_id: "normal-1", battle_id: "b-normal-1",
    })).json() as any;
    expect(normal.delta).toBe(10_000);
  });

  it("locks raid mutations until Act I is cleared and requires a run_id", async () => {
    const e = createTestEnv();
    const tok = await token(e, 77);
    const locked = await post(e, "/api/game/raid/sync", { token: tok, run_damage: 100, run_id: "locked-1" });
    expect(locked.status).toBe(403);
    expect((await locked.json() as any).error).toBe("act1_locked");
    expect((await post(e, "/api/game/raid/solo/start", { token: tok })).status).toBe(403);
    expect((await post(e, "/api/game/raid/hit", { token: tok, dmg: 10 })).status).toBe(403);

    unlockAct1(e, 77);
    const noRun = await post(e, "/api/game/raid/sync", { token: tok, run_damage: 100 });
    expect(noRun.status).toBe(400);
    expect((await noRun.json() as any).error).toBe("bad_run_id");
    expect((await post(e, "/api/game/raid/sync", { token: tok, run_damage: 100, run_id: "locked-1" })).status).toBe(200);
  });

  it("accepts a Bearer token on raid sync", async () => {
    const e = createTestEnv();
    unlockAct1(e, 78);
    const tok = await token(e, 78);
    e.__db.prepare(
      "INSERT INTO game_battles (user_id, battle_id, run_id, mode, stage, difficulty, hero, rng_seed, setup_json, state_version, snapshot_json, status, winner, damage, turns) VALUES (?, ?, ?, 'raid', 1, 0, 'tanya', 0, '{}', 1, '{}', 'finished', 'hero', ?, 1)",
    ).run(78, "b-bearer-1", "bearer-1", 500);
    const r = await post(e, "/api/game/raid/sync", { event_id: "sonya_syphilis", run_damage: 500, run_id: "bearer-1", battle_id: "b-bearer-1" }, tok);
    expect(r.status).toBe(200);
    expect((await r.json() as any).delta).toBe(500);
  });

  it("does not pay solo ally XP from client checkpoints without a replay", async () => {
    const e = createTestEnv();
    unlockAct1(e, 79);
    const tok = await token(e, 79);
    const start = await post(e, "/api/game/raid/solo/start", { token: tok, event_id: "sonya_syphilis" });
    expect(start.status).toBe(200);

    const progress = (body: Record<string, unknown>) =>
      post(e, "/api/game/raid/solo/progress", { token: tok, event_id: "sonya_syphilis", ...body });

    const hpOnly = await (await progress({
      kents_killed: 0, phase_index: 0, boss_hp: 400, battle_won: true, enemy_kind: "boss",
    })).json() as any;
    expect(hpOnly.ally_rewards).toBeNull();

    const firstKent = await (await progress({
      kents_killed: 1, phase_index: 0, boss_hp: null, battle_won: true, enemy_kind: "creep",
    })).json() as any;
    expect(firstKent.ally_rewards).toBeNull();
    expect(firstKent.reward_blocked).toBe("unverified");
    // A kent checkpoint sends null: the server keeps the last stored (clamped) boss HP.
    expect(firstKent.run.run_state.boss_hp).toBe(900);

    const replayKent = await (await progress({
      kents_killed: 1, phase_index: 0, boss_hp: null, battle_won: true, enemy_kind: "creep",
    })).json() as any;
    expect(replayKent.ally_rewards).toBeNull();

    const stale = await (await progress({
      kents_killed: 0, phase_index: 0, boss_hp: 300, battle_won: true, enemy_kind: "creep",
    })).json() as any;
    expect(stale.run.run_state.kents_killed).toBe(1);
    expect(stale.ally_rewards).toBeNull();

    const bossHpChunk = await (await progress({
      kents_killed: 1, phase_index: 1, boss_hp: 300, battle_won: true, enemy_kind: "boss",
    })).json() as any;
    expect(bossHpChunk.ally_rewards).toBeNull();
    expect(bossHpChunk.reward_blocked).toBe("unverified");

    const nextChunk = await (await progress({
      kents_killed: 1, phase_index: 1, boss_hp: 200, battle_won: true, enemy_kind: "boss",
    })).json() as any;
    expect(nextChunk.ally_rewards).toBeNull();

    const finalState = await (await progress({
      kents_killed: 4, phase_index: 5, boss_hp: 0, battle_won: true, enemy_kind: "boss",
    })).json() as any;
    expect(finalState.run.run_state.phase_index).toBe(5);
    const finish = await (await post(e, "/api/game/raid/solo/finish", {
      token: tok, event_id: "sonya_syphilis", won: true, damage: 999999,
    })).json() as any;
    expect(finish.rewards).toBeNull();
    expect(finish.verification).toBe("provisional");
    expect(finish.verified).toBe(false);
    expect(finish.reward_blocked).toBe("unverified");
  });
});

describe("case purchase HTTP ledger", () => {
  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  function setCaseMeta(uid: number, tugriki: number): void {
    env.__db.prepare(
      `INSERT INTO player_meta (user_id, tugriki, stats) VALUES (?, ?, '{}')
       ON CONFLICT(user_id) DO UPDATE SET tugriki = excluded.tugriki, stats = excluded.stats`,
    ).run(uid, tugriki);
  }

  function cards(uid: number): number {
    return Number(queryTestDb<{ c: number }>(env, "SELECT COUNT(*) AS c FROM player_cards WHERE user_id = ?", uid)[0]?.c || 0);
  }

  function balance(uid: number): number {
    return Number(queryTestDb<{ t: number }>(env, "SELECT tugriki AS t FROM player_meta WHERE user_id = ?", uid)[0]?.t || 0);
  }

  it("replays one purchase_id without a second debit or grant", async () => {
    const uid = 710;
    const tok = await token(env, uid);
    setCaseMeta(uid, 5000);
    const purchaseId = "case-http-idem-0001";

    const first = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", count: 1, purchase_id: purchaseId,
    }, tok);
    expect(first.status).toBe(200);
    const firstBody = await first.json() as any;
    expect(firstBody.ok).toBe(true);
    expect(firstBody.purchase_id).toBe(purchaseId);
    const afterFirst = { balance: balance(uid), cards: cards(uid), rewards: firstBody.rewards };

    const second = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", count: 5, purchase_id: purchaseId,
    }, tok);
    expect(second.status).toBe(200);
    const secondBody = await second.json() as any;
    expect(secondBody.purchase_id).toBe(purchaseId);
    expect(secondBody.rewards).toEqual(afterFirst.rewards);
    expect(balance(uid)).toBe(afterFirst.balance);
    expect(cards(uid)).toBe(afterFirst.cards);
  });

  it("recovers after a simulated worker batch failure with the same id", async () => {
    const uid = 711;
    const tok = await token(env, uid);
    setCaseMeta(uid, 5000);
    const purchaseId = "case-http-recovery-0001";
    env.__db.exec(
      "CREATE TRIGGER fail_case_http_debit BEFORE UPDATE OF tugriki ON player_meta BEGIN SELECT RAISE(ABORT, 'boom'); END",
    );

    const failed = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", purchase_id: purchaseId,
    }, tok);
    expect(failed.status).toBe(400);
    expect(balance(uid)).toBe(5000);

    env.__db.exec("DROP TRIGGER fail_case_http_debit");
    const recovered = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", purchase_id: purchaseId,
    }, tok);
    expect(recovered.status).toBe(200);
    expect((await recovered.json() as any).ok).toBe(true);
    expect(balance(uid)).toBeLessThan(5000);
  });

  it("allows only one of two concurrent requests with the same id", async () => {
    const uid = 712;
    const tok = await token(env, uid);
    setCaseMeta(uid, 5000);
    const purchaseId = "case-http-concurrent-0001";

    const [a, b] = await Promise.all([
      post(env, "/api/game/shop/case/open", { token: tok, banner_id: "standard", purchase_id: purchaseId }, tok),
      post(env, "/api/game/shop/case/open", { token: tok, banner_id: "standard", purchase_id: purchaseId }, tok),
    ]);
    const bodies = [await a.json() as any, await b.json() as any];
    expect(bodies.filter((x) => x.ok === true).length).toBeGreaterThanOrEqual(1);
    if (bodies.every((x) => x.ok === true)) expect(bodies[1].rewards).toEqual(bodies[0].rewards);
    expect(balance(uid)).toBeLessThan(5000);
    expect(queryTestDb<{ c: number }>(
      env, "SELECT COUNT(*) AS c FROM game_shop_purchases WHERE user_id = ? AND purchase_id = ?", uid, purchaseId,
    )[0].c).toBe(1);
  });

  it("does not debit a second different purchase when the balance is exhausted", async () => {
    const uid = 715;
    const tok = await token(env, uid);
    setCaseMeta(uid, 150);

    const first = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", purchase_id: "case-http-different-0001",
    }, tok);
    expect(first.status).toBe(200);
    const remaining = balance(uid);
    expect(remaining).toBeLessThan(120);

    const second = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", purchase_id: "case-http-different-0002",
    }, tok);
    expect(second.status).toBe(400);
    expect(balance(uid)).toBe(remaining);
  });

  it("does not spend paid currency on a random case", async () => {
    const uid = 713;
    const tok = await token(env, uid);
    setCaseMeta(uid, 1000);
    env.__db.prepare("UPDATE player_meta SET tugriki_paid = 1000 WHERE user_id = ?").run(uid);

    const res = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", purchase_id: "case-http-paid-0001",
    }, tok);
    expect(res.status).toBe(400);
    expect(balance(uid)).toBe(1000);
    expect(cards(uid)).toBe(0);
  });

  it("ignores client price/reward fields and rejects a purchase-id collision", async () => {
    const uid = 714;
    const tok = await token(env, uid);
    setCaseMeta(uid, 5000);

    const tampered = await post(env, "/api/game/shop/case/open", {
      token: tok,
      banner_id: "standard",
      purchase_id: "case-http-tamper-0001",
      price: 0,
      rewards: [{ card_id: "definitely_not_a_card", rarity: "legendary" }],
    }, tok);
    expect(tampered.status).toBe(200);
    const body = await tampered.json() as any;
    expect(body.price).toBeGreaterThan(0);
    expect(body.rewards).not.toEqual([{ card_id: "definitely_not_a_card", rarity: "legendary" }]);

    env.__db.prepare(
      `INSERT INTO game_shop_purchases
         (user_id, purchase_id, kind, ref, day_key, status, paid, price, result_json)
       VALUES (?, ?, 'daily_card', 'x', '', 'completed', 1, 1, '{}')`,
    ).run(uid, "case-http-collision-0001");
    const collision = await post(env, "/api/game/shop/case/open", {
      token: tok, banner_id: "standard", purchase_id: "case-http-collision-0001",
    }, tok);
    expect(collision.status).toBe(400);
    expect((await collision.json() as any).error).toBe("purchase_id_conflict");
  });
});


