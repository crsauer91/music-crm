// Data access for Phase 3 (live): venues, tours, gigs, tasks and the money
// linked to gigs. Screens call these functions rather than writing queries.
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db, newId, nowIso, runInTransaction, type BatchItem } from "../db/client";
import {
  categories,
  gigs,
  organizations,
  tasks,
  tours,
  transactions,
  venueProfiles,
  type Gig,
  type GigStatus,
  type NewGig,
  type NewTask,
  type NewTour,
  type Organization,
  type Task,
  type TaskLinkType,
  type Tour,
  type VenueProfile,
} from "../db/schema";
import { emptyMoney, gigMoney, type GigMoney, type LinkedTxn, type TemplateTask } from "../lib/live";
import { today } from "../components/common";

type Values<T> = Omit<T, "id" | "createdAt" | "updatedAt" | "deletedAt">;

// ---------- venues ----------

export const listVenueOrgs = () =>
  db
    .select()
    .from(organizations)
    .where(and(isNull(organizations.deletedAt), eq(organizations.type, "venue")))
    .orderBy(asc(organizations.name));

export async function venueProfileMap(): Promise<Map<string, VenueProfile>> {
  const rows = await db.select().from(venueProfiles).where(isNull(venueProfiles.deletedAt));
  return new Map(rows.map((r) => [r.organizationId, r]));
}

export type VenueProfileValues = Omit<Values<VenueProfile>, "organizationId">;

export async function saveVenueProfile(organizationId: string, values: VenueProfileValues) {
  const now = nowIso();
  const [existing] = await db.select({ id: venueProfiles.id }).from(venueProfiles).where(eq(venueProfiles.organizationId, organizationId));
  if (existing) await db.update(venueProfiles).set({ ...values, deletedAt: null, updatedAt: now }).where(eq(venueProfiles.id, existing.id));
  else await db.insert(venueProfiles).values({ ...values, organizationId, id: newId(), createdAt: now, updatedAt: now });
}

// ---------- tours ----------

export const listTours = () => db.select().from(tours).where(isNull(tours.deletedAt)).orderBy(sql`${tours.startOn} IS NULL`, asc(tours.startOn), asc(tours.name));

export async function saveTour(id: string | null, values: Values<NewTour>): Promise<string> {
  const now = nowIso();
  if (id) {
    await db.update(tours).set({ ...values, updatedAt: now }).where(eq(tours.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(tours).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

/** Deletes the tour; its gigs are kept and become standalone shows. */
export async function deleteTour(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(gigs).set({ tourId: null, updatedAt: now }).where(eq(gigs.tourId, id)),
    db.update(tours).set({ deletedAt: now, updatedAt: now }).where(eq(tours.id, id)),
  ]);
}

// ---------- gigs ----------

export const listGigs = () => db.select().from(gigs).where(isNull(gigs.deletedAt)).orderBy(asc(gigs.playOn), asc(gigs.setAt));

export async function getGig(id: string): Promise<Gig | undefined> {
  const [g] = await db.select().from(gigs).where(eq(gigs.id, id));
  return g;
}

export type GigValues = Values<NewGig>;

export async function saveGig(id: string | null, values: GigValues): Promise<string> {
  const now = nowIso();
  const v = { ...values };
  if (v.status === "paid" && !v.settledOn) v.settledOn = today();
  if (id) {
    await db.update(gigs).set({ ...v, updatedAt: now }).where(eq(gigs.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(gigs).values({ ...v, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

export async function setGigStatus(g: Gig, status: GigStatus) {
  const set: Partial<NewGig> = { status, updatedAt: nowIso() };
  if (status === "paid" && !g.settledOn) set.settledOn = today();
  await db.update(gigs).set(set).where(eq(gigs.id, g.id));
}

/** Deletes the gig and its open tasks. Linked money is kept but unlinked, so the books do not change. */
export async function deleteGig(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(transactions).set({ linkType: null, linkId: null, updatedAt: now }).where(and(eq(transactions.linkType, "gig"), eq(transactions.linkId, id))),
    db.update(tasks).set({ deletedAt: now, updatedAt: now }).where(and(eq(tasks.linkType, "gig"), eq(tasks.linkId, id), isNull(tasks.doneAt))),
    db.update(gigs).set({ deletedAt: now, updatedAt: now }).where(eq(gigs.id, id)),
  ]);
}

// ---------- money linked to gigs ----------

const linkedSelect = () =>
  db
    .select({
      id: transactions.id,
      linkId: transactions.linkId,
      occurredOn: transactions.occurredOn,
      description: transactions.description,
      direction: transactions.direction,
      amountCents: transactions.amountCents,
      currency: transactions.currency,
      categoryId: transactions.categoryId,
      categoryKind: categories.kind,
      categoryName: categories.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId));

export type LinkedTransaction = Awaited<ReturnType<typeof linkedTransactions>>[number];

export const linkedTransactions = (gigId: string) =>
  linkedSelect()
    .where(and(isNull(transactions.deletedAt), eq(transactions.linkType, "gig"), eq(transactions.linkId, gigId)))
    .orderBy(asc(transactions.occurredOn));

/** Income, expenses and net per gig from linked transactions. */
export async function gigMoneyMap(): Promise<Map<string, GigMoney>> {
  const rows = await linkedSelect().where(and(isNull(transactions.deletedAt), eq(transactions.linkType, "gig")));
  const byGig = new Map<string, LinkedTxn[]>();
  for (const r of rows) byGig.set(r.linkId!, [...(byGig.get(r.linkId!) ?? []), r]);
  return new Map([...byGig.entries()].map(([id, list]) => [id, list.length ? gigMoney(list) : emptyMoney]));
}

/** Unlinked transactions within two weeks either side of the show, nearest first, to attach to a gig. */
export async function candidateTransactions(g: Pick<Gig, "playOn">) {
  const d = new Date(`${g.playOn}T00:00:00Z`).getTime();
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const rows = await linkedSelect()
    .where(
      and(
        isNull(transactions.deletedAt),
        isNull(transactions.linkId),
        gte(transactions.occurredOn, iso(d - 14 * 86_400_000)),
        lte(transactions.occurredOn, iso(d + 14 * 86_400_000)),
      ),
    )
    .limit(200);
  return rows.sort((a, b) => Math.abs(new Date(`${a.occurredOn}T00:00:00Z`).getTime() - d) - Math.abs(new Date(`${b.occurredOn}T00:00:00Z`).getTime() - d));
}

export async function linkTransactionToGig(transactionId: string, gigId: string | null) {
  await db
    .update(transactions)
    .set({ linkType: gigId ? "gig" : null, linkId: gigId, updatedAt: nowIso() })
    .where(eq(transactions.id, transactionId));
}

// ---------- tasks ----------

export const listTasks = () => db.select().from(tasks).where(isNull(tasks.deletedAt)).orderBy(sql`${tasks.dueOn} IS NULL`, asc(tasks.dueOn), asc(tasks.dueTime), asc(tasks.createdAt));

export type TaskValues = Omit<Values<NewTask>, "notifiedAt" | "autoKey">;

export async function saveTask(id: string | null, values: TaskValues): Promise<string> {
  const now = nowIso();
  if (id) {
    const [old] = await db.select().from(tasks).where(eq(tasks.id, id));
    // A new due date or time means the reminder should fire again.
    const reset = old && (old.dueOn !== values.dueOn || old.dueTime !== values.dueTime) ? { notifiedAt: null } : {};
    await db.update(tasks).set({ ...values, ...reset, updatedAt: now }).where(eq(tasks.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(tasks).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

export async function setTaskDone(id: string, done: boolean) {
  await db.update(tasks).set({ doneAt: done ? nowIso() : null, updatedAt: nowIso() }).where(eq(tasks.id, id));
}

export async function deleteTask(id: string) {
  const now = nowIso();
  await db.update(tasks).set({ deletedAt: now, updatedAt: now }).where(eq(tasks.id, id));
}

export async function markNotified(ids: string[]) {
  if (ids.length === 0) return;
  await db.update(tasks).set({ notifiedAt: nowIso() }).where(inArray(tasks.id, ids));
}

/** Adds template tasks that are not already there. Returns how many were added. */
export async function addTemplateTasks(list: TemplateTask[], linkType: "gig" | "tour" | "release" | "agreement", linkId: string): Promise<number> {
  if (list.length === 0) return 0;
  const existing = await db
    .select({ k: tasks.autoKey })
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), inArray(tasks.autoKey, list.map((t) => t.autoKey))));
  const have = new Set(existing.map((e) => e.k));
  const now = nowIso();
  const fresh = list.filter((t) => !have.has(t.autoKey));
  const items: BatchItem[] = fresh.map((t) =>
    db.insert(tasks).values({ id: newId(), title: t.title, dueOn: t.dueOn, autoKey: t.autoKey, linkType, linkId, remind: true, createdAt: now, updatedAt: now }),
  );
  await runInTransaction(items);
  return fresh.length;
}

export const tasksFor = (linkType: TaskLinkType, linkId: string) =>
  db
    .select()
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), eq(tasks.linkType, linkType), eq(tasks.linkId, linkId)))
    .orderBy(sql`${tasks.dueOn} IS NULL`, asc(tasks.dueOn));

export type { Gig, Organization, Task, Tour, VenueProfile };
