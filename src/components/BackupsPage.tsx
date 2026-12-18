import { useCallback, useEffect, useState } from "react";
import { ask, message, open } from "@tauri-apps/plugin-dialog";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { api, errorMessage, type BackupInfo, type BackupStatus, type Manifest } from "../api";
import { formatBytes } from "../lib/health";

const kindLabel: Record<string, string> = {
  auto: "Automatic",
  manual: "Manual",
  "pre-migration": "Before upgrade",
  "pre-update": "Before update",
  "pre-restore": "Before restore",
  "pre-import": "Before import",
};

function totalRecords(m: Manifest | null): string {
  if (!m) return "unreadable";
  const { contacts = 0, organizations = 0, interactions = 0 } = m.record_counts;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return [plural(contacts, "contact"), organizations && plural(organizations, "organization"), interactions && plural(interactions, "interaction")]
    .filter(Boolean)
    .join(", ");
}

export function BackupsPage({ status, onChanged }: { status: BackupStatus; onChanged: () => void }) {
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState("");

  const load = useCallback(() => {
    api.listBackups().then(setBackups).catch((e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    load();
    api.appVersion().then(setVersion);
  }, [load, status.last_backup_at]);

  async function run<T>(label: string, fn: () => Promise<T>) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      load();
      onChanged();
    }
  }

  const backupNow = () =>
    run("Backing up…", async () => {
      const b = await api.backupNow("manual");
      setNotice(`Backup saved: ${b.file_name}`);
    });

  const changeFolder = async () => {
    const dir = await open({ directory: true, title: "Choose backup folder" });
    if (typeof dir !== "string") return;
    await run("Switching folder…", async () => {
      await api.setBackupDir(dir);
      setNotice(`Backups now go to ${dir}. A first backup was saved there.`);
    });
  };

  async function restore(path: string, label: string) {
    const manifest = await run("Checking backup…", () => api.verifyBackup(path));
    if (!manifest) return;
    const ok = await ask(
      `Restore the backup from ${label}?\n\nIt holds ${totalRecords(manifest)}. Your current data will be replaced, ` +
        `and a safety backup of it is taken first so you can undo this.`,
      { title: "Restore backup", kind: "warning", okLabel: "Restore", cancelLabel: "Cancel" },
    );
    if (!ok) return;
    const done = await run("Restoring…", () => api.restoreBackup(path));
    if (done) {
      await message("Restore complete. Music CRM will reload.", { title: "Restore backup" });
      window.location.reload();
    }
  }

  const restoreFromFile = async () => {
    const file = await open({ title: "Choose a Music CRM backup", filters: [{ name: "Music CRM backup", extensions: ["mcrmbak"] }] });
    if (typeof file === "string") await restore(file, file.split(/[\\/]/).pop() ?? file);
  };

  const exportAll = async () => {
    const dir = await open({ directory: true, title: "Choose where to save the export" });
    if (typeof dir !== "string") return;
    await run("Exporting…", async () => {
      const out = await api.exportAll(dir);
      setNotice(`Exported every table to CSV and JSON in ${out}`);
    });
  };

  const checkForUpdates = () =>
    run("Checking for updates…", async () => {
      const update = await check();
      if (!update) {
        setNotice(`You have the latest version (${version}).`);
        return;
      }
      const ok = await ask(`Version ${update.version} is available. Back up and install it now?`, {
        title: "Update Music CRM",
        okLabel: "Back up and install",
      });
      if (!ok) return;
      // Always back up before an update so a bad update can be rolled back.
      await api.backupNow("pre-update");
      await update.downloadAndInstall();
      await relaunch();
    });

  return (
    <div className="page">
      <h1>Backups &amp; data</h1>

      <section className="card">
        <h2>Backup folder</h2>
        <p className="mono">{status.backup_dir ?? "Not set"}</p>
        {!status.reachable && status.backup_dir && <p className="error">This folder can't be reached right now.</p>}
        <p className="muted">
          Automatic backups run once a day while the app is open and when you quit. The last 7 daily, 4 weekly and 12
          monthly automatic backups are kept; manual and safety backups are kept until you delete them.
        </p>
        <div className="row">
          <button className="primary" onClick={backupNow} disabled={!!busy || !status.backup_dir}>
            Back up now
          </button>
          <button onClick={changeFolder} disabled={!!busy}>
            Change folder…
          </button>
          <button onClick={restoreFromFile} disabled={!!busy}>
            Restore from file…
          </button>
        </div>
      </section>

      {busy && <p className="notice">{busy}</p>}
      {notice && <p className="notice">{notice}</p>}
      {error && <p className="error">{error}</p>}

      <section className="card">
        <h2>Snapshots</h2>
        {backups.length === 0 ? (
          <p className="muted">No backups yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Taken</th>
                <th>Type</th>
                <th>Contents</th>
                <th>Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {backups.map((b) => {
                const when = new Date(b.taken_at).toLocaleString();
                return (
                  <tr key={b.file_name}>
                    <td>{when}</td>
                    <td>{kindLabel[b.kind] ?? b.kind}</td>
                    <td>{totalRecords(b.manifest)}</td>
                    <td>{formatBytes(b.size_bytes)}</td>
                    <td>
                      <button onClick={() => restore(b.path, when)} disabled={!!busy || !b.manifest}>
                        Restore
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2>Export</h2>
        <p className="muted">Save every table as CSV and JSON, plus all attachments, to a folder you choose. Your data can always leave the app.</p>
        <button onClick={exportAll} disabled={!!busy}>
          Export all data…
        </button>
      </section>

      <section className="card">
        <h2>App</h2>
        <p className="muted">
          Version {version}. Data folder: <span className="mono">{status.data_dir}</span>
        </p>
        <button onClick={checkForUpdates} disabled={!!busy}>
          Check for updates
        </button>
      </section>
    </div>
  );
}
