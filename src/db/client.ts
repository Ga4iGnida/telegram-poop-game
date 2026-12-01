import type { Env } from "../env";

export interface QueryResult<T> {
  results: T[];
  meta: D1Meta & { changes?: number };
}

export function stmt(env: Env, sql: string, ...params: unknown[]): D1PreparedStatement {
  return params.length ? env.DB.prepare(sql).bind(...params) : env.DB.prepare(sql);
}

export async function first<T>(env: Env, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await stmt(env, sql, ...params).first<T>()) ?? null;
}

export async function all<T>(env: Env, sql: string, ...params: unknown[]): Promise<T[]> {
  const res = await stmt(env, sql, ...params).all<T>();
  return res.results ?? [];
}

export async function run(env: Env, sql: string, ...params: unknown[]): Promise<number> {
  const res = await stmt(env, sql, ...params).run();
  return Number(res.meta?.changes ?? 0);
}

export async function batch(env: Env, statements: D1PreparedStatement[]): Promise<D1Result[]> {
  if (statements.length === 0) return [];
  return env.DB.batch(statements);
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

/** Parses a JSON column without throwing; returns fallback for NULL/corrupt values. */
export function jparse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
