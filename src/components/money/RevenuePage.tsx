import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import type { Transaction } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { listContacts } from "../../data/repo";
import { api, errorMessage } from "../../api";
import { buildFinancePack } from "../../lib/financePack";
import { formatMoney, revenueBreakdown } from "../../lib/money";
import { BarList, PeriodPicker, makePeriod, useMoneyRefs, type Period } from "./common";

export function RevenuePage() {
  const refs = useMoneyRefs();
  const [period, setPeriod] = useState<Period>(() => makePeriod("last_12"));
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [currency, setCurrency] = useState("USD");
  const [packPeriod, setPackPeriod] = useState<Period>(() => makePeriod("last_year"));
  const [busy, setBusy] = useState(false);
  const [packResult, setPackResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    money
      .listTransactions()
      .then((list) => {
        setTxns(list);
        // Default to the currency used most.
        const count = new Map<string, number>();
        list.forEach((t) => count.set(t.currency, (count.get(t.currency) ?? 0) + 1));
        const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
        if (top) setCurrency(top[0]);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const currenciesUsed = useMemo(() => [...new Set(txns.map((t) => t.currency))].sort(), [txns]);
  const orgNames = useMemo(() => new Map((refs?.organizations ?? []).map((o) => [o.id, o.name])), [refs]);

  const b = useMemo(() => {
    if (!refs) return null;
    // "All time" starts at the first transaction so the chart has no empty decades.
    const first = txns.length ? txns[txns.length - 1].occurredOn : period.from;
    const last = txns.length ? txns[0].occurredOn : period.to;
    const from = period.key === "all" ? first : period.from;
    const to = period.key === "all" ? last : period.to;
    return revenueBreakdown(txns, refs.categories, orgNames, { from, to, currency });
  }, [refs, txns, orgNames, period, currency]);

  async function makePack() {
    if (!refs) return;
    setError(null);
    setPackResult(null);
    const dest = await open({ directory: true, multiple: false, title: "Choose where to save the Finance Pack" });
    if (!dest || Array.isArray(dest)) return;
    setBusy(true);
    try {
      const inRange = txns.filter((t) => t.occurredOn >= packPeriod.from && t.occurredOn <= packPeriod.to);
      const [files, contacts, version] = await Promise.all([money.receiptsFor(inRange.map((t) => t.id)), listContacts(), api.appVersion()]);
      const cats = new Map(refs.categories.map((c) => [c.id, c]));
      const accts = new Map(refs.accounts.map((a) => [a.id, a.name]));
      const people = new Map(contacts.map((c) => [c.id, c.name]));
      const pack = buildFinancePack(
        inRange.map((t) => {
          const c = t.categoryId ? cats.get(t.categoryId) : undefined;
          return {
            id: t.id,
            occurredOn: t.occurredOn,
            direction: t.direction,
            amountCents: t.amountCents,
            currency: t.currency,
            description: t.description,
            accountName: t.accountId ? (accts.get(t.accountId) ?? null) : null,
            categoryName: c?.name ?? null,
            categoryKind: c?.kind ?? null,
            taxCategory: t.taxCategory ?? c?.taxCategory ?? null,
            partyName: (t.organizationId && orgNames.get(t.organizationId)) || (t.contactId && people.get(t.contactId)) || null,
            sourcePlatform: t.sourcePlatform,
            cleared: t.cleared,
            reconciled: !!t.reconciliationId,
            notes: t.notes,
          };
        }),
        files,
        { from: packPeriod.from, to: packPeriod.to, appVersion: version, generatedAt: new Date().toLocaleString() },
      );
      const out = await api.financePack(dest, pack.folderName, pack.texts, pack.files);
      setPackResult(
        `Saved ${pack.counts.transactions} transactions and ${pack.counts.receipts} receipts to ${out.path}.` +
          (pack.counts.missingReceipts ? ` ${pack.counts.missingReceipts} expenses have no receipt.` : "") +
          (out.missing.length ? ` ${out.missing.length} receipt files were missing from the attachments folder.` : ""),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!refs || !b) return <div className="page muted">Loading…</div>;
  const maxMonth = Math.max(1, ...b.months.map((m) => Math.max(m.income, m.expenses)));

  return (
    <div className="page wide-page">
      <h1>Revenue Breakdown</h1>
      <section className="card filters row">
        <PeriodPicker value={period} onChange={setPeriod} />
        {currenciesUsed.length > 1 && (
          <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {currenciesUsed.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        {b.uncategorizedCount > 0 && <span className="warn-text small">{b.uncategorizedCount} uncategorized transactions are counted by direction.</span>}
      </section>
      {error && <p className="error">{error}</p>}

      <div className="kpis">
        <div className="card kpi">
          <span className="muted">Income</span>
          <strong>{formatMoney(b.income, currency)}</strong>
        </div>
        <div className="card kpi">
          <span className="muted">Expenses</span>
          <strong>{formatMoney(b.expenses, currency)}</strong>
        </div>
        <div className="card kpi">
          <span className="muted">Net</span>
          <strong className={b.net >= 0 ? "ok-text" : "warn-text"}>{formatMoney(b.net, currency, { signed: true })}</strong>
        </div>
      </div>

      <section className="card">
        <div className="row">
          <h2 style={{ margin: 0 }}>By month</h2>
          <span className="legend">
            <span className="swatch bar-in" /> Income <span className="swatch bar-out" /> Expenses
          </span>
        </div>
        {b.months.length > 36 ? (
          <p className="muted small">Pick a shorter period to see months.</p>
        ) : (
          <div className="months" role="table" aria-label="Income and expenses by month">
            {b.months.map((m) => (
              <div className="month" role="row" key={m.month} title={`${m.month}: income ${formatMoney(m.income, currency)}, expenses ${formatMoney(m.expenses, currency)}`}>
                <div className="month-bars">
                  <span className="vbar bar-in" style={{ height: `${(Math.max(0, m.income) / maxMonth) * 100}%` }} />
                  <span className="vbar bar-out" style={{ height: `${(Math.max(0, m.expenses) / maxMonth) * 100}%` }} />
                </div>
                <span className="month-label" role="cell">
                  {new Date(`${m.month}-15`).toLocaleDateString(undefined, { month: "short" })}
                  {m.month.endsWith("-01") || m === b.months[0] ? ` ${m.month.slice(2, 4)}` : ""}
                </span>
                <span className="sr-only" role="cell">
                  income {formatMoney(m.income, currency)}, expenses {formatMoney(m.expenses, currency)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="two-col">
        <section className="card">
          <h2>Income by category</h2>
          <BarList items={b.incomeByCategory} currency={currency} tone="in" />
        </section>
        <section className="card">
          <h2>Expenses by category</h2>
          <BarList items={b.expensesByCategory} currency={currency} tone="out" />
        </section>
        <section className="card">
          <h2>Income by source</h2>
          <BarList items={b.incomeBySource} currency={currency} tone="in" />
        </section>
        <section className="card">
          <h2>Top payers</h2>
          {b.incomeByPayer.length === 0 ? (
            <p className="muted small">Set the payer organization on income (or in a rule) to see who pays you most.</p>
          ) : (
            <BarList items={b.incomeByPayer} currency={currency} tone="in" />
          )}
        </section>
      </div>

      <section className="card">
        <h2>Finance Pack for your accountant</h2>
        <p className="muted">
          A folder with every transaction in the period (CSV), totals by category and by tax line, and all receipts named by date, description and amount.
        </p>
        <div className="row">
          <PeriodPicker value={packPeriod} onChange={setPackPeriod} exclude={["all"]} />
          <button className="primary" onClick={makePack} disabled={busy}>
            {busy ? "Creating…" : "Create Finance Pack…"}
          </button>
        </div>
        {packResult && <p className="notice">{packResult}</p>}
        <p className="small muted">
          {packPeriod.from} to {packPeriod.to}: {txns.filter((t) => t.occurredOn >= packPeriod.from && t.occurredOn <= packPeriod.to).length} transactions.
        </p>
      </section>
    </div>
  );
}
