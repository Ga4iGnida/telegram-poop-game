import type { Env } from "../env";
import { saveCombatShadow, type CombatVerdict } from "../db/combat";
import {
  COMBAT_PROTOCOL_VERSION,
  COMBAT_SIM_VERSION,
  combatConfigTag,
  parseCombatPayload,
  verifyCombatTicket,
} from "./protocol";
import { compareBattleClaim, simulateBattle } from "./sim";

export interface CombatShadowContext {
  userId: number;
  runId: string;
  mode: string;
  stage: number;
  difficulty: number;
}

export interface CombatShadowResult {
  verdict: CombatVerdict;
  reason?: string;
}

export async function evaluateCombatShadow(
  env: Env,
  raw: unknown,
  ctx: CombatShadowContext,
): Promise<CombatShadowResult> {
  const parsed = parseCombatPayload(raw);
  const finish = async (
    verdict: CombatVerdict,
    reason: string,
    data: { ticket?: any; claimed?: unknown; sim?: unknown; actions?: unknown } = {},
  ): Promise<CombatShadowResult> => {
    const ticket = data.ticket || {};
    const runId = parsed.ok ? parsed.payload.run_id : String(ticket.run_id || ctx.runId || "");
    const battleId = parsed.ok ? parsed.payload.battle_id : String(ticket.battle_id || "");
    if (!runId || !battleId) return { verdict, reason };
    await saveCombatShadow(env, {
      userId: ctx.userId,
      runId,
      battleId,
      verdict,
      reason,
      protocol: Number(ticket.v || COMBAT_PROTOCOL_VERSION) || COMBAT_PROTOCOL_VERSION,
      simVersion: Number(ticket.sim || COMBAT_SIM_VERSION) || COMBAT_SIM_VERSION,
      seed: Number(ticket.seed || 0) || 0,
      cfgTag: String(ticket.cfg || ""),
      claimed: data.claimed ?? null,
      sim: data.sim ?? null,
      actions: data.actions ?? null,
      setup: parsed.ok ? parsed.payload.setup : null,
    });
    return { verdict, reason };
  };

  if (!parsed.ok) return finish("malformed", parsed.reason);
  const payload = parsed.payload;
  if ((ctx.mode !== "story" && ctx.mode !== "endless") || ctx.difficulty !== 0) {
    return finish("out_of_scope", "mode_not_supported", { claimed: payload.claimed, actions: payload.actions });
  }

  const ticket = await verifyCombatTicket(env, payload.ticket);
  if (!ticket) return finish("unreplayable", "bad_ticket", { claimed: payload.claimed, actions: payload.actions });
  const ticketMatches = Number(ticket.uid) === ctx.userId
    && String(ticket.run_id) === payload.run_id
    && String(ticket.battle_id) === payload.battle_id
    && String(ticket.mode) === ctx.mode
    && (ctx.mode === "endless" || Number(ticket.stage) === ctx.stage)
    && Number(ticket.difficulty) === ctx.difficulty
    && String(ticket.hero) === String(payload.setup.hero.id || "tanya");
  if (!ticketMatches) {
    return finish("mismatch", "ticket_mismatch", { ticket, claimed: payload.claimed, actions: payload.actions });
  }

  payload.setup.seed = Number(ticket.seed) || 0;
  const result = simulateBattle(payload.setup, payload.actions);
  const data = { ticket, claimed: payload.claimed, sim: result, actions: payload.actions };
  if (!result.supported) return finish("unsupported", result.reason || "unsupported", data);
  const claim = compareBattleClaim(result, payload.claimed);
  if (!claim.ok) return finish("mismatch", claim.reason || "claim_mismatch", data);
  if (String(ticket.cfg) !== combatConfigTag()) return finish("config_drift", "config_changed", data);
  return finish("verified", "ok", data);
}
