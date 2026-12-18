import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { signGameToken } from "../src/lib/token";
import { baseGameConfig } from "../src/game/config";
import { readTextLimited } from "../src/lib/http";
import { createTestEnv, type TestEnv } from "./helpers/d1";

const ROOT = process.cwd();
const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function post(env: TestEnv, path: string, body: unknown, tok: string): Promise<Response> {
  return worker.fetch(new Request(`https://example.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
    body: JSON.stringify(body),
  }), env, ctx);
}

function storySetup(): Record<string, any> {
  const creep = ((baseGameConfig().bosses as any[])[0].creeps as any[])[0];
  return {
    seed: 12345,
    hero: { id: "tanya", hp: 10, max_hp: 88, energy: 3, energy_per_turn: 3, block: 100, rage: 100 },
    boss: {
      id: creep.id, hp: creep.max_hp, max_hp: creep.max_hp, block: 0, atk: 0, stage: 1, rating: 1, is_creep: true,
      moves: creep.moves.map((m: any) => ({
        id: m.id, type: m.type, dmg: m.dmg || 0, block: m.block || 0, self_dmg: m.self_dmg || 0,
      })),
    },
    // 8-card starter deck: the server rejects anything shorter (trust.ts deck_too_small).
    deck: ["chair_pgvgv", "chair_pgvgv", "idi_v_pen", "fact", "tarelochnitsa", "steal_plates", "balms_6", "true_crime"],
    hand: ["chair_pgvgv", "chair_pgvgv"], draw_pile: [], discard_pile: [],
    card_levels: { chair_pgvgv: 1 }, items: ["bronezhilet_chopa"],
  };
}

describe("audit fixes regression tests", () => {
  let env: TestEnv;
  let tok: string;

  beforeEach(async () => {
    env = await createTestEnv();
    tok = await signGameToken({ uid: 7001, un: "auditor", fn: "Auditor" }, env.BOT_TOKEN);
  });

  it("privacy USER_TABLES covers all game tables with user_id in migrations", () => {
    const privacySrc = readFileSync(join(ROOT, "src/api/privacy.ts"), "utf8");
    const migrationsDir = join(ROOT, "migrations");
    const sqlFiles = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql"));
    const sharedBotTables = new Set(["bot_payment_inbox", "chat_members", "messages"]);
    const missing: string[] = [];

    for (const file of sqlFiles) {
      const sql = readFileSync(join(migrationsDir, file), "utf8");
      const tableMatches = sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_]+)\s*\(([\s\S]*?)\);/gi);
      for (const m of tableMatches) {
        const table = m[1];
        const body = m[2];
        if (/\buser_id\b/i.test(body) && !sharedBotTables.has(table)) {
          if (!privacySrc.includes(`"${table}"`)) missing.push(table);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("blocks story encounter replay even when body.wave_index is spoofed", async () => {
    const start1 = await (await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-slot-1", battle_id: "b-slot-1", mode: "story", stage: 1, wave_index: 0, hero_id: "tanya",
      setup: storySetup(),
    }, tok)).json() as any;
    expect(start1.ok).toBe(true);
    // Battle 1 must zero block, rage, items and restore full HP
    expect(start1.battle.snapshot.hero.block).toBe(0);
    expect(start1.battle.snapshot.hero.rage).toBe(0);
    expect(start1.battle.snapshot.hero.hp).toBe(88);
    expect(start1.battle.snapshot.items).toEqual([]);

    let ver = 0;
    let act: any = null;
    let snapshot = start1.battle.snapshot;
    // The server seed is random per battle, so play whatever is actually in hand
    // instead of a fixed script that assumes reshuffled copies of one card.
    for (let i = 0; i < 60; i += 1) {
      const next = Array.isArray(snapshot?.hand) && snapshot.hand.includes("chair_pgvgv")
        && Number(snapshot?.hero?.energy) >= 2
        ? { type: "play", card: "chair_pgvgv" }
        : { type: "end" };
      act = await (await post(env, "/api/game/battle/action", {
        token: tok, run_id: "run-slot-1", battle_id: "b-slot-1", action_id: `a-${i}`, expected_state_version: ver, action: next,
      }, tok)).json() as any;
      expect(act.ok, JSON.stringify(act)).toBe(true);
      ver = act.state_version ?? ver;
      if (act.status === "finished") break;
      snapshot = act.snapshot;
    }
    expect(act?.status).toBe("finished");

    const score1 = await (await post(env, "/api/game/score", {
      token: tok, run_id: "run-slot-1", battle_id: "b-slot-1", mode: "story", stage: 1, wave_index: 100,
    }, tok)).json() as any;
    expect(score1.ok).toBe(true);

    // Second battle for the same encounter slot must be rejected
    const start2 = await post(env, "/api/game/run/start", {
      token: tok, run_id: "run-slot-1", battle_id: "b-slot-2", mode: "story", stage: 1, wave_index: 0, hero_id: "tanya",
      setup: storySetup(),
    }, tok);
    expect(start2.status).toBe(409);
  });

  it("rejects forged 10-HP raid boss and binds raid battle_id to run_id", async () => {
    const forged = storySetup();
    forged.boss = { id: "fake_raid", hp: 10, max_hp: 10, block: 0, atk: 0, is_creep: false, moves: [{ id: "m", dmg: 0 }] };
    const badRes = await post(env, "/api/game/run/start", {
      token: tok, run_id: "raid-r1", battle_id: "raid-b1", mode: "raid", stage: 1, hero_id: "tanya", setup: forged,
    }, tok);
    expect(badRes.status).toBe(400);

    const valid = storySetup();
    valid.boss = { id: "sonya_raid", hp: 50000, max_hp: 50000, block: 0, atk: 0, is_creep: false, moves: [{ id: "m", dmg: 15 }] };
    const goodRes = await (await post(env, "/api/game/run/start", {
      token: tok, run_id: "raid-r1", battle_id: "raid-b1", mode: "raid", stage: 1, hero_id: "tanya", setup: valid,
    }, tok)).json() as any;
    expect(goodRes.ok).toBe(true);

    // Play one card to deal damage
    await post(env, "/api/game/battle/action", {
      token: tok, run_id: "raid-r1", battle_id: "raid-b1", action_id: "r-1", expected_state_version: 0,
      action: { type: "play", card: "chair_pgvgv" },
    }, tok);

    await worker.fetch(new Request("https://example.test/api/game/raid", {
      headers: { authorization: `Bearer ${tok}` },
    }), env, ctx);

    // Syncing with a different run_id must not credit damage from raid-b1
    const crossRun = await (await post(env, "/api/game/raid/sync", {
      token: tok, event_id: "sonya_syphilis", run_id: "other-run", battle_id: "raid-b1", run_damage: 9999,
    }, tok)).json() as any;
    expect(crossRun.delta || 0).toBe(0);
  });

  it("requires valid one-time flag_key on /api/game/meta/relations/event", async () => {
    const noFlag = await post(env, "/api/game/meta/relations/event", {
      token: tok, from_id: "tanya", to_id: "liza", delta: 5,
    }, tok);
    expect(noFlag.status).toBe(400);

    const first = await (await post(env, "/api/game/meta/relations/event", {
      token: tok, from_id: "tanya", to_id: "liza", delta: 1, flag_key: "matrix_choice:tanya:liza",
    }, tok)).json() as any;
    expect(first.ok).toBe(true);
    expect(first.applied).toBe(true);

    const second = await (await post(env, "/api/game/meta/relations/event", {
      token: tok, from_id: "tanya", to_id: "liza", delta: 1, flag_key: "matrix_choice:tanya:liza",
    }, tok)).json() as any;
    expect(second.ok).toBe(true);
    expect(second.applied).toBe(false);
  });

  it("readTextLimited rejects payloads exceeding maxBytes by byte length", async () => {
    const req = new Request("https://example.com/webhook", {
      method: "POST",
      body: "а".repeat(5000),
    });
    const res = await readTextLimited(req, 8192);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.response.status).toBe(413);
  });
});
