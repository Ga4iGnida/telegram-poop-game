import type { Env } from "../env";
import { first, jparse, run } from "../db/client";
import { getRaidEvent, getRaidLeaderboard, getRaidParticipant, syncRaidDamage, saveRaidProgressState, getRaidSoloRun, startRaidSoloRun, saveRaidSoloProgress, finishRaidSoloRun } from "../db/raid";
import { getOrCreateMetaProfile } from "../db/meta";
import { recordAnalyticsEvent } from "../db/analytics";
import { baseGameConfig } from "../game/config";
import { apiError, json, readJson, safeInt } from "../lib/http";
import { allowRate } from "../lib/rate-limit";
import { extractToken, gameUser, hasMaintenanceAccess, maintenanceState, resolveEventId } from "./common";

interface EventFeedBucket {
  seq: number;
  hits: Array<Record<string, any>>;
  lastSavedAt: number;
}

const HIT_FEEDS = new Map<string, EventFeedBucket>();

function getEventFeed(eventId: string): EventFeedBucket {
  const key = String(eventId || "").slice(0, 64);
  let bucket = HIT_FEEDS.get(key);
  if (!bucket) {
    bucket = { seq: 0, hits: [], lastSavedAt: 0 };
    HIT_FEEDS.set(key, bucket);
  }
  return bucket;
}

function raidFeedSettingsKey(eventId: string): string {
  return `raid_hit_feed:${String(eventId || "").slice(0, 64)}`;
}

function raidFeedStub(env: Env, eventId?: string): any {
  try {
    const key = eventId ? `raid:${String(eventId).slice(0, 64)}` : "global";
    return env.RAID_FEED ? env.RAID_FEED.get(env.RAID_FEED.idFromName(key)) : null;
  } catch {
    return null;
  }
}

/** Public polling is anonymous: brake it per client IP before any D1 query. */
function allowIpRate(req: Request, key: string, maxCalls: number): boolean {
  return allowRate(`ip:${key}:${req.headers.get("cf-connecting-ip") || "unknown"}`, maxCalls, 10_000);
}

async function readSoloBody(
  req: Request,
  env: Env,
  rateKey: string,
): Promise<{ data: Record<string, any>; uid: number; eventId: string; frozen: boolean; user: { username: string; displayName: string } } | Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const eventId = await resolveEventId(env, data.event_id);
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:${rateKey}`, 30, 10_000)) return apiError(429, "rate_limited");
  const prof = await getOrCreateMetaProfile(env, user.uid);
  if (!prof.story_cleared_tanya) return apiError(403, "act1_locked");
  return { data, uid: user.uid, eventId, frozen: maint.frozen, user: { username: user.username, displayName: user.displayName } };
}

export async function handleRaidState(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (!allowIpRate(req, "raid_state", 60)) return apiError(429, "rate_limited");
  const eventId = await resolveEventId(env, url.searchParams.get("event_id"));
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, url));
  const [raid, participant, leaderboard] = await Promise.all([
    getRaidEvent(env, eventId),
    user ? getRaidParticipant(env, eventId, user.uid, true, user.username, user.displayName) : Promise.resolve(null),
    getRaidLeaderboard(env, eventId, 50),
  ]);
  return json({ ok: true, raid, participant, leaderboard });
}

export async function handleRaidSync(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const eventId = await resolveEventId(env, data.event_id);
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:raid_sync`, 30, 10_000)) return apiError(429, "rate_limited");
  const prof = await getOrCreateMetaProfile(env, user.uid);
  if (!prof.story_cleared_tanya) return apiError(403, "act1_locked");

  const runId = String(data.run_id || "").trim().slice(0, 64);
  if (!runId) return apiError(400, "bad_run_id");

  if (maint.frozen) {
    const [ev, part, leaderboard] = await Promise.all([
      getRaidEvent(env, eventId),
      getRaidParticipant(env, eventId, user.uid, false),
      getRaidLeaderboard(env, eventId, 50),
    ]);
    return json({
      ok: true,
      frozen: true,
      raid: ev,
      best_run_damage: part?.best_run_damage || 0,
      today_best_damage: 0,
      delta: 0,
      participant: part,
      leaderboard,
    });
  }

  const rawCl = data.card_levels;
  const cardLevels = rawCl && typeof rawCl === "object" && !Array.isArray(rawCl)
    ? Object.fromEntries(Object.entries(rawCl).slice(0, 40).map(([k, v]) => [String(k).slice(0, 48), safeInt(v, 1, 10, 1)]))
    : undefined;
  const rawEc = data.extra_cards;
  const extraCards = Array.isArray(rawEc) ? rawEc.slice(0, 40).map((x) => String(x).slice(0, 48)) : undefined;

  const battleId = String(data.battle_id || "").trim().slice(0, 64);
  const raidBattle = battleId
    ? await first<{ damage: number; status: string }>(
        env,
        `SELECT damage, status FROM game_battles WHERE user_id = ? AND battle_id = ? AND run_id = ? AND mode = 'raid' LIMIT 1`,
        user.uid,
        battleId,
        runId,
      )
    : await first<{ damage: number; status: string }>(
        env,
        `SELECT damage, status FROM game_battles WHERE user_id = ? AND run_id = ? AND mode = 'raid' ORDER BY updated_at DESC LIMIT 1`,
        user.uid,
        runId,
      );
  const isVerified = Boolean(raidBattle);
  const runDamage = isVerified ? safeInt(raidBattle!.damage, 0, 5_000_000, 0) : 0;

  const res = await syncRaidDamage(env, {
    eventId,
    userId: user.uid,
    username: user.username,
    displayName: user.displayName,
    runDamage,
    runId,
    kentsKilled: safeInt(data.kents_killed, 0, 100, 0),
    runFinished: Boolean(data.run_finished),
    cardLevels,
    extraCards,
  });

  let metaRewards: Record<string, any> | null = null;
  if (isVerified && Boolean(data.run_finished) && res.delta > 0) {
    const { awardRunRewards } = await import("../db/meta");
    const { claimRunReward } = await import("../db/scores");
    const claimKey = `raid:${battleId || runId}`;
    const claimed = await claimRunReward(env, user.uid, runId, claimKey);
    if (claimed) {
      try {
        metaRewards = await awardRunRewards(env, {
          user_id: user.uid,
          damage: runDamage,
          turns: 1,
          mode: "raid",
          won: true,
          stage: 1,
          endless_wave: 0,
          battle_won: true,
          enemy_kind: "boss",
          combat_metrics_from_log: false,
          starter_lv1: false,
          fork_tug_pct: 0,
          run_id: runId,
          run_total: runDamage,
          difficulty: 0,
        });
      } catch (err) {
        const { run: dbRun } = await import("../db/client");
        await dbRun(env, "DELETE FROM game_run_reward_claims WHERE user_id = ? AND run_id = ? AND claim_key = ?", user.uid, runId, claimKey);
        throw err;
      }
    }
  }

  return json({
    ok: true,
    verification: isVerified ? "verified" : "unverified",
    verified: isVerified,
    reward_blocked: isVerified ? null : "unverified",
    raid: res.raid,
    best_run_damage: res.participant?.best_run_damage || 0,
    today_best_damage: res.todayBestDamage,
    today_damage: res.todayDamage,
    today_contribution: res.todayContribution,
    delta: res.delta,
    participant: res.participant,
    meta_rewards: metaRewards,
    ally_rewards: null,
    leaderboard: await getRaidLeaderboard(env, eventId, 50),
  });
}

export async function handleRaidRoulette(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 65536);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const eventId = await resolveEventId(env, data.event_id);
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (maint.frozen) return apiError(503, "frozen");
  if (!allowRate(`${user.uid}:raid_roulette`, 20, 10_000)) return apiError(429, "rate_limited");
  const prof = await getOrCreateMetaProfile(env, user.uid);
  if (!prof.story_cleared_tanya) return apiError(403, "act1_locked");

  const rawCl = data.card_levels;
  const cardLevels = rawCl && typeof rawCl === "object" && !Array.isArray(rawCl)
    ? Object.fromEntries(Object.entries(rawCl).slice(0, 40).map(([k, v]) => [String(k).slice(0, 48), safeInt(v, 1, 10, 1)]))
    : undefined;
  const extraCards = Array.isArray(data.extra_cards) ? data.extra_cards.slice(0, 40).map((x) => String(x).slice(0, 48)) : undefined;
  const seenStory = Array.isArray(data.seen_story) ? data.seen_story.slice(0, 30).map((x) => String(x).slice(0, 48)) : undefined;
  const participant = await saveRaidProgressState(env, eventId, user.uid, user.username, user.displayName, {
    append_roulette_id: String(data.bonus_id || "").slice(0, 48),
    card_levels: cardLevels,
    extra_cards: extraCards,
    seen_story: seenStory,
  });
  return json({ ok: true, participant });
}

export async function handleRaidHit(req: Request, env: Env): Promise<Response> {
  const parsed = await readJson<Record<string, any>>(req, 16384);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;
  const eventId = await resolveEventId(env, data.event_id);
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, new URL(req.url), data.token));
  if (!user) return apiError(403, "unauthorized");
  const maint = await maintenanceState(env);
  if (maint.active && !(await hasMaintenanceAccess(env, maint, user.uid, user.username))) return apiError(503, "maintenance");
  if (!allowRate(`${user.uid}:raid_hit`, 60, 10_000)) return apiError(429, "rate_limited");
  const prof = await getOrCreateMetaProfile(env, user.uid);
  if (!prof.story_cleared_tanya) return apiError(403, "act1_locked");
  const dmg = safeInt(data.dmg, 0, 99999, 0);
  const bucket = getEventFeed(eventId);
  if (dmg <= 0) return json({ ok: true, seq: bucket.seq });
  const entry = {
    user_id: user.uid,
    display_name: user.displayName.slice(0, 32),
    username: user.username.slice(0, 32),
    dmg,
    is_crit: Boolean(data.is_crit),
    is_ult: Boolean(data.is_ult),
    card_name: String(data.card_name || "").slice(0, 32),
    ts: Date.now() / 1000,
  };
  const stub = raidFeedStub(env, eventId);
  if (stub) {
    try {
      const res = await stub.fetch("https://raid-feed/hit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(entry),
      });
      if (res.ok) {
        const body = await res.json() as { seq?: number };
        return json({ ok: true, seq: Number(body.seq) || 0 });
      }
    } catch {
      // Fall back to the in-memory/Settings feed if the object is unavailable.
    }
  }
  bucket.seq += 1;
  bucket.hits.push({ ...entry, seq: bucket.seq });
  while (bucket.hits.length > 80) bucket.hits.shift();
  const nowMs = Date.now();
  if (nowMs - bucket.lastSavedAt >= 5000) {
    bucket.lastSavedAt = nowMs;
    try {
      await run(
        env,
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        raidFeedSettingsKey(eventId),
        JSON.stringify(bucket.hits.slice(-10)),
      );
    } catch {
      // Non-fatal: in-memory feed still works if settings table write is skipped.
    }
  }
  return json({ ok: true, seq: bucket.seq });
}

export async function handleRaidFeed(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (!allowIpRate(req, "raid_feed", 40)) return apiError(429, "rate_limited");
  const eventId = await resolveEventId(env, url.searchParams.get("event_id"));
  if (!eventId) return apiError(400, "bad_event");
  const user = await gameUser(env, extractToken(req, url));
  let since = Number(url.searchParams.get("since") || 0);
  if (!Number.isFinite(since)) since = 0;
  const bucket = getEventFeed(eventId);
  let feed = bucket.hits;
  let latestSeq = bucket.seq;
  let fromDo = false;
  const stub = raidFeedStub(env, eventId);
  if (stub) {
    try {
      const res = await stub.fetch(`https://raid-feed/hits?since=${encodeURIComponent(String(since))}`);
      if (res.ok) {
        const body = await res.json() as { hits?: Array<Record<string, any>>; latest_seq?: number };
        if (Array.isArray(body.hits)) {
          feed = body.hits;
          latestSeq = Number(body.latest_seq) || 0;
          fromDo = true;
        }
      }
    } catch {
      // Fall back to the local/global feed.
    }
  }
  if (!fromDo) {
    if (!bucket.hits.length) {
      try {
        const row = await first<{ value: string }>(
          env,
          "SELECT value FROM settings WHERE key = ?",
          raidFeedSettingsKey(eventId),
        );
        const saved = jparse<Array<Record<string, any>>>(row?.value, []);
        if (Array.isArray(saved) && saved.length) {
          bucket.hits.push(...saved);
          bucket.seq = Math.max(bucket.seq, ...saved.map((h) => Number(h.seq || 0)));
          latestSeq = bucket.seq;
        }
      } catch {
        // ignore cold-start hydration error
      }
    }
    feed = bucket.hits;
    latestSeq = bucket.seq;
  }
  const now = Date.now() / 1000;
  const hits = feed
    .filter((h) => h.seq > since && h.user_id !== (user?.uid || 0) && now - h.ts <= 35)
    .slice(-10)
    .map(({ ts, ...rest }) => rest);
  return json({ ok: true, raid: await getRaidEvent(env, eventId), hits, latest_seq: latestSeq });
}

export async function handleEventsHub(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  if (!allowIpRate(req, "events_hub", 30)) return apiError(429, "rate_limited");
  const user = await gameUser(env, extractToken(req, url));
  const cfg = baseGameConfig();
  const active: Array<Record<string, any>> = [];
  const archive: Array<Record<string, any>> = [];
  for (const eventCfg of cfg.raid_events || []) {
    const eid = String(eventCfg.id || eventCfg.event_id || "");
    if (!eid) continue;
    const [ev, leaderboard, run] = await Promise.all([
      getRaidEvent(env, eid),
      getRaidLeaderboard(env, eid, 10),
      user ? getRaidSoloRun(env, user.uid, eid) : Promise.resolve(null),
    ]);
    const solo = eventCfg.solo_config || {};
    const item: Record<string, any> = {
      event_id: eid,
      title: ev.title,
      boss_name: ev.boss_name,
      max_hp: ev.max_hp,
      current_hp: ev.current_hp,
      status: ev.status,
      kent_count: (eventCfg.kents || []).length,
      solo_config: { hp: solo.hp, kent_count: solo.kent_count, clear_tugriki: solo.clear_tugriki },
    };
    if (ev.status === "archived") item.hall_of_fame = ev.hall_of_fame;
    else item.leaderboard = leaderboard;
    if (user) item.my = { completions_count: run?.completions_count || 0, run_state: run?.run_state || null };
    (ev.status === "archived" ? archive : active).push(item);
  }
  return json({ ok: true, active, archive });
}

export async function handleSoloStart(req: Request, env: Env): Promise<Response> {
  const r = await readSoloBody(req, env, "raid_solo_start");
  if (r instanceof Response) return r;
  const run = await startRaidSoloRun(env, r.uid, r.eventId);
  return json({ ok: true, run });
}

export async function handleSoloProgress(req: Request, env: Env): Promise<Response> {
  const r = await readSoloBody(req, env, "raid_solo_progress");
  if (r instanceof Response) return r;
  if (r.frozen) return apiError(503, "frozen");
  const { clampSoloPayload } = await import("./common");
  const state = clampSoloPayload(r.data, r.eventId);
  const run = await saveRaidSoloProgress(env, r.uid, r.eventId, state);
  // Checkpoints are client-supplied and have no replay, so they cannot pay ally XP.
  return json({ ok: true, run, ally_rewards: null, reward_blocked: "unverified" });
}

export async function handleSoloFinish(req: Request, env: Env): Promise<Response> {
  const r = await readSoloBody(req, env, "raid_solo_finish");
  if (r instanceof Response) return r;
  if (r.frozen) return apiError(503, "frozen");
  const cfg = baseGameConfig();
  const eventCfg: any = (cfg.raid_events || []).find((e: any) => (e.id || e.event_id) === r.eventId) || {};
  const solo = eventCfg.solo_config || {};
  const battleId = String(r.data.battle_id || "").trim().slice(0, 64);
  const runId = String(r.data.run_id || "").trim().slice(0, 64);
  const verifiedBattle = battleId
    ? await first<{ damage: number }>(
        env,
        `SELECT damage FROM game_battles WHERE user_id = ? AND battle_id = ? AND mode = 'raid' AND status = 'finished' AND winner = 'hero' LIMIT 1`,
        r.uid,
        battleId,
      )
    : runId
      ? await first<{ damage: number }>(
          env,
          `SELECT damage FROM game_battles WHERE user_id = ? AND run_id = ? AND mode = 'raid' AND status = 'finished' AND winner = 'hero' ORDER BY updated_at DESC LIMIT 1`,
          r.uid,
          runId,
        )
      : null;

  if (verifiedBattle) {
    const res = await finishRaidSoloRun(env, r.uid, r.eventId, true, true);
    const tugriki = res.awarded ? Number(solo.clear_tugriki || 0) : 0;
    return json({
      ok: true,
      verification: "verified",
      verified: true,
      reward_blocked: null,
      rewards: res.awarded ? { tugriki } : null,
      completions_count: res.completions_count,
    });
  }

  const prior = await getRaidSoloRun(env, r.uid, r.eventId);
  const state = prior?.run_state || {};
  const proven = Number(state.phase_index) === 5 && typeof state.boss_hp === "number" && state.boss_hp === 0;
  const kents = Array.isArray(eventCfg.kents) ? eventCfg.kents : [];
  const kentCount = Number(solo.kent_count || kents.length || 0);
  const killed = Math.min(kents.length, Number(state.kents_killed) || 0);
  // The finish payload is a claim, not evidence. Reconstruct the damage ceiling from
  // the server-visible checkpoint: remaining boss HP plus the kents actually cleared.
  const bossDamage = Math.max(0, Number(solo.hp || 0) - Math.max(0, Number(state.boss_hp) || 0));
  // A finish is only credible if the run did the boss damage and cleared the required kents.
  const won = Boolean(r.data.won) && proven && bossDamage >= Number(solo.hp || 0) && killed >= kentCount;
  const res = await finishRaidSoloRun(env, r.uid, r.eventId, won, false);
  try {
    await recordAnalyticsEvent(env, "provisional_result", r.uid, JSON.stringify({
      mode: "raid_solo",
      event_id: r.eventId,
      won,
      reason: "client_checkpoint",
    }));
  } catch {}
  // Solo checkpoints are client-supplied. Completion can be recorded, but XP/Tugriki
  // stay blocked until the server can replay the run.
  return json({
    ok: true,
    verification: "provisional",
    verified: false,
    reward_blocked: "unverified",
    rewards: null,
    completions_count: res.completions_count,
  });
}

export async function handleRaidApi(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;
  if (m === "GET" && p === "/api/game/raid/state") return handleRaidState(req, env);
  if (m === "POST" && p === "/api/game/raid/sync") return handleRaidSync(req, env);
  if (m === "POST" && p === "/api/game/raid/roulette") return handleRaidRoulette(req, env);
  if (m === "POST" && p === "/api/game/raid/hit") return handleRaidHit(req, env);
  if (m === "GET" && p === "/api/game/raid/feed") return handleRaidFeed(req, env);
  if (m === "GET" && p === "/api/game/events/hub") return handleEventsHub(req, env);
  if (m === "POST" && p === "/api/game/raid/solo/start") return handleSoloStart(req, env);
  if (m === "POST" && p === "/api/game/raid/solo/progress") return handleSoloProgress(req, env);
  if (m === "POST" && p === "/api/game/raid/solo/finish") return handleSoloFinish(req, env);
  return null;
}

