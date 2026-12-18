// Typed wrappers around the Rust commands in src-tauri/src/lib.rs.
import { invoke } from "@tauri-apps/api/core";

export type BackupKind = "auto" | "manual" | "pre-migration" | "pre-update" | "pre-restore" | "pre-import";

export interface Manifest {
  format: number;
  app_version: string;
  schema_version: number;
  created_at: string;
  kind: BackupKind;
  db_sha256: string;
  attachment_count: number;
  record_counts: Record<string, number>;
}

export interface BackupInfo {
  file_name: string;
  path: string;
  size_bytes: number;
  taken_at: string;
  kind: BackupKind;
  manifest: Manifest | null;
}

export interface BackupStatus {
  backup_dir: string | null;
  reachable: boolean;
  last_backup_at: string | null;
  data_dir: string;
}

export const api = {
  backupStatus: () => invoke<BackupStatus>("backup_status"),
  setBackupDir: (path: string) => invoke<BackupInfo>("set_backup_dir", { path }),
  backupNow: (kind: "manual" | "pre-update" | "pre-import" = "manual") => invoke<BackupInfo>("backup_now", { kind }),
  listBackups: () => invoke<BackupInfo[]>("list_backups"),
  verifyBackup: (path: string) => invoke<Manifest>("verify_backup", { path }),
  restoreBackup: (path: string) => invoke<Manifest>("restore_backup", { path }),
  exportAll: (dest: string) => invoke<string>("export_all", { dest }),
  appVersion: () => invoke<string>("app_version"),
};

export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e);
}
