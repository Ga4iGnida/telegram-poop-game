import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { Env } from "../../src/env";
import { resetRateLimits } from "../../src/lib/rate-limit";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

class TestStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}

  bind(...params: unknown[]): TestStatement {
    this.params = params.map((p) => (p === undefined ? null : p));
    return this;
  }

  async first<T>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...(this.params as never[]));
    return (row as T) ?? null;
  }

  async all<T>(): Promise<{ results: T[]; success: true; meta: Record<string, unknown> }> {
    const rows = this.db.prepare(this.sql).all(...(this.params as never[]));
    return { results: rows as T[], success: true, meta: {} };
  }

  async run(): Promise<{ success: true; meta: { changes: number }; results: never[] }> {
    const res = this.db.prepare(this.sql).run(...(this.params as never[]));
    return { success: true, meta: { changes: Number(res.changes) }, results: [] };
  }
}

class TestD1 {
  queryCount = 0;
  constructor(private db: DatabaseSync) {}
  prepare(sql: string) {
    this.queryCount += 1;
    return new TestStatement(this.db, sql);
  }
  private tail: Promise<unknown> = Promise.resolve();
  async batch(statements: TestStatement[]) {
    // Cloudflare D1 batches are atomic and writes are serialized; the local
    // shim must not nest transactions when two requests race.
    const runNext = this.tail.then(async () => {
      const out = [];
      this.db.exec("BEGIN");
      try {
        for (const s of statements) out.push(await s.run());
        this.db.exec("COMMIT");
        return out;
      } catch (e) {
        this.db.exec("ROLLBACK");
        throw e;
      }
    });
    this.tail = runNext.catch(() => {});
    return runNext;
  }
  async exec(sql: string) {
    this.db.exec(sql);
  }
}

export interface TestEnv extends Env {
  __db: DatabaseSync;
  __queries: () => number;
}

export function createTestEnv(overrides: Partial<Env> = {}): TestEnv {
  resetRateLimits();
  const db = new DatabaseSync(":memory:");
  const migrationsDir = resolve(ROOT, "migrations");
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(resolve(migrationsDir, file), "utf8"));
  }
  const d1 = new TestD1(db);
  const env = {
    DB: d1 as unknown as D1Database,
    ASSETS: { fetch: async () => new Response("not found", { status: 404 }) } as unknown as Fetcher,
    BOT_TOKEN: "123456:TEST_TOKEN",
    WEBHOOK_SECRET: "test-secret",
    ADMIN_ID: "999000111",
    ADMIN_USERNAME: "test_admin",
    PUBLIC_URL: "https://example.test",
    GAME_SHORT_NAME: "tanya_vs_ex",
    BOT_USERNAME: "test_bot",
    ...overrides,
    __db: db,
    __queries: () => d1.queryCount,
  } as TestEnv;
  return env;
}

export function queryTestDb<T = Record<string, unknown>>(env: TestEnv, sql: string, ...params: unknown[]): T[] {
  return env.__db.prepare(sql).all(...(params as never[])) as T[];
}
