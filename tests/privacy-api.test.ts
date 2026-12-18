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
    env.__db.prepare("INSERT INTO game_payment_orders (id, user_id, sku, amount_xtr, status, charge_id) VALUES ('order-601', 601, 'tugriki_100', 30, 'delivered', 'chg-601'), ('order-602', 602, 'tugriki_100', 30, 'delivered', 'chg-602')").run();

    const exported = await (await call(env, "/api/game/privacy/export", {
      headers: { authorization: `Bearer ${tok}` },
    })).json() as any;
    expect(exported.ok).toBe(true);
    expect(exported.tables.player_meta).toHaveLength(1);
    expect(exported.tables.player_meta[0].tugriki).toBe(77);
    expect(exported.tables.player_cards[0].card_id).toBe("chair_pgvgv");
    // Payment ledger rows are part of the user's data export.
    expect(exported.tables.game_payment_orders).toHaveLength(1);
    expect(exported.tables.game_payment_orders[0].id).toBe("order-601");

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
    // The financial ledger row survives, anonymized: the personal identifier is gone,
    // the accounting record (order id, amount, charge id) is kept.
    const retained = queryTestDb<{ user_id: number; amount_xtr: number; charge_id: string }>(
      env,
      "SELECT user_id, amount_xtr, charge_id FROM game_payment_orders WHERE id = 'order-601'",
    );
    expect(retained).toHaveLength(1);
    expect(retained[0].user_id).toBe(0);
    expect(retained[0].amount_xtr).toBe(30);
    expect(retained[0].charge_id).toBe("chg-601");
    // A different user's data is untouched.
    expect(queryTestDb(env, "SELECT user_id FROM player_meta WHERE user_id = 602")).toHaveLength(1);
    expect(queryTestDb(env, "SELECT user_id FROM game_payment_orders WHERE id = 'order-602'")[0].user_id).toBe(602);
    const otherState = await call(env, "/api/game/meta/state", {
      headers: { authorization: `Bearer ${other}` },
    });
    expect(otherState.status).toBe(200);
  });
});
