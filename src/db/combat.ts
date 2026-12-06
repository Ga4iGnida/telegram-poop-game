import type { Env } from "../env";
import { first, run } from "./client";

export type CombatVerdict =
  | "verified"
  | "mismatch"
  | "unsupported"
  | "unreplayable"
  | "malformed"
  | "config_drift"
  | "out_of_scope";

export async function registerCombatTicket(
  env: Env,
  args: {
    userId: number;
    runId: string;
    battleId: string;
    ticketHash: string;
    mode: string;
    stage: number;
    difficulty: number;
    hero: string;
    rngSeed?: string;
  },
): Promise<boolean> {
  if (!env.DB) return false;
  try {
    await run(
      env,
      `INSERT INTO combat_tickets
         (user_id, run_id, battle_id, ticket_hash, mode, stage, difficulty, hero, rng_seed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, run_id, battle_id) DO NOTHING`,
      Math.max(0, Math.trunc(args.userId)),
      String(args.runId || "").slice(0, 64),
      String(args.battleId || "").slice(0, 64),
      String(args.ticketHash || "").slice(0, 64),
      String(args.mode || "story").slice(0, 16),
      Math.max(0, Math.trunc(args.stage)),
      Math.max(0, Math.trunc(args.difficulty)),
      String(args.hero || "tanya").slice(0, 32),
      String(args.rngSeed || "").slice(0, 128),
    );
    return true;
  } catch (e) {
    console.error("registerCombatTicket:", e);
    return false;
  }
}

export type CombatTicketClaim =
  | { state: "new" | "retry" }
  | { state: "replay"; verdict: CombatVerdict; reason: string }
  | { state: "conflict" };

/**
 * Atomically consume a combat ticket. A repeated request with the exact same
 * payload is allowed to retry a pending simulation; a different payload on a
 * consumed ticket is rejected. This keeps network retries safe without making
 * the ticket reusable for a second result.
 */
export async function claimCombatTicket(
  env: Env,
  args: { userId: number; runId: string; battleId: string; payloadHash: string },
): Promise<CombatTicketClaim> {
  const uid = Math.max(0, Math.trunc(args.userId));
  const runId = String(args.runId || "").slice(0, 64);
  const battleId = String(args.battleId || "").slice(0, 64);
  const payloadHash = String(args.payloadHash || "").slice(0, 64);
  if (!uid || !runId || !battleId || !payloadHash) return { state: "conflict" };
  // Unit tests of the reducer may call the shadow without a D1 binding.
  if (!env.DB) return { state: "new" };

  // Old in-flight tickets issued before migration 0012 are registered lazily.
  await run(
    env,
    `INSERT INTO combat_tickets (user_id, run_id, battle_id, ticket_hash)
     VALUES (?, ?, ?, '')
     ON CONFLICT(user_id, run_id, battle_id) DO NOTHING`,
    uid,
    runId,
    battleId,
  );

  const changed = await run(
    env,
    `UPDATE combat_tickets
        SET consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP),
            payload_hash = ?,
            verdict = COALESCE(verdict, 'pending')
      WHERE user_id = ? AND run_id = ? AND battle_id = ?
        AND (consumed_at IS NULL OR payload_hash = ?)
        AND (verdict IS NULL OR verdict = 'pending')`,
    payloadHash,
    uid,
    runId,
    battleId,
    payloadHash,
  );
  const row = await first<{
    payload_hash: string | null;
    consumed_at: string | null;
    verdict: string | null;
    reason: string | null;
  }>(
    env,
    `SELECT payload_hash, consumed_at, verdict, reason
       FROM combat_tickets WHERE user_id = ? AND run_id = ? AND battle_id = ?`,
    uid,
    runId,
    battleId,
  );
  if (!row) return { state: "conflict" };
  if (changed > 0) return { state: "new" };
  if (row.payload_hash === payloadHash && row.verdict && row.verdict !== "pending") {
    return { state: "replay", verdict: row.verdict as CombatVerdict, reason: String(row.reason || "") };
  }
  if (row.payload_hash === payloadHash && (!row.verdict || row.verdict === "pending")) {
    return { state: "retry" };
  }
  return { state: "conflict" };
}

export async function getCombatTicketSeed(
  env: Env,
  args: { userId: number; runId: string; battleId: string },
): Promise<string> {
  if (!env.DB) return "";
  try {
    const row = await first<{ rng_seed: string | null }>(
      env,
      "SELECT rng_seed FROM combat_tickets WHERE user_id = ? AND run_id = ? AND battle_id = ?",
      Math.max(0, Math.trunc(args.userId)),
      String(args.runId || "").slice(0, 64),
      String(args.battleId || "").slice(0, 64),
    );
    return String(row?.rng_seed || "");
  } catch {
    return "";
  }
}

export async function finishCombatTicket(
  env: Env,
  args: { userId: number; runId: string; battleId: string; verdict: CombatVerdict; reason?: string },
): Promise<void> {
  if (!env.DB) return;
  try {
    await run(
      env,
      `UPDATE combat_tickets
          SET verdict = ?, reason = ?, consumed_at = COALESCE(consumed_at, CURRENT_TIMESTAMP)
        WHERE user_id = ? AND run_id = ? AND battle_id = ?`,
      args.verdict,
      String(args.reason || "").slice(0, 120),
      Math.max(0, Math.trunc(args.userId)),
      String(args.runId || "").slice(0, 64),
      String(args.battleId || "").slice(0, 64),
    );
  } catch (e) {
    console.error("finishCombatTicket:", e);
  }
}

export async function saveCombatShadow(
  env: Env,
  args: {
    userId: number;
    runId: string;
    battleId: string;
    verdict: CombatVerdict;
    reason?: string;
    protocol: number;
    simVersion: number;
    seed: number;
    cfgTag: string;
    claimed: unknown;
    sim: unknown;
    actions: unknown;
    setup: unknown;
  },
): Promise<boolean> {
  try {
    await run(
      env,
      `INSERT INTO combat_runs
         (user_id, run_id, battle_id, verdict, reason, protocol, sim_version,
          seed, cfg_tag, claimed_json, sim_json, actions_json, setup_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, run_id, battle_id) DO UPDATE SET
         verdict = excluded.verdict,
         reason = excluded.reason,
         protocol = excluded.protocol,
         sim_version = excluded.sim_version,
         seed = excluded.seed,
         cfg_tag = excluded.cfg_tag,
         claimed_json = excluded.claimed_json,
         sim_json = excluded.sim_json,
         actions_json = excluded.actions_json,
         setup_json = excluded.setup_json`,
      Math.max(0, Math.trunc(args.userId)),
      String(args.runId || "").slice(0, 64),
      String(args.battleId || "").slice(0, 64),
      args.verdict,
      String(args.reason || "").slice(0, 120),
      Math.max(0, Math.trunc(args.protocol)),
      Math.max(0, Math.trunc(args.simVersion)),
      Math.max(0, Math.trunc(args.seed)),
      String(args.cfgTag || "").slice(0, 64),
      JSON.stringify(args.claimed ?? null).slice(0, 8000),
      JSON.stringify(args.sim ?? null).slice(0, 30000),
      JSON.stringify(args.actions ?? null).slice(0, 120000),
      JSON.stringify(args.setup ?? null).slice(0, 40000),
    );
    return true;
  } catch (e) {
    // Shadow telemetry must never break the score route.
    console.error("saveCombatShadow:", e);
    return false;
  }
}
