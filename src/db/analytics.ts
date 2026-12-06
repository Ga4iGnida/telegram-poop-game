import type { Env } from "../env";
import { all, jparse, run } from "./client";

/** Client-facing allowlist. Anything else is silently ignored by the API. */
export const ANALYTICS_EVENTS = new Set([
  "app_open", "run_start", "run_end", "battle_start", "battle_end",
  "tutorial_start", "tutorial_finish", "shop_open", "case_open",
  "result_share", "daily_tape_open", "legacy_run_open",
  "legacy_score_blocked", "provisional_result",
]);

const DAY_MS = 86_400_000;
const UTC7_MS = 7 * 3_600_000;

/** The game's day is UTC+7 (same boundary as raid/daily resets). */
export function analyticsDay(now = Date.now()): string {
  return new Date(now + UTC7_MS).toISOString().slice(0, 10);
}

export function shiftAnalyticsDay(day: string, deltaDays: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

export async function recordAnalyticsEvent(
  env: Env,
  event: string,
  userId: number | null,
  propsJson: string,
): Promise<void> {
  await run(
    env,
    "INSERT INTO game_analytics_events (user_id, event, props_json, day, created_at) VALUES (?, ?, ?, ?, ?)",
    userId,
    event,
    propsJson,
    analyticsDay(),
    new Date().toISOString(),
  );
}

export interface TodayAnalyticsEvent {
  event: string;
  props: Record<string, unknown>;
  created_at: string;
}

export async function getTodayAnalytics(env: Env, userId: number, limit = 40): Promise<TodayAnalyticsEvent[]> {
  const rows = await all<{ event: string; props_json: string | null; created_at: string }>(
    env,
    "SELECT event, props_json, created_at FROM game_analytics_events WHERE user_id = ? AND day = ? ORDER BY id DESC LIMIT ?",
    userId,
    analyticsDay(),
    Math.max(1, Math.min(50, Math.trunc(limit) || 40)),
  );
  return rows.map((row) => ({
    event: row.event,
    props: jparse<Record<string, unknown>>(row.props_json, {}),
    created_at: row.created_at,
  }));
}

interface Retention {
  cohort: number;
  retained: number;
  pct: number;
}

/** New-user cohort by first app_open day, retained if active N days later. */
async function retention(env: Env, offsetDays: number, from: string, latestFirstDay: string): Promise<Retention> {
  if (from > latestFirstDay) return { cohort: 0, retained: 0, pct: 0 };
  const rows = await all<{ cohort: number; retained: number }>(
    env,
    `WITH cohort AS (
       SELECT user_id, MIN(day) AS first_day
       FROM game_analytics_events
       WHERE event = 'app_open' AND user_id IS NOT NULL
       GROUP BY user_id
     ), active AS (
       SELECT DISTINCT user_id, day FROM game_analytics_events WHERE user_id IS NOT NULL
     )
     SELECT COUNT(DISTINCT c.user_id) AS cohort, COUNT(DISTINCT a.user_id) AS retained
     FROM cohort c
     LEFT JOIN active a ON a.user_id = c.user_id AND a.day = date(c.first_day, ?)
     WHERE c.first_day >= ? AND c.first_day <= ?`,
    `+${offsetDays} days`,
    from,
    latestFirstDay,
  );
  const cohort = Number(rows[0]?.cohort || 0);
  const retained = Number(rows[0]?.retained || 0);
  return { cohort, retained, pct: cohort ? Math.round((retained / cohort) * 1000) / 10 : 0 };
}

export interface AnalyticsReport {
  days: number;
  timezone: string;
  from: string;
  to: string;
  dau: Array<{ day: string; users: number }>;
  retention: { d1: Retention; d7: Retention };
  ftue: Array<{ event: string; users: number; pct: number }>;
  events: Array<{ event: string; count: number; users: number }>;
  total_events: number;
}

const FTUE_EVENTS = ["app_open", "run_start", "battle_end", "tutorial_finish"];

export async function getAnalyticsReport(env: Env, daysRaw: unknown): Promise<AnalyticsReport> {
  const days = Math.max(1, Math.min(30, Math.trunc(Number(daysRaw) || 7)));
  const to = analyticsDay();
  const from = shiftAnalyticsDay(to, -(days - 1));

  const [dauRows, eventRows, ftueRows, d1, d7] = await Promise.all([
    all<{ day: string; users: number }>(
      env,
      `SELECT day, COUNT(DISTINCT user_id) AS users
       FROM game_analytics_events
       WHERE day >= ? AND day <= ? AND user_id IS NOT NULL
       GROUP BY day ORDER BY day`,
      from,
      to,
    ),
    all<{ event: string; count: number; users: number }>(
      env,
      `SELECT event, COUNT(*) AS count, COUNT(DISTINCT user_id) AS users
       FROM game_analytics_events
       WHERE day >= ? AND day <= ?
       GROUP BY event ORDER BY count DESC`,
      from,
      to,
    ),
    all<{ event: string; users: number }>(
      env,
      `SELECT event, COUNT(DISTINCT user_id) AS users
       FROM game_analytics_events
       WHERE day >= ? AND day <= ? AND user_id IS NOT NULL
         AND event IN ('app_open', 'run_start', 'battle_end', 'tutorial_finish')
       GROUP BY event`,
      from,
      to,
    ),
    retention(env, 1, from, shiftAnalyticsDay(to, -1)),
    retention(env, 7, from, shiftAnalyticsDay(to, -7)),
  ]);

  const dauByDay = new Map(dauRows.map((row) => [String(row.day), Number(row.users)]));
  const dau = Array.from({ length: days }, (_, i) => {
    const day = shiftAnalyticsDay(from, i);
    return { day, users: dauByDay.get(day) || 0 };
  });

  const ftueByEvent = new Map(ftueRows.map((row) => [String(row.event), Number(row.users)]));
  const appOpenUsers = ftueByEvent.get("app_open") || 0;
  const ftue = FTUE_EVENTS.map((event) => {
    const users = ftueByEvent.get(event) || 0;
    return { event, users, pct: appOpenUsers ? Math.round((users / appOpenUsers) * 1000) / 10 : 0 };
  });

  const events = eventRows.map((row) => ({
    event: String(row.event),
    count: Number(row.count),
    users: Number(row.users),
  }));

  return {
    days,
    timezone: "UTC+7",
    from,
    to,
    dau,
    retention: { d1, d7 },
    ftue,
    events,
    total_events: events.reduce((sum, row) => sum + row.count, 0),
  };
}
