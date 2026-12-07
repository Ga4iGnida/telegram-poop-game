import { baseGameConfig } from "../game/config";
import type { Env } from "../env";
import type { AnyObj, RaidEvent, RaidLeaderboardRow, RaidParticipant } from "../types";
import { all, batch, first, jparse, run, stmt } from "./client";

/** Participant row plus the per-day view the Python module returned alongside it. */
export interface RaidParticipantView extends RaidParticipant {
  raid_progress: AnyObj;
  today_best_damage: number;
  today_damage: number;
  today_contribution: number;
  trimmed_roulettes: number;
}

export interface RaidDailyStats {
  best_damage: number;
  damage_sum: number;
  last_run_damage: number;
}

export interface RaidSoloRun {
  run_state: AnyObj;
  completions_count: number;
}

export interface RaidSoloFinishResult {
  run: RaidSoloRun | null;
  awarded: boolean;
  reward_eligible: boolean;
  completions_count: number;
}

const RAID_DAILY_CAP = 150_000;
const RAID_DAILY_OVERFLOW_RATE = 0.05;

const ROULETTE_BONUS_STATS: Record<string, [string, number]> = {
  max_hp_15: ["max_hp", 15],
  dmg_pct_20: ["dmg_pct", 0.2],
  crit_15: ["crit", 0.15],
  energy_1: ["energy", 1],
  start_block_5: ["turn_block", 5],
  vamp_2: ["lifesteal", 2],
  poison_hit_2: ["on_hit_poison", 2],
  ally_haste_1: ["ally_cd_reduce", 1],
  rage_50: ["rage_mult", 0.5],
  ult_boost_35: ["ult_mult", 0.35],
};

// Anti-cheat: bonuses are recomputed from history only, never from a client-supplied JSON.
const ROULETTE_INT_STATS = ["max_hp", "energy", "turn_block", "lifesteal", "on_hit_poison", "ally_cd_reduce"];
const ROULETTE_CAPS: Record<string, number> = { crit: 0.6, turn_block: 200 };

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Python int(): truncates numbers, accepts integer strings, rejects everything else. */
function pythonInt(val: unknown): number | null {
  if (typeof val === "number") return Number.isFinite(val) ? Math.trunc(val) : null;
  if (typeof val === "boolean") return val ? 1 : 0;
  if (typeof val === "string") {
    const s = val.trim();
    return /^[+-]?\d+$/.test(s) ? Number(s) : null;
  }
  return null;
}

function jsonList(raw: unknown): any[] {
  const v = jparse<unknown>(raw, []);
  return Array.isArray(v) ? v : [];
}

function jsonObj(raw: unknown): AnyObj {
  const v = jparse<unknown>(raw, {});
  return v && typeof v === "object" && !Array.isArray(v) ? (v as AnyObj) : {};
}

/** Same as jsonObj but also accepts an already-parsed object (jparse only parses strings). */
function asObj(raw: unknown): AnyObj {
  if (typeof raw === "string") return jsonObj(raw);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as AnyObj) : {};
}

export function raidPoolContribution(totalDamage: number): number {
  const d = Math.max(0, Math.trunc(Number(totalDamage) || 0));
  const capped = Math.min(d, RAID_DAILY_CAP) + RAID_DAILY_OVERFLOW_RATE * Math.max(0, d - RAID_DAILY_CAP);
  return Math.floor(capped + 0.5);
}

/** Daily keys roll over at UTC+7 (the audience timezone), not at the Worker's UTC midnight. */
export function raidTodayKey(): string {
  return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
}

export function raidEventConfig(_env: Env, eventId: string): AnyObj {
  const events = (baseGameConfig().raid_events || []) as AnyObj[];
  return events.find((e) => e.id === eventId || e.event_id === eventId) || {};
}

function kentCount(env: Env, eventId: string): number {
  const cfg = raidEventConfig(env, eventId);
  if (!Object.keys(cfg).length) return 5;
  return Math.max(1, Array.isArray(cfg.kents) ? cfg.kents.length : 0);
}

function generateKentOrder(env: Env, eventId: string): number[] {
  const n = kentCount(env, eventId);
  const out: number[] = [];
  for (let cycle = 0; cycle < 4; cycle++) {
    const chunk = Array.from({ length: n }, (_, i) => i);
    for (let i = chunk.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [chunk[i], chunk[j]] = [chunk[j], chunk[i]];
    }
    out.push(...chunk);
  }
  return out;
}

function parseKentOrder(env: Env, raw: unknown, eventId: string): number[] {
  if (!raw) return [];
  const n = kentCount(env, eventId);
  // Legacy Vlad rows could be one entry short of the full 4-cycle order (19 of 20).
  const minLen = n >= 5 ? 4 * n - 1 : 4 * n;
  const arr = jparse<unknown>(raw, null);
  if (
    Array.isArray(arr) &&
    arr.length >= minLen &&
    arr.every((x) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < n)
  ) {
    return arr as number[];
  }
  return [];
}

function kentLimit(env: Env, eventId: string): number {
  const n = kentCount(env, eventId);
  return n === 5 ? 20 : 2 * n + 9;
}

/** How many kents the server's boss HP progression has unlocked (5% of max HP per kent). */
function kentBracket(eventMaxHp: number, currentHp: number): number {
  const max = Math.max(1, Math.trunc(Number(eventMaxHp) || 0));
  const cur = Math.max(0, Math.min(max, Math.trunc(Number(currentHp) || 0)));
  if (cur <= 0) return 20;
  return Math.min(20, Math.floor((max - cur) / Math.max(1, max * 0.05)));
}

/**
 * Plausible ceiling for one run report. A run cannot out-damage the whole enemy line;
 * the daily pool cap is the tighter (and effectively anti-farm) bound.
 */
function raidRunDamageCap(env: Env, eventId: string, eventMaxHp: number): number {
  const cfg = raidEventConfig(env, eventId);
  const kentHp = (Array.isArray(cfg.kents) ? cfg.kents : []).reduce(
    (sum, k) => sum + Math.max(0, Number(k?.max_hp) || 0),
    0,
  );
  const bossHp = Math.max(1, Number((cfg.boss || {}).max_hp) || Number(eventMaxHp) || 500_000);
  return Math.max(10_000, Math.min(bossHp + kentHp + 1_000, RAID_DAILY_CAP));
}

function unlockStep(env: Env, eventId: string): number {
  const n = kentCount(env, eventId);
  return n === 5 ? 5 : Math.floor(100 / n);
}

function recomputeRaidBonuses(history: string[]): AnyObj {
  const bonuses: AnyObj = {
    max_hp: 0,
    dmg_pct: 0,
    crit: 0,
    energy: 0,
    turn_block: 0,
    lifesteal: 0,
    on_hit_poison: 0,
    ally_cd_reduce: 0,
    rage_mult: 0,
    ult_mult: 0,
  };
  const repeats: Record<string, number> = {};
  for (const bid of history) {
    if (!hasOwn(ROULETTE_BONUS_STATS, bid)) continue;
    const [stat, val] = ROULETTE_BONUS_STATS[bid];
    const n = repeats[bid] || 0;
    repeats[bid] = n + 1;
    bonuses[stat] = Number(bonuses[stat]) + Number(val) * 0.5 ** n;
  }
  for (const stat of ROULETTE_INT_STATS) bonuses[stat] = Math.floor(Number(bonuses[stat]) + 0.5);
  for (const [stat, cap] of Object.entries(ROULETTE_CAPS)) bonuses[stat] = Math.min(Number(bonuses[stat]), cap);
  for (const stat of ["dmg_pct", "crit", "rage_mult", "ult_mult"]) {
    bonuses[stat] = Math.round(Number(bonuses[stat]) * 1e4) / 1e4;
  }
  return bonuses;
}

export function normalizeRaidProgress(raw: unknown): AnyObj {
  const src = asObj(raw);
  const hist = (Array.isArray(src.roulette_history) ? src.roulette_history : [])
    .map((x: unknown) => String(x))
    .filter((x: string) => hasOwn(ROULETTE_BONUS_STATS, x));
  const lvls: Record<string, number> = {};
  const rawLevels = asObj(src.card_levels);
  for (const [k, v] of Object.entries(rawLevels)) {
    const n = pythonInt(v);
    if (k && n !== null) lvls[k] = Math.max(1, Math.min(10, n));
  }
  const extra = (Array.isArray(src.extra_cards) ? src.extra_cards : [])
    .filter((c: unknown): c is string => typeof c === "string" && !!c)
    .slice(0, 40);
  const seenStory: string[] = [];
  for (const sk of Array.isArray(src.seen_story) ? src.seen_story : []) {
    if (typeof sk === "string" && sk && !seenStory.includes(sk)) seenStory.push(sk);
  }
  return {
    roulette_history: hist,
    bonuses: recomputeRaidBonuses(hist),
    card_levels: lvls,
    extra_cards: extra,
    seen_story: seenStory.slice(0, 20),
  };
}

export async function getActiveEventId(env: Env): Promise<string> {
  const row = await first<{ event_id: string }>(
    env,
    "SELECT event_id FROM raid_events WHERE status = 'active' ORDER BY event_id LIMIT 1",
  );
  return row?.event_id ? String(row.event_id) : "sonya_syphilis";
}

export async function getRaidEvent(env: Env, eventId?: string | null): Promise<RaidEvent> {
  const eid = eventId || (await getActiveEventId(env));
  const row = await first<Record<string, any>>(
    env,
    "SELECT event_id, active, title, boss_name, max_hp, current_hp, status, hall_of_fame, solo_config FROM raid_events WHERE event_id = ?",
    eid,
  );
  if (row) {
    return {
      event_id: String(row.event_id),
      active: Boolean(row.active),
      title: row.title || "Бывший из общего чата",
      boss_name: row.boss_name || "Влад (Созвон)",
      max_hp: Number(row.max_hp || 500000),
      current_hp: Math.max(0, row.current_hp == null ? 500000 : Number(row.current_hp)),
      status: row.status || (row.active ? "active" : "archived"),
      hall_of_fame: jsonList(row.hall_of_fame),
      solo_config: jsonObj(row.solo_config),
    };
  }
  const cfg = raidEventConfig(env, eid);
  const boss = cfg.boss || {};
  return {
    event_id: eid,
    active: true,
    title: cfg.title || "Бывший из общего чата",
    boss_name: boss.name || "Влад (Созвон)",
    max_hp: 500000,
    current_hp: 500000,
    status: "active",
    hall_of_fame: [],
    solo_config: { ...(cfg.solo_config || {}) },
  };
}

export async function setEventStatus(env: Env, eventId: string, status: string): Promise<void> {
  const st = status === "active" ? "active" : "archived";
  await run(
    env,
    "UPDATE raid_events SET status = ?, active = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ?",
    st,
    st === "active" ? 1 : 0,
    eventId,
  );
}

export async function setActiveEvent(env: Env, eventId: string): Promise<boolean> {
  const cfg = raidEventConfig(env, eventId);
  if (!Object.keys(cfg).length) return false;
  const title = cfg.title || eventId;
  const bossName = (cfg.boss || {}).name || title;
  const defaultHp = eventId === "sonya_syphilis" ? 5000000 : 500000;
  await batch(env, [
    stmt(
      env,
      "UPDATE raid_events SET status = 'archived', active = 0, updated_at = CURRENT_TIMESTAMP WHERE event_id != ?",
      eventId,
    ),
    stmt(
      env,
      `INSERT INTO raid_events (event_id, active, status, title, boss_name, max_hp, current_hp, updated_at)
       VALUES (?, 1, 'active', ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(event_id) DO UPDATE SET
         active = 1, status = 'active', updated_at = CURRENT_TIMESTAMP`,
      eventId,
      title,
      bossName,
      defaultHp,
      defaultHp,
    ),
  ]);
  return true;
}

export async function getEventSoloStats(
  env: Env,
  eventId?: string | null,
): Promise<{ players: number; completions: number }> {
  const eid = eventId || (await getActiveEventId(env));
  const row = await first<{ players: number; completions: number }>(
    env,
    "SELECT COUNT(*) AS players, COALESCE(SUM(completions_count), 0) AS completions FROM raid_solo_runs WHERE event_id = ?",
    eid,
  );
  return { players: Number(row?.players || 0), completions: Number(row?.completions || 0) };
}

export async function updateRaidEvent(
  env: Env,
  eventId: string | null | undefined,
  opts: { active?: boolean; max_hp?: number; current_hp?: number },
): Promise<void> {
  const eid = eventId || (await getActiveEventId(env));
  const cur = await getRaidEvent(env, eid);
  const newActive = opts.active === undefined ? (cur.active ? 1 : 0) : opts.active ? 1 : 0;
  const maxRaw = opts.max_hp === undefined ? cur.max_hp : Number(opts.max_hp);
  const newMax = Math.max(1000, Number.isFinite(maxRaw) ? Math.trunc(maxRaw) : cur.max_hp);
  const curRaw = opts.current_hp === undefined ? cur.current_hp : Number(opts.current_hp);
  const newCur = Math.max(0, Math.min(newMax, Number.isFinite(curRaw) ? Math.trunc(curRaw) : newMax));
  await run(
    env,
    `INSERT INTO raid_events (event_id, active, title, boss_name, max_hp, current_hp, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(event_id) DO UPDATE SET
       active = excluded.active,
       max_hp = excluded.max_hp,
       current_hp = excluded.current_hp,
       updated_at = CURRENT_TIMESTAMP`,
    eid,
    newActive,
    cur.title,
    cur.boss_name,
    newMax,
    newCur,
  );
}

interface ParticipantRow {
  user_id: number;
  username: string | null;
  display_name: string | null;
  best_run_damage: number | null;
  total_damage: number | null;
  runs_count: number | null;
  kents_killed: number | null;
  unlocked_pct: number | null;
  kent_order: string | null;
  raid_state_json: string | null;
  last_run_id: string | null;
  last_run_credited: number | null;
  verification_status: string | null;
}

const PARTICIPANT_COLUMNS =
  "user_id, username, display_name, best_run_damage, total_damage, runs_count, kents_killed, unlocked_pct, kent_order, raid_state_json, last_run_id, last_run_credited, verification_status";

async function queryParticipant(env: Env, eventId: string, userId: number): Promise<ParticipantRow | null> {
  return first<ParticipantRow>(
    env,
    `SELECT ${PARTICIPANT_COLUMNS} FROM raid_participants WHERE event_id = ? AND user_id = ?`,
    eventId,
    userId,
  );
}

export async function getRaidParticipant(
  env: Env,
  eventId: string | null | undefined,
  userId: number,
  createIfMissing = false,
  username = "",
  displayName = "",
): Promise<RaidParticipantView | null> {
  const eid = eventId || (await getActiveEventId(env));
  const uid = Number(userId);
  if (!uid) return null;
  let row = await queryParticipant(env, eid, uid);
  if (!row) {
    if (!createIfMissing) return null;
    const order = generateKentOrder(env, eid);
    await run(
      env,
      `INSERT INTO raid_participants
         (event_id, user_id, username, display_name, best_run_damage, total_damage, runs_count, kents_killed, unlocked_pct, kent_order, raid_state_json, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, 0, 100, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(event_id, user_id) DO NOTHING`,
      eid,
      uid,
      username || "",
      displayName || "Игрок",
      JSON.stringify(order),
      JSON.stringify(normalizeRaidProgress({})),
    );
    row = await queryParticipant(env, eid, uid);
    if (!row) return null;
  }

  const kentsKilled = Number(row.kents_killed || 0);
  let order = parseKentOrder(env, row.kent_order, eid);
  if (!order.length) {
    order = generateKentOrder(env, eid);
    await run(
      env,
      "UPDATE raid_participants SET kent_order = ? WHERE event_id = ? AND user_id = ? AND (kent_order IS NULL OR kent_order = '')",
      JSON.stringify(order),
      eid,
      uid,
    );
  }

  const progress = normalizeRaidProgress(row.raid_state_json);
  const daily = await getRaidDailyStats(env, eid, uid);
  let trimmed = 0;
  if (progress.roulette_history.length > kentsKilled) {
    trimmed = progress.roulette_history.length - kentsKilled;
    const hist = progress.roulette_history.slice(0, kentsKilled);
    progress.roulette_history = hist;
    progress.bonuses = recomputeRaidBonuses(hist);
  }

  return {
    event_id: eid,
    user_id: Number(row.user_id),
    username: row.username || "",
    display_name: row.display_name || "Игрок",
    best_run_damage: Number(row.best_run_damage || 0),
    total_damage: Number(row.total_damage || 0),
    runs_count: Number(row.runs_count || 0),
    kents_killed: kentsKilled,
    unlocked_pct: row.unlocked_pct == null ? 100 : Number(row.unlocked_pct),
    kent_order: order,
    raid_state: progress,
    raid_progress: progress,
    last_run_id: row.last_run_id || "",
    last_run_credited: Number(row.last_run_credited || 0),
    verification_status: String(row.verification_status || "legacy"),
    today_best_damage: daily.best_damage,
    today_damage: daily.damage_sum,
    today_contribution: raidPoolContribution(daily.damage_sum),
    trimmed_roulettes: trimmed,
  };
}

export async function saveRaidProgressState(
  env: Env,
  eventId: string | null | undefined,
  userId: number,
  username: string,
  displayName: string,
  opts: {
    append_roulette_id?: string | null;
    card_levels?: Record<string, number>;
    extra_cards?: string[];
    seen_story?: string[];
  },
): Promise<RaidParticipant | null> {
  const eid = eventId || (await getActiveEventId(env));
  const uid = Number(userId);
  if (!uid) return null;
  const p = await getRaidParticipant(env, eid, uid, true, username, displayName);
  const prog = normalizeRaidProgress(p?.raid_progress || {});
  const kentsKilled = p?.kents_killed || 0;
  let hist: string[] = prog.roulette_history;

  if (opts.append_roulette_id && hasOwn(ROULETTE_BONUS_STATS, opts.append_roulette_id)) {
    // shortcut: roulettes are bounded by lifetime kents, not the current run; the roulette
    // route has no run id yet, so a per-run check needs a frontend change.
    if (hist.length < kentsKilled) hist.push(opts.append_roulette_id);
  }
  if (hist.length > kentsKilled) hist = hist.slice(0, kentsKilled);
  prog.roulette_history = hist;

  if (opts.card_levels && typeof opts.card_levels === "object") {
    const merged = { ...(prog.card_levels as Record<string, number>) };
    for (const [k, v] of Object.entries(opts.card_levels)) {
      const n = pythonInt(v);
      if (k && n !== null) merged[k] = Math.max(merged[k] ?? 1, Math.max(1, Math.min(10, n)));
    }
    prog.card_levels = merged;
  }

  if (Array.isArray(opts.extra_cards)) {
    const merged = [...(prog.extra_cards as string[])];
    const seen: Record<string, number> = {};
    for (const cid of merged) seen[cid] = (seen[cid] || 0) + 1;
    const incoming: Record<string, number> = {};
    for (const cid of opts.extra_cards) if (typeof cid === "string" && cid) incoming[cid] = (incoming[cid] || 0) + 1;
    for (const [cid, count] of Object.entries(incoming)) {
      const need = count - (seen[cid] || 0);
      for (let i = 0; i < Math.max(0, need); i++) {
        if (merged.length < 40) merged.push(cid);
      }
    }
    prog.extra_cards = merged;
  }

  if (Array.isArray(opts.seen_story)) {
    const merged = [...((prog.seen_story as string[]) || [])];
    for (const sk of opts.seen_story) {
      if (typeof sk === "string" && sk && !merged.includes(sk) && merged.length < 20) merged.push(sk);
    }
    prog.seen_story = merged;
  }

  prog.bonuses = recomputeRaidBonuses(hist);
  // Last-write-wins: a concurrent save can drop a buff, never duplicate one (history is capped by kents_killed).
  await run(
    env,
    "UPDATE raid_participants SET raid_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ? AND user_id = ?",
    JSON.stringify(prog),
    eid,
    uid,
  );
  return getRaidParticipant(env, eid, uid, false);
}

export async function getRaidDailyStats(
  env: Env,
  eventId: string | null | undefined,
  userId: number,
  dayKey?: string,
): Promise<RaidDailyStats> {
  const eid = eventId || (await getActiveEventId(env));
  const dk = dayKey || raidTodayKey();
  if (!userId) return { best_damage: 0, damage_sum: 0, last_run_damage: 0 };
  const row = await first<{ best_damage: number; damage_sum: number; last_run_damage: number }>(
    env,
    "SELECT best_damage, damage_sum, last_run_damage FROM raid_daily WHERE event_id = ? AND user_id = ? AND day_key = ?",
    eid,
    Number(userId),
    dk,
  );
  return {
    best_damage: Number(row?.best_damage || 0),
    damage_sum: Number(row?.damage_sum || 0),
    last_run_damage: Number(row?.last_run_damage || 0),
  };
}

export async function getRaidDailyBest(
  env: Env,
  eventId: string | null | undefined,
  userId: number,
  dayKey?: string,
): Promise<number> {
  return (await getRaidDailyStats(env, eventId, userId, dayKey)).best_damage;
}

interface DailyApplied {
  before: number;
  after: number;
  best: number;
}

/**
 * Adds the run increment to today's damage_sum with a CAS on the previously read row, so the
 * returned before/after pair is exact even when two syncs for one user overlap. The last attempt
 * drops the CAS guard: a lost race may over-count a duplicate report, but never loses damage.
 */
async function applyDailyDamage(
  env: Env,
  eventId: string,
  userId: number,
  dayKey: string,
  runDamage: number,
  sameRun: boolean,
): Promise<DailyApplied> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await first<{ best_damage: number; damage_sum: number; last_run_damage: number }>(
      env,
      "SELECT best_damage, damage_sum, last_run_damage FROM raid_daily WHERE event_id = ? AND user_id = ? AND day_key = ?",
      eventId,
      userId,
      dayKey,
    );
    if (!row) {
      // A run first reported on an earlier day must not re-count its full damage against a
      // fresh daily row: carry the previous day's run watermark and credit only the growth.
      let inc = runDamage;
      let watermark = runDamage;
      if (sameRun) {
        const prevDay = await first<{ last_run_damage: number }>(
          env,
          "SELECT last_run_damage FROM raid_daily WHERE event_id = ? AND user_id = ? AND day_key < ? ORDER BY day_key DESC LIMIT 1",
          eventId,
          userId,
          dayKey,
        );
        const carry = Math.max(0, Number(prevDay?.last_run_damage || 0));
        inc = Math.min(RAID_DAILY_CAP, Math.max(0, runDamage - carry));
        // The watermark never moves backwards: a stale sync must not let a later one re-credit.
        watermark = Math.max(carry, runDamage);
      }
      const inserted = await run(
        env,
        `INSERT INTO raid_daily (event_id, user_id, day_key, best_damage, damage_sum, last_run_damage, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(event_id, user_id, day_key) DO NOTHING`,
        eventId,
        userId,
        dayKey,
        inc,
        inc,
        watermark,
      );
      if (inserted > 0) return { before: 0, after: inc, best: inc };
      continue;
    }
    const prevSum = Number(row.damage_sum || 0);
    const prevLast = Number(row.last_run_damage || 0);
    // Hard daily damage budget per player: the same 150k cap that bounds contribution also
    // bounds boss HP damage, so a script cannot nuke the raid with new run ids.
    const remaining = Math.max(0, RAID_DAILY_CAP - prevSum);
    const inc = Math.min(remaining, sameRun ? Math.max(0, runDamage - prevLast) : runDamage);
    const watermark = sameRun ? Math.max(prevLast, runDamage) : runDamage;
    const guard = attempt < 2 ? " AND damage_sum = ? AND last_run_damage = ?" : "";
    const params: unknown[] = [inc, runDamage, watermark, eventId, userId, dayKey];
    if (guard) params.push(prevSum, prevLast);
    const changed = await run(
      env,
      `UPDATE raid_daily SET damage_sum = damage_sum + ?, best_damage = MAX(best_damage, ?), last_run_damage = ?, updated_at = CURRENT_TIMESTAMP
       WHERE event_id = ? AND user_id = ? AND day_key = ?${guard}`,
      ...params,
    );
    if (changed > 0 || attempt === 2) {
      return { before: prevSum, after: prevSum + inc, best: Math.max(Number(row.best_damage || 0), runDamage) };
    }
  }
  return { before: 0, after: runDamage, best: runDamage };
}

export interface SyncRaidDamageArgs {
  eventId?: string | null;
  userId: number;
  username: string;
  displayName: string;
  runDamage?: number;
  runId?: string;
  kentsKilled?: number;
  runFinished?: boolean;
  dayKey?: string;
  cardLevels?: Record<string, number>;
  extraCards?: string[];
}

export interface SyncRaidDamageResult {
  raid: RaidEvent;
  participant: RaidParticipant | null;
  delta: number;
  run_credited: number;
  todayBestDamage: number;
  todayDamage: number;
  todayContribution: number;
}

export async function syncRaidDamage(env: Env, args: SyncRaidDamageArgs): Promise<SyncRaidDamageResult> {
  const eventId = args.eventId || (await getActiveEventId(env));
  const userId = Number(args.userId);
  const rawRunDamage = Math.max(0, Math.trunc(Number(args.runDamage || 0)));
  const rawKentsKilled = Math.max(
    0,
    Math.min(kentLimit(env, eventId), Math.trunc(Number(args.kentsKilled || 0))),
  );
  const dayKey = args.dayKey || raidTodayKey();
  const runId = String(args.runId || "").slice(0, 128);
  const username = args.username || "";
  const displayName = args.displayName || "Игрок";

  let ev = await getRaidEvent(env, eventId);
  // Cap the reported cumulative damage before it can reset a run watermark.
  const runDamage = Math.min(rawRunDamage, raidRunDamageCap(env, eventId, ev.max_hp));
  if (!userId) {
    return {
      raid: ev,
      participant: null,
      delta: 0,
      run_credited: 0,
      todayBestDamage: 0,
      todayDamage: 0,
      todayContribution: 0,
    };
  }
  const prev = await getRaidParticipant(env, eventId, userId, false);
  if (!ev.active) {
    const daily = await getRaidDailyStats(env, eventId, userId, dayKey);
    return {
      raid: ev,
      participant: prev,
      delta: 0,
      run_credited: Number(prev?.last_run_credited || 0),
      todayBestDamage: daily.best_damage,
      todayDamage: daily.damage_sum,
      todayContribution: raidPoolContribution(daily.damage_sum),
    };
  }

  // SECURITY: a run only adds the growth above its own last report. Comparing run ids means a
  // decreased cumulative (or a replay) adds 0 instead of farming the boss with lies.
  // No run id (legacy client) is compared like the same run; a decrease still adds 0.
  const continuesRun = !runId || runId === String(prev?.last_run_id || "");
  const applied = await applyDailyDamage(env, eventId, userId, dayKey, runDamage, continuesRun);
  const delta = raidPoolContribution(applied.after) - raidPoolContribution(applied.before);

  // Kents are not a client-trusted counter: derive the unlock ceiling from boss HP progress.
  const bracket = Math.min(
    kentLimit(env, eventId),
    kentBracket(ev.max_hp, ev.current_hp - delta),
  );
  // shortcut: the client has no per-run kent proof; allow the current HP bracket plus one full
  // cycle of kents until the frontend reports a run id alongside kents_killed.
  const kentsKilled = Math.max(
    prev?.kents_killed || 0,
    Math.min(rawKentsKilled, bracket + kentCount(env, eventId)),
  );

  const prevBest = prev?.best_run_damage || 0;
  const prevTotal = prev?.total_damage || 0;
  const prevRuns = prev?.runs_count || 0;
  const newBest = Math.max(prevBest, runDamage);
  const newRuns = prevRuns + (args.runFinished ? 1 : 0);
  const newKents = Math.max(prev?.kents_killed || 0, kentsKilled);
  const newUnlocked = Math.max(0, 100 - newKents * unlockStep(env, eventId));
  const orderJson = JSON.stringify(
    prev?.kent_order?.length ? prev.kent_order : generateKentOrder(env, eventId),
  );
  const stateJson = JSON.stringify(prev?.raid_progress || normalizeRaidProgress({}));

  await run(
    env,
    `INSERT INTO raid_participants
       (event_id, user_id, username, display_name, best_run_damage, total_damage, runs_count, kents_killed, unlocked_pct, kent_order, raid_state_json, last_run_id, last_run_credited, verification_status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', CURRENT_TIMESTAMP)
     ON CONFLICT(event_id, user_id) DO UPDATE SET
       username = COALESCE(NULLIF(excluded.username, ''), raid_participants.username),
       display_name = COALESCE(NULLIF(excluded.display_name, ''), raid_participants.display_name),
       best_run_damage = MAX(raid_participants.best_run_damage, excluded.best_run_damage),
       total_damage = raid_participants.total_damage + ?,
       runs_count = raid_participants.runs_count + ?,
       kents_killed = MAX(raid_participants.kents_killed, excluded.kents_killed),
       unlocked_pct = MIN(raid_participants.unlocked_pct, excluded.unlocked_pct),
       kent_order = COALESCE(NULLIF(raid_participants.kent_order, ''), excluded.kent_order),
       raid_state_json = COALESCE(NULLIF(raid_participants.raid_state_json, ''), excluded.raid_state_json),
       last_run_credited = CASE WHEN raid_participants.last_run_id = ? AND ? <> '' THEN raid_participants.last_run_credited + ? ELSE ? END,
       last_run_id = COALESCE(NULLIF(excluded.last_run_id, ''), raid_participants.last_run_id),
       verification_status = CASE WHEN raid_participants.total_damage + ? > 0 THEN 'unverified' ELSE raid_participants.verification_status END,
       updated_at = CURRENT_TIMESTAMP`,
    eventId,
    userId,
    username,
    displayName,
    newBest,
    prevTotal + delta,
    newRuns,
    newKents,
    newUnlocked,
    orderJson,
    stateJson,
    runId,
    delta,
    delta,
    args.runFinished ? 1 : 0,
    runId,
    runId,
    delta,
    delta,
    delta,
  );

  if (delta > 0) {
    const hit = await run(
      env,
      "UPDATE raid_events SET current_hp = MAX(0, current_hp - ?), updated_at = CURRENT_TIMESTAMP WHERE event_id = ? AND active = 1 AND status = 'active'",
      delta,
      eventId,
    );
    if (hit > 0) {
      ev = await getRaidEvent(env, eventId);
      if (ev.current_hp <= 0 && ev.status === "active" && !ev.hall_of_fame.length) {
        if (await freezeHallOfFame(env, eventId)) ev = await getRaidEvent(env, eventId);
      }
    }
  }

  const participant =
    args.cardLevels !== undefined || args.extraCards !== undefined
      ? await saveRaidProgressState(env, eventId, userId, username, displayName, {
          card_levels: args.cardLevels,
          extra_cards: args.extraCards,
        })
      : await getRaidParticipant(env, eventId, userId, false);

  return {
    raid: ev,
    participant,
    delta,
    run_credited: Math.max(0, Number(participant?.last_run_credited || 0)),
    todayBestDamage: applied.best,
    todayDamage: applied.after,
    todayContribution: raidPoolContribution(applied.after),
  };
}

/** Freezes the event's top-3 and archives it. The WHERE clause makes a repeat freeze a no-op. */
export async function freezeHallOfFame(env: Env, eventId: string): Promise<boolean> {
  const rows = await all<{ user_id: number; username: string | null; display_name: string | null; total_damage: number; verification_status: string | null }>(
    env,
    `SELECT user_id, username, display_name, total_damage, verification_status FROM raid_participants
     WHERE event_id = ? AND total_damage > 0
     ORDER BY total_damage DESC, best_run_damage DESC, user_id ASC LIMIT 3`,
    eventId,
  );
  const hof = rows.map((r, idx) => ({
    rank: idx + 1,
    user_id: Number(r.user_id),
    username: r.username || "",
    display_name: r.display_name || "Игрок",
    total_damage: Number(r.total_damage || 0),
    verification_status: String(r.verification_status || "legacy"),
  }));
  const changed = await run(
    env,
    `UPDATE raid_events SET status = 'archived', active = 0, hall_of_fame = ?, updated_at = CURRENT_TIMESTAMP
     WHERE event_id = ? AND active = 1 AND (hall_of_fame IS NULL OR hall_of_fame IN ('', '[]'))`,
    JSON.stringify(hof),
    eventId,
  );
  return changed > 0;
}

export async function getRaidLeaderboard(
  env: Env,
  eventId?: string | null,
  limit = 50,
): Promise<RaidLeaderboardRow[]> {
  const eid = eventId || (await getActiveEventId(env));
  const lim = Math.max(1, Math.min(200, Math.trunc(limit)));
  const rows = await all<Record<string, any>>(
    env,
    `SELECT user_id, username, display_name, best_run_damage, total_damage, runs_count, kents_killed, verification_status
     FROM raid_participants
     WHERE event_id = ? AND total_damage > 0
       AND user_id NOT IN (SELECT user_id FROM game_scores WHERE COALESCE(hidden_from_leaderboard, 0) = 1)
     ORDER BY total_damage DESC, best_run_damage DESC, kents_killed DESC, user_id ASC
     LIMIT ?`,
    eid,
    lim,
  );
  return rows.map((r, idx) => ({
    rank: idx + 1,
    event_id: eid,
    user_id: Number(r.user_id),
    username: r.username || "",
    display_name: r.display_name || "Игрок",
    best_run_damage: Number(r.best_run_damage || 0),
    total_damage: Number(r.total_damage || 0),
    runs_count: Number(r.runs_count || 0),
    verification_status: String(r.verification_status || "legacy"),
    ranked: false,
    ranking_status: "provisional_client_damage",
    kents_killed: Number(r.kents_killed || 0),
    unlocked_pct: 100,
    kent_order: [],
    raid_state: {},
  }));
}

export async function getRaidTop3Ids(
  env: Env,
  eventId?: string | null,
): Promise<Record<number, number>> {
  const eid = eventId || (await getActiveEventId(env));
  const ev = await getRaidEvent(env, eid);
  const out: Record<number, number> = {};
  if (ev.status === "archived" && ev.hall_of_fame.length) {
    // Frozen client-damage entries remain visible in the Hall of Fame, but they
    // do not mint crowns unless their entry was explicitly verified.
    ev.hall_of_fame.forEach((h, idx) => {
      if (String(h.verification_status || "legacy") !== "verified") return;
      const uid = Number(h.user_id || 0);
      if (uid) out[uid] = Number(h.rank || idx + 1);
    });
    return out;
  }
  const rows = await all<{ user_id: number }>(
    env,
    `SELECT user_id FROM raid_participants
     WHERE event_id = ? AND total_damage > 0 AND verification_status = 'verified'
     ORDER BY total_damage DESC, best_run_damage DESC, kents_killed DESC, user_id ASC LIMIT 3`,
    eid,
  );
  rows.forEach((r, idx) => {
    out[Number(r.user_id)] = idx + 1;
  });
  return out;
}

export async function resetRaidEvent(env: Env, eventId?: string | null): Promise<void> {
  const eid = eventId || (await getActiveEventId(env));
  const ev = await getRaidEvent(env, eid);
  await updateRaidEvent(env, eid, { current_hp: ev.max_hp });
  await batch(env, [
    stmt(env, "DELETE FROM raid_participants WHERE event_id = ?", eid),
    stmt(env, "DELETE FROM raid_daily WHERE event_id = ?", eid),
  ]);
}

export async function adminSetRaidParticipantDamage(
  env: Env,
  eventId: string | null | undefined,
  userId: number,
  bestRunDamage: number,
): Promise<void> {
  const eid = eventId || (await getActiveEventId(env));
  const dmg = Math.max(0, Math.trunc(Number(bestRunDamage || 0)));
  await run(
    env,
    "UPDATE raid_participants SET best_run_damage = ?, total_damage = ?, updated_at = CURRENT_TIMESTAMP WHERE event_id = ? AND user_id = ?",
    dmg,
    dmg,
    eid,
    Number(userId),
  );
}

// --- Solo archive (raid_solo_runs): per-kent and per-phase checkpoints ---

export function freshSoloState(): AnyObj {
  return { kents_killed: 0, phase_index: 0, boss_hp: null, hero_hp: null, items: [], closed: false, run_started_at: 0 };
}

function clampSoloInt(val: unknown): number | null {
  const n = pythonInt(val);
  return n === null ? null : Math.max(0, n);
}

export function clampSoloState(state: unknown): AnyObj {
  const src = state && typeof state === "object" && !Array.isArray(state) ? (state as AnyObj) : {};
  const items = Array.isArray(src.items)
    ? (src.items as unknown[])
        .filter((x): x is string => typeof x === "string" && !!x)
        .map((x) => String(x).slice(0, 48))
        .slice(0, 30)
    : [];
  return {
    kents_killed: clampSoloInt(src.kents_killed) ?? 0,
    phase_index: clampSoloInt(src.phase_index) ?? 0,
    boss_hp: clampSoloInt(src.boss_hp),
    hero_hp: clampSoloInt(src.hero_hp),
    items,
    closed: Boolean(src.closed),
    // Server-owned run generation for milestone reward claims; survives checkpoints.
    run_started_at: clampSoloInt(src.run_started_at) ?? 0,
    // Day of the last paid win (UTC+7). Only finishRaidSoloRun ever sets it.
    last_reward_day: String(src.last_reward_day || "").slice(0, 10),
  };
}

async function soloRunRow(
  env: Env,
  userId: number,
  eventId: string,
): Promise<{ run_state: string; completions_count: number } | null> {
  return first<{ run_state: string; completions_count: number }>(
    env,
    "SELECT run_state, completions_count FROM raid_solo_runs WHERE user_id = ? AND event_id = ?",
    userId,
    eventId,
  );
}

export async function getRaidSoloRun(
  env: Env,
  userId: number,
  eventId?: string | null,
): Promise<RaidSoloRun | null> {
  const eid = eventId || (await getActiveEventId(env));
  const row = await soloRunRow(env, Number(userId), eid);
  if (!row) return null;
  return {
    run_state: clampSoloState(jparse(row.run_state, {})),
    completions_count: Number(row.completions_count || 0),
  };
}

export async function startRaidSoloRun(
  env: Env,
  userId: number,
  eventId?: string | null,
): Promise<RaidSoloRun> {
  const eid = eventId || (await getActiveEventId(env));
  const cur = await getRaidSoloRun(env, userId, eid);
  if (cur && !cur.run_state.closed && (cur.run_state.kents_killed > 0 || cur.run_state.phase_index > 0)) {
    return cur;
  }
  const completions = cur?.completions_count ?? 0;
  const state = freshSoloState();
  state.run_started_at = Date.now();
  // The last paid-win day survives a new run (daily reward cap).
  if (cur) state.last_reward_day = String(cur.run_state.last_reward_day || "");
  await run(
    env,
    `INSERT INTO raid_solo_runs (user_id, event_id, run_state, completions_count, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, event_id) DO UPDATE SET
       run_state = excluded.run_state,
       completions_count = excluded.completions_count,
       updated_at = CURRENT_TIMESTAMP`,
    Number(userId),
    eid,
    JSON.stringify(state),
    completions,
  );
  return { run_state: state, completions_count: completions };
}

export async function saveRaidSoloProgress(
  env: Env,
  userId: number,
  eventId: string | null | undefined,
  state: AnyObj,
): Promise<RaidSoloRun | null> {
  const eid = eventId || (await getActiveEventId(env));
  const uid = Number(userId);
  const row = await soloRunRow(env, uid, eid);
  const cur = row
    ? { run_state: clampSoloState(jparse(row.run_state, {})), completions_count: Number(row.completions_count || 0) }
    : null;
  // A closed run only reopens through startRaidSoloRun.
  if (cur?.run_state.closed) return cur;
  const clean = clampSoloState(state && typeof state === "object" && !Array.isArray(state) ? state : {});
  // Run generation and last_reward_day are server-owned: never take them from the client.
  clean.run_started_at = Number(cur?.run_state.run_started_at) || 0;
  if (cur) {
    clean.last_reward_day = String(cur.run_state.last_reward_day || "");
    // Checkpoints never roll back a kent/phase, even if a stale client sends an older state.
    clean.kents_killed = Math.max(Number(clean.kents_killed) || 0, Number(cur.run_state.kents_killed) || 0);
    clean.phase_index = Math.max(Number(clean.phase_index) || 0, Number(cur.run_state.phase_index) || 0);
  }
  // Anti-cheat bound only: full server-side combat simulation is still absent, so this
  // limits what a single checkpoint may claim instead of replaying the fight.
  const solo = raidEventConfig(env, eid).solo_config || {};
  const soloHp = Math.max(0, Number(solo.hp) || 0);
  const soloKents = Math.max(0, Number(solo.kent_count) || 0) || kentCount(env, eid);
  const prevBossHp = typeof cur?.run_state.boss_hp === "number" ? Number(cur.run_state.boss_hp) : null;
  let bossHp = typeof clean.boss_hp === "number" ? Number(clean.boss_hp) : null;
  if (prevBossHp !== null) {
    // Boss HP never heals: an omitted checkpoint keeps the stored value, a higher one is clamped.
    bossHp = bossHp === null ? prevBossHp : Math.min(bossHp, prevBossHp);
  }
  if (bossHp !== null && soloHp > 0) {
    // One checkpoint may drop at most half of the solo HP, measured from the stored value.
    const floor = (prevBossHp === null ? soloHp : prevBossHp) - Math.floor(soloHp * 0.5);
    bossHp = Math.max(bossHp, Math.max(0, floor));
  }
  // Zero HP is the win proof; it requires the late phase and the cleared kents.
  if (bossHp === 0 && (Number(clean.phase_index) < 4 || Number(clean.kents_killed) < soloKents)) {
    bossHp = 1;
  }
  clean.boss_hp = bossHp;
  const completions = cur?.completions_count ?? 0;
  const next: RaidSoloRun = { run_state: clean, completions_count: completions };
  if (row) {
    const changed = await run(
      env,
      `UPDATE raid_solo_runs SET run_state = ?, completions_count = ?, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ? AND event_id = ? AND run_state = ?`,
      JSON.stringify(clean),
      completions,
      uid,
      eid,
      row.run_state,
    );
    if (!changed) return (await getRaidSoloRun(env, uid, eid)) ?? next;
  } else {
    const inserted = await run(
      env,
      `INSERT INTO raid_solo_runs (user_id, event_id, run_state, completions_count, updated_at)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id, event_id) DO NOTHING`,
      uid,
      eid,
      JSON.stringify(clean),
      completions,
    );
    if (!inserted) return (await getRaidSoloRun(env, uid, eid)) ?? next;
  }
  return next;
}

export async function finishRaidSoloRun(
  env: Env,
  userId: number,
  eventId: string | null | undefined,
  won: boolean,
  allowDailyReward = true,
): Promise<RaidSoloFinishResult> {
  const eid = eventId || (await getActiveEventId(env));
  const uid = Number(userId);
  const row = await soloRunRow(env, uid, eid);
  const cur = row
    ? { run_state: clampSoloState(jparse(row.run_state, {})), completions_count: Number(row.completions_count || 0) }
    : null;
  // One run = one reward: a repeated finish is idempotent.
  if (cur?.run_state.closed) {
    return { run: cur, awarded: false, reward_eligible: false, completions_count: cur.completions_count };
  }
  const completions = (cur?.completions_count ?? 0) + (won ? 1 : 0);
  const dayKey = raidTodayKey();
  const prevDay = String(cur?.run_state.last_reward_day || "");
  const rewardEligible = Boolean(allowDailyReward) && Boolean(won) && prevDay !== dayKey;
  const state = freshSoloState();
  state.closed = true;
  state.last_reward_day = rewardEligible ? dayKey : prevDay;
  const stored = clampSoloState(state);
  const next: RaidSoloRun = { run_state: stored, completions_count: completions };
  const applied = row
    ? (await run(
        env,
        `UPDATE raid_solo_runs SET run_state = ?, completions_count = ?, updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ? AND event_id = ? AND run_state = ? AND completions_count = ?`,
        JSON.stringify(stored),
        completions,
        uid,
        eid,
        row.run_state,
        Number(row.completions_count || 0),
      )) > 0
    : (await run(
        env,
        `INSERT INTO raid_solo_runs (user_id, event_id, run_state, completions_count, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, event_id) DO NOTHING`,
        uid,
        eid,
        JSON.stringify(stored),
        completions,
      )) > 0;
  if (!applied) {
    // Lost the race to another finish: report the winner's state, no reward here.
    const fresh = await getRaidSoloRun(env, uid, eid);
    return {
      run: fresh ?? next,
      awarded: false,
      reward_eligible: false,
      completions_count: fresh?.completions_count ?? completions,
    };
  }
  return { run: next, awarded: Boolean(won), reward_eligible: rewardEligible, completions_count: completions };
}
