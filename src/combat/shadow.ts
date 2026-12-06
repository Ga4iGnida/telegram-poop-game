import type { Env } from "../env";
import { claimCombatTicket, finishCombatTicket, getCombatTicketSeed, saveCombatShadow, type CombatVerdict } from "../db/combat";
import {
  COMBAT_PROTOCOL_VERSION,
  COMBAT_SIM_VERSION,
  combatConfigTag,
  hashCombatValue,
  parseCombatPayload,
  verifyCombatTicket,
} from "./protocol";
import { compareBattleClaim, simulateBattle } from "./sim";
import { battleRolls, replayBattle } from "./battle";
import { scoreVerifiedBattle } from "./scoring";
import { validateCombatSetup, type TrustedEncounter } from "./trust";
import { sanitizeStartSetup } from "./battle";

export interface CombatShadowContext {
  userId: number;
  runId: string;
  mode: string;
  stage: number;
  difficulty: number;
  endlessWave?: number;
}

export interface CombatShadowResult {
  verdict: CombatVerdict;
  reason?: string;
  battle_id?: string;
  encounter?: TrustedEncounter;
  battle_damage?: number;
  battle_turns?: number;
  battle_won?: boolean;
  battle_score?: number;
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
    data: {
      ticket?: any;
      claimed?: unknown;
      sim?: unknown;
      actions?: unknown;
      encounter?: TrustedEncounter;
      outcome?: Pick<CombatShadowResult, "battle_damage" | "battle_turns" | "battle_won" | "battle_score">;
    } = {},
  ): Promise<CombatShadowResult> => {
    const ticket = data.ticket || {};
    const runId = parsed.ok ? parsed.payload.run_id : String(ticket.run_id || ctx.runId || "");
    const battleId = parsed.ok ? parsed.payload.battle_id : String(ticket.battle_id || "");
    if (!runId || !battleId) return { verdict, reason, encounter: data.encounter };
    await saveCombatShadow(env, {
      userId: ctx.userId,
      runId,
      battleId,
      verdict,
      reason,
      protocol: Number(ticket.v || COMBAT_PROTOCOL_VERSION) || COMBAT_PROTOCOL_VERSION,
      simVersion: Number(ticket.sim || COMBAT_SIM_VERSION) || COMBAT_SIM_VERSION,
      // Never persist or expose the secret seed in shadow telemetry.
      seed: 0,
      cfgTag: String(ticket.cfg || ""),
      claimed: data.claimed ?? null,
      sim: data.sim ?? null,
      actions: data.actions ?? null,
      setup: parsed.ok ? parsed.payload.setup : null,
    });
    await finishCombatTicket(env, { userId: ctx.userId, runId, battleId, verdict, reason });
    return { verdict, reason, battle_id: battleId || undefined, encounter: data.encounter, ...(data.outcome || {}) };
  };

  if (!parsed.ok) return finish("malformed", parsed.reason);
  const payload = parsed.payload;
  if ((ctx.mode !== "story" && ctx.mode !== "endless") || ctx.difficulty < 0 || ctx.difficulty > 10) {
    return finish("out_of_scope", "mode_not_supported", { claimed: payload.claimed, actions: payload.actions });
  }
  if (!ctx.runId || ctx.runId !== payload.run_id) {
    return finish("mismatch", "run_mismatch", { claimed: payload.claimed, actions: payload.actions });
  }

  const ticket = await verifyCombatTicket(env, payload.ticket);
  if (!ticket) return finish("unreplayable", "bad_ticket", { claimed: payload.claimed, actions: payload.actions });
  const ticketMatches = Number(ticket.uid) === ctx.userId
    && String(ticket.run_id) === ctx.runId
    && String(ticket.run_id) === payload.run_id
    && String(ticket.battle_id) === payload.battle_id
    && String(ticket.mode) === ctx.mode
    && (ctx.mode === "endless" || Number(ticket.stage) === ctx.stage)
    && Number(ticket.difficulty) === ctx.difficulty
    && String(ticket.hero) === String(payload.setup.hero.id || "tanya");
  if (!ticketMatches) {
    return finish("mismatch", "ticket_mismatch", { ticket, claimed: payload.claimed, actions: payload.actions });
  }

  const payloadHash = hashCombatValue({ setup: payload.setup, actions: payload.actions, claimed: payload.claimed });
  const claimedTicket = await claimCombatTicket(env, {
    userId: ctx.userId,
    runId: ctx.runId,
    battleId: payload.battle_id,
    payloadHash,
  });
  if (claimedTicket.state === "conflict") {
    return finish("mismatch", "ticket_reused", { ticket, claimed: payload.claimed, actions: payload.actions });
  }

  // Reducer-only unit tests may run without D1; production always has DB.
  const trusted = env.DB
    ? await validateCombatSetup(env, payload.setup, {
      userId: ctx.userId,
      runId: ctx.runId,
      mode: ctx.mode,
      stage: ctx.stage,
      difficulty: ctx.difficulty,
      hero: String(ticket.hero),
    })
    : {
      ok: true as const,
      encounter: {
        id: String(payload.setup.boss.id || ""),
        kind: (payload.setup.boss.is_creep ? "creep" : "boss") as "creep" | "boss",
        stage: ctx.stage,
      },
    };
  if (!trusted.ok) {
    return finish("mismatch", trusted.reason, { ticket, claimed: payload.claimed, actions: payload.actions });
  }
  const encounter = trusted.encounter;
  if (claimedTicket.state === "replay") {
    return {
      verdict: claimedTicket.verdict,
      reason: claimedTicket.reason,
      battle_id: payload.battle_id,
      encounter,
    };
  }

  // A PHASE 4 battle has a server-owned action log. Ignore the client's copy of
  // setup/actions entirely and replay the committed sequence.
  const stored = env.DB ? await replayBattle(env, ctx.userId, payload.battle_id) : null;
  if (stored) {
    if (stored.battle.run_id !== ctx.runId) {
      return finish("mismatch", "battle_run_mismatch", { ticket, claimed: payload.claimed, actions: stored.actions, encounter });
    }
    const data = {
      ticket,
      claimed: payload.claimed,
      sim: stored.result,
      actions: stored.actions,
      encounter,
    };
    if (!stored.result.supported) return finish("unsupported", stored.result.reason || "battle_not_finished", data);
    const claim = compareBattleClaim(stored.result, payload.claimed);
    if (!claim.ok) return finish("mismatch", claim.reason || "claim_mismatch", data);
    if (String(ticket.cfg) !== combatConfigTag()) return finish("config_drift", "config_changed", data);
    const scored = scoreVerifiedBattle(
      ctx.mode,
      ctx.stage,
      encounter,
      stored.battle.setup,
      stored.result,
      Number(stored.battle.endless_wave) || ctx.endlessWave || 0,
    );
    return finish("verified", "ok", {
      ...data,
      outcome: {
        battle_damage: scored.damage,
        battle_turns: scored.turns,
        battle_won: scored.won,
        battle_score: scored.score,
      },
    });
  }

  // Fallback for a ticket whose action session was not created (old client or
  // a failed start). The seed is server-only; every action vector is derived
  // from HMAC(battle seed, battle id, action version), never from client rolls.
  const seedHex = await getCombatTicketSeed(env, {
    userId: ctx.userId,
    runId: ctx.runId,
    battleId: payload.battle_id,
  });
  if (!seedHex) return finish("unreplayable", "battle_session_missing", { ticket, claimed: payload.claimed, actions: payload.actions });
  const records: Array<{ action: any; rolls: number[]; has_rolls: boolean; tutorial?: boolean }> = [];
  for (let i = 0; i < payload.actions.length; i += 1) {
    const rolls = await battleRolls(seedHex, payload.battle_id, i + 1);
    if (!rolls.length) return finish("unreplayable", "rng_unavailable", { ticket, claimed: payload.claimed, actions: payload.actions });
    records.push({
      action: payload.actions[i].action,
      rolls,
      has_rolls: true,
      ...(payload.actions[i].tutorial === undefined ? {} : { tutorial: payload.actions[i].tutorial }),
    });
  }
  const safeSetup = sanitizeStartSetup(payload.setup);
  const result = simulateBattle(safeSetup, records, { difficulty: ctx.difficulty });
  const data = { ticket, claimed: payload.claimed, sim: result, actions: records, encounter };
  if (!result.supported) return finish("unsupported", result.reason || "unsupported", data);
  const claim = compareBattleClaim(result, payload.claimed);
  if (!claim.ok) return finish("mismatch", claim.reason || "claim_mismatch", data);
  if (String(ticket.cfg) !== combatConfigTag()) return finish("config_drift", "config_changed", data);
  const scored = scoreVerifiedBattle(
    ctx.mode,
    ctx.stage,
    encounter,
    safeSetup,
    result,
    ctx.endlessWave || 0,
  );
  return finish("verified", "ok", {
    ...data,
    outcome: {
      battle_damage: scored.damage,
      battle_turns: scored.turns,
      battle_won: scored.won,
      battle_score: scored.score,
    },
  });
}
