// Finance Pack: what an accountant needs for a date range. Builds the CSVs and
// the receipt file names; the Rust `finance_pack` command writes the folder.

import type { CategoryKind, Direction } from "../db/schema";
import { toCsv } from "./csv";
import { centsToPlain, signedCents, taxLabel } from "./money";

export interface PackTxn {
  id: string;
  occurredOn: string;
  direction: Direction;
  amountCents: number;
  currency: string;
  description: string;
  accountName: string | null;
  categoryName: string | null;
  categoryKind: CategoryKind | null;
  taxCategory: string | null;
  partyName: string | null;
  sourcePlatform: string | null;
  cleared: boolean;
  reconciled: boolean;
  notes: string | null;
}

export interface PackAttachment {
  recordId: string;
  fileName: string;
  storedPath: string;
}

export interface FinancePack {
  folderName: string;
  texts: { name: string; contents: string }[];
  files: { stored_path: string; export_name: string }[];
  counts: { transactions: number; receipts: number; missingReceipts: number };
}

const slug = (s: string, max = 40) =>
  s
    .replace(/[^\p{L}\p{N} ._-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim() || "item";

const ext = (name: string) => {
  const m = name.match(/\.([A-Za-z0-9]{1,8})$/);
  return m ? `.${m[1].toLowerCase()}` : "";
};

export function buildFinancePack(
  txns: readonly PackTxn[],
  attachments: readonly PackAttachment[],
  opts: { from: string; to: string; appVersion: string; generatedAt: string },
): FinancePack {
  const inRange = txns.filter((t) => t.occurredOn >= opts.from && t.occurredOn <= opts.to).sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.description.localeCompare(b.description));
  const byTxn = new Map<string, PackAttachment[]>();
  for (const a of attachments) byTxn.set(a.recordId, [...(byTxn.get(a.recordId) ?? []), a]);

  const files: FinancePack["files"] = [];
  const used = new Set<string>();
  const receiptNames = new Map<string, string[]>();
  for (const t of inRange) {
    const list = byTxn.get(t.id) ?? [];
    list.forEach((a, i) => {
      let name = `${t.occurredOn} ${slug(t.description)} ${centsToPlain(t.amountCents)}${list.length > 1 ? ` (${i + 1})` : ""}${ext(a.fileName)}`;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = name.replace(/(\.[a-z0-9]+)?$/, ` ${n}$1`);
      used.add(name.toLowerCase());
      files.push({ stored_path: a.storedPath, export_name: name });
      receiptNames.set(t.id, [...(receiptNames.get(t.id) ?? []), `receipts/${name}`]);
    });
  }

  const kindLabel = (k: CategoryKind | null, d: Direction) => (k ? k : d === "in" ? "income (uncategorized)" : "expense (uncategorized)");
  const txCsv = toCsv(
    ["Date", "Account", "Description", "Category", "Type", "Tax line", "Money in", "Money out", "Amount", "Currency", "Payer or payee", "Source", "Receipts", "Cleared", "Reconciled", "Notes", "Transaction ID"],
    inRange.map((t) => [
      t.occurredOn,
      t.accountName ?? "",
      t.description,
      t.categoryName ?? "Uncategorized",
      kindLabel(t.categoryKind, t.direction),
      taxLabel(t.taxCategory),
      t.direction === "in" ? centsToPlain(t.amountCents) : "",
      t.direction === "out" ? centsToPlain(t.amountCents) : "",
      centsToPlain(signedCents(t)),
      t.currency,
      t.partyName ?? "",
      t.sourcePlatform ?? "",
      (receiptNames.get(t.id) ?? []).join("; "),
      t.cleared ? "yes" : "no",
      t.reconciled ? "yes" : "no",
      t.notes ?? "",
      t.id,
    ]),
  );

  type Sum = { label: string; kind: string; tax: string; currency: string; cents: number; count: number };
  const group = (keyOf: (t: PackTxn) => [string, Omit<Sum, "cents" | "count">]) => {
    const m = new Map<string, Sum>();
    for (const t of inRange) {
      const [k, base] = keyOf(t);
      const s = m.get(k) ?? { ...base, cents: 0, count: 0 };
      // Income totals are money in minus refunds; expense totals are money out minus refunds.
      s.cents += t.categoryKind === "income" || (!t.categoryKind && t.direction === "in") ? signedCents(t) : -signedCents(t);
      s.count++;
      m.set(k, s);
    }
    const order = { income: 0, expense: 1, transfer: 2 } as Record<string, number>;
    const rank = (k: string) => (order[k.split(" ")[0]] ?? 9) + (k.includes("uncategorized") ? 0.5 : 0);
    return [...m.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.label.localeCompare(b.label));
  };

  const byCategory = group((t) => {
    const kind = kindLabel(t.categoryKind, t.direction);
    const label = t.categoryName ?? "Uncategorized";
    return [`${kind}|${label}|${t.currency}`, { label, kind, tax: taxLabel(t.taxCategory), currency: t.currency }];
  });
  const catCsv = toCsv(
    ["Category", "Type", "Tax line", "Currency", "Total", "Transactions"],
    byCategory.map((s) => [s.label, s.kind, s.tax, s.currency, centsToPlain(s.cents), s.count]),
  );

  const byTax = group((t) => {
    const kind = kindLabel(t.categoryKind, t.direction);
    const label = taxLabel(t.taxCategory) || "No tax line";
    return [`${kind}|${label}|${t.currency}`, { label, kind, tax: label, currency: t.currency }];
  });
  const taxCsv = toCsv(
    ["Tax line", "Type", "Currency", "Total", "Transactions"],
    byTax.map((s) => [s.label, s.kind, s.currency, centsToPlain(s.cents), s.count]),
  );

  const withReceipt = inRange.filter((t) => receiptNames.has(t.id)).length;
  const expensesWithout = inRange.filter((t) => (t.categoryKind === "expense" || (!t.categoryKind && t.direction === "out")) && !receiptNames.has(t.id)).length;
  const readme = [
    `Music CRM Finance Pack`,
    `Period: ${opts.from} to ${opts.to}`,
    `Generated: ${opts.generatedAt} by Music CRM ${opts.appVersion}`,
    ``,
    `transactions.csv          Every transaction in the period, one row each. "Amount" is signed (+ in, - out).`,
    `summary_by_category.csv   Totals per category. Income and expense totals are net of refunds.`,
    `summary_by_tax_line.csv   Totals per tax line (US Schedule C style; check with your accountant).`,
    `receipts/                 Receipt files, named date, description and amount.`,
    ``,
    `Transactions: ${inRange.length}. With a receipt: ${withReceipt}. Expenses without a receipt: ${expensesWithout}.`,
    `Transfers between your own accounts are listed with type "transfer" and are not income or expenses.`,
    ``,
  ].join("\r\n");

  return {
    folderName: `Music CRM Finance Pack ${opts.from} to ${opts.to}`,
    texts: [
      { name: "transactions.csv", contents: txCsv },
      { name: "summary_by_category.csv", contents: catCsv },
      { name: "summary_by_tax_line.csv", contents: taxCsv },
      { name: "README.txt", contents: readme },
    ],
    files,
    counts: { transactions: inRange.length, receipts: files.length, missingReceipts: expensesWithout },
  };
}
