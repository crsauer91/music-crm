import { describe, expect, it } from "vitest";
import guideText from "../../docs/USER_GUIDE.md?raw";
import type { Contact } from "../db/schema";
import { fanEngagement, fanSegments, lastMonths, type FanGig } from "./fanEngagement";
import { matchesSegment } from "./segments";
import { fold, searchItems, type SearchItem } from "./search";
import { inline, parseGuide, renderMarkdown } from "./guide";
import { buildReport, describeSystem, recordError, recentErrors, scrub } from "./diagnostics";

const now = new Date("2026-12-18T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();

let n = 0;
const fan = (o: Partial<Contact>): Contact =>
  ({
    id: `c${++n}`,
    name: `Fan ${n}`,
    type: "fan",
    email: null,
    emailOptOut: false,
    engagementScore: 0,
    consentAt: null,
    lastInteractionAt: null,
    city: null,
    region: null,
    country: null,
    source: null,
    createdAt: daysAgo(400),
    deletedAt: null,
    ...o,
  }) as Contact;

const gig = (o: Partial<FanGig>): FanGig => ({ id: "g", title: null, venueName: "The Room", city: null, region: null, country: null, playOn: "2027-01-20", status: "confirmed", ...o });

describe("fan engagement", () => {
  const ada = fan({ name: "Ada", email: "ada@x.com", consentAt: "2026-01-01", engagementScore: 85, lastInteractionAt: daysAgo(10), city: "Austin", region: "TX", source: "Bandcamp" });
  const bo = fan({ name: "Bo", email: "bo@x.com", engagementScore: 45, lastInteractionAt: daysAgo(200), city: "austin ", createdAt: daysAgo(5) });
  const cy = fan({ name: "Cy", email: "cy@x.com", consentAt: "2026-01-01", emailOptOut: true, engagementScore: 20, lastInteractionAt: daysAgo(500), city: "Denver" });
  const di = fan({ name: "Di", engagementScore: 0, city: null, createdAt: daysAgo(20) });
  const pro = fan({ name: "Venue Pat", type: "venue_contact", engagementScore: 99, city: "Austin" });
  const gone = fan({ name: "Deleted", deletedAt: daysAgo(1), engagementScore: 99 });
  const all = [ada, bo, cy, di, pro, gone];
  const ints = [
    { contactId: ada.id, occurredAt: daysAgo(10), channel: "show" as const },
    { contactId: ada.id, occurredAt: daysAgo(40), channel: "purchase" as const },
    { contactId: bo.id, occurredAt: daysAgo(200), channel: "email" as const },
    { contactId: pro.id, occurredAt: daysAgo(3), channel: "call" as const },
  ];
  const gigs = [
    gig({ id: "g1", city: "Austin", playOn: "2027-01-20" }),
    gig({ id: "g2", city: "Denver", playOn: "2027-02-01", status: "hold" }),
    gig({ id: "g3", city: "Austin", playOn: "2027-01-05", status: "cancelled" }),
    gig({ id: "g4", city: "Austin", playOn: "2027-01-06", status: "inquiry" }),
    gig({ id: "g5", city: "Austin", playOn: "2026-11-01", status: "played" }),
    gig({ id: "g6", city: "Austin", playOn: "2027-12-01" }),
  ];
  const d = fanEngagement(all, ints, gigs, now);

  it("counts only live fans", () => {
    expect(d.total).toBe(4);
    expect(d.top.map((c) => c.name)).toEqual(["Ada", "Bo", "Cy"]);
  });
  it("works out headline numbers", () => {
    expect(d.reachable).toBe(1); // Ada; Cy opted out, Bo has no consent
    expect(d.active90).toBe(1);
    expect(d.newLast30).toBe(2);
    expect(d.avgScore).toBe(Math.round((85 + 45 + 20 + 0) / 4));
    expect(d.neverContacted).toBe(1);
    expect(d.bands).toEqual({ Superfan: 1, Engaged: 1, Warm: 1, Cold: 1 });
    expect(d.consent).toEqual({ consented: 1, emailNoConsent: 1, optedOut: 1, noEmail: 1 });
  });
  it("lists fans drifting away (4 to 12 months since last contact)", () => {
    expect(d.drifting.map((c) => c.name)).toEqual(["Bo"]);
    expect(d.driftingCount).toBe(1);
  });
  it("groups cities case-insensitively and keeps the common spelling", () => {
    expect(d.cities[0]).toMatchObject({ city: "Austin", region: "TX", fans: 2, reachable: 1, superfans: 1, avgScore: 65 });
    expect(d.cities.map((c) => c.city)).toEqual(["Austin", "Denver"]);
    expect(d.noCity).toBe(1);
  });
  it("matches upcoming held and confirmed shows within six months to fans there", () => {
    expect(d.nearShows.map((s) => s.gig.id)).toEqual(["g1", "g2"]);
    expect(d.nearShows[0]).toMatchObject({ fans: 2, reachable: 1, superfans: 1, showGoers: 1 });
    expect(d.nearShows[1]).toMatchObject({ fans: 1, reachable: 0 });
  });
  it("buckets the last 12 months and channels", () => {
    expect(d.months).toHaveLength(12);
    expect(d.months.at(-1)!.month).toBe("2026-12");
    expect(d.months.at(-1)!.newFans).toBe(1);
    expect(d.months.at(-2)!.newFans).toBe(1);
    expect(d.months.reduce((s, m) => s + m.touches, 0)).toBe(3); // the venue contact's call is not a fan touch
    expect(d.channels.map((c) => c.channel).sort()).toEqual(["email", "purchase", "show"]);
    expect(d.sources[0]).toEqual({ source: "Added by hand", count: 3 });
  });
  it("lastMonths crosses the year boundary", () => {
    expect(lastMonths(new Date(2027, 1, 10), 3)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });
  it("saved segments give the same people as the lists", () => {
    const empty = new Set<string>();
    const live = all.filter((c) => !c.deletedAt);
    expect(live.filter((c) => matchesSegment(c, empty, fanSegments.superfans(), now)).map((c) => c.name)).toEqual(["Ada"]);
    expect(live.filter((c) => matchesSegment(c, empty, fanSegments.drifting(), now)).map((c) => c.name)).toEqual(["Bo"]);
    expect(live.filter((c) => matchesSegment(c, empty, fanSegments.reachableInCity("Austin"), now)).map((c) => c.name)).toEqual(["Ada"]);
  });
  it("handles no fans", () => {
    const e = fanEngagement([], [], [], now);
    expect(e.total).toBe(0);
    expect(e.avgScore).toBe(0);
    expect(e.cities).toEqual([]);
  });
});

describe("search", () => {
  const items: SearchItem[] = [
    { kind: "page", id: "releases", title: "Releases", extra: ["isrc splits"] },
    { kind: "contact", id: "1", title: "Beyoncé Knowles", subtitle: "fan · Houston", extra: ["bey@example.com"] },
    { kind: "contact", id: "2", title: "Rel Smith", subtitle: "industry" },
    { kind: "organization", id: "3", title: "The Release Room", subtitle: "venue" },
    { kind: "track", id: "r1", title: "Night Drive", extra: ["USABC2600001"] },
    { kind: "guide", id: "money", title: "Money", extra: ["reconcile a statement"] },
  ];
  it("ignores accents and case", () => {
    expect(fold("Beyoncé")).toBe("beyonce");
    expect(searchItems(items, "beyonce").map((i) => i.id)).toEqual(["1"]);
  });
  it("matches hidden fields like email and ISRC", () => {
    expect(searchItems(items, "bey@example").map((i) => i.id)).toEqual(["1"]);
    expect(searchItems(items, "usabc26").map((i) => i.id)).toEqual(["r1"]);
  });
  it("ranks title prefix, then word start, then anything else", () => {
    expect(searchItems(items, "rel").map((i) => i.id)).toEqual(["releases", "2", "3"]);
  });
  it("needs every word", () => {
    expect(searchItems(items, "beyonce houston").map((i) => i.id)).toEqual(["1"]);
    expect(searchItems(items, "beyonce denver")).toEqual([]);
  });
  it("returns nothing for an empty query and respects the limit", () => {
    expect(searchItems(items, "  ")).toEqual([]);
    expect(searchItems(items, "e", 2)).toHaveLength(2);
  });
});

describe("user guide", () => {
  it("renders the subset of Markdown the guide uses, escaping HTML", () => {
    expect(inline("**Bold** and `<code>` and [a link](https://x.y)")).toBe("<strong>Bold</strong> and <code>&lt;code&gt;</code> and a link");
    expect(inline("<script>")).toBe("&lt;script&gt;");
    const html = renderMarkdown("Para one\ncontinues.\n\n- a\n- b\n\n1. one\n2. two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n### Sub");
    expect(html).toContain("<p>Para one continues.</p>");
    expect(html).toContain("<ul><li>a</li><li>b</li></ul>");
    expect(html).toContain("<ol><li>one</li><li>two</li></ol>");
    expect(html).toContain("<thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody>");
    expect(html).toContain("<h4>Sub</h4>");
  });
  it("splits the real guide into sections with unique ids", () => {
    const sections = parseGuide(guideText);
    expect(sections.length).toBeGreaterThan(8);
    expect(sections[0].title).toBe("Getting started");
    expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
    expect(sections.find((s) => s.id === "fan-engagement")?.text).toContain("Drifting away");
    for (const s of sections) expect(s.html).not.toMatch(/<a |<script/);
  });
});

describe("problem report", () => {
  it("scrubs emails, user folders and quoted values from errors", () => {
    expect(scrub("UNIQUE failed for ada@example.com at /Users/ada/Library/x and 'Ada Lovelace'")).toBe(
      "UNIQUE failed for <email> at /Users/<user>/Library/x and '…'",
    );
    expect(scrub("C:\\Users\\Ada\\AppData")).toBe("C:\\Users\\<user>\\AppData");
  });
  it("keeps only the last 20 errors", () => {
    for (let i = 0; i < 25; i++) recordError(`e${i}`, now);
    const list = recentErrors();
    expect(list).toHaveLength(20);
    expect(list[0].message).toBe("e5");
  });
  it("names the system from the user agent", () => {
    expect(describeSystem("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toBe("macOS 10.15.7");
    expect(describeSystem("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows (NT 10.0)");
  });
  it("builds a report without personal data", () => {
    const text = buildReport({
      appVersion: "0.6.0",
      schemaVersion: 5,
      userAgent: "Mozilla/5.0 (Windows NT 10.0)",
      counts: { contacts: 12, gigs: 3 },
      backup: { folderSet: true, reachable: false, lastBackupAt: new Date(now.getTime() - 3 * 86_400_000).toISOString() },
      errors: [{ at: now.toISOString(), message: "boom" }],
      now,
    });
    expect(text).toContain("App version: 0.6.0");
    expect(text).toContain("Database version: 5");
    expect(text).toContain("Backup folder: set but NOT reachable");
    expect(text).toContain("Last backup: 3 days ago");
    expect(text).toContain("  contacts: 12");
    expect(text).toContain("12:00:00 boom");
  });
});
