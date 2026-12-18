import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { label, payerTypes, type PayerType, type Transaction } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { errorMessage } from "../../api";
import { centsToPlain, currencies, parseMoney, royaltyStatus, signedCents, type RoyaltyStatus } from "../../lib/money";
import { Field, orNull, today } from "../common";
import { Money, useMoneyRefs } from "./common";
import { listAgreements, type Agreement } from "../../data/catalogRepo";

const payerLabel: Record<PayerType, string> = {
  pro: "PRO (ASCAP, BMI, SESAC, SOCAN, PRS…)",
  soundexchange: "SoundExchange / neighboring rights",
  publisher: "Publisher or admin (mechanicals)",
  distributor: "Distributor",
  label: "Label",
  sync: "Sync or licensing",
  other: "Other",
};

const statusText: Record<RoyaltyStatus, string> = { paid: "Paid", partial: "Part paid", overdue: "Overdue", expected: "Expected" };

interface Form {
  payerType: PayerType;
  organizationId: string;
  payerName: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  expected: string;
  currency: string;
  dueOn: string;
  agreementId: string;
  notes: string;
}

const blank: Form = { payerType: "pro", organizationId: "", payerName: "", periodLabel: "", periodStart: "", periodEnd: "", expected: "", currency: "USD", dueOn: "", agreementId: "", notes: "" };

export function RoyaltiesPage() {
  const refs = useMoneyRefs();
  const [rows, setRows] = useState<money.RoyaltyRow[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [payments, setPayments] = useState<Transaction[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [agreements, setAgreements] = useState<Agreement[]>([]);

  const load = useCallback(async () => {
    setRows(await money.listRoyalties());
    setAgreements(await listAgreements());
  }, []);
  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);

  // Income transactions, for linking payments to an expectation.
  const loadPayments = useCallback(async () => setPayments((await money.listTransactions()).filter((t) => t.direction === "in")), []);
  useEffect(() => {
    if (editing && editing !== "new") loadPayments();
  }, [editing, loadPayments]);

  const now = today();
  const withStatus = rows.map((r) => ({ ...r, status: royaltyStatus(r.expectedCents, r.receivedCents, r.dueOn, now) }));
  const shown = withStatus.filter((r) => filter === "all" || r.status !== "paid");
  const outstanding = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of withStatus) if (r.status !== "paid") m.set(r.currency, (m.get(r.currency) ?? 0) + Math.max(0, r.expectedCents - r.receivedCents));
    return [...m.entries()];
  }, [withStatus]);
  const overdue = withStatus.filter((r) => r.status === "overdue").length;

  function edit(r: money.RoyaltyRow | null) {
    setError(null);
    if (!r) {
      setForm(blank);
      setEditing("new");
      return;
    }
    setForm({
      payerType: r.payerType,
      organizationId: r.organizationId ?? "",
      payerName: r.payerName,
      periodLabel: r.periodLabel,
      periodStart: r.periodStart ?? "",
      periodEnd: r.periodEnd ?? "",
      expected: centsToPlain(r.expectedCents),
      currency: r.currency,
      dueOn: r.dueOn ?? "",
      agreementId: r.agreementId ?? "",
      notes: r.notes ?? "",
    });
    setEditing(r.id);
  }

  async function save() {
    const cents = form.expected.trim() ? parseMoney(form.expected) : 0;
    if (cents === null || cents < 0) return setError("Enter the expected amount, or leave it blank if you don't know yet.");
    const org = refs?.organizations.find((o) => o.id === form.organizationId);
    const payerName = form.payerName.trim() || org?.name || "";
    if (!payerName) return setError("Enter who pays it, or pick an organization.");
    if (!form.periodLabel.trim()) return setError("Enter the period, for example Q3 2026.");
    try {
      const id = await money.saveRoyalty(editing === "new" ? null : editing, {
        payerType: form.payerType,
        organizationId: orNull(form.organizationId),
        payerName,
        periodLabel: form.periodLabel.trim(),
        periodStart: orNull(form.periodStart),
        periodEnd: orNull(form.periodEnd),
        expectedCents: cents,
        currency: form.currency,
        dueOn: orNull(form.dueOn),
        notes: orNull(form.notes),
        agreementId: orNull(form.agreementId),
      });
      await load();
      setEditing(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!editing || editing === "new") return;
    if (!(await ask("Delete this royalty expectation? Linked payments stay in your transactions.", { title: "Delete", kind: "warning" }))) return;
    await money.deleteRoyalty(editing);
    setEditing(null);
    load();
  }

  async function link(t: Transaction, on: boolean) {
    await money.linkPayment(t.id, on ? (editing as string) : null);
    await Promise.all([load(), loadPayments()]);
  }

  if (!refs) return <div className="page muted">Loading…</div>;
  const current = editing && editing !== "new" ? withStatus.find((r) => r.id === editing) : null;
  const linked = payments.filter((t) => t.royaltyExpectationId === editing);
  const candidates = payments
    .filter((t) => !t.royaltyExpectationId && (!current?.organizationId || t.organizationId === current.organizationId || !t.organizationId))
    .slice(0, 30);

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Royalties</h1>
          <button className="primary" onClick={() => edit(null)}>
            Add expected royalty
          </button>
        </div>
        <p className="muted">
          Track what each PRO, SoundExchange, publisher or distributor should pay you per period, and tick it off as the money arrives. Link a payment from
          here or from the transaction itself.
        </p>
        <div className="row totals">
          {outstanding.map(([cur, cents]) => (
            <span key={cur}>
              Outstanding <Money cents={cents} currency={cur} />
            </span>
          ))}
          {overdue > 0 && <span className="warn-text">{overdue} overdue</span>}
          <select value={filter} onChange={(e) => setFilter(e.target.value as "open" | "all")} aria-label="Show">
            <option value="open">Not yet paid</option>
            <option value="all">All</option>
          </select>
        </div>
        {error && !editing && <p className="error">{error}</p>}
        <section className="card">
          <table className="clickable">
            <thead>
              <tr>
                <th>Payer</th>
                <th>Period</th>
                <th>Due</th>
                <th className="num">Expected</th>
                <th className="num">Received</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => edit(r)} className={editing === r.id ? "selected" : ""}>
                  <td>
                    {r.payerName} <span className="pill">{label(r.payerType)}</span>
                  </td>
                  <td>{r.periodLabel}</td>
                  <td className="when">{r.dueOn ?? ""}</td>
                  <td className="num">
                    <Money cents={r.expectedCents} currency={r.currency} />
                  </td>
                  <td className="num">
                    <Money cents={r.receivedCents} currency={r.currency} />
                  </td>
                  <td>
                    <span className={`status status-${r.status}`}>{statusText[r.status]}</span>
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    {rows.length === 0 ? "No royalty expectations yet." : "Everything expected has been paid."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>

      {editing && (
        <aside className="drawer" aria-label="Royalty expectation">
          <div className="drawer-head">
            <h2>{editing === "new" ? "Expected royalty" : current?.payerName}</h2>
            {current && <span className={`status status-${current.status}`}>{statusText[current.status]}</span>}
            <button className="close" aria-label="Close" onClick={() => setEditing(null)}>
              ×
            </button>
          </div>
          <div className="grid-form">
            <Field label="Kind of payer">
              <select value={form.payerType} onChange={(e) => setForm({ ...form, payerType: e.target.value as PayerType })}>
                {payerTypes.map((p) => (
                  <option key={p} value={p}>
                    {payerLabel[p]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Organization">
              <select value={form.organizationId} onChange={(e) => setForm({ ...form, organizationId: e.target.value })}>
                <option value="">None</option>
                {refs.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Payer name">
              <input value={form.payerName} placeholder="e.g. BMI" onChange={(e) => setForm({ ...form, payerName: e.target.value })} />
            </Field>
            <Field label="Period">
              <input value={form.periodLabel} placeholder="e.g. Q3 2026" onChange={(e) => setForm({ ...form, periodLabel: e.target.value })} />
            </Field>
            <Field label="Period start">
              <input type="date" value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} />
            </Field>
            <Field label="Period end">
              <input type="date" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} />
            </Field>
            <Field label="Expected amount">
              <input inputMode="decimal" value={form.expected} placeholder="0.00" onChange={(e) => setForm({ ...form, expected: e.target.value })} />
            </Field>
            <Field label="Currency">
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                {[...new Set([form.currency, ...currencies])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="Expected by">
              <input type="date" value={form.dueOn} onChange={(e) => setForm({ ...form, dueOn: e.target.value })} />
            </Field>
            <Field label="Under agreement" wide>
              <select value={form.agreementId} onChange={(e) => setForm({ ...form, agreementId: e.target.value })}>
                <option value="">None</option>
                {agreements.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes" wide>
              <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
          {error && <p className="error">{error}</p>}
          <div className="row" style={{ marginTop: "0.75rem" }}>
            <button className="primary" onClick={save}>
              Save
            </button>
            {current && (
              <button className="danger" onClick={remove}>
                Delete
              </button>
            )}
          </div>

          {current && (
            <div className="drawer-section">
              <h3>Payments received</h3>
              {linked.length === 0 && <p className="muted small">None linked yet.</p>}
              <ul className="timeline">
                {linked.map((t) => (
                  <li key={t.id}>
                    <span className="when">{t.occurredOn}</span>
                    <span>{t.description}</span>
                    <Money cents={signedCents(t)} currency={t.currency} />
                    <button className="link" style={{ marginLeft: "auto" }} onClick={() => link(t, false)}>
                      Unlink
                    </button>
                  </li>
                ))}
              </ul>
              {candidates.length > 0 && (
                <details>
                  <summary>Link a payment</summary>
                  <ul className="timeline">
                    {candidates.map((t) => (
                      <li key={t.id}>
                        <span className="when">{t.occurredOn}</span>
                        <span>{t.description}</span>
                        <Money cents={t.amountCents} currency={t.currency} />
                        <button className="link" style={{ marginLeft: "auto" }} onClick={() => link(t, true)}>
                          Link
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
