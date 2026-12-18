// Saved segments: a filter over contacts (replaces Salesforce campaign member
// lists and list views), plus exports for Mailchimp or any email tool.
import type { Contact, ContactType } from "../db/schema";
import { toCsv } from "./csv";
import { normEmail, splitName } from "./normalize";

export interface SegmentFilter {
  search?: string;
  types?: ContactType[];
  /** Tag ids; the contact needs at least one. */
  tagsAny?: string[];
  /** Tag ids; the contact needs all of them. */
  tagsAll?: string[];
  /** Tag ids; the contact must have none. */
  tagsNone?: string[];
  city?: string;
  region?: string;
  country?: string;
  organizationId?: string;
  minScore?: number;
  /** Only contacts with an email address who have not opted out. */
  emailable?: boolean;
  /** Only contacts with a recorded consent date. */
  consentOnly?: boolean;
  /** Last interaction within N days. */
  activeWithinDays?: number;
  /** No interaction for at least N days (or never). */
  inactiveForDays?: number;
}

const DAY = 86_400_000;
const eqi = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

export function matchesSegment(c: Contact, tagIds: ReadonlySet<string>, f: SegmentFilter, now = new Date()): boolean {
  if (f.search) {
    const q = f.search.trim().toLowerCase();
    const hay = [c.name, c.email, c.email2, c.phone, c.city, c.notes, c.title].join(" ").toLowerCase();
    if (q && !hay.includes(q)) return false;
  }
  if (f.types?.length && !f.types.includes(c.type)) return false;
  if (f.tagsAny?.length && !f.tagsAny.some((t) => tagIds.has(t))) return false;
  if (f.tagsAll?.length && !f.tagsAll.every((t) => tagIds.has(t))) return false;
  if (f.tagsNone?.length && f.tagsNone.some((t) => tagIds.has(t))) return false;
  if (f.city && !eqi(c.city, f.city)) return false;
  if (f.region && !eqi(c.region, f.region)) return false;
  if (f.country && !eqi(c.country, f.country)) return false;
  if (f.organizationId && c.organizationId !== f.organizationId) return false;
  if (f.minScore !== undefined && c.engagementScore < f.minScore) return false;
  if (f.emailable && (!normEmail(c.email) || c.emailOptOut)) return false;
  if (f.consentOnly && (!c.consentAt || c.emailOptOut)) return false;
  const last = c.lastInteractionAt ? new Date(c.lastInteractionAt).getTime() : null;
  if (f.activeWithinDays !== undefined && (last === null || now.getTime() - last > f.activeWithinDays * DAY)) return false;
  if (f.inactiveForDays !== undefined && last !== null && now.getTime() - last < f.inactiveForDays * DAY) return false;
  return true;
}

export function parseFilter(json: string): SegmentFilter {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}

/** Removes empty values so saved filters stay small and readable. */
export function cleanFilter(f: SegmentFilter): SegmentFilter {
  return Object.fromEntries(
    Object.entries(f).filter(([, v]) => !(v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0))),
  ) as SegmentFilter;
}

/**
 * Mailchimp audience import format. Contacts without a valid email or who opted
 * out are always left out, whatever the segment says.
 */
export function mailchimpCsv(rows: Contact[], tagNames: (contactId: string) => string[]): { csv: string; count: number } {
  const out = rows
    .filter((c) => normEmail(c.email) && !c.emailOptOut)
    .map((c) => {
      const { first, last } = splitName(c.name);
      return [c.email!.trim(), first, last, c.phone ?? "", c.city ?? "", c.region ?? "", c.country ?? "", tagNames(c.id).join(",")];
    });
  return {
    csv: toCsv(["Email Address", "First Name", "Last Name", "Phone Number", "City", "State", "Country", "Tags"], out),
    count: out.length,
  };
}

export function contactsCsv(rows: Contact[], tagNames: (contactId: string) => string[], orgName: (id: string | null) => string): string {
  return toCsv(
    ["Name", "Type", "Email", "Phone", "Organization", "Title", "City", "State", "Country", "Engagement score", "Last interaction", "Consent date", "Opted out", "Tags"],
    rows.map((c) => [
      c.name,
      c.type,
      c.email,
      c.phone,
      orgName(c.organizationId),
      c.title,
      c.city,
      c.region,
      c.country,
      c.engagementScore,
      c.lastInteractionAt?.slice(0, 10),
      c.consentAt,
      c.emailOptOut ? "yes" : "",
      tagNames(c.id).join(", "),
    ]),
  );
}
