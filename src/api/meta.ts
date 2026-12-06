import type { Env } from "../env";
import {
  getPlayerAllies, getTalentsState, unlockHero, handleCosmeticAction, unlockTalentNode,
  unlockAscendancyNode, resetTalents, resetHeroAscendancy, getOrCreateMetaProfile,
  getPlayerAchievements, claimAchievement, setActiveLoadout, ensureDailyQuests, claimDailyQuest,
} from "../db/meta";
import { getPlayerCards, getDailyShop, getPityStates, rerollDailyShop, buyDailyShopSlot, openCaseBanner } from "../db/shop";
import { getCampaignProgress } from "../db/campaign";
import { adjustRelation, getPlayerRelations } from "../db/relations";
import { apiError, json, readJson } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState } from "./common";

async function authBody(req: Request, env: Env): Promise<{ user: { uid: number; username: string }; data: Record<string, any> } | Response> {
  const parsed = await readJson<Record<string, any>>(req, 16384);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  if (!allowRate(`${user.uid}:meta`, 60, 10_000)) return apiError(429, "rate_limited");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  return { user: { uid: user.uid, username: user.username }, data };
}

async function metaBundle(env: Env, uid: number): Promise<Record<string, unknown>> {
  const profile = await getOrCreateMetaProfile(env, uid);
  const [talents, allies, cards, daily, pity, achievements, campaign, relations] = await Promise.all([
    getTalentsState(env, uid),
    getPlayerAllies(env, uid),
    getPlayerCards(env, uid),
    getDailyShop(env, uid),
    getPityStates(env, uid),
    getPlayerAchievements(env, uid),
    getCampaignProgress(env, uid, profile),
    getPlayerRelations(env, uid),
  ]);
  return { ok: true, profile, talents, allies, cards, daily_shop: daily, pity, achievements, daily_quests: ensureDailyQuests(profile.stats), campaign, relations };
}

export async function handleMetaState(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const user = await gameUser(env, extractToken(req, url));
  if (!user) return apiError(403, "unauthorized");
  if (!allowRate(`${user.uid}:meta_state`, 60, 10_000)) return apiError(429, "rate_limited");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  return json(await metaBundle(env, user.uid));
}

export async function handleMetaApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  if (req.method === "GET" && p === "/api/game/meta/state") return handleMetaState(req, env);

  if (req.method === "POST" && p.startsWith("/api/game/meta/")) {
    const auth = await authBody(req, env);
    if (auth instanceof Response) return auth;
    const { user, data } = auth;
    const uid = user.uid;

    if (p === "/api/game/meta/hero/unlock") {
      const res = await unlockHero(env, uid, String(data.hero_id || ""));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/cosmetic") {
      const res = await handleCosmeticAction(env, uid, String(data.slot || ""), String(data.cosmetic_id || ""));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/talents/unlock") {
      const res = await unlockTalentNode(env, uid, String(data.node_id || ""));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/talents/ascendancy") {
      const res = await unlockAscendancyNode(env, uid, String(data.ascendancy_id || ""), String(data.node_id || ""));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/talents/ascendancy/reset") {
      const res = await resetHeroAscendancy(env, uid, data.hero_id ? String(data.hero_id) : null);
      return json(res);
    }
    if (p === "/api/game/meta/talents/reset") {
      const res = await resetTalents(env, uid);
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/achievements/claim") {
      const res = await claimAchievement(env, uid, String(data.achievement_id || ""));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/daily-quest/claim") {
      const res = await claimDailyQuest(env, uid, String(data.quest_id || ""));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/loadout") {
      const res = await setActiveLoadout(env, uid, String(data.hero_id || ""), Array.isArray(data.allies) ? data.allies.map(String) : []);
      return json(res, { status: res.ok ? 200 : 400 });
    }
  }

  if (req.method === "POST" && p.startsWith("/api/game/shop/")) {
    const auth = await authBody(req, env);
    if (auth instanceof Response) return auth;
    const { user, data } = auth;
    const uid = user.uid;

    if (p === "/api/game/shop/daily/buy") {
      const res = await buyDailyShopSlot(env, uid, Number(data.slot));
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/shop/daily/reroll") {
      const res = await rerollDailyShop(env, uid);
      return json(res, { status: res.ok ? 200 : 400 });
    }
    if (p === "/api/game/meta/relations/event") {
      const fromId = String(data.from_id || "").trim().slice(0, 32);
      const toId = String(data.to_id || "").trim().slice(0, 32);
      const delta = Math.max(-50, Math.min(50, Math.trunc(Number(data.delta) || 0)));
      const flagKey = data.flag_key ? String(data.flag_key).trim().slice(0, 64) : undefined;
      const res = await adjustRelation(env, uid, fromId, toId, delta, flagKey);
      if (!res.ok) return json(res, { status: 400 });
      return json({ ok: true, applied: res.applied, row: res.row, relations: await getPlayerRelations(env, uid) });
    }
    if (p === "/api/game/shop/case/open") {
      const count = Number(data.count) === 5 ? 5 : 1;
      const res = await openCaseBanner(
        env,
        uid,
        String(data.banner_id || ""),
        count,
        data.purchase_id,
      );
      return json(res, { status: res.ok ? 200 : 400 });
    }
  }

  return null;
}

