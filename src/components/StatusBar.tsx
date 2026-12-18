import { useEffect, useState } from "react";
import type { BackupStatus } from "../api";
import { backupHealth, statusText } from "../lib/health";

export function StatusBar({ status, error, onClick }: { status: BackupStatus; error: string | null; onClick: () => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const configured = !!status.backup_dir;
  const health = error ? "bad" : backupHealth(status.last_backup_at, status.reachable, configured, now);
  const text = error ? `Last automatic backup failed: ${error}` : statusText(status.last_backup_at, status.reachable, configured, now);

  return (
    <footer className="statusbar">
      <button className={`health health-${health}`} onClick={onClick} title="Open backup settings">
        <span className="dot" /> {text}
      </button>
    </footer>
  );
}
