// Drizzle over the Rust-owned SQLite connection. Every query goes through the
// `db_execute` command, which returns rows as arrays of values.
import { invoke } from "@tauri-apps/api/core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";

export const db = drizzle(
  async (sql, params, method) => {
    const rows = await invoke<unknown[][]>("db_execute", { sql, params });
    return { rows: method === "get" ? (rows[0] ?? []) : rows };
  },
  { schema },
);

export const nowIso = () => new Date().toISOString();
