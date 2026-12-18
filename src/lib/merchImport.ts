// Merch sales import: Shopify and Bandcamp order exports (or any CSV with a
// SKU or item name and a quantity) become stock moves. Money is not created
// here: payouts already arrive through the statement import, so this only
// takes the sold items out of stock and records units and sale prices.
// Works out the whole import before anything is written (pure, no database).

import { parseMoney } from "./money";
import { parseStatementDate, type DateOrder } from "./statementImport";

export interface MerchField {
  key: "date" | "order" | "sku" | "name" | "variant" | "quantity" | "price" | "currency" | "status" | "type";
  label: string;
  aliases: string[];
}

const f = (key: MerchField["key"], label: string, ...aliases: string[]): MerchField => ({ key, label, aliases: [key, label.toLowerCase(), ...aliases] });

export const merchFields: MerchField[] = [
  f("date", "Date", "created at", "paid at", "order date", "sale date"),
  f("order", "Order", "name", "order id", "order number", "bandcamp transaction id", "transaction id"),
  f("sku", "SKU", "lineitem sku", "variant sku", "item sku"),
  f("name", "Item name", "lineitem name", "item name", "product", "title", "package"),
  f("variant", "Option", "option", "variant", "size", "lineitem variant"),
  f("quantity", "Quantity", "lineitem quantity", "qty", "quantity sold"),
  f("price", "Unit price", "lineitem price", "item price", "price"),
  f("currency", "Currency", "currency code"),
  f("status", "Status", "financial status", "payment status", "cancelled at"),
  f("type", "Item type", "item type"),
];

export type MerchMapping = Partial<Record<MerchField["key"], string | null>>;

export interface MerchPreset {
  id: "shopify" | "bandcamp" | "generic";
  label: string;
  source: string;
  detect: (h: Set<string>) => boolean;
  columns: MerchMapping;
}

export const merchPresets: MerchPreset[] = [
  {
    id: "shopify",
    label: "Shopify orders export",
    source: "Shopify",
    detect: (h) => h.has("lineitem quantity") && h.has("lineitem name"),
    columns: { date: "Created at", order: "Name", sku: "Lineitem sku", name: "Lineitem name", quantity: "Lineitem quantity", price: "Lineitem price", currency: "Currency", status: "Financial Status" },
  },
  {
    id: "bandcamp",
    label: "Bandcamp sales report",
    source: "Bandcamp",
    detect: (h) => h.has("item type") && h.has("item name") && (h.has("bandcamp transaction id") || h.has("paid to")),
    columns: { date: "date", order: "bandcamp transaction id", sku: "sku", name: "item name", variant: "option", quantity: "quantity", price: "item price", currency: "currency", type: "item type" },
  },
  { id: "generic", label: "Other orders CSV", source: "Online store", detect: () => true, columns: {} },
];

const norm = (s: string) => s.trim().toLowerCase();

export function detectMerchPreset(headers: string[]): MerchPreset {
  const h = new Set(headers.map(norm));
  return merchPresets.find((p) => p.detect(h))!;
}

export function autoMapMerch(headers: string[], preset: MerchPreset): MerchMapping {
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const out: MerchMapping = {};
  for (const field of merchFields) {
    const wanted = preset.columns[field.key];
    if (wanted !== undefined) {
      out[field.key] = wanted ? (byNorm.get(norm(wanted)) ?? null) : null;
      continue;
    }
    out[field.key] = field.aliases.map((a) => byNorm.get(norm(a))).find(Boolean) ?? null;
  }
  return out;
}

export interface MerchLine {
  row: number;
  date: string | null;
  order: string;
  sku: string | null;
  name: string;
  variant: string | null;
  quantity: number;
  unitPriceCents: number | null;
  currency: string | null;
  skipReason?: string;
}

/** Reads order lines from the CSV with a mapping. Shopify repeats order fields only on an order's first row, so date, currency and status carry down. */
export function readMerchLines(headers: string[], rows: string[][], mapping: MerchMapping, dateOrder: DateOrder = "mdy"): MerchLine[] {
  const idx = (k: MerchField["key"]) => (mapping[k] ? headers.indexOf(mapping[k]!) : -1);
  const col = Object.fromEntries(merchFields.map((x) => [x.key, idx(x.key)])) as Record<MerchField["key"], number>;
  const get = (r: string[], k: MerchField["key"]) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
  const carry = new Map<string, { date: string | null; currency: string | null; status: string }>();
  return rows.map((r, i) => {
    const order = get(r, "order");
    const prev = order ? carry.get(order) : undefined;
    const date = parseStatementDate(get(r, "date"), dateOrder) ?? prev?.date ?? null;
    const currency = get(r, "currency").toUpperCase() || prev?.currency || null;
    const status = get(r, "status").toLowerCase() || prev?.status || "";
    if (order && !prev) carry.set(order, { date, currency, status });
    const qtyText = get(r, "quantity");
    const quantity = qtyText ? Number(qtyText.replace(/,/g, "")) : 1;
    const price = get(r, "price");
    const line: MerchLine = {
      row: i + 1,
      date,
      order,
      sku: get(r, "sku") || null,
      name: get(r, "name"),
      variant: get(r, "variant") || null,
      quantity,
      unitPriceCents: price ? parseMoney(price) : null,
      currency,
    };
    const type = get(r, "type").toLowerCase();
    if (!line.sku && !line.name) line.skipReason = "No item name or SKU";
    else if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(quantity)) line.skipReason = "Quantity is not a whole number above zero";
    else if (!date) line.skipReason = "No date";
    else if (type && (type === "album" || type === "track")) line.skipReason = "Digital download (no stock)";
    else if (/refunded|voided|cancel/.test(status)) line.skipReason = "Refunded or cancelled";
    return line;
  });
}

export interface ProductRef {
  id: string;
  name: string;
  variant: string | null;
  sku: string | null;
  trackStock: boolean;
}

/** "Tour Shirt - M" and "Tour Shirt / M" style names, as Shopify writes variants. */
export const productKey = (name: string, variant: string | null) => `${name} ${variant ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function matchProduct<P extends ProductRef>(line: Pick<MerchLine, "sku" | "name" | "variant">, products: readonly P[]): P | null {
  if (line.sku) {
    const bySku = products.find((p) => p.sku && p.sku.toLowerCase() === line.sku!.toLowerCase());
    if (bySku) return bySku;
  }
  const key = productKey(line.name, line.variant);
  return products.find((p) => productKey(p.name, p.variant) === key) ?? null;
}

export interface MerchPlanLine extends MerchLine {
  hash: string;
  productId: string | null;
  action: "sell" | "new_product" | "unmatched" | "duplicate" | "skip" | "no_stock";
}

export interface MerchPlan {
  lines: MerchPlanLine[];
  sell: number;
  units: number;
  newProducts: { key: string; name: string; variant: string | null; sku: string | null; priceCents: number | null; currency: string | null }[];
  unmatched: number;
  duplicates: number;
  skipped: number;
}

/**
 * What the import will do. Lines already imported (same hash) are duplicates;
 * lines with no matching product are unmatched, unless createProducts is set,
 * in which case one product per distinct name/variant/SKU is created.
 */
export function planMerchImport<P extends ProductRef>(lines: readonly MerchLine[], hashes: readonly string[], products: readonly P[], seen: ReadonlySet<string>, createProducts: boolean): MerchPlan {
  const newProducts = new Map<string, MerchPlan["newProducts"][number]>();
  const out: MerchPlanLine[] = lines.map((l, i) => {
    const hash = hashes[i];
    if (l.skipReason) return { ...l, hash, productId: null, action: "skip" };
    if (seen.has(hash)) return { ...l, hash, productId: null, action: "duplicate" };
    const p = matchProduct(l, products);
    if (p) return { ...l, hash, productId: p.id, action: p.trackStock ? "sell" : "no_stock" };
    if (!createProducts) return { ...l, hash, productId: null, action: "unmatched" };
    const key = l.sku ? `sku:${l.sku.toLowerCase()}` : `name:${productKey(l.name, l.variant)}`;
    if (!newProducts.has(key)) newProducts.set(key, { key, name: l.name, variant: l.variant, sku: l.sku, priceCents: l.unitPriceCents, currency: l.currency });
    return { ...l, hash, productId: key, action: "new_product" };
  });
  const sold = out.filter((l) => l.action === "sell" || l.action === "new_product");
  return {
    lines: out,
    sell: sold.length,
    units: sold.reduce((s, l) => s + l.quantity, 0),
    newProducts: [...newProducts.values()],
    unmatched: out.filter((l) => l.action === "unmatched").length,
    duplicates: out.filter((l) => l.action === "duplicate").length,
    skipped: out.filter((l) => l.action === "skip" || l.action === "no_stock").length,
  };
}

/** SHA-256 per order line, scoped to the platform, so the same export can be imported again safely. */
export async function merchRowHashes(source: string, rows: string[][]): Promise<string[]> {
  const seen = new Map<string, number>();
  return Promise.all(
    rows.map(async (r) => {
      const content = r.map((v) => v.trim()).join("\u0001");
      const n = (seen.get(content) ?? 0) + 1;
      seen.set(content, n);
      const data = new TextEncoder().encode(`merch\u0000${source}\u0000${n}\u0000${content}`);
      const digest = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    }),
  );
}
