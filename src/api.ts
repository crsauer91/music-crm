// Typed wrappers around the Rust commands in src-tauri/src/lib.rs.
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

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

export interface StoredFile {
  file_name: string;
  stored_path: string;
  sha256: string;
  size_bytes: number;
}

export const api = {
  backupStatus: () => invoke<BackupStatus>("backup_status"),
  setBackupDir: (path: string) => invoke<BackupInfo>("set_backup_dir", { path }),
  backupNow: (kind: "manual" | "pre-update" | "pre-import" = "manual") => invoke<BackupInfo>("backup_now", { kind }),
  listBackups: () => invoke<BackupInfo[]>("list_backups"),
  verifyBackup: (path: string) => invoke<Manifest>("verify_backup", { path }),
  restoreBackup: (path: string) => invoke<Manifest>("restore_backup", { path }),
  exportAll: (dest: string) => invoke<string>("export_all", { dest }),
  openExport: (path: string) => invoke<void>("open_export", { path }),
  appVersion: () => invoke<string>("app_version"),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  writeTextFile: (path: string, contents: string) => invoke<void>("write_text_file", { path, contents }),
  attachFile: (path: string, category: string) => invoke<StoredFile>("attach_file", { path, category }),
  openAttachment: (storedPath: string) => invoke<void>("open_attachment", { storedPath }),
  financePack: (dest: string, folderName: string, texts: { name: string; contents: string }[], files: { stored_path: string; export_name: string }[]) =>
    invoke<{ path: string; missing: string[] }>("finance_pack", { dest, folderName, texts, files }),
};

export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e);
}

/** Asks where to save, then writes the file. Returns the path, or null if cancelled. */
export async function saveTextAs(defaultName: string, contents: string, ext: "csv" | "json" | "ics"): Promise<string | null> {
  const name = ext === "ics" ? "Calendar" : ext.toUpperCase();
  const path = await save({ defaultPath: defaultName, filters: [{ name, extensions: [ext] }] });
  if (!path) return null;
  await api.writeTextFile(path, contents);
  return path;
}
