import type { Env } from "../env";
import { createPaymentOrder, deliverPaymentOrder, getPaymentOrder, listPaymentOrders, refundPaymentOrder } from "../db/payments";
import { getOrCreateMetaProfile } from "../db/meta";
import { hasBoughtOneTimeSku } from "../db/monetization";
import { DIRECT_CASE_PRODUCTS, paymentProduct, PAYMENT_PRODUCTS } from "../payments/catalog";
import { apiError, json, readJson, readTextLimited } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { tgApi } from "../lib/telegram";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState } from "./common";

export function paymentsEnabled(env: Env): boolean {
  return String(env.PAYMENTS_ENABLED || "").toLowerCase() === "true";
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function internalAuthorized(req: Request, env: Env, raw: string): Promise<boolean> {
  const secret = String(env.PAYMENTS_WEBHOOK_SECRET || "");
  if (!secret) return false;
  const legacy = req.headers.get("x-payments-secret") || "";
  if (legacy && safeEqual(legacy, secret)) return true;
  const timestamp = Number(req.headers.get("x-payments-timestamp") || 0);
  const signature = req.headers.get("x-payments-signature") || "";
  if (!Number.isFinite(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false;
  return safeEqual(signature, await hmacHex(secret, `${timestamp}.${raw}`));
}

async function signedBody(req: Request, env: Env): Promise<{ ok: true; body: Record<string, any> } | { ok: false; response: Response }> {
  const rawRes = await readTextLimited(req, 8192);
  if (!rawRes.ok) return rawRes;
  const raw = rawRes.text;
  if (!(await internalAuthorized(req, env, raw))) return { ok: false, response: apiError(403, "forbidden") };
  try {
    const body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, response: apiError(400, "bad_json") };
    return { ok: true, body };
  } catch {
    return { ok: false, response: apiError(400, "bad_json") };
  }
}

function publicOrder(order: Awaited<ReturnType<typeof getPaymentOrder>>): Record<string, unknown> | null {
  if (!order) return null;
  return {
    order_id: order.id,
    sku: order.sku,
    amount_xtr: order.amount_xtr,
    currency: order.currency,
    status: order.status,
    created_at: order.created_at,
    delivered_at: order.delivered_at,
  };
}

export async function handlePaymentsApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  if (!p.startsWith("/api/game/payments/")) return null;

  if (req.method === "GET" && p === "/api/game/payments/config") {
    return json({
      ok: true,
      enabled: paymentsEnabled(env),
      currency: "XTR",
      products: Object.values(PAYMENT_PRODUCTS).map((product) => ({
        sku: product.sku,
        title: product.title,
        description: product.description,
        stars: product.stars,
        // Shown by the shop and used by the bot's admin comp grant.
        tugriki: product.tugriki,
        zt_price: product.ztPrice || 0,
        category: product.category || "tugriki",
        badge: product.badge || "",
        short: product.short || product.title,
        featured: Boolean(product.featured),
        vip_days: product.vipDays || 0,
        season_premium: product.seasonPremium || null,
        one_time: Boolean(product.oneTime),
      })),
      direct_cases: Object.values(DIRECT_CASE_PRODUCTS).map((p) => ({
        sku: p.sku,
        title: p.title,
        stars: p.stars,
        free_vip_cases: p.freeVipCases || 0,
      })),
    });
  }

  if (req.method === "POST" && p === "/api/game/payments/invoice") {
    if (!paymentsEnabled(env)) return apiError(404, "payments_disabled");
    const parsed = await readJson<Record<string, any>>(req, 8192);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const user = await gameUser(env, extractToken(req, url, body.token));
    if (!user) return apiError(403, "unauthorized");
    if (!allowRate(`${user.uid}:payment_invoice`, 10, 60_000)) return apiError(429, "rate_limited");
    const maint = await maintenanceState(env);
    if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");

    const product = paymentProduct(String(body.sku || ""));
    if (!product) return apiError(400, "unknown_sku");
    if (product.oneTime && (await hasBoughtOneTimeSku(env, user.uid, product.sku))) {
      return apiError(409, "already_purchased");
    }
    if (product.cosmeticGrant && product.cosmeticGrant.id) {
      const prof = await getOrCreateMetaProfile(env, user.uid);
      if (prof.owned_cosmetics.includes(product.cosmeticGrant.id)) {
        return apiError(409, "already_owned");
      }
    }
    const order = await createPaymentOrder(env, user.uid, product.sku, product.stars);
    try {
      const link = await tgApi<string>(env, "createInvoiceLink", {
        title: product.title,
        description: product.description,
        payload: order.id,
        currency: "XTR",
        prices: [{ label: product.title, amount: product.stars }],
      });
      let dmSent = false;
      if (body.send_dm) {
        try {
          await tgApi(env, "sendInvoice", {
            chat_id: user.uid,
            title: product.title,
            description: product.description,
            payload: order.id,
            currency: "XTR",
            prices: [{ label: product.title, amount: product.stars }],
          });
          dmSent = true;
        } catch {
          dmSent = false;
        }
      }
      return json({
        ok: true,
        order_id: order.id,
        invoice_link: link,
        dm_sent: dmSent,
        amount_xtr: product.stars,
        currency: "XTR",
      });
    } catch (e) {
      console.error("create invoice:", e);
      return apiError(502, "invoice_failed");
    }
  }

  if (req.method === "GET" && p === "/api/game/payments/history") {
    const user = await gameUser(env, extractToken(req, url));
    if (!user) return apiError(403, "unauthorized");
    if (!allowRate(`${user.uid}:payment_history`, 20, 60_000)) return apiError(429, "rate_limited");
    return json({ ok: true, orders: await listPaymentOrders(env, user.uid) });
  }

  if (req.method === "GET" && p === "/api/game/payments/status") {
    const user = await gameUser(env, extractToken(req, url));
    if (!user) return apiError(403, "unauthorized");
    const order = await getPaymentOrder(env, String(url.searchParams.get("order_id") || ""));
    if (!order || Number(order.user_id) !== user.uid) return apiError(404, "order_not_found");
    return json({ ok: true, order: publicOrder(order) });
  }

  if (req.method === "POST" && p === "/api/game/payments/precheckout") {
    if (!paymentsEnabled(env)) return apiError(404, "payments_disabled");
    const parsed = await signedBody(req, env);
    if (!parsed.ok) return parsed.response;
    const order = await getPaymentOrder(env, String(parsed.body.order_id || ""));
    if (!order) return apiError(404, "order_not_found");
    const userId = Math.trunc(Number(parsed.body.user_id));
    const amount = Math.trunc(Number(parsed.body.total_amount ?? parsed.body.amount));
    const currency = String(parsed.body.currency || "XTR");
    const createdAt = Date.parse(`${String(order.created_at).replace(" ", "T")}Z`);
    if (Number.isFinite(createdAt) && Date.now() - createdAt > 24 * 3600e3) {
      return apiError(409, "order_expired");
    }
    if (Number(order.user_id) !== userId) return apiError(409, "user_mismatch");
    if (Number(order.amount_xtr) !== amount || order.currency !== currency) return apiError(409, "amount_mismatch");
    if (order.status !== "pending") return apiError(409, "order_not_pending");
    const preProduct = paymentProduct(order.sku);
    if (!preProduct) return apiError(409, "unknown_sku");
    if (preProduct.oneTime && (await hasBoughtOneTimeSku(env, userId, preProduct.sku))) {
      return apiError(409, "already_purchased");
    }
    if (preProduct.cosmeticGrant && preProduct.cosmeticGrant.id) {
      const prof = await getOrCreateMetaProfile(env, userId);
      if (prof.owned_cosmetics.includes(preProduct.cosmeticGrant.id)) {
        return apiError(409, "already_owned");
      }
    }
    return json({
      ok: true,
      order: {
        order_id: order.id,
        user_id: order.user_id,
        sku: order.sku,
        amount_xtr: order.amount_xtr,
        currency: order.currency,
        status: order.status,
      },
    });
  }

  if (req.method === "POST" && p === "/api/game/payments/internal/order") {
    if (!paymentsEnabled(env)) return apiError(404, "payments_disabled");
    const parsed = await signedBody(req, env);
    if (!parsed.ok) return parsed.response;
    const order = await getPaymentOrder(env, String(parsed.body.order_id || ""));
    if (!order) return apiError(404, "order_not_found");
    return json({ ok: true, order });
  }

  if (req.method === "POST" && p === "/api/game/payments/refund") {
    if (!paymentsEnabled(env)) return apiError(404, "payments_disabled");
    const parsed = await signedBody(req, env);
    if (!parsed.ok) return parsed.response;
    const orderId = String(parsed.body.order_id || "");
    const chargeId = String(parsed.body.telegram_payment_charge_id || parsed.body.charge_id || "");
    if (!orderId || !chargeId) return apiError(400, "bad_refund");
    const res = await refundPaymentOrder(env, { orderId, chargeId, reason: String(parsed.body.reason || "") });
    if (!res.ok) {
      const status = res.error === "order_not_found" || res.error === "unknown_sku" ? 404 : 409;
      return json({ ok: false, error: res.error }, { status });
    }
    return json({ ok: true, already: res.already, order: publicOrder(res.order) });
  }

  // Called by the bot's successful_payment handler. The bot remains the only
  // Telegram webhook owner, so there is no second webhook to conflict with.
  if (req.method === "POST" && p === "/api/game/payments/confirm") {
    if (!paymentsEnabled(env)) return apiError(404, "payments_disabled");
    const parsed = await signedBody(req, env);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    const orderId = String(body.order_id || "");
    const chargeId = String(body.telegram_payment_charge_id || body.charge_id || "");
    const amount = Math.trunc(Number(body.total_amount ?? body.amount));
    const currency = String(body.currency || "XTR");
    if (!orderId || !chargeId || !Number.isFinite(amount) || amount <= 0) return apiError(400, "bad_payment");
    const order = await getPaymentOrder(env, orderId);
    if (!order) return apiError(404, "order_not_found");
    if (body.user_id !== undefined && body.user_id !== null && Math.trunc(Number(body.user_id)) !== Number(order.user_id)) {
      return apiError(409, "user_mismatch");
    }
    const res = await deliverPaymentOrder(env, {
      orderId,
      userId: Number(order.user_id),
      chargeId,
      amount,
      currency,
    });
    if (!res.ok) {
      const status = res.error === "order_not_found" || res.error === "unknown_sku" ? 404 : 409;
      return json({ ok: false, error: res.error }, { status });
    }
    return json({ ok: true, already: res.already, order: publicOrder(res.order) });
  }

  return null;
}
