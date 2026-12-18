import { describe, expect, it } from "vitest";
import { backupHealth, formatBytes, statusText, timeAgo } from "./health";

const now = new Date("2026-12-18T12:00:00");
const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString();

describe("backupHealth", () => {
  it("is green for a recent backup", () => expect(backupHealth(ago(3), true, true, now)).toBe("ok"));
  it("turns amber after 3 days", () => expect(backupHealth(ago(24 * 3 + 1), true, true, now)).toBe("warn"));
  it("turns red after 7 days", () => expect(backupHealth(ago(24 * 7 + 1), true, true, now)).toBe("bad"));
  it("is red when the folder is unreachable", () => expect(backupHealth(ago(1), false, true, now)).toBe("bad"));
  it("is red when not configured or never run", () => {
    expect(backupHealth(null, false, false, now)).toBe("bad");
    expect(backupHealth(null, true, true, now)).toBe("bad");
  });
});

describe("text helpers", () => {
  it("describes age", () => {
    expect(timeAgo(ago(3), now)).toBe("3 hours ago");
    expect(timeAgo(ago(1), now)).toBe("1 hour ago");
    expect(timeAgo(ago(0), now)).toBe("just now");
    expect(timeAgo(ago(49), now)).toBe("2 days ago");
  });
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
  });
  it("explains status", () => {
    expect(statusText(ago(3), true, true, now)).toBe("Last backup: 3 hours ago");
    expect(statusText(null, false, false, now)).toMatch(/choose a backup folder/);
  });
});
