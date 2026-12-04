import type { Env } from "../env";
import { run } from "./client";

export type CombatVerdict =
  | "verified"
  | "mismatch"
  | "unsupported"
  | "unreplayable"
  | "malformed"
  | "config_drift"
  | "out_of_scope";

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
