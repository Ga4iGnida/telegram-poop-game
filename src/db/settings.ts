import type { Env } from "../env";
import { all, first, jparse, run } from "./client";

export interface AdminData {
  id: number | null;
  username: string | null;
  first_name: string;
}

export async function getSetting(env: Env, key: string, fallback = ""): Promise<string> {
  const row = await first<{ value: string | null }>(env, "SELECT value FROM settings WHERE key = ?", key);
  return row?.value ?? fallback;
}

export async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await run(
    env,
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

export async function getJsonSetting<T>(env: Env, key: string, fallback: T): Promise<T> {
  return jparse<T>(await getSetting(env, key, ""), fallback);
}

export async function setJsonSetting(env: Env, key: string, value: unknown): Promise<void> {
  await setSetting(env, key, JSON.stringify(value));
}

export async function deleteSetting(env: Env, key: string): Promise<void> {
  await run(env, "DELETE FROM settings WHERE key = ?", key);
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

export async function saveAdminData(env: Env, userId: number, username: string | null, firstName: string): Promise<void> {
  await setJsonSetting(env, "admin_data", {
    id: userId,
    username: username ? username.toLowerCase() : null,
    first_name: firstName,
  });
}

export async function logAdminAction(
  env: Env,
  adminId: number | null,
  adminUsername: string | null,
  action: string,
  detail = "",
): Promise<void> {
  try {
    await run(
      env,
      "INSERT INTO admin_log (admin_id, admin_username, action, detail) VALUES (?, ?, ?, ?)",
      adminId ?? null,
      (adminUsername || "").toLowerCase(),
      (action || "").slice(0, 64),
      (detail || "").slice(0, 500),
    );
  } catch {
    // Never break the admin action because the journal write failed.
  }
}

export async function getRecentAdminActions(env: Env, limit = 10): Promise<Array<Record<string, unknown>>> {
  const lim = Math.max(1, Math.min(50, Math.trunc(limit)));
  return all<Record<string, unknown>>(
    env,
    "SELECT ts, admin_id, admin_username, action, detail FROM admin_log ORDER BY ts DESC, id DESC LIMIT ?",
    lim,
  );
}

export async function getGameOverrides(env: Env): Promise<Record<string, any>> {
  return getJsonSetting<Record<string, any>>(env, "game_overrides", {});
}

export async function saveGameOverrides(env: Env, overrides: Record<string, unknown>): Promise<void> {
  await setSetting(env, "game_overrides", JSON.stringify(overrides || {}));
}
