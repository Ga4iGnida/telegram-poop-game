import type { Env } from "../env";
import { all, first, run } from "./client";

export type RelationTierId = "hate" | "dislike" | "norm" | "friends" | "bratany";

export interface RelationTier {
  id: RelationTierId;
  label: string;
  mult: number;
  bonus3: boolean;
}

export interface RelationRow {
  from_id: string;
  to_id: string;
  value: number;
  tier: RelationTier;
  flags: Record<string, boolean>;
}

const MAX_REL = 100;
const MIN_REL = -100;
const HERO_MATRIX_IDS = ["tanya", "liza", "rita", "jenya", "artem", "ruslan"] as const;

export function relationTier(value: number): RelationTier {
  const v = Math.trunc(Number(value) || 0);
  if (v <= -40) return { id: "hate", label: "Ненависть", mult: 0.75, bonus3: false };
  if (v <= -10) return { id: "dislike", label: "Неприязнь", mult: 0.85, bonus3: false };
  if (v < 20) return { id: "norm", label: "Норм", mult: 1.0, bonus3: false };
  if (v < 60) return { id: "friends", label: "Друзья", mult: 1.15, bonus3: false };
  return { id: "bratany", label: "Братаны", mult: 1.25, bonus3: true };
}

function parseFlags(raw: unknown): Record<string, boolean> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export async function getPlayerRelations(env: Env, userId: number): Promise<RelationRow[]> {
  const uid = Math.trunc(Number(userId));
  const rows = await all<{ from_id: string; to_id: string; value: number; flags: string }>(
    env,
    "SELECT from_id, to_id, value, flags FROM player_relations WHERE user_id = ? ORDER BY from_id, to_id",
    uid,
  );
  const byPair = new Map<string, RelationRow>();
  for (const r of rows) {
    const val = Math.max(MIN_REL, Math.min(MAX_REL, Math.trunc(Number(r.value) || 0)));
    const key = `${String(r.from_id)}->${String(r.to_id)}`;
    byPair.set(key, {
      from_id: String(r.from_id),
      to_id: String(r.to_id),
      value: val,
      tier: relationTier(val),
      flags: parseFlags(r.flags),
    });
  }
  const fullMatrix: RelationRow[] = [];
  for (const fromId of HERO_MATRIX_IDS) {
    for (const toId of HERO_MATRIX_IDS) {
      if (fromId === toId) continue;
      const existing = byPair.get(`${fromId}->${toId}`);
      fullMatrix.push(existing || {
        from_id: fromId,
        to_id: toId,
        value: 0,
        tier: relationTier(0),
        flags: {},
      });
    }
  }
  return fullMatrix;
}

export async function adjustRelation(
  env: Env,
  userId: number,
  fromId: string,
  toId: string,
  delta: number,
  flagKey?: string,
): Promise<{ ok: true; row: RelationRow; applied: boolean } | { ok: false; error: string }> {
  const uid = Math.trunc(Number(userId));
  const from = String(fromId || "").trim().slice(0, 32);
  const to = String(toId || "").trim().slice(0, 32);
  const d = Math.trunc(Number(delta) || 0);
  if (!from || !to || from === to) return { ok: false, error: "invalid_pair" };

  await run(
    env,
    `INSERT OR IGNORE INTO player_relations (user_id, from_id, to_id, value, flags)
     VALUES (?, ?, ?, 0, '{}')`,
    uid,
    from,
    to,
  );

  const cur = await first<{ value: number; flags: string }>(
    env,
    "SELECT value, flags FROM player_relations WHERE user_id = ? AND from_id = ? AND to_id = ?",
    uid,
    from,
    to,
  );
  const flags = parseFlags(cur?.flags);
  const cleanFlag = flagKey ? String(flagKey).trim().slice(0, 64) : "";
  if (cleanFlag && flags[cleanFlag]) {
    const val = Math.max(MIN_REL, Math.min(MAX_REL, Math.trunc(Number(cur?.value) || 0)));
    return { ok: true, applied: false, row: { from_id: from, to_id: to, value: val, tier: relationTier(val), flags } };
  }

  // Compare-and-set on the flags JSON: two concurrent requests for the same
  // flag event cannot both apply the delta. A losing request retries once with
  // fresh state and then reports not applied.
  let currentFlags = cur?.flags ?? "{}";
  let currentValue = Math.trunc(Number(cur?.value) || 0);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const nextVal = Math.max(MIN_REL, Math.min(MAX_REL, currentValue + d));
    const nextFlags: Record<string, boolean> = { ...parseFlags(currentFlags) };
    if (cleanFlag && nextFlags[cleanFlag]) {
      return { ok: true, applied: false, row: { from_id: from, to_id: to, value: currentValue, tier: relationTier(currentValue), flags: nextFlags } };
    }
    if (cleanFlag) nextFlags[cleanFlag] = true;
    const changed = await run(
      env,
      `UPDATE player_relations
          SET value = ?, flags = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND from_id = ? AND to_id = ? AND flags = ?`,
      nextVal,
      JSON.stringify(nextFlags),
      uid,
      from,
      to,
      currentFlags,
    );
    if (changed === 1) {
      return { ok: true, applied: true, row: { from_id: from, to_id: to, value: nextVal, tier: relationTier(nextVal), flags: nextFlags } };
    }
    const fresh = await first<{ value: number; flags: string }>(
      env,
      "SELECT value, flags FROM player_relations WHERE user_id = ? AND from_id = ? AND to_id = ?",
      uid,
      from,
      to,
    );
    if (!fresh) break;
    currentFlags = fresh.flags;
    currentValue = Math.trunc(Number(fresh.value) || 0);
  }
  const finalFlags = parseFlags(currentFlags);
  return { ok: true, applied: false, row: { from_id: from, to_id: to, value: currentValue, tier: relationTier(currentValue), flags: finalFlags } };
}
