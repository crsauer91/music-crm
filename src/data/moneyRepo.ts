// Data access for Phase 2 (money). Screens call these functions rather than
// writing queries themselves.
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db, newId, nowIso, runInTransaction, type BatchItem } from "../db/client";
import {
  accounts,
  attachments,
  categories,
  categoryRules,
  importMappings,
  moneyImports,
  reconciliations,
  royaltyExpectations,
  transactions,
  type Account,
  type Category,
  type CategoryRule,
  type NewAccount,
  type NewRoyaltyExpectation,
  type NewTransaction,
  type Reconciliation,
  type RoyaltyExpectation,
  type Transaction,
} from "../db/schema";
import type { StoredFile } from "../api";
import type { StatementMapping, StatementPlan } from "../lib/statementImport";

type Values<T> = Omit<T, "id" | "createdAt" | "updatedAt" | "deletedAt">;

// ---------- accounts ----------

export const listAccounts = () => db.select().from(accounts).where(isNull(accounts.deletedAt)).orderBy(asc(accounts.archived), asc(accounts.name));

export async function saveAccount(id: string | null, values: Values<NewAccount>): Promise<string> {
  const now = nowIso();
  if (id) {
    await db.update(accounts).set({ ...values, updatedAt: now }).where(eq(accounts.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(accounts).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

export async function deleteAccount(id: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(transactions).where(and(eq(transactions.accountId, id), isNull(transactions.deletedAt)));
  if (n > 0) throw new Error(`This account has ${n} transactions. Archive it instead, or move its transactions first.`);
  const now = nowIso();
  await db.update(accounts).set({ deletedAt: now, updatedAt: now }).where(eq(accounts.id, id));
}

// ---------- categories ----------

/** Every category, including deleted ones (old transactions still show their name). */
export const listAllCategories = () => db.select().from(categories).orderBy(asc(categories.sort), asc(categories.name));

export const activeCategories = (all: Category[]) => all.filter((c) => !c.deletedAt);

export async function saveCategory(id: string | null, values: Pick<Category, "name" | "kind" | "taxCategory">): Promise<string> {
  const now = nowIso();
  if (id) {
    await db.update(categories).set({ ...values, updatedAt: now }).where(eq(categories.id, id));
    return id;
  }
  const nid = newId();
  const [{ max }] = await db.select({ max: sql<number>`coalesce(max(sort), 0)` }).from(categories);
  await db.insert(categories).values({ ...values, id: nid, sort: max + 10, createdAt: now, updatedAt: now });
  return nid;
}

export async function deleteCategory(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(categoryRules).set({ deletedAt: now, updatedAt: now }).where(eq(categoryRules.categoryId, id)),
    db.update(categories).set({ deletedAt: now, updatedAt: now }).where(eq(categories.id, id)),
  ]);
}

// ---------- rules ----------

export const listRules = () => db.select().from(categoryRules).where(isNull(categoryRules.deletedAt)).orderBy(asc(categoryRules.priority), asc(categoryRules.matchText));

export async function saveRule(id: string | null, values: Pick<CategoryRule, "matchText" | "direction" | "categoryId" | "organizationId" | "priority">) {
  const now = nowIso();
  if (id) await db.update(categoryRules).set({ ...values, updatedAt: now }).where(eq(categoryRules.id, id));
  else await db.insert(categoryRules).values({ ...values, id: newId(), createdAt: now, updatedAt: now });
}

export async function deleteRule(id: string) {
  const now = nowIso();
  await db.update(categoryRules).set({ deletedAt: now, updatedAt: now }).where(eq(categoryRules.id, id));
}

/** Applies a category to every uncategorized transaction whose description contains the text. Returns how many changed. */
export async function applyRuleToUncategorized(matchText: string, direction: "in" | "out" | null, categoryId: string, organizationId: string | null): Promise<number> {
  const pattern = `%${matchText.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where = and(
    isNull(transactions.deletedAt),
    isNull(transactions.categoryId),
    sql`lower(${transactions.description}) LIKE ${pattern} ESCAPE '\\'`,
    direction ? eq(transactions.direction, direction) : undefined,
  );
  const hits = await db.select({ id: transactions.id }).from(transactions).where(where);
  if (hits.length === 0) return 0;
  const set: Partial<NewTransaction> = { categoryId, updatedAt: nowIso() };
  if (organizationId) set.organizationId = organizationId;
  await db.update(transactions).set(set).where(inArray(transactions.id, hits.map((h) => h.id)));
  return hits.length;
}

// ---------- transactions ----------

export interface TxnFilter {
  from?: string;
  to?: string;
  accountId?: string;
}

export function listTransactions(f: TxnFilter = {}) {
  return db
    .select()
    .from(transactions)
    .where(
      and(
        isNull(transactions.deletedAt),
        f.from ? gte(transactions.occurredOn, f.from) : undefined,
        f.to ? lte(transactions.occurredOn, f.to) : undefined,
        f.accountId ? eq(transactions.accountId, f.accountId) : undefined,
      ),
    )
    .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt));
}

export async function getTransaction(id: string): Promise<Transaction | undefined> {
  const [t] = await db.select().from(transactions).where(eq(transactions.id, id));
  return t;
}

export type TxnValues = Omit<NewTransaction, "id" | "createdAt" | "updatedAt" | "deletedAt" | "rowHash" | "importId" | "reconciliationId">;

export async function saveTransaction(id: string | null, values: TxnValues): Promise<string> {
  const now = nowIso();
  if (id) {
    await db.update(transactions).set({ ...values, updatedAt: now }).where(eq(transactions.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(transactions).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

export async function deleteTransactions(ids: string[]) {
  if (ids.length === 0) return;
  const now = nowIso();
  await db.update(transactions).set({ deletedAt: now, updatedAt: now }).where(inArray(transactions.id, ids));
}

export async function setCategory(ids: string[], categoryId: string | null) {
  if (ids.length === 0) return;
  await db.update(transactions).set({ categoryId, updatedAt: nowIso() }).where(inArray(transactions.id, ids));
}

export async function setCleared(ids: string[], cleared: boolean) {
  if (ids.length === 0) return;
  await db
    .update(transactions)
    .set({ cleared, updatedAt: nowIso() })
    .where(and(inArray(transactions.id, ids), isNull(transactions.reconciliationId)));
}

// ---------- attachments (receipts) ----------

export const listAttachments = (recordType: string, recordId: string) =>
  db
    .select()
    .from(attachments)
    .where(and(eq(attachments.recordType, recordType), eq(attachments.recordId, recordId), isNull(attachments.deletedAt)))
    .orderBy(asc(attachments.createdAt));

/** Map of transaction id to number of receipts. */
export async function receiptCounts(): Promise<Map<string, number>> {
  const rows = await db
    .select({ id: attachments.recordId, n: sql<number>`count(*)` })
    .from(attachments)
    .where(and(eq(attachments.recordType, "transaction"), isNull(attachments.deletedAt)))
    .groupBy(attachments.recordId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

export async function addAttachment(recordType: string, recordId: string, f: StoredFile) {
  await db.insert(attachments).values({
    id: newId(),
    recordType,
    recordId,
    fileName: f.file_name,
    storedPath: f.stored_path,
    sha256: f.sha256,
    sizeBytes: f.size_bytes,
    createdAt: nowIso(),
  });
}

/** Unlinks the receipt. The file stays in the attachments folder so older backups and the audit trail still match. */
export async function removeAttachment(id: string) {
  await db.update(attachments).set({ deletedAt: nowIso() }).where(eq(attachments.id, id));
}

// ---------- royalty expectations ----------

export interface RoyaltyRow extends RoyaltyExpectation {
  receivedCents: number;
  paymentCount: number;
}

export async function listRoyalties(): Promise<RoyaltyRow[]> {
  const [rows, paid] = await Promise.all([
    db.select().from(royaltyExpectations).where(isNull(royaltyExpectations.deletedAt)).orderBy(desc(royaltyExpectations.periodEnd), asc(royaltyExpectations.payerName)),
    db
      .select({
        id: transactions.royaltyExpectationId,
        cents: sql<number>`sum(CASE WHEN ${transactions.direction} = 'in' THEN ${transactions.amountCents} ELSE -${transactions.amountCents} END)`,
        n: sql<number>`count(*)`,
      })
      .from(transactions)
      .where(and(isNotNull(transactions.royaltyExpectationId), isNull(transactions.deletedAt)))
      .groupBy(transactions.royaltyExpectationId),
  ]);
  const byId = new Map(paid.map((p) => [p.id, p]));
  return rows.map((r) => ({ ...r, receivedCents: byId.get(r.id)?.cents ?? 0, paymentCount: byId.get(r.id)?.n ?? 0 }));
}

export async function saveRoyalty(id: string | null, values: Values<NewRoyaltyExpectation>): Promise<string> {
  const now = nowIso();
  if (id) {
    await db.update(royaltyExpectations).set({ ...values, updatedAt: now }).where(eq(royaltyExpectations.id, id));
    return id;
  }
  const nid = newId();
  await db.insert(royaltyExpectations).values({ ...values, id: nid, createdAt: now, updatedAt: now });
  return nid;
}

export async function deleteRoyalty(id: string) {
  const now = nowIso();
  await runInTransaction([
    db.update(transactions).set({ royaltyExpectationId: null, updatedAt: now }).where(eq(transactions.royaltyExpectationId, id)),
    db.update(royaltyExpectations).set({ deletedAt: now, updatedAt: now }).where(eq(royaltyExpectations.id, id)),
  ]);
}

export async function linkPayment(transactionId: string, royaltyId: string | null) {
  await db.update(transactions).set({ royaltyExpectationId: royaltyId, updatedAt: nowIso() }).where(eq(transactions.id, transactionId));
}

// ---------- reconciliation ----------

export const listReconciliations = (accountId: string) =>
  db.select().from(reconciliations).where(eq(reconciliations.accountId, accountId)).orderBy(desc(reconciliations.statementDate));

export async function startReconciliation(accountId: string, statementDate: string, closingBalanceCents: number): Promise<Reconciliation> {
  const now = nowIso();
  const [open] = await db.select().from(reconciliations).where(and(eq(reconciliations.accountId, accountId), eq(reconciliations.status, "open")));
  if (open) {
    await db.update(reconciliations).set({ statementDate, closingBalanceCents, updatedAt: now }).where(eq(reconciliations.id, open.id));
    return { ...open, statementDate, closingBalanceCents, updatedAt: now };
  }
  const r: Reconciliation = { id: newId(), accountId, statementDate, closingBalanceCents, status: "open", completedAt: null, createdAt: now, updatedAt: now };
  await db.insert(reconciliations).values(r);
  return r;
}

/** Locks every cleared, not yet reconciled transaction on the account into this reconciliation. */
export async function finishReconciliation(r: Reconciliation) {
  const now = nowIso();
  await runInTransaction([
    db
      .update(transactions)
      .set({ reconciliationId: r.id, updatedAt: now })
      .where(and(eq(transactions.accountId, r.accountId), eq(transactions.cleared, true), isNull(transactions.reconciliationId), isNull(transactions.deletedAt))),
    db.update(reconciliations).set({ status: "done", completedAt: now, updatedAt: now }).where(eq(reconciliations.id, r.id)),
  ]);
}

export async function cancelReconciliation(id: string) {
  await db.delete(reconciliations).where(and(eq(reconciliations.id, id), eq(reconciliations.status, "open")));
}

/** Reopens the most recent finished reconciliation so its transactions can be corrected. */
export async function undoReconciliation(r: Reconciliation) {
  const now = nowIso();
  await runInTransaction([
    db.update(transactions).set({ reconciliationId: null, updatedAt: now }).where(eq(transactions.reconciliationId, r.id)),
    db.update(reconciliations).set({ status: "open", completedAt: null, updatedAt: now }).where(eq(reconciliations.id, r.id)),
  ]);
}

// ---------- statement imports ----------

export async function loadStatementContext() {
  const [cats, rules, seen] = await Promise.all([
    listAllCategories(),
    listRules(),
    db.select({ h: transactions.rowHash }).from(transactions).where(isNotNull(transactions.rowHash)),
  ]);
  return { categories: activeCategories(cats), rules, seenHashes: new Set(seen.map((r) => r.h!)) };
}

export async function savedStatementMapping(signature: string): Promise<{ mapping: StatementMapping; preset: string | null } | null> {
  const [row] = await db.select().from(importMappings).where(eq(importMappings.headerSignature, signature));
  if (!row) return null;
  try {
    return { mapping: JSON.parse(row.mapping), preset: row.preset };
  } catch {
    return null;
  }
}

const CHUNK = 200;

export async function applyStatementImport(
  plan: StatementPlan,
  meta: { accountId: string | null; fileName: string; preset: string; mapping: StatementMapping; signature: string },
): Promise<string> {
  const now = nowIso();
  const importId = newId();
  const mapping = JSON.stringify(meta.mapping);
  const items: BatchItem[] = [
    db.insert(moneyImports).values({
      id: importId,
      accountId: meta.accountId,
      fileName: meta.fileName,
      preset: meta.preset,
      mapping,
      rowsTotal: plan.counts.total,
      created: plan.counts.created + plan.counts.fees,
      skipped: plan.counts.alreadyImported + plan.counts.skippedStatus + plan.counts.invalid,
      createdAt: now,
    }),
    db
      .insert(importMappings)
      .values({ headerSignature: meta.signature, target: "transactions", preset: meta.preset, mapping, updatedAt: now })
      .onConflictDoUpdate({ target: importMappings.headerSignature, set: { mapping, preset: meta.preset, updatedAt: now } }),
  ];
  for (let i = 0; i < plan.transactions.length; i += CHUNK) {
    items.push(db.insert(transactions).values(plan.transactions.slice(i, i + CHUNK).map((t) => ({ ...t, importId }))));
  }
  await runInTransaction(items);
  return importId;
}

export const listMoneyImports = () => db.select().from(moneyImports).orderBy(desc(moneyImports.createdAt)).limit(20);

/**
 * Removes the transactions an import created (so it can be redone with a
 * different mapping). Reconciled transactions are kept. Returns how many were removed.
 */
export async function undoMoneyImport(importId: string): Promise<number> {
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.importId, importId), isNull(transactions.reconciliationId)));
  const ids = rows.map((r) => r.id);
  const items: BatchItem[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    items.push(db.delete(attachments).where(and(eq(attachments.recordType, "transaction"), inArray(attachments.recordId, chunk))));
    items.push(db.delete(transactions).where(inArray(transactions.id, chunk)));
  }
  items.push(db.update(moneyImports).set({ created: 0, skipped: sql`${moneyImports.rowsTotal}` }).where(eq(moneyImports.id, importId)));
  await runInTransaction(items);
  return ids.length;
}

// ---------- Finance Pack ----------

export async function receiptsFor(ids: string[]) {
  if (ids.length === 0) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 400) {
    out.push(
      ...(await db
        .select({ recordId: attachments.recordId, fileName: attachments.fileName, storedPath: attachments.storedPath })
        .from(attachments)
        .where(and(eq(attachments.recordType, "transaction"), isNull(attachments.deletedAt), inArray(attachments.recordId, ids.slice(i, i + 400))))),
    );
  }
  return out;
}

export type { Account, Category, CategoryRule, Reconciliation, RoyaltyExpectation, Transaction };
