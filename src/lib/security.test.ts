import { describe, expect, it } from "vitest";
import { idleExpired, idleLabel, secretProblem, waitText, IDLE_CHOICES } from "./security";

describe("app lock helpers", () => {
  it("expires only after the idle time, never when off", () => {
    const t = 1_000_000;
    expect(idleExpired(t, t + 14 * 60_000, 15)).toBe(false);
    expect(idleExpired(t, t + 15 * 60_000, 15)).toBe(true);
    expect(idleExpired(t, t + 999 * 60_000, 0)).toBe(false);
  });

  it("labels every idle choice", () => {
    expect(IDLE_CHOICES.map(idleLabel)).toEqual(["Never", "After 5 minutes", "After 15 minutes", "After 30 minutes", "After 1 hour"]);
  });

  it("checks new passwords and passphrases", () => {
    expect(secretProblem("short", "short", 6)).toBe("Use at least 6 characters.");
    expect(secretProblem(" padded pass", " padded pass", 6)).toBe("Don't start or end with a space.");
    expect(secretProblem("long enough", "long enougj", 6)).toBe("The two entries don't match.");
    expect(secretProblem("long enough", "long enough", 6)).toBeNull();
    // Counts characters, not UTF-16 units.
    expect(secretProblem("ééééé", "ééééé", 6)).toBe("Use at least 6 characters.");
  });

  it("formats the retry wait", () => {
    expect(waitText(0)).toBe("");
    expect(waitText(1)).toBe("Try again in 1 second.");
    expect(waitText(30)).toBe("Try again in 30 seconds.");
    expect(waitText(61)).toBe("Try again in 2 minutes.");
  });
});
