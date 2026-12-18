import { describe, expect, it } from "vitest";
import {
  agreementAlerts,
  buildCatalogDigest,
  divideAmount,
  formatDuration,
  formatIsrc,
  linkMoney,
  lowStock,
  normalizeIsrc,
  normalizeIswc,
  normalizeUpc,
  parseDuration,
  releasePlan,
  splitTotals,
  stockLevels,
  suggestedReleaseStatus,
  transferMoves,
  type AgreementLike,
  type MoveLike,
  type SplitLike,
} from "./catalog";
import { autoMapMerch, detectMerchPreset, matchProduct, planMerchImport, productKey, readMerchLines } from "./merchImport";
import { buildSplitSheet } from "./splitSheet";
import { parseCsv } from "./csv";

describe("codes", () => {
  it("normalizes and validates ISRCs", () => {
    expect(normalizeIsrc("us-abc-27-00001")).toBe("USABC2700001");
    expect(normalizeIsrc("USABC2700001")).toBe("USABC2700001");
    expect(normalizeIsrc("USABC27001")).toBeNull();
    expect(normalizeIsrc("1SABC2700001")).toBeNull();
    expect(formatIsrc("USABC2700001")).toBe("US-ABC-27-00001");
  });

  it("checks UPC and EAN check digits", () => {
    expect(normalizeUpc("036000291452")).toBe("036000291452"); // UPC-A
    expect(normalizeUpc("0360 0029 1453")).toBeNull(); // wrong check digit
    expect(normalizeUpc("4006381333931")).toBe("4006381333931"); // EAN-13
    expect(normalizeUpc("12345")).toBeNull();
  });

  it("normalizes ISWCs and durations", () => {
    expect(normalizeIswc("T-123.456.789-0")).toBe("T1234567890");
    expect(normalizeIswc("123")).toBeNull();
    expect(parseDuration("3:45")).toBe(225);
    expect(parseDuration("1:02:03")).toBe(3723);
    expect(parseDuration("200")).toBe(200);
    expect(parseDuration("")).toBeNull();
    expect(parseDuration("abc")).toBeNaN();
    expect(formatDuration(225)).toBe("3:45");
    expect(formatDuration(3723)).toBe("1:02:03");
  });
});

describe("release plan", () => {
  it("dates tasks back from the release date with stable keys", () => {
    const plan = releasePlan({ id: "r1", title: "Night Drive", releaseOn: "2027-03-05" });
    const byKey = new Map(plan.map((t) => [t.autoKey, t]));
    expect(byKey.get("release:r1:upload")!.dueOn).toBe("2027-01-22");
    expect(byKey.get("release:r1:pitch")!.dueOn).toBe("2027-02-05");
    expect(byKey.get("release:r1:email")!.dueOn).toBe("2027-03-05");
    expect(new Set(plan.map((t) => t.autoKey)).size).toBe(plan.length);
    // Spotify needs the pitch at least 7 days before release.
    expect(plan.find((t) => t.autoKey.endsWith(":pitch"))!.dueOn < "2027-02-26").toBe(true);
  });

  it("suggests marking a scheduled release as released once its date passes", () => {
    expect(suggestedReleaseStatus({ status: "scheduled", releaseOn: "2027-03-05" }, "2027-03-05")).toBe("released");
    expect(suggestedReleaseStatus({ status: "scheduled", releaseOn: "2027-03-05" }, "2027-03-04")).toBeNull();
    expect(suggestedReleaseStatus({ status: "planning", releaseOn: "2027-03-05" }, "2027-04-01")).toBeNull();
  });
});

describe("splits", () => {
  const s = (partyName: string, percentage: number, shareType: "publishing" | "master" = "publishing"): SplitLike => ({ id: partyName, partyName, percentage, shareType });

  it("totals each share type", () => {
    expect(splitTotals([s("A", 50), s("B", 50), s("A", 100, "master")])).toEqual([
      { shareType: "publishing", total: 100, state: "complete" },
      { shareType: "master", total: 100, state: "complete" },
    ]);
    expect(splitTotals([s("A", 33.33), s("B", 33.33), s("C", 33.33)])[0].state).toBe("under");
    expect(splitTotals([s("A", 33.34), s("B", 33.33), s("C", 33.33)])[0].state).toBe("complete");
    expect(splitTotals([s("A", 60), s("B", 50)])[0]).toEqual({ shareType: "publishing", total: 110, state: "over" });
    expect(splitTotals([])).toEqual([]);
  });

  it("divides a payment into whole cents that add up exactly", () => {
    const parts = divideAmount(10000, [s("A", 33.34), s("B", 33.33), s("C", 33.33)]);
    expect(parts.map((p) => p.cents)).toEqual([3334, 3333, 3333]);
    const odd = divideAmount(100, [s("A", 1), s("B", 1), s("C", 1)]);
    expect(odd.reduce((x, p) => x + p.cents, 0)).toBe(100);
    expect(odd.map((p) => p.cents)).toEqual([34, 33, 33]);
    expect(divideAmount(500, [s("A", 25), s("B", 25)]).map((p) => p.cents)).toEqual([250, 250]);
  });
});

describe("agreement alerts", () => {
  const ag = (over: Partial<AgreementLike> = {}): AgreementLike => ({
    id: "a",
    title: "Publishing admin",
    type: "publishing",
    status: "active",
    endOn: null,
    renewalOn: null,
    autoRenews: false,
    noticeDays: null,
    feeCents: null,
    feeDirection: "in",
    currency: "USD",
    paymentDueOn: null,
    ...over,
  });
  const today = "2027-01-01";

  it("warns of the notice deadline before an automatic renewal", () => {
    const alerts = agreementAlerts([ag({ renewalOn: "2027-01-20", autoRenews: true, noticeDays: 14 })], today);
    expect(alerts.map((a) => [a.kind, a.on])).toEqual([
      ["notice", "2027-01-06"],
      ["renewal", "2027-01-20"],
    ]);
  });

  it("flags endings, overdue endings and ignores drafts and far dates", () => {
    expect(agreementAlerts([ag({ endOn: "2027-01-15" })], today).map((a) => a.kind)).toEqual(["expiring"]);
    expect(agreementAlerts([ag({ endOn: "2026-12-01" })], today).map((a) => a.kind)).toEqual(["expired"]);
    expect(agreementAlerts([ag({ endOn: "2027-06-01" })], today)).toEqual([]);
    expect(agreementAlerts([ag({ status: "draft", endOn: "2027-01-15" })], today)).toEqual([]);
    expect(agreementAlerts([ag({ status: "terminated", endOn: "2027-01-15" })], today)).toEqual([]);
  });

  it("flags unpaid fees due soon or overdue, but not paid ones", () => {
    const sync = ag({ id: "s", title: "Sync", type: "sync", feeCents: 150000, paymentDueOn: "2027-01-05" });
    expect(agreementAlerts([sync], today).map((a) => a.kind)).toEqual(["payment_due"]);
    expect(agreementAlerts([{ ...sync, paymentDueOn: "2026-12-20" }], today).map((a) => a.kind)).toEqual(["payment_overdue"]);
    expect(agreementAlerts([sync], today, new Map([["s", 150000]]))).toEqual([]);
    expect(agreementAlerts([{ ...sync, paymentDueOn: "2027-01-20" }], today)).toEqual([]);
  });

  it("feeds the launch digest with near alerts, releases this week and low stock", () => {
    const alerts = agreementAlerts([ag({ endOn: "2027-01-25" }), ag({ id: "b", renewalOn: "2027-01-03" })], today);
    const d = buildCatalogDigest(
      today,
      alerts,
      [
        { id: "r1", title: "Night Drive", status: "scheduled", releaseOn: "2027-01-05" },
        { id: "r2", title: "Later", status: "scheduled", releaseOn: "2027-02-05" },
        { id: "r3", title: "Dropped", status: "cancelled", releaseOn: "2027-01-02" },
      ],
      [],
    );
    expect(d.alerts.map((a) => a.kind)).toEqual(["renewal"]);
    expect(d.releasesSoon.map((r) => r.id)).toEqual(["r1"]);
    expect(d.empty).toBe(false);
    expect(buildCatalogDigest(today, [], [], []).empty).toBe(true);
  });
});

describe("merch stock", () => {
  const moves: MoveLike[] = [
    { productId: "p", locationId: "home", quantity: 50, reason: "restock" },
    ...transferMoves("p", "home", "venue", 10).map((m) => ({ ...m })),
    { productId: "p", locationId: "venue", quantity: -4, reason: "sale", unitPriceCents: 2500 },
    { productId: "p", locationId: "home", quantity: -1, reason: "giveaway" },
    { productId: "p", locationId: "home", quantity: -30, reason: "sale", unitPriceCents: 2000, deletedAt: "x" },
    { productId: "q", locationId: "home", quantity: 3, reason: "restock" },
  ];

  it("keeps stock per location, units sold and sales", () => {
    const levels = stockLevels(moves);
    const p = levels.get("p")!;
    expect(p.total).toBe(45);
    expect(p.byLocation.get("home")).toBe(39);
    expect(p.byLocation.get("venue")).toBe(6);
    expect(p.unitsSold).toBe(4);
    expect(p.salesCents).toBe(10000);
  });

  it("lists active products at or below their reorder level", () => {
    const levels = stockLevels(moves);
    const products = [
      { id: "p", reorderThreshold: 10, trackStock: true, active: true },
      { id: "q", reorderThreshold: 5, trackStock: true, active: true },
      { id: "r", reorderThreshold: 5, trackStock: true, active: false },
      { id: "s", reorderThreshold: 5, trackStock: false, active: true },
      { id: "t", reorderThreshold: 0, trackStock: true, active: true },
    ];
    expect(lowStock(products, levels).map((x) => [x.product.id, x.onHand])).toEqual([
      ["t", 0],
      ["q", 3],
    ]);
  });

  it("rejects bad transfers", () => {
    expect(() => transferMoves("p", "home", "home", 2)).toThrow();
    expect(() => transferMoves("p", "home", "venue", 0)).toThrow();
  });

  it("sums linked money, ignoring transfers", () => {
    expect(
      linkMoney([
        { direction: "in", amountCents: 5000, categoryId: "cat_merch_sales", categoryKind: "income" },
        { direction: "out", amountCents: 1200, categoryId: "cat_merch_cost", categoryKind: "expense" },
        { direction: "out", amountCents: 9999, categoryId: "cat_transfer", categoryKind: "transfer" },
      ]),
    ).toEqual({ incomeCents: 5000, expenseCents: 1200, netCents: 3800, count: 2 });
  });
});

describe("merch sales import", () => {
  const shopify = `Name,Email,Financial Status,Created at,Currency,Lineitem quantity,Lineitem name,Lineitem price,Lineitem sku
#1001,a@example.com,paid,2027-01-04 10:00:00 -0500,USD,2,Tour Shirt - M,25.00,TS-M
#1001,,,,,1,Night Drive Vinyl,30.00,
#1002,b@example.com,refunded,2027-01-05 11:00:00 -0500,USD,1,Tour Shirt - L,25.00,TS-L
#1003,c@example.com,paid,2027-01-06 09:00:00 -0500,USD,1,Mystery Hat,20.00,HAT-1
`;
  const bandcamp = `date,paid to,item type,item name,artist,currency,item price,quantity,sku,option,bandcamp transaction id
1/7/27 3:04pm,paypal,package,Night Drive Vinyl,Me,USD,30,1,ND-LP,,111
1/7/27 4:00pm,paypal,album,Night Drive,Me,USD,8,1,,,112
`;
  const products = [
    { id: "ts-m", name: "Tour Shirt", variant: "M", sku: "TS-M", trackStock: true },
    { id: "lp", name: "Night Drive Vinyl", variant: null, sku: "ND-LP", trackStock: true },
  ];

  it("detects Shopify, carries order fields down and skips refunds", () => {
    const { headers, rows } = parseCsv(shopify);
    const preset = detectMerchPreset(headers);
    expect(preset.id).toBe("shopify");
    const lines = readMerchLines(headers, rows, autoMapMerch(headers, preset));
    expect(lines[0]).toMatchObject({ date: "2027-01-04", order: "#1001", sku: "TS-M", quantity: 2, unitPriceCents: 2500, currency: "USD" });
    expect(lines[1]).toMatchObject({ date: "2027-01-04", sku: null, name: "Night Drive Vinyl", quantity: 1 });
    expect(lines[2].skipReason).toMatch(/Refunded/);

    const plan = planMerchImport(lines, ["h1", "h2", "h3", "h4"], products, new Set(["h2"]), false);
    expect(plan.lines.map((l) => l.action)).toEqual(["sell", "duplicate", "skip", "unmatched"]);
    expect(plan.units).toBe(2);

    const withNew = planMerchImport(lines, ["h1", "h2", "h3", "h4"], products, new Set(), true);
    expect(withNew.lines.map((l) => l.action)).toEqual(["sell", "sell", "skip", "new_product"]);
    expect(withNew.newProducts).toEqual([{ key: "sku:hat-1", name: "Mystery Hat", variant: null, sku: "HAT-1", priceCents: 2000, currency: "USD" }]);
    expect(withNew.units).toBe(4);
  });

  it("reads Bandcamp packages and skips digital downloads", () => {
    const { headers, rows } = parseCsv(bandcamp);
    const preset = detectMerchPreset(headers);
    expect(preset.id).toBe("bandcamp");
    const lines = readMerchLines(headers, rows, autoMapMerch(headers, preset));
    expect(lines[0]).toMatchObject({ date: "2027-01-07", sku: "ND-LP", quantity: 1, unitPriceCents: 3000 });
    expect(lines[1].skipReason).toMatch(/Digital/);
    expect(planMerchImport(lines, ["a", "b"], products, new Set(), false).lines.map((l) => [l.action, l.productId])).toEqual([
      ["sell", "lp"],
      ["skip", null],
    ]);
  });

  it("matches products by SKU first, then by name and variant", () => {
    expect(productKey("Tour Shirt - M", null)).toBe(productKey("Tour Shirt", "M"));
    expect(matchProduct({ sku: "ts-m", name: "whatever", variant: null }, products)?.id).toBe("ts-m");
    expect(matchProduct({ sku: null, name: "Tour Shirt / M", variant: null }, products)?.id).toBe("ts-m");
    expect(matchProduct({ sku: null, name: "Tour Shirt", variant: "L" }, products)).toBeNull();
  });
});

describe("split sheet", () => {
  it("prints each share type with totals, codes and escaped names", () => {
    const html = buildSplitSheet(
      [
        {
          title: "Night <Drive>",
          trackNo: 1,
          isrc: "USABC2700001",
          durationSeconds: 225,
          splits: [
            { partyName: "Chris & Co", role: "writer", shareType: "publishing", percentage: 50, pro: "BMI" },
            { partyName: "Sam", role: "writer", shareType: "publishing", percentage: 40 },
            { partyName: "Chris", role: "master_owner", shareType: "master", percentage: 100 },
          ],
        },
      ],
      { title: "Night Drive", artist: "Me", releaseOn: "2027-03-05", upc: "036000291452", generatedOn: "2027-01-01" },
    );
    expect(html).toContain("Night &lt;Drive&gt;");
    expect(html).toContain("Chris &amp; Co");
    expect(html).toContain("US-ABC-27-00001");
    expect(html).toContain("Publishing (the song)");
    expect(html).toContain("Master (the recording)");
    expect(html).toContain('class="num bad">90%');
    expect(html).toContain("UPC 036000291452");
  });
});
