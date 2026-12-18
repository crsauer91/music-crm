// Drizzle over the Rust-owned SQLite connection. Every query goes through the
// `db_execute` command, which returns rows as arrays of values. `db.batch([...])`
// goes through `db_batch`, which runs all statements in one transaction.
import { invoke } from "@tauri-apps/api/core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";

type Rows = unknown[][];

export const db = drizzle(
  async (sql, params, method) => {
    const rows = await invoke<Rows>("db_execute", { sql, params });
    return { rows: method === "get" ? (rows[0] ?? []) : rows };
  },
  async (queries) => {
    const results = await invoke<Rows[]>("db_batch", {
      statements: queries.map((q) => ({ sql: q.sql, params: q.params })),
    });
    return results.map((rows, i) => ({ rows: queries[i].method === "get" ? (rows[0] ?? []) : rows }));
  },
  { schema },
);

export type BatchItem = Parameters<typeof db.batch>[0][number];

/** Runs any number of statements in one transaction: all apply, or none do. */
export async function runInTransaction(items: BatchItem[]): Promise<void> {
  if (items.length === 0) return;
  await db.batch(items as [BatchItem, ...BatchItem[]]);
}

export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
