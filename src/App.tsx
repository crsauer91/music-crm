import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type BackupStatus } from "./api";
import { StatusBar } from "./components/StatusBar";
import { FirstRun } from "./components/FirstRun";
import { ContactsPage } from "./components/ContactsPage";
import { BackupsPage } from "./components/BackupsPage";

type Page = "contacts" | "backups";

export default function App() {
  const [page, setPage] = useState<Page>("contacts");
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api.backupStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    const unlisten = [
      listen("backups-changed", () => {
        setBackupError(null);
        refresh();
      }),
      listen<string>("backup-failed", (e) => {
        setBackupError(e.payload);
        refresh();
      }),
    ];
    return () => {
      window.clearInterval(timer);
      unlisten.forEach((p) => p.then((f) => f()));
    };
  }, [refresh]);

  if (!status) return <div className="loading">Loading…</div>;

  return (
    <div className="shell">
      {!status.backup_dir && <FirstRun onDone={refresh} />}
      <nav className="sidebar">
        <div className="brand">Music CRM</div>
        <button className={page === "contacts" ? "active" : ""} onClick={() => setPage("contacts")}>
          Contacts
        </button>
        <button className={page === "backups" ? "active" : ""} onClick={() => setPage("backups")}>
          Backups &amp; data
        </button>
      </nav>
      <main className="content">
        {page === "contacts" && <ContactsPage />}
        {page === "backups" && <BackupsPage status={status} onChanged={refresh} />}
      </main>
      <StatusBar status={status} error={backupError} onClick={() => setPage("backups")} />
    </div>
  );
}
