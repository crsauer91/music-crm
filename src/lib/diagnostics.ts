// "Report a problem": a plain-text report a beta tester can paste into an
// email. It holds versions, counts and recent error messages only, never
// names, emails, amounts, notes or file paths.

export interface RecentError {
  at: string;
  message: string;
}

const recent: RecentError[] = [];
const MAX = 20;

/** Removes things that could identify a person or their computer from an error message. */
export function scrub(message: string): string {
  return message
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/(\/Users\/|\/home\/|C:\\Users\\)[^/\\\s'"]+/gi, "$1<user>")
    .replace(/'[^']{1,200}'/g, "'…'")
    .slice(0, 500);
}

export function recordError(message: string, now = new Date()) {
  recent.push({ at: now.toISOString(), message: scrub(message) });
  if (recent.length > MAX) recent.splice(0, recent.length - MAX);
}

export const recentErrors = (): RecentError[] => [...recent];

let installed = false;
/** Keeps the last few uncaught errors in memory for the report. Nothing is written to disk. */
export function installErrorCapture() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e) => recordError(e.message || String(e.error)));
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    recordError(typeof r === "string" ? r : r instanceof Error ? r.message : JSON.stringify(r));
  });
}

export interface ReportInput {
  appVersion: string;
  schemaVersion: number | null;
  userAgent: string;
  counts: Record<string, number>;
  backup: { folderSet: boolean; reachable: boolean; lastBackupAt: string | null };
  errors: RecentError[];
  now?: Date;
}

export function describeSystem(userAgent: string): string {
  const mac = /Mac OS X (\d+[._]\d+(?:[._]\d+)?)/.exec(userAgent);
  if (mac) return `macOS ${mac[1].replace(/_/g, ".")}`;
  const win = /Windows NT (\d+\.\d+)/.exec(userAgent);
  if (win) return `Windows (NT ${win[1]})`;
  if (/Linux/.test(userAgent)) return "Linux";
  return "Unknown system";
}

function age(iso: string | null, now: Date): string {
  if (!iso) return "never";
  const hours = (now.getTime() - new Date(iso).getTime()) / 3_600_000;
  if (hours < 1) return "under an hour ago";
  if (hours < 48) return `${Math.round(hours)} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function buildReport(r: ReportInput): string {
  const now = r.now ?? new Date();
  const lines = [
    "Music CRM problem report",
    `Created: ${now.toISOString()}`,
    `App version: ${r.appVersion}`,
    `Database version: ${r.schemaVersion ?? "unknown"}`,
    `System: ${describeSystem(r.userAgent)}`,
    `Backup folder: ${r.backup.folderSet ? (r.backup.reachable ? "set and reachable" : "set but NOT reachable") : "not set"}`,
    `Last backup: ${age(r.backup.lastBackupAt, now)}`,
    "",
    "Records:",
    ...Object.entries(r.counts)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([t, n]) => `  ${t}: ${n}`),
    "",
    r.errors.length ? "Recent errors (this session):" : "Recent errors: none this session",
    ...r.errors.map((e) => `  ${e.at.slice(11, 19)} ${e.message}`),
    "",
    "What I was doing when it went wrong:",
    "",
  ];
  return lines.join("\n");
}

/** Tables counted in the report. Rows marked deleted are left out where the table has deleted_at. */
export const reportTables: { table: string; softDelete: boolean }[] = [
  { table: "contacts", softDelete: true },
  { table: "organizations", softDelete: true },
  { table: "interactions", softDelete: true },
  { table: "segments", softDelete: true },
  { table: "transactions", softDelete: true },
  { table: "accounts", softDelete: true },
  { table: "attachments", softDelete: true },
  { table: "gigs", softDelete: true },
  { table: "tours", softDelete: true },
  { table: "tasks", softDelete: true },
  { table: "releases", softDelete: true },
  { table: "tracks", softDelete: true },
  { table: "agreements", softDelete: true },
  { table: "products", softDelete: true },
  { table: "audit_log", softDelete: false },
];
