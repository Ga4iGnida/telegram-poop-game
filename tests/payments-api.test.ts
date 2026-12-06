import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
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

async function post(env: TestEnv, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return call(env, path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function balance(env: TestEnv, uid: number): number {
  return Number(queryTestDb<{ tugriki: number }>(env, "SELECT tugriki FROM player_meta WHERE user_id = ?", uid)[0]?.tugriki ?? 0);
}

describe("Telegram Stars payments", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to disabled", async () => {
    const env = createTestEnv();
    const tok = await signGameToken({ uid: 501, un: "u", fn: "U" }, env.BOT_TOKEN);
    const res = await post(env, "/api/game/payments/invoice", { token: tok, sku: "tugriki_1500" });
    expect(res.status).toBe(404);
    const config = await call(env, "/api/game/payments/config");
    expect((await config.json() as any).enabled).toBe(false);
  });

  it("validates a signed internal pre-checkout and refund", async () => {
    const env = createTestEnv({ PAYMENTS_ENABLED: "true", PAYMENTS_WEBHOOK_SECRET: "test-secret" });
    const tok = await signGameToken({ uid: 503, un: "u", fn: "U" }, env.BOT_TOKEN);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, result: "https://t.me/$signed" }), {
      headers: { "content-type": "application/json" },
    })));
    const invoice = await (await post(env, "/api/game/payments/invoice", { token: tok, sku: "tugriki_1500" })).json() as any;
    const signed = (body: any) => {
      const raw = JSON.stringify(body);
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = createHmac("sha256", "test-secret").update(`${timestamp}.${raw}`).digest("hex");
      return { raw, headers: { "content-type": "application/json", "x-payments-timestamp": String(timestamp), "x-payments-signature": signature } };
    };
    const pre = signed({ order_id: invoice.order_id, user_id: 503, total_amount: 30, currency: "XTR" });
    const preRes = await call(env, "/api/game/payments/precheckout", { method: "POST", headers: pre.headers, body: pre.raw });
    expect(preRes.status).toBe(200);

    const confirm = signed({ order_id: invoice.order_id, telegram_payment_charge_id: "charge-signed", total_amount: 30, currency: "XTR" });
    const confirmRes = await call(env, "/api/game/payments/confirm", { method: "POST", headers: confirm.headers, body: confirm.raw });
    expect(confirmRes.status).toBe(200);
    expect(balance(env, 503)).toBe(1500);

    // Stars currency is not spendable on random rewards.
    const caseTry = await post(env, "/api/game/shop/case/open", { token: tok, banner_id: "event_banner" });
    expect((await caseTry.json() as any).ok).toBe(false);
    expect(balance(env, 503)).toBe(1500);

    // Purchased currency cannot buy an irreversible hero entitlement. This is
    // what prevents a Stars refund from leaving a free permanent unlock.
    const hero = await post(env, "/api/game/meta/hero/unlock", { token: tok, hero_id: "ruslan" });
    expect((await hero.json() as any).ok).toBe(false);
    expect(balance(env, 503)).toBe(1500);
    let heroes = queryTestDb<{ unlocked_heroes: string }>(env, "SELECT unlocked_heroes FROM player_meta WHERE user_id = 503")[0];
    expect(heroes?.unlocked_heroes).not.toContain("ruslan");

    // Earned currency can still buy the same entitlement. Refund must only
    // consume unspent purchased Stars currency, never the earned-funded hero.
    env.__db.prepare("UPDATE player_meta SET tugriki = tugriki + 1200 WHERE user_id = 503").run();
    const heroEarned = await post(env, "/api/game/meta/hero/unlock", { token: tok, hero_id: "ruslan" });
    expect((await heroEarned.json() as any).ok).toBe(true);
    heroes = queryTestDb<{ unlocked_heroes: string }>(env, "SELECT unlocked_heroes FROM player_meta WHERE user_id = 503")[0];
    expect(heroes?.unlocked_heroes).toContain("ruslan");
    expect(balance(env, 503)).toBe(1500);

    const refund = signed({ order_id: invoice.order_id, telegram_payment_charge_id: "charge-signed" });
    const refundRes = await call(env, "/api/game/payments/refund", { method: "POST", headers: refund.headers, body: refund.raw });
    expect(refundRes.status).toBe(200);
    expect(balance(env, 503)).toBe(0);
    expect(queryTestDb<{ unlocked_heroes: string }>(env, "SELECT unlocked_heroes FROM player_meta WHERE user_id = 503")[0]?.unlocked_heroes).toContain("ruslan");
  });

  it("creates an invoice and delivers exactly once", async () => {
    const env = createTestEnv({ PAYMENTS_ENABLED: "true", PAYMENTS_WEBHOOK_SECRET: "test-secret" });
    const tok = await signGameToken({ uid: 502, un: "u", fn: "U" }, env.BOT_TOKEN);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, result: "https://t.me/$test-invoice" }), {
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const invoice = await (await post(env, "/api/game/payments/invoice", { token: tok, sku: "tugriki_1500" })).json() as any;
    expect(invoice.ok).toBe(true);
    expect(invoice.invoice_link).toBe("https://t.me/$test-invoice");
    expect(invoice.amount_xtr).toBe(30);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const order = queryTestDb<{ status: string; sku: string }>(env, "SELECT status, sku FROM game_payment_orders WHERE id = ?", invoice.order_id)[0];
    expect(order).toEqual({ status: "pending", sku: "tugriki_1500" });

    const wrongSecret = await post(env, "/api/game/payments/confirm", {
      order_id: invoice.order_id,
      telegram_payment_charge_id: "charge-1",
      total_amount: 30,
      currency: "XTR",
    }, { "x-payments-secret": "wrong" });
    expect(wrongSecret.status).toBe(403);

    const wrongAmount = await post(env, "/api/game/payments/confirm", {
      order_id: invoice.order_id,
      telegram_payment_charge_id: "charge-1",
      total_amount: 1,
      currency: "XTR",
    }, { "x-payments-secret": "test-secret" });
    expect(wrongAmount.status).toBe(409);
    expect(balance(env, 502)).toBe(0);

    const paid = await (await post(env, "/api/game/payments/confirm", {
      order_id: invoice.order_id,
      telegram_payment_charge_id: "charge-1",
      total_amount: 30,
      currency: "XTR",
    }, { "x-payments-secret": "test-secret" })).json() as any;
    expect(paid.ok).toBe(true);
    expect(paid.order.status).toBe("delivered");
    expect(balance(env, 502)).toBe(1500);

    const retry = await (await post(env, "/api/game/payments/confirm", {
      order_id: invoice.order_id,
      telegram_payment_charge_id: "charge-1",
      total_amount: 30,
      currency: "XTR",
    }, { "x-payments-secret": "test-secret" })).json() as any;
    expect(retry.already).toBe(true);
    expect(balance(env, 502)).toBe(1500);
  });
});
