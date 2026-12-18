import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { accountKinds, label, type Account, type AccountKind, type Category, type CategoryKind, type CategoryRule, type Transaction } from "../../db/schema";
import * as money from "../../data/moneyRepo";
import { errorMessage } from "../../api";
import { accountBalance, centsToPlain, currencies, parseMoney, taxCategories, taxLabel } from "../../lib/money";
import { Field, orNull } from "../common";
import { CategorySelect, Money, useMoneyRefs, type MoneyRefs } from "./common";

const kindLabel: Record<AccountKind, string> = { bank: "Bank account", card: "Credit card", stripe: "Stripe", paypal: "PayPal", cash: "Cash", other: "Other" };

export function MoneySetupPage() {
  const refs = useMoneyRefs();
  const [txns, setTxns] = useState<Transaction[]>([]);
  useEffect(() => {
    money.listTransactions().then(setTxns).catch(() => {});
  }, [refs?.accounts]);
  if (!refs) return <div className="page muted">Loading…</div>;
  return (
    <div className="page wide-page">
      <h1>Money setup</h1>
      <Accounts refs={refs} txns={txns} />
      <Categories refs={refs} />
      <Rules refs={refs} />
    </div>
  );
}

// ---------- accounts ----------

function Accounts({ refs, txns }: { refs: MoneyRefs; txns: Transaction[] }) {
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const [f, setF] = useState({ name: "", kind: "bank" as AccountKind, currency: "USD", opening: "", openingDate: "", notes: "", archived: false });
  const [error, setError] = useState<string | null>(null);

  function edit(a: Account | "new") {
    setError(null);
    setEditing(a);
    setF(
      a === "new"
        ? { name: "", kind: "bank", currency: "USD", opening: "", openingDate: "", notes: "", archived: false }
        : { name: a.name, kind: a.kind, currency: a.currency, opening: centsToPlain(a.openingBalanceCents), openingDate: a.openingDate ?? "", notes: a.notes ?? "", archived: a.archived },
    );
  }

  async function save() {
    const opening = f.opening.trim() ? parseMoney(f.opening) : 0;
    if (!f.name.trim()) return setError("Give the account a name, for example Band checking.");
    if (opening === null) return setError("Opening balance should be a number, for example 1,250.00 (negative for a card balance you owe).");
    try {
      await money.saveAccount(editing === "new" ? null : (editing as Account).id, {
        name: f.name.trim(),
        kind: f.kind,
        currency: f.currency,
        openingBalanceCents: opening,
        openingDate: orNull(f.openingDate),
        notes: orNull(f.notes),
        archived: f.archived,
      });
      setEditing(null);
      refs.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove(a: Account) {
    if (!(await ask(`Delete the account "${a.name}"?`, { title: "Delete account", kind: "warning" }))) return;
    try {
      await money.deleteAccount(a.id);
      setEditing(null);
      refs.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section className="card">
      <div className="row">
        <h2 style={{ margin: 0 }}>Accounts</h2>
        <button style={{ marginLeft: "auto" }} onClick={() => edit("new")}>
          Add account
        </button>
      </div>
      <p className="muted small">Where money sits: bank accounts, cards, Stripe and PayPal balances, cash. The opening balance is the balance on the day you start tracking.</p>
      <table className="clickable">
        <thead>
          <tr>
            <th>Name</th>
            <th>Type</th>
            <th>Currency</th>
            <th className="num">Balance in the app</th>
          </tr>
        </thead>
        <tbody>
          {refs.accounts.map((a) => (
            <tr key={a.id} onClick={() => edit(a)} className={a.archived ? "muted" : ""}>
              <td>
                {a.name}
                {a.archived && <span className="pill">archived</span>}
              </td>
              <td>{kindLabel[a.kind]}</td>
              <td>{a.currency}</td>
              <td className="num">
                <Money cents={accountBalance(a.openingBalanceCents, txns.filter((t) => t.accountId === a.id))} currency={a.currency} />
              </td>
            </tr>
          ))}
          {refs.accounts.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">
                No accounts yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {editing && (
        <div className="drawer-section grid-form">
          <Field label="Name">
            <input value={f.name} autoFocus onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Type">
            <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as AccountKind })}>
              {accountKinds.map((k) => (
                <option key={k} value={k}>
                  {kindLabel[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Currency">
            <select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
              {[...new Set([f.currency, ...currencies])].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Opening balance">
            <input inputMode="decimal" value={f.opening} placeholder="0.00" onChange={(e) => setF({ ...f, opening: e.target.value })} />
          </Field>
          <Field label="Opening balance date">
            <input type="date" value={f.openingDate} onChange={(e) => setF({ ...f, openingDate: e.target.value })} />
          </Field>
          <Field label="Notes" wide>
            <input value={f.notes} placeholder="e.g. last 4 digits" onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </Field>
          {editing !== "new" && (
            <label className="check">
              <input type="checkbox" checked={f.archived} onChange={(e) => setF({ ...f, archived: e.target.checked })} />
              Archived (closed account)
            </label>
          )}
          <div className="row wide">
            <button className="primary" onClick={save}>
              Save
            </button>
            <button onClick={() => setEditing(null)}>Cancel</button>
            {editing !== "new" && (
              <button className="danger" onClick={() => remove(editing)}>
                Delete
              </button>
            )}
          </div>
          {error && <p className="error wide">{error}</p>}
        </div>
      )}
    </section>
  );
}

// ---------- categories ----------

function Categories({ refs }: { refs: MoneyRefs }) {
  const [editing, setEditing] = useState<Category | "new" | null>(null);
  const [f, setF] = useState({ name: "", kind: "expense" as CategoryKind, taxCategory: "" });
  const [error, setError] = useState<string | null>(null);
  const active = refs.categories.filter((c) => !c.deletedAt);

  function edit(c: Category | "new") {
    setError(null);
    setEditing(c);
    setF(c === "new" ? { name: "", kind: "expense", taxCategory: "" } : { name: c.name, kind: c.kind, taxCategory: c.taxCategory ?? "" });
  }

  async function save() {
    if (!f.name.trim()) return setError("Enter a name.");
    try {
      await money.saveCategory(editing === "new" ? null : (editing as Category).id, { name: f.name.trim(), kind: f.kind, taxCategory: orNull(f.taxCategory) });
      setEditing(null);
      refs.reload();
    } catch (e) {
      setError(/UNIQUE/i.test(errorMessage(e)) ? "There is already a category with that name." : errorMessage(e));
    }
  }

  async function remove(c: Category) {
    if (!(await ask(`Delete the category "${c.name}"? Transactions keep it (shown as deleted) and rules that use it are removed.`, { title: "Delete category", kind: "warning" })))
      return;
    await money.deleteCategory(c.id);
    setEditing(null);
    refs.reload();
  }

  return (
    <section className="card">
      <div className="row">
        <h2 style={{ margin: 0 }}>Categories</h2>
        <button style={{ marginLeft: "auto" }} onClick={() => edit("new")}>
          Add category
        </button>
      </div>
      <p className="muted small">
        Tax lines follow US Schedule C; check them with your accountant. Transfers (moving money between your own accounts, owner draws) are not income or
        expenses.
      </p>
      {editing && (
        <div className="drawer-section grid-form">
          <Field label="Name">
            <input value={f.name} autoFocus onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Kind">
            <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CategoryKind })}>
              <option value="income">Income</option>
              <option value="expense">Expense</option>
              <option value="transfer">Transfer</option>
            </select>
          </Field>
          <Field label="Tax line">
            <select value={f.taxCategory} onChange={(e) => setF({ ...f, taxCategory: e.target.value })}>
              <option value="">None</option>
              {taxCategories.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="row wide">
            <button className="primary" onClick={save}>
              Save
            </button>
            <button onClick={() => setEditing(null)}>Cancel</button>
            {editing !== "new" && (
              <button className="danger" onClick={() => remove(editing)}>
                Delete
              </button>
            )}
          </div>
          {error && <p className="error wide">{error}</p>}
        </div>
      )}
      <div className="three-col">
        {(["income", "expense", "transfer"] as const).map((k) => (
          <div key={k}>
            <h3>{k === "income" ? "Income" : k === "expense" ? "Expenses" : "Transfers"}</h3>
            <ul className="plain-list">
              {active
                .filter((c) => c.kind === k)
                .map((c) => (
                  <li key={c.id}>
                    <button className="link" onClick={() => edit(c)}>
                      {c.name}
                    </button>{" "}
                    <span className="muted small">{taxLabel(c.taxCategory)}</span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------- rules ----------

function Rules({ refs }: { refs: MoneyRefs }) {
  const [rules, setRules] = useState<CategoryRule[]>([]);
  const [f, setF] = useState({ matchText: "", direction: "" as "" | "in" | "out", categoryId: null as string | null, organizationId: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => money.listRules().then(setRules);
  useEffect(() => {
    load();
  }, []);
  const cat = new Map(refs.categories.map((c) => [c.id, c.name]));
  const org = new Map(refs.organizations.map((o) => [o.id, o.name]));

  async function add() {
    if (!f.matchText.trim() || !f.categoryId) return setMsg("Enter the text to look for and pick a category.");
    const direction = f.direction || null;
    await money.saveRule(null, { matchText: f.matchText.trim(), direction, categoryId: f.categoryId, organizationId: orNull(f.organizationId), priority: 100 });
    const n = await money.applyRuleToUncategorized(f.matchText.trim(), direction, f.categoryId, orNull(f.organizationId));
    setMsg(`Rule added. It filed ${n} uncategorized transaction${n === 1 ? "" : "s"}.`);
    setF({ matchText: "", direction: "", categoryId: null, organizationId: "" });
    load();
  }

  return (
    <section className="card">
      <h2>Auto-categorize rules</h2>
      <p className="muted small">When a description contains the text, the category (and payer) is filled in on import and when adding by hand. The longest match wins.</p>
      <table>
        <thead>
          <tr>
            <th>Description contains</th>
            <th>Money</th>
            <th>Category</th>
            <th>Payer or payee</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id}>
              <td className="mono">{r.matchText}</td>
              <td>{r.direction ? label(r.direction) : "either"}</td>
              <td>{cat.get(r.categoryId)}</td>
              <td>{r.organizationId ? org.get(r.organizationId) : ""}</td>
              <td>
                <button
                  className="link"
                  onClick={async () => {
                    await money.deleteRule(r.id);
                    load();
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
          <tr>
            <td>
              <input value={f.matchText} placeholder="e.g. DISTROKID" aria-label="Description contains" onChange={(e) => setF({ ...f, matchText: e.target.value })} />
            </td>
            <td>
              <select value={f.direction} aria-label="Money in or out" onChange={(e) => setF({ ...f, direction: e.target.value as "" | "in" | "out" })}>
                <option value="">either</option>
                <option value="in">in</option>
                <option value="out">out</option>
              </select>
            </td>
            <td>
              <CategorySelect categories={refs.categories} value={f.categoryId} emptyLabel="Choose…" onChange={(id) => setF({ ...f, categoryId: id })} aria-label="Rule category" />
            </td>
            <td>
              <select value={f.organizationId} aria-label="Rule payer" onChange={(e) => setF({ ...f, organizationId: e.target.value })}>
                <option value="">None</option>
                {refs.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </td>
            <td>
              <button onClick={add}>Add rule</button>
            </td>
          </tr>
        </tbody>
      </table>
      {msg && <p className="notice small">{msg}</p>}
    </section>
  );
}
