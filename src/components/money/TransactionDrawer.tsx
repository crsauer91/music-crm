import { useEffect, useMemo, useState } from "react";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import type { Attachment, Contact, Transaction } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { getContact, listContacts } from "../../data/repo";
import { api, errorMessage } from "../../api";
import { centsToPlain, currencies, matchRule, parseMoney, royaltyStatus, taxCategories, type RuleLike } from "../../lib/money";
import { Field, orNull, today } from "../common";
import { CategorySelect, Money, type MoneyRefs } from "./common";
import { listGigs } from "../../data/liveRepo";
import { listAgreements, listProducts, listReleases } from "../../data/catalogRepo";
import { daysBetween } from "../../lib/live";
import { gigLabel } from "../live/common";

interface Form {
  occurredOn: string;
  direction: "in" | "out";
  amount: string;
  currency: string;
  accountId: string;
  description: string;
  categoryId: string | null;
  taxCategory: string;
  organizationId: string;
  contactName: string;
  sourcePlatform: string;
  royaltyExpectationId: string;
  /** "gig:<id>", "release:<id>", "product:<id>", "agreement:<id>" or "". */
  link: string;
  cleared: boolean;
  notes: string;
}

const blank = (accountId: string | null, currency: string): Form => ({
  occurredOn: today(),
  direction: "out",
  amount: "",
  currency,
  accountId: accountId ?? "",
  description: "",
  categoryId: null,
  taxCategory: "",
  organizationId: "",
  contactName: "",
  sourcePlatform: "",
  royaltyExpectationId: "",
  link: "",
  cleared: false,
  notes: "",
});

export function TransactionDrawer({
  id,
  refs,
  defaultAccountId,
  onClose,
  onSaved,
  onDeleted,
}: {
  id: string | null;
  refs: MoneyRefs;
  defaultAccountId: string | null;
  onClose: () => void;
  onSaved: (id: string) => void;
  onDeleted: () => void;
}) {
  const defaultCurrency = refs.accounts.find((a) => a.id === defaultAccountId)?.currency ?? "USD";
  const [txn, setTxn] = useState<Transaction | null>(null);
  const [form, setForm] = useState<Form>(() => blank(defaultAccountId, defaultCurrency));
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [royalties, setRoyalties] = useState<money.RoyaltyRow[]>([]);
  const [rules, setRules] = useState<RuleLike[]>([]);
  const [gigOptions, setGigOptions] = useState<{ id: string; label: string; playOn: string }[]>([]);
  const [catalogOptions, setCatalogOptions] = useState<{ group: string; type: "release" | "product" | "agreement"; items: { id: string; label: string }[] }[]>([]);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ruleText, setRuleText] = useState("");
  const [categoryTouched, setCategoryTouched] = useState(false);

  useEffect(() => {
    Promise.all([listContacts(), money.listRoyalties(), money.listRules(), listGigs()]).then(([c, r, ru, gs]) => {
      setContacts(c);
      setRoyalties(r);
      setRules(ru);
      setGigOptions(gs.filter((g) => g.status !== "cancelled").map((g) => ({ id: g.id, playOn: g.playOn, label: `${g.playOn} · ${gigLabel(g, refs.organizations)}` })));
    });
    Promise.all([listReleases(), listProducts(), listAgreements()]).then(([rs, ps, as]) =>
      setCatalogOptions([
        { group: "Releases", type: "release", items: rs.map((r) => ({ id: r.id, label: `${r.title}${r.releaseOn ? ` (${r.releaseOn.slice(0, 4)})` : ""}` })) },
        { group: "Merch", type: "product", items: ps.map((p) => ({ id: p.id, label: `${p.name}${p.variant ? ` (${p.variant})` : ""}` })) },
        { group: "Agreements", type: "agreement", items: as.map((a) => ({ id: a.id, label: a.title })) },
      ]),
    );
    if (!id) return;
    (async () => {
      const t = await money.getTransaction(id);
      if (!t) return;
      setTxn(t);
      const contactName = t.contactId ? ((await getContact(t.contactId))?.name ?? "") : "";
      setForm({
        occurredOn: t.occurredOn,
        direction: t.direction,
        amount: centsToPlain(t.amountCents),
        currency: t.currency,
        accountId: t.accountId ?? "",
        description: t.description,
        categoryId: t.categoryId,
        taxCategory: t.taxCategory ?? "",
        organizationId: t.organizationId ?? "",
        contactName,
        sourcePlatform: t.sourcePlatform ?? "",
        royaltyExpectationId: t.royaltyExpectationId ?? "",
        link: t.linkType && t.linkId ? `${t.linkType}:${t.linkId}` : "",
        cleared: t.cleared,
        notes: t.notes ?? "",
      });
      setRuleText(t.description);
      setFiles(await money.listAttachments("transaction", t.id));
    })().catch((e) => setError(errorMessage(e)));
  }, [id]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const category = refs.categories.find((c) => c.id === form.categoryId);
  const locked = !!txn?.reconciliationId;

  // Suggest a category from the rules while typing a new transaction.
  const suggestion = useMemo(() => (form.description ? matchRule(form.description, form.direction, rules) : null), [form.description, form.direction, rules]);
  useEffect(() => {
    if (!id && !categoryTouched && suggestion) {
      setForm((f) => ({ ...f, categoryId: suggestion.categoryId, organizationId: f.organizationId || suggestion.organizationId || "" }));
    }
  }, [suggestion, id, categoryTouched]);

  const openRoyalties = royalties.filter((r) => r.id === form.royaltyExpectationId || royaltyStatus(r.expectedCents, r.receivedCents, r.dueOn, today()) !== "paid");

  async function save() {
    setError(null);
    setNotice(null);
    const cents = parseMoney(form.amount);
    if (cents === null || cents === 0) return setError("Enter an amount, for example 42.10.");
    if (!form.description.trim()) return setError("Enter a description.");
    if (!form.occurredOn) return setError("Enter a date.");
    // A negative amount typed by hand flips the direction.
    const { amountCents, direction } = cents < 0 ? { amountCents: -cents, direction: form.direction === "in" ? "out" : "in" as const } : { amountCents: cents, direction: form.direction };
    const contact = form.contactName.trim() ? contacts.find((c) => c.name.toLowerCase() === form.contactName.trim().toLowerCase()) : undefined;
    if (form.contactName.trim() && !contact) return setError(`No contact called "${form.contactName}". Pick one from the list or leave it blank.`);
    try {
      const saved = await money.saveTransaction(id, {
        occurredOn: form.occurredOn,
        direction: direction as "in" | "out",
        amountCents,
        currency: form.currency,
        accountId: orNull(form.accountId),
        description: form.description.trim(),
        categoryId: form.categoryId,
        taxCategory: orNull(form.taxCategory),
        organizationId: orNull(form.organizationId),
        contactId: contact?.id ?? null,
        sourcePlatform: orNull(form.sourcePlatform) ?? (id ? null : "Manual entry"),
        royaltyExpectationId: orNull(form.royaltyExpectationId),
        cleared: form.cleared,
        notes: orNull(form.notes),
        ...(form.link ? { linkType: form.link.split(":")[0] as "gig" | "release" | "product" | "agreement", linkId: form.link.slice(form.link.indexOf(":") + 1) } : { linkType: null, linkId: null }),
        externalId: txn?.externalId ?? null,
      });
      onSaved(saved);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!txn) return;
    const ok = await ask(
      `Delete "${txn.description}"?${locked ? "\n\nIt is reconciled, so the account will no longer match that bank statement." : ""}`,
      { title: "Delete transaction", kind: "warning" },
    );
    if (!ok) return;
    await money.deleteTransactions([txn.id]);
    onDeleted();
  }

  async function attach() {
    if (!id) return;
    setError(null);
    const picked = await openDialog({
      multiple: true,
      directory: false,
      filters: [{ name: "Receipts", extensions: ["pdf", "jpg", "jpeg", "png", "heic", "webp", "gif", "tif", "tiff"] }],
    });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    try {
      for (const p of paths) {
        const stored = await api.attachFile(p, "receipts");
        await money.addAttachment("transaction", id, stored);
      }
      setFiles(await money.listAttachments("transaction", id));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function makeRule() {
    if (!form.categoryId || !ruleText.trim()) return;
    await money.saveRule(null, { matchText: ruleText.trim(), direction: form.direction, categoryId: form.categoryId, organizationId: orNull(form.organizationId), priority: 100 });
    const n = await money.applyRuleToUncategorized(ruleText.trim(), form.direction, form.categoryId, orNull(form.organizationId));
    setRules(await money.listRules());
    setNotice(`Rule saved. It also filed ${n} uncategorized transaction${n === 1 ? "" : "s"} and will apply to future imports.`);
  }

  return (
    <aside className="drawer" aria-label="Transaction">
      <div className="drawer-head">
        <h2>{id ? "Transaction" : "New transaction"}</h2>
        {txn?.sourcePlatform && <span className="pill">{txn.sourcePlatform}</span>}
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      {locked && <p className="notice small">🔒 Reconciled with a bank statement. Changing the amount or date will make that statement stop matching.</p>}
      <div className="grid-form">
        <Field label="Money">
          <select value={form.direction} onChange={(e) => set("direction", e.target.value as "in" | "out")}>
            <option value="in">In (income, refund)</option>
            <option value="out">Out (expense, payout)</option>
          </select>
        </Field>
        <Field label="Amount">
          <input inputMode="decimal" value={form.amount} placeholder="0.00" onChange={(e) => set("amount", e.target.value)} autoFocus={!id} />
        </Field>
        <Field label="Currency">
          <select value={form.currency} onChange={(e) => set("currency", e.target.value)}>
            {[...new Set([form.currency, ...currencies])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Date">
          <input type="date" value={form.occurredOn} onChange={(e) => set("occurredOn", e.target.value)} />
        </Field>
        <Field label="Description" wide>
          <input value={form.description} placeholder="e.g. Mohawk gig fee, Shell fuel" onChange={(e) => set("description", e.target.value)} />
        </Field>
        <Field label="Category">
          <CategorySelect
            categories={refs.categories}
            value={form.categoryId}
            direction={form.direction}
            onChange={(v) => {
              setCategoryTouched(true);
              set("categoryId", v);
            }}
          />
        </Field>
        <Field label={`Tax line${category?.taxCategory ? " (blank = category's)" : ""}`}>
          <select value={form.taxCategory} onChange={(e) => set("taxCategory", e.target.value)}>
            <option value="">{category?.taxCategory ? `Use category: ${taxCategories.find((t) => t.id === category.taxCategory)?.label}` : "None"}</option>
            {taxCategories.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Account">
          <select value={form.accountId} onChange={(e) => set("accountId", e.target.value)}>
            <option value="">No account</option>
            {refs.accounts
              .filter((a) => !a.archived || a.id === form.accountId)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Payer or payee (organization)">
          <select value={form.organizationId} onChange={(e) => set("organizationId", e.target.value)}>
            <option value="">None</option>
            {refs.organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Payer or payee (person)">
          <input list="txn-contacts" value={form.contactName} placeholder="Start typing a name" onChange={(e) => set("contactName", e.target.value)} />
          <datalist id="txn-contacts">
            {contacts.map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Source">
          <input value={form.sourcePlatform} placeholder="e.g. Bandcamp, Venmo, cash" onChange={(e) => set("sourcePlatform", e.target.value)} />
        </Field>
        {form.direction === "in" && (
          <Field label="Pays royalty expectation" wide>
            <select value={form.royaltyExpectationId} onChange={(e) => set("royaltyExpectationId", e.target.value)}>
              <option value="">None</option>
              {openRoyalties.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.payerName}, {r.periodLabel}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Linked to (gig, release, merch or agreement)" wide>
          <select aria-label="Linked to" value={form.link} onChange={(e) => set("link", e.target.value)}>
            <option value="">Not linked</option>
            <optgroup label="Gigs (nearest first)">
              {[...gigOptions]
                // Shows nearest the transaction date first.
                .sort((a, b) => Math.abs(daysBetween(form.occurredOn || a.playOn, a.playOn)) - Math.abs(daysBetween(form.occurredOn || b.playOn, b.playOn)))
                .map((g) => (
                  <option key={g.id} value={`gig:${g.id}`}>
                    {g.label}
                  </option>
                ))}
            </optgroup>
            {catalogOptions
              .filter((o) => o.items.length > 0)
              .map((o) => (
                <optgroup key={o.type} label={o.group}>
                  {o.items.map((i) => (
                    <option key={i.id} value={`${o.type}:${i.id}`}>
                      {i.label}
                    </option>
                  ))}
                </optgroup>
              ))}
          </select>
        </Field>
        <Field label="Notes" wide>
          <textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={form.cleared} disabled={locked} onChange={(e) => set("cleared", e.target.checked)} />
          Cleared (appears on a bank statement)
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {id ? "Save" : "Add"}
        </button>
        {txn && (
          <button className="danger" onClick={remove}>
            Delete
          </button>
        )}
        {!id && suggestion && !categoryTouched && <span className="muted small">Category filled in by a rule.</span>}
      </div>

      {id && (
        <div className="drawer-section">
          <h3>Receipts</h3>
          {files.length === 0 && <p className="muted small">No receipt yet. Attach a PDF or a photo; it's stored with your data and included in backups.</p>}
          <ul className="timeline">
            {files.map((f) => (
              <li key={f.id}>
                <span>📎</span>
                <button className="link" onClick={() => api.openAttachment(f.storedPath).catch((e) => setError(errorMessage(e)))}>
                  {f.fileName}
                </button>
                <span className="muted small">{Math.max(1, Math.round(f.sizeBytes / 1024))} KB</span>
                <button
                  className="link"
                  style={{ marginLeft: "auto" }}
                  onClick={async () => {
                    await money.removeAttachment(f.id);
                    setFiles(await money.listAttachments("transaction", id));
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <button onClick={attach}>Attach receipt…</button>
        </div>
      )}

      {id && form.categoryId && (
        <div className="drawer-section">
          <h3>Auto-categorize</h3>
          <p className="muted small">Always file transactions whose description contains this text under {category?.name}:</p>
          <div className="row">
            <input className="grow" value={ruleText} onChange={(e) => setRuleText(e.target.value)} />
            <button onClick={makeRule} disabled={!ruleText.trim()}>
              Save rule
            </button>
          </div>
        </div>
      )}

      {txn && (
        <div className="drawer-section small muted">
          <Money cents={txn.direction === "in" ? txn.amountCents : -txn.amountCents} currency={txn.currency} signed colored />
          {txn.externalId && <> · ID {txn.externalId}</>} · Added {new Date(txn.createdAt).toLocaleDateString()}
        </div>
      )}
    </aside>
  );
}
