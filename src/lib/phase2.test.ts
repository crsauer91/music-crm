import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { buildFinancePack } from "./financePack";
import { addMonths, formatMoney, matchRule, monthEnd, parseMoney, reconcileSummary, revenueBreakdown, royaltyStatus, type BreakdownTxn } from "./money";
import {
  autoMapStatement,
  combineHashes,
  detectStatementPreset,
  parseStatementDate,
  planStatementImport,
  statementPresets,
  statementRowHashes,
  type StatementOptions,
} from "./statementImport";

describe("parseMoney", () => {
  it.each([
    ["$1,234.56", 123456],
    ["-12.00", -1200],
    ["(12.00)", -1200],
    ["12.00-", -1200],
    ["1.234,56", 123456],
    ["12,50", 1250],
    ["1,234", 123400],
    ["1 234,56 €", 123456],
    ["USD 5", 500],
    ["+0.004567", 0],
    ["0.129", 13],
    ["-$3.50", -350],
    ["", null],
    ["abc", null],
  ])("%s -> %s", (input, cents) => expect(parseMoney(input)).toBe(cents));
  it("formats", () => expect(formatMoney(-123456, "USD")).toMatch(/1,234\.56/));
});

describe("dates", () => {
  it("reads statement date formats", () => {
    expect(parseStatementDate("2024-05-01 10:00:00")).toBe("2024-05-01");
    expect(parseStatementDate("2024-05")).toBe("2024-05-01");
    expect(parseStatementDate("05/04/2024")).toBe("2024-05-04");
    expect(parseStatementDate("05/04/2024", "dmy")).toBe("2024-04-05");
    expect(parseStatementDate("25/04/2024")).toBe("2024-04-25");
    expect(parseStatementDate("1 May 2024")).toBe("2024-05-01");
    expect(parseStatementDate("May 3, 2024")).toBe("2024-05-03");
    expect(parseStatementDate("Jun 2024")).toBe("2024-06-01");
    expect(parseStatementDate("later")).toBeNull();
  });
  it("month math", () => {
    expect(monthEnd("2024-02-10")).toBe("2024-02-29");
    expect(addMonths("2024-11-15", 3)).toBe("2025-02-01");
    expect(addMonths("2024-01-15", -1)).toBe("2023-12-01");
  });
});

describe("rules", () => {
  const rules = [
    { id: "1", matchText: "shell", direction: "out" as const, categoryId: "cat_vehicle", organizationId: null, priority: 100 },
    { id: "2", matchText: "distrokid", direction: null, categoryId: "cat_streaming", organizationId: "o", priority: 100 },
    { id: "3", matchText: "distrokid fee", direction: null, categoryId: "cat_platform_fees", organizationId: null, priority: 100 },
  ];
  it("matches by text and direction, preferring the longest text", () => {
    expect(matchRule("SHELL OIL 1234", "out", rules)?.categoryId).toBe("cat_vehicle");
    expect(matchRule("SHELL refund", "in", rules)).toBeNull();
    expect(matchRule("DistroKid fee annual", "out", rules)?.categoryId).toBe("cat_platform_fees");
    expect(matchRule("Payout DISTROKID", "in", rules)?.organizationId).toBe("o");
  });
});

const opts = (headers: string[], rows: string[][], hashes: string[], over: Partial<StatementOptions> = {}): StatementOptions => {
  const preset = over.preset ?? detectStatementPreset(headers);
  let n = 0;
  return {
    headers,
    rows,
    hashes,
    mapping: autoMapStatement(headers, preset),
    preset,
    accountId: "acc",
    currency: "USD",
    dateOrder: "mdy",
    invertSigns: false,
    groupMonthly: !!preset.groupMonthly,
    now: "2026-12-18T00:00:00Z",
    newId: () => `id${++n}`,
    ...over,
  };
};
const ctx = (seen: string[] = []) => ({
  categories: [{ id: "cat_gear", name: "Gear and instruments" }],
  rules: [{ id: "r", matchText: "guitar center", direction: "out" as const, categoryId: "cat_gear", organizationId: null, priority: 100 }],
  seenHashes: new Set(seen),
});

describe("statement import", () => {
  it("imports a bank statement with debit and credit columns", async () => {
    const csv = parseCsv("Date,Description,Debit,Credit,Balance\n12/01/2026,MOHAWK AUSTIN GIG,,500.00,1500\n12/02/2026,GUITAR CENTER #12,129.99,,1370.01\n12/02/2026,COFFEE,4.50,,\n12/02/2026,COFFEE,4.50,,\n12/03/2026,PENDING,,,\n");
    expect(detectStatementPreset(csv.headers).id).toBe("bank");
    const hashes = await statementRowHashes("acc", csv.rows);
    expect(new Set(hashes).size).toBe(5); // two identical coffees still get different hashes
    const plan = planStatementImport(opts(csv.headers, csv.rows, hashes), ctx());
    expect(plan.counts).toMatchObject({ created: 4, invalid: 1 });
    expect(plan.transactions[0]).toMatchObject({ occurredOn: "2026-12-01", direction: "in", amountCents: 50000, accountId: "acc", sourcePlatform: "Bank" });
    expect(plan.transactions[1]).toMatchObject({ direction: "out", amountCents: 12999, categoryId: "cat_gear" });
    expect(plan.totals).toEqual({ inCents: 50000, outCents: 13899 });

    // Importing the same file again skips every row.
    const again = planStatementImport(opts(csv.headers, csv.rows, hashes), ctx(plan.transactions.map((t) => t.rowHash!)));
    expect(again.counts.created).toBe(0);
    expect(again.counts.alreadyImported).toBe(4);
  });

  it("uses the signed amount, a type column and inverted card signs", async () => {
    const csv = parseCsv("Posted Date,Payee,Amount,Type,Category\n2026-12-05,Venue deposit,250,Credit,\n2026-12-06,Guitar strings,12.5,Debit,Gear and instruments\n");
    const hashes = await statementRowHashes("acc", csv.rows);
    const plan = planStatementImport(opts(csv.headers, csv.rows, hashes), ctx());
    expect(plan.transactions.map((t) => [t.direction, t.amountCents, t.categoryId ?? null])).toEqual([
      ["in", 25000, null],
      ["out", 1250, "cat_gear"],
    ]);
    const card = parseCsv("Date,Description,Amount\n2026-12-07,Hotel,180.00\n2026-12-08,Payment thank you,-180.00\n");
    const inv = planStatementImport(opts(card.headers, card.rows, await statementRowHashes("acc", card.rows), { invertSigns: true }), ctx());
    expect(inv.transactions.map((t) => t.direction)).toEqual(["out", "in"]);
  });

  it("splits PayPal fees and skips pending rows", async () => {
    const csv = parseCsv(
      'Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,From Email Address,Transaction ID\n12/10/2026,10:00:00,PST,Ada Fan,Website Payment,Completed,USD,"25.00","-1.03","23.97",ada@example.com,9AB\n12/11/2026,10:00:00,PST,Bo,Website Payment,Pending,USD,10.00,0,10.00,bo@example.com,9AC\n',
    );
    const preset = detectStatementPreset(csv.headers);
    expect(preset.id).toBe("paypal");
    const plan = planStatementImport(opts(csv.headers, csv.rows, await statementRowHashes("pp", csv.rows)), ctx());
    expect(plan.counts).toMatchObject({ created: 1, fees: 1, skippedStatus: 1 });
    expect(plan.transactions[0]).toMatchObject({ direction: "in", amountCents: 2500, externalId: "9AB", sourcePlatform: "PayPal" });
    expect(plan.transactions[1]).toMatchObject({ direction: "out", amountCents: 103, categoryId: "cat_payment_fees" });
  });

  it("combines a DistroKid report into one transaction per month", async () => {
    const csv = parseCsv(
      "Reporting Date,Sale Month,Store,Artist,Title,ISRC,UPC,Quantity,Team Percentage,Song/Album,Country of Sale,Songwriter Royalties Withheld,Earnings (USD)\n" +
        "2026-12-01,2026-09,Spotify,Me,Song A,X,Y,1000,100,Song,US,0,3.123456\n" +
        "2026-12-01,2026-09,Apple Music,Me,Song A,X,Y,100,100,Song,US,0,0.80\n" +
        "2026-12-01,2026-10,Spotify,Me,Song B,X,Y,10,100,Song,GB,0,0.05\n",
    );
    const preset = detectStatementPreset(csv.headers);
    expect(preset.id).toBe("distrokid");
    const hashes = await statementRowHashes(null, csv.rows);
    const plan = planStatementImport(opts(csv.headers, csv.rows, hashes, { accountId: null }), ctx());
    expect(plan.transactions).toHaveLength(2);
    expect(plan.transactions[0]).toMatchObject({ occurredOn: "2026-09-30", amountCents: 392, categoryId: "cat_streaming", description: "DistroKid earnings 2026-09" });
    expect(plan.transactions[0].notes).toContain("Spotify, Apple Music");
    const again = planStatementImport(opts(csv.headers, csv.rows, hashes, { accountId: null }), ctx(plan.transactions.map((t) => t.rowHash!)));
    expect(again.counts.created).toBe(0);
  });

  it("recognises Stripe and Bandcamp", () => {
    expect(detectStatementPreset(["id", "Created (UTC)", "Amount", "Amount Refunded", "Currency", "Fee", "Description", "Status"]).id).toBe("stripe");
    expect(detectStatementPreset(["date", "paid to", "item type", "item name", "item total", "transaction fee", "net amount"]).id).toBe("bandcamp");
    expect(statementPresets.at(-1)!.id).toBe("bank");
    expect(combineHashes(["a", "b"])).toBe(combineHashes(["b", "a"]));
  });

  it("explains a missing date or amount column", () => {
    const plan = planStatementImport(opts(["Foo"], [["x"]], ["h"]), ctx());
    expect(plan.counts.invalid).toBe(1);
    expect(plan.issues[0].message).toMatch(/date/);
  });
});

describe("reconciliation", () => {
  it("finds the difference to the statement balance", () => {
    const txns = [
      { id: "a", direction: "in" as const, amountCents: 50000, cleared: true, reconciliationId: "old" },
      { id: "b", direction: "out" as const, amountCents: 12999, cleared: true, reconciliationId: null },
      { id: "c", direction: "out" as const, amountCents: 450, cleared: false, reconciliationId: null },
    ];
    const s = reconcileSummary(100000, txns, 137001);
    expect(s.clearedBalance).toBe(137001);
    expect(s.difference).toBe(0);
    expect(s).toMatchObject({ clearedIn: 0, clearedOut: 12999, unclearedCount: 1 });
    expect(reconcileSummary(100000, txns, 136551).difference).toBe(-450);
  });
});

describe("royalties", () => {
  it("status", () => {
    expect(royaltyStatus(10000, 10000, "2026-01-01", "2026-12-18")).toBe("paid");
    expect(royaltyStatus(10000, 5000, "2027-01-01", "2026-12-18")).toBe("partial");
    expect(royaltyStatus(10000, 5000, "2026-11-01", "2026-12-18")).toBe("overdue");
    expect(royaltyStatus(10000, 0, null, "2026-12-18")).toBe("expected");
    expect(royaltyStatus(0, 1200, null, "2026-12-18")).toBe("paid");
  });
});

describe("revenue breakdown", () => {
  const cats = [
    { id: "live", name: "Live", kind: "income" as const },
    { id: "gear", name: "Gear", kind: "expense" as const },
    { id: "xfer", name: "Transfer", kind: "transfer" as const },
  ];
  const t = (occurredOn: string, direction: "in" | "out", amountCents: number, categoryId: string | null, extra: Partial<BreakdownTxn> = {}): BreakdownTxn => ({
    occurredOn,
    direction,
    amountCents,
    currency: "USD",
    categoryId,
    sourcePlatform: null,
    organizationId: null,
    ...extra,
  });
  it("totals income, expenses and refunds by month, leaving out transfers", () => {
    const b = revenueBreakdown(
      [
        t("2026-10-03", "in", 50000, "live", { organizationId: "o1", sourcePlatform: "Bank" }),
        t("2026-11-03", "out", 20000, "gear"),
        t("2026-11-09", "in", 5000, "gear"), // refund
        t("2026-11-10", "out", 100000, "xfer"),
        t("2026-11-11", "out", 1000, null),
        t("2026-11-12", "in", 999, "live", { currency: "EUR" }),
        t("2027-01-01", "in", 1, "live"),
      ],
      cats,
      new Map([["o1", "Mohawk"]]),
      { from: "2026-10-01", to: "2026-12-31", currency: "USD" },
    );
    expect(b).toMatchObject({ income: 50000, expenses: 16000, net: 34000, transferCount: 1, uncategorizedCount: 1 });
    expect(b.months.map((m) => m.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(b.months[1]).toMatchObject({ income: 0, expenses: 16000 });
    expect(b.expensesByCategory[0]).toMatchObject({ label: "Gear", cents: 15000 });
    expect(b.incomeByPayer[0]).toMatchObject({ label: "Mohawk", cents: 50000 });
    expect(b.incomeBySource[0]).toMatchObject({ label: "Bank" });
  });
});

describe("finance pack", () => {
  it("builds CSVs and receipt names for the date range", () => {
    const base = { currency: "USD", accountName: "Checking", partyName: null, sourcePlatform: "Bank", cleared: true, reconciled: false, notes: null };
    const pack = buildFinancePack(
      [
        { ...base, id: "1", occurredOn: "2026-11-02", direction: "out", amountCents: 4210, description: "Shell / fuel", categoryName: "Vehicle and fuel", categoryKind: "expense", taxCategory: "car_truck" },
        { ...base, id: "2", occurredOn: "2026-11-05", direction: "in", amountCents: 50000, description: "Gig, Mohawk", categoryName: "Live performance fees", categoryKind: "income", taxCategory: "gross_receipts" },
        { ...base, id: "3", occurredOn: "2026-11-06", direction: "out", amountCents: 999, description: "Strings", categoryName: null, categoryKind: null, taxCategory: null },
        { ...base, id: "4", occurredOn: "2026-12-05", direction: "in", amountCents: 1, description: "Out of range", categoryName: null, categoryKind: null, taxCategory: null },
      ],
      [{ recordId: "1", fileName: "IMG_0001.JPG", storedPath: "receipts/2026-11/abc-IMG_0001.JPG" }],
      { from: "2026-11-01", to: "2026-11-30", appVersion: "0.3.0", generatedAt: "2026-12-18" },
    );
    expect(pack.counts).toEqual({ transactions: 3, receipts: 1, missingReceipts: 1 });
    expect(pack.files[0].export_name).toBe("2026-11-02 Shell fuel 42.10.jpg");
    const tx = parseCsv(pack.texts[0].contents);
    expect(tx.rows).toHaveLength(3);
    expect(tx.rows[0][tx.headers.indexOf("Amount")]).toBe("-42.10");
    expect(tx.rows[0][tx.headers.indexOf("Receipts")]).toBe("receipts/2026-11-02 Shell fuel 42.10.jpg");
    const cats = parseCsv(pack.texts[1].contents);
    expect(cats.rows.map((r) => [r[0], r[4]])).toEqual([
      ["Live performance fees", "500.00"],
      ["Vehicle and fuel", "42.10"],
      ["Uncategorized", "9.99"],
    ]);
  });
});
