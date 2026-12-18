// App lock and backup encryption helpers that don't need the Rust side.
// The lock itself is enforced in Rust (src-tauri/src/security.rs).

export const MIN_PASSWORD = 6; // security::MIN_PASSWORD
export const MIN_PASSPHRASE = 10; // crypto::MIN_PASSPHRASE
export const IDLE_CHOICES = [0, 5, 15, 30, 60]; // security::IDLE_CHOICES

export function idleLabel(minutes: number): string {
  return minutes === 0 ? "Never" : minutes === 60 ? "After 1 hour" : `After ${minutes} minutes`;
}

/** True once `minutes` of inactivity have passed. 0 means never auto-lock. */
export function idleExpired(lastActivity: number, now: number, minutes: number): boolean {
  return minutes > 0 && now - lastActivity >= minutes * 60_000;
}

/** Returns what's wrong with a new password or passphrase, or null if it's fine. */
export function secretProblem(value: string, confirm: string, min: number): string | null {
  if ([...value].length < min) return `Use at least ${min} characters.`;
  if (value.trim() !== value) return "Don't start or end with a space.";
  if (value !== confirm) return "The two entries don't match.";
  return null;
}

/** "Try again in 30 seconds" countdown text for the lock screen. */
export function waitText(secs: number): string {
  if (secs <= 0) return "";
  if (secs >= 60) {
    const m = Math.ceil(secs / 60);
    return `Try again in ${m} minute${m === 1 ? "" : "s"}.`;
  }
  return `Try again in ${secs} second${secs === 1 ? "" : "s"}.`;
}
