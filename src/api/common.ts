import type { Env } from "../env";
import { apiError, json, safeInt } from "../lib/http";
import { tokenUserId, verifyGameToken } from "../lib/token";
import { getAdminData, getGameOverrides, isAdmin } from "../db/settings";
import { getActiveEventId } from "../db/raid";
import { adminSettingsFromOverrides } from "../game/config";
import { baseGameConfig } from "../game/config";

export interface GameUser {
  uid: number;
  username: string;
  displayName: string;
  payload: Record<string, unknown>;
}

export interface MaintenanceState {
  active: boolean;
  frozen: boolean;
  settings: Record<string, any>;
  overrides: Record<string, any>;
}

export function extractToken(req: Request, _url: URL, bodyToken?: unknown): string {
  const fromBody = typeof bodyToken === "string" ? bodyToken.trim() : "";
  if (fromBody) return fromBody;
  const header = req.headers.get("authorization") || "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  // Tokens in query strings leak into access logs and Referer headers.
  return "";
}

export async function sessionPayload(
  env: Env,
  token: string,
): Promise<Record<string, unknown> | null> {
  const payload = await verifyGameToken(token, env.BOT_TOKEN);
  // Only the classic {uid,un,fn} token authenticates a player. Narrow tokens
  // (e.g. a combat ticket) must never be accepted as a session token.
  if (!payload || !tokenUserId(payload) || payload.typ) return null;
  return payload;
}

export async function gameUser(env: Env, token: string): Promise<GameUser | null> {
  const payload = await sessionPayload(env, token);
  if (!payload) return null;
  const uid = tokenUserId(payload) as number;
  return {
    uid,
    username: String(payload.un || ""),
    displayName: String(payload.fn || "Игрок"),
    payload,
  };
}

export async function requireGameUser(
  env: Env,
  req: Request,
  url: URL,
  bodyToken?: unknown,
): Promise<GameUser | Response> {
  const user = await gameUser(env, extractToken(req, url, bodyToken));
  return user || apiError(403, "unauthorized");
}

export async function maintenanceState(env: Env, overrides?: Record<string, any>): Promise<MaintenanceState> {
  const ov = overrides || (await getGameOverrides(env));
  const settings = adminSettingsFromOverrides(ov);
  return {
    active: Boolean(settings.maintenance),
    frozen: Boolean(settings.freeze_leaderboard),
    settings,
    overrides: ov,
  };
}

export async function hasMaintenanceAccess(
  env: Env,
  state: MaintenanceState,
  uid: number,
  username: string,
): Promise<boolean> {
  if (await isAdmin(env, uid)) return true;
  const testers = state.settings.maintenance_testers || [];
  const un = String(username || "").toLowerCase();
  return testers.some((t: any) => (t.uid && Number(t.uid) === uid) || (t.username && String(t.username).toLowerCase() === un));
}

export function raidEventIds(): string[] {
  const cfg = baseGameConfig();
  return (cfg.raid_events || []).map((e: any) => String(e.id || e.event_id)).filter(Boolean);
}

export async function resolveEventId(env: Env, raw: unknown): Promise<string | null> {
  const eid = String(raw ?? "").trim();
  if (!eid) return getActiveEventId(env);
  return raidEventIds().includes(eid) ? eid : null;
}

export function clampSoloPayload(data: Record<string, any>, eventId: string): Record<string, unknown> {
  const cfg = baseGameConfig();
  const eventCfg: any = (cfg.raid_events || []).find((e: any) => (e.id || e.event_id) === eventId) || {};
  const solo = eventCfg.solo_config || {};
  const kentCount = Number(solo.kent_count || (eventCfg.kents || []).length || 0);
  const bossHpCap = Number(solo.hp || 0) || 999999;
  const validItems = new Set<string>((cfg.items || []).map((it: any) => String(it.id)));
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items = rawItems.map((x: unknown) => String(x)).filter((x: string) => validItems.has(x)).slice(0, 25);
  const rawBossHp = data.boss_hp;
  return {
    kents_killed: safeInt(data.kents_killed, 0, kentCount, 0),
    phase_index: safeInt(data.phase_index, 0, 5, 0),
    // A kent checkpoint sends null: it must not overwrite the boss HP with 0.
    boss_hp: rawBossHp === null || rawBossHp === undefined || rawBossHp === ""
      ? null
      : safeInt(rawBossHp, 0, bossHpCap, 0),
    hero_hp: safeInt(data.hero_hp, 0, 99999, 0),
    items,
  };
}

export function toSafeInt(value: unknown, lo: number, hi: number, fallback = 0): number {
  return safeInt(value, lo, hi, fallback);
}

export async function adminData(env: Env) {
  return getAdminData(env);
}

/**
 * Builds a JSON response where the huge `game` config is appended as an already serialized
 * string, avoiding a 400+ KB JSON.stringify on every request.
 */
export function jsonWithSerializedField(
  data: Record<string, unknown>,
  field: string,
  serialized: string,
  init: ResponseInit = {},
): Response {
  const clone = { ...data };
  delete clone[field];
  const prefix = JSON.stringify(clone);
  const body = `${prefix.slice(0, -1)},"${field}":${serialized}}`;
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "no-referrer");
  return new Response(body, { ...init, headers });
}

export { json, apiError };
