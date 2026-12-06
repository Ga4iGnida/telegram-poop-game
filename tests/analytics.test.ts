import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";
import { signGameToken } from "../src/lib/token";

const ctx = {
  waitUntil: (_p: Promise<unknown>) => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const DAY_MS = 86_400_000;
const UTC7_MS = 7 * 3_600_000;
const ADMIN_UID = 999000111;

function analyticsDay(offset = 0): string {
  return new Date(Date.now() + UTC7_MS + offset * DAY_MS).toISOString().slice(0, 10);
}

async function token(env: TestEnv, uid: number, un = "user", fn = "User"): Promise<string> {
  return signGameToken({ uid, un, fn }, env.BOT_TOKEN);
}

async function call(env: TestEnv, path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`https://example.test${path}`, init), env, ctx);
}

function authed(env: TestEnv, path: string, tok: string): Promise<Response> {
  return call(env, path, { headers: { authorization: `Bearer ${tok}` } });
}

async function track(env: TestEnv, body: unknown, tok?: string): Promise<Response> {
  return call(env, "/api/game/analytics", {
    method: "POST",
    headers: { "content-type": "application/json", ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(body),
  });
}

function seed(env: TestEnv, userId: number, event: string, day: string): void {
  env.__db
    .prepare("INSERT INTO game_analytics_events (user_id, event, props_json, day, created_at) VALUES (?, ?, '', ?, ?)")
    .run(userId, event, day, new Date().toISOString());
}

describe("analytics", () => {
  it("cleans old audit data and keeps fresh rows", async () => {
    const env = createTestEnv();
    env.__db.exec(`
      INSERT INTO game_analytics_events (user_id, event, props_json, day, created_at) VALUES
        (1, 'app_open', '', '2020-01-01', datetime('now', '-91 days')),
        (1, 'app_open', '', '2020-01-01', datetime('now'));
      INSERT INTO game_battle_logs (user_id, run_id, mode, stage, battle_damage, log_json, created_at) VALUES
        (1, 'old', 'story', 1, 1, '[]', datetime('now', '-31 days')),
        (1, 'new', 'story', 1, 1, '[]', datetime('now'));
      INSERT INTO combat_runs (user_id, run_id, battle_id, verdict, created_at) VALUES
        (1, 'old', 'battle', 'verified', datetime('now', '-91 days')),
        (1, 'new', 'battle', 'verified', datetime('now'));
    `);
    let pending: Promise<unknown> | null = null;
    const scheduledCtx = {
      waitUntil: (p: Promise<unknown>) => { pending = p; },
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;
    await worker.scheduled({} as ScheduledController, env, scheduledCtx);
    expect(pending).not.toBeNull();
    await pending;
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM game_analytics_events")[0]).toMatchObject({ n: 1 });
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM game_battle_logs")[0]).toMatchObject({ n: 1 });
    expect(queryTestDb(env, "SELECT COUNT(*) AS n FROM combat_runs")[0]).toMatchObject({ n: 1 });
  });

  let env: TestEnv;
  beforeEach(() => {
    env = createTestEnv();
  });

  it("migration creates the events table and both indexes", () => {
    const tables = queryTestDb(env, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'game_analytics_events'");
    expect(tables).toHaveLength(1);
    const indexes = queryTestDb<{ name: string }>(
      env,
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'game_analytics_events'",
    ).map((row) => row.name);
    expect(indexes).toContain("idx_game_analytics_events_user_day");
    expect(indexes).toContain("idx_game_analytics_events_event_day");
  });

  it("stores an allowed event with the signed uid, UTC+7 day and props", async () => {
    const tok = await token(env, 42);
    const res = await track(env, { event: "tutorial_start", props: { mode: "story" } }, tok);
    expect(res.status).toBe(204);

    const rows = queryTestDb<any>(env, "SELECT user_id, event, props_json, day FROM game_analytics_events");
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(42);
    expect(rows[0].event).toBe("tutorial_start");
    expect(JSON.parse(rows[0].props_json)).toEqual({ mode: "story" });
    expect(rows[0].day).toBe(analyticsDay());
  });

  it("accepts legacy and provisional telemetry slices", async () => {
    const tok = await token(env, 42, "slice", "Slice");
    for (const event of ["legacy_run_open", "legacy_score_blocked", "provisional_result"]) {
      expect((await track(env, { event, props: { mode: "story", stage: 3 } }, tok)).status).toBe(204);
    }
    const rows = queryTestDb<any>(env, "SELECT event FROM game_analytics_events ORDER BY id");
    expect(rows.map((row) => row.event)).toEqual([
      "legacy_run_open",
      "legacy_score_blocked",
      "provisional_result",
    ]);
  });

  it("ignores events outside the allowlist and oversized props", async () => {
    const tok = await token(env, 42);
    expect((await track(env, { event: "sql_injection_attempt" }, tok)).status).toBe(204);
    const oversized = await track(env, { event: "run_start", props: { blob: "x".repeat(3000) } }, tok);
    expect(oversized.status).toBe(413);
    expect(queryTestDb(env, "SELECT id FROM game_analytics_events")).toHaveLength(0);

    const guest = await track(env, { event: "app_open", props: { guest: true } });
    expect(guest.status).toBe(204);
    const rows = queryTestDb<any>(env, "SELECT user_id, event FROM game_analytics_events");
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBeNull();
    expect(rows[0].event).toBe("app_open");
  });

  it("requires the owner token for the admin report", async () => {
    expect((await call(env, "/api/game/admin/analytics?days=7")).status).toBe(403);
    const player = await token(env, 42);
    expect((await authed(env, "/api/game/admin/analytics?days=7", player)).status).toBe(403);

    const admin = await token(env, ADMIN_UID, "test_admin", "Admin");
    const res = await authed(env, "/api/game/admin/analytics?days=7", admin);
    expect(res.status).toBe(200);
    const data = await res.json() as any;
    expect(data.ok).toBe(true);
    expect(data.days).toBe(7);
    expect(data.timezone).toBe("UTC+7");
    expect(data.dau).toHaveLength(7);
    expect(Array.isArray(data.events)).toBe(true);
  });

  it("computes D1/D7 retention and the FTUE funnel on seeded data", async () => {
    // u1: first day D-8, active D-7 (D1) and D-1 (D7)
    seed(env, 1, "app_open", analyticsDay(-8));
    seed(env, 1, "run_start", analyticsDay(-8));
    seed(env, 1, "battle_end", analyticsDay(-7));
    seed(env, 1, "tutorial_finish", analyticsDay(-1));
    // u2: first day D-8, active D-7 only
    seed(env, 2, "app_open", analyticsDay(-8));
    seed(env, 2, "run_start", analyticsDay(-7));
    // u3: first day D-8, never came back
    seed(env, 3, "app_open", analyticsDay(-8));
    // u4: first day D-2, came back D-1
    seed(env, 4, "app_open", analyticsDay(-2));
    seed(env, 4, "app_open", analyticsDay(-1));

    const admin = await token(env, ADMIN_UID, "test_admin", "Admin");
    const data = await (await authed(env, "/api/game/admin/analytics?days=30", admin)).json() as any;

    expect(data.retention.d1).toMatchObject({ cohort: 4, retained: 3, pct: 75 });
    expect(data.retention.d7).toMatchObject({ cohort: 3, retained: 1, pct: 33.3 });

    const ftue = Object.fromEntries(data.ftue.map((step: any) => [step.event, step]));
    expect(ftue.app_open.users).toBe(4);
    expect(ftue.run_start.users).toBe(2);
    expect(ftue.battle_end.users).toBe(1);
    expect(ftue.tutorial_finish.users).toBe(1);
    expect(ftue.tutorial_finish.pct).toBe(25);

    const yesterday = data.dau.find((row: any) => row.day === analyticsDay(-1));
    expect(yesterday.users).toBe(2);

    const appOpen = data.events.find((row: any) => row.event === "app_open");
    expect(appOpen).toMatchObject({ count: 5, users: 4 });
  });

  it("returns only the caller's events from today", async () => {
    seed(env, 42, "app_open", analyticsDay());
    seed(env, 43, "run_end", analyticsDay());
    seed(env, 42, "tutorial_finish", analyticsDay(-1));

    expect((await call(env, "/api/game/analytics/today")).status).toBe(403);
    const tok = await token(env, 42);
    const res = await authed(env, "/api/game/analytics/today", tok);
    expect(res.status).toBe(200);
    const data = await res.json() as any;
    expect(data.ok).toBe(true);
    expect(data.day).toBe(analyticsDay());
    expect(data.events).toHaveLength(1);
    expect(data.events[0]).toMatchObject({ event: "app_open", props: {} });
  });
});
