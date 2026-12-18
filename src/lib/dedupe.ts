// Duplicate detection and merge rules for contacts.
//
// Two contacts are the same person when they share an ID from another system,
// any email address or any phone number. A matching name in the same city is
// only flagged as a possible duplicate for the user to review, never merged
// automatically.
import type { Socials } from "../db/schema";
import { normEmail, normName, normPhone } from "./normalize";

export interface Matchable {
  id: string;
  name: string;
  email: string | null;
  email2?: string | null;
  phone: string | null;
  phone2?: string | null;
  city?: string | null;
  externalId?: string | null;
}

export type MatchReason = "ID from other system" | "email" | "phone" | "name and city" | "name";

export interface Match {
  id: string;
  reason: MatchReason;
}

const nameCity = (m: Pick<Matchable, "name" | "city">) => {
  const n = normName(m.name);
  const c = normName(m.city);
  return n.includes(" ") && c ? `${n}|${c}` : null;
};

export class ContactIndex {
  private byExternal = new Map<string, string>();
  private byEmail = new Map<string, string>();
  private byPhone = new Map<string, string>();
  private byNameCity = new Map<string, string>();

  constructor(records: Matchable[] = []) {
    records.forEach((r) => this.add(r));
  }

  add(r: Matchable) {
    const put = (map: Map<string, string>, k: string | null | undefined) => {
      if (k && !map.has(k)) map.set(k, r.id);
    };
    put(this.byExternal, r.externalId?.trim() || null);
    put(this.byEmail, normEmail(r.email));
    put(this.byEmail, normEmail(r.email2));
    put(this.byPhone, normPhone(r.phone));
    put(this.byPhone, normPhone(r.phone2));
    put(this.byNameCity, nameCity(r));
  }

  /** Strong matches only (ID, email, phone) unless `includeNameCity` is set. */
  find(r: Omit<Matchable, "id">, includeNameCity = false): Match | null {
    const ext = r.externalId?.trim();
    if (ext && this.byExternal.has(ext)) return { id: this.byExternal.get(ext)!, reason: "ID from other system" };
    for (const e of [r.email, r.email2]) {
      const k = normEmail(e);
      if (k && this.byEmail.has(k)) return { id: this.byEmail.get(k)!, reason: "email" };
    }
    for (const p of [r.phone, r.phone2]) {
      const k = normPhone(p);
      if (k && this.byPhone.has(k)) return { id: this.byPhone.get(k)!, reason: "phone" };
    }
    const nc = nameCity(r);
    if (includeNameCity && nc && this.byNameCity.has(nc)) return { id: this.byNameCity.get(nc)!, reason: "name and city" };
    return null;
  }
}

export interface DuplicateGroup {
  ids: string[];
  reasons: MatchReason[];
}

/** Groups existing contacts that look like the same person. */
export function findDuplicateGroups(records: Matchable[]): DuplicateGroup[] {
  const parent = new Map<string, string>();
  const reasons = new Map<string, Set<MatchReason>>();
  const root = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(id, r);
    return r;
  };
  records.forEach((r) => parent.set(r.id, r.id));

  const link = (keyOf: (r: Matchable) => (string | null)[], reason: MatchReason) => {
    const seen = new Map<string, string>();
    for (const r of records) {
      for (const k of keyOf(r)) {
        if (!k) continue;
        const other = seen.get(k);
        if (!other) {
          seen.set(k, r.id);
          continue;
        }
        const a = root(other);
        const b = root(r.id);
        if (a !== b) parent.set(b, a);
        const top = root(a);
        const set = reasons.get(top) ?? new Set();
        set.add(reason);
        reasons.set(top, set);
      }
    }
  };
  link((r) => [r.externalId?.trim() || null], "ID from other system");
  link((r) => [normEmail(r.email), normEmail(r.email2)], "email");
  link((r) => [normPhone(r.phone), normPhone(r.phone2)], "phone");
  link((r) => [nameCity(r)], "name and city");

  const groups = new Map<string, string[]>();
  for (const r of records) {
    const top = root(r.id);
    groups.set(top, [...(groups.get(top) ?? []), r.id]);
  }
  const allReasons = (ids: string[]) => {
    const s = new Set<MatchReason>();
    ids.forEach((id) => reasons.get(id)?.forEach((x) => s.add(x)));
    return [...s];
  };
  return [...groups.values()].filter((ids) => ids.length > 1).map((ids) => ({ ids, reasons: allReasons(ids) }));
}

/** Fields that merging and imports fill in. Keys match the Drizzle contact columns. */
export interface MergeFields {
  name?: string | null;
  email?: string | null;
  email2?: string | null;
  phone?: string | null;
  phone2?: string | null;
  title?: string | null;
  organizationId?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  birthday?: string | null;
  notes?: string | null;
  socials?: string | null;
  preferredChannel?: string | null;
  consentAt?: string | null;
  consentSource?: string | null;
  emailOptOut?: boolean;
  externalId?: string | null;
}

const empty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

export function parseSocials(v: string | null | undefined): Socials {
  try {
    const o = JSON.parse(v ?? "{}");
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}

export function stringifySocials(s: Socials): string | null {
  const clean = Object.fromEntries(Object.entries(s).filter(([, v]) => !empty(v)));
  return Object.keys(clean).length ? JSON.stringify(clean) : null;
}

/**
 * Returns the changes to apply to `target` so it absorbs `incoming`.
 * mode "fill" only fills empty fields; "overwrite" lets incoming values win.
 * In both modes a different email or phone goes into the second slot instead of
 * being lost, opt-out is sticky, and the earliest consent date is kept.
 */
export function mergePatch(target: MergeFields, incoming: MergeFields, mode: "fill" | "overwrite" = "fill"): MergeFields {
  const patch: MergeFields = {};
  const simple = ["name", "title", "organizationId", "city", "region", "country", "birthday", "preferredChannel", "externalId"] as const;
  for (const k of simple) {
    const inc = incoming[k];
    if (empty(inc)) continue;
    if (empty(target[k]) || (mode === "overwrite" && target[k] !== inc)) patch[k] = inc as never;
  }

  const slot = (a: "email" | "phone", b: "email2" | "phone2", norm: (v: string | null | undefined) => string | null) => {
    const have = [target[a], target[b]].map(norm).filter(Boolean);
    const free = [a, b].filter((k) => empty(target[k]));
    for (const v of [incoming[a], incoming[b]]) {
      if (empty(v) || !norm(v) || have.includes(norm(v))) continue;
      // Both slots full: keep what is there rather than drop a known address.
      const k = free.shift();
      if (!k) break;
      patch[k] = v;
      have.push(norm(v));
    }
  };
  slot("email", "email2", normEmail);
  slot("phone", "phone2", normPhone);

  if (!empty(incoming.notes) && incoming.notes !== target.notes) {
    if (empty(target.notes)) patch.notes = incoming.notes;
    else if (!target.notes!.includes(incoming.notes!)) patch.notes = `${target.notes}\n\n${incoming.notes}`;
  }

  const ts = parseSocials(target.socials);
  const is = parseSocials(incoming.socials);
  const merged: Socials = mode === "overwrite" ? { ...ts, ...is } : { ...is, ...ts };
  const ms = stringifySocials(merged);
  if (ms !== stringifySocials(ts)) patch.socials = ms;

  if (incoming.emailOptOut && !target.emailOptOut) patch.emailOptOut = true;
  if (!empty(incoming.consentAt) && (empty(target.consentAt) || incoming.consentAt! < target.consentAt!)) {
    patch.consentAt = incoming.consentAt;
    patch.consentSource = incoming.consentSource ?? target.consentSource ?? null;
  }
  return patch;
}
