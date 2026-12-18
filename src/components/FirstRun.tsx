import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, errorMessage } from "../api";

// First-run setup: a backup folder is required before using the app.
export function FirstRun({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose() {
    setError(null);
    const dir = await open({ directory: true, title: "Choose where Music CRM saves backups" });
    if (typeof dir !== "string") return;
    setBusy(true);
    try {
      await api.setBackupDir(dir);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h2>Welcome to Music CRM</h2>
        <p>
          Your data lives on this computer. Before you start, choose a folder where Music CRM will save automatic daily
          backups.
        </p>
        <p>
          <strong>Recommended:</strong> pick a folder inside iCloud Drive, OneDrive, Google Drive or Dropbox. That gives
          you a free off-site copy if this computer is lost or breaks.
        </p>
        {error && <p className="error">{error}</p>}
        <button className="primary" onClick={choose} disabled={busy}>
          {busy ? "Taking first backup…" : "Choose backup folder"}
        </button>
      </div>
    </div>
  );
}
