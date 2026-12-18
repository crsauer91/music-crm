import { describe, expect, it } from "vitest";
import type { Contact } from "../db/schema";
import { parseCsv, toCsv } from "./csv";
import { ContactIndex, findDuplicateGroups, mergePatch } from "./dedupe";
import { engagementScore, scoreLabel } from "./engagement";
import { autoMap, detectPreset, parseContactType, presets, rowObject, rowToContact, splitTags } from "./importMapping";
import { planContactImport, planOrganizationImport, type ImportOptions } from "./importPlan";
import { normDate, normHandle, normPhone, splitName } from "./normalize";
import { mailchimpCsv, matchesSegment } from "./segments";

describe("csv", () => {
  it("parses quotes, escaped quotes, embedded newlines, CRLF and a BOM", () => {
    const text = '\uFEFFName,Notes\r\n"Ada, the fan","said ""hi""\nthen left"\r\nBo,\r\n';
    const { headers, rows } = parseCsv(text);
    expect(headers).toEqual(["Name", "Notes"]);
    expect(rows).toEqual([
      ["Ada, the fan", 'said "hi"\nthen left'],
      ["Bo", ""],
    ]);
  });
  it("detects semicolon and tab delimiters", () => {
    expect(parseCsv("a;b\n1;2").rows).toEqual([["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2").delimiter).toBe("\t");
  });
  it("pads short rows and round-trips through toCsv", () => {
    const csv = toCsv(["x", "y"], [["a,b", null]]);
    expect(parseCsv(csv).rows).toEqual([["a,b", ""]]);
    expect(parseCsv("a,b,c\n1").rows).toEqual([["1", "", ""]]);
  });
});

describe("normalize", () => {
  it("matches phone formats", () => expect(normPhone("+1 (512) 555-0100")).toBe(normPhone("512.555.0100")));
  it("reads common date formats", () => {
    expect(normDate("1990-3-7")).toBe("1990-03-07");
    expect(normDate("3/7/1990")).toBe("1990-03-07");
    expect(normDate("2024-05-01 10:00:00")).toBe("2024-05-01");
    expect(normDate("soon")).toBeNull();
  });
  it("cleans social handles", () => {
    expect(normHandle("https://www.instagram.com/ada.sings/")).toBe("ada.sings");
    expect(normHandle("@ada")).toBe("ada");
  });
  it("splits names", () => expect(splitName("Mary Ann Smith")).toEqual({ first: "Mary Ann", last: "Smith" }));
});

describe("import mapping", () => {
  it("recognises a Salesforce contact export", () => {
    const headers = ["Id", "FirstName", "LastName", "Email", "MobilePhone", "Account.Name", "MailingCity", "MailingState", "HasOptedOutOfEmail", "Description"];
    expect(detectPreset(headers).id).toBe("salesforce");
    const m = autoMap(headers, "contacts");
    expect(m).toMatchObject({
      first_name: "FirstName",
      last_name: "LastName",
      email: "Email",
      phone: "MobilePhone",
      organization: "Account.Name",
      city: "MailingCity",
      region: "MailingState",
      email_opt_out: "HasOptedOutOfEmail",
      notes: "Description",
      external_id: "Id",
    });
    const d = rowToContact(
      rowObject(headers, ["003A", "Ada", "Lovelace", "ada@example.com", "", "Mohawk", "Austin", "TX", "true", ""]),
      m,
      detectPreset(headers),
    );
    expect(d).toMatchObject({ name: "Ada Lovelace", organizationName: "Mohawk", emailOptOut: true, consentAt: null, externalId: "003A", type: null });
    const buyer = rowToContact(rowObject([...headers, "Title"], ["003B", "Bo", "D", "", "", "", "", "", "", "", "Talent Buyer"]), autoMap([...headers, "Title"], "contacts"), detectPreset(headers));
    expect(buyer.type).toBe("venue_contact");
  });

  it("recognises a Mailchimp export and records consent", () => {
    const headers = ["Email Address", "First Name", "Last Name", "MEMBER_RATING", "OPTIN_TIME", "TAGS"];
    const preset = detectPreset(headers);
    expect(preset.id).toBe("mailchimp");
    const d = rowToContact(rowObject(headers, ["bo@example.com", "Bo", "", "3", "2024-05-01 10:00:00", '"vip","austin"']), autoMap(headers, "contacts"), preset);
    expect(d).toMatchObject({ name: "Bo", consentAt: "2024-05-01", consentSource: "Mailchimp", emailOptOut: false, tags: ["vip", "austin"] });
  });

  it("treats Shopify 'no' marketing as an opt-out", () => {
    const headers = ["First Name", "Last Name", "Email", "Accepts Email Marketing", "Default Address City"];
    const preset = detectPreset(headers);
    expect(preset.id).toBe("shopify");
    const d = rowToContact(rowObject(headers, ["Cy", "D", "cy@example.com", "no", "Austin"]), autoMap(headers, "contacts"), preset);
    expect(d.emailOptOut).toBe(true);
    expect(d.city).toBe("Austin");
  });

  it("guesses contact types and splits tags", () => {
    expect(parseContactType("Talent Buyer")).toBe("venue_contact");
    expect(parseContactType("Journalist")).toBe("media");
    expect(parseContactType("Music editor")).toBe("media");
    expect(parseContactType("???")).toBeNull();
    expect(splitTags("a; b,c | d")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("dedupe", () => {
  const people = [
    { id: "1", name: "Ada Lovelace", email: "ADA@example.com", phone: null, city: "Austin" },
    { id: "2", name: "Ada L", email: "ada@example.com ", phone: "512-555-0100", city: null },
    { id: "3", name: "Bo", email: null, phone: "+1 512 555 0100", city: null },
    { id: "4", name: "Cy Dee", email: "cy@example.com", phone: null, city: "Austin" },
    { id: "5", name: "Cy Dee", email: "other@example.com", phone: null, city: "austin" },
    { id: "6", name: "Solo", email: "solo@example.com", phone: null, city: null },
  ];
  it("matches by email case-insensitively and by phone format", () => {
    const idx = new ContactIndex(people.slice(0, 1));
    expect(idx.find({ name: "x", email: "ada@EXAMPLE.com", phone: null })).toEqual({ id: "1", reason: "email" });
    expect(new ContactIndex([people[2]]).find({ name: "x", email: null, phone: "(512) 555-0100" })?.reason).toBe("phone");
  });
  it("groups duplicates transitively and flags name+city", () => {
    const groups = findDuplicateGroups(people);
    expect(groups.map((g) => g.ids.sort())).toEqual([["1", "2", "3"], ["4", "5"]]);
    expect(groups[1].reasons).toEqual(["name and city"]);
  });
  it("fills empty fields, moves a second email aside, keeps opt-out and earliest consent", () => {
    const patch = mergePatch(
      { name: "Ada", email: "ada@example.com", city: null, consentAt: "2025-01-01", emailOptOut: true, notes: "met at show" },
      { name: "Ada Lovelace", email: "ada2@example.com", city: "Austin", consentAt: "2024-01-01", consentSource: "Mailchimp", emailOptOut: false, notes: "bought vinyl" },
    );
    expect(patch).toEqual({
      city: "Austin",
      email2: "ada2@example.com",
      notes: "met at show\n\nbought vinyl",
      consentAt: "2024-01-01",
      consentSource: "Mailchimp",
    });
    expect(mergePatch({ name: "Ada" }, { name: "Ada Lovelace" }, "overwrite")).toEqual({ name: "Ada Lovelace" });
  });
});

describe("engagement", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  it("scores recent, frequent, show-going fans highest", () => {
    const fan = { email: "a@example.com", emailOptOut: false, consentAt: "2024-01-01" };
    expect(engagementScore(fan, [], now)).toBe(10);
    const busy = [
      { occurredAt: "2026-12-10", channel: "show" as const },
      { occurredAt: "2026-10-01", channel: "purchase" as const },
      { occurredAt: "2026-06-01", channel: "show" as const },
      { occurredAt: "2026-03-01", channel: "dm" as const },
    ];
    const s = engagementScore(fan, busy, now);
    expect(s).toBe(30 + 12 + 10 + 4 + 10);
    expect(scoreLabel(s)).toBe("Engaged");
    expect(scoreLabel(75)).toBe("Superfan");
    expect(engagementScore({ email: null, emailOptOut: false, consentAt: null }, [{ occurredAt: "2020-01-01", channel: "email" }], now)).toBe(0);
  });
});

const contact = (o: Partial<Contact>): Contact =>
  ({
    id: "c",
    name: "Ada",
    type: "fan",
    email: null,
    emailOptOut: false,
    engagementScore: 0,
    consentAt: null,
    lastInteractionAt: null,
    city: null,
    ...o,
  }) as Contact;

describe("segments", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  it("filters by tags, type, city, score, consent and activity", () => {
    const c = contact({ city: "Austin", engagementScore: 50, email: "a@example.com", consentAt: "2024-01-01", lastInteractionAt: "2026-12-01" });
    const tags = new Set(["vip"]);
    expect(matchesSegment(c, tags, { tagsAny: ["vip", "x"], types: ["fan"], city: "austin", minScore: 40, consentOnly: true, activeWithinDays: 30 }, now)).toBe(true);
    expect(matchesSegment(c, tags, { tagsAll: ["vip", "x"] }, now)).toBe(false);
    expect(matchesSegment(c, tags, { tagsNone: ["vip"] }, now)).toBe(false);
    expect(matchesSegment(c, tags, { inactiveForDays: 60 }, now)).toBe(false);
    expect(matchesSegment({ ...c, emailOptOut: true }, tags, { emailable: true }, now)).toBe(false);
  });
  it("Mailchimp export leaves out opted-out and email-less contacts", () => {
    const { csv, count } = mailchimpCsv(
      [contact({ id: "1", name: "Ada Lovelace", email: "ada@example.com" }), contact({ id: "2", email: "x@example.com", emailOptOut: true }), contact({ id: "3" })],
      () => ["vip"],
    );
    expect(count).toBe(1);
    expect(csv.split("\r\n")[1]).toBe("ada@example.com,Ada,Lovelace,,,,,vip");
  });
});

describe("import plan", () => {
  let n = 0;
  const base = (headers: string[], rows: string[][]): ImportOptions => ({
    headers,
    rows,
    hashes: rows.map((r) => r.join("|")),
    mapping: autoMap(headers, "contacts"),
    preset: presets.find((p) => p.id === "generic")!,
    policy: "fill",
    extraTags: ["2026 import"],
    now: "2026-12-18T00:00:00Z",
    newId: () => `id${++n}`,
  });
  const headers = ["Name", "Email", "Phone", "Company", "Tags", "City"];

  it("creates new records, merges duplicates in the file and against existing data, and skips re-imported rows", () => {
    const rows = [
      ["Ada Lovelace", "ada@example.com", "", "Mohawk", "vip", "Austin"],
      ["Ada L.", "ADA@example.com", "512-555-0100", "", "austin", ""],
      ["Bo", "bo@example.com", "", "Mohawk", "", ""],
      ["", "", "", "", "", ""],
      ["Cy", "cy@old.com", "", "", "", ""],
    ];
    const plan = planContactImport(base(headers, rows), {
      contacts: [{ id: "existing-cy", name: "Cy", email: "cy@old.com", phone: null, city: null }],
      organizations: [],
      tags: [{ id: "t-vip", name: "VIP" }],
      seenHashes: new Set([rows[2].join("|")]),
    });
    expect(plan.counts).toEqual({ total: 5, created: 1, merged: 2, duplicateSkipped: 0, alreadyImported: 1, invalid: 1 });
    expect(plan.newContacts).toHaveLength(1);
    expect(plan.newContacts[0]).toMatchObject({ name: "Ada Lovelace", phone: "512-555-0100", city: "Austin", source: "CSV import" });
    expect(plan.newOrganizations.map((o) => o.name)).toEqual(["Mohawk"]);
    expect(plan.newContacts[0].organizationId).toBe(plan.newOrganizations[0].id);
    // Existing "VIP" tag is reused case-insensitively; "austin" and the import tag are created once.
    expect(plan.newTags.map((t) => t.name)).toEqual(["2026 import", "austin"]);
    expect(plan.tagLinks.filter((l) => l.recordId === plan.newContacts[0].id)).toHaveLength(3);
    expect(plan.updates).toEqual([]); // Cy matched but brought nothing new
    expect(plan.matches.map((m) => m.reason)).toEqual(["email", "email"]);
    expect(plan.importRows).toHaveLength(3);
  });

  it("skip policy leaves matches untouched", () => {
    const plan = planContactImport(
      { ...base(headers, [["Cy Dee", "cy@old.com", "", "", "", "Austin"]]), policy: "skip" },
      { contacts: [{ id: "e", name: "Cy", email: "cy@old.com", phone: null }], organizations: [], tags: [], seenHashes: new Set() },
    );
    expect(plan.counts.duplicateSkipped).toBe(1);
    expect(plan.updates).toEqual([]);
    expect(plan.tagLinks).toEqual([]);
  });

  it("fill policy updates only empty fields on existing contacts", () => {
    const plan = planContactImport(base(headers, [["Cy Dee", "cy@old.com", "", "", "", "Austin"]]), {
      contacts: [{ id: "e", name: "Cy", email: "cy@old.com", phone: null, city: null }],
      organizations: [],
      tags: [],
      seenHashes: new Set(),
    });
    expect(plan.updates).toEqual([{ id: "e", patch: { city: "Austin" } }]);
  });

  it("imports organizations, matching by name", () => {
    const h = ["Name", "Type", "BillingCity", "Website"];
    const o = { ...base(h, [["The Mohawk", "Venue", "Austin", ""], ["Sub Pop", "Record label", "Seattle", "subpop.com"]]), mapping: autoMap(h, "organizations") };
    const plan = planOrganizationImport(o, {
      contacts: [],
      organizations: [{ id: "m", name: "the mohawk", externalId: null, city: null }],
      tags: [],
      seenHashes: new Set(),
    });
    expect(plan.counts.created).toBe(1);
    expect(plan.newOrganizations[0]).toMatchObject({ name: "Sub Pop", type: "label", city: "Seattle", website: "subpop.com" });
    expect(plan.updates).toEqual([{ id: "m", patch: { city: "Austin" } }]);
  });
});
