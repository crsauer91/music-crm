// Works out what a CSV import will do before anything is written: which rows
// create records, which merge into existing ones, which are skipped and why.
// Pure (no database), so the preview and the tests see exactly what the import does.
import type { ContactType, NewContact, NewOrganization, OrganizationType } from "../db/schema";
import { ContactIndex, mergePatch, stringifySocials, type MatchReason, type MergeFields } from "./dedupe";
import { engagementScore } from "./engagement";
import {
  rowObject,
  rowToContact,
  rowToOrganization,
  type ContactDraft,
  type Mapping,
  type Preset,
} from "./importMapping";
import { normName } from "./normalize";

/** What to do when a row matches an existing record. */
export type DuplicatePolicy = "skip" | "fill" | "overwrite";

export interface ImportOptions {
  headers: string[];
  rows: string[][];
  /** SHA-256 per row, same order as rows. */
  hashes: string[];
  mapping: Mapping;
  preset: Preset;
  policy: DuplicatePolicy;
  defaultContactType?: ContactType;
  /** Tag names added to every imported record. */
  extraTags?: string[];
  now: string;
  newId: () => string;
}

export interface ExistingContact extends MergeFields {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface ExistingData {
  contacts: ExistingContact[];
  organizations: (Partial<NewOrganization> & { id: string; name: string; externalId: string | null })[];
  tags: { id: string; name: string }[];
  seenHashes: ReadonlySet<string>;
}

export interface RowIssue {
  row: number;
  message: string;
}

export interface ImportPlan {
  newContacts: NewContact[];
  newOrganizations: NewOrganization[];
  updates: { id: string; patch: MergeFields }[];
  newTags: { id: string; name: string }[];
  tagLinks: { tagId: string; recordId: string }[];
  importRows: { hash: string; recordId: string | null }[];
  counts: { total: number; created: number; merged: number; duplicateSkipped: number; alreadyImported: number; invalid: number };
  matches: { row: number; name: string; reason: MatchReason }[];
  issues: RowIssue[];
}

function emptyPlan(total: number): ImportPlan {
  return {
    newContacts: [],
    newOrganizations: [],
    updates: [],
    newTags: [],
    tagLinks: [],
    importRows: [],
    counts: { total, created: 0, merged: 0, duplicateSkipped: 0, alreadyImported: 0, invalid: 0 },
    matches: [],
    issues: [],
  };
}

class TagResolver {
  private byName = new Map<string, string>();
  private links = new Set<string>();
  constructor(
    existing: { id: string; name: string }[],
    private plan: ImportPlan,
    private newId: () => string,
  ) {
    existing.forEach((t) => this.byName.set(t.name.trim().toLowerCase(), t.id));
  }
  link(names: string[], recordId: string) {
    for (const name of names) {
      const k = name.trim().toLowerCase();
      if (!k) continue;
      let id = this.byName.get(k);
      if (!id) {
        id = this.newId();
        this.byName.set(k, id);
        this.plan.newTags.push({ id, name: name.trim() });
      }
      const linkKey = `${id}|${recordId}`;
      if (!this.links.has(linkKey)) {
        this.links.add(linkKey);
        this.plan.tagLinks.push({ tagId: id, recordId });
      }
    }
  }
}

function draftFields(d: ContactDraft, organizationId: string | null): MergeFields {
  return {
    name: d.name,
    email: d.email,
    email2: d.email2,
    phone: d.phone,
    phone2: d.phone2,
    title: d.title,
    organizationId,
    city: d.city,
    region: d.region,
    country: d.country,
    birthday: d.birthday,
    notes: d.notes,
    socials: stringifySocials(d.socials),
    preferredChannel: d.preferredChannel,
    consentAt: d.consentAt,
    consentSource: d.consentSource,
    emailOptOut: d.emailOptOut,
    externalId: d.externalId,
  };
}

const orgTypeFor = (t: ContactType | null): OrganizationType => (t === "venue_contact" ? "venue" : t === "media" ? "media_outlet" : "other");

export function planContactImport(o: ImportOptions, existing: ExistingData): ImportPlan {
  const plan = emptyPlan(o.rows.length);
  const index = new ContactIndex(existing.contacts);
  // Current state of every record this import touches, so several rows for the same person merge cumulatively.
  const state = new Map<string, ExistingContact>(existing.contacts.map((c) => [c.id, c]));
  const patches = new Map<string, MergeFields>();
  const created = new Map<string, NewContact>();
  const orgByName = new Map(existing.organizations.map((g) => [normName(g.name), g.id]));
  const tags = new TagResolver(existing.tags, plan, o.newId);
  const seen = new Set(existing.seenHashes);

  o.rows.forEach((values, i) => {
    const rowNo = i + 2; // header is row 1
    const hash = o.hashes[i];
    if (seen.has(hash)) {
      plan.counts.alreadyImported++;
      return;
    }
    seen.add(hash);
    const d = rowToContact(rowObject(o.headers, values), o.mapping, o.preset);
    if (!d.name.trim()) {
      plan.counts.invalid++;
      plan.issues.push({ row: rowNo, message: "No name or email, skipped" });
      return;
    }
    if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) {
      plan.issues.push({ row: rowNo, message: `"${d.email}" is not a valid email; kept in notes` });
      d.notes = [d.notes, `Email from import: ${d.email}`].filter(Boolean).join("\n");
      d.email = null;
    }
    const type = d.type ?? o.defaultContactType ?? "fan";

    let orgId: string | null = null;
    if (d.organizationName) {
      const k = normName(d.organizationName);
      orgId = orgByName.get(k) ?? null;
      if (!orgId) {
        orgId = o.newId();
        orgByName.set(k, orgId);
        plan.newOrganizations.push({
          id: orgId,
          name: d.organizationName,
          type: orgTypeFor(type),
          source: o.preset.source,
          createdAt: o.now,
          updatedAt: o.now,
        });
      }
    }

    const fields = draftFields(d, orgId);
    const match = index.find({ ...fields, name: d.name, email: d.email, phone: d.phone });
    const rowTags = [...d.tags, ...(o.extraTags ?? [])];

    if (match) {
      plan.matches.push({ row: rowNo, name: d.name, reason: match.reason });
      if (o.policy === "skip") {
        plan.counts.duplicateSkipped++;
        plan.importRows.push({ hash, recordId: match.id });
        return;
      }
      const fresh = created.get(match.id);
      if (fresh) {
        // Duplicate inside the same file: fold it into the record being created.
        const p = mergePatch(fresh as MergeFields, fields, o.policy);
        Object.assign(fresh, p);
        index.add({ ...(fresh as ExistingContact), id: match.id });
      } else {
        const current = { ...state.get(match.id)!, ...(patches.get(match.id) ?? {}) };
        const p = mergePatch(current, fields, o.policy);
        const merged = { ...(patches.get(match.id) ?? {}), ...p };
        if (Object.keys(merged).length) patches.set(match.id, merged);
        index.add({ ...current, ...p, id: match.id } as ExistingContact);
      }
      plan.counts.merged++;
      tags.link(rowTags, match.id);
      plan.importRows.push({ hash, recordId: match.id });
      return;
    }

    const id = o.newId();
    const record: NewContact = {
      id,
      name: d.name,
      type,
      email: d.email,
      email2: d.email2,
      phone: d.phone,
      phone2: d.phone2,
      title: d.title,
      organizationId: orgId,
      city: d.city,
      region: d.region,
      country: d.country,
      birthday: d.birthday,
      notes: d.notes,
      socials: fields.socials,
      preferredChannel: d.preferredChannel,
      consentAt: d.consentAt,
      consentSource: d.consentSource,
      emailOptOut: d.emailOptOut,
      engagementScore: 0,
      source: o.preset.source,
      externalId: d.externalId,
      createdAt: o.now,
      updatedAt: o.now,
    };
    created.set(id, record);
    plan.newContacts.push(record);
    index.add({ ...fields, id, name: d.name, email: d.email, phone: d.phone });
    tags.link(rowTags, id);
    plan.importRows.push({ hash, recordId: id });
    plan.counts.created++;
  });

  for (const c of plan.newContacts) {
    c.engagementScore = engagementScore({ email: c.email ?? null, emailOptOut: !!c.emailOptOut, consentAt: c.consentAt ?? null }, []);
  }
  plan.updates = [...patches].map(([id, patch]) => ({ id, patch }));
  return plan;
}

export function planOrganizationImport(o: ImportOptions, existing: ExistingData): ImportPlan {
  const plan = emptyPlan(o.rows.length);
  const byName = new Map(existing.organizations.map((g) => [normName(g.name), g.id]));
  const byExt = new Map(existing.organizations.filter((g) => g.externalId).map((g) => [g.externalId!, g.id]));
  const tags = new TagResolver(existing.tags, plan, o.newId);
  const seen = new Set(existing.seenHashes);
  const patches = new Map<string, Partial<NewOrganization>>();
  const existingById = new Map(existing.organizations.map((g) => [g.id, g]));

  o.rows.forEach((values, i) => {
    const hash = o.hashes[i];
    if (seen.has(hash)) {
      plan.counts.alreadyImported++;
      return;
    }
    seen.add(hash);
    const d = rowToOrganization(rowObject(o.headers, values), o.mapping);
    if (!d.name) {
      plan.counts.invalid++;
      plan.issues.push({ row: i + 2, message: "No name, skipped" });
      return;
    }
    const matchId = (d.externalId && byExt.get(d.externalId)) || byName.get(normName(d.name));
    const { tags: rowTags, ...fields } = d;
    const allTags = [...rowTags, ...(o.extraTags ?? [])];
    if (matchId) {
      plan.matches.push({ row: i + 2, name: d.name, reason: d.externalId && byExt.get(d.externalId) ? "ID from other system" : "name" });
      if (o.policy === "skip") {
        plan.counts.duplicateSkipped++;
      } else {
        const created = plan.newOrganizations.find((g) => g.id === matchId);
        const target = created ?? { ...existingById.get(matchId), ...patches.get(matchId) };
        const p: Partial<NewOrganization> = {};
        for (const [k, v] of Object.entries(fields) as [keyof typeof fields, string | null][]) {
          if (v === null || k === "type") continue;
          if (o.policy === "overwrite" || !(target as Record<string, unknown>)[k]) (p as Record<string, unknown>)[k] = v;
        }
        if (created) Object.assign(created, p);
        else patches.set(matchId, { ...(patches.get(matchId) ?? {}), ...p });
        plan.counts.merged++;
        tags.link(allTags, matchId);
      }
      plan.importRows.push({ hash, recordId: matchId });
      return;
    }
    const id = o.newId();
    plan.newOrganizations.push({ id, ...fields, source: o.preset.source, createdAt: o.now, updatedAt: o.now });
    byName.set(normName(d.name), id);
    if (d.externalId) byExt.set(d.externalId, id);
    tags.link(allTags, id);
    plan.importRows.push({ hash, recordId: id });
    plan.counts.created++;
  });
  plan.updates = [...patches].map(([id, patch]) => ({ id, patch: patch as MergeFields }));
  return plan;
}
