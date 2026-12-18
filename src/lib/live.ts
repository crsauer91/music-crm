// Live helpers for Phase 3: the booking pipeline, deal math, double-booking
// detection, advance checklists, reminders, the launch digest, the calendar
// grid and Tour Performance. Pure functions, so the screens and tests share them.
// Dates are local YYYY-MM-DD strings, times local HH:MM, money whole cents.

import type { DealType, GigStatus } from "../db/schema";

// ---------- statuses ----------

export const pipeline: readonly GigStatus[] = ["inquiry", "hold", "confirmed", "advanced", "played", "paid"];

export const statusLabels: Record<GigStatus, string> = {
  inquiry: "Inquiry",
  hold: "Hold",
  confirmed: "Confirmed",
  advanced: "Advanced",
  played: "Played",
  paid: "Paid",
  cancelled: "Cancelled",
};

export const statusHelp: Record<GigStatus, string> = {
  inquiry: "Talking about a date",
  hold: "Date penciled in",
  confirmed: "Deal agreed",
  advanced: "Times, rider and contacts confirmed",
  played: "Show happened, not settled yet",
  paid: "Settled and paid in full",
  cancelled: "Not happening",
};

/** Statuses where the date is really taken. */
export const firmStatuses: ReadonlySet<GigStatus> = new Set(["confirmed", "advanced", "played", "paid"]);

export const dealLabels: Record<DealType, string> = {
  guarantee: "Guarantee",
  door_split: "Door split",
  versus: "Guarantee vs. door split",
  none: "No fee",
};

export const nextStatus = (s: GigStatus): GigStatus | null => {
  const i = pipeline.indexOf(s);
  return i >= 0 && i < pipeline.length - 1 ? pipeline[i + 1] : null;
};

// ---------- dates ----------

const toUtc = (d: string) => {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, day);
};
const fromUtc = (t: number) => new Date(t).toISOString().slice(0, 10);

export const addDays = (d: string, n: number) => fromUtc(toUtc(d) + n * 86_400_000);
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);

/** "Fri, Jan 10" (or "Fri, Jan 10, 2027" with the year). */
export function formatDay(d: string, withYear = false): string {
  return new Date(toUtc(d)).toLocaleDateString(undefined, {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
  });
}

/** "20:30" -> "8:30 PM" in the computer's locale. */
export function formatTime(t: string | null | undefined): string {
  if (!t) return "";
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return t;
  return new Date(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2]))).toLocaleTimeString(undefined, { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
}

/** Accepts "8pm", "8:30 pm", "20:30", "2030" and returns "HH:MM", or null. Empty input returns "". */
export function parseTime(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/\./g, "");
  if (!s) return "";
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.[0];
  if (min > 59 || h > 24 || (ap && (h < 1 || h > 12))) return null;
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  if (h === 24) h = 0;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// ---------- deals ----------

export interface DealLike {
  dealType: DealType;
  guaranteeCents: number | null;
  splitPct: number | null;
  houseCostsCents: number | null;
  ticketPriceCents: number | null;
  ticketsSold: number | null;
}

export const ticketGross = (g: Pick<DealLike, "ticketPriceCents" | "ticketsSold">) => (g.ticketPriceCents ?? 0) * (g.ticketsSold ?? 0);

/**
 * What the artist is owed under the deal, from what is known so far.
 * A door split with no ticket count yet is owed 0 (shown as "depends on the door").
 */
export function dealPay(g: DealLike): { cents: number; split: number; basis: string } {
  const guarantee = g.guaranteeCents ?? 0;
  const net = Math.max(0, ticketGross(g) - (g.houseCostsCents ?? 0));
  const split = Math.round((net * (g.splitPct ?? 0)) / 100);
  switch (g.dealType) {
    case "guarantee":
      return { cents: guarantee, split: 0, basis: "guarantee" };
    case "door_split":
      return { cents: split, split, basis: "door split" };
    case "versus":
      return split > guarantee ? { cents: split, split, basis: "door split (beat the guarantee)" } : { cents: guarantee, split, basis: "guarantee" };
    default:
      return { cents: 0, split: 0, basis: "no fee" };
  }
}

// ---------- money linked to a gig ----------

/** Categories that count toward what the venue or promoter owes (fee and door money). */
export const feeCategoryIds: ReadonlySet<string> = new Set(["cat_live_fees", "cat_ticket_sales"]);

export interface LinkedTxn {
  direction: "in" | "out";
  amountCents: number;
  categoryId: string | null;
  categoryKind?: "income" | "expense" | "transfer" | null;
}

export interface GigMoney {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  /** Income that pays the deal: fee and ticket categories, or uncategorized. */
  feeReceivedCents: number;
}

export function gigMoney(txns: readonly LinkedTxn[]): GigMoney {
  let incomeCents = 0;
  let expenseCents = 0;
  let feeReceivedCents = 0;
  for (const t of txns) {
    if (t.categoryKind === "transfer") continue;
    if (t.direction === "in") {
      incomeCents += t.amountCents;
      if (!t.categoryId || feeCategoryIds.has(t.categoryId)) feeReceivedCents += t.amountCents;
    } else expenseCents += t.amountCents;
  }
  return { incomeCents, expenseCents, netCents: incomeCents - expenseCents, feeReceivedCents };
}

export const emptyMoney: GigMoney = { incomeCents: 0, expenseCents: 0, netCents: 0, feeReceivedCents: 0 };

/** Still owed on the deal (never negative). */
export const owedCents = (deal: DealLike, money: GigMoney) => Math.max(0, dealPay(deal).cents - money.feeReceivedCents);

// ---------- conflicts ----------

export type ConflictKind = "double_booked" | "date_taken" | "hold_clash";

export interface Conflict {
  kind: ConflictKind;
  others: string[];
}

export const conflictLabels: Record<ConflictKind, string> = {
  double_booked: "Double-booked",
  date_taken: "Date already booked",
  hold_clash: "Other holds on this date",
};

/**
 * Finds gigs that share a date. Two confirmed (or later) gigs are double-booked;
 * an inquiry or hold on a date that is already booked is flagged too; several
 * holds on an open date are noted so the hold order can be checked.
 */
export function findConflicts(gigs: readonly { id: string; playOn: string; status: GigStatus }[]): Map<string, Conflict> {
  const byDate = new Map<string, { id: string; status: GigStatus }[]>();
  for (const g of gigs) {
    if (g.status === "cancelled") continue;
    byDate.set(g.playOn, [...(byDate.get(g.playOn) ?? []), g]);
  }
  const out = new Map<string, Conflict>();
  for (const day of byDate.values()) {
    if (day.length < 2) continue;
    const firm = day.filter((g) => firmStatuses.has(g.status));
    const holds = day.filter((g) => g.status === "hold");
    const others = (id: string) => day.filter((g) => g.id !== id).map((g) => g.id);
    if (firm.length >= 2) firm.forEach((g) => out.set(g.id, { kind: "double_booked", others: others(g.id) }));
    if (firm.length >= 1) day.filter((g) => !firmStatuses.has(g.status)).forEach((g) => out.set(g.id, { kind: "date_taken", others: firm.map((f) => f.id) }));
    else if (holds.length >= 2) holds.forEach((g) => out.set(g.id, { kind: "hold_clash", others: holds.filter((h) => h.id !== g.id).map((h) => h.id) }));
  }
  return out;
}

// ---------- advance checklist ----------

export interface TemplateTask {
  autoKey: string;
  title: string;
  dueOn: string;
}

/** The standard advance checklist for a confirmed gig, keyed so it is only ever added once. */
export function advanceChecklist(g: { id: string; playOn: string; depositCents: number | null; depositDueOn: string | null; depositReceivedOn: string | null }, where: string): TemplateTask[] {
  const at = (days: number) => addDays(g.playOn, days);
  const list: TemplateTask[] = [
    { autoKey: `gig:${g.id}:advance`, title: `Send advance email to ${where}`, dueOn: at(-21) },
    { autoKey: `gig:${g.id}:rider`, title: `Send stage plot, input list and rider to ${where}`, dueOn: at(-14) },
    { autoKey: `gig:${g.id}:promo`, title: `Post show announcement for ${where}`, dueOn: at(-14) },
    { autoKey: `gig:${g.id}:times`, title: `Confirm load-in, soundcheck and set times with ${where}`, dueOn: at(-7) },
    { autoKey: `gig:${g.id}:guests`, title: `Send guest list to ${where}`, dueOn: at(-2) },
    { autoKey: `gig:${g.id}:settle`, title: `Settle up and collect payment at ${where}`, dueOn: g.playOn },
    { autoKey: `gig:${g.id}:thanks`, title: `Thank the promoter and log how ${where} went`, dueOn: at(2) },
  ];
  if (g.depositCents && g.depositDueOn && !g.depositReceivedOn) {
    list.unshift({ autoKey: `gig:${g.id}:deposit`, title: `Check the deposit from ${where} arrived`, dueOn: g.depositDueOn });
  }
  return list;
}

// ---------- reminders ----------

export interface TaskLike {
  id: string;
  title: string;
  dueOn: string | null;
  dueTime: string | null;
  remind: boolean;
  notifiedAt: string | null;
  doneAt: string | null;
  deletedAt?: string | null;
}

/** When a task's reminder fires: its due time, or 9:00 in the morning on the due date. */
export function reminderAt(t: Pick<TaskLike, "dueOn" | "dueTime">): Date | null {
  if (!t.dueOn) return null;
  const [y, m, d] = t.dueOn.split("-").map(Number);
  const [hh, mm] = (t.dueTime || "09:00").split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

/** Tasks whose reminder time has passed and that have not been notified yet. */
export function remindersDue<T extends TaskLike>(tasks: readonly T[], now: Date): T[] {
  return tasks.filter((t) => {
    if (!t.remind || t.doneAt || t.notifiedAt || t.deletedAt) return false;
    const at = reminderAt(t);
    return !!at && at.getTime() <= now.getTime();
  });
}

// ---------- launch digest ----------

export interface DigestGig {
  id: string;
  playOn: string;
  status: GigStatus;
  label: string;
  depositCents: number | null;
  depositDueOn: string | null;
  depositReceivedOn: string | null;
  currency: string;
}

export interface Digest {
  overdue: TaskLike[];
  dueToday: TaskLike[];
  showsSoon: DigestGig[];
  depositsDue: DigestGig[];
  unsettled: DigestGig[];
  empty: boolean;
}

/**
 * What needs attention when the app opens: overdue and today's tasks, shows
 * today and tomorrow, deposits due within a week, and shows played more than
 * a week ago that are still not marked paid.
 */
export function buildDigest(today: string, tasks: readonly TaskLike[], gigs: readonly DigestGig[]): Digest {
  const open = tasks.filter((t) => !t.doneAt && !t.deletedAt && t.dueOn);
  const overdue = open.filter((t) => t.dueOn! < today).sort((a, b) => a.dueOn!.localeCompare(b.dueOn!));
  const dueToday = open.filter((t) => t.dueOn === today);
  const live = gigs.filter((g) => g.status !== "cancelled");
  const showsSoon = live.filter((g) => firmStatuses.has(g.status) && (g.playOn === today || g.playOn === addDays(today, 1))).sort((a, b) => a.playOn.localeCompare(b.playOn));
  const depositsDue = live.filter(
    (g) => g.status !== "inquiry" && g.depositCents && g.depositDueOn && !g.depositReceivedOn && g.depositDueOn <= addDays(today, 7),
  );
  const unsettled = live.filter((g) => g.status === "played" && g.playOn <= addDays(today, -7));
  return {
    overdue,
    dueToday,
    showsSoon,
    depositsDue,
    unsettled,
    empty: !overdue.length && !dueToday.length && !showsSoon.length && !depositsDue.length && !unsettled.length,
  };
}

// ---------- calendar ----------

/** Weeks (Sunday first) covering the month, as 7-day arrays of YYYY-MM-DD. */
export function monthGrid(month: string, weekStartsOn: 0 | 1 = 0): string[][] {
  const first = `${month.slice(0, 7)}-01`;
  const dow = new Date(toUtc(first)).getUTCDay();
  let d = addDays(first, -((dow - weekStartsOn + 7) % 7));
  const weeks: string[][] = [];
  do {
    const w: string[] = [];
    for (let i = 0; i < 7; i++) {
      w.push(d);
      d = addDays(d, 1);
    }
    weeks.push(w);
  } while (d.slice(0, 7) === month.slice(0, 7));
  return weeks;
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

// ---------- Tour Performance ----------

export interface PerfGig extends DealLike {
  id: string;
  label: string;
  city: string | null;
  playOn: string;
  status: GigStatus;
  currency: string;
  capacity: number | null;
  comps: number | null;
}

export interface PerfRow {
  id: string;
  label: string;
  city: string | null;
  playOn: string;
  status: GigStatus;
  currency: string;
  capacity: number | null;
  attendance: number | null;
  fillPct: number | null;
  grossCents: number;
  dealCents: number;
  money: GigMoney;
}

export interface PerfSummary {
  rows: PerfRow[];
  shows: number;
  attendance: number;
  avgFillPct: number | null;
  grossCents: number;
  dealCents: number;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  /** Gigs left out of the money totals because they are in another currency. */
  otherCurrency: number;
  byCity: { key: string; label: string; cents: number }[];
}

/**
 * Tour Performance for played or paid gigs (or all non-cancelled gigs with
 * includeUpcoming). Attendance is tickets sold plus comps; fill is attendance
 * over capacity. Money totals only add gigs in the chosen currency.
 */
export function tourPerformance(gigs: readonly PerfGig[], moneyByGig: ReadonlyMap<string, GigMoney>, currency: string, includeUpcoming = false): PerfSummary {
  const pick = gigs.filter((g) => (includeUpcoming ? g.status !== "cancelled" : g.status === "played" || g.status === "paid"));
  const rows: PerfRow[] = pick
    .map((g) => {
      const attendance = g.ticketsSold === null && g.comps === null ? null : (g.ticketsSold ?? 0) + (g.comps ?? 0);
      return {
        id: g.id,
        label: g.label,
        city: g.city,
        playOn: g.playOn,
        status: g.status,
        capacity: g.capacity,
        attendance,
        fillPct: attendance !== null && g.capacity ? Math.round((attendance / g.capacity) * 100) : null,
        grossCents: ticketGross(g),
        dealCents: dealPay(g).cents,
        money: moneyByGig.get(g.id) ?? emptyMoney,
        currency: g.currency,
      };
    })
    .sort((a, b) => a.playOn.localeCompare(b.playOn));
  const same = rows.filter((r) => r.currency === currency);
  const sum = (f: (r: PerfRow) => number) => same.reduce((s, r) => s + f(r), 0);
  const fills = rows.filter((r) => r.fillPct !== null).map((r) => r.fillPct!);
  const cityNet = new Map<string, number>();
  for (const r of same) cityNet.set(r.city || "Unknown city", (cityNet.get(r.city || "Unknown city") ?? 0) + r.money.netCents);
  return {
    rows,
    shows: rows.length,
    attendance: rows.reduce((s, r) => s + (r.attendance ?? 0), 0),
    avgFillPct: fills.length ? Math.round(fills.reduce((a, b) => a + b, 0) / fills.length) : null,
    grossCents: sum((r) => r.grossCents),
    dealCents: sum((r) => r.dealCents),
    incomeCents: sum((r) => r.money.incomeCents),
    expenseCents: sum((r) => r.money.expenseCents),
    netCents: sum((r) => r.money.netCents),
    otherCurrency: rows.length - same.length,
    byCity: [...cityNet.entries()].map(([k, cents]) => ({ key: k, label: k, cents })).sort((a, b) => b.cents - a.cents),
  };
}
