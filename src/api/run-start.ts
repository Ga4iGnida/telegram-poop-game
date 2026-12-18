import type { Env } from "../env";
import { first, jparse } from "../db/client";
import { getOrCreateMetaProfile } from "../db/meta";
import { claimRiskToken } from "../db/risk";
import { getPlayerGameStats } from "../db/scores";
import { baseGameConfig } from "../game/config";
import { finalCampaignStage, firstStageOfAct } from "../game/campaign";
import { issueCombatTicket } from "../combat/protocol";
import { getActiveBattle, startBattle } from "../combat/battle";
import { applyRunCombatState, bindEndlessBattle, claimEndlessBattle, endlessWaveFor, getEndlessRoute, releaseEndlessBattleClaim, startEndlessRoute, type RunCombatState } from "../combat/endless";
import { getEndlessNodeForBattle } from "./endless";
import { apiError, json, readJson, safeInt } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState } from "./common";

export function unlockedHardmodeTier(stats: Record<string, any> | null | undefined): number {
  const best = Number(stats?.hardmode_best_tier ?? -1);
  if (stats?.act2_cleared || stats?.act5_cleared) return Math.min(5, Math.max(1, best + 1));
  return best >= 0 ? Math.min(5, Math.max(0, best + 1)) : 0;
}


export async function handleRunStart(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 32768);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), body.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:run-start`, 30, 60_000)) return apiError(429, "rate_limited");

  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const mode = String(body.mode || "story");
  const finalStage = finalCampaignStage() || 12;
  const act2Start = firstStageOfAct(2) || 9;
  const maxStage = mode === "endless" ? 9999 : finalStage;
  const stage = safeInt(body.stage, 0, maxStage, 0);
  const difficulty = safeInt(body.difficulty, 0, 10, 0);
  const wave = safeInt(body.wave_index, 0, 3, 0);
  let endlessWave = safeInt(body.endless_wave, 0, 9999, 0);
  const endlessRouteNode = mode === "endless"
    ? await getEndlessNodeForBattle(env, user.uid, runId)
    : null;
  let endlessRun = mode === "endless" ? await getEndlessRoute(env, user.uid, runId) : null;
  if (endlessRun && !String(endlessRun.deck_json || "").match(/\[\s*"/)) {
    // Legacy active runs predate the canonical snapshot. Hydrate before combat
    // so they cannot fall back to a client-supplied deck or relic list.
    await startEndlessRoute(env, {
      userId: user.uid,
      runId,
      hero: endlessRun.hero,
      heroHp: endlessRun.hero_hp,
      heroMaxHp: endlessRun.hero_max_hp,
    });
    endlessRun = await getEndlessRoute(env, user.uid, runId);
  }
  const hero = String(body.hero_id || "tanya").trim().slice(0, 32);
  const heroes = (baseGameConfig().heroes || {}) as Record<string, unknown>;
  if ((mode !== "story" && mode !== "endless" && mode !== "raid") || stage < 1 || stage > maxStage || !heroes[hero]) {
    return apiError(400, "out_of_scope");
  }
  // Hardmode has its own progression gate; endless and raid never carry a hardmode tier.
  if ((mode === "endless" || mode === "raid") && difficulty !== 0) return apiError(400, "out_of_scope");
  const runProfile = await getOrCreateMetaProfile(env, user.uid);
  if (mode === "story" && difficulty > 0 && difficulty > unlockedHardmodeTier(runProfile.stats)) {
    return apiError(400, "hardmode_locked");
  }
  const specialGate = Boolean(
    body.setup && typeof body.setup === "object" && !Array.isArray(body.setup)
    && (((body.setup as any).act_id && String((body.setup as any).act_id) !== "act1" && String((body.setup as any).act_id) !== "1")
      || (body.setup as any).secret_boss_id),
  );
  if (mode === "story" && specialGate) {
    const reqAct = String((body.setup as any)?.act_id || "");
    const st = (runProfile.stats || {}) as Record<string, any>;
    if (reqAct === "act2" && !runProfile.story_cleared_tanya) return apiError(403, "act_locked");
    if (reqAct === "act3" && !st.act2_cleared) return apiError(403, "act_locked");
    if (reqAct === "act4" && !st.act3_cleared) return apiError(403, "act_locked");
    if (reqAct === "act5" && !st.act4_cleared) return apiError(403, "act_locked");
  }
  if (mode === "story" && stage > 1 && !specialGate) {
    const prior = await getPlayerGameStats(env, user.uid);
    const priorMaxStage = Math.max(0, Number(prior?.max_stage || 0));
    const act1Or2Unlocked = stage <= act2Start && Boolean(runProfile.story_cleared_tanya);
    if (!act1Or2Unlocked && priorMaxStage < stage - 1) return apiError(403, "stage_locked");
  }
  const battleId = String(body.battle_id || crypto.randomUUID()).trim().slice(0, 64);
  if (!battleId) return apiError(400, "bad_battle_id");
  if (mode === "story") {
    const bossId = String((body.setup as Record<string, any> | undefined)?.boss?.id || "").trim().slice(0, 64);
    if (bossId) {
      const encounterKey = `story:${stage}:${wave}:${bossId}`;
      const clearedSlot = await first<{ battle_id: string }>(
        env,
        "SELECT battle_id FROM game_battle_results WHERE user_id = ? AND run_id = ? AND encounter_key = ? AND battle_id != ? LIMIT 1",
        user.uid,
        runId,
        encounterKey,
        battleId,
      );
      if (clearedSlot) return apiError(409, "encounter_already_cleared");
    }
  }
  let session: Awaited<ReturnType<typeof startBattle>> | null = null;
  let consumedCombatState: RunCombatState | null = null;
  if (body.setup && typeof body.setup === "object" && !Array.isArray(body.setup)) {
    const setup = body.setup as Record<string, any>;
    if (!setup.boss || typeof setup.boss !== "object" || !Array.isArray(setup.deck)) {
      return apiError(400, "invalid_setup");
    }
    setup.hero = { ...(setup.hero || {}) };
    setup.hero.hero_dmg_buff_pct = 0;
    setup.hero.hero_dmg_buff_turns = 0;
    const riskToken = String(body.risk_token || "").trim().slice(0, 64);
    if (riskToken) {
      const risk = await claimRiskToken(env, {
        userId: user.uid,
        purchaseId: riskToken,
        runId,
        mode,
        battleId,
      });
      if (!risk.ok) return apiError(400, risk.error);
      setup.hero.hero_dmg_buff_pct = risk.buff.pct;
      setup.hero.hero_dmg_buff_turns = risk.buff.turns;
    }
    if (endlessRouteNode) {
      // The route owns the encounter. A client can submit its hero/deck state,
      // but it cannot replace the boss or start summons returned by the server.
      setup.boss = { ...(endlessRouteNode.node.boss || {}) };
      setup.start_summons = Array.isArray(endlessRouteNode.node.start_summons)
        ? endlessRouteNode.node.start_summons
        : [];
      setup.enemy_summons = [];
      endlessWave = endlessWaveFor(endlessRouteNode.cycle, endlessRouteNode.nodeIndex);
    }
    if (endlessRun) {
      // Deck, card levels and relics come from the immutable server run
      // snapshot. A forged setup can never add a card or relic to Endless.
      const runDeck = JSON.parse(endlessRun.deck_json || "[]") as string[];
      const runLevels = JSON.parse(endlessRun.deck_levels_json || "{}") as Record<string, number>;
      const runItems = JSON.parse(endlessRun.items_json || "[]") as string[];
      if (Array.isArray(runDeck) && runDeck.length) setup.deck = runDeck.slice();
      if (runLevels && typeof runLevels === "object" && Object.keys(runLevels).length) setup.card_levels = { ...runLevels };
      setup.items = Array.isArray(runItems) ? runItems.slice() : [];

      // Endless cooldowns/rage are owned by the route, never by the client.
      // A purchased trader effect is applied once and cleared after the battle
      // session is created; the same battle id returns the existing session.
      const activeBattle = await getActiveBattle(env, user.uid);
      const activeSnapshot = activeBattle
        && activeBattle.run_id === runId
        && activeBattle.mode === "endless"
        ? activeBattle.snapshot
        : null;
      const activeState = activeSnapshot
        ? {
            rage: Number(activeSnapshot.hero?.rage) || 0,
            cooldowns: activeSnapshot.cooldowns || {},
            ally_cd: Object.fromEntries(Object.entries(activeSnapshot.allies || {})
              .map(([id, ally]) => [id, Math.max(0, Number((ally as any)?.cd) || 0)])),
            pending_rage: 0,
            pending_cd_reset: 0,
          }
        : endlessRun.combat_state_json;
      consumedCombatState = applyRunCombatState(setup, activeState);
    }
    if (mode === "story") {
      setup.hero.block = 0;
      setup.hero.rage = 0;
      const maxHp = Math.max(1, Number(setup.hero.max_hp) || 1);
      const prevBattle = await first<{ snapshot_json: string }>(
        env,
        "SELECT snapshot_json FROM game_battles WHERE user_id = ? AND run_id = ? AND mode = 'story' AND status = 'finished' ORDER BY updated_at DESC LIMIT 1",
        user.uid,
        runId,
      );
      if (!prevBattle) {
        setup.items = [];
        setup.hero.hp = maxHp;
      } else {
        const prevSnap = jparse<Record<string, any> | null>(prevBattle.snapshot_json, null);
        const prevItems: string[] = Array.isArray(prevSnap?.items) ? prevSnap.items.map(String) : [];
        const prevSet = new Set(prevItems);
        const clientItems: string[] = Array.isArray(setup.items) ? setup.items.map(String) : [];
        const newItem = clientItems.find((id) => !prevSet.has(id));
        setup.items = newItem ? [...prevItems, newItem] : prevItems;
        const clientHp = Math.trunc(Number(setup.hero.hp));
        setup.hero.hp = Number.isFinite(clientHp) && clientHp > 0 ? Math.min(maxHp, clientHp) : maxHp;
      }
    }
    if (endlessRouteNode) {
      const claim = await claimEndlessBattle(env, {
        userId: user.uid,
        runId,
        nodeIndex: endlessRouteNode.nodeIndex,
        battleId,
      });
      if (!claim.ok) {
        return apiError(409, "endless_battle_already_started", {
          battle_id: claim.battleId || undefined,
        });
      }
    }
    session = await startBattle(env, {
      userId: user.uid,
      battleId,
      runId,
      mode,
      stage,
      difficulty,
      hero,
      wave,
      endlessWave,
      endlessNode: endlessRouteNode?.nodeIndex || 0,
      endlessCycle: endlessRouteNode?.cycle || 0,
    }, setup as any);
    if (!session.ok) {
      if (endlessRouteNode) {
        await releaseEndlessBattleClaim(env, {
          userId: user.uid,
          runId,
          nodeIndex: endlessRouteNode.nodeIndex,
          battleId,
        });
      }
      return apiError(400, session.error);
    }
    if (endlessRouteNode && session.ok && session.battle.status === "active") {
      await bindEndlessBattle(env, {
        userId: user.uid,
        runId,
        nodeIndex: endlessRouteNode.nodeIndex,
        battleId,
        combatState: consumedCombatState || undefined,
      });
    }
  }
  const issued = await issueCombatTicket(env, {
    userId: user.uid,
    runId,
    battleId,
    mode,
    stage,
    difficulty,
    hero,
  });
  return json({
    ok: true,
    ticket: issued.ticket,
    run_id: runId,
    battle_id: battleId,
    protocol: issued.payload.v,
    sim_version: issued.payload.sim,
    config_tag: issued.payload.cfg,
    expires_in: 21600,
    ...(session && session.ok ? {
      battle: {
        battle_id: session.battle.battle_id,
        state_version: session.battle.state_version,
        status: session.battle.status,
        snapshot: session.battle.snapshot,
      },
    } : {}),
  });
}


