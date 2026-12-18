// Fan Engagement dashboard (replaces the Salesforce Fan Engagement dashboard).
// Pure functions over contacts, interactions and gigs so they can be tested
// without a database.
import type { Contact, InteractionChannel } from "../db/schema";
import { normEmail } from "./normalize";
import { scoreLabel } from "./engagement";
import type { SegmentFilter } from "./segments";

const DAY = 86_400_000;

export interface FanInteraction {
  contactId: string;
  occurredAt: string;
  channel: InteractionChannel;
}

export interface FanGig {
  id: string;
  title: string | null;
  venueName: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  playOn: string;
  status: string;
}

export type ScoreBand = "Superfan" | "Engaged" | "Warm" | "Cold";
export const scoreBands: ScoreBand[] = ["Superfan", "Engaged", "Warm", "Cold"];

export interface CityRow {
  key: string;
  city: string;
  region: string | null;
  country: string | null;
  fans: number;
  reachable: number;
  superfans: number;
  avgScore: number;
}

export interface ShowReach {
  gig: FanGig;
  fans: number;
  reachable: number;
  superfans: number;
  /** Fans in the same city who have been to a show before. */
  showGoers: number;
}

export interface FanEngagement {
  total: number;
  /** Has an email, has not opted out and has a consent date. */
  reachable: number;
  avgScore: number;
  active90: number;
  newLast30: number;
  bands: Record<ScoreBand, number>;
  /** Fans added and interactions logged per month, oldest first. */
  months: { month: string; newFans: number; touches: number }[];
  channels: { channel: InteractionChannel; count: number }[];
  top: Contact[];
  drifting: Contact[];
  driftingCount: number;
  neverContacted: number;
  cities: CityRow[];
  noCity: number;
  nearShows: ShowReach[];
  consent: { consented: number; emailNoConsent: number; optedOut: number; noEmail: number };
  sources: { source: string; count: number }[];
}

/** Last touch between these many days ago counts as "drifting away". */
export const DRIFT_FROM_DAYS = 120;
export const DRIFT_TO_DAYS = 365;

const cityKey = (c: { city: string | null; country?: string | null }) => (c.city ?? "").trim().toLowerCase();

export const isReachable = (c: Pick<Contact, "email" | "emailOptOut" | "consentAt">) => !!normEmail(c.email) && !c.emailOptOut && !!c.consentAt;

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** The last `count` calendar months ending with the month of `now`, oldest first. */
export function lastMonths(now: Date, count = 12): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return out;
}

const daysAgo = (iso: string | null, now: Date) => (iso ? (now.getTime() - new Date(iso).getTime()) / DAY : Infinity);

export function fanEngagement(contacts: Contact[], interactions: FanInteraction[], gigs: FanGig[], now = new Date()): FanEngagement {
  const fans = contacts.filter((c) => c.type === "fan" && !c.deletedAt);
  const fanIds = new Set(fans.map((f) => f.id));
  const touches = interactions.filter((i) => fanIds.has(i.contactId));

  const bands: Record<ScoreBand, number> = { Superfan: 0, Engaged: 0, Warm: 0, Cold: 0 };
  let reachable = 0;
  let active90 = 0;
  let newLast30 = 0;
  let neverContacted = 0;
  let scoreSum = 0;
  const consent = { consented: 0, emailNoConsent: 0, optedOut: 0, noEmail: 0 };
  const sources = new Map<string, number>();

  for (const f of fans) {
    bands[scoreLabel(f.engagementScore) as ScoreBand]++;
    scoreSum += f.engagementScore;
    if (isReachable(f)) reachable++;
    const last = daysAgo(f.lastInteractionAt, now);
    if (last <= 90) active90++;
    if (!f.lastInteractionAt) neverContacted++;
    if (daysAgo(f.createdAt, now) <= 30) newLast30++;
    if (f.emailOptOut) consent.optedOut++;
    else if (!normEmail(f.email)) consent.noEmail++;
    else if (f.consentAt) consent.consented++;
    else consent.emailNoConsent++;
    const src = f.source?.trim() || "Added by hand";
    sources.set(src, (sources.get(src) ?? 0) + 1);
  }

  const months = lastMonths(now).map((m) => ({ month: m, newFans: 0, touches: 0 }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  for (const f of fans) {
    const m = byMonth.get(monthKey(new Date(f.createdAt)));
    if (m) m.newFans++;
  }
  const channelCount = new Map<InteractionChannel, number>();
  for (const i of touches) {
    const d = new Date(i.occurredAt);
    const m = byMonth.get(monthKey(d));
    if (m) m.touches++;
    if (daysAgo(i.occurredAt, now) <= 365) channelCount.set(i.channel, (channelCount.get(i.channel) ?? 0) + 1);
  }

  const byScore = (a: Contact, b: Contact) => b.engagementScore - a.engagementScore || a.name.localeCompare(b.name);
  const top = fans.filter((f) => f.engagementScore > 0).sort(byScore).slice(0, 10);
  const driftingAll = fans
    .filter((f) => {
      const d = daysAgo(f.lastInteractionAt, now);
      return d >= DRIFT_FROM_DAYS && d <= DRIFT_TO_DAYS;
    })
    .sort(byScore);

  // Cities: group case-insensitively, show the most common spelling.
  const cityGroups = new Map<string, { spellings: Map<string, number>; rows: Contact[] }>();
  let noCity = 0;
  for (const f of fans) {
    const k = cityKey(f);
    if (!k) {
      noCity++;
      continue;
    }
    if (!cityGroups.has(k)) cityGroups.set(k, { spellings: new Map(), rows: [] });
    const g = cityGroups.get(k)!;
    const s = f.city!.trim();
    g.spellings.set(s, (g.spellings.get(s) ?? 0) + 1);
    g.rows.push(f);
  }
  const mostCommon = <T,>(values: (T | null)[]) => {
    const m = new Map<T, number>();
    values.forEach((v) => v != null && m.set(v, (m.get(v) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const cities: CityRow[] = [...cityGroups.entries()]
    .map(([key, g]) => ({
      key,
      city: [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0],
      region: mostCommon(g.rows.map((r) => r.region?.trim() || null)),
      country: mostCommon(g.rows.map((r) => r.country?.trim() || null)),
      fans: g.rows.length,
      reachable: g.rows.filter(isReachable).length,
      superfans: g.rows.filter((r) => r.engagementScore >= 70).length,
      avgScore: Math.round(g.rows.reduce((s, r) => s + r.engagementScore, 0) / g.rows.length),
    }))
    .sort((a, b) => b.fans - a.fans || b.avgScore - a.avgScore || a.city.localeCompare(b.city));

  // Upcoming shows (not cancelled, next 180 days) and the fans who live there.
  const showGoerIds = new Set(touches.filter((i) => i.channel === "show").map((i) => i.contactId));
  const todayIso = now.toISOString().slice(0, 10);
  const horizon = new Date(now.getTime() + 180 * DAY).toISOString().slice(0, 10);
  const nearShows: ShowReach[] = gigs
    .filter((g) => g.status !== "cancelled" && g.status !== "inquiry" && g.playOn >= todayIso && g.playOn <= horizon)
    .sort((a, b) => a.playOn.localeCompare(b.playOn))
    .map((gig) => {
      const rows = gig.city ? (cityGroups.get(cityKey(gig))?.rows ?? []) : [];
      return {
        gig,
        fans: rows.length,
        reachable: rows.filter(isReachable).length,
        superfans: rows.filter((r) => r.engagementScore >= 70).length,
        showGoers: rows.filter((r) => showGoerIds.has(r.id)).length,
      };
    });

  return {
    total: fans.length,
    reachable,
    avgScore: fans.length ? Math.round(scoreSum / fans.length) : 0,
    active90,
    newLast30,
    bands,
    months,
    channels: [...channelCount.entries()].map(([channel, count]) => ({ channel, count })).sort((a, b) => b.count - a.count),
    top,
    drifting: driftingAll.slice(0, 10),
    driftingCount: driftingAll.length,
    neverContacted,
    cities,
    noCity,
    nearShows,
    consent,
    sources: [...sources.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
  };
}

// Segment filters behind each list, so "Save as segment" gives the same people.
export const fanSegments = {
  superfans: (): SegmentFilter => ({ types: ["fan"], minScore: 70 }),
  drifting: (): SegmentFilter => ({ types: ["fan"], inactiveForDays: DRIFT_FROM_DAYS, activeWithinDays: DRIFT_TO_DAYS }),
  city: (city: string): SegmentFilter => ({ types: ["fan"], city }),
  reachableInCity: (city: string): SegmentFilter => ({ types: ["fan"], city, consentOnly: true, emailable: true }),
};
