import type { Env } from "../env";
import { first, jparse } from "./client";

export interface AdminData {
  id: number | null;
  username: string | null;
  first_name: string;
}

export async function getSetting(env: Env, key: string, fallback = ""): Promise<string> {
  const row = await first<{ value: string | null }>(env, "SELECT value FROM settings WHERE key = ?", key);
  return row?.value ?? fallback;
}

export async function getJsonSetting<T>(env: Env, key: string, fallback: T): Promise<T> {
  return jparse<T>(await getSetting(env, key, ""), fallback);
}

export async function getAdminData(env: Env): Promise<AdminData> {
  const data: AdminData = { id: null, username: null, first_name: "Владелец" };
  const saved = await getJsonSetting<Record<string, unknown>>(env, "admin_data", {});
  if (saved && typeof saved === "object") {
    if (saved.id) data.id = Number(saved.id) || null;
    if (saved.username) data.username = String(saved.username).toLowerCase();
    if (saved.first_name) data.first_name = String(saved.first_name);
  }
  const envId = Number(env.ADMIN_ID || 0);
  if (Number.isFinite(envId) && envId > 0) data.id = envId;
  const envUsername = (env.ADMIN_USERNAME || "").trim().replace(/^@/, "").toLowerCase();
  if (envUsername) data.username = envUsername;
  return data;
}

/** Owner check is ID-only: usernames can be released or renamed and are not an identity. */
export async function isAdmin(env: Env, userId: number | null | undefined): Promise<boolean> {
  const uid = Number(userId || 0);
  if (!Number.isFinite(uid) || uid <= 0) return false;
  const direct = Number(env.ADMIN_ID || 0);
  if (direct > 0) return uid === direct;
  const admin = await getAdminData(env);
  return admin.id !== null && uid === admin.id;
}

export async function getGameOverrides(env: Env): Promise<Record<string, any>> {
  return getJsonSetting<Record<string, any>>(env, "game_overrides", {});
}

export async function getDmBlockedUids(env: Env): Promise<Set<number>> {
  const arr = await getJsonSetting<unknown[]>(env, "game_dm_blocked_uids", []);
  return new Set(Array.isArray(arr) ? arr.map(Number).filter(Boolean) : []);
}
