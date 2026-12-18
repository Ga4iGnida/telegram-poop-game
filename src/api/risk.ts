import type { Env } from "../env";
import { jparse, run } from "../db/client";
import { beginRiskPurchase, completeRiskPurchase, getRiskResult, type RiskResult } from "../db/risk";
import { getGameRun } from "../db/scores";
import { getEndlessRoute } from "../combat/endless";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser } from "./common";

// "Second wind" risk purchase for story and endless runs.

export async function handleRiskChoice(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), body.token));
  if (!user) return apiError(403, "unauthorized");
  if (!allowRate(`${user.uid}:risk`, 10, 60_000)) return apiError(429, "rate_limited");

  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const purchaseId = String(body.purchase_id || crypto.randomUUID()).trim().slice(0, 64);
  if (!purchaseId) return apiError(400, "bad_purchase_id");

  const saved = await getRiskResult(env, user.uid, purchaseId);
  if (saved?.status === "completed" && saved.result) {
    const r = saved.result;
    return json({ ok: true, purchase_id: r.purchase_id, token: r.purchase_id, run_id: r.run_id, mode: r.mode, hp: r.hp, buff: r.buff });
  }

  const saveRaw = await getGameRun(env, user.uid);
  const save = jparse<Record<string, any> | null>(saveRaw, null);
  const endlessRoute = await getEndlessRoute(env, user.uid, runId);
  if (endlessRoute && (!save || String(save.mode || "") === "endless" || save.endlessServer)) {
    if (endlessRoute.status !== "active") return apiError(400, "risk_run_inactive");
    if (endlessRoute.active_battle_id) return apiError(409, "risk_in_battle");
    const hpBefore = Math.trunc(Number(endlessRoute.hero_hp));
    if (!Number.isFinite(hpBefore) || hpBefore <= 10) return apiError(400, "risk_hp_too_low");
    const combat = jparse<Record<string, any>>(endlessRoute.combat_state_json, {});
    if (combat.risk_buff && String(combat.risk_buff.token || "") !== purchaseId) {
      return apiError(409, "risk_already_active");
    }
    let hp = hpBefore;
    if (String(combat.risk_buff?.token || "") !== purchaseId) {
      hp = hpBefore - 10;
      const nextCombat = { ...combat, risk_buff: { pct: 0.15, turns: 2, token: purchaseId } };
      const changed = await run(
        env,
        `UPDATE game_endless_runs
            SET hero_hp = ?, combat_state_json = ?, state_version = state_version + 1,
                updated_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND run_id = ? AND status = 'active'
            AND active_battle_id IS NULL AND hero_hp = ?`,
        hp,
        JSON.stringify(nextCombat),
        user.uid,
        runId,
        hpBefore,
      );
      if (!changed) {
        const latest = await getEndlessRoute(env, user.uid, runId);
        const latestCombat = jparse<Record<string, any>>(latest?.combat_state_json, {});
        if (!latest || String(latestCombat.risk_buff?.token || "") !== purchaseId) {
          return apiError(409, "risk_state_conflict");
        }
        hp = Math.trunc(Number(latest.hero_hp) || hp);
      }
    }
    const result: RiskResult = {
      purchase_id: purchaseId,
      run_id: runId,
      mode: "endless",
      hp,
      buff: { pct: 0.15, turns: 2 },
    };
    await beginRiskPurchase(env, user.uid, purchaseId, runId);
    await completeRiskPurchase(env, user.uid, result);
    return json({ ok: true, token: purchaseId, ...result });
  }

  if (!save || String(save.runId || save.run_id || "") !== runId) {
    return apiError(400, "risk_no_active_run");
  }
  if (String(save.mode || "story") === "raid" || save.raid) return apiError(400, "risk_not_raid");
  const hero = save.hero && typeof save.hero === "object" ? save.hero as Record<string, any> : null;
  if (!hero) return apiError(400, "risk_no_hero");
  const hpBefore = Math.trunc(Number(hero.hp));
  if (!Number.isFinite(hpBefore) || hpBefore <= 10) return apiError(400, "risk_hp_too_low");
  if (String(save.riskPurchaseId || "") !== purchaseId
    && (save.riskDmgBuff || Number(hero.heroDmgBuffTurns) > 0)) {
    return apiError(409, "risk_already_active");
  }

  let hp = hpBefore;
  if (String(save.riskPurchaseId || "") !== purchaseId) {
    hp = hpBefore - 10;
    const next = {
      ...save,
      hero: { ...hero, hp },
      riskDmgBuff: { pct: 0.15, turns: 2, token: purchaseId },
      riskPurchaseId: purchaseId,
    };
    const changed = await run(
      env,
      `UPDATE game_saves SET save_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND save_json = ?`,
      JSON.stringify(next),
      user.uid,
      saveRaw,
    );
    if (!changed) {
      const latestRaw = await getGameRun(env, user.uid);
      const latest = jparse<Record<string, any> | null>(latestRaw, null);
      if (!latest || String(latest.riskPurchaseId || "") !== purchaseId) {
        return apiError(409, "risk_state_conflict");
      }
      hp = Math.trunc(Number(latest.hero?.hp) || hp);
    }
  }

  const result: RiskResult = {
    purchase_id: purchaseId,
    run_id: runId,
    mode: "story",
    hp,
    buff: { pct: 0.15, turns: 2 },
  };
  await beginRiskPurchase(env, user.uid, purchaseId, runId);
  await completeRiskPurchase(env, user.uid, result);
  return json({ ok: true, token: purchaseId, ...result });
}
