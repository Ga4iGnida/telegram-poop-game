import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { createTestEnv, type TestEnv } from "./helpers/d1";
import { signGameToken } from "../src/lib/token";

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

async function post(env: TestEnv, path: string, body: unknown, tok?: string) {
  return call(env, path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(body),
  });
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
  });

  it("serves an authorized config with meta and participant", async () => {
    const tok = await token(env);
    const r = await call(env, `/api/game/config?token=${encodeURIComponent(tok)}`);
    const data = await r.json() as any;
    expect(data.player.authorized).toBe(true);
    expect(data.player.user_id).toBe(42);
    expect(data.meta.profile.user_id).toBe(42);
    expect(data.meta.cards.chair_pgvgv).toBeGreaterThanOrEqual(1);
    expect(data.raid_participant.user_id).toBe(42);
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
      token: tok, mode: "story", score: 500, stage: 3, won: true, turns: 12, damage: 900, run_id: "run-1",
    });
    expect(r.status).toBe(200);
    const data = await r.json() as any;
    expect(data.stats.best_score).toBe(500);
    expect(data.stats.wins_count).toBe(1);
    expect(data.meta_rewards).toBeTruthy();
    const meta = await (await call(env, `/api/game/meta/state?token=${encodeURIComponent(tok)}`)).json() as any;
    expect(meta.profile.xp).toBeGreaterThan(0);
    expect(meta.profile.tugriki).toBeGreaterThan(0);
    expect(meta.profile.stats.story_wins).toBe(1);
    // The same run_id must not bump the counters twice.
    const again = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 500, stage: 3, won: true, turns: 12, damage: 900, run_id: "run-1",
    })).json() as any;
    expect(again.stats.total_runs).toBe(1);
    expect(again.stats.wins_count).toBe(1);
  });

  it("keeps wins and damage after a per-battle progress post", async () => {
    const tok = await token(env);
    const progress = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 100, stage: 1, won: false, turns: 10, damage: 400, run_id: "run-progress",
      battle_won: true, enemy_kind: "creep",
    })).json() as any;
    expect(progress.stats.total_runs).toBe(1);
    expect(progress.stats.wins_count).toBe(0);
    expect(progress.stats.total_damage).toBe(400);
    const allyMeta = await (await call(env, `/api/game/meta/state?token=${encodeURIComponent(tok)}`)).json() as any;
    expect(allyMeta.allies.liza.xp).toBe(5);

    const finish = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 900, stage: 3, won: true, turns: 20, damage: 900, run_id: "run-progress",
    })).json() as any;
    expect(finish.stats.best_score).toBe(900);
    expect(finish.stats.wins_count).toBe(1);
    expect(finish.stats.total_runs).toBe(1);
    expect(finish.stats.total_damage).toBe(900);
    const meta = await (await call(env, `/api/game/meta/state?token=${encodeURIComponent(tok)}`)).json() as any;
    expect(meta.profile.stats.score_run_damage).toBe(900);
    expect(meta.profile.stats.story_wins).toBe(1);
    expect(meta.profile.xp).toBeGreaterThan(0);
    expect(meta.profile.tugriki).toBeGreaterThan(0);
    expect(meta.achievements.find((a: any) => a.id === "ach_story_clear").progress).toBe(1);

    const retry = await (await post(env, "/api/game/score", {
      token: tok, mode: "story", score: 900, stage: 3, won: true, turns: 20, damage: 900, run_id: "run-progress",
    })).json() as any;
    expect(retry.stats.wins_count).toBe(1);
    expect(retry.stats.total_damage).toBe(900);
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
    const cfg = await (await call(env, `/api/game/config?token=${encodeURIComponent(tok)}`)).json() as any;
    expect(cfg.saved_run.stage).toBe(2);
    const clear = await post(env, "/api/game/save", { token: tok, clear: true });
    expect((await clear.json() as any).cleared).toBe(true);
    const deck = await post(env, "/api/game/deck", { token: tok, deck: { cards: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tarelochnitsa", "tarelochnitsa"] } });
    expect((await deck.json() as any).ok).toBe(true);
    const deckTooSmall = await post(env, "/api/game/deck", { token: tok, deck: { cards: [] } });
    expect(deckTooSmall.status).toBe(400);
  });

  it("serves meta state and daily shop", async () => {
    const tok = await token(env);
    const meta = await (await call(env, `/api/game/meta/state?token=${encodeURIComponent(tok)}`)).json() as any;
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
    const state = await (await call(env, `/api/game/raid/state?token=${encodeURIComponent(tok)}`)).json() as any;
    expect(state.raid.event_id).toBe("sonya_syphilis");
    expect(state.participant.user_id).toBe(42);
    const sync = await post(env, "/api/game/raid/sync", {
      token: tok, event_id: "sonya_syphilis", run_damage: 1000, run_id: "raid-1", kents_killed: 1, run_finished: false,
    });
    expect(sync.status).toBe(200);
    const data = await sync.json() as any;
    expect(data.delta).toBe(1000);
    expect(data.raid.current_hp).toBe(4_999_000);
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
    const cfg = await call(e, `/api/game/config?token=${encodeURIComponent(tok)}`);
    expect(cfg.status).toBe(200);
    const configQueries = e.__queries() - beforeConfig;
    expect(configQueries, `config used ${configQueries} queries`).toBeLessThan(50);

    const beforeScore = e.__queries();
    await post(e, "/api/game/score", { token: tok, score: 100, stage: 1, won: true, turns: 5, damage: 100, run_id: "q-1" });
    const scoreQueries = e.__queries() - beforeScore;
    expect(scoreQueries, `score used ${scoreQueries} queries`).toBeLessThan(50);

    const beforeRaid = e.__queries();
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
      token: tok, mode: "story", score: 1000, stage: 12, won: true, turns: 30, damage: 1000, difficulty: 10,
    })).json() as any;
    expect(sc.ok).toBe(true);
    expect(sc.stats.best_score).toBe(1000);

    const badDeck = await post(e, "/api/game/deck", {
      token: tok,
      deck: { cards: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "idi_v_pen", "fact", "fact", "tyson_bez_skidki", "tyson_bez_skidki"] },
    });
    expect(badDeck.status).toBe(400);
  });
});


