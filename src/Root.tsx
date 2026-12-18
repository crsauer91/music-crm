// Wraps the app with the app lock: shows the lock screen when locked,
// locks after idle time and on Cmd/Ctrl+L. The app is only mounted after the
// first unlock, and afterwards it stays mounted but hidden while locked, so
// half-typed edits survive an auto-lock. Rust refuses data commands while
// locked, so hiding the screen is not the only protection.
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import App from "./App";
import { api, type SecurityStatus } from "./api";
import { LockScreen } from "./components/LockScreen";
import { idleExpired } from "./lib/security";

const ACTIVITY_EVENTS = ["mousemove", "mousedown", "keydown", "wheel", "touchstart"] as const;

export function Root() {
  const [security, setSecurity] = useState<SecurityStatus | null>(null);
  const [opened, setOpened] = useState(false);
  const lastActivity = useRef(Date.now());

  const apply = useCallback((s: SecurityStatus) => {
    setSecurity(s);
    if (!s.locked) {
      lastActivity.current = Date.now();
      setOpened(true);
    }
  }, []);

  useEffect(() => {
    api
      .securityStatus()
      .then(apply)
      .catch(() => {
        // Older backend or no lock support: run unlocked.
        setOpened(true);
      });
    const unlisten = listen("app-locked", () => api.securityStatus().then(apply));
    return () => {
      unlisten.then((f) => f());
    };
  }, [apply]);

  const lock = useCallback(() => {
    api.lockApp().then(apply).catch(() => {});
  }, [apply]);

  const active = !!security?.lock_enabled && !security.locked;
  const idleMinutes = security?.idle_minutes ?? 0;

  // Auto-lock after idle time.
  useEffect(() => {
    if (!active || idleMinutes === 0) return;
    lastActivity.current = Date.now();
    const touch = () => {
      lastActivity.current = Date.now();
    };
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = window.setInterval(() => {
      if (idleExpired(lastActivity.current, Date.now(), idleMinutes)) lock();
    }, 15_000);
    return () => {
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, touch));
      window.clearInterval(timer);
    };
  }, [active, idleMinutes, lock]);

  // Cmd/Ctrl+L locks now.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        lock();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, lock]);

  if (!security && !opened) return <div className="loading">Loading…</div>;
  const locked = !!security?.locked;

  return (
    <>
      {opened && (
        <div style={{ display: locked ? "none" : "contents" }} inert={locked} aria-hidden={locked}>
          <App security={security} onSecurityChanged={apply} onLock={lock} />
        </div>
      )}
      {locked && security && <LockScreen status={security} onUnlocked={apply} />}
    </>
  );
}
