import type { Env } from "../env";
import { first, jparse, run } from "./client";

export interface RiskBuff {
  pct: number;
  turns: number;
}

export interface RiskResult {
  purchase_id: string;
  run_id: string;
  mode: "story" | "endless";
  hp: number;
  buff: RiskBuff;
  used_battle_id?: string;
}

const KIND = "risk_buff";
const PCT = 0.15;
const TURNS = 2;

function cleanId(value: unknown): string {
  return String(value ?? "").trim().slice(0, 64);
}

function parseResult(raw: unknown): RiskResult | null {
  const parsed = jparse<Partial<RiskResult> | null>(raw, null);
  if (!parsed || !parsed.purchase_id || !parsed.run_id) return null;
  if (parsed.mode !== "story" && parsed.mode !== "endless") return null;
  const pct = Number(parsed.buff?.pct);
  const turns = Number(parsed.buff?.turns);
  return {
    purchase_id: String(parsed.purchase_id),
    run_id: String(parsed.run_id),
    mode: parsed.mode,
    hp: Math.max(1, Math.trunc(Number(parsed.hp) || 1)),
    buff: {
      pct: Math.min(PCT, Math.max(0, Number.isFinite(pct) ? pct : PCT)),
      turns: Math.min(TURNS, Math.max(0, Math.trunc(Number.isFinite(turns) ? turns : TURNS))),
    },
    ...(parsed.used_battle_id ? { used_battle_id: String(parsed.used_battle_id) } : {}),
  };
}

export async function getRiskResult(
  env: Env,
  userId: number,
  purchaseId: string,
): Promise<{ status: string; result: RiskResult | null } | null> {
  const pid = cleanId(purchaseId);
  if (!pid) return null;
  const row = await first<{ status: string; result_json: string }>(
    env,
    `SELECT status, result_json FROM game_shop_purchases
      WHERE user_id = ? AND purchase_id = ? AND kind = ?`,
    userId,
    pid,
    KIND,
  );
  return row ? { status: row.status, result: parseResult(row.result_json) } : null;
}

export async function beginRiskPurchase(
  env: Env,
  userId: number,
  purchaseId: string,
  runId: string,
): Promise<void> {
  const pid = cleanId(purchaseId);
  if (!pid) return;
  await run(
    env,
    `INSERT INTO game_shop_purchases
       (user_id, purchase_id, kind, ref, day_key, status, paid, price, result_json, updated_at)
     VALUES (?, ?, ?, ?, '', 'processing', 0, 0, '', CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, purchase_id) DO NOTHING`,
    userId,
    pid,
    KIND,
    cleanId(runId),
  );
}

export async function completeRiskPurchase(
  env: Env,
  userId: number,
  result: RiskResult,
): Promise<void> {
  await run(
    env,
    `UPDATE game_shop_purchases
        SET status = 'completed', result_json = ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND purchase_id = ? AND kind = ? AND status = 'processing'`,
    JSON.stringify(result),
    userId,
    cleanId(result.purchase_id),
    KIND,
  );
}

/** Consumes one server-issued risk token for a concrete battle. Retries for
 * the same battle are harmless; a token cannot buff a second encounter. */
export async function claimRiskToken(
  env: Env,
  args: {
    userId: number;
    purchaseId: string;
    runId: string;
    mode: string;
    battleId: string;
  },
): Promise<{ ok: true; buff: RiskBuff } | { ok: false; error: string }> {
  const pid = cleanId(args.purchaseId);
  const current = await getRiskResult(env, args.userId, pid);
  if (!current || current.status !== "completed" || !current.result) {
    return { ok: false, error: "risk_token_invalid" };
  }
  const result = current.result;
  if (result.run_id !== cleanId(args.runId)) return { ok: false, error: "risk_run_mismatch" };
  if (result.mode !== (args.mode === "endless" ? "endless" : "story")) {
    return { ok: false, error: "risk_mode_mismatch" };
  }
  const battleId = cleanId(args.battleId);
  if (result.used_battle_id && result.used_battle_id !== battleId) {
    return { ok: false, error: "risk_already_used" };
  }
  if (!result.used_battle_id) {
    const next: RiskResult = { ...result, used_battle_id: battleId };
    const changed = await run(
      env,
      `UPDATE game_shop_purchases
          SET result_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND purchase_id = ? AND kind = ?
          AND status = 'completed' AND result_json = ?`,
      JSON.stringify(next),
      args.userId,
      pid,
      KIND,
      JSON.stringify(result),
    );
    if (!changed) {
      const latest = await getRiskResult(env, args.userId, pid);
      if (!latest?.result?.used_battle_id || latest.result.used_battle_id !== battleId) {
        return { ok: false, error: "risk_already_used" };
      }
    }
  }
  return { ok: true, buff: { pct: PCT, turns: TURNS } };
}
