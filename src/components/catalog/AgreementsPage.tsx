import { useCallback, useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { agreementStatuses, agreementTypes, type AgreementStatus, type AgreementType, type RoyaltyExpectation, type Task } from "../../db/schema";
import * as cat from "../../data/catalogRepo";
import { addTemplateTasks } from "../../data/liveRepo";
import { errorMessage } from "../../api";
import {
  addLinkMoney,
  agreementAlerts,
  agreementStatusLabels,
  agreementTypeLabels,
  alertLabels,
  emptyLinkMoney,
  feeSettledCents,
  type AgreementAlert,
} from "../../lib/catalog";
import { addDays, formatDay } from "../../lib/live";
import { centsToPlain, currencies, formatMoney, parseMoney } from "../../lib/money";
import type { TemplateTask } from "../../lib/live";
import { buildSplitSheet } from "../../lib/splitSheet";
import { Field, orNull, today } from "../common";
import { Money } from "../money/common";
import { TaskList } from "../live/TaskList";
import { gigLabel } from "../live/common";
import { FilesSection, LinkedMoneySection, SplitBadge, SplitsEditor, counterparty, moneyFor, saveAndOpenHtml, useCatalogRefs, type CatalogRefs } from "./common";

type StatusFilter = "current" | "all" | "draft" | "ended";

export interface AgreementDefaults {
  releaseId?: string;
  trackId?: string;
  gigId?: string;
}

/** Money settled against each agreement: linked transactions plus royalty payments under it. */
export function agreementPaid(refs: Pick<CatalogRefs, "agreements" | "money" | "royaltyMoney">): Map<string, number> {
  return new Map(refs.agreements.map((a) => [a.id, feeSettledCents(a, addLinkMoney(moneyFor(refs, "agreement", a.id), refs.royaltyMoney.get(a.id) ?? emptyLinkMoney))]));
}

export function AlertList({ alerts, onOpen }: { alerts: AgreementAlert[]; onOpen: (id: string) => void }) {
  return (
    <ul className="plain-list">
      {alerts.map((a) => (
        <li key={`${a.agreementId}-${a.kind}`}>
          <span className={a.days < 0 || a.kind === "notice" ? "overdue" : "pill"}>
            {alertLabels[a.kind]} {a.days === 0 ? "today" : formatDay(a.on)}
          </span>{" "}
          <button className="link" onClick={() => onOpen(a.agreementId)}>
            {a.text}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function AgreementsPage({
  focus,
  onFocusUsed,
  onOpenRelease,
}: {
  focus?: { id: string | "new"; defaults?: AgreementDefaults } | null;
  onFocusUsed?: () => void;
  onOpenRelease: (id: string) => void;
}) {
  const refs = useCatalogRefs();
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [defaults, setDefaults] = useState<AgreementDefaults>({});
  const [type, setType] = useState<AgreementType | "">("");
  const [status, setStatus] = useState<StatusFilter>("current");

  useEffect(() => {
    if (focus) {
      setDefaults(focus.defaults ?? {});
      setOpen(focus.id);
      onFocusUsed?.();
    }
  }, [focus, onFocusUsed]);

  const paid = useMemo(() => (refs ? agreementPaid(refs) : new Map<string, number>()), [refs]);
  const alerts = useMemo(() => (refs ? agreementAlerts(refs.agreements, today(), paid) : []), [refs, paid]);

  if (!refs) return <div className="page">Loading…</div>;
  const agreement = open && open !== "new" ? refs.agreements.find((a) => a.id === open) : undefined;
  const flagged = new Set(alerts.map((a) => a.agreementId));
  const shown = refs.agreements.filter(
    (a) =>
      (!type || a.type === type) &&
      (status === "all" ||
        (status === "current" && a.status !== "expired" && a.status !== "terminated") ||
        (status === "draft" && (a.status === "draft" || a.status === "sent")) ||
        (status === "ended" && (a.status === "expired" || a.status === "terminated"))),
  );

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Agreements</h1>
          <button
            className="primary"
            onClick={() => {
              setDefaults({});
              setOpen("new");
            }}
          >
            New agreement
          </button>
        </div>
        {alerts.length > 0 && (
          <section className="card">
            <h3 style={{ marginTop: 0 }}>Coming up</h3>
            <AlertList alerts={alerts} onOpen={setOpen} />
          </section>
        )}
        <div className="card row filters">
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as AgreementType | "")}>
            <option value="">All types</option>
            {agreementTypes.map((t) => (
              <option key={t} value={t}>
                {agreementTypeLabels[t]}
              </option>
            ))}
          </select>
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="current">Current (not ended)</option>
            <option value="draft">Drafts and sent</option>
            <option value="ended">Expired or terminated</option>
            <option value="all">All</option>
          </select>
        </div>
        <section className="card">
          {shown.length === 0 ? (
            <p className="muted">
              {refs.agreements.length === 0
                ? "Keep booking contracts, licenses, sync deals, publishing and producer agreements and split sheets here, with the signed PDF, renewal dates and the money they bring in."
                : "No agreements match."}
            </p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Agreement</th>
                  <th>Type</th>
                  <th>With</th>
                  <th>Term</th>
                  <th>Renewal</th>
                  <th className="num">Fee</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => (
                  <tr key={a.id} className={open === a.id ? "selected" : ""} onClick={() => setOpen(a.id)}>
                    <td>
                      {flagged.has(a.id) && <span className="warn-text">● </span>}
                      {a.title}
                    </td>
                    <td>{agreementTypeLabels[a.type]}</td>
                    <td>{counterparty(a, refs)}</td>
                    <td className="when">
                      {a.startOn ? formatDay(a.startOn, true) : ""}
                      {a.endOn ? ` to ${formatDay(a.endOn, true)}` : a.startOn ? " onward" : ""}
                    </td>
                    <td className="when">
                      {a.renewalOn ? formatDay(a.renewalOn, true) : ""}
                      {a.autoRenews && <span className="pill">auto</span>}
                    </td>
                    <td className="num">
                      {a.feeCents ? (
                        <>
                          <Money cents={a.feeDirection === "in" ? a.feeCents : -a.feeCents} currency={a.currency} signed colored />
                          {(paid.get(a.id) ?? 0) >= a.feeCents && <span className="small muted"> paid</span>}
                        </>
                      ) : (
                        ""
                      )}
                    </td>
                    <td>
                      <span className={`agr-status as-${a.status}`}>{agreementStatusLabels[a.status]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {open && (
        <AgreementDrawer
          key={open}
          agreement={agreement ?? null}
          defaults={defaults}
          refs={refs}
          paidCents={agreement ? (paid.get(agreement.id) ?? 0) : 0}
          onClose={() => setOpen(null)}
          onChanged={async (id) => {
            await refs.reload();
            setOpen(id);
          }}
          onOpenRelease={onOpenRelease}
        />
      )}
    </div>
  );
}

/** Reminder tasks for an agreement's notice deadline, renewal, end and payment, keyed so each is added once. */
export function agreementReminders(a: cat.Agreement, now: string): TemplateTask[] {
  const list: TemplateTask[] = [];
  const pivot = a.renewalOn ?? a.endOn;
  if (pivot && a.noticeDays) list.push({ autoKey: `agreement:${a.id}:notice:${pivot}`, title: `Last day to give notice on "${a.title}"`, dueOn: addDays(pivot, -a.noticeDays) });
  if (a.renewalOn) list.push({ autoKey: `agreement:${a.id}:renewal:${a.renewalOn}`, title: `"${a.title}" ${a.autoRenews ? "renews" : "is up for renewal"}`, dueOn: a.renewalOn });
  if (a.endOn && !a.autoRenews) list.push({ autoKey: `agreement:${a.id}:end:${a.endOn}`, title: `"${a.title}" ends`, dueOn: a.endOn });
  if (a.paymentDueOn && a.feeCents)
    list.push({
      autoKey: `agreement:${a.id}:payment:${a.paymentDueOn}`,
      title: `${a.feeDirection === "in" ? "Collect" : "Pay"} ${formatMoney(a.feeCents, a.currency)} for "${a.title}"`,
      dueOn: a.paymentDueOn,
    });
  return list.filter((t) => t.dueOn >= now);
}

function AgreementDrawer({
  agreement,
  defaults,
  refs,
  paidCents,
  onClose,
  onChanged,
  onOpenRelease,
}: {
  agreement: cat.Agreement | null;
  defaults: AgreementDefaults;
  refs: CatalogRefs;
  paidCents: number;
  onClose: () => void;
  onChanged: (id: string | null) => void;
  onOpenRelease: (id: string) => void;
}) {
  const a = agreement;
  const defTrack = defaults.trackId ? refs.tracks.find((t) => t.id === defaults.trackId) : undefined;
  const [f, setF] = useState({
    title: a?.title ?? "",
    type: (a?.type ?? (defaults.releaseId || defaults.trackId ? "split_sheet" : defaults.gigId ? "booking" : "license")) as AgreementType,
    status: (a?.status ?? "draft") as AgreementStatus,
    organizationId: a?.organizationId ?? "",
    contactName: a?.contactId ? (refs.contacts.find((c) => c.id === a.contactId)?.name ?? "") : "",
    releaseId: a?.releaseId ?? defaults.releaseId ?? defTrack?.releaseId ?? "",
    trackId: a?.trackId ?? defaults.trackId ?? "",
    gigId: a?.gigId ?? defaults.gigId ?? "",
    startOn: a?.startOn ?? "",
    endOn: a?.endOn ?? "",
    renewalOn: a?.renewalOn ?? "",
    autoRenews: a?.autoRenews ?? false,
    noticeDays: a?.noticeDays !== null && a?.noticeDays !== undefined ? String(a.noticeDays) : "",
    fee: a?.feeCents ? centsToPlain(a.feeCents) : "",
    feeDirection: (a?.feeDirection ?? "in") as "in" | "out",
    currency: a?.currency ?? "USD",
    paymentDueOn: a?.paymentDueOn ?? "",
    territory: a?.territory ?? "",
    media: a?.media ?? "",
    terms: a?.terms ?? "",
    signedOn: a?.signedOn ?? "",
    notes: a?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const releaseTracks = refs.tracks.filter((t) => !f.releaseId || t.releaseId === f.releaseId);
  const isSync = f.type === "sync" || f.type === "license";

  async function save() {
    setError(null);
    if (!f.title.trim()) return setError("Give the agreement a title, for example \"Night Drive split sheet\" or \"Sync: Acme ad 2027\".");
    const fee = f.fee.trim() ? parseMoney(f.fee) : null;
    if (f.fee.trim() && (fee === null || fee < 0)) return setError("Fee: enter an amount such as 1500.");
    const notice = f.noticeDays.trim() ? Number(f.noticeDays) : null;
    if (notice !== null && (!Number.isInteger(notice) || notice < 0)) return setError("Notice: a whole number of days.");
    if (f.startOn && f.endOn && f.endOn < f.startOn) return setError("The end date is before the start date.");
    let contactId: string | null = null;
    if (f.contactName.trim()) {
      const c = refs.contacts.find((x) => x.name.toLowerCase() === f.contactName.trim().toLowerCase());
      if (!c) return setError(`No contact called "${f.contactName}". Pick one from the list, or add them in Contacts first.`);
      contactId = c.id;
    }
    const status = f.signedOn && f.status === "draft" ? "signed" : f.status;
    try {
      const id = await cat.saveAgreement(a?.id ?? null, {
        title: f.title.trim(),
        type: f.type,
        status,
        organizationId: orNull(f.organizationId),
        contactId,
        releaseId: orNull(f.releaseId),
        trackId: orNull(f.trackId),
        gigId: orNull(f.gigId),
        startOn: orNull(f.startOn),
        endOn: orNull(f.endOn),
        renewalOn: orNull(f.renewalOn),
        autoRenews: f.autoRenews,
        noticeDays: notice,
        feeCents: fee,
        feeDirection: f.feeDirection,
        currency: f.currency,
        paymentDueOn: orNull(f.paymentDueOn),
        territory: orNull(f.territory),
        media: orNull(f.media),
        terms: orNull(f.terms),
        signedOn: orNull(f.signedOn),
        notes: orNull(f.notes),
      });
      onChanged(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!a) return;
    if (!(await ask(`Delete "${a.title}"? Its splits go with it; linked money and royalty expectations are kept but unlinked.`, { title: "Delete agreement", kind: "warning" }))) return;
    await cat.deleteAgreement(a.id);
    onChanged(null);
  }

  const splits = a ? refs.splits.filter((s) => s.agreementId === a.id) : [];
  const release = f.releaseId ? refs.releases.find((r) => r.id === f.releaseId) : undefined;

  async function exportSheet() {
    if (!a) return;
    setMsg(null);
    const track = a.trackId ? refs.tracks.find((t) => t.id === a.trackId) : undefined;
    const html = buildSplitSheet(
      [{ ...(track ?? {}), title: track?.title ?? a.title, splits: splits.map((s) => ({ ...s, email: s.contactId ? refs.contacts.find((c) => c.id === s.contactId)?.email : null })) }],
      { title: a.title, artist: release?.artist, releaseTitle: release?.title, releaseOn: release?.releaseOn, upc: release?.upc, generatedOn: today() },
    );
    try {
      const p = await saveAndOpenHtml(`${a.title.replace(/[^\w\- ]+/g, "").trim() || "Agreement"} - Split sheet.html`, html);
      if (p) setMsg(`Saved to ${p} and opened in your browser.`);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <aside className="drawer" aria-label="Agreement">
      <div className="drawer-head">
        <h2>{a ? a.title : "New agreement"}</h2>
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="grid-form">
        <Field label="Title" wide>
          <input value={f.title} onChange={(e) => set("title", e.target.value)} autoFocus={!a} />
        </Field>
        <Field label="Type">
          <select value={f.type} onChange={(e) => set("type", e.target.value as AgreementType)}>
            {agreementTypes.map((t) => (
              <option key={t} value={t}>
                {agreementTypeLabels[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select value={f.status} onChange={(e) => set("status", e.target.value as AgreementStatus)}>
            {agreementStatuses.map((t) => (
              <option key={t} value={t}>
                {agreementStatusLabels[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Organization">
          <select value={f.organizationId} onChange={(e) => set("organizationId", e.target.value)}>
            <option value="">None</option>
            {refs.organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Contact">
          <input list="agreement-contacts" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} />
          <datalist id="agreement-contacts">
            {refs.contacts.map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Release">
          <select value={f.releaseId} onChange={(e) => setF((x) => ({ ...x, releaseId: e.target.value, trackId: "" }))}>
            <option value="">None</option>
            {refs.releases.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Track">
          <select value={f.trackId} onChange={(e) => set("trackId", e.target.value)}>
            <option value="">{f.releaseId ? "Whole release" : "None"}</option>
            {releaseTracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </Field>
        {(f.type === "booking" || f.gigId) && (
          <Field label="Gig">
            <select value={f.gigId} onChange={(e) => set("gigId", e.target.value)}>
              <option value="">None</option>
              {refs.gigs
                .filter((g) => g.status !== "cancelled" || g.id === f.gigId)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.playOn} · {gigLabel(g, refs.organizations)}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="Starts">
          <input type="date" value={f.startOn} onChange={(e) => set("startOn", e.target.value)} />
        </Field>
        <Field label="Ends">
          <input type="date" value={f.endOn} onChange={(e) => set("endOn", e.target.value)} />
        </Field>
        <Field label="Renewal date">
          <input type="date" value={f.renewalOn} onChange={(e) => set("renewalOn", e.target.value)} />
        </Field>
        <Field label="Notice (days before)">
          <input inputMode="numeric" value={f.noticeDays} placeholder="e.g. 30" onChange={(e) => set("noticeDays", e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.autoRenews} onChange={(e) => set("autoRenews", e.target.checked)} />
          Renews automatically
        </label>
        <Field label="Fee">
          <input inputMode="decimal" value={f.fee} placeholder="0.00" onChange={(e) => set("fee", e.target.value)} />
        </Field>
        <Field label="Fee is paid">
          <select value={f.feeDirection} onChange={(e) => set("feeDirection", e.target.value as "in" | "out")}>
            <option value="in">To me</option>
            <option value="out">By me</option>
          </select>
        </Field>
        <Field label="Currency">
          <select value={f.currency} onChange={(e) => set("currency", e.target.value)}>
            {[...new Set([f.currency, ...currencies])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Payment due">
          <input type="date" value={f.paymentDueOn} onChange={(e) => set("paymentDueOn", e.target.value)} />
        </Field>
        {isSync && (
          <>
            <Field label="Territory">
              <input value={f.territory} placeholder="e.g. Worldwide, US only" onChange={(e) => set("territory", e.target.value)} />
            </Field>
            <Field label="Media and use">
              <input value={f.media} placeholder="e.g. TV ad, 30s, online" onChange={(e) => set("media", e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Signed on">
          <input type="date" value={f.signedOn} onChange={(e) => set("signedOn", e.target.value)} />
        </Field>
        <Field label="Key terms" wide>
          <textarea rows={3} value={f.terms} placeholder="Rates, exclusivity, approvals, recoupment, commission…" onChange={(e) => set("terms", e.target.value)} />
        </Field>
        <Field label="Notes" wide>
          <textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {a ? "Save" : "Create agreement"}
        </button>
        {a && (
          <button className="danger" onClick={remove}>
            Delete
          </button>
        )}
        {release && (
          <button className="link" onClick={() => onOpenRelease(release.id)}>
            Open {release.title}
          </button>
        )}
      </div>

      {a && (
        <>
          <div className="drawer-section">
            <h3>
              Shares and splits <SplitBadge list={splits} />
            </h3>
            <p className="muted small">
              {a.type === "split_sheet"
                ? "Who owns what share of the song (publishing) and the recording (master). Each adds up to 100%. Tick Signed as each person signs."
                : "Optional: who shares in what this agreement brings in, for example co-writers on a sync fee."}
            </p>
            <SplitsEditor owner={{ agreementId: a.id }} list={splits} refs={refs} onChanged={refs.reload} defaultCurrency={a.currency} />
            {splits.length > 0 && (
              <div className="row" style={{ marginTop: "0.5rem" }}>
                <button onClick={exportSheet}>Export split sheet…</button>
                {msg && <span className="notice small">{msg}</span>}
              </div>
            )}
          </div>
          <AgreementTasks agreement={a} />
          <RoyaltiesUnder agreementId={a.id} />
          <LinkedMoneySection
            type="agreement"
            id={a.id}
            name={a.title}
            currency={a.currency}
            defaultIncomeCategory={a.type === "sync" || a.type === "license" ? "cat_sync" : a.type === "publishing" ? "cat_publishing" : a.type === "booking" ? "cat_live_fees" : "cat_other_income"}
            defaultExpenseCategory={a.type === "producer" ? "cat_recording" : a.type === "management" ? "cat_commissions" : "cat_legal"}
            organizationId={a.organizationId}
            onChanged={refs.reload}
            summary={
              a.feeCents ? (
                <ul className="counts">
                  <li>
                    <strong>
                      <Money cents={a.feeCents} currency={a.currency} />
                    </strong>
                    <span className="muted small">fee {a.feeDirection === "in" ? "to you" : "by you"}</span>
                  </li>
                  <li>
                    <strong>
                      <Money cents={paidCents} currency={a.currency} />
                    </strong>
                    <span className="muted small">{a.feeDirection === "in" ? "received" : "paid"}</span>
                  </li>
                  <li>
                    <strong className={paidCents < a.feeCents && a.paymentDueOn && a.paymentDueOn < today() ? "overdue" : ""}>
                      <Money cents={Math.max(0, a.feeCents - paidCents)} currency={a.currency} />
                    </strong>
                    <span className="muted small">outstanding</span>
                  </li>
                </ul>
              ) : undefined
            }
            help="Fees, advances and royalties paid under this agreement. Royalty expectations set to this agreement on the Royalties page count too."
          />
          <FilesSection recordType="agreement" recordId={a.id} title="Contract files" help="The signed PDF, drafts, cue sheets or license certificates. Files are copied into the app, so backups include them." />
        </>
      )}
    </aside>
  );
}

function AgreementTasks({ agreement }: { agreement: cat.Agreement }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => cat.catalogTasks("agreement", agreement.id).then(setTasks), [agreement.id]);
  useEffect(() => {
    load();
  }, [load]);
  const have = new Set(tasks.map((t) => t.autoKey));
  const missing = agreementReminders(agreement, today()).filter((t) => !have.has(t.autoKey));
  return (
    <div className="drawer-section">
      <h3>Reminders</h3>
      <TaskList tasks={tasks} onChanged={load} link={{ type: "agreement", id: agreement.id }} />
      {missing.length > 0 && (
        <div className="row" style={{ marginTop: "0.5rem" }}>
          <button
            onClick={async () => {
              const n = await addTemplateTasks(missing, "agreement", agreement.id);
              setNotice(`Added ${n} reminder${n === 1 ? "" : "s"}. They pop up on the day while the app is open.`);
              load();
            }}
          >
            Add date reminders ({missing.length})
          </button>
          <span className="muted small">{missing.map((t) => t.title.split('"')[0].trim() || "Date").join(", ")}</span>
        </div>
      )}
      {notice && <p className="notice small">{notice}</p>}
    </div>
  );
}

function RoyaltiesUnder({ agreementId }: { agreementId: string }) {
  const [rows, setRows] = useState<RoyaltyExpectation[]>([]);
  useEffect(() => {
    cat.royaltiesForAgreement(agreementId).then(setRows);
  }, [agreementId]);
  if (rows.length === 0) return null;
  return (
    <div className="drawer-section">
      <h3>Expected royalties</h3>
      <ul className="timeline">
        {rows.map((r) => (
          <li key={r.id}>
            <span>
              {r.payerName}, {r.periodLabel}
            </span>
            <span className="small muted">
              expected <Money cents={r.expectedCents} currency={r.currency} />
              {r.dueOn ? ` by ${formatDay(r.dueOn, true)}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">Manage these on the Royalties page.</p>
    </div>
  );
}
