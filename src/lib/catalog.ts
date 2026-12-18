// Phase 4 helpers: releases and their task plan, codes (ISRC, UPC, ISWC),
// split checks and payouts, agreement alerts, merch stock levels and the
// money linked to a release, product or agreement. Pure functions, so the
// screens and tests share them. Dates are local YYYY-MM-DD, money whole cents.

import type {
  AgreementStatus,
  AgreementType,
  LocationKind,
  MoveReason,
  ProductKind,
  ReleaseStatus,
  ReleaseType,
  ShareType,
  SplitRole,
} from "../db/schema";
import { addDays, daysBetween, type LinkedTxn, type TemplateTask } from "./live";

// ---------- labels ----------

export const releaseTypeLabels: Record<ReleaseType, string> = {
  single: "Single",
  ep: "EP",
  album: "Album",
  compilation: "Compilation",
  live: "Live album",
  other: "Other",
};

export const releaseStatusLabels: Record<ReleaseStatus, string> = {
  planning: "Planning",
  scheduled: "Scheduled",
  released: "Released",
  cancelled: "Cancelled",
};

export const agreementTypeLabels: Record<AgreementType, string> = {
  booking: "Booking",
  license: "License",
  sync: "Sync license",
  publishing: "Publishing",
  split_sheet: "Split sheet",
  distribution: "Distribution",
  management: "Management",
  producer: "Producer",
  other: "Other",
};

export const agreementStatusLabels: Record<AgreementStatus, string> = {
  draft: "Draft",
  sent: "Sent for signature",
  signed: "Signed",
  active: "Active",
  expired: "Expired",
  terminated: "Terminated",
};

export const splitRoleLabels: Record<SplitRole, string> = {
  writer: "Writer",
  composer: "Composer",
  lyricist: "Lyricist",
  publisher: "Publisher",
  producer: "Producer",
  performer: "Performer",
  featured_artist: "Featured artist",
  master_owner: "Master owner",
  label: "Label",
  other: "Other",
};

export const shareTypeLabels: Record<ShareType, string> = {
  publishing: "Publishing (the song)",
  master: "Master (the recording)",
};

/** The share a role usually holds, to prefill a new split. */
export const defaultShareType = (role: SplitRole): ShareType =>
  role === "writer" || role === "composer" || role === "lyricist" || role === "publisher" ? "publishing" : "master";

export const productKindLabels: Record<ProductKind, string> = {
  apparel: "Apparel",
  vinyl: "Vinyl",
  cd: "CD",
  cassette: "Cassette",
  digital: "Digital",
  poster: "Poster or print",
  accessory: "Accessory",
  bundle: "Bundle",
  other: "Other",
};

export const locationKindLabels: Record<LocationKind, string> = {
  home: "Home",
  storage: "Storage",
  online: "Online store",
  consignment: "Consignment (venue or shop)",
  other: "Other",
};

export const moveReasonLabels: Record<MoveReason, string> = {
  restock: "Restock",
  sale: "Sale",
  transfer: "Transfer",
  return: "Return",
  giveaway: "Giveaway",
  damaged: "Damaged or lost",
  count: "Stock count correction",
};

// ---------- codes ----------

/** "us-abc-27-00001" -> "USABC2700001", or null if it is not a valid ISRC. */
export function normalizeIsrc(input: string | null | undefined): string | null {
  const s = (input ?? "").replace(/[\s-]/g, "").toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s) ? s : null;
}

/** "USABC2700001" -> "US-ABC-27-00001". */
export const formatIsrc = (isrc: string) => (isrc.length === 12 ? `${isrc.slice(0, 2)}-${isrc.slice(2, 5)}-${isrc.slice(5, 7)}-${isrc.slice(7)}` : isrc);

/** UPC-A (12 digits) or EAN-13 with a correct check digit. Returns the digits, or null. */
export function normalizeUpc(input: string | null | undefined): string | null {
  const s = (input ?? "").replace(/[\s-]/g, "");
  if (!/^\d{12,13}$/.test(s)) return null;
  const digits = s.split("").map(Number);
  const check = digits.pop()!;
  // Weights 3,1,3,1... from the digit next to the check digit.
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check ? s : null;
}

/** "T-123.456.789-0" style ISWC. Returns T1234567890, or null. */
export function normalizeIswc(input: string | null | undefined): string | null {
  const s = (input ?? "").replace(/[\s.-]/g, "").toUpperCase();
  return /^T\d{10}$/.test(s) ? s : null;
}

/** "3:45" or "225" -> 225 seconds. Empty input returns null; bad input returns NaN. */
export function parseDuration(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(s);
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

// ---------- release plan ----------

/**
 * The standard plan for a release, counted back from the release date and
 * keyed so each task is only ever added once. Spotify needs a pitch at least
 * 7 days out, and distributors ask for 3 to 4 weeks, so the upload comes first.
 */
export function releasePlan(r: { id: string; title: string; releaseOn: string }): TemplateTask[] {
  const at = (days: number) => addDays(r.releaseOn, days);
  const t = (key: string, title: string, days: number): TemplateTask => ({ autoKey: `release:${r.id}:${key}`, title, dueOn: at(days) });
  return [
    t("masters", `Final masters and artwork ready for "${r.title}"`, -49),
    t("upload", `Upload "${r.title}" to the distributor (codes, credits, release date)`, -42),
    t("register", `Register "${r.title}" songs with your PRO and publishing admin`, -35),
    t("splits", `Get the split sheet for "${r.title}" signed by everyone`, -35),
    t("pitch", `Pitch "${r.title}" to Spotify editorial and other DSPs`, -28),
    t("presave", `Share the pre-save link for "${r.title}"`, -21),
    t("press", `Send "${r.title}" press release and links to media and blogs`, -21),
    t("announce", `Announce "${r.title}" on social with the release date`, -14),
    t("content", `Post teaser clips for "${r.title}"`, -7),
    t("email", `Email fans that "${r.title}" is out`, 0),
    t("release-day", `Release day posts and story links for "${r.title}"`, 0),
    t("thanks", `Thank playlists, press and fans who shared "${r.title}"`, 7),
    t("soundexchange", `Register "${r.title}" recordings with SoundExchange`, 14),
    t("earnings", `Check first streams and earnings for "${r.title}"`, 30),
  ];
}

// ---------- splits ----------

export interface SplitLike {
  id?: string;
  partyName: string;
  shareType: ShareType;
  percentage: number;
}

export interface SplitTotal {
  shareType: ShareType;
  total: number;
  /** "complete" at 100, "under" below it, "over" above it. Only share types that have splits are listed. */
  state: "complete" | "under" | "over";
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Total share per type; each type that has any splits should add up to 100. */
export function splitTotals(splits: readonly SplitLike[]): SplitTotal[] {
  const out: SplitTotal[] = [];
  for (const shareType of ["publishing", "master"] as const) {
    const list = splits.filter((s) => s.shareType === shareType);
    if (list.length === 0) continue;
    const total = round2(list.reduce((sum, s) => sum + s.percentage, 0));
    out.push({ shareType, total, state: Math.abs(total - 100) < 0.005 ? "complete" : total < 100 ? "under" : "over" });
  }
  return out;
}

/**
 * Divides an amount by percentage so the pieces add up exactly: whole cents,
 * with any leftover cents going to the largest fractions (largest remainder).
 */
export function divideAmount<S extends SplitLike>(cents: number, splits: readonly S[]): { split: S; cents: number }[] {
  const total = splits.reduce((s, x) => s + x.percentage, 0);
  if (total <= 0) return splits.map((split) => ({ split, cents: 0 }));
  const raw = splits.map((split) => (cents * split.percentage) / total);
  const base = raw.map((r) => Math.floor(r));
  let left = cents - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    base[i] += 1;
    left -= 1;
  }
  return splits.map((split, i) => ({ split, cents: base[i] }));
}

// ---------- agreements ----------

export interface AgreementLike {
  id: string;
  title: string;
  type: AgreementType;
  status: AgreementStatus;
  endOn: string | null;
  renewalOn: string | null;
  autoRenews: boolean;
  noticeDays: number | null;
  feeCents: number | null;
  feeDirection: "in" | "out";
  currency: string;
  paymentDueOn: string | null;
  deletedAt?: string | null;
}

export type AlertKind = "notice" | "renewal" | "expiring" | "expired" | "payment_due" | "payment_overdue";

export interface AgreementAlert {
  agreementId: string;
  title: string;
  kind: AlertKind;
  on: string;
  /** Days from today; negative is in the past. */
  days: number;
  text: string;
}

export const alertLabels: Record<AlertKind, string> = {
  notice: "Notice deadline",
  renewal: "Renews",
  expiring: "Ends",
  expired: "Ended",
  payment_due: "Payment due",
  payment_overdue: "Payment overdue",
};

const inForce = (a: AgreementLike) => a.status === "signed" || a.status === "active";

/**
 * Renewal and payment alerts within `windowDays` (default 30): the last day to
 * give notice before a renewal or end date, the renewal itself, the end of an
 * agreement that does not renew, agreements past their end date still marked
 * active, and fees due within a week or overdue. `paid` maps agreement id to
 * money received (or paid) against it so settled fees are not flagged.
 */
export function agreementAlerts(list: readonly AgreementLike[], today: string, paid: ReadonlyMap<string, number> = new Map(), windowDays = 30): AgreementAlert[] {
  const out: AgreementAlert[] = [];
  const soon = (d: string | null, days = windowDays) => !!d && d >= today && daysBetween(today, d) <= days;
  for (const a of list) {
    if (a.deletedAt || a.status === "terminated" || a.status === "expired") continue;
    const push = (kind: AlertKind, on: string, text: string) => out.push({ agreementId: a.id, title: a.title, kind, on, days: daysBetween(today, on), text });
    if (inForce(a)) {
      const pivot = a.renewalOn ?? a.endOn;
      if (pivot && a.noticeDays) {
        const deadline = addDays(pivot, -a.noticeDays);
        if (soon(deadline)) push("notice", deadline, a.autoRenews ? `Last day to cancel before "${a.title}" renews` : `Last day to give notice on "${a.title}"`);
      }
      if (a.renewalOn && soon(a.renewalOn)) push("renewal", a.renewalOn, `"${a.title}" ${a.autoRenews ? "renews automatically" : "is up for renewal"}`);
      if (a.endOn && !a.autoRenews && soon(a.endOn) && (!a.renewalOn || a.renewalOn > a.endOn)) push("expiring", a.endOn, `"${a.title}" ends`);
      if (a.endOn && a.endOn < today && !a.autoRenews) push("expired", a.endOn, `"${a.title}" has ended; mark it expired or renew it`);
    }
    if (a.feeCents && a.paymentDueOn && a.status !== "draft") {
      const settled = (paid.get(a.id) ?? 0) >= a.feeCents;
      if (!settled) {
        const who = a.feeDirection === "in" ? "to you" : "by you";
        if (a.paymentDueOn < today) push("payment_overdue", a.paymentDueOn, `Fee for "${a.title}" was due ${who}`);
        else if (soon(a.paymentDueOn, 7)) push("payment_due", a.paymentDueOn, `Fee for "${a.title}" is due ${who}`);
      }
    }
  }
  return out.sort((x, y) => x.on.localeCompare(y.on));
}

// ---------- merch stock ----------

export interface MoveLike {
  productId: string;
  locationId: string;
  quantity: number;
  reason: MoveReason;
  unitPriceCents?: number | null;
  occurredOn?: string;
  deletedAt?: string | null;
}

export interface StockLevel {
  total: number;
  byLocation: Map<string, number>;
  unitsSold: number;
  /** Sales at their recorded unit price (gross, before fees). */
  salesCents: number;
}

export const emptyStock = (): StockLevel => ({ total: 0, byLocation: new Map(), unitsSold: 0, salesCents: 0 });

export function stockLevels(moves: readonly MoveLike[]): Map<string, StockLevel> {
  const out = new Map<string, StockLevel>();
  for (const m of moves) {
    if (m.deletedAt) continue;
    let s = out.get(m.productId);
    if (!s) out.set(m.productId, (s = emptyStock()));
    s.total += m.quantity;
    s.byLocation.set(m.locationId, (s.byLocation.get(m.locationId) ?? 0) + m.quantity);
    if (m.reason === "sale") {
      s.unitsSold -= m.quantity;
      s.salesCents -= m.quantity * (m.unitPriceCents ?? 0);
    }
  }
  return out;
}

export interface ProductLike {
  id: string;
  reorderThreshold: number | null;
  trackStock: boolean;
  active: boolean;
  deletedAt?: string | null;
}

/** Active, stock-tracked products at or below their reorder threshold. */
export function lowStock<P extends ProductLike>(products: readonly P[], levels: ReadonlyMap<string, StockLevel>): { product: P; onHand: number }[] {
  return products
    .filter((p) => !p.deletedAt && p.active && p.trackStock && p.reorderThreshold !== null)
    .map((product) => ({ product, onHand: levels.get(product.id)?.total ?? 0 }))
    .filter((x) => x.onHand <= x.product.reorderThreshold!)
    .sort((a, b) => a.onHand - b.onHand);
}

/** Gross margin per unit, or null without both prices. */
export const unitMargin = (p: { priceCents: number | null; costCents: number | null }) =>
  p.priceCents !== null && p.costCents !== null ? p.priceCents - p.costCents : null;

/** Two moves (out of one location, into another) for a transfer. */
export function transferMoves(productId: string, fromId: string, toId: string, quantity: number) {
  if (quantity <= 0) throw new Error("Transfer a positive number of items.");
  if (fromId === toId) throw new Error("Pick two different locations.");
  return [
    { productId, locationId: fromId, quantity: -quantity, reason: "transfer" as const },
    { productId, locationId: toId, quantity, reason: "transfer" as const },
  ];
}

// ---------- money linked to a release, product or agreement ----------

export interface LinkMoney {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
}

export const emptyLinkMoney: LinkMoney = { incomeCents: 0, expenseCents: 0, netCents: 0, count: 0 };

/** Income, expenses and net from linked transactions (transfers ignored). */
export function linkMoney(txns: readonly LinkedTxn[]): LinkMoney {
  let incomeCents = 0;
  let expenseCents = 0;
  let count = 0;
  for (const t of txns) {
    if (t.categoryKind === "transfer") continue;
    count++;
    if (t.direction === "in") incomeCents += t.amountCents;
    else expenseCents += t.amountCents;
  }
  return { incomeCents, expenseCents, netCents: incomeCents - expenseCents, count };
}

export const addLinkMoney = (a: LinkMoney, b: LinkMoney): LinkMoney => ({
  incomeCents: a.incomeCents + b.incomeCents,
  expenseCents: a.expenseCents + b.expenseCents,
  netCents: a.netCents + b.netCents,
  count: a.count + b.count,
});

/** Money received against an agreement's fee: income if the artist is paid, expense if the artist pays. */
export const feeSettledCents = (a: { feeDirection: "in" | "out" }, m: LinkMoney) => (a.feeDirection === "in" ? m.incomeCents : m.expenseCents);

/** Release-level status the release should probably have today. */
export function suggestedReleaseStatus(r: { status: ReleaseStatus; releaseOn: string | null }, today: string): ReleaseStatus | null {
  if (r.status === "scheduled" && r.releaseOn && r.releaseOn <= today) return "released";
  return null;
}

// ---------- launch digest ----------

export interface CatalogDigest {
  alerts: AgreementAlert[];
  releasesSoon: { id: string; title: string; releaseOn: string }[];
  lowStock: { id: string; label: string; onHand: number }[];
  empty: boolean;
}

/**
 * The Phase 4 part of the launch digest: agreement alerts within two weeks
 * (or overdue), releases out today or within a week, and low stock.
 */
export function buildCatalogDigest(
  today: string,
  alerts: readonly AgreementAlert[],
  releases: readonly { id: string; title: string; status: ReleaseStatus; releaseOn: string | null }[],
  low: readonly { id: string; label: string; onHand: number }[],
): CatalogDigest {
  const soonAlerts = alerts.filter((a) => a.days <= 14);
  const releasesSoon = releases
    .filter((r) => r.status !== "cancelled" && r.releaseOn && r.releaseOn >= today && daysBetween(today, r.releaseOn) <= 7)
    .map((r) => ({ id: r.id, title: r.title, releaseOn: r.releaseOn! }))
    .sort((a, b) => a.releaseOn.localeCompare(b.releaseOn));
  return { alerts: soonAlerts, releasesSoon, lowStock: [...low], empty: !soonAlerts.length && !releasesSoon.length && !low.length };
}
