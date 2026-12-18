import { useState, type FormEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { api, errorMessage, type SecurityStatus } from "../api";
import { Field } from "./common";
import { IDLE_CHOICES, MIN_PASSPHRASE, MIN_PASSWORD, idleLabel, secretProblem } from "../lib/security";

type Props = { security: SecurityStatus; onChanged: (s: SecurityStatus) => void; onLock: () => void };

export function SecurityPage({ security, onChanged, onLock }: Props) {
  return (
    <div className="page">
      <h1>Security</h1>
      <AppLockCard security={security} onChanged={onChanged} onLock={onLock} />
      <BackupEncryptionCard security={security} onChanged={onChanged} />
      <section className="card">
        <h2>Your computer</h2>
        <p className="muted">
          The app lock keeps people at your computer out of Music CRM, but the database on disk is not encrypted by the app. Turn on FileVault
          (Mac: System Settings &gt; Privacy &amp; Security) or BitLocker / Device Encryption (Windows) so a lost or stolen laptop doesn't expose
          your data.
        </p>
      </section>
    </div>
  );
}

function AppLockCard({ security, onChanged, onLock }: Props) {
  const [mode, setMode] = useState<"idle" | "change" | "off">("idle");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [idle, setIdle] = useState(security.lock_enabled ? security.idle_minutes : 15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reset = () => {
    setMode("idle");
    setCurrent("");
    setPassword("");
    setConfirm("");
  };

  async function run(fn: () => Promise<SecurityStatus>, done: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      onChanged(await fn());
      setNotice(done);
      reset();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const submitNew = (e: FormEvent) => {
    e.preventDefault();
    const problem = secretProblem(password, confirm, MIN_PASSWORD);
    if (problem) return setError(problem);
    const isChange = security.lock_enabled;
    run(
      () => api.setAppLock(isChange ? current : null, password, idle),
      isChange ? "App password changed." : "App lock is on. Music CRM will ask for this password every time it opens.",
    );
  };

  const submitOff = (e: FormEvent) => {
    e.preventDefault();
    run(() => api.setAppLock(current, null, 0), "App lock is off.");
  };

  const changeIdle = (minutes: number) => {
    setIdle(minutes);
    if (security.lock_enabled) run(() => api.setLockIdle(minutes), `Auto-lock: ${idleLabel(minutes).toLowerCase()}.`);
  };

  const shortcut = /Mac/i.test(navigator.userAgent) ? "⌘L" : "Ctrl+L";
  const idleSelect = (
    <Field label="Lock when idle">
      <select value={idle} onChange={(e) => changeIdle(Number(e.target.value))} disabled={busy}>
        {IDLE_CHOICES.map((m) => (
          <option key={m} value={m}>
            {idleLabel(m)}
          </option>
        ))}
      </select>
    </Field>
  );
  const newFields = (
    <>
      <Field label={security.lock_enabled ? "New password" : "Password"}>
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="Confirm password">
        <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
    </>
  );
  const currentField = (
    <Field label="Current password">
      <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
    </Field>
  );

  return (
    <section className="card">
      <h2>App lock {security.lock_enabled ? <span className="badge ok">On</span> : <span className="badge">Off</span>}</h2>
      {!security.lock_enabled ? (
        <form onSubmit={submitNew}>
          <p className="muted">
            Ask for a password when Music CRM opens, and lock it again after a period of inactivity. Useful on a shared or travelling laptop.
            Automatic backups keep running while it's locked.
          </p>
          <div className="form-grid">
            {newFields}
            {idleSelect}
          </div>
          <button className="primary" type="submit" disabled={busy || !password}>
            Turn on app lock
          </button>
        </form>
      ) : (
        <>
          <p className="muted">
            Music CRM asks for your password when it opens. Lock it any time with {shortcut} or the Lock button in the sidebar.
          </p>
          <div className="form-grid">{idleSelect}</div>
          {mode === "idle" && (
            <div className="row">
              <button onClick={onLock} disabled={busy}>
                Lock now
              </button>
              <button onClick={() => setMode("change")} disabled={busy}>
                Change password…
              </button>
              <button onClick={() => setMode("off")} disabled={busy}>
                Turn off…
              </button>
            </div>
          )}
          {mode === "change" && (
            <form onSubmit={submitNew}>
              <div className="form-grid">
                {currentField}
                {newFields}
              </div>
              <div className="row">
                <button className="primary" type="submit" disabled={busy || !current || !password}>
                  Change password
                </button>
                <button type="button" onClick={reset}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {mode === "off" && (
            <form onSubmit={submitOff}>
              <div className="form-grid">{currentField}</div>
              <div className="row">
                <button className="primary" type="submit" disabled={busy || !current}>
                  Turn off app lock
                </button>
                <button type="button" onClick={reset}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </>
      )}
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
    </section>
  );
}

function BackupEncryptionCard({ security, onChanged }: Omit<Props, "onLock">) {
  const [editing, setEditing] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const on = security.backup_encryption;

  async function run(fn: () => Promise<SecurityStatus>, done: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      onChanged(await fn());
      setNotice(done);
      setEditing(false);
      setPassphrase("");
      setConfirm("");
      setSaved(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = secretProblem(passphrase, confirm, MIN_PASSPHRASE);
    if (problem) return setError(problem);
    if (!saved) return setError("Confirm that you've saved the passphrase somewhere safe.");
    run(
      () => api.setBackupPassphrase(passphrase),
      on
        ? "New passphrase set. New backups use it; older backups still open on this computer."
        : "Backups are now encrypted. An encrypted backup was saved just now.",
    );
  };

  const turnOff = async () => {
    const ok = await ask(
      "Turn off backup encryption? New backups will be saved unencrypted in your backup folder. Backups that are already encrypted stay encrypted and still open on this computer.",
      { title: "Backup encryption", kind: "warning", okLabel: "Turn off", cancelLabel: "Keep encryption" },
    );
    if (ok) run(() => api.setBackupPassphrase(null), "Backup encryption is off.");
  };

  return (
    <section className="card">
      <h2>Backup encryption {on ? <span className="badge ok">On</span> : <span className="badge">Off</span>}</h2>
      <p className="muted">
        Your backups hold fans' personal details and your finances, and usually sit in a cloud-synced folder. With encryption on, every backup is
        locked with a passphrase (AES-256) before it reaches that folder.
      </p>
      {on && !editing && (
        <>
          <p>
            New backups are encrypted. This computer remembers the key, so automatic backups and restores here need nothing from you. You'll
            need the passphrase to restore on another computer.
          </p>
          <p className="muted small">
            Backups made before encryption was turned on are not encrypted. Once you have a recent encrypted backup you can delete the older
            ones from your backup folder.
          </p>
          <div className="row">
            <button onClick={() => setEditing(true)} disabled={busy}>
              Change passphrase…
            </button>
            <button onClick={turnOff} disabled={busy}>
              Turn off…
            </button>
          </div>
        </>
      )}
      {(!on || editing) && (
        <form onSubmit={submit}>
          <p className="warning-box">
            <strong>There is no way to recover a lost passphrase.</strong> If you lose it and this computer, your encrypted backups can't be
            opened by anyone, including you. Save it in a password manager.
          </p>
          <div className="form-grid">
            <Field label={on ? "New passphrase" : "Passphrase"}>
              <input type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
            </Field>
            <Field label="Confirm passphrase">
              <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
          </div>
          <label className="check">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I've saved this passphrase somewhere safe
          </label>
          <p className="muted small">At least {MIN_PASSPHRASE} characters. A few unrelated words make a strong, memorable passphrase.</p>
          <div className="row">
            <button className="primary" type="submit" disabled={busy || !passphrase}>
              {busy ? "Encrypting…" : on ? "Change passphrase" : "Encrypt backups"}
            </button>
            {editing && (
              <button type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
    </section>
  );
}
