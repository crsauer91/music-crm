// Data access for Phase 4 (releases, rights and merch) and the money linked
// to releases, products and agreements. Screens call these functions rather
// than writing queries.
import { and, asc, desc, eq, inArray, isNotNull, isNull, like, or, sql } from "drizzle-orm";
import { db, newId, nowIso, runInTransaction, type BatchItem } from "../db/client";
import {
  agreements,
  categories,
  inventoryMoves,
  merchImports,
  products,
  releases,
  royaltyExpectations,
  splits,
  stockLocations,
  tasks,
  tracks,
  transactions,
  type Agreement,
  type InventoryMove,
  type MoveReason,
  type NewAgreement,
  type NewProduct,
  type NewRelease,
  type NewSplit,
  type NewTrack,
  type Product,
  type Release,
  type Split,
  type StockLocation,
  type Track,
} from "../db/schema";
import { emptyLinkMoney, linkMoney, transferMoves, type LinkMoney } from "../lib/catalog";
import type { MerchPlan } from "../lib/merchImport";

type Values<T> = Omit<T, "id" | "createdAt" | "updatedAt" | "deletedAt">;
const CHUNK = 200;

async function upsert<T extends { id: string }>(
  table: typeof releases | typeof tracks | typeof agreements | typeof splits | typeof products | typeof stockLocations,
  id: string | null,
  values: Record<string, unknown>,
): Promise<string> {
  const now = nowIso();
  if (id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.update(table as any).set({ ...values, updatedAt: now }).where(eq((table as any).id, id));
    return id;
  }
  const nid = newId();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await db.insert(table as any).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid as T["id"];
}

// ---------- releases ----------

export const listReleases = () => db.select().from(releases).where(isNull(releases.deletedAt)).orderBy(sql`${releases.releaseOn} IS NULL`, desc(releases.releaseOn), asc(releases.title));

export const saveRelease = (id: string | null, values: Values<NewRelease>) => upsert(releases, id, values);

/** Deletes the release. Its tracks are kept (as loose tracks), linked money and products are unlinked, open release tasks go. */
export async function deleteRelease(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(transactions).set({ linkType: null, linkId: null, updatedAt: now }).where(and(eq(transactions.linkType, "release"), eq(transactions.linkId, id))),
    db.update(tasks).set({ deletedAt: now, updatedAt: now }).where(and(eq(tasks.linkType, "release"), eq(tasks.linkId, id), isNull(tasks.doneAt))),
    db.update(tracks).set({ releaseId: null, updatedAt: now }).where(eq(tracks.releaseId, id)),
    db.update(products).set({ releaseId: null, updatedAt: now }).where(eq(products.releaseId, id)),
    db.update(agreements).set({ releaseId: null, updatedAt: now }).where(eq(agreements.releaseId, id)),
    db.update(releases).set({ deletedAt: now, updatedAt: now }).where(eq(releases.id, id)),
  ]);
}

// ---------- tracks ----------

export const listTracks = () => db.select().from(tracks).where(isNull(tracks.deletedAt)).orderBy(asc(tracks.releaseId), asc(tracks.trackNo), asc(tracks.title));

export const saveTrack = (id: string | null, values: Values<NewTrack>) => upsert(tracks, id, values);

export async function deleteTrack(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(splits).set({ deletedAt: now, updatedAt: now }).where(and(eq(splits.trackId, id), isNull(splits.deletedAt))),
    db.update(agreements).set({ trackId: null, updatedAt: now }).where(eq(agreements.trackId, id)),
    db.update(tracks).set({ deletedAt: now, updatedAt: now }).where(eq(tracks.id, id)),
  ]);
}

// ---------- splits ----------

export const listSplits = () => db.select().from(splits).where(isNull(splits.deletedAt)).orderBy(asc(splits.shareType), desc(splits.percentage), asc(splits.partyName));

export const saveSplit = (id: string | null, values: Values<NewSplit>) => upsert(splits, id, values);

export async function deleteSplit(id: string) {
  const now = nowIso();
  await db.update(splits).set({ deletedAt: now, updatedAt: now }).where(eq(splits.id, id));
}

/** Copies one track's splits onto other tracks that have none of that share type yet. Returns how many tracks got splits. */
export async function copySplits(from: Split[], toTrackIds: string[], existing: Split[]): Promise<number> {
  const now = nowIso();
  const items: BatchItem[] = [];
  let n = 0;
  for (const trackId of toTrackIds) {
    const have = new Set(existing.filter((s) => s.trackId === trackId).map((s) => s.shareType));
    const add = from.filter((s) => !have.has(s.shareType));
    if (add.length) n++;
    for (const s of add) {
      items.push(
        db.insert(splits).values({
          id: newId(),
          trackId,
          agreementId: null,
          contactId: s.contactId,
          organizationId: s.organizationId,
          partyName: s.partyName,
          role: s.role,
          shareType: s.shareType,
          percentage: s.percentage,
          pro: s.pro,
          ipi: s.ipi,
          signedOn: null,
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
  }
  await runInTransaction(items);
  return n;
}

// ---------- agreements ----------

export const listAgreements = () => db.select().from(agreements).where(isNull(agreements.deletedAt)).orderBy(sql`${agreements.startOn} IS NULL`, desc(agreements.startOn), asc(agreements.title));

export const saveAgreement = (id: string | null, values: Values<NewAgreement>) => upsert(agreements, id, values);

/** Deletes the agreement and its own splits. Linked money and royalty expectations are kept but unlinked. */
export async function deleteAgreement(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(transactions).set({ linkType: null, linkId: null, updatedAt: now }).where(and(eq(transactions.linkType, "agreement"), eq(transactions.linkId, id))),
    db.update(royaltyExpectations).set({ agreementId: null, updatedAt: now }).where(eq(royaltyExpectations.agreementId, id)),
    db.update(splits).set({ deletedAt: now, updatedAt: now }).where(and(eq(splits.agreementId, id), isNull(splits.deletedAt))),
    db.update(tasks).set({ deletedAt: now, updatedAt: now }).where(and(eq(tasks.linkType, "agreement"), eq(tasks.linkId, id), isNull(tasks.doneAt))),
    db.update(agreements).set({ deletedAt: now, updatedAt: now }).where(eq(agreements.id, id)),
  ]);
}

export const royaltiesForAgreement = (agreementId: string) =>
  db
    .select()
    .from(royaltyExpectations)
    .where(and(isNull(royaltyExpectations.deletedAt), eq(royaltyExpectations.agreementId, agreementId)))
    .orderBy(desc(royaltyExpectations.periodEnd));

// ---------- products and stock ----------

export const listProducts = () => db.select().from(products).where(isNull(products.deletedAt)).orderBy(desc(products.active), asc(products.name), asc(products.variant));

export const saveProduct = (id: string | null, values: Values<NewProduct>) => upsert(products, id, values);

/** Deletes the product. Its stock history goes with it; linked money is kept but unlinked. */
export async function deleteProduct(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(transactions).set({ linkType: null, linkId: null, updatedAt: now }).where(and(eq(transactions.linkType, "product"), eq(transactions.linkId, id))),
    db.update(inventoryMoves).set({ deletedAt: now }).where(and(eq(inventoryMoves.productId, id), isNull(inventoryMoves.deletedAt))),
    db.update(products).set({ deletedAt: now, updatedAt: now }).where(eq(products.id, id)),
  ]);
}

export const listLocations = () => db.select().from(stockLocations).where(isNull(stockLocations.deletedAt)).orderBy(asc(stockLocations.createdAt), asc(stockLocations.name));

export const saveLocation = (id: string | null, values: Values<StockLocation>) => upsert(stockLocations, id, values);

export async function deleteLocation(id: string) {
  const [{ n }] = await db
    .select({ n: sql<number>`coalesce(sum(${inventoryMoves.quantity}), 0)` })
    .from(inventoryMoves)
    .where(and(eq(inventoryMoves.locationId, id), isNull(inventoryMoves.deletedAt)));
  if (n !== 0) throw new Error(`There are still ${n} items at this location. Transfer them somewhere else first.`);
  const now = nowIso();
  await db.update(stockLocations).set({ deletedAt: now, updatedAt: now }).where(eq(stockLocations.id, id));
}

export const listMoves = () => db.select().from(inventoryMoves).where(isNull(inventoryMoves.deletedAt)).orderBy(desc(inventoryMoves.occurredOn), desc(inventoryMoves.createdAt));

export interface MoveInput {
  productId: string;
  locationId: string;
  occurredOn: string;
  quantity: number;
  reason: MoveReason;
  unitPriceCents?: number | null;
  currency?: string | null;
  gigId?: string | null;
  notes?: string | null;
}

const moveRow = (m: MoveInput & { transferId?: string | null; transactionId?: string | null }) => ({
  id: newId(),
  productId: m.productId,
  locationId: m.locationId,
  occurredOn: m.occurredOn,
  quantity: m.quantity,
  reason: m.reason,
  unitPriceCents: m.unitPriceCents ?? null,
  currency: m.currency ?? null,
  gigId: m.gigId ?? null,
  transferId: m.transferId ?? null,
  transactionId: m.transactionId ?? null,
  notes: m.notes ?? null,
  createdAt: nowIso(),
});

export async function addMove(m: MoveInput) {
  if (!Number.isInteger(m.quantity) || m.quantity === 0) throw new Error("Enter a whole number of items (not zero).");
  await db.insert(inventoryMoves).values(moveRow(m));
}

export async function transferStock(productId: string, fromId: string, toId: string, quantity: number, occurredOn: string, notes: string | null) {
  const transferId = newId();
  await runInTransaction(transferMoves(productId, fromId, toId, quantity).map((m) => db.insert(inventoryMoves).values(moveRow({ ...m, occurredOn, notes, transferId }))));
}

/**
 * Records a sale: takes the items out of stock and, if an account is given,
 * adds the income as a Merch sales transaction linked to the product, all in
 * one database transaction.
 */
export async function recordSale(
  p: Product,
  o: { locationId: string; quantity: number; unitPriceCents: number; occurredOn: string; gigId: string | null; accountId: string | null; recordIncome: boolean; notes: string | null },
) {
  if (!Number.isInteger(o.quantity) || o.quantity <= 0) throw new Error("Enter how many were sold.");
  const now = nowIso();
  const items: BatchItem[] = [];
  let transactionId: string | null = null;
  if (o.recordIncome && o.unitPriceCents > 0) {
    transactionId = newId();
    items.push(
      db.insert(transactions).values({
        id: transactionId,
        accountId: o.accountId,
        occurredOn: o.occurredOn,
        direction: "in",
        amountCents: o.unitPriceCents * o.quantity,
        currency: p.currency,
        description: `Merch: ${o.quantity} × ${p.name}${p.variant ? ` (${p.variant})` : ""}`,
        categoryId: "cat_merch_sales",
        linkType: "product",
        linkId: p.id,
        notes: o.notes,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }
  if (p.trackStock) {
    items.push(
      db.insert(inventoryMoves).values(
        moveRow({ productId: p.id, locationId: o.locationId, occurredOn: o.occurredOn, quantity: -o.quantity, reason: "sale", unitPriceCents: o.unitPriceCents, currency: p.currency, gigId: o.gigId, notes: o.notes, transactionId }),
      ),
    );
  }
  await runInTransaction(items);
}

/** Adds stock and, if asked, records what it cost as a Merch cost expense linked to the product. */
export async function restock(
  p: Product,
  o: { locationId: string; quantity: number; unitCostCents: number | null; occurredOn: string; accountId: string | null; recordCost: boolean; notes: string | null },
) {
  if (!Number.isInteger(o.quantity) || o.quantity <= 0) throw new Error("Enter how many items arrived.");
  const now = nowIso();
  const items: BatchItem[] = [];
  let transactionId: string | null = null;
  if (o.recordCost && o.unitCostCents) {
    transactionId = newId();
    items.push(
      db.insert(transactions).values({
        id: transactionId,
        accountId: o.accountId,
        occurredOn: o.occurredOn,
        direction: "out",
        amountCents: o.unitCostCents * o.quantity,
        currency: p.currency,
        description: `Merch stock: ${o.quantity} × ${p.name}${p.variant ? ` (${p.variant})` : ""}`,
        categoryId: "cat_merch_cost",
        linkType: "product",
        linkId: p.id,
        notes: o.notes,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }
  items.push(
    db.insert(inventoryMoves).values(
      moveRow({ productId: p.id, locationId: o.locationId, occurredOn: o.occurredOn, quantity: o.quantity, reason: "restock", unitPriceCents: o.unitCostCents, currency: p.currency, notes: o.notes, transactionId }),
    ),
  );
  await runInTransaction(items);
}

/** Removes a stock move (both halves of a transfer). */
export async function deleteMove(m: InventoryMove) {
  const now = nowIso();
  await db
    .update(inventoryMoves)
    .set({ deletedAt: now })
    .where(m.transferId ? eq(inventoryMoves.transferId, m.transferId) : eq(inventoryMoves.id, m.id));
}

// ---------- merch sales import ----------

export async function seenMerchHashes(): Promise<Set<string>> {
  const rows = await db.select({ h: inventoryMoves.rowHash }).from(inventoryMoves).where(and(isNotNull(inventoryMoves.rowHash), isNull(inventoryMoves.deletedAt)));
  return new Set(rows.map((r) => r.h!));
}

export async function applyMerchImport(plan: MerchPlan, o: { locationId: string; source: string; fileName: string; defaultCurrency: string }): Promise<string> {
  const now = nowIso();
  const importId = newId();
  const items: BatchItem[] = [db.insert(merchImports).values({ id: importId, source: o.source, fileName: o.fileName, rowCount: plan.sell, createdAt: now })];
  const productIds = new Map<string, string>();
  for (const np of plan.newProducts) {
    const id = newId();
    productIds.set(np.key, id);
    items.push(
      db.insert(products).values({
        id,
        name: np.name,
        variant: np.variant,
        sku: np.sku,
        kind: "other",
        priceCents: np.priceCents,
        currency: np.currency ?? o.defaultCurrency,
        notes: `Created by the ${o.source} import`,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }
  const rows = plan.lines
    .filter((l) => l.action === "sell" || l.action === "new_product")
    .map((l) => ({
      ...moveRow({
        productId: l.action === "new_product" ? productIds.get(l.productId!)! : l.productId!,
        locationId: o.locationId,
        occurredOn: l.date!,
        quantity: -l.quantity,
        reason: "sale",
        unitPriceCents: l.unitPriceCents,
        currency: l.currency ?? o.defaultCurrency,
        notes: l.order ? `${o.source} order ${l.order}` : null,
      }),
      sourcePlatform: o.source,
      externalId: l.order || null,
      importId,
      rowHash: l.hash,
    }));
  for (let i = 0; i < rows.length; i += CHUNK) items.push(db.insert(inventoryMoves).values(rows.slice(i, i + CHUNK)));
  await runInTransaction(items);
  return importId;
}

export const listMerchImports = () => db.select().from(merchImports).orderBy(desc(merchImports.createdAt)).limit(10);

/** Puts back the stock an import took out. Products it created are kept. */
export async function undoMerchImport(importId: string): Promise<number> {
  const now = nowIso();
  const rows = await db.select({ id: inventoryMoves.id }).from(inventoryMoves).where(and(eq(inventoryMoves.importId, importId), isNull(inventoryMoves.deletedAt)));
  await runInTransaction([
    // Clear the hash so the same file can be imported again later.
    db.update(inventoryMoves).set({ deletedAt: now, rowHash: null }).where(eq(inventoryMoves.importId, importId)),
    db.update(merchImports).set({ undoneAt: now }).where(eq(merchImports.id, importId)),
  ]);
  return rows.length;
}

// ---------- money linked to releases, products and agreements ----------

export type CatalogLink = "release" | "product" | "agreement";

const linkedSelect = () =>
  db
    .select({
      id: transactions.id,
      linkType: transactions.linkType,
      linkId: transactions.linkId,
      occurredOn: transactions.occurredOn,
      description: transactions.description,
      direction: transactions.direction,
      amountCents: transactions.amountCents,
      currency: transactions.currency,
      categoryId: transactions.categoryId,
      categoryKind: categories.kind,
      categoryName: categories.name,
      royaltyExpectationId: transactions.royaltyExpectationId,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId));

export type CatalogTxn = Awaited<ReturnType<typeof linkedTo>>[number];

export const linkedTo = (linkType: CatalogLink, id: string) =>
  linkedSelect()
    .where(and(isNull(transactions.deletedAt), eq(transactions.linkType, linkType), eq(transactions.linkId, id)))
    .orderBy(desc(transactions.occurredOn));

/** Income, expenses and net for every release, product and agreement with linked money. */
export async function catalogMoney(): Promise<Record<CatalogLink, Map<string, LinkMoney>>> {
  const rows = await linkedSelect().where(and(isNull(transactions.deletedAt), inArray(transactions.linkType, ["release", "product", "agreement"])));
  const out: Record<CatalogLink, Map<string, LinkMoney>> = { release: new Map(), product: new Map(), agreement: new Map() };
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.linkType}\u0000${r.linkId}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, list] of groups) {
    const [type, id] = k.split("\u0000") as [CatalogLink, string];
    out[type].set(id, list.length ? linkMoney(list) : emptyLinkMoney);
  }
  return out;
}

/** Payments linked to royalty expectations that belong to agreements, by agreement id. */
export async function agreementRoyaltyMoney(): Promise<Map<string, LinkMoney>> {
  const rows = await db
    .select({
      agreementId: royaltyExpectations.agreementId,
      direction: transactions.direction,
      amountCents: transactions.amountCents,
      categoryId: transactions.categoryId,
    })
    .from(transactions)
    .innerJoin(royaltyExpectations, eq(royaltyExpectations.id, transactions.royaltyExpectationId))
    .where(and(isNull(transactions.deletedAt), isNotNull(royaltyExpectations.agreementId)));
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.agreementId!, [...(by.get(r.agreementId!) ?? []), r]);
  return new Map([...by].map(([id, list]) => [id, linkMoney(list)]));
}

/** Unlinked transactions to attach, newest first, optionally filtered by description. */
export function unlinkedTransactions(search = "") {
  const q = search.trim();
  return linkedSelect()
    .where(and(isNull(transactions.deletedAt), isNull(transactions.linkId), q ? or(like(transactions.description, `%${q}%`), like(categories.name, `%${q}%`)) : undefined))
    .orderBy(desc(transactions.occurredOn))
    .limit(60);
}

export async function linkTransaction(transactionId: string, linkType: CatalogLink | null, linkId: string | null) {
  await db
    .update(transactions)
    .set({ linkType: linkId ? linkType : null, linkId, updatedAt: nowIso() })
    .where(eq(transactions.id, transactionId));
}

/** Tasks for one release or agreement. */
export const catalogTasks = (linkType: "release" | "agreement", linkId: string) =>
  db
    .select()
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), eq(tasks.linkType, linkType), eq(tasks.linkId, linkId)))
    .orderBy(sql`${tasks.dueOn} IS NULL`, asc(tasks.dueOn));

export type { Agreement, InventoryMove, Product, Release, Split, StockLocation, Track };
