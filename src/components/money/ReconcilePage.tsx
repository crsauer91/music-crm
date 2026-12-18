import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { Reconciliation, Transaction } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { errorMessage } from "../../api";
import { centsToPlain, formatMoney, parseMoney, reconcileSummary, signedCents } from "../../lib/money";
import { Field, today } from "../common";
import { Money, useMoneyRefs } from "./common";

export function ReconcilePage({ onSetup }: { onSetup: () => void }) {
  const refs = useMoneyRefs();
  const [accountId, setAccountId] = useState("");
  const [txns, setTxns] = useState<Transaction[]>([]);
  const [history, setHistory] = useState<Reconciliation[]>([]);
  const [current, setCurrent] = useState<Reconciliation | null>(null);
  const [statementDate, setStatementDate] = useState(today());
  const [closing, setClosing] = useState("");
  const [showLater, setShowLater] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (refs && !accountId) setAccountId(refs.accounts.find((a) => !a.archived)?.id ?? "");
  }, [refs, accountId]);

  const load = useCallback(async () => {
    if (!accountId) return;
    const [list, recs] = await Promise.all([money.listTransactions({ accountId }), money.listReconciliations(accountId)]);
    setTxns(list);
    setHistory(recs);
    const open = recs.find((r) => r.status === "open") ?? null;
    setCurrent(open);
    if (open) {
      setStatementDate(open.statementDate);
      setClosing(centsToPlain(open.closingBalanceCents));
    }
  }, [accountId]);

  useEffect(() => {
    setCurrent(null);
    setClosing("");
    setNotice(null);
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);

  const account = refs?.accounts.find((a) => a.id === accountId);
  const summary = useMemo(
    () => (account && current ? reconcileSummary(account.openingBalanceCents, txns, current.closingBalanceCents) : null),
    [account, txns, current],
  );
  const lastDone = history.find((r) => r.status === "done");
  const pending = txns
    .filter((t) => !t.reconciliationId && (showLater || t.occurredOn <= statementDate))
    .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn));
  const laterCount = txns.filter((t) => !t.reconciliationId && t.occurredOn > statementDate).length;

  async function start() {
    setError(null);
    const cents = parseMoney(closing);
    if (cents === null) return setError("Enter the closing balance from the statement, for example 1,370.01 (use a minus sign for a card balance you owe).");
    const r = await money.startReconciliation(accountId, statementDate, cents);
    setCurrent(r);
  }

  async function toggle(t: Transaction) {
    // Update the screen first so ticking a long statement feels instant.
    setTxns((list) => list.map((x) => (x.id === t.id ? { ...x, cleared: !t.cleared } : x)));
    try {
      await money.setCleared([t.id], !t.cleared);
    } catch (e) {
      setError(errorMessage(e));
      await load();
    }
  }

  async function clearAllShown() {
    const ids = pending.filter((t) => !t.cleared).map((t) => t.id);
    await money.setCleared(ids, true);
    await load();
  }

  async function finish() {
    if (!current || !summary || summary.difference !== 0) return;
    await money.finishReconciliation(current);
    setNotice(`Reconciled ${account?.name} to ${formatMoney(current.closingBalanceCents, account?.currency)} on ${current.statementDate}. Those transactions are now locked.`);
    setClosing("");
    await load();
  }

  async function undoLast() {
    if (!lastDone) return;
    const ok = await ask(`Reopen the reconciliation for the statement dated ${lastDone.statementDate}? Its transactions will be unlocked so you can correct them.`, {
      title: "Reopen reconciliation",
      kind: "warning",
    });
    if (!ok) return;
    if (current) await money.cancelReconciliation(current.id);
    await money.undoReconciliation(lastDone);
    await load();
  }

  if (!refs) return <div className="page muted">Loading…</div>;
  if (refs.accounts.length === 0)
    return (
      <div className="page">
        <h1>Reconcile</h1>
        <section className="card">
          <p>Add a bank, card, Stripe or PayPal account first, with its opening balance.</p>
          <button className="primary" onClick={onSetup}>
            Go to Money setup
          </button>
        </section>
      </div>
    );

  const cur = account?.currency ?? "USD";
  return (
    <div className="page wide-page">
      <h1>Reconcile</h1>
      <section className="card">
        <p className="muted">
          Check your records against a bank or card statement. Enter the statement's closing balance, then tick every transaction that appears on it. When the
          difference reaches zero, the month matches the bank.
        </p>
        <div className="grid-form">
          <Field label="Account">
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {refs.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.archived ? " (archived)" : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Statement end date">
            <input type="date" value={statementDate} onChange={(e) => setStatementDate(e.target.value)} />
          </Field>
          <Field label="Statement closing balance">
            <input inputMode="decimal" value={closing} placeholder="0.00" onChange={(e) => setClosing(e.target.value)} />
          </Field>
          <div>
            <button className="primary" onClick={start}>
              {current ? "Update" : "Start"}
            </button>
          </div>
        </div>
        {account && (
          <p className="small muted">
            Opening balance {formatMoney(account.openingBalanceCents, cur)}
            {account.openingDate ? ` on ${account.openingDate}` : ""}.
            {lastDone ? ` Last reconciled to ${formatMoney(lastDone.closingBalanceCents, cur)} on ${lastDone.statementDate}.` : " Not reconciled yet."}{" "}
            {lastDone && (
              <button className="link" onClick={undoLast}>
                Reopen last
              </button>
            )}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        {notice && <p className="notice">{notice}</p>}
      </section>

      {current && summary && (
        <>
          <section className={`card reconcile-summary ${summary.difference === 0 ? "balanced" : ""}`}>
            <ul className="counts">
              <li>
                <strong>{formatMoney(current.closingBalanceCents, cur)}</strong> statement balance
              </li>
              <li>
                <strong>{formatMoney(summary.clearedBalance, cur)}</strong> cleared balance
              </li>
              <li>
                <strong className={summary.difference === 0 ? "ok-text" : "warn-text"}>{formatMoney(summary.difference, cur, { signed: true })}</strong> difference
              </li>
              <li>
                <strong>{formatMoney(summary.clearedIn, cur)}</strong> ticked in
              </li>
              <li>
                <strong>{formatMoney(summary.clearedOut, cur)}</strong> ticked out
              </li>
            </ul>
            <div className="row">
              <button className="primary" disabled={summary.difference !== 0} onClick={finish}>
                {summary.difference === 0 ? "Finish: it matches" : "Finish (difference must be zero)"}
              </button>
              <button onClick={clearAllShown}>Tick all shown</button>
              <button
                className="link"
                onClick={async () => {
                  await money.cancelReconciliation(current.id);
                  setCurrent(null);
                }}
              >
                Cancel
              </button>
            </div>
            {summary.difference !== 0 && (
              <p className="small muted">
                Still off? Look for a transaction that's missing (add it or import the statement), entered twice, or with the wrong amount or direction.
              </p>
            )}
          </section>

          <section className="card">
            <div className="row">
              <h2 style={{ margin: 0 }}>Not yet reconciled</h2>
              {laterCount > 0 && (
                <label className="check small" style={{ marginLeft: "auto" }}>
                  <input type="checkbox" checked={showLater} onChange={(e) => setShowLater(e.target.checked)} />
                  Show {laterCount} after the statement date
                </label>
              )}
            </div>
            <table className="clickable">
              <thead>
                <tr>
                  <th>On statement</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((t) => (
                  <tr key={t.id} onClick={() => toggle(t)} className={t.cleared ? "selected" : ""}>
                    <td>
                      <input type="checkbox" aria-label={`Cleared: ${t.description}`} checked={t.cleared} onChange={() => toggle(t)} onClick={(e) => e.stopPropagation()} />
                    </td>
                    <td className="when">{t.occurredOn}</td>
                    <td>{t.description}</td>
                    <td className="num">
                      <Money cents={signedCents(t)} currency={t.currency} signed colored />
                    </td>
                  </tr>
                ))}
                {pending.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      Nothing left to reconcile up to this date.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </>
      )}

      {history.filter((r) => r.status === "done").length > 0 && (
        <section className="card">
          <h2>Reconciled statements</h2>
          <table>
            <thead>
              <tr>
                <th>Statement date</th>
                <th className="num">Closing balance</th>
                <th>Finished</th>
              </tr>
            </thead>
            <tbody>
              {history
                .filter((r) => r.status === "done")
                .map((r) => (
                  <tr key={r.id}>
                    <td>{r.statementDate}</td>
                    <td className="num">{formatMoney(r.closingBalanceCents, cur)}</td>
                    <td className="small muted">{r.completedAt ? new Date(r.completedAt).toLocaleString() : ""}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
