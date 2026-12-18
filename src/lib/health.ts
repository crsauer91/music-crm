// Backup health shown in the status bar: green under 3 days, amber after 3,
// red after 7 or when the backup folder is missing or unreachable.

export type Health = "ok" | "warn" | "bad";

const DAY = 24 * 60 * 60 * 1000;

export function backupHealth(lastBackupAt: string | null, reachable: boolean, configured: boolean, now: Date): Health {
  if (!configured || !reachable || !lastBackupAt) return "bad";
  const age = now.getTime() - new Date(lastBackupAt).getTime();
  if (age > 7 * DAY) return "bad";
  if (age > 3 * DAY) return "warn";
  return "ok";
}

export function timeAgo(iso: string, now: Date): string {
  const secs = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (secs < 60) return "just now";
  const units: [number, string][] = [
    [60 * 60 * 24 * 365, "year"],
    [60 * 60 * 24 * 30, "month"],
    [60 * 60 * 24 * 7, "week"],
    [60 * 60 * 24, "day"],
    [60 * 60, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (secs >= size) {
      const n = Math.floor(secs / size);
      return `${n} ${name}${n === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function statusText(lastBackupAt: string | null, reachable: boolean, configured: boolean, now: Date): string {
  if (!configured) return "Backups are off: choose a backup folder";
  if (!reachable) return "Backup folder is unreachable";
  if (!lastBackupAt) return "No backup yet";
  return `Last backup: ${timeAgo(lastBackupAt, now)}`;
}
