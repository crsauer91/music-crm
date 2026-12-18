import { useCallback, useEffect, useMemo, useState } from "react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import type { MoneyImport } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { api, errorMessage } from "../../api";
import { newId, nowIso } from "../../db/client";
import { parseCsv } from "../../lib/csv";
import { currencies, formatMoney } from "../../lib/money";
import {
  autoMapStatement,
  detectStatementPreset,
  planStatementImport,
  statementFields,
  statementPresets,
  statementRowHashes,
  statementSignature,
  type DateOrder,
  type StatementMapping,
  type StatementPlan,
} from "../../lib/statementImport";
import { Money, useMoneyRefs } from "./common";

interface Loaded {
  fileName: string;
  headers: string[];
  rows: string[][];
}

export function StatementImportPage({ onBack }: { onBack: () => void }) {
  const refs = useMoneyRefs();
  const [accountId, setAccountId] = useState<string>("");
  const [file, setFile] = useState<Loaded | null>(null);
  const [hashes, setHashes] = useState<string[]>([]);
  const [presetId, setPresetId] = useState("bank");
  const [mapping, setMapping] = useState<StatementMapping>({});
  const [remembered, setRemembered] = useState(false);
  const [dateOrder, setDateOrder] = useState<DateOrder>("mdy");
  const [invert, setInvert] = useState(false);
  const [group, setGroup] = useState(false);
  const [currency, setCurrency] = useState("USD");
  const [ctx, setCtx] = useState<Awaited<ReturnType<typeof money.loadStatementContext>> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [history, setHistory] = useState<MoneyImport[]>([]);

  const loadHistory = useCallback(() => money.listMoneyImports().then(setHistory).catch(() => {}), []);
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);
  // Pick the first account once; after that "No account" is a real choice.
  const [accountPicked, setAccountPicked] = useState(false);
  useEffect(() => {
    if (refs && !accountPicked) {
      setAccountPicked(true);
      const first = refs.accounts.find((a) => !a.archived);
      if (first) {
        setAccountId(first.id);
        setCurrency(first.currency);
      }
    }
  }, [refs, accountPicked]);

  const preset = statementPresets.find((p) => p.id === presetId)!;

  // Row hashes are scoped to the account, so recompute when it changes.
  useEffect(() => {
    if (!file) return;
    statementRowHashes(accountId || null, file.rows).then(setHashes);
  }, [file, accountId]);

  async function chooseFile() {
    setError(null);
    setResult(null);
    const path = await open({ multiple: false, directory: false, filters: [{ name: "CSV", extensions: ["csv", "txt", "tsv"] }] });
    if (!path) return;
    setBusy("Reading file…");
    try {
      const text = await api.readTextFile(path);
      const { headers, rows } = parseCsv(text);
      if (headers.length === 0) throw new Error("That file looks empty.");
      const saved = await money.savedStatementMapping(statementSignature(headers));
      const detected = saved?.preset ? (statementPresets.find((p) => p.id === saved.preset) ?? detectStatementPreset(headers)) : detectStatementPreset(headers);
      setPresetId(detected.id);
      setMapping(saved?.mapping ?? autoMapStatement(headers, detected));
      setRemembered(!!saved);
      setGroup(!!detected.groupMonthly);
      setCtx(await money.loadStatementContext());
      setFile({ fileName: path.split(/[\\/]/).pop() ?? path, headers, rows });
    } catch (e) {
      setError(errorMessage(e));
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  function changePreset(id: string) {
    const p = statementPresets.find((x) => x.id === id)!;
    setPresetId(id);
    setGroup(!!p.groupMonthly);
    if (file) setMapping(autoMapStatement(file.headers, p));
  }

  const plan: StatementPlan | null = useMemo(() => {
    if (!file || !ctx || hashes.length !== file.rows.length) return null;
    return planStatementImport(
      { headers: file.headers, rows: file.rows, hashes, mapping, preset, accountId: accountId || null, currency, dateOrder, invertSigns: invert, groupMonthly: group, now: nowIso(), newId },
      ctx,
    );
  }, [file, ctx, hashes, mapping, preset, accountId, currency, dateOrder, invert, group]);

  async function runImport() {
    if (!file || !plan) return;
    setError(null);
    setBusy("Backing up before import…");
    try {
      try {
        await api.backupNow("pre-import");
      } catch (e) {
        const go = await ask(`The safety backup before this import failed:\n\n${errorMessage(e)}\n\nImport anyway?`, { title: "Backup failed", kind: "warning" });
        if (!go) return;
      }
      setBusy("Importing…");
      await money.applyStatementImport(plan, { accountId: accountId || null, fileName: file.fileName, preset: preset.id, mapping, signature: statementSignature(file.headers) });
      const c = plan.counts;
      setResult(
        `Imported ${file.fileName}: ${c.created} transactions` +
          (c.fees ? ` plus ${c.fees} fees` : "") +
          (c.alreadyImported ? `, ${c.alreadyImported} rows already imported before` : "") +
          (c.skippedStatus ? `, ${c.skippedStatus} pending or failed rows skipped` : "") +
          (c.invalid ? `, ${c.invalid} rows unusable` : "") +
          ".",
      );
      setFile(null);
      loadHistory();
    } catch (e) {
      setError(`Nothing was imported: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function undo(h: MoneyImport) {
    const ok = await ask(`Remove the ${h.created} transactions imported from ${h.fileName}? Reconciled ones are kept. You can then import the file again.`, {
      title: "Undo import",
      kind: "warning",
    });
    if (!ok) return;
    const n = await money.undoMoneyImport(h.id);
    setResult(`Removed ${n} transactions from ${h.fileName}.`);
    loadHistory();
  }

  if (!refs) return <div className="page muted">Loading…</div>;
  const c = plan?.counts;
  const sample = file?.rows[0] ?? [];
  const catName = new Map(refs.categories.map((x) => [x.id, x.name]));
  const accountName = new Map(refs.accounts.map((a) => [a.id, a.name]));

  return (
    <div className="page wide-page">
      <div className="page-head">
        <h1>Import statement</h1>
        <button onClick={onBack}>Back to transactions</button>
      </div>
      <section className="card">
        <p className="muted">
          Import a CSV from your bank or card, Stripe, PayPal, Bandcamp, DistroKid, TuneCore or CD Baby. Your auto-categorize rules are applied, the column choices
          are remembered for next month, and rows imported before are skipped.
        </p>
        <div className="row">
          <label className="inline">
            Into account
            <select
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                const a = refs.accounts.find((x) => x.id === e.target.value);
                if (a) setCurrency(a.currency);
              }}
              disabled={!!busy}
            >
              <option value="">No account (earnings report)</option>
              {refs.accounts
                .filter((a) => !a.archived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </label>
          <button className="primary" onClick={chooseFile} disabled={!!busy}>
            Choose CSV file…
          </button>
          {busy && <span className="muted">{busy}</span>}
        </div>
        {!accountId && (
          <p className="muted small">
            Without an account, transactions count on the Revenue Breakdown but are not part of a bank reconciliation. Use this for distributor or PRO
            statements whose money later arrives in your bank as one payout (categorize that payout as a transfer so it isn't counted twice).
          </p>
        )}
        {error && <p className="error">{error}</p>}
        {result && <p className="notice">{result}</p>}
      </section>

      {file && plan && c && (
        <>
          <section className="card">
            <h2>
              {file.fileName} · {file.rows.length} rows
            </h2>
            <div className="row">
              <label className="inline">
                Looks like
                <select value={presetId} onChange={(e) => changePreset(e.target.value)}>
                  {statementPresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {remembered && <span className="notice small">Using the column matches you chose last time for this layout.</span>}
            </div>
            <table className="mapping">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>CSV column</th>
                  <th>First row</th>
                </tr>
              </thead>
              <tbody>
                {statementFields.map((f) => {
                  const col = mapping[f.key];
                  const idx = col ? file.headers.indexOf(col) : -1;
                  return (
                    <tr key={f.key} className={col ? "" : "unmapped"}>
                      <td>{f.label}</td>
                      <td>
                        <select aria-label={f.label} value={col ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })}>
                          <option value="">(not used)</option>
                          {file.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="small muted">{idx >= 0 ? sample[idx] : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section className="card grid-form">
            <label className="field">
              <span>Dates like 03/04/2026 mean</span>
              <select value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
                <option value="mdy">March 4 (US)</option>
                <option value="dmy">3 April (UK, EU, AU)</option>
              </select>
            </label>
            <label className="field">
              <span>Currency when the file does not say</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {[...new Set([currency, ...currencies])].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label className="check wide">
              <input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />
              Purchases are positive numbers (flip signs, common for credit cards)
            </label>
            <label className="check wide">
              <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} />
              Combine into one transaction per month (distributor reports)
            </label>
          </section>

          <section className="card">
            <h2>Preview</h2>
            <ul className="counts">
              <li>
                <strong>{c.created}</strong> transactions
              </li>
              {c.fees > 0 && (
                <li>
                  <strong>{c.fees}</strong> fees
                </li>
              )}
              <li>
                <strong>{c.alreadyImported}</strong> already imported
              </li>
              {c.skippedStatus > 0 && (
                <li>
                  <strong>{c.skippedStatus}</strong> pending or failed
                </li>
              )}
              <li>
                <strong>{c.invalid}</strong> unusable
              </li>
              <li>
                <strong>{formatMoney(plan.totals.inCents, currency)}</strong> in
              </li>
              <li>
                <strong>{formatMoney(plan.totals.outCents, currency)}</strong> out
              </li>
            </ul>
            {plan.issues.length > 0 && (
              <details open={plan.issues[0].row === 0}>
                <summary>{plan.issues.length} warnings</summary>
                <ul className="small">
                  {plan.issues.slice(0, 50).map((i, n) => (
                    <li key={n}>{i.row ? `Row ${i.row}: ${i.message}` : i.message}</li>
                  ))}
                </ul>
              </details>
            )}
            {plan.transactions.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Description</th>
                    <th>Category</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.transactions.slice(0, 15).map((t) => (
                    <tr key={t.id}>
                      <td className="when">{t.occurredOn}</td>
                      <td>{t.description}</td>
                      <td>{t.categoryId ? catName.get(t.categoryId) : <span className="warn-text">Uncategorized</span>}</td>
                      <td className="num">
                        <Money cents={t.direction === "in" ? t.amountCents : -t.amountCents} currency={t.currency ?? currency} signed colored />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {plan.transactions.length > 15 && <p className="muted small">…and {plan.transactions.length - 15} more.</p>}
            <div className="row" style={{ marginTop: "0.75rem" }}>
              <button className="primary" onClick={runImport} disabled={!!busy || plan.transactions.length === 0}>
                Back up and import
              </button>
              <button onClick={() => setFile(null)} disabled={!!busy}>
                Cancel
              </button>
            </div>
          </section>
        </>
      )}

      {history.length > 0 && (
        <section className="card">
          <h2>Recent statement imports</h2>
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>File</th>
                <th>Account</th>
                <th>Rows</th>
                <th>Added</th>
                <th>Skipped</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="small">{new Date(h.createdAt).toLocaleString()}</td>
                  <td>{h.fileName}</td>
                  <td>{h.accountId ? accountName.get(h.accountId) : "—"}</td>
                  <td>{h.rowsTotal}</td>
                  <td>{h.created}</td>
                  <td>{h.skipped}</td>
                  <td>
                    {h.created > 0 && (
                      <button className="link" onClick={() => undo(h)}>
                        Undo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
