import type { Env } from "../env";
import { gameUser, extractToken, maintenanceState, hasMaintenanceAccess } from "./common";
import { apiError, json, readJson, safeInt } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { baseGameConfig } from "../game/config";
import {
  buyEndlessTraderItem,
  chooseEndlessNode,
  completeEndlessNoncombat,
  getEndlessRoute,
  startEndlessRoute,
  isEndlessCombatKind,
} from "../combat/endless";

async function auth(req: Request, env: Env, body?: Record<string, any>) {
  const user = await gameUser(env, extractToken(req, new URL(req.url), body?.token));
  if (!user) return { error: apiError(403, "unauthorized") } as const;
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) {
    return { error: apiError(503, "maintenance") } as const;
  }
  return { user } as const;
}

function routeResponse(route: Awaited<ReturnType<typeof startEndlessRoute>>) {
  return { ok: true, endless: route, run_id: route.run_id, protocol: "endless-v2" };
}

export async function handleEndlessStart(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const authResult = await auth(req, env, body);
  if ("error" in authResult) return authResult.error as Response;
  const user = authResult.user;
  if (!allowRate(`${user.uid}:endless-start`, 10, 60_000)) return apiError(429, "rate_limited");
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const hero = String(body.hero_id || "tanya").trim().slice(0, 32);
  const heroes = (baseGameConfig() as any).heroes || {};
  if (!heroes[hero]) return apiError(400, "bad_hero");
  try {
    const route = await startEndlessRoute(env, {
      userId: user.uid,
      runId,
      hero,
      heroHp: safeInt(body.hero_hp, 1, 99999, 1),
      heroMaxHp: safeInt(body.hero_max_hp, 1, 99999, 1),
    });
    return json(routeResponse(route));
  } catch {
    return apiError(409, "endless_start_conflict");
  }
}

export async function handleEndlessState(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const authResult = await auth(req, env);
  if ("error" in authResult) return authResult.error as Response;
  const user = authResult.user;
  if (!allowRate(`${user.uid}:endless-state`, 90, 60_000)) return apiError(429, "rate_limited");
  const runId = String(url.searchParams.get("run_id") || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const row = await getEndlessRoute(env, user.uid, runId);
  if (!row) return apiError(404, "endless_not_started");
  const route = await startEndlessRoute(env, {
    userId: user.uid,
    runId,
    hero: row.hero,
    heroHp: row.hero_hp,
    heroMaxHp: row.hero_max_hp,
  });
  return json(routeResponse(route));
}

export async function handleEndlessChoose(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const authResult = await auth(req, env, body);
  if ("error" in authResult) return authResult.error as Response;
  const user = authResult.user;
  if (!allowRate(`${user.uid}:endless-choose`, 30, 60_000)) return apiError(429, "rate_limited");
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const result = await chooseEndlessNode(env, {
    userId: user.uid,
    runId,
    choice: String(body.choice || ""),
  });
  if (!result.ok) return apiError(409, result.error);
  return json(routeResponse(result.route));
}

export async function handleEndlessTrader(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const authResult = await auth(req, env, body);
  if ("error" in authResult) return authResult.error as Response;
  const user = authResult.user;
  if (!allowRate(`${user.uid}:endless-trader`, 30, 60_000)) return apiError(429, "rate_limited");
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const result = await buyEndlessTraderItem(env, {
    userId: user.uid,
    runId,
    itemId: String(body.item_id || body.choice || ""),
  });
  if (!result.ok) return apiError(409, result.error);
  return json(routeResponse(result.route));
}

export async function handleEndlessComplete(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 8192);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const authResult = await auth(req, env, body);
  if ("error" in authResult) return authResult.error as Response;
  const user = authResult.user;
  if (!allowRate(`${user.uid}:endless-complete`, 30, 60_000)) return apiError(429, "rate_limited");
  const runId = String(body.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");
  const result = await completeEndlessNoncombat(env, {
    userId: user.uid,
    runId,
    transitionId: String(body.transition_id || ""),
    choice: String(body.choice || ""),
    target: body.target === undefined ? undefined : String(body.target),
    expectedVersion: body.expected_version === undefined
      ? undefined
      : safeInt(body.expected_version, 0, 1_000_000_000, 0),
  });
  if (!result.ok) return apiError(409, result.error);
  return json(routeResponse(result.route));
}

/** Called from /run/start to bind a battle to the server-owned node. */
export async function getEndlessNodeForBattle(
  env: Env,
  userId: number,
  runId: string,
): Promise<{ cycle: number; nodeIndex: number; kind: string; node: any; activeBattleId: string | null } | null> {
  const row = await getEndlessRoute(env, userId, runId);
  if (!row || row.node_status !== "active" || !row.current_node_json) return null;
  if (!isEndlessCombatKind(row.current_kind)) return null;
  try {
    return {
      cycle: Number(row.cycle) || 1,
      nodeIndex: Number(row.node_index) || 0,
      kind: String(row.current_kind || ""),
      node: JSON.parse(row.current_node_json),
      activeBattleId: row.active_battle_id || null,
    };
  } catch {
    return null;
  }
}
