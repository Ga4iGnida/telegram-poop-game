import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTestEnv, queryTestDb, type TestEnv } from "./helpers/d1";

const MIGRATIONS = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");
const MIGRATION = readdirSync(MIGRATIONS).find((file) => /^0025_.*\.sql$/.test(file));
if (!MIGRATION) throw new Error("migrations/0025_*.sql not found");

interface Column {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

const NEW_TABLES = ["player_relations", "player_campaign_progress", "content_flags"];

const columns = (env: TestEnv, table: string) => queryTestDb<Column>(env, `PRAGMA table_info(${table})`);
const columnNames = (env: TestEnv, table: string) => columns(env, table).map((c) => c.name);
const primaryKey = (env: TestEnv, table: string) =>
  columns(env, table)
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
const defaults = (env: TestEnv, table: string) =>
  Object.fromEntries(columns(env, table).map((c) => [c.name, c.dflt_value]));
const rowCount = (env: TestEnv, table: string) =>
  queryTestDb<{ n: number }>(env, `SELECT COUNT(*) AS n FROM ${table}`)[0].n;

describe("0025 additive migrations", () => {
  it("creates the three empty tables with contract columns and primary keys", () => {
    const env = createTestEnv();

    const tables = queryTestDb<{ name: string }>(env, "SELECT name FROM sqlite_master WHERE type = 'table'").map(
      (row) => row.name,
    );
    expect(tables).toEqual(expect.arrayContaining(NEW_TABLES));

    expect(columnNames(env, "player_relations")).toEqual(["user_id", "from_id", "to_id", "value", "flags", "updated_at"]);
    expect(primaryKey(env, "player_relations")).toEqual(["user_id", "from_id", "to_id"]);
    expect(columns(env, "player_relations").map((c) => c.notnull)).toEqual([1, 1, 1, 1, 1, 1]);

    expect(columnNames(env, "player_campaign_progress")).toEqual([
      "user_id",
      "act_id",
      "chapter_id",
      "unlocked",
      "cleared",
      "cleared_by_hero",
      "cleared_at",
      "updated_at",
    ]);
    expect(primaryKey(env, "player_campaign_progress")).toEqual(["user_id", "act_id", "chapter_id"]);
    expect(columns(env, "player_campaign_progress").filter((c) => c.notnull === 0).map((c) => c.name)).toEqual([
      "cleared_at",
    ]);

    expect(columnNames(env, "content_flags")).toEqual(["user_id", "flag_id", "value", "source_id", "updated_at"]);
    expect(primaryKey(env, "content_flags")).toEqual(["user_id", "flag_id"]);
    expect(columns(env, "content_flags").map((c) => c.notnull)).toEqual([1, 1, 1, 1, 1]);

    for (const table of NEW_TABLES) expect(rowCount(env, table)).toBe(0);
  });

  it("keeps the declared defaults", () => {
    const env = createTestEnv();

    expect(defaults(env, "player_relations")).toMatchObject({
      value: "0",
      flags: "'{}'",
      updated_at: "CURRENT_TIMESTAMP",
    });
    expect(defaults(env, "player_campaign_progress")).toMatchObject({
      chapter_id: "''",
      unlocked: "0",
      cleared: "0",
      cleared_by_hero: "''",
      updated_at: "CURRENT_TIMESTAMP",
    });
    expect(defaults(env, "content_flags")).toMatchObject({
      value: "''",
      source_id: "''",
      updated_at: "CURRENT_TIMESTAMP",
    });
  });

  it("creates the lookup indexes", () => {
    const env = createTestEnv();
    const indexes = Object.fromEntries(
      queryTestDb<{ name: string; tbl_name: string }>(
        env,
        "SELECT name, tbl_name FROM sqlite_master WHERE type = 'index'",
      ).map((row) => [row.name, row.tbl_name]),
    );

    expect(indexes.idx_player_relations_to).toBe("player_relations");
    expect(indexes.idx_player_campaign_progress_user).toBe("player_campaign_progress");
    expect(indexes.idx_player_campaign_progress_act).toBe("player_campaign_progress");
  });

  it("re-applies 0025 idempotently without seeding rows", () => {
    const env = createTestEnv();
    const sql = readFileSync(resolve(MIGRATIONS, MIGRATION), "utf8");

    expect(sql).not.toMatch(/\b(ALTER|DROP|DELETE|UPDATE|INSERT)\b/i);

    expect(() => {
      env.__db.exec(sql);
      env.__db.exec(sql);
    }).not.toThrow();

    for (const table of NEW_TABLES) expect(rowCount(env, table)).toBe(0);
  });
});
