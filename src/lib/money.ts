// Money helpers for Phase 2: parsing and formatting amounts, auto-categorize
// rules, reconciliation math, royalty status and the Revenue Breakdown
// aggregation. Pure functions, so the screens and the tests share them.
// All amounts are whole cents (integers).

import type { CategoryKind, Direction } from "../db/schema";

// ---------- amounts ----------

/**
 * Reads an amount as typed in a bank statement or by hand and returns signed
 * cents, or null. Handles "$1,234.56", "-12.00", "(12.00)", "12.00-",
 * "1.234,56" and "12,50" (European), "USD 5", "1 234,56" and "+5".
 */
export function parseMoney(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = input.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/-\s*$/.test(s)) {
    negative = true;
    s = s.replace(/-\s*$/, "");
  }
  s = s.replace(/[A-Za-z$€£¥₹\s\u00a0']/g, "");
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  if (!s || /[^0-9.,]/.test(s)) return null;

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let decimalSep: "." | "," | null = null;
  if (lastDot >= 0 && lastComma >= 0) decimalSep = lastDot > lastComma ? "." : ",";
  else if (lastComma >= 0) {
    // "12,50" is a decimal comma; "1,234" and "1,234,567" are thousands.
    const after = s.length - lastComma - 1;
    decimalSep = after === 3 && (s.match(/,/g) ?? []).length >= 1 && /^\d{1,3}(,\d{3})+$/.test(s) ? null : ",";
  } else if (lastDot >= 0) {
    decimalSep = /^\d{1,3}(\.\d{3}){2,}$/.test(s) ? null : ".";
  }
  let intPart = s;
  let frac = "";
  if (decimalSep) {
    const i = s.lastIndexOf(decimalSep);
    intPart = s.slice(0, i);
    frac = s.slice(i + 1);
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(frac)) return null;
  // Round anything past two decimals (distributor reports often have 6+).
  const cents = Math.round(Number(`${intPart || "0"}.${frac || "0"}`) * 100);
  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

/** Splits signed cents into the stored direction and positive amount. */
export function fromSigned(cents: number): { direction: Direction; amountCents: number } {
  return cents < 0 ? { direction: "out", amountCents: -cents } : { direction: "in", amountCents: cents };
}

export const signedCents = (t: { direction: Direction; amountCents: number }) => (t.direction === "in" ? t.amountCents : -t.amountCents);

export function formatMoney(cents: number, currency = "USD", opts: { signed?: boolean } = {}): string {
  let text: string;
  try {
    text = new Intl.NumberFormat(undefined, { style: "currency", currency, signDisplay: opts.signed ? "exceptZero" : "auto" }).format(cents / 100);
  } catch {
    text = `${cents < 0 ? "-" : opts.signed && cents > 0 ? "+" : ""}${(Math.abs(cents) / 100).toFixed(2)} ${currency}`;
  }
  return text;
}

/** Plain "1234.56" / "-12.00" for CSV exports (no currency symbol or grouping). */
export const centsToPlain = (cents: number) => `${cents < 0 ? "-" : ""}${(Math.abs(cents) / 100).toFixed(2)}`;

export const currencies = ["USD", "CAD", "EUR", "GBP", "AUD", "NZD", "JPY", "SEK", "NOK", "DKK", "CHF", "MXN", "BRL"] as const;

// ---------- tax categories ----------

/** US Schedule C style lines; labels are shown in the app and the Finance Pack. */
export const taxCategories: { id: string; label: string }[] = [
  { id: "gross_receipts", label: "Gross receipts or sales" },
  { id: "other_income", label: "Other income" },
  { id: "advertising", label: "Advertising" },
  { id: "car_truck", label: "Car and truck expenses" },
  { id: "commissions_fees", label: "Commissions and fees" },
  { id: "contract_labor", label: "Contract labor" },
  { id: "insurance", label: "Insurance" },
  { id: "legal_professional", label: "Legal and professional services" },
  { id: "office", label: "Office expense" },
  { id: "rent", label: "Rent or lease" },
  { id: "repairs", label: "Repairs and maintenance" },
  { id: "supplies", label: "Supplies" },
  { id: "travel", label: "Travel" },
  { id: "meals", label: "Meals" },
  { id: "utilities", label: "Utilities" },
  { id: "cogs", label: "Cost of goods sold" },
  { id: "other_expense", label: "Other expenses" },
  { id: "not_taxable", label: "Not taxable (transfer)" },
];

export const taxLabel = (id: string | null | undefined) => taxCategories.find((t) => t.id === id)?.label ?? (id || "");

// ---------- auto-categorize rules ----------

export interface RuleLike {
  id: string;
  matchText: string;
  direction: Direction | null;
  categoryId: string;
  organizationId: string | null;
  priority: number;
}

/** First rule (lowest priority number, then longest match text) whose text appears in the description. */
export function matchRule<R extends RuleLike>(description: string, direction: Direction, rules: readonly R[]): R | null {
  const d = description.toLowerCase();
  const hits = rules.filter((r) => r.matchText.trim() && d.includes(r.matchText.trim().toLowerCase()) && (!r.direction || r.direction === direction));
  hits.sort((a, b) => a.priority - b.priority || b.matchText.length - a.matchText.length);
  return hits[0] ?? null;
}

// ---------- reconciliation ----------

export interface ReconcileTxn {
  id: string;
  direction: Direction;
  amountCents: number;
  cleared: boolean;
  reconciliationId: string | null;
}

/**
 * Cleared balance = opening balance + every cleared transaction on the account
 * (including ones reconciled in earlier months). The statement reconciles when
 * this equals the statement's closing balance.
 */
export function reconcileSummary(openingBalanceCents: number, txns: readonly ReconcileTxn[], closingBalanceCents: number) {
  let clearedBalance = openingBalanceCents;
  let clearedIn = 0;
  let clearedOut = 0;
  let unclearedCount = 0;
  for (const t of txns) {
    if (t.cleared) {
      clearedBalance += signedCents(t);
      if (!t.reconciliationId) {
        if (t.direction === "in") clearedIn += t.amountCents;
        else clearedOut += t.amountCents;
      }
    } else unclearedCount++;
  }
  return { clearedBalance, difference: closingBalanceCents - clearedBalance, clearedIn, clearedOut, unclearedCount };
}

export function accountBalance(openingBalanceCents: number, txns: readonly { direction: Direction; amountCents: number }[]) {
  return txns.reduce((sum, t) => sum + signedCents(t), openingBalanceCents);
}

// ---------- royalties ----------

export type RoyaltyStatus = "paid" | "partial" | "overdue" | "expected";

export function royaltyStatus(expectedCents: number, receivedCents: number, dueOn: string | null, today: string): RoyaltyStatus {
  if (expectedCents > 0 ? receivedCents >= expectedCents : receivedCents > 0) return "paid";
  if (dueOn && dueOn < today) return "overdue";
  if (receivedCents > 0) return "partial";
  return "expected";
}

// ---------- Revenue Breakdown ----------

export interface BreakdownTxn {
  occurredOn: string;
  direction: Direction;
  amountCents: number;
  currency: string;
  categoryId: string | null;
  sourcePlatform: string | null;
  organizationId: string | null;
}

export interface BreakdownCategory {
  id: string;
  name: string;
  kind: CategoryKind;
}

export interface Bucket {
  key: string;
  label: string;
  cents: number;
}

export interface Breakdown {
  currency: string;
  income: number;
  expenses: number;
  net: number;
  months: { month: string; income: number; expenses: number }[];
  incomeByCategory: Bucket[];
  expensesByCategory: Bucket[];
  incomeBySource: Bucket[];
  incomeByPayer: Bucket[];
  uncategorizedCount: number;
  transferCount: number;
}

const monthsBetween = (from: string, to: string) => {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    if (out.length > 240) break;
  }
  return out;
};

function addTo(map: Map<string, Bucket>, key: string, label: string, cents: number) {
  const b = map.get(key) ?? { key, label, cents: 0 };
  b.cents += cents;
  map.set(key, b);
}

const sorted = (m: Map<string, Bucket>) => [...m.values()].sort((a, b) => b.cents - a.cents);

/**
 * Income, expenses and net for one currency between two dates (inclusive),
 * by month, category, source platform and payer. Transfers are left out.
 * Uncategorized money counts as income or expense by its direction.
 */
export function revenueBreakdown(
  txns: readonly BreakdownTxn[],
  categories: readonly BreakdownCategory[],
  orgNames: ReadonlyMap<string, string>,
  opts: { from: string; to: string; currency: string },
): Breakdown {
  const cats = new Map(categories.map((c) => [c.id, c]));
  const months = new Map(monthsBetween(opts.from, opts.to).map((m) => [m, { month: m, income: 0, expenses: 0 }]));
  const incCat = new Map<string, Bucket>();
  const expCat = new Map<string, Bucket>();
  const incSrc = new Map<string, Bucket>();
  const incPayer = new Map<string, Bucket>();
  let income = 0;
  let expenses = 0;
  let uncategorizedCount = 0;
  let transferCount = 0;

  for (const t of txns) {
    if (t.currency !== opts.currency || t.occurredOn < opts.from || t.occurredOn > opts.to) continue;
    const cat = t.categoryId ? cats.get(t.categoryId) : undefined;
    if (cat?.kind === "transfer") {
      transferCount++;
      continue;
    }
    if (!cat) uncategorizedCount++;
    // A refund (money in on an expense category) reduces expenses, and vice versa.
    const isIncome = cat ? cat.kind === "income" : t.direction === "in";
    const value = isIncome ? signedCents(t) : -signedCents(t);
    const month = months.get(t.occurredOn.slice(0, 7));
    const catKey = cat?.id ?? "uncategorized";
    const catLabel = cat?.name ?? "Uncategorized";
    if (isIncome) {
      income += value;
      if (month) month.income += value;
      addTo(incCat, catKey, catLabel, value);
      const src = t.sourcePlatform?.trim() || "Manual entry";
      addTo(incSrc, src.toLowerCase(), src, value);
      if (t.organizationId) addTo(incPayer, t.organizationId, orgNames.get(t.organizationId) ?? "Unknown", value);
    } else {
      expenses += value;
      if (month) month.expenses += value;
      addTo(expCat, catKey, catLabel, value);
    }
  }
  return {
    currency: opts.currency,
    income,
    expenses,
    net: income - expenses,
    months: [...months.values()],
    incomeByCategory: sorted(incCat),
    expensesByCategory: sorted(expCat),
    incomeBySource: sorted(incSrc),
    incomeByPayer: sorted(incPayer).slice(0, 10),
    uncategorizedCount,
    transferCount,
  };
}

// ---------- dates ----------

export function monthStart(d: string) {
  return `${d.slice(0, 7)}-01`;
}

export function monthEnd(d: string) {
  const [y, m] = d.slice(0, 7).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${d.slice(0, 7)}-${String(last).padStart(2, "0")}`;
}

export function addMonths(d: string, n: number) {
  const [y, m] = d.slice(0, 7).split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}
