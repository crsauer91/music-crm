// Shared pieces for the money screens.
import { useCallback, useEffect, useState } from "react";
import type { Account, Category, Organization } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { listOrganizations } from "../../data/repo";
import { addMonths, formatMoney, monthEnd } from "../../lib/money";
import { today } from "../common";

export function Money({ cents, currency, signed, colored }: { cents: number; currency: string; signed?: boolean; colored?: boolean }) {
  const cls = colored ? (cents > 0 ? "money in" : cents < 0 ? "money out" : "money") : "money";
  return <span className={cls}>{formatMoney(cents, currency, { signed })}</span>;
}

export interface MoneyRefs {
  accounts: Account[];
  categories: Category[];
  organizations: Organization[];
  reload: () => Promise<void>;
}

/** Accounts, categories (including deleted, for names) and organizations. */
export function useMoneyRefs(): MoneyRefs | null {
  const [refs, setRefs] = useState<Omit<MoneyRefs, "reload"> | null>(null);
  const reload = useCallback(async () => {
    const [accounts, categories, organizations] = await Promise.all([money.listAccounts(), money.listAllCategories(), listOrganizations()]);
    setRefs({ accounts, categories, organizations });
  }, []);
  useEffect(() => {
    reload().catch(() => {});
  }, [reload]);
  return refs ? { ...refs, reload } : null;
}

export type PeriodKey = "this_month" | "last_month" | "last_3" | "this_year" | "last_year" | "last_12" | "all" | "custom";

export const periodLabels: Record<PeriodKey, string> = {
  this_month: "This month",
  last_month: "Last month",
  last_3: "Last 3 months",
  this_year: "This year",
  last_year: "Last year",
  last_12: "Last 12 months",
  all: "All time",
  custom: "Custom dates",
};

export interface Period {
  key: PeriodKey;
  from: string;
  to: string;
}

export function periodRange(key: PeriodKey, now = today()): { from: string; to: string } {
  const y = Number(now.slice(0, 4));
  switch (key) {
    case "this_month":
      return { from: `${now.slice(0, 7)}-01`, to: monthEnd(now) };
    case "last_month": {
      const s = addMonths(now, -1);
      return { from: s, to: monthEnd(s) };
    }
    case "last_3":
      return { from: addMonths(now, -2), to: monthEnd(now) };
    case "this_year":
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    case "last_year":
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case "last_12":
      return { from: addMonths(now, -11), to: monthEnd(now) };
    case "all":
      return { from: "1900-01-01", to: "2999-12-31" };
    default:
      return { from: `${now.slice(0, 7)}-01`, to: monthEnd(now) };
  }
}

export const makePeriod = (key: PeriodKey): Period => ({ key, ...periodRange(key) });

export function PeriodPicker({ value, onChange, exclude = [] }: { value: Period; onChange: (p: Period) => void; exclude?: PeriodKey[] }) {
  return (
    <>
      <select
        aria-label="Period"
        value={value.key}
        onChange={(e) => {
          const key = e.target.value as PeriodKey;
          onChange(key === "custom" ? { ...value, key } : makePeriod(key));
        }}
      >
        {(Object.keys(periodLabels) as PeriodKey[])
          .filter((k) => !exclude.includes(k))
          .map((k) => (
            <option key={k} value={k}>
              {periodLabels[k]}
            </option>
          ))}
      </select>
      {value.key === "custom" && (
        <>
          <input type="date" aria-label="From" value={value.from} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
          <span className="muted">to</span>
          <input type="date" aria-label="To" value={value.to} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
        </>
      )}
    </>
  );
}

export function CategorySelect({
  categories,
  value,
  onChange,
  direction,
  emptyLabel = "Uncategorized",
  ...rest
}: {
  categories: Category[];
  value: string | null;
  onChange: (id: string | null) => void;
  direction?: "in" | "out";
  emptyLabel?: string;
  "aria-label"?: string;
}) {
  const active = categories.filter((c) => !c.deletedAt || c.id === value);
  // Money in lists income first; money out lists expenses first.
  const order = direction === "out" ? ["expense", "income", "transfer"] : ["income", "expense", "transfer"];
  const groupName = { income: "Income", expense: "Expenses", transfer: "Transfers (not income or expense)" } as const;
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} aria-label={rest["aria-label"]}>
      <option value="">{emptyLabel}</option>
      {order.map((k) => (
        <optgroup key={k} label={groupName[k as keyof typeof groupName]}>
          {active
            .filter((c) => c.kind === k)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.deletedAt ? " (deleted)" : ""}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Horizontal bar list used on the Revenue Breakdown. */
export function BarList({ items, currency, tone }: { items: { key: string; label: string; cents: number }[]; currency: string; tone: "in" | "out" }) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.cents)));
  if (items.length === 0) return <p className="muted small">Nothing in this period.</p>;
  return (
    <ul className="barlist">
      {items.map((i) => (
        <li key={i.key}>
          <span className="bar-label" title={i.label}>
            {i.label}
          </span>
          <span className="bar-track">
            <span className={`bar bar-${tone}`} style={{ width: `${Math.max(1, (Math.abs(i.cents) / max) * 100)}%` }} />
          </span>
          <span className="bar-value">{formatMoney(i.cents, currency)}</span>
        </li>
      ))}
    </ul>
  );
}
