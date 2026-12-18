import { describe, expect, it } from "vitest";
import {
  addDays,
  advanceChecklist,
  buildDigest,
  daysBetween,
  dealPay,
  findConflicts,
  gigMoney,
  monthGrid,
  nextStatus,
  owedCents,
  parseTime,
  reminderAt,
  remindersDue,
  shiftMonth,
  tourPerformance,
  type DealLike,
  type DigestGig,
  type PerfGig,
  type TaskLike,
} from "./live";
import { buildIcs, foldLine, icsEscape } from "./ics";
import { buildTourSheet, htmlEscape } from "./tourSheet";

const deal = (over: Partial<DealLike> = {}): DealLike => ({
  dealType: "guarantee",
  guaranteeCents: 50000,
  splitPct: null,
  houseCostsCents: null,
  ticketPriceCents: null,
  ticketsSold: null,
  ...over,
});

describe("dates and times", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(daysBetween("2026-12-18", "2027-01-10")).toBe(23);
  });
  it("reads typed times", () => {
    expect(parseTime("8pm")).toBe("20:00");
    expect(parseTime("8:30 PM")).toBe("20:30");
    expect(parseTime("12am")).toBe("00:00");
    expect(parseTime("12 p.m.")).toBe("12:00");
    expect(parseTime("2030")).toBe("20:30");
    expect(parseTime("19:15")).toBe("19:15");
    expect(parseTime("")).toBe("");
    expect(parseTime("13pm")).toBeNull();
    expect(parseTime("soon")).toBeNull();
  });
  it("builds a Sunday-first month grid", () => {
    const g = monthGrid("2027-01");
    expect(g[0][0]).toBe("2026-12-27");
    expect(g[0][5]).toBe("2027-01-01");
    expect(g.at(-1)!.at(-1)).toBe("2027-02-06");
    expect(monthGrid("2027-02", 1)[0][0]).toBe("2027-02-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
  });
  it("moves along the pipeline", () => {
    expect(nextStatus("hold")).toBe("confirmed");
    expect(nextStatus("paid")).toBeNull();
    expect(nextStatus("cancelled")).toBeNull();
  });
});

describe("deals", () => {
  it("guarantee", () => expect(dealPay(deal()).cents).toBe(50000));
  it("door split after house costs", () => {
    const d = deal({ dealType: "door_split", splitPct: 70, houseCostsCents: 20000, ticketPriceCents: 1500, ticketsSold: 200 });
    // (3000.00 - 200.00) * 70% = 1960.00
    expect(dealPay(d).cents).toBe(196000);
  });
  it("versus takes whichever is higher", () => {
    const low = deal({ dealType: "versus", splitPct: 80, ticketPriceCents: 1000, ticketsSold: 40 });
    expect(dealPay(low)).toMatchObject({ cents: 50000, basis: "guarantee" });
    const high = deal({ dealType: "versus", splitPct: 80, ticketPriceCents: 1000, ticketsSold: 100 });
    expect(dealPay(high).cents).toBe(80000);
  });
  it("tracks money linked to a gig and what is still owed", () => {
    const m = gigMoney([
      { direction: "in", amountCents: 20000, categoryId: "cat_live_fees" },
      { direction: "in", amountCents: 15000, categoryId: "cat_merch_sales" },
      { direction: "in", amountCents: 5000, categoryId: null },
      { direction: "out", amountCents: 8000, categoryId: "cat_travel" },
      { direction: "out", amountCents: 99999, categoryId: "cat_transfer", categoryKind: "transfer" },
    ]);
    expect(m).toEqual({ incomeCents: 40000, expenseCents: 8000, netCents: 32000, feeReceivedCents: 25000 });
    expect(owedCents(deal(), m)).toBe(25000);
    expect(owedCents(deal({ guaranteeCents: 10000 }), m)).toBe(0);
  });
});

describe("conflicts", () => {
  it("flags double-bookings, booked dates and competing holds", () => {
    const c = findConflicts([
      { id: "a", playOn: "2027-01-10", status: "confirmed" },
      { id: "b", playOn: "2027-01-10", status: "advanced" },
      { id: "c", playOn: "2027-01-10", status: "inquiry" },
      { id: "d", playOn: "2027-01-11", status: "hold" },
      { id: "e", playOn: "2027-01-11", status: "hold" },
      { id: "f", playOn: "2027-01-12", status: "confirmed" },
      { id: "g", playOn: "2027-01-12", status: "cancelled" },
      { id: "h", playOn: "2027-01-13", status: "inquiry" },
      { id: "i", playOn: "2027-01-13", status: "inquiry" },
    ]);
    expect(c.get("a")).toEqual({ kind: "double_booked", others: ["b", "c"] });
    expect(c.get("c")).toEqual({ kind: "date_taken", others: ["a", "b"] });
    expect(c.get("d")).toEqual({ kind: "hold_clash", others: ["e"] });
    expect(c.has("f")).toBe(false);
    expect(c.has("h")).toBe(false);
  });
});

describe("advance checklist and reminders", () => {
  it("builds keyed tasks relative to the show date", () => {
    const list = advanceChecklist({ id: "g1", playOn: "2027-01-10", depositCents: 10000, depositDueOn: "2026-12-20", depositReceivedOn: null }, "Mohawk");
    expect(list[0]).toEqual({ autoKey: "gig:g1:deposit", title: "Check the deposit from Mohawk arrived", dueOn: "2026-12-20" });
    expect(list.find((t) => t.autoKey === "gig:g1:times")?.dueOn).toBe("2027-01-03");
    expect(new Set(list.map((t) => t.autoKey)).size).toBe(list.length);
    expect(advanceChecklist({ id: "g1", playOn: "2027-01-10", depositCents: 10000, depositDueOn: "2026-12-20", depositReceivedOn: "2026-12-19" }, "X").some((t) => t.autoKey.endsWith("deposit"))).toBe(false);
  });
  const task = (over: Partial<TaskLike>): TaskLike => ({ id: "t", title: "T", dueOn: "2026-12-18", dueTime: null, remind: true, notifiedAt: null, doneAt: null, ...over });
  it("fires reminders at the due time or 9 AM", () => {
    expect(reminderAt(task({}))).toEqual(new Date(2026, 11, 18, 9, 0));
    const now = new Date(2026, 11, 18, 10, 0);
    const due = remindersDue(
      [
        task({ id: "a" }),
        task({ id: "b", dueTime: "11:00" }),
        task({ id: "c", notifiedAt: "x" }),
        task({ id: "d", doneAt: "x" }),
        task({ id: "e", remind: false }),
        task({ id: "f", dueOn: null }),
        task({ id: "g", dueOn: "2026-12-17", dueTime: "23:00" }),
      ],
      now,
    );
    expect(due.map((t) => t.id)).toEqual(["a", "g"]);
  });
  it("builds the launch digest", () => {
    const gig = (over: Partial<DigestGig>): DigestGig => ({ id: "g", playOn: "2026-12-19", status: "confirmed", label: "G", depositCents: null, depositDueOn: null, depositReceivedOn: null, currency: "USD", ...over });
    const d = buildDigest(
      "2026-12-18",
      [task({ id: "late", dueOn: "2026-12-10" }), task({ id: "now" }), task({ id: "later", dueOn: "2026-12-30" }), task({ id: "done", dueOn: "2026-12-01", doneAt: "x" })],
      [
        gig({ id: "tomorrow" }),
        gig({ id: "far", playOn: "2027-02-01", depositCents: 10000, depositDueOn: "2026-12-22" }),
        gig({ id: "paid-dep", playOn: "2027-02-02", depositCents: 10000, depositDueOn: "2026-12-22", depositReceivedOn: "2026-12-01" }),
        gig({ id: "old", playOn: "2026-12-01", status: "played" }),
        gig({ id: "recent", playOn: "2026-12-15", status: "played" }),
        gig({ id: "hold", playOn: "2026-12-18", status: "hold" }),
      ],
    );
    expect(d.overdue.map((t) => t.id)).toEqual(["late"]);
    expect(d.dueToday.map((t) => t.id)).toEqual(["now"]);
    expect(d.showsSoon.map((g) => g.id)).toEqual(["tomorrow"]);
    expect(d.depositsDue.map((g) => g.id)).toEqual(["far"]);
    expect(d.unsettled.map((g) => g.id)).toEqual(["old"]);
    expect(d.empty).toBe(false);
    expect(buildDigest("2026-12-18", [], []).empty).toBe(true);
  });
});

describe("Tour Performance", () => {
  const g = (over: Partial<PerfGig>): PerfGig => ({
    ...deal(),
    id: "g",
    label: "G",
    city: "Austin",
    playOn: "2027-01-10",
    status: "played",
    currency: "USD",
    capacity: 200,
    comps: 10,
    ticketPriceCents: 1500,
    ticketsSold: 150,
    ...over,
  });
  it("totals attendance, fill, deal and linked money in one currency", () => {
    const money = new Map([
      ["a", { incomeCents: 60000, expenseCents: 10000, netCents: 50000, feeReceivedCents: 50000 }],
      ["b", { incomeCents: 30000, expenseCents: 40000, netCents: -10000, feeReceivedCents: 30000 }],
    ]);
    const s = tourPerformance(
      [
        g({ id: "a" }),
        g({ id: "b", city: "Dallas", playOn: "2027-01-11", status: "paid", ticketsSold: 90, comps: 0, capacity: 100 }),
        g({ id: "c", status: "confirmed" }),
        g({ id: "d", currency: "CAD", city: "Toronto", ticketsSold: null, comps: null }),
      ],
      money,
      "USD",
    );
    expect(s.shows).toBe(3);
    expect(s.otherCurrency).toBe(1);
    expect(s.attendance).toBe(250);
    expect(s.rows[0].fillPct).toBe(80);
    expect(s.avgFillPct).toBe(85);
    expect(s.grossCents).toBe(150 * 1500 + 90 * 1500);
    expect(s.netCents).toBe(40000);
    expect(s.byCity[0]).toEqual({ key: "Austin", label: "Austin", cents: 50000 });
    expect(tourPerformance([g({ id: "c", status: "confirmed" })], money, "USD", true).shows).toBe(1);
  });
});

describe("calendar export", () => {
  it("escapes and folds lines", () => {
    expect(icsEscape("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
    const long = "DESCRIPTION:" + "x".repeat(200);
    const folded = foldLine(long);
    expect(folded.split("\r\n ").every((p) => new TextEncoder().encode(p).length <= 75)).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe(long);
  });
  it("writes timed and all-day events", () => {
    const ics = buildIcs(
      [
        { uid: "g1@musiccrm", title: "Show: Mohawk, Austin", date: "2027-01-10", start: "21:30", minutes: 60, location: "912 Red River St, Austin", status: "CONFIRMED" },
        { uid: "t1@musiccrm", title: "Send advance", date: "2026-12-31" },
      ],
      new Date("2026-12-18T12:00:00Z"),
    );
    expect(ics).toContain("DTSTART:20270110T213000\r\nDTEND:20270110T223000");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101");
    expect(ics).toContain("SUMMARY:Show: Mohawk\\, Austin");
    expect(ics).toContain("DTSTAMP:20261218T120000Z");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});

describe("Tour Sheet", () => {
  it("escapes content and hides money unless asked", () => {
    const gig = {
      playOn: "2027-01-10",
      status: "advanced" as const,
      venue: "Mohawk <Indoor>",
      city: "Austin",
      doorsAt: "19:00",
      setAt: "21:30",
      setMinutes: 45,
      dealType: "guarantee" as const,
      currency: "USD",
      guaranteeCents: 50000,
      rider: "Water\nTowels",
      contacts: [{ role: "Promoter", name: "Sam", phone: "555-0100" }],
    };
    const html = buildTourSheet([gig], { title: "Winter run", includeMoney: false, generatedOn: "2026-12-18" });
    expect(html).toContain("Mohawk &lt;Indoor&gt;");
    expect(html).toContain("Water<br>Towels");
    expect(html).toContain("Sam · 555-0100");
    expect(html).not.toContain("Guarantee $500");
    expect(buildTourSheet([gig], { title: "x", includeMoney: true, generatedOn: "" })).toMatch(/Guarantee \$500\.00/);
    expect(htmlEscape(`"'&`)).toBe("&quot;&#39;&amp;");
  });
});
