import { useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { locationKinds, productKinds, type LocationKind, type ProductKind } from "../../db/schema";
import * as cat from "../../data/catalogRepo";
import * as money from "../../data/moneyRepo";
import { errorMessage } from "../../api";
import { emptyStock, locationKindLabels, lowStock, moveReasonLabels, productKindLabels, stockLevels, unitMargin } from "../../lib/catalog";
import { formatDay } from "../../lib/live";
import { centsToPlain, currencies, formatMoney, parseMoney } from "../../lib/money";
import { Field, orNull, today } from "../common";
import { Money } from "../money/common";
import { gigLabel } from "../live/common";
import { LinkedMoneySection, moneyFor, productLabel, useCatalogRefs, type CatalogRefs } from "./common";

export function MerchPage({ focus, onFocusUsed, onImport, onOpenRelease }: { focus?: string | null; onFocusUsed?: () => void; onImport: () => void; onOpenRelease: (id: string) => void }) {
  const refs = useCatalogRefs();
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  useEffect(() => {
    if (focus) {
      setOpen(focus);
      onFocusUsed?.();
    }
  }, [focus, onFocusUsed]);

  const levels = useMemo(() => stockLevels(refs?.moves ?? []), [refs?.moves]);
  const low = useMemo(() => (refs ? lowStock(refs.products, levels) : []), [refs, levels]);

  if (!refs) return <div className="page">Loading…</div>;
  const product = open && open !== "new" ? refs.products.find((p) => p.id === open) : undefined;
  const shown = refs.products.filter((p) => showInactive || p.active);
  // Locations that hold stock, plus home and online so the table keeps its shape.
  const cols = refs.locations.filter((l) => l.kind === "home" || l.kind === "online" || [...levels.values()].some((s) => (s.byLocation.get(l.id) ?? 0) !== 0));
  const totalUnits = shown.reduce((s, p) => s + (p.trackStock ? (levels.get(p.id)?.total ?? 0) : 0), 0);
  const stockValue = shown.reduce((s, p) => s + (p.trackStock ? Math.max(0, levels.get(p.id)?.total ?? 0) * (p.costCents ?? 0) : 0), 0);

  return (
    <div className="with-drawer">
      <div className="page wide-page">
        <div className="page-head">
          <h1>Merch</h1>
          <div className="row">
            <button onClick={onImport}>Import Shopify or Bandcamp sales…</button>
            <button className="primary" onClick={() => setOpen("new")}>
              New product
            </button>
          </div>
        </div>
        {low.length > 0 && (
          <section className="card">
            <h3 style={{ marginTop: 0 }}>Running low</h3>
            <ul className="plain-list">
              {low.map(({ product: p, onHand }) => (
                <li key={p.id}>
                  <span className={onHand <= 0 ? "overdue" : "warn-text"}>{onHand <= 0 ? "Out of stock" : `${onHand} left`}</span>{" "}
                  <button className="link" onClick={() => setOpen(p.id)}>
                    {productLabel(p)}
                  </button>{" "}
                  <span className="small muted">reorder at {p.reorderThreshold}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="row totals">
          <span>{totalUnits} items in stock</span>
          {stockValue > 0 && (
            <span>
              Stock at cost <Money cents={stockValue} currency="USD" />
            </span>
          )}
          <label className="check">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show retired products
          </label>
        </div>
        <section className="card">
          {shown.length === 0 ? (
            <p className="muted">Add shirts, vinyl, CDs or posters with a SKU, cost, price and reorder level. Stock is kept per location (home, online store, consignment at a venue or shop), and every change is logged.</p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU</th>
                  <th className="num">Price</th>
                  {cols.map((l) => (
                    <th key={l.id} className="num">
                      {l.name}
                    </th>
                  ))}
                  <th className="num">On hand</th>
                  <th className="num">Sold</th>
                  <th className="num">Net</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => {
                  const s = levels.get(p.id) ?? emptyStock();
                  const isLow = p.trackStock && p.reorderThreshold !== null && s.total <= p.reorderThreshold;
                  return (
                    <tr key={p.id} className={`${open === p.id ? "selected" : ""} ${p.active ? "" : "muted"}`} onClick={() => setOpen(p.id)}>
                      <td>
                        {productLabel(p)} <span className="pill">{productKindLabels[p.kind]}</span>
                      </td>
                      <td className="mono small">{p.sku ?? ""}</td>
                      <td className="num">{p.priceCents !== null ? <Money cents={p.priceCents} currency={p.currency} /> : ""}</td>
                      {cols.map((l) => (
                        <td key={l.id} className="num">
                          {p.trackStock ? (s.byLocation.get(l.id) ?? 0) || "" : ""}
                        </td>
                      ))}
                      <td className={`num ${isLow ? "overdue" : ""}`}>{p.trackStock ? s.total : "n/a"}</td>
                      <td className="num">{s.unitsSold || ""}</td>
                      <td className="num">
                        <Money cents={moneyFor(refs, "product", p.id).netCents} currency={p.currency} colored />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        <Locations refs={refs} levels={levels} />
      </div>
      {open && (
        <ProductDrawer
          key={open}
          product={product ?? null}
          refs={refs}
          level={product ? (levels.get(product.id) ?? emptyStock()) : emptyStock()}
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

function Locations({ refs, levels }: { refs: CatalogRefs; levels: Map<string, ReturnType<typeof emptyStock>> }) {
  const [f, setF] = useState({ name: "", kind: "consignment" as LocationKind, organizationId: "" });
  const [error, setError] = useState<string | null>(null);
  const units = (id: string) => [...levels.values()].reduce((s, l) => s + (l.byLocation.get(id) ?? 0), 0);

  async function add() {
    setError(null);
    const org = refs.organizations.find((o) => o.id === f.organizationId);
    const name = f.name.trim() || org?.name || "";
    if (!name) return setError("Name the location, or pick the venue or shop.");
    await cat.saveLocation(null, { name, kind: f.kind, organizationId: orNull(f.organizationId) });
    setF({ name: "", kind: "consignment", organizationId: "" });
    refs.reload();
  }

  return (
    <section className="card">
      <h3 style={{ marginTop: 0 }}>Stock locations</h3>
      <ul className="timeline">
        {refs.locations.map((l) => (
          <li key={l.id}>
            <span>{l.name}</span>
            <span className="pill">{locationKindLabels[l.kind]}</span>
            <span className="small muted">{units(l.id)} items</span>
            {l.id !== "loc_home" && (
              <button
                className="link"
                onClick={async () => {
                  setError(null);
                  try {
                    await cat.deleteLocation(l.id);
                    refs.reload();
                  } catch (e) {
                    setError(errorMessage(e));
                  }
                }}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <select aria-label="Location kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LocationKind })}>
          {locationKinds.map((k) => (
            <option key={k} value={k}>
              {locationKindLabels[k]}
            </option>
          ))}
        </select>
        {f.kind === "consignment" && (
          <select aria-label="Venue or shop" value={f.organizationId} onChange={(e) => setF({ ...f, organizationId: e.target.value })}>
            <option value="">Venue or shop…</option>
            {refs.organizations
              .filter((o) => o.type === "venue" || o.type === "retailer")
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
        )}
        <input aria-label="Location name" value={f.name} placeholder="Name (e.g. Storage unit)" onChange={(e) => setF({ ...f, name: e.target.value })} />
        <button onClick={add}>Add location</button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

type Action = "restock" | "sale" | "transfer" | "count" | "out";

function ProductDrawer({
  product,
  refs,
  level,
  onClose,
  onChanged,
  onOpenRelease,
}: {
  product: cat.Product | null;
  refs: CatalogRefs;
  level: ReturnType<typeof emptyStock>;
  onClose: () => void;
  onChanged: (id: string | null) => void;
  onOpenRelease: (id: string) => void;
}) {
  const p = product;
  const [f, setF] = useState({
    name: p?.name ?? "",
    variant: p?.variant ?? "",
    sku: p?.sku ?? "",
    kind: (p?.kind ?? "apparel") as ProductKind,
    releaseId: p?.releaseId ?? "",
    cost: p?.costCents !== null && p?.costCents !== undefined ? centsToPlain(p.costCents) : "",
    price: p?.priceCents !== null && p?.priceCents !== undefined ? centsToPlain(p.priceCents) : "",
    currency: p?.currency ?? "USD",
    reorder: p?.reorderThreshold !== null && p?.reorderThreshold !== undefined ? String(p.reorderThreshold) : "",
    trackStock: p?.trackStock ?? true,
    active: p?.active ?? true,
    notes: p?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    setError(null);
    if (!f.name.trim()) return setError("Name the product.");
    const cost = f.cost.trim() ? parseMoney(f.cost) : null;
    const price = f.price.trim() ? parseMoney(f.price) : null;
    if ((f.cost.trim() && (cost === null || cost < 0)) || (f.price.trim() && (price === null || price < 0))) return setError("Cost and price: enter amounts such as 8.50 and 25.");
    const reorder = f.reorder.trim() ? Number(f.reorder) : null;
    if (reorder !== null && (!Number.isInteger(reorder) || reorder < 0)) return setError("Reorder level: a whole number, such as 5.");
    const sku = orNull(f.sku);
    if (sku && refs.products.some((x) => x.id !== p?.id && x.sku?.toLowerCase() === sku.toLowerCase())) return setError(`SKU ${sku} is already used by another product.`);
    try {
      const id = await cat.saveProduct(p?.id ?? null, {
        name: f.name.trim(),
        variant: orNull(f.variant),
        sku,
        kind: f.kind,
        releaseId: orNull(f.releaseId),
        costCents: cost,
        priceCents: price,
        currency: f.currency,
        reorderThreshold: reorder,
        trackStock: f.kind === "digital" ? false : f.trackStock,
        active: f.active,
        notes: orNull(f.notes),
      });
      onChanged(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove() {
    if (!p) return;
    if (!(await ask(`Delete "${productLabel(p)}" and its stock history? Linked money is kept but unlinked. To stop selling it but keep the history, untick Active instead.`, { title: "Delete product", kind: "warning" }))) return;
    await cat.deleteProduct(p.id);
    onChanged(null);
  }

  const margin = p ? unitMargin(p) : null;
  const history = p ? refs.moves.filter((m) => m.productId === p.id) : [];
  const locName = (id: string) => refs.locations.find((l) => l.id === id)?.name ?? "Removed location";

  return (
    <aside className="drawer" aria-label="Product">
      <div className="drawer-head">
        <h2>{p ? productLabel(p) : "New product"}</h2>
        <button className="close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="grid-form">
        <Field label="Name" wide>
          <input value={f.name} placeholder="e.g. Tour shirt" onChange={(e) => set("name", e.target.value)} autoFocus={!p} />
        </Field>
        <Field label="Variant">
          <input value={f.variant} placeholder="e.g. M, black, 12-inch" onChange={(e) => set("variant", e.target.value)} />
        </Field>
        <Field label="SKU">
          <input value={f.sku} onChange={(e) => set("sku", e.target.value)} />
        </Field>
        <Field label="Kind">
          <select value={f.kind} onChange={(e) => set("kind", e.target.value as ProductKind)}>
            {productKinds.map((k) => (
              <option key={k} value={k}>
                {productKindLabels[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="For release">
          <select value={f.releaseId} onChange={(e) => set("releaseId", e.target.value)}>
            <option value="">None</option>
            {refs.releases.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cost per item">
          <input inputMode="decimal" value={f.cost} placeholder="0.00" onChange={(e) => set("cost", e.target.value)} />
        </Field>
        <Field label="Price">
          <input inputMode="decimal" value={f.price} placeholder="0.00" onChange={(e) => set("price", e.target.value)} />
        </Field>
        <Field label="Currency">
          <select value={f.currency} onChange={(e) => set("currency", e.target.value)}>
            {[...new Set([f.currency, ...currencies])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Reorder when at or below">
          <input inputMode="numeric" value={f.reorder} placeholder="e.g. 5" onChange={(e) => set("reorder", e.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.trackStock && f.kind !== "digital"} disabled={f.kind === "digital"} onChange={(e) => set("trackStock", e.target.checked)} />
          Count stock
        </label>
        <label className="check">
          <input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
          Active (still selling)
        </label>
        <Field label="Notes" wide>
          <textarea rows={2} value={f.notes} placeholder="Supplier, print details, sizes to reorder…" onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ marginTop: "0.75rem" }}>
        <button className="primary" onClick={save}>
          {p ? "Save" : "Create product"}
        </button>
        {p && (
          <button className="danger" onClick={remove}>
            Delete
          </button>
        )}
        {p?.releaseId && (
          <button className="link" onClick={() => onOpenRelease(p.releaseId!)}>
            Open release
          </button>
        )}
      </div>

      {p && (
        <>
          <div className="drawer-section">
            <h3>Stock</h3>
            <ul className="counts">
              <li>
                <strong className={p.trackStock && p.reorderThreshold !== null && level.total <= p.reorderThreshold ? "overdue" : ""}>{p.trackStock ? level.total : "n/a"}</strong>
                <span className="muted small">on hand</span>
              </li>
              <li>
                <strong>{level.unitsSold}</strong>
                <span className="muted small">sold</span>
              </li>
              <li>
                <strong>
                  <Money cents={level.salesCents} currency={p.currency} />
                </strong>
                <span className="muted small">sales at sale price</span>
              </li>
              {margin !== null && (
                <li>
                  <strong>
                    <Money cents={margin} currency={p.currency} colored />
                  </strong>
                  <span className="muted small">margin per item</span>
                </li>
              )}
            </ul>
            {p.trackStock && (
              <p className="small">
                {refs.locations
                  .filter((l) => (level.byLocation.get(l.id) ?? 0) !== 0)
                  .map((l) => `${l.name}: ${level.byLocation.get(l.id)}`)
                  .join(" · ") || <span className="muted">No stock recorded yet. Add stock below.</span>}
              </p>
            )}
            <StockActions product={p} refs={refs} level={level} />
          </div>
          {history.length > 0 && (
            <div className="drawer-section">
              <h3>Stock history</h3>
              <table className="compact">
                <tbody>
                  {history.slice(0, 60).map((m) => (
                    <tr key={m.id}>
                      <td className="when">{formatDay(m.occurredOn, true)}</td>
                      <td>{moveReasonLabels[m.reason]}</td>
                      <td className="small">
                        {locName(m.locationId)}
                        {m.gigId && refs.gigs.find((g) => g.id === m.gigId) && <span className="muted"> · {gigLabel(refs.gigs.find((g) => g.id === m.gigId)!, refs.organizations)}</span>}
                        {m.notes && <span className="muted"> · {m.notes}</span>}
                      </td>
                      <td className={`num ${m.quantity < 0 ? "money out" : "money in"}`}>{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                      <td className="num small muted">{m.unitPriceCents !== null && m.reason === "sale" ? `@ ${formatMoney(m.unitPriceCents, m.currency ?? p.currency)}` : ""}</td>
                      <td>
                        <button
                          className="link"
                          onClick={async () => {
                            if (await ask(m.transferId ? "Undo this transfer (both sides)?" : "Remove this stock change?", { title: "Remove", kind: "warning" })) {
                              await cat.deleteMove(m);
                              refs.reload();
                            }
                          }}
                        >
                          Undo
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <LinkedMoneySection
            type="product"
            id={p.id}
            name={productLabel(p)}
            currency={p.currency}
            defaultIncomeCategory="cat_merch_sales"
            defaultExpenseCategory="cat_merch_cost"
            onChanged={refs.reload}
            help="Merch sales and printing or pressing costs linked to this product. Sales recorded here with “Also add to Money” appear in this list."
          />
        </>
      )}
    </aside>
  );
}

function StockActions({ product: p, refs, level }: { product: cat.Product; refs: CatalogRefs; level: ReturnType<typeof emptyStock> }) {
  const [action, setAction] = useState<Action>(p.trackStock ? "restock" : "sale");
  const [accounts, setAccounts] = useState<money.Account[]>([]);
  const [f, setF] = useState({
    locationId: "loc_home",
    toId: "",
    qty: "",
    price: p.priceCents !== null ? centsToPlain(p.priceCents) : "",
    cost: p.costCents !== null ? centsToPlain(p.costCents) : "",
    occurredOn: today(),
    gigId: "",
    recordMoney: true,
    accountId: "",
    outReason: "giveaway" as "giveaway" | "damaged" | "return",
    notes: "",
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    money.listAccounts().then(setAccounts);
  }, []);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const qty = Number(f.qty);
  const at = level.byLocation.get(f.locationId) ?? 0;
  // Gigs within two weeks either side of the date, for merch sold at a show.
  const nearGigs = refs.gigs.filter((g) => g.status !== "cancelled" && Math.abs(new Date(g.playOn).getTime() - new Date(f.occurredOn).getTime()) <= 14 * 86_400_000);

  async function run() {
    setError(null);
    setMsg(null);
    try {
      if (action !== "count" && (!Number.isInteger(qty) || qty <= 0)) throw new Error("Enter a whole number of items.");
      const notes = orNull(f.notes);
      switch (action) {
        case "restock": {
          const cost = f.cost.trim() ? parseMoney(f.cost) : null;
          await cat.restock(p, { locationId: f.locationId, quantity: qty, unitCostCents: cost, occurredOn: f.occurredOn, accountId: orNull(f.accountId), recordCost: f.recordMoney, notes });
          setMsg(`Added ${qty} to ${refs.locations.find((l) => l.id === f.locationId)?.name}.${f.recordMoney && cost ? ` Recorded ${formatMoney(cost * qty, p.currency)} as Merch cost.` : ""}`);
          break;
        }
        case "sale": {
          const price = parseMoney(f.price) ?? 0;
          await cat.recordSale(p, { locationId: f.locationId, quantity: qty, unitPriceCents: price, occurredOn: f.occurredOn, gigId: orNull(f.gigId), accountId: orNull(f.accountId), recordIncome: f.recordMoney, notes });
          setMsg(`Recorded ${qty} sold.${f.recordMoney && price ? ` ${formatMoney(price * qty, p.currency)} added to Money as Merch sales.` : ""}${p.trackStock && at - qty < 0 ? " Stock at this location is now below zero; check the count." : ""}`);
          break;
        }
        case "transfer":
          if (!f.toId) throw new Error("Pick where the items are going.");
          await cat.transferStock(p.id, f.locationId, f.toId, qty, f.occurredOn, notes);
          setMsg(`Moved ${qty} to ${refs.locations.find((l) => l.id === f.toId)?.name}.`);
          break;
        case "count": {
          if (!f.qty.trim() || !Number.isInteger(qty) || qty < 0) throw new Error("Enter how many you counted (0 or more).");
          const diff = qty - at;
          if (diff === 0) {
            setMsg("The count matches. Nothing to change.");
            break;
          }
          await cat.addMove({ productId: p.id, locationId: f.locationId, occurredOn: f.occurredOn, quantity: diff, reason: "count", notes: notes ?? `Counted ${qty}, expected ${at}` });
          setMsg(`Corrected by ${diff > 0 ? "+" : ""}${diff}.`);
          break;
        }
        case "out":
          await cat.addMove({ productId: p.id, locationId: f.locationId, occurredOn: f.occurredOn, quantity: f.outReason === "return" ? qty : -qty, reason: f.outReason, notes });
          setMsg(f.outReason === "return" ? `Added ${qty} returned items back to stock.` : `Took ${qty} out of stock.`);
          break;
      }
      set("qty", "");
      set("notes", "");
      await refs.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const locationSelect = (label: string, value: string, onChange: (v: string) => void, exclude?: string) => (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {!value && <option value="">Choose…</option>}
        {refs.locations
          .filter((l) => l.id !== exclude)
          .map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
              {p.trackStock ? ` (${level.byLocation.get(l.id) ?? 0})` : ""}
            </option>
          ))}
      </select>
    </Field>
  );

  const actions: [Action, string][] = p.trackStock
    ? [
        ["restock", "Add stock"],
        ["sale", "Record a sale"],
        ["transfer", "Move stock"],
        ["count", "Stock count"],
        ["out", "Giveaway, damage or return"],
      ]
    : [["sale", "Record a sale"]];

  return (
    <div className="subcard">
      <div className="segmented" role="group" aria-label="Stock action">
        {actions.map(([a, text]) => (
          <button key={a} className={action === a ? "active" : ""} onClick={() => setAction(a)}>
            {text}
          </button>
        ))}
      </div>
      <div className="grid-form" style={{ marginTop: "0.5rem" }}>
        {p.trackStock && locationSelect(action === "transfer" ? "From" : action === "restock" ? "Into" : "Location", f.locationId, (v) => set("locationId", v))}
        {action === "transfer" && locationSelect("To", f.toId, (v) => set("toId", v), f.locationId)}
        <Field label={action === "count" ? "Counted" : "Quantity"}>
          <input inputMode="numeric" aria-label={action === "count" ? "Counted" : "Quantity"} value={f.qty} onChange={(e) => set("qty", e.target.value)} />
        </Field>
        {action === "restock" && (
          <Field label="Cost per item">
            <input inputMode="decimal" value={f.cost} onChange={(e) => set("cost", e.target.value)} />
          </Field>
        )}
        {action === "sale" && (
          <Field label="Price each">
            <input inputMode="decimal" aria-label="Price each" value={f.price} onChange={(e) => set("price", e.target.value)} />
          </Field>
        )}
        {action === "out" && (
          <Field label="Why">
            <select value={f.outReason} onChange={(e) => set("outReason", e.target.value as typeof f.outReason)}>
              <option value="giveaway">Giveaway or promo</option>
              <option value="damaged">Damaged or lost</option>
              <option value="return">Customer return (adds back)</option>
            </select>
          </Field>
        )}
        <Field label="Date">
          <input type="date" value={f.occurredOn} onChange={(e) => set("occurredOn", e.target.value)} />
        </Field>
        {action === "sale" && nearGigs.length > 0 && (
          <Field label="At gig">
            <select value={f.gigId} onChange={(e) => set("gigId", e.target.value)}>
              <option value="">Not at a gig</option>
              {nearGigs.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.playOn} · {gigLabel(g, refs.organizations)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {(action === "sale" || action === "restock") && (
          <>
            <label className="check">
              <input type="checkbox" checked={f.recordMoney} onChange={(e) => set("recordMoney", e.target.checked)} />
              Also add to Money
            </label>
            {f.recordMoney && (
              <Field label="Account">
                <select value={f.accountId} onChange={(e) => set("accountId", e.target.value)}>
                  <option value="">No account (cash)</option>
                  {accounts
                    .filter((a) => !a.archived)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
          </>
        )}
        <Field label="Note" wide>
          <input value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>
      {action === "sale" && f.recordMoney && <p className="muted small">Untick “Also add to Money” if this sale's money will arrive through a statement import (Bandcamp, Shopify payouts, Square) so it is not counted twice.</p>}
      <div className="row" style={{ marginTop: "0.5rem" }}>
        <button onClick={run}>{actions.find(([a]) => a === action)![1]}</button>
      </div>
      {msg && <p className="notice small">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
