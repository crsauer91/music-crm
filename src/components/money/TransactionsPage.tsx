import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { Transaction } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { errorMessage } from "../../api";
import { signedCents } from "../../lib/money";
import { CategorySelect, Money, PeriodPicker, makePeriod, useMoneyRefs, type Period } from "./common";
import { TransactionDrawer } from "./TransactionDrawer";

type DirFilter = "" | "in" | "out";

export function TransactionsPage({ onImport }: { onImport: () => void }) {
  const refs = useMoneyRefs();
  const [period, setPeriod] = useState<Period>(() => makePeriod("this_year"));
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [dir, setDir] = useState<DirFilter>("");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<Transaction[]>([]);
  const [receipts, setReceipts] = useState<Map<string, number>>(new Map());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [list, counts] = await Promise.all([money.listTransactions({ from: period.from, to: period.to, accountId: accountId || undefined }), money.receiptCounts()]);
    setRows(list);
    setReceipts(counts);
  }, [period, accountId]);

  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);

  const cats = useMemo(() => new Map((refs?.categories ?? []).map((c) => [c.id, c])), [refs]);
  const accts = useMemo(() => new Map((refs?.accounts ?? []).map((a) => [a.id, a])), [refs]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(
      (t) =>
        (!dir || t.direction === dir) &&
        (!categoryId || (categoryId === "none" ? !t.categoryId : t.categoryId === categoryId)) &&
        (!q || t.description.toLowerCase().includes(q) || (t.notes ?? "").toLowerCase().includes(q) || (t.sourcePlatform ?? "").toLowerCase().includes(q)),
    );
  }, [rows, dir, categoryId, search]);

  const totals = useMemo(() => {
    const byCur = new Map<string, { in: number; out: number }>();
    for (const t of visible) {
      const s = byCur.get(t.currency) ?? { in: 0, out: 0 };
      if (t.direction === "in") s.in += t.amountCents;
      else s.out += t.amountCents;
      byCur.set(t.currency, s);
    }
    return [...byCur.entries()];
  }, [visible]);

  const uncategorized = rows.filter((t) => !t.categoryId).length;

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  async function bulkCategory(id: string | null) {
    await money.setCategory([...selected], id);
    setSelected(new Set());
    load();
  }

  async function bulkDelete() {
    const ids = [...selected];
    const reconciled = rows.filter((t) => selected.has(t.id) && t.reconciliationId).length;
    const ok = await ask(
      `Delete ${ids.length} transaction${ids.length === 1 ? "" : "s"}?${reconciled ? `\n\n${reconciled} of them are reconciled, so the account will no longer match that bank statement.` : ""}`,
      { title: "Delete transactions", kind: "warning" },
    );
    if (!ok) return;
    await money.deleteTransactions(ids);
    setSelected(new Set());
    load();
  }

  if (!refs) return <div className="page muted">Loading…</div>;

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Transactions</h1>
          <div className="row">
            <button onClick={onImport}>Import statement…</button>
            <button className="primary" onClick={() => setOpen("new")}>
              Add transaction
            </button>
          </div>
        </div>
        {refs.accounts.length === 0 && (
          <p className="notice">Tip: add your bank, card, Stripe or PayPal accounts in Money setup so you can import statements and reconcile them.</p>
        )}
        <section className="card filters row">
          <PeriodPicker value={period} onChange={setPeriod} />
          <select aria-label="Account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">All accounts</option>
            {refs.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">All categories</option>
            <option value="none">Uncategorized ({uncategorized})</option>
            {refs.categories
              .filter((c) => !c.deletedAt)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <select aria-label="Direction" value={dir} onChange={(e) => setDir(e.target.value as DirFilter)}>
            <option value="">Money in and out</option>
            <option value="in">Money in</option>
            <option value="out">Money out</option>
          </select>
          <input className="grow" placeholder="Search description, notes, source…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </section>
        {error && <p className="error">{error}</p>}

        <div className="row totals">
          {totals.length === 0 && <span className="muted">No transactions in this period.</span>}
          {totals.map(([cur, s]) => (
            <span key={cur}>
              In <Money cents={s.in} currency={cur} /> · Out <Money cents={s.out} currency={cur} /> · Net <Money cents={s.in - s.out} currency={cur} signed colored />
            </span>
          ))}
          <span className="muted">{visible.length} transactions</span>
        </div>

        {selected.size > 0 && (
          <div className="card row bulk">
            <strong>{selected.size} selected</strong>
            <span className="inline">
              Set category
              <CategorySelect categories={refs.categories} value={null} emptyLabel="Choose…" onChange={(id) => id && bulkCategory(id)} aria-label="Set category for selected" />
            </span>
            <button onClick={() => bulkCategory(null)}>Clear category</button>
            <button className="danger" onClick={bulkDelete}>
              Delete
            </button>
            <button className="link" onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          </div>
        )}

        <section className="card">
          <table className="clickable">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={visible.length > 0 && visible.every((t) => selected.has(t.id))}
                    onChange={(e) => setSelected(e.target.checked ? new Set(visible.map((t) => t.id)) : new Set())}
                  />
                </th>
                <th>Date</th>
                <th>Description</th>
                <th>Category</th>
                <th>Account</th>
                <th className="num">Amount</th>
                <th title="Receipt">Receipt</th>
                <th title="Cleared on a bank statement">✓</th>
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, 1000).map((t) => {
                const c = t.categoryId ? cats.get(t.categoryId) : undefined;
                return (
                  <tr key={t.id} className={open === t.id ? "selected" : ""} onClick={() => setOpen(t.id)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${t.description}`} checked={selected.has(t.id)} onChange={() => toggle(t.id)} />
                    </td>
                    <td className="when">{t.occurredOn}</td>
                    <td>
                      {t.description}
                      {t.sourcePlatform && <span className="pill">{t.sourcePlatform}</span>}
                      {t.linkType === "gig" && <span className="pill">Gig</span>}
                    </td>
                    <td>{c ? c.name : <span className="warn-text">Uncategorized</span>}</td>
                    <td className="small muted">{t.accountId ? accts.get(t.accountId)?.name : ""}</td>
                    <td className="num">
                      <Money cents={signedCents(t)} currency={t.currency} signed colored />
                    </td>
                    <td>{receipts.get(t.id) ? "📎" : ""}</td>
                    <td>{t.reconciliationId ? "🔒" : t.cleared ? "✓" : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length > 1000 && <p className="muted small">Showing the first 1,000. Narrow the period or filters to see the rest.</p>}
        </section>
      </div>
      {open && (
        <TransactionDrawer
          key={open}
          id={open === "new" ? null : open}
          refs={refs}
          defaultAccountId={accountId || refs.accounts.find((a) => !a.archived)?.id || null}
          onClose={() => setOpen(null)}
          onSaved={(id) => {
            load();
            setOpen(id);
          }}
          onDeleted={() => {
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
}
