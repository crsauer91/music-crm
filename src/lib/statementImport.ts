// Statement imports for Phase 2: bank, card, Stripe, PayPal, Bandcamp and
// distributor CSVs become transactions. Works out the whole import before
// anything is written (pure, no database), like the Phase 1 contact import.

import type { Direction, NewTransaction } from "../db/schema";
import { fromSigned, matchRule, parseMoney, type RuleLike } from "./money";

export interface StatementField {
  key: string;
  label: string;
  aliases: string[];
}

const f = (key: string, label: string, ...aliases: string[]): StatementField => ({ key, label, aliases: [key, label, ...aliases] });

export const statementFields: StatementField[] = [
  f("date", "Date", "transaction date", "posted date", "posting date", "booking date", "created (utc)", "created", "reporting date", "sale date", "date posted", "value date"),
  f("description", "Description", "memo", "details", "narrative", "transaction description", "item name", "title", "reference", "name"),
  f("amount", "Amount (+ in, − out)", "amount", "gross", "transaction amount", "net amount", "earnings (usd)", "earnings", "royalty", "amount (usd)", "total"),
  f("debit", "Money out (debit)", "debit", "withdrawal", "withdrawals", "paid out", "money out", "debit amount"),
  f("credit", "Money in (credit)", "credit", "deposit", "deposits", "paid in", "money in", "credit amount"),
  f("type", "Debit/credit type", "transaction type", "dr/cr", "credit/debit", "debit/credit"),
  f("fee", "Fee", "fees", "transaction fee", "processing fee"),
  f("currency", "Currency", "currency code", "iso currency"),
  f("payee", "Payee / payer", "payee", "counterparty", "merchant", "from email address", "customer email", "buyer name", "store"),
  f("category", "Category", "category name", "budget category"),
  f("status", "Status", "transaction status", "state"),
  f("external_id", "Transaction ID", "id", "transaction id", "reference number", "fitid", "paypal transaction id", "check number"),
];

export type StatementMapping = Record<string, string | null>;

export interface StatementPreset {
  id: string;
  label: string;
  /** Source platform stored on each transaction and shown on the Revenue Breakdown. */
  source: string;
  detect: (headers: Set<string>) => boolean;
  /** Header to field mapping that wins over aliases. */
  columns?: Partial<Record<string, string>>;
  /** Category for money in when nothing else matches. */
  incomeCategoryId?: string;
  /** Category for the fee column. */
  feeCategoryId?: string;
  /** Distributor reports have one row per store, track and country: combine per month. */
  groupMonthly?: boolean;
}

const has = (h: Set<string>, ...names: string[]) => names.every((n) => h.has(n));

export const statementPresets: StatementPreset[] = [
  {
    id: "distrokid",
    label: "DistroKid earnings report",
    source: "DistroKid",
    detect: (h) => has(h, "earnings (usd)") && (h.has("store") || h.has("sale month")),
    columns: { date: "Sale Month", amount: "Earnings (USD)", payee: "Store", description: "Title" },
    incomeCategoryId: "cat_streaming",
    groupMonthly: true,
  },
  {
    id: "tunecore",
    label: "TuneCore sales report",
    source: "TuneCore",
    detect: (h) => h.has("sales period") && (h.has("total earned") || h.has("net sales")),
    columns: { date: "Sales Period", amount: "Total Earned", payee: "Store Name", description: "Song Title" },
    incomeCategoryId: "cat_streaming",
    groupMonthly: true,
  },
  {
    id: "cdbaby",
    label: "CD Baby accounting report",
    source: "CD Baby",
    detect: (h) => h.has("subtotal") && (h.has("partner") || h.has("sales channel")) && h.has("report date"),
    columns: { date: "Report Date", amount: "Subtotal", payee: "Partner" },
    incomeCategoryId: "cat_streaming",
    groupMonthly: true,
  },
  {
    id: "bandcamp",
    label: "Bandcamp sales report",
    source: "Bandcamp",
    detect: (h) => has(h, "item type", "net amount") || has(h, "item type", "amount you received"),
    columns: { date: "date", description: "item name", amount: "item total", fee: "transaction fee", payee: "buyer name", external_id: "paypal transaction id", currency: "currency" },
    incomeCategoryId: "cat_merch_sales",
    feeCategoryId: "cat_platform_fees",
  },
  {
    id: "stripe",
    label: "Stripe export",
    source: "Stripe",
    detect: (h) => h.has("created (utc)") && (h.has("fee") || h.has("amount refunded")),
    columns: { date: "Created (UTC)", amount: "Amount", fee: "Fee", description: "Description", currency: "Currency", external_id: "id", payee: "Customer Email", status: "Status" },
    feeCategoryId: "cat_payment_fees",
  },
  {
    id: "paypal",
    label: "PayPal activity download",
    source: "PayPal",
    detect: (h) => has(h, "gross", "fee", "net") && h.has("transaction id"),
    columns: { date: "Date", amount: "Gross", fee: "Fee", description: "Type", payee: "Name", currency: "Currency", external_id: "Transaction ID", status: "Status" },
    feeCategoryId: "cat_payment_fees",
  },
  { id: "bank", label: "Bank or card statement", source: "Bank", detect: () => true },
];

const key = (s: string) => s.trim().toLowerCase();

export function detectStatementPreset(headers: string[]): StatementPreset {
  const set = new Set(headers.map(key));
  return statementPresets.find((p) => p.detect(set)) ?? statementPresets[statementPresets.length - 1];
}

export function autoMapStatement(headers: string[], preset: StatementPreset): StatementMapping {
  const byKey = new Map(headers.map((h) => [key(h), h]));
  const used = new Set<string>();
  const mapping: StatementMapping = {};
  for (const field of statementFields) {
    const forced = preset.columns?.[field.key];
    const hit = forced && byKey.get(key(forced));
    if (hit && !used.has(hit)) {
      mapping[field.key] = hit;
      used.add(hit);
    }
  }
  for (const field of statementFields) {
    if (mapping[field.key]) continue;
    const hit = field.aliases.map((a) => byKey.get(key(a))).find((h) => h && !used.has(h));
    mapping[field.key] = hit ?? null;
    if (hit) used.add(hit);
  }
  // A signed amount and separate debit/credit columns would double count.
  if (mapping.debit || mapping.credit) mapping.amount = mapping.amount && !mapping.debit && !mapping.credit ? mapping.amount : null;
  return mapping;
}

export const statementSignature = (headers: string[]) => `transactions:${headers.map(key).join("|")}`;

// ---------- dates ----------

export type DateOrder = "mdy" | "dmy";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number | string) => String(n).padStart(2, "0");

/** ISO, "2024-05" (month), M/D/Y or D/M/Y, "1 May 2024", "May 1, 2024", "May 2024". Returns YYYY-MM-DD or null. */
export function parseStatementDate(v: string | null | undefined, order: DateOrder = "mdy"): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return `${m[1]}-${pad(m[2])}-01`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    let [mo, d] = order === "mdy" ? [+m[1], +m[2]] : [+m[2], +m[1]];
    if (mo > 12 && d <= 12) [mo, d] = [d, mo];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${pad(mo)}-${pad(d)}`;
  }
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/);
  if (m && MONTHS.includes(m[2].toLowerCase())) return `${m[3]}-${pad(MONTHS.indexOf(m[2].toLowerCase()) + 1)}-${pad(m[1])}`;
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(?:(\d{1,2}),?\s+)?(\d{4})/);
  if (m && MONTHS.includes(m[1].toLowerCase())) return `${m[3]}-${pad(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${pad(m[2] ?? 1)}`;
  return null;
}

// ---------- plan ----------

export interface StatementOptions {
  headers: string[];
  rows: string[][];
  /** SHA-256 per row (see statementRowHashes), same order as rows. */
  hashes: string[];
  mapping: StatementMapping;
  preset: StatementPreset;
  accountId: string | null;
  currency: string;
  dateOrder: DateOrder;
  /** Card statements often list purchases as positive numbers. */
  invertSigns: boolean;
  /** Combine all rows into one transaction per month and currency (distributor reports). */
  groupMonthly: boolean;
  now: string;
  newId: () => string;
}

export interface StatementContext {
  categories: { id: string; name: string }[];
  rules: readonly RuleLike[];
  seenHashes: ReadonlySet<string>;
}

export interface StatementPlan {
  transactions: NewTransaction[];
  counts: { total: number; created: number; fees: number; alreadyImported: number; skippedStatus: number; invalid: number };
  issues: { row: number; message: string }[];
  totals: { inCents: number; outCents: number };
}

const SKIP_STATUS = /^(pending|denied|failed|canceled|cancelled|void|voided|declined|expired)$/i;
const DEBIT_TYPE = /\b(debit|dr|withdrawal|payment|purchase|charge|sent|fee)\b/i;

interface Draft {
  row: number;
  hash: string;
  date: string;
  cents: number;
  feeCents: number;
  currency: string;
  description: string;
  payee: string;
  categoryName: string;
  externalId: string | null;
}

export function planStatementImport(o: StatementOptions, ctx: StatementContext): StatementPlan {
  const idx = (k: string) => (o.mapping[k] ? o.headers.indexOf(o.mapping[k]!) : -1);
  const col = Object.fromEntries(statementFields.map((fd) => [fd.key, idx(fd.key)]));
  const get = (r: string[], k: string) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
  const plan: StatementPlan = {
    transactions: [],
    counts: { total: o.rows.length, created: 0, fees: 0, alreadyImported: 0, skippedStatus: 0, invalid: 0 },
    issues: [],
    totals: { inCents: 0, outCents: 0 },
  };
  const issue = (row: number, message: string) => {
    plan.counts.invalid++;
    plan.issues.push({ row, message });
  };
  if (col.date < 0) {
    plan.issues.push({ row: 0, message: "Choose which column holds the date." });
    plan.counts.invalid = o.rows.length;
    return plan;
  }
  if (col.amount < 0 && col.debit < 0 && col.credit < 0) {
    plan.issues.push({ row: 0, message: "Choose the amount column, or the money in and money out columns." });
    plan.counts.invalid = o.rows.length;
    return plan;
  }

  const drafts: Draft[] = [];
  o.rows.forEach((r, i) => {
    const rowNo = i + 2; // header is row 1
    if (ctx.seenHashes.has(o.hashes[i])) {
      plan.counts.alreadyImported++;
      return;
    }
    const status = get(r, "status");
    if (status && SKIP_STATUS.test(status)) {
      plan.counts.skippedStatus++;
      return;
    }
    const date = parseStatementDate(get(r, "date"), o.dateOrder);
    if (!date) return issue(rowNo, `Could not read the date "${get(r, "date")}".`);

    let cents: number | null = null;
    if (col.amount >= 0) {
      cents = parseMoney(get(r, "amount"));
      if (cents !== null && col.type >= 0 && cents > 0 && DEBIT_TYPE.test(get(r, "type"))) cents = -cents;
    } else {
      const debit = parseMoney(get(r, "debit"));
      const credit = parseMoney(get(r, "credit"));
      if (debit === null && credit === null) cents = null;
      else cents = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
    }
    if (cents === null) return issue(rowNo, `Could not read the amount.`);
    if (o.invertSigns) cents = -cents;
    const feeCents = Math.abs(parseMoney(get(r, "fee")) ?? 0);
    if (cents === 0 && feeCents === 0) return issue(rowNo, "Amount is zero.");

    drafts.push({
      row: rowNo,
      hash: o.hashes[i],
      date,
      cents,
      feeCents,
      currency: (get(r, "currency") || o.currency).toUpperCase().slice(0, 3),
      description: get(r, "description"),
      payee: get(r, "payee"),
      categoryName: get(r, "category"),
      externalId: get(r, "external_id") || null,
    });
  });

  const catByName = new Map(ctx.categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const base = (d: { direction: Direction; amountCents: number }, extra: Partial<NewTransaction>): NewTransaction => ({
    id: o.newId(),
    accountId: o.accountId,
    occurredOn: "",
    description: "",
    currency: o.currency,
    sourcePlatform: o.preset.source,
    createdAt: o.now,
    updatedAt: o.now,
    ...d,
    ...extra,
  });
  const push = (t: NewTransaction, isFee = false) => {
    plan.transactions.push(t);
    if (isFee) plan.counts.fees++;
    else plan.counts.created++;
    if (t.direction === "in") plan.totals.inCents += t.amountCents;
    else plan.totals.outCents += t.amountCents;
  };
  const categorize = (description: string, direction: Direction, categoryName: string) => {
    const named = categoryName ? catByName.get(categoryName.toLowerCase()) : undefined;
    if (named) return { categoryId: named, organizationId: null };
    const rule = matchRule(description, direction, ctx.rules);
    if (rule) return { categoryId: rule.categoryId, organizationId: rule.organizationId };
    return { categoryId: direction === "in" ? (o.preset.incomeCategoryId ?? null) : null, organizationId: null };
  };

  if (o.groupMonthly) {
    const groups = new Map<string, Draft[]>();
    for (const d of drafts) {
      const k = `${d.date.slice(0, 7)}|${d.currency}`;
      groups.set(k, [...(groups.get(k) ?? []), d]);
    }
    for (const [k, list] of groups) {
      const [month, currency] = k.split("|");
      const total = list.reduce((s, d) => s + d.cents, 0);
      const fees = list.reduce((s, d) => s + d.feeCents, 0);
      const stores = [...new Set(list.map((d) => d.payee).filter(Boolean))];
      const description = `${o.preset.source} earnings ${month}`;
      const hash = combineHashes(list.map((d) => d.hash));
      if (ctx.seenHashes.has(hash)) {
        plan.counts.alreadyImported += list.length;
        continue;
      }
      if (total !== 0) {
        const sd = fromSigned(total);
        push(
          base(sd, {
            occurredOn: monthLastDay(month),
            description,
            currency,
            rowHash: hash,
            notes: `${list.length} report rows${stores.length ? `: ${stores.slice(0, 12).join(", ")}${stores.length > 12 ? "…" : ""}` : ""}`,
            ...categorize(description, sd.direction, ""),
          }),
        );
      }
      if (fees > 0) push(base({ direction: "out", amountCents: fees }, { occurredOn: monthLastDay(month), description: `${o.preset.source} fees ${month}`, currency, rowHash: `${hash}:fee`, categoryId: o.preset.feeCategoryId ?? null }), true);
    }
  } else {
    for (const d of drafts) {
      const description = d.description && d.payee ? `${d.description} (${d.payee})` : d.description || d.payee || `${o.preset.source} transaction`;
      const sd = fromSigned(d.cents);
      if (d.cents !== 0) {
        push(
          base(sd, {
            occurredOn: d.date,
            description,
            currency: d.currency,
            externalId: d.externalId,
            rowHash: d.hash,
            ...categorize(description, sd.direction, d.categoryName),
          }),
        );
      }
      if (d.feeCents > 0) {
        push(
          base(
            { direction: "out", amountCents: d.feeCents },
            { occurredOn: d.date, description: `${o.preset.source} fee: ${description}`, currency: d.currency, externalId: d.externalId, rowHash: `${d.hash}:fee`, categoryId: o.preset.feeCategoryId ?? "cat_payment_fees" },
          ),
          true,
        );
      }
    }
  }
  return plan;
}

function monthLastDay(month: string) {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

/** Order-independent combination of row hashes, for a monthly group. */
export function combineHashes(hashes: string[]): string {
  // FNV-1a over the sorted hashes: stable and good enough to identify a group of SHA-256s.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const s of [...hashes].sort()) {
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ s.charCodeAt(i), 2246822519) >>> 0;
    }
  }
  return `group:${hashes.length}:${h1.toString(16)}${h2.toString(16)}`;
}

/**
 * SHA-256 per row, scoped to the account. Identical rows in one file (two
 * $4.50 coffees on the same day) get different hashes via their occurrence
 * number, so both import, and importing the same file again skips both.
 */
export async function statementRowHashes(accountId: string | null, rows: string[][]): Promise<string[]> {
  const seen = new Map<string, number>();
  return Promise.all(
    rows.map(async (r) => {
      const content = r.map((v) => v.trim()).join("\u0001");
      const n = (seen.get(content) ?? 0) + 1;
      seen.set(content, n);
      const data = new TextEncoder().encode(`transactions\u0000${accountId ?? ""}\u0000${n}\u0000${content}`);
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    }),
  );
}
