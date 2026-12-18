// Counts for the "Report a problem" report. Table names come from a fixed
// list in src/lib/diagnostics.ts, never from user input.
import { invoke } from "@tauri-apps/api/core";
import { reportTables } from "../lib/diagnostics";

async function scalar(sql: string): Promise<number | null> {
  const rows = await invoke<unknown[][]>("db_execute", { sql, params: [] });
  const v = rows[0]?.[0];
  return typeof v === "number" ? v : null;
}

export async function recordCounts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const { table, softDelete } of reportTables) {
    try {
      out[table] = (await scalar(`SELECT count(*) FROM ${table}${softDelete ? " WHERE deleted_at IS NULL" : ""}`)) ?? 0;
    } catch {
      // A table from a later version; leave it out.
    }
  }
  return out;
}

export const schemaVersion = () => scalar("PRAGMA user_version").catch(() => null);
