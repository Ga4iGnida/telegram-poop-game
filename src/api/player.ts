import type { Env } from "../env";
import { all } from "../db/client";
import { getOrCreateMetaProfile, getPublicPlayerProfile } from "../db/meta";
import { clearGameRun, saveGameDeck, saveGameRun } from "../db/scores";
import { getPlayerCards } from "../db/shop";
import { baseGameConfig } from "../game/config";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { downloadTelegramFile, tgApi } from "../lib/telegram";
import { signGameToken } from "../lib/token";
import { verifyLoginWidget, verifyWebAppInitData } from "../lib/telegram-auth";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState, sessionPayload } from "./common";

// Player-owned data: saved run, deck, auth, public profile and avatar.

export async function handleSave(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:save`, 30, 10_000)) return apiError(429, "rate_limited");
  if (data.clear) {
    await clearGameRun(env, user.uid);
    return json({ ok: true, cleared: true });
  }
  if (!data.save || typeof data.save !== "object" || Array.isArray(data.save)) return apiError(400, "bad_save");
  const raw = JSON.stringify(data.save);
  if (new TextEncoder().encode(raw).length > 32768) return apiError(413, "save_too_large");
  await saveGameRun(env, user.uid, raw);
  return json({ ok: true });
}

export async function handleDeck(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:deck`, 20, 10_000)) return apiError(429, "rate_limited");
  const deck = data.deck;
  if (!deck || typeof deck !== "object" || Array.isArray(deck) || !Array.isArray(deck.cards)) return apiError(400, "bad_deck");
  if (deck.cards.length < 8 || deck.cards.length > 10) return apiError(400, "bad_deck_size");
  const cardsCfg = (baseGameConfig().cards || {}) as Record<string, any>;
  const [owned, prof] = await Promise.all([getPlayerCards(env, user.uid), getOrCreateMetaProfile(env, user.uid)]);
  if (!prof.stats?.act5_cleared) return apiError(403, "deckbuilder_locked");
  const counts = new Map<string, number>();
  for (const rawCid of deck.cards) {
    const cid = String(rawCid || "");
    const c = Object.hasOwn(cardsCfg, cid) ? cardsCfg[cid] : null;
    if (!c || c.rarity === "legendary") return apiError(400, "invalid_deck_card");
    if (!Object.hasOwn(owned, cid) && !c.starter) return apiError(400, "unowned_card");
    const next = (counts.get(cid) || 0) + 1;
    const maxCop = Number(c.cooldown || 0) > 0 ? 1 : 2;
    if (next > maxCop) return apiError(400, "too_many_copies");
    counts.set(cid, next);
  }
  const checkLeg = (rawLeg: unknown) => {
    if (!rawLeg) return true;
    const lid = String(rawLeg);
    const lc = Object.hasOwn(cardsCfg, lid) ? cardsCfg[lid] : null;
    return Boolean(lc && lc.rarity === "legendary" && Object.hasOwn(owned, lid));
  };
  if (!checkLeg(deck.legendary)) return apiError(400, "invalid_legendary");
  if (deck.extraLegendary) {
    if (prof.active_hero !== "ruslan") return apiError(400, "extra_legendary_locked");
    if (!checkLeg(deck.extraLegendary) || String(deck.extraLegendary) === String(deck.legendary || "")) return apiError(400, "invalid_legendary");
  }
  const raw = JSON.stringify(deck);
  if (new TextEncoder().encode(raw).length > 32768) return apiError(413, "deck_too_large");
  await saveGameDeck(env, user.uid, raw);
  return json({ ok: true });
}

export async function handleAuthTelegram(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!allowRate(`auth:${ip}`, 10, 60_000)) return apiError(429, "rate_limited");
  let tgUser = null;
  if (body.initData) tgUser = await verifyWebAppInitData(String(body.initData), env.BOT_TOKEN);
  else if (body.user) tgUser = await verifyLoginWidget(body.user, env.BOT_TOKEN);
  if (!tgUser || !tgUser.id) return apiError(403, "unauthorized");
  const uid = Number(tgUser.id);
  const un = String(tgUser.username || "");
  const fn = String(tgUser.first_name || un || `Игрок #${uid}`);
  const token = await signGameToken({ uid, un, fn }, env.BOT_TOKEN);
  return json({ ok: true, token });
}

/** Handles Telegram Login Widget authentication: accepts raw widget payload and returns a game token. */
export async function handleAuthLoginWidget(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  // Rate-limit per IP: widget logins are unauthenticated until verified.
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!allowRate(`auth:w:${ip}`, 10, 60_000)) return apiError(429, "rate_limited");
  // Widget sends either `user` (JSON object) or `initData` (query-string).
  let tgUser = null;
  if (body.initData) tgUser = await verifyWebAppInitData(String(body.initData), env.BOT_TOKEN);
  else if (body.user) tgUser = await verifyLoginWidget(body.user, env.BOT_TOKEN);
  if (!tgUser || !tgUser.id) return apiError(403, "unauthorized");
  const uid = Number(tgUser.id);
  const un = String(tgUser.username || "");
  const fn = String(tgUser.first_name || un || `Игрок #${uid}`);
  const token = await signGameToken({ uid, un, fn }, env.BOT_TOKEN);
  return json({ ok: true, token });
}

export async function handlePublicProfile(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const payload = await sessionPayload(env, extractToken(req, url));
  if (!payload) return apiError(403, "unauthorized");
  const caller = Number(payload.uid || 0) || 0;
  if (!allowRate(`${caller}:profile`, 60, 10_000)) return apiError(429, "rate_limited");
  const uid = Number(url.pathname.split("/").pop() || 0);
  if (!Number.isInteger(uid) || uid <= 0) return apiError(404, "not_found");
  const profile = await getPublicPlayerProfile(env, uid);
  if (!profile) return apiError(404, "not_found");
  return json({ ok: true, profile });
}

export async function handleAvatar(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  // Header-only on purpose: query tokens end up in logs and referrers.
  const header = req.headers.get("authorization") || "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const payload = await sessionPayload(env, token);
  if (!payload) return new Response(null, { status: 403 });
  const uid = Number(url.pathname.split("/").pop() || 0);
  if (!Number.isInteger(uid) || uid <= 0) return new Response(null, { status: 404 });
  const caller = Number(payload.uid || 0);
  if (!allowRate(`${caller}:avatar`, 30, 60_000)) return new Response(null, { status: 429 });
  if (uid !== caller) {
    const known = await all<{ user_id: number }>(
      env,
      "SELECT user_id FROM game_scores WHERE user_id = ? UNION SELECT user_id FROM player_meta WHERE user_id = ? UNION SELECT user_id FROM raid_participants WHERE user_id = ? LIMIT 1",
      uid, uid, uid,
    );
    if (!known.length) return new Response(null, { status: 404 });
  }

  let bytes: Uint8Array | null = null;
  try {
    const photos = await tgApi<any>(env, "getUserProfilePhotos", { user_id: uid, limit: 1 }, { signal: AbortSignal.timeout(5000) });
    const sizes = photos?.photos?.[0];
    if (Array.isArray(sizes) && sizes.length) {
      const fileId = sizes[sizes.length - 1].file_id;
      const file = await tgApi<any>(env, "getFile", { file_id: fileId }, { signal: AbortSignal.timeout(5000) });
      if (file?.file_path && Number(file.file_size || 0) <= 2 * 1024 * 1024) {
        bytes = await downloadTelegramFile(env, file.file_path);
      }
    }
  } catch {
    bytes = null;
  }

  if (!bytes) {
    return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  }
  // Private response: caches.default cannot store it, so no edge cache.
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, max-age=1800",
      "x-content-type-options": "nosniff",
    },
  });
}
