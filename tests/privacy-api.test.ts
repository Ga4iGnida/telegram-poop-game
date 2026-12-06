import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { signGameToken } from "../src/lib/token";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

async function call(env: TestEnv, path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`https://example.test${path}`, init), env, ctx);
}

describe("privacy export and deletion", () => {
  it("exports game rows and deletes only that user's data", async () => {
    const env = createTestEnv();
    const tok = await signGameToken({ uid: 601, un: "u", fn: "U" }, env.BOT_TOKEN);
    const other = await signGameToken({ uid: 602, un: "o", fn: "O" }, env.BOT_TOKEN);
    env.__db.prepare("INSERT INTO player_meta (user_id, tugriki) VALUES (601, 77), (602, 88)").run();
    env.__db.prepare("INSERT INTO player_cards (user_id, card_id, level) VALUES (601, 'chair_pgvgv', 2), (602, 'chair_pgvgv', 1)").run();
    env.__db.prepare("INSERT INTO game_scores (user_id, best_score) VALUES (601, 500), (602, 600)").run();

    const exported = await (await call(env, "/api/game/privacy/export", {
      headers: { authorization: `Bearer ${tok}` },
    })).json() as any;
    expect(exported.ok).toBe(true);
    expect(exported.tables.player_meta).toHaveLength(1);
    expect(exported.tables.player_meta[0].tugriki).toBe(77);
    expect(exported.tables.player_cards[0].card_id).toBe("chair_pgvgv");

    const wrong = await call(env, "/api/game/privacy/delete", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({ confirm: "delete" }),
    });
    expect(wrong.status).toBe(400);

    const deleted = await call(env, "/api/game/privacy/delete", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tok}` },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    expect(deleted.status).toBe(200);
    expect(queryTestDb(env, "SELECT user_id FROM player_meta WHERE user_id = 601")).toHaveLength(0);
    expect(queryTestDb(env, "SELECT user_id FROM player_cards WHERE user_id = 601")).toHaveLength(0);
    expect(queryTestDb(env, "SELECT user_id FROM game_scores WHERE user_id = 601")).toHaveLength(0);
    // A different user's data is untouched.
    expect(queryTestDb(env, "SELECT user_id FROM player_meta WHERE user_id = 602")).toHaveLength(1);
    const otherState = await call(env, "/api/game/meta/state", {
      headers: { authorization: `Bearer ${other}` },
    });
    expect(otherState.status).toBe(200);
  });
});
