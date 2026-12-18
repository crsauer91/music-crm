import { useCallback, useEffect, useMemo, useState } from "react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import type { MerchImport } from "../../db/schema";
import * as cat from "../../data/catalogRepo";
import { api, errorMessage } from "../../api";
import { parseCsv } from "../../lib/csv";
import { currencies, formatMoney } from "../../lib/money";
import { autoMapMerch, detectMerchPreset, merchFields, merchPresets, merchRowHashes, planMerchImport, readMerchLines, type MerchMapping, type MerchPlan } from "../../lib/merchImport";
import type { DateOrder } from "../../lib/statementImport";
import { Field } from "../common";

interface Loaded {
  fileName: string;
  headers: string[];
  rows: string[][];
}

const actionText: Record<MerchPlan["lines"][number]["action"], string> = {
  sell: "Take out of stock",
  new_product: "New product, then take out",
  unmatched: "No matching product",
  duplicate: "Already imported",
  skip: "Skipped",
  no_stock: "Product does not count stock",
};

export function MerchImportPage({ onBack }: { onBack: () => void }) {
  const [file, setFile] = useState<Loaded | null>(null);
  const [presetId, setPresetId] = useState<(typeof merchPresets)[number]["id"]>("generic");
  const [mapping, setMapping] = useState<MerchMapping>({});
  const [hashes, setHashes] = useState<string[]>([]);
  const [dateOrder, setDateOrder] = useState<DateOrder>("mdy");
  const [locationId, setLocationId] = useState("loc_online");
  const [currency, setCurrency] = useState("USD");
  const [createProducts, setCreateProducts] = useState(false);
  const [ctx, setCtx] = useState<{ products: cat.Product[]; locations: cat.StockLocation[]; seen: Set<string> } | null>(null);
  const [history, setHistory] = useState<MerchImport[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const preset = merchPresets.find((p) => p.id === presetId)!;
  const loadCtx = useCallback(async () => {
    const [products, locations, seen] = await Promise.all([cat.listProducts(), cat.listLocations(), cat.seenMerchHashes()]);
    setCtx({ products, locations, seen });
  }, []);
  const loadHistory = useCallback(() => cat.listMerchImports().then(setHistory).catch(() => {}), []);
  useEffect(() => {
    loadCtx();
    loadHistory();
  }, [loadCtx, loadHistory]);
  useEffect(() => {
    if (file) merchRowHashes(preset.source, file.rows).then(setHashes);
  }, [file, preset.source]);

  async function chooseFile() {
    setError(null);
    setResult(null);
    const path = await open({ multiple: false, directory: false, filters: [{ name: "CSV", extensions: ["csv", "txt", "tsv"] }] });
    if (!path) return;
    setBusy("Reading file…");
    try {
      const { headers, rows } = parseCsv(await api.readTextFile(path));
      if (headers.length === 0) throw new Error("That file looks empty.");
      const p = detectMerchPreset(headers);
      setPresetId(p.id);
      setMapping(autoMapMerch(headers, p));
      await loadCtx();
      setFile({ fileName: path.split(/[\\/]/).pop() ?? path, headers, rows });
    } catch (e) {
      setError(errorMessage(e));
      setFile(null);
    } finally {
      setBusy(null);
    }
  }

  const plan = useMemo(() => {
    if (!file || !ctx || hashes.length !== file.rows.length) return null;
    const lines = readMerchLines(file.headers, file.rows, mapping, dateOrder);
    return planMerchImport(lines, hashes, ctx.products, ctx.seen, createProducts);
  }, [file, ctx, hashes, mapping, dateOrder, createProducts]);

  async function runImport() {
    if (!file || !plan) return;
    setError(null);
    setBusy("Backing up before import…");
    try {
      try {
        await api.backupNow("pre-import");
      } catch (e) {
        if (!(await ask(`The safety backup before this import failed:\n\n${errorMessage(e)}\n\nImport anyway?`, { title: "Backup failed", kind: "warning" }))) return;
      }
      setBusy("Importing…");
      await cat.applyMerchImport(plan, { locationId, source: preset.source, fileName: file.fileName, defaultCurrency: currency });
      setResult(
        `Imported ${file.fileName}: ${plan.units} items from ${plan.sell} order lines taken out of ${ctx?.locations.find((l) => l.id === locationId)?.name}` +
          (plan.newProducts.length ? `, ${plan.newProducts.length} new products` : "") +
          (plan.duplicates ? `, ${plan.duplicates} lines already imported` : "") +
          (plan.unmatched ? `, ${plan.unmatched} lines with no matching product left out` : "") +
          ".",
      );
      setFile(null);
      loadHistory();
      loadCtx();
    } catch (e) {
      setError(`Nothing was imported: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function undo(h: MerchImport) {
    if (!(await ask(`Put back the stock taken out by ${h.fileName ?? "this import"}? Products it created are kept.`, { title: "Undo import", kind: "warning" }))) return;
    const n = await cat.undoMerchImport(h.id);
    setResult(`Put back stock from ${n} order lines.`);
    loadHistory();
    loadCtx();
  }

  const sample = file?.rows[0] ?? [];
  const productName = (id: string | null) => {
    if (!id) return "";
    const p = ctx?.products.find((x) => x.id === id);
    if (p) return p.variant ? `${p.name} (${p.variant})` : p.name;
    const np = plan?.newProducts.find((x) => x.key === id);
    return np ? `${np.name}${np.variant ? ` (${np.variant})` : ""} (new)` : "";
  };

  return (
    <div className="page wide-page">
      <div className="page-head">
        <h1>Import merch sales</h1>
        <button onClick={onBack}>Back to Merch</button>
      </div>
      <p className="muted">
        Takes sold items out of stock from a Shopify orders export (Orders &gt; Export) or a Bandcamp sales report (Tools &gt; Sales report), or any CSV with an item name or SKU and a quantity. Items match your products by SKU, then by name and option.
        It does not add money: payouts come in through the statement import. Importing the same file again skips lines already imported.
      </p>
      <div className="card row">
        <button className="primary" onClick={chooseFile} disabled={!!busy}>
          Choose CSV file…
        </button>
        {file && (
          <span>
            {file.fileName}: {file.rows.length} rows · {preset.label}
          </span>
        )}
        {busy && <span className="muted">{busy}</span>}
      </div>
      {result && <p className="notice">{result}</p>}
      {error && <p className="error">{error}</p>}

      {file && ctx && (
        <>
          <section className="card">
            <div className="grid-form">
              <Field label="File type">
                <select
                  value={presetId}
                  onChange={(e) => {
                    const p = merchPresets.find((x) => x.id === e.target.value)!;
                    setPresetId(p.id);
                    setMapping(autoMapMerch(file.headers, p));
                  }}
                >
                  {merchPresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Take stock out of">
                <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  {ctx.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Dates are">
                <select value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
                  <option value="mdy">Month first (US)</option>
                  <option value="dmy">Day first</option>
                </select>
              </Field>
              <Field label="Currency if not in the file">
                <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {currencies.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            <h3>Columns</h3>
            <div className="grid-form">
              {merchFields.map((fld) => (
                <Field key={fld.key} label={fld.label}>
                  <select aria-label={`Column for ${fld.label}`} value={mapping[fld.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [fld.key]: e.target.value || null })}>
                    <option value="">Not in file</option>
                    {file.headers.map((h, i) => (
                      <option key={h} value={h}>
                        {h}
                        {sample[i] ? ` (e.g. ${sample[i].slice(0, 24)})` : ""}
                      </option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
          </section>

          {plan && (
            <section className="card">
              <div className="row totals">
                <strong>
                  {plan.units} items from {plan.sell} order lines
                </strong>
                {plan.duplicates > 0 && <span className="muted">{plan.duplicates} already imported</span>}
                {plan.unmatched > 0 && <span className="warn-text">{plan.unmatched} with no matching product</span>}
                {plan.skipped > 0 && <span className="muted">{plan.skipped} skipped (digital, refunded or incomplete)</span>}
              </div>
              {(plan.unmatched > 0 || createProducts) && (
                <label className="check">
                  <input type="checkbox" checked={createProducts} onChange={(e) => setCreateProducts(e.target.checked)} />
                  Create products for items that don't match (then add their stock counts on the Merch page)
                </label>
              )}
              <table className="compact">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Date</th>
                    <th>Order</th>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Price</th>
                    <th>What happens</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.lines.slice(0, 200).map((l) => (
                    <tr key={l.row} className={l.action === "sell" || l.action === "new_product" ? "" : "muted"}>
                      <td className="num">{l.row}</td>
                      <td className="when">{l.date ?? ""}</td>
                      <td className="small">{l.order}</td>
                      <td>
                        {l.name}
                        {l.variant ? ` (${l.variant})` : ""}
                        {l.sku && <span className="mono small muted"> {l.sku}</span>}
                        {l.productId && <div className="small muted">→ {productName(l.productId)}</div>}
                      </td>
                      <td className="num">{Number.isFinite(l.quantity) ? l.quantity : ""}</td>
                      <td className="num">{l.unitPriceCents !== null ? formatMoney(l.unitPriceCents, l.currency ?? currency) : ""}</td>
                      <td className={l.action === "unmatched" ? "warn-text small" : "small"}>{l.skipReason ?? actionText[l.action]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {plan.lines.length > 200 && <p className="muted small">Showing the first 200 of {plan.lines.length} rows.</p>}
              <div className="row" style={{ marginTop: "0.75rem" }}>
                <button className="primary" disabled={!!busy || plan.sell === 0} onClick={runImport}>
                  Import {plan.units} sold items
                </button>
                <span className="muted small">A backup is taken first.</span>
              </div>
            </section>
          )}
        </>
      )}

      {history.length > 0 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Recent imports</h3>
          <ul className="timeline">
            {history.map((h) => (
              <li key={h.id}>
                <span className="when">{h.createdAt.slice(0, 10)}</span>
                <span>
                  {h.fileName} · {h.source} · {h.rowCount} lines
                </span>
                {h.undoneAt ? (
                  <span className="pill">Undone</span>
                ) : (
                  <button className="link" onClick={() => undo(h)}>
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
