import type { Env } from "../env";
import {
  applyReferralCode,
  buyProductWithZt,
  claimAllPassRewards,
  claimDailyStreak,
  claimPassTier,
  claimVipDaily,
  getMonetizationState,
  redeemPromoCode,
} from "../db/monetization";
import { paymentProduct } from "../payments/catalog";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState } from "./common";

async function authed(req: Request, env: Env, bodyToken?: unknown) {
  const url = new URL(req.url);
  const user = await gameUser(env, extractToken(req, url, bodyToken ? String(bodyToken) : ""));
  if (!user) return { ok: false as const, response: apiError(403, "unauthorized") };
  if (!allowRate(`${user.uid}:monetization`, 30, 60_000)) {
    return { ok: false as const, response: apiError(429, "rate_limited") };
  }
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) {
    return { ok: false as const, response: apiError(503, "maintenance") };
  }
  return { ok: true as const, uid: user.uid };
}

export async function handleMonetizationApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  if (!p.startsWith("/api/game/monetization/")) return null;

  if (req.method === "GET" && p === "/api/game/monetization/state") {
    const a = await authed(req, env);
    if (!a.ok) return a.response;
    return json({ ok: true, monetization: await getMonetizationState(env, a.uid) });
  }

  if (req.method !== "POST") return apiError(405, "method_not_allowed");
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const a = await authed(req, env, body.token);
  if (!a.ok) return a.response;

  if (p === "/api/game/monetization/streak/claim") {
    const res = await claimDailyStreak(env, a.uid);
    return json(res, { status: res.ok ? 200 : 400 });
  }
  if (p === "/api/game/monetization/vip/claim") {
    const res = await claimVipDaily(env, a.uid);
    return json(res, { status: res.ok ? 200 : 400 });
  }
  if (p === "/api/game/monetization/pass/claim") {
    const track = body.track === "premium" ? "premium" : "free";
    const res = await claimPassTier(env, a.uid, Number(body.tier), track);
    return json(res, { status: res.ok ? 200 : 400 });
  }
  if (p === "/api/game/monetization/pass/claim-all") {
    const res = await claimAllPassRewards(env, a.uid);
    return json(res, { status: res.ok ? 200 : 400 });
  }
  if (p === "/api/game/monetization/promo/redeem") {
    if (!allowRate(`${a.uid}:promo`, 8, 60_000)) return apiError(429, "rate_limited");
    const res = await redeemPromoCode(env, a.uid, String(body.code || ""));
    return json(res, { status: res.ok ? 200 : 400 });
  }
  if (p === "/api/game/monetization/referral/apply") {
    if (!allowRate(`${a.uid}:referral`, 6, 60_000)) return apiError(429, "rate_limited");
    const res = await applyReferralCode(env, a.uid, String(body.code || ""));
    return json(res, { status: res.ok ? 200 : 400 });
  }
  if (p === "/api/game/monetization/buy-with-zt") {
    if (!allowRate(`${a.uid}:buy_zt`, 10, 60_000)) return apiError(429, "rate_limited");
    const product = paymentProduct(String(body.sku || ""));
    if (!product || !product.ztPrice) return apiError(400, "unknown_sku");
    const res = await buyProductWithZt(env, a.uid, product);
    return json(res, { status: res.ok ? 200 : 400 });
  }

  return null;
}
