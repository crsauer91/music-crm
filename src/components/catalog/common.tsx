// Shared pieces for the Phase 4 screens: releases, agreements and merch.
import { useCallback, useEffect, useState } from "react";
import { ask, open as openDialog, save } from "@tauri-apps/plugin-dialog";
import type { Attachment, Contact, Gig, Organization, ShareType, Split, SplitRole } from "../../db/schema";
import { shareTypes, splitRoles } from "../../db/schema";
import * as cat from "../../data/catalogRepo";
import * as money from "../../data/moneyRepo";
import { listGigs } from "../../data/liveRepo";
import { listContacts, listOrganizations } from "../../data/repo";
import { api, errorMessage } from "../../api";
import { defaultShareType, divideAmount, emptyLinkMoney, shareTypeLabels, splitRoleLabels, splitTotals, type LinkMoney } from "../../lib/catalog";
import { formatMoney, parseMoney } from "../../lib/money";
import { Field, orNull, today } from "../common";
import { CategorySelect, Money } from "../money/common";

export interface CatalogRefs {
  releases: cat.Release[];
  tracks: cat.Track[];
  splits: Split[];
  agreements: cat.Agreement[];
  products: cat.Product[];
  locations: cat.StockLocation[];
  moves: cat.InventoryMove[];
  money: Record<cat.CatalogLink, Map<string, LinkMoney>>;
  royaltyMoney: Map<string, LinkMoney>;
  organizations: Organization[];
  contacts: Contact[];
  gigs: Gig[];
  reload: () => Promise<void>;
}

/** Everything the release, agreement and merch screens look up. */
export function useCatalogRefs(): CatalogRefs | null {
  const [refs, setRefs] = useState<Omit<CatalogRefs, "reload"> | null>(null);
  const reload = useCallback(async () => {
    const [releases, tracks, splits, agreements, products, locations, moves, linked, royaltyMoney, organizations, contacts, gigs] = await Promise.all([
      cat.listReleases(),
      cat.listTracks(),
      cat.listSplits(),
      cat.listAgreements(),
      cat.listProducts(),
      cat.listLocations(),
      cat.listMoves(),
      cat.catalogMoney(),
      cat.agreementRoyaltyMoney(),
      listOrganizations(),
      listContacts(),
      listGigs(),
    ]);
    setRefs({ releases, tracks, splits, agreements, products, locations, moves, money: linked, royaltyMoney, organizations, contacts, gigs });
  }, []);
  useEffect(() => {
    reload().catch(() => {});
  }, [reload]);
  return refs ? { ...refs, reload } : null;
}

export const moneyFor = (refs: Pick<CatalogRefs, "money">, type: cat.CatalogLink, id: string) => refs.money[type].get(id) ?? emptyLinkMoney;

export const productLabel = (p: { name: string; variant: string | null }) => (p.variant ? `${p.name} (${p.variant})` : p.name);

/** Organization or contact name for an agreement's other party. */
export function counterparty(a: { organizationId: string | null; contactId: string | null }, refs: Pick<CatalogRefs, "organizations" | "contacts">): string {
  const org = a.organizationId ? refs.organizations.find((o) => o.id === a.organizationId)?.name : null;
  const person = a.contactId ? refs.contacts.find((c) => c.id === a.contactId)?.name : null;
  return [person, org].filter(Boolean).join(", ");
}

/** Writes an HTML sheet, asks where to save it and opens it in the browser. */
export async function saveAndOpenHtml(defaultName: string, html: string): Promise<string | null> {
  const path = await save({ defaultPath: defaultName, filters: [{ name: "Web page", extensions: ["html"] }] });
  if (!path) return null;
  await api.writeTextFile(path, html);
  await api.openExport(path);
  return path;
}

// ---------- money linked to a release, product or agreement ----------

export function LinkedMoneySection({
  type,
  id,
  name,
  currency,
  defaultIncomeCategory,
  defaultExpenseCategory,
  organizationId,
  summary,
  onChanged,
  help,
}: {
  type: cat.CatalogLink;
  id: string;
  name: string;
  currency: string;
  defaultIncomeCategory: string;
  defaultExpenseCategory: string;
  organizationId?: string | null;
  summary?: React.ReactNode;
  onChanged: () => void;
  help?: string;
}) {
  const [linked, setLinked] = useState<cat.CatalogTxn[]>([]);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<cat.CatalogTxn[]>([]);
  const [cats, setCats] = useState<money.Category[]>([]);
  const [accounts, setAccounts] = useState<money.Account[]>([]);
  const [pick, setPick] = useState("");
  const [entry, setEntry] = useState({ direction: "in" as "in" | "out", amount: "", occurredOn: today(), categoryId: defaultIncomeCategory as string | null, accountId: "", description: "" });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [l, cs, as] = await Promise.all([cat.linkedTo(type, id), money.listAllCategories(), money.listAccounts()]);
    setLinked(l);
    setCats(cs);
    setAccounts(as);
  }, [type, id]);
  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => cat.unlinkedTransactions(search).then(setCandidates).catch(() => {}), 200);
    return () => window.clearTimeout(t);
  }, [search, linked]);

  const income = linked.filter((t) => t.direction === "in" && t.categoryKind !== "transfer").reduce((s, t) => s + t.amountCents, 0);
  const expense = linked.filter((t) => t.direction === "out" && t.categoryKind !== "transfer").reduce((s, t) => s + t.amountCents, 0);

  async function link(txnId: string, on: boolean) {
    setError(null);
    await cat.linkTransaction(txnId, on ? type : null, on ? id : null);
    setPick("");
    await load();
    onChanged();
  }

  async function record() {
    setError(null);
    const c = parseMoney(entry.amount);
    if (!c || c <= 0) return setError("Enter an amount, for example 250.00.");
    await money.saveTransaction(null, {
      occurredOn: entry.occurredOn,
      direction: entry.direction,
      amountCents: c,
      currency,
      accountId: orNull(entry.accountId),
      description: entry.description.trim() || `${name} ${entry.direction === "in" ? "income" : "cost"}`,
      categoryId: entry.categoryId,
      taxCategory: null,
      organizationId: organizationId ?? null,
      contactId: null,
      sourcePlatform: null,
      royaltyExpectationId: null,
      cleared: false,
      notes: null,
      linkType: type,
      linkId: id,
      externalId: null,
    });
    setEntry((e) => ({ ...e, amount: "", description: "" }));
    await load();
    onChanged();
  }

  return (
    <div className="drawer-section">
      <h3>Money</h3>
      {summary ?? (
        <ul className="counts">
          <li>
            <strong>
              <Money cents={income} currency={currency} />
            </strong>
            <span className="muted small">income</span>
          </li>
          <li>
            <strong>
              <Money cents={expense} currency={currency} />
            </strong>
            <span className="muted small">costs</span>
          </li>
          <li>
            <strong>
              <Money cents={income - expense} currency={currency} colored />
            </strong>
            <span className="muted small">net</span>
          </li>
        </ul>
      )}
      {help && <p className="muted small">{help}</p>}
      {linked.length > 0 && (
        <table className="compact">
          <tbody>
            {linked.map((t) => (
              <tr key={t.id}>
                <td className="when">{t.occurredOn}</td>
                <td>{t.description}</td>
                <td className="small muted">{t.categoryName ?? "Uncategorized"}</td>
                <td className="num">
                  <Money cents={t.direction === "in" ? t.amountCents : -t.amountCents} currency={t.currency} signed colored />
                </td>
                <td>
                  <button className="link" onClick={() => link(t.id, false)}>
                    Unlink
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details>
        <summary>Record income or a cost</summary>
        <div className="grid-form">
          <Field label="Money">
            <select
              value={entry.direction}
              onChange={(e) => {
                const d = e.target.value as "in" | "out";
                setEntry({ ...entry, direction: d, categoryId: d === "in" ? defaultIncomeCategory : defaultExpenseCategory });
              }}
            >
              <option value="in">In</option>
              <option value="out">Out</option>
            </select>
          </Field>
          <Field label={`Amount (${currency})`}>
            <input inputMode="decimal" aria-label="Linked amount" value={entry.amount} placeholder="0.00" onChange={(e) => setEntry({ ...entry, amount: e.target.value })} />
          </Field>
          <Field label="Date">
            <input type="date" value={entry.occurredOn} onChange={(e) => setEntry({ ...entry, occurredOn: e.target.value })} />
          </Field>
          <Field label="Category">
            <CategorySelect categories={cats} value={entry.categoryId} direction={entry.direction} onChange={(v) => setEntry({ ...entry, categoryId: v })} aria-label="Linked category" />
          </Field>
          <Field label="Account">
            <select value={entry.accountId} onChange={(e) => setEntry({ ...entry, accountId: e.target.value })}>
              <option value="">No account</option>
              {accounts
                .filter((a) => !a.archived)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Description">
            <input value={entry.description} placeholder={`${name} ${entry.direction === "in" ? "income" : "cost"}`} onChange={(e) => setEntry({ ...entry, description: e.target.value })} />
          </Field>
        </div>
        <div className="row" style={{ marginTop: "0.5rem" }}>
          <button onClick={record}>Add to Money</button>
        </div>
      </details>
      <details>
        <summary>Link a transaction that is already in Money</summary>
        <div className="row">
          <input className="grow" aria-label="Search transactions" placeholder="Search description or category" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="row" style={{ marginTop: "0.4rem" }}>
          <select className="grow" aria-label="Transaction to link" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{candidates.length ? "Choose an unlinked transaction…" : "No unlinked transactions match"}</option>
            {candidates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.occurredOn} · {t.description} · {t.direction === "in" ? "+" : "−"}
                {formatMoney(t.amountCents, t.currency)}
              </option>
            ))}
          </select>
          <button disabled={!pick} onClick={() => link(pick, true)}>
            Link
          </button>
        </div>
      </details>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------- files (contracts, artwork, masters paperwork) ----------

export function FilesSection({ recordType, recordId, title, help }: { recordType: "agreement" | "release" | "product"; recordId: string; title: string; help: string }) {
  const [files, setFiles] = useState<Attachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => money.listAttachments(recordType, recordId).then(setFiles), [recordType, recordId]);
  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  async function add() {
    setError(null);
    const picked = await openDialog({ multiple: true, filters: [{ name: "Documents and images", extensions: ["pdf", "png", "jpg", "jpeg", "heic", "doc", "docx", "txt", "wav", "mp3"] }] });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    try {
      for (const p of paths) await money.addAttachment(recordType, recordId, await api.attachFile(p, `${recordType}s`));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="drawer-section">
      <h3>{title}</h3>
      <p className="muted small">{help}</p>
      {files.length > 0 && (
        <ul className="plain-list">
          {files.map((f) => (
            <li key={f.id} className="row">
              <button className="link" onClick={() => api.openAttachment(f.storedPath).catch((e) => setError(errorMessage(e)))}>
                {f.fileName}
              </button>
              <button
                className="link"
                onClick={async () => {
                  if (await ask(`Remove ${f.fileName} from this record?`, { title: "Remove file", kind: "warning" })) {
                    await money.removeAttachment(f.id);
                    load();
                  }
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <button onClick={add}>Attach files…</button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------- splits ----------

export function SplitBadge({ list }: { list: readonly { shareType: ShareType; percentage: number; partyName: string }[] }) {
  const totals = splitTotals(list);
  if (totals.length === 0) return <span className="pill">No splits</span>;
  const bad = totals.filter((t) => t.state !== "complete");
  if (bad.length === 0) return <span className="status status-paid">Splits 100%</span>;
  return (
    <span className="status status-overdue" title={bad.map((t) => `${shareTypeLabels[t.shareType]}: ${t.total}%`).join(", ")}>
      Splits {bad.map((t) => `${t.total}%`).join(" / ")}
    </span>
  );
}

/** Edits the splits of one track or one agreement. */
export function SplitsEditor({
  owner,
  list,
  refs,
  onChanged,
  defaultCurrency = "USD",
}: {
  owner: { trackId: string } | { agreementId: string };
  list: Split[];
  refs: Pick<CatalogRefs, "contacts" | "organizations">;
  onChanged: () => void;
  defaultCurrency?: string;
}) {
  const blank = { partyName: "", role: "writer" as SplitRole, shareType: "publishing" as ShareType, percentage: "", pro: "", ipi: "" };
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [payout, setPayout] = useState("");
  const [error, setError] = useState<string | null>(null);
  const totals = splitTotals(list);
  const payoutCents = parseMoney(payout);

  function edit(s: Split) {
    setEditing(s.id);
    setForm({ partyName: s.partyName, role: s.role, shareType: s.shareType, percentage: String(s.percentage), pro: s.pro ?? "", ipi: s.ipi ?? "" });
  }

  async function saveSplit() {
    setError(null);
    const pct = Number(form.percentage.replace("%", "").trim());
    if (!form.partyName.trim()) return setError("Enter who owns the share.");
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return setError("Share: enter a percentage above 0 and up to 100, such as 50 or 33.33.");
    const contact = refs.contacts.find((c) => c.name.toLowerCase() === form.partyName.trim().toLowerCase());
    const org = contact ? undefined : refs.organizations.find((o) => o.name.toLowerCase() === form.partyName.trim().toLowerCase());
    try {
      await cat.saveSplit(editing, {
        trackId: "trackId" in owner ? owner.trackId : null,
        agreementId: "agreementId" in owner ? owner.agreementId : null,
        contactId: contact?.id ?? null,
        organizationId: org?.id ?? null,
        partyName: form.partyName.trim(),
        role: form.role,
        shareType: form.shareType,
        percentage: Math.round(pct * 100) / 100,
        pro: orNull(form.pro),
        ipi: orNull(form.ipi),
        signedOn: editing ? (list.find((s) => s.id === editing)?.signedOn ?? null) : null,
      });
      setForm({ ...blank, role: form.role, shareType: form.shareType });
      setEditing(null);
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function toggleSigned(s: Split) {
    await cat.saveSplit(s.id, { ...s, signedOn: s.signedOn ? null : today() });
    onChanged();
  }

  const listId = `parties-${"trackId" in owner ? owner.trackId : owner.agreementId}`;
  return (
    <div className="splits">
      {totals.length > 0 && (
        <p className="small">
          {totals.map((t) => (
            <span key={t.shareType} className={t.state === "complete" ? "notice" : "warn-text"} style={{ marginRight: "1rem" }}>
              {shareTypeLabels[t.shareType]}: {t.total}%{t.state === "under" ? ` (${Math.round((100 - t.total) * 100) / 100}% unassigned)` : t.state === "over" ? " (over 100%)" : ""}
            </span>
          ))}
        </p>
      )}
      {list.length > 0 && (
        <table className="compact">
          <thead>
            <tr>
              <th>Party</th>
              <th>Role</th>
              <th>Share</th>
              <th className="num">%</th>
              {payoutCents ? <th className="num">Payout</th> : null}
              <th>Signed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(["publishing", "master"] as const).flatMap((type) => {
              const group = list.filter((s) => s.shareType === type);
              const pay = payoutCents ? new Map(divideAmount(payoutCents, group).map((x) => [x.split.id, x.cents])) : null;
              return group.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.partyName}
                    {(s.pro || s.ipi) && <div className="small muted">{[s.pro, s.ipi && `IPI ${s.ipi}`].filter(Boolean).join(" · ")}</div>}
                  </td>
                  <td>{splitRoleLabels[s.role]}</td>
                  <td className="small muted">{type === "publishing" ? "Publishing" : "Master"}</td>
                  <td className="num">{s.percentage}%</td>
                  {pay ? <td className="num">{formatMoney(pay.get(s.id) ?? 0, defaultCurrency)}</td> : null}
                  <td>
                    <label className="check small">
                      <input type="checkbox" checked={!!s.signedOn} onChange={() => toggleSigned(s)} aria-label={`${s.partyName} signed`} />
                      {s.signedOn ?? ""}
                    </label>
                  </td>
                  <td className="row">
                    <button className="link" onClick={() => edit(s)}>
                      Edit
                    </button>
                    <button
                      className="link"
                      onClick={async () => {
                        await cat.deleteSplit(s.id);
                        onChanged();
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      )}
      <div className="grid-form">
        <Field label="Party">
          <input list={listId} aria-label="Split party" value={form.partyName} placeholder="Name (contact or organization)" onChange={(e) => setForm({ ...form, partyName: e.target.value })} />
          <datalist id={listId}>
            {refs.contacts.map((c) => (
              <option key={c.id} value={c.name} />
            ))}
            {refs.organizations
              .filter((o) => o.type === "publisher" || o.type === "label" || o.type === "pro")
              .map((o) => (
                <option key={o.id} value={o.name} />
              ))}
          </datalist>
        </Field>
        <Field label="Role">
          <select aria-label="Split role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as SplitRole, shareType: defaultShareType(e.target.value as SplitRole) })}>
            {splitRoles.map((r) => (
              <option key={r} value={r}>
                {splitRoleLabels[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Share of">
          <select aria-label="Share type" value={form.shareType} onChange={(e) => setForm({ ...form, shareType: e.target.value as ShareType })}>
            {shareTypes.map((t) => (
              <option key={t} value={t}>
                {shareTypeLabels[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Percent">
          <input inputMode="decimal" aria-label="Split percent" value={form.percentage} placeholder="50" onChange={(e) => setForm({ ...form, percentage: e.target.value })} />
        </Field>
        <Field label="PRO">
          <input value={form.pro} placeholder="ASCAP, BMI, PRS…" onChange={(e) => setForm({ ...form, pro: e.target.value })} />
        </Field>
        <Field label="IPI / CAE">
          <input value={form.ipi} onChange={(e) => setForm({ ...form, ipi: e.target.value })} />
        </Field>
      </div>
      <div className="row" style={{ marginTop: "0.4rem" }}>
        <button onClick={saveSplit}>{editing ? "Save split" : "Add split"}</button>
        {editing && (
          <button
            onClick={() => {
              setEditing(null);
              setForm(blank);
            }}
          >
            Cancel
          </button>
        )}
        {list.length > 0 && (
          <label className="inline small muted">
            Divide a payment of
            <input inputMode="decimal" aria-label="Payment to divide" style={{ width: "7rem" }} value={payout} placeholder="0.00" onChange={(e) => setPayout(e.target.value)} />
          </label>
        )}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export type { CatalogLink } from "../../data/catalogRepo";
