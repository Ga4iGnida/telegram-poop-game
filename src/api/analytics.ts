import type { Env } from "../env";
import { ANALYTICS_EVENTS, analyticsDay, getAnalyticsReport, getTodayAnalytics, recordAnalyticsEvent } from "../db/analytics";
import { isAdmin } from "../db/settings";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser } from "./common";

// Client analytics ingestion, the today widget and the admin report.

export async function handleCspReport(req: Request, env: Env): Promise<Response> {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  if (!allowRate(`csp:${ip}`, 30, 60_000)) return new Response(null, { status: 204 });
  const parsed = await readJson<Record<string, unknown>>(req, 8192);
  if (parsed.ok) {
    const report = (parsed.data["csp-report"] || parsed.data) as Record<string, unknown>;
    console.warn("csp-report", JSON.stringify(report).slice(0, 1500));
  }
  return new Response(null, { status: 204 });
}

const ANALYTICS_PROPS_MAX_BYTES = 2048;

export async function handleAnalytics(req: Request, env: Env): Promise<Response> {
  // uid comes from the signed game token only: never trust a body uid.
  const user = await gameUser(env, extractToken(req, new URL(req.url)));
  const rateKey = user ? `analytics:u:${user.uid}` : `analytics:ip:${req.headers.get("cf-connecting-ip") || "local"}`;
  if (!allowRate(rateKey, 60, 60_000)) return new Response(null, { status: 204 });
  const parsed = await readJson<Record<string, unknown>>(req, 4096);
  if (!parsed.ok) return new Response(null, { status: 204 });
  const event = String(parsed.data.event || "");
  if (!ANALYTICS_EVENTS.has(event)) return new Response(null, { status: 204 });
  let propsJson = "";
  const props = parsed.data.props;
  if (props !== undefined && props !== null) {
    if (typeof props !== "object" || Array.isArray(props)) return new Response(null, { status: 204 });
    propsJson = JSON.stringify(props);
    if (new TextEncoder().encode(propsJson).length > ANALYTICS_PROPS_MAX_BYTES) return apiError(413, "props_too_large");
  }
  await recordAnalyticsEvent(env, event, user ? user.uid : null, propsJson);
  return new Response(null, { status: 204 });
}

export async function handleAnalyticsToday(req: Request, env: Env): Promise<Response> {
  const user = await gameUser(env, extractToken(req, new URL(req.url)));
  if (!user) return apiError(403, "unauthorized");
  if (!allowRate(`analytics:today:${user.uid}`, 30, 60_000)) return apiError(429, "rate_limited");
  return json({
    ok: true,
    day: analyticsDay(),
    timezone: "UTC+7",
    events: await getTodayAnalytics(env, user.uid),
  });
}

export async function handleAdminAnalytics(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const user = await gameUser(env, extractToken(req, url));
  if (!user) return apiError(403, "unauthorized");
  // Owner check is ID-based (ADMIN_ID / saved admin_data), same as the rest of the game.
  if (!(await isAdmin(env, user.uid))) return apiError(403, "forbidden");
  if (!allowRate(`analytics:admin:${user.uid}`, 30, 60_000)) return apiError(429, "rate_limited");
  return json({ ok: true, ...(await getAnalyticsReport(env, url.searchParams.get("days"))) });
}
