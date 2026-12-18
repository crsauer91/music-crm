import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage, type SecurityStatus } from "../api";
import { waitText } from "../lib/security";

export function LockScreen({ status, onUnlocked }: { status: SecurityStatus; onUnlocked: (s: SecurityStatus) => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(status.retry_after_secs);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  useEffect(() => {
    if (!busy && wait <= 0) input.current?.focus();
  }, [busy, wait]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy || wait > 0) return;
    setBusy(true);
    setError(null);
    try {
      const s = await api.unlockApp(password);
      setPassword("");
      onUnlocked(s);
    } catch (err) {
      setError(errorMessage(err));
      setPassword("");
      api.securityStatus().then((s) => setWait(s.retry_after_secs)).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={submit}>
        <div className="brand">Music CRM</div>
        <h1>Locked</h1>
        <p className="muted">Enter your app password to continue.</p>
        <input
          ref={input}
          type="password"
          aria-label="App password"
          placeholder="App password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy || wait > 0}
        />
        <button className="primary" type="submit" disabled={!password || busy || wait > 0}>
          {busy ? "Checking…" : "Unlock"}
        </button>
        {error && <p className="error">{error}</p>}
        {wait > 0 && <p className="muted">{waitText(wait)}</p>}
        <p className="muted small">Forgot it? See "Forgot your app password" in the user guide. Your data and backups aren't affected.</p>
      </form>
    </div>
  );
}
