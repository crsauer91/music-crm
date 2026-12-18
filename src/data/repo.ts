// Data access for Phase 1 (contacts and fans). Screens call these functions
// rather than writing queries themselves.
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db, newId, nowIso, runInTransaction, type BatchItem } from "../db/client";
import {
  auditLog,
  contacts,
  importMappings,
  importRows,
  imports,
  interactions,
  organizations,
  recordTags,
  relationships,
  segments,
  tags,
  type Contact,
  type Interaction,
  type NewContact,
  type NewOrganization,
  type Organization,
  type Segment,
  type Tag,
} from "../db/schema";
import { mergePatch, type MergeFields } from "../lib/dedupe";
import { engagementScore, lastInteraction } from "../lib/engagement";
import type { ImportPlan } from "../lib/importPlan";
import type { ImportTarget, Mapping } from "../lib/importMapping";
import type { SegmentFilter } from "../lib/segments";

type RecordType = "contact" | "organization";

// ---------- contacts ----------

export const listContacts = () => db.select().from(contacts).where(isNull(contacts.deletedAt)).orderBy(asc(contacts.name));

export async function getContact(id: string): Promise<Contact | undefined> {
  const [c] = await db.select().from(contacts).where(eq(contacts.id, id));
  return c;
}

export async function createContact(values: Omit<NewContact, "id" | "createdAt" | "updatedAt">): Promise<string> {
  const id = newId();
  const now = nowIso();
  const score = engagementScore({ email: values.email ?? null, emailOptOut: !!values.emailOptOut, consentAt: values.consentAt ?? null }, []);
  await db.insert(contacts).values({ ...values, id, engagementScore: score, createdAt: now, updatedAt: now });
  return id;
}

export async function updateContact(id: string, values: Partial<NewContact>) {
  await db.update(contacts).set({ ...values, updatedAt: nowIso() }).where(eq(contacts.id, id));
  await rescore(id);
}

export async function softDeleteContact(id: string) {
  const now = nowIso();
  await db.update(contacts).set({ deletedAt: now, updatedAt: now }).where(eq(contacts.id, id));
}

// ---------- organizations ----------

export const listOrganizations = () =>
  db.select().from(organizations).where(isNull(organizations.deletedAt)).orderBy(asc(organizations.name));

export async function saveOrganization(id: string | null, values: Omit<NewOrganization, "id" | "createdAt" | "updatedAt">): Promise<string> {
  const now = nowIso();
  if (id) {
    await db.update(organizations).set({ ...values, updatedAt: now }).where(eq(organizations.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(organizations).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

export async function softDeleteOrganization(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(organizations).set({ deletedAt: now, updatedAt: now }).where(eq(organizations.id, id)),
    db.update(contacts).set({ organizationId: null, updatedAt: now }).where(eq(contacts.organizationId, id)),
  ]);
}

// ---------- tags ----------

export const listTags = () => db.select().from(tags).where(isNull(tags.deletedAt)).orderBy(asc(tags.name));

/** Map of record id to the set of tag ids on it. */
export async function tagMap(recordType: RecordType): Promise<Map<string, Set<string>>> {
  const rows = await db.select().from(recordTags).where(eq(recordTags.recordType, recordType));
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!map.has(r.recordId)) map.set(r.recordId, new Set());
    map.get(r.recordId)!.add(r.tagId);
  }
  return map;
}

export async function ensureTag(name: string, existing: Tag[]): Promise<string> {
  const hit = existing.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  if (hit) return hit.id;
  const id = newId();
  const now = nowIso();
  await db.insert(tags).values({ id, name: name.trim(), createdAt: now, updatedAt: now });
  return id;
}

export async function addTag(recordType: RecordType, recordId: string, tagId: string) {
  await db.insert(recordTags).values({ tagId, recordType, recordId, createdAt: nowIso() }).onConflictDoNothing();
}

export async function removeTag(recordType: RecordType, recordId: string, tagId: string) {
  await db
    .delete(recordTags)
    .where(and(eq(recordTags.tagId, tagId), eq(recordTags.recordType, recordType), eq(recordTags.recordId, recordId)));
}

export async function renameTag(id: string, name: string) {
  await db.update(tags).set({ name: name.trim(), updatedAt: nowIso() }).where(eq(tags.id, id));
}

export async function deleteTag(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.delete(recordTags).where(eq(recordTags.tagId, id)),
    db.update(tags).set({ deletedAt: now, updatedAt: now }).where(eq(tags.id, id)),
  ]);
}

// ---------- interactions and scoring ----------

export const listInteractions = (contactId: string) =>
  db
    .select()
    .from(interactions)
    .where(and(eq(interactions.contactId, contactId), isNull(interactions.deletedAt)))
    .orderBy(desc(interactions.occurredAt));

export async function addInteraction(values: Pick<Interaction, "contactId" | "occurredAt" | "channel" | "summary" | "followUpOn">) {
  const now = nowIso();
  await db.insert(interactions).values({ ...values, id: newId(), createdAt: now, updatedAt: now });
  await rescore(values.contactId);
}

/** Every interaction (date, channel, person), for the Fan Engagement dashboard. */
export const listAllInteractions = () =>
  db
    .select({ contactId: interactions.contactId, occurredAt: interactions.occurredAt, channel: interactions.channel })
    .from(interactions)
    .where(isNull(interactions.deletedAt));

export async function setFollowUpDone(id: string, done: boolean) {
  await db.update(interactions).set({ followUpDone: done, updatedAt: nowIso() }).where(eq(interactions.id, id));
}

export async function deleteInteraction(i: Interaction) {
  const now = nowIso();
  await db.update(interactions).set({ deletedAt: now, updatedAt: now }).where(eq(interactions.id, i.id));
  await rescore(i.contactId);
}

export interface FollowUp {
  interaction: Interaction;
  contactName: string;
}

/** Open follow-ups due on or before `until` (YYYY-MM-DD). */
export async function followUpsDue(until: string): Promise<FollowUp[]> {
  const rows = await db
    .select({ interaction: interactions, contactName: contacts.name })
    .from(interactions)
    .innerJoin(contacts, eq(contacts.id, interactions.contactId))
    .where(
      and(
        isNotNull(interactions.followUpOn),
        eq(interactions.followUpDone, false),
        isNull(interactions.deletedAt),
        isNull(contacts.deletedAt),
        lte(interactions.followUpOn, until),
      ),
    )
    .orderBy(asc(interactions.followUpOn));
  return rows;
}

export async function rescore(contactId: string) {
  const c = await getContact(contactId);
  if (!c) return;
  const list = await listInteractions(contactId);
  const score = engagementScore(c, list);
  const last = lastInteraction(list);
  if (score !== c.engagementScore || last !== c.lastInteractionAt) {
    await db.update(contacts).set({ engagementScore: score, lastInteractionAt: last }).where(eq(contacts.id, contactId));
  }
}

/** Recomputes every score (they decay as time passes). Run once per launch. */
export async function rescoreAll(): Promise<number> {
  const [all, ints] = await Promise.all([
    listContacts(),
    db.select({ contactId: interactions.contactId, occurredAt: interactions.occurredAt, channel: interactions.channel }).from(interactions).where(isNull(interactions.deletedAt)),
  ]);
  const byContact = new Map<string, typeof ints>();
  ints.forEach((i) => byContact.set(i.contactId, [...(byContact.get(i.contactId) ?? []), i]));
  const updates: BatchItem[] = [];
  for (const c of all) {
    const list = byContact.get(c.id) ?? [];
    const score = engagementScore(c, list);
    const last = lastInteraction(list);
    if (score !== c.engagementScore || last !== c.lastInteractionAt) {
      updates.push(db.update(contacts).set({ engagementScore: score, lastInteractionAt: last }).where(eq(contacts.id, c.id)));
    }
  }
  await runInTransaction(updates);
  return updates.length;
}

// ---------- relationships ----------

export const listRelationships = (contactId: string) =>
  db
    .select()
    .from(relationships)
    .where(
      and(
        isNull(relationships.deletedAt),
        sql`(${relationships.contactId} = ${contactId} OR ${relationships.relatedContactId} = ${contactId})`,
      ),
    );

export async function addRelationship(values: { contactId: string; relatedContactId?: string | null; organizationId?: string | null; role: string | null; strength: number | null }) {
  const now = nowIso();
  await db.insert(relationships).values({ ...values, id: newId(), createdAt: now, updatedAt: now });
}

export async function deleteRelationship(id: string) {
  const now = nowIso();
  await db.update(relationships).set({ deletedAt: now, updatedAt: now }).where(eq(relationships.id, id));
}

// ---------- segments ----------

export const listSegments = () => db.select().from(segments).where(isNull(segments.deletedAt)).orderBy(asc(segments.name));

export async function saveSegment(id: string | null, name: string, filter: SegmentFilter): Promise<string> {
  const now = nowIso();
  const json = JSON.stringify(filter);
  if (id) {
    await db.update(segments).set({ name, filter: json, updatedAt: now }).where(eq(segments.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(segments).values({ id: nid, name, filter: json, createdAt: now, updatedAt: now });
  return nid;
}

export async function deleteSegment(s: Segment) {
  const now = nowIso();
  await db.update(segments).set({ deletedAt: now, updatedAt: now }).where(eq(segments.id, s.id));
}

// ---------- merge duplicates ----------

/**
 * Merges `others` into `primary`: fills primary's empty fields, moves their
 * interactions, tags and relationships to primary, then soft-deletes them.
 * Runs in one transaction.
 */
export async function mergeContacts(primaryId: string, otherIds: string[]) {
  const all = await db.select().from(contacts).where(inArray(contacts.id, [primaryId, ...otherIds]));
  const primary = all.find((c) => c.id === primaryId);
  if (!primary) throw new Error("Contact not found");
  let current: MergeFields & { type: Contact["type"] } = { ...primary };
  let patch: MergeFields = {};
  for (const o of all.filter((c) => c.id !== primaryId)) {
    const p = mergePatch(current, o);
    patch = { ...patch, ...p };
    current = { ...current, ...p };
  }
  const now = nowIso();
  const items: BatchItem[] = [];
  if (Object.keys(patch).length) items.push(db.update(contacts).set({ ...(patch as Partial<NewContact>), updatedAt: now }).where(eq(contacts.id, primaryId)));
  items.push(
    db.update(interactions).set({ contactId: primaryId, updatedAt: now }).where(inArray(interactions.contactId, otherIds)),
    db.update(relationships).set({ contactId: primaryId, updatedAt: now }).where(inArray(relationships.contactId, otherIds)),
    db.update(relationships).set({ relatedContactId: primaryId, updatedAt: now }).where(inArray(relationships.relatedContactId, otherIds)),
    // Relationships of the merged person to themselves are meaningless after a merge.
    db.update(relationships).set({ deletedAt: now, updatedAt: now }).where(and(eq(relationships.contactId, primaryId), eq(relationships.relatedContactId, primaryId))),
    db.run(sql`INSERT OR IGNORE INTO record_tags (tag_id, record_type, record_id, created_at)
               SELECT tag_id, 'contact', ${primaryId}, ${now} FROM record_tags
               WHERE record_type = 'contact' AND record_id IN (${sql.join(otherIds.map((i) => sql`${i}`), sql`, `)})`),
    db.delete(recordTags).where(and(eq(recordTags.recordType, "contact"), inArray(recordTags.recordId, otherIds))),
    db.update(contacts).set({ deletedAt: now, updatedAt: now }).where(inArray(contacts.id, otherIds)),
  );
  await runInTransaction(items);
  await rescore(primaryId);
}

// ---------- privacy: export and erase one person ----------

export async function exportPerson(id: string) {
  const c = await getContact(id);
  if (!c) throw new Error("Contact not found");
  const [ints, rels, tagRows, history, org] = await Promise.all([
    db.select().from(interactions).where(eq(interactions.contactId, id)),
    db.select().from(relationships).where(sql`${relationships.contactId} = ${id} OR ${relationships.relatedContactId} = ${id}`),
    db.select({ name: tags.name }).from(recordTags).innerJoin(tags, eq(tags.id, recordTags.tagId)).where(and(eq(recordTags.recordType, "contact"), eq(recordTags.recordId, id))),
    db.select().from(auditLog).where(and(eq(auditLog.tableName, "contacts"), eq(auditLog.recordId, id))),
    c.organizationId ? db.select().from(organizations).where(eq(organizations.id, c.organizationId)) : Promise.resolve([] as Organization[]),
  ]);
  return {
    exported_at: nowIso(),
    contact: c,
    organization: org[0] ?? null,
    tags: tagRows.map((t) => t.name),
    interactions: ints,
    relationships: rels,
    change_history: history,
  };
}

/**
 * Permanently erases a person (GDPR/CCPA request): the contact, their
 * interactions, relationships, tags, import links and change history. Leaves
 * one audit entry with no personal data recording that an erasure happened.
 */
export async function eraseContact(id: string) {
  const ints = await db.select({ id: interactions.id }).from(interactions).where(eq(interactions.contactId, id));
  const rels = await db.select({ id: relationships.id }).from(relationships).where(sql`${relationships.contactId} = ${id} OR ${relationships.relatedContactId} = ${id}`);
  const childIds = [...ints, ...rels].map((r) => r.id);
  const items: BatchItem[] = [
    db.delete(recordTags).where(and(eq(recordTags.recordType, "contact"), eq(recordTags.recordId, id))),
    db.delete(importRows).where(eq(importRows.recordId, id)),
    db.delete(relationships).where(sql`${relationships.contactId} = ${id} OR ${relationships.relatedContactId} = ${id}`),
    db.delete(interactions).where(eq(interactions.contactId, id)),
    db.delete(contacts).where(eq(contacts.id, id)),
    db.delete(auditLog).where(eq(auditLog.recordId, id)),
  ];
  if (childIds.length) items.push(db.delete(auditLog).where(inArray(auditLog.recordId, childIds)));
  items.push(db.insert(auditLog).values({ at: nowIso(), tableName: "contacts", recordId: id, action: "delete", after: JSON.stringify({ erased: true }) }));
  await runInTransaction(items);
}

// ---------- CSV import ----------

export async function loadImportContext(target: ImportTarget) {
  const [cs, orgs, tagRows, seen] = await Promise.all([
    target === "contacts" ? listContacts() : Promise.resolve([] as Contact[]),
    listOrganizations(),
    listTags(),
    db.select({ h: importRows.rowHash }).from(importRows),
  ]);
  return { contacts: cs, organizations: orgs, tags: tagRows, seenHashes: new Set(seen.map((r) => r.h)) };
}

export async function savedMapping(signature: string): Promise<{ mapping: Mapping; preset: string | null } | null> {
  const [row] = await db.select().from(importMappings).where(eq(importMappings.headerSignature, signature));
  if (!row) return null;
  try {
    return { mapping: JSON.parse(row.mapping), preset: row.preset };
  } catch {
    return null;
  }
}

const CHUNK = 400;
const chunks = <T,>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

/** Writes an import plan in one transaction. */
export async function applyImport(
  plan: ImportPlan,
  meta: { target: ImportTarget; fileName: string; preset: string; mapping: Mapping; signature: string },
): Promise<string> {
  const now = nowIso();
  const importId = newId();
  const items: BatchItem[] = [
    db.insert(imports).values({
      id: importId,
      target: meta.target,
      fileName: meta.fileName,
      preset: meta.preset,
      mapping: JSON.stringify(meta.mapping),
      rowsTotal: plan.counts.total,
      created: plan.counts.created,
      updated: plan.counts.merged,
      skipped: plan.counts.duplicateSkipped + plan.counts.alreadyImported + plan.counts.invalid,
      createdAt: now,
    }),
    db
      .insert(importMappings)
      .values({ headerSignature: meta.signature, target: meta.target, preset: meta.preset, mapping: JSON.stringify(meta.mapping), updatedAt: now })
      .onConflictDoUpdate({ target: importMappings.headerSignature, set: { mapping: JSON.stringify(meta.mapping), preset: meta.preset, updatedAt: now } }),
  ];
  for (const c of chunks(plan.newTags)) items.push(db.insert(tags).values(c.map((t) => ({ ...t, createdAt: now, updatedAt: now }))));
  for (const c of chunks(plan.newOrganizations)) items.push(db.insert(organizations).values(c));
  for (const c of chunks(plan.newContacts)) items.push(db.insert(contacts).values(c));
  const recordType: RecordType = meta.target === "contacts" ? "contact" : "organization";
  for (const u of plan.updates) {
    if (meta.target === "contacts") items.push(db.update(contacts).set({ ...(u.patch as Partial<NewContact>), updatedAt: now }).where(eq(contacts.id, u.id)));
    else items.push(db.update(organizations).set({ ...(u.patch as Partial<NewOrganization>), updatedAt: now }).where(eq(organizations.id, u.id)));
  }
  for (const c of chunks(plan.tagLinks))
    items.push(db.insert(recordTags).values(c.map((l) => ({ tagId: l.tagId, recordType, recordId: l.recordId, createdAt: now }))).onConflictDoNothing());
  for (const c of chunks(plan.importRows))
    items.push(db.insert(importRows).values(c.map((r) => ({ rowHash: r.hash, importId, recordId: r.recordId }))).onConflictDoNothing());
  await runInTransaction(items);
  return importId;
}

export const listImports = () => db.select().from(imports).orderBy(desc(imports.createdAt)).limit(20);
