// Column mapping for CSV imports: which CSV column feeds which field, with
// presets that recognise common exports (Salesforce, Mailchimp, Shopify,
// Bandcamp, Eventbrite) and generic header aliases for everything else.
import { contactTypes, organizationTypes, preferredChannels, type ContactType, type OrganizationType, type Socials } from "../db/schema";
import { isTruthy, joinName, normDate, normHandle } from "./normalize";

export type ImportTarget = "contacts" | "organizations";

export interface FieldDef {
  key: string;
  label: string;
  aliases: string[];
}

const f = (key: string, label: string, ...aliases: string[]): FieldDef => ({ key, label, aliases: [key, label, ...aliases] });

export const contactFields: FieldDef[] = [
  f("name", "Full name", "fullname", "contact name", "contact", "customer name", "attendee name", "buyer name"),
  f("first_name", "First name", "firstname", "first", "given name", "attendee first name", "buyer first name"),
  f("last_name", "Last name", "lastname", "last", "surname", "family name", "attendee last name", "buyer last name"),
  f("type", "Type", "contact type", "category", "record type", "relationship"),
  f("email", "Email", "email address", "e-mail", "email 1", "primary email", "attendee email", "buyer email", "customer email"),
  f("email_2", "Second email", "email 2", "other email", "secondary email", "alternate email"),
  f("phone", "Phone", "phone number", "mobile", "mobilephone", "mobile phone", "cell", "telephone"),
  f("phone_2", "Second phone", "phone 2", "other phone", "otherphone", "home phone", "homephone", "work phone"),
  f("title", "Job title", "position", "role"),
  f("organization", "Organization", "company", "account name", "account.name", "accountname", "organisation", "employer", "venue", "label"),
  f("city", "City", "mailingcity", "mailing city", "town", "default address city", "billing city"),
  f("region", "State / region", "state", "province", "region", "mailingstate", "mailing state/province", "mailing state", "default address province code", "state/province"),
  f("country", "Country", "mailingcountry", "mailing country", "default address country code", "country code"),
  f("birthday", "Birthday", "birthdate", "date of birth", "dob"),
  f("notes", "Notes", "description", "note", "comments"),
  f("tags", "Tags", "tag", "labels", "groups", "lists"),
  f("consent_at", "Consent date", "optin_time", "confirm_time", "opt-in date", "subscribed date", "date added", "signup date"),
  f("consent_source", "Consent source", "optin source", "signup source", "source"),
  f("accepts_marketing", "Accepts marketing (yes/no)", "accepts email marketing", "accepts marketing", "email marketing consent", "subscribed"),
  f("email_opt_out", "Opted out (yes/no)", "hasoptedoutofemail", "email opt out", "unsubscribed", "unsub_time", "do not email"),
  f("preferred_channel", "Preferred channel", "preferred contact method", "contact preference"),
  f("external_id", "ID from other system", "id", "contact id", "contactid", "customer id", "leid", "euid", "record id"),
  f("instagram", "Instagram", "instagram handle", "ig"),
  f("tiktok", "TikTok", "tiktok handle"),
  f("x", "X / Twitter", "twitter", "twitter handle"),
  f("youtube", "YouTube"),
  f("spotify", "Spotify"),
  f("facebook", "Facebook"),
  f("website", "Website", "url", "web"),
];

export const organizationFields: FieldDef[] = [
  f("name", "Name", "account name", "organization", "organisation", "company", "venue name", "venue"),
  f("type", "Type", "account type", "category", "industry"),
  f("website", "Website", "url", "web"),
  f("email", "Email", "email address"),
  f("phone", "Phone", "phone number", "telephone"),
  f("address", "Address", "billingstreet", "billing street", "street", "shippingstreet"),
  f("city", "City", "billingcity", "billing city", "shippingcity"),
  f("region", "State / region", "state", "province", "billingstate", "billing state/province"),
  f("country", "Country", "billingcountry", "billing country"),
  f("notes", "Notes", "description", "comments"),
  f("tags", "Tags", "tag"),
  f("external_id", "ID from other system", "id", "account id", "accountid"),
];

export const fieldsFor = (t: ImportTarget) => (t === "contacts" ? contactFields : organizationFields);

export type Mapping = Record<string, string | null>;

export interface Preset {
  id: string;
  label: string;
  /** Source recorded on each imported record and used as consent source for fan lists. */
  source: string;
  detect: (h: Set<string>) => boolean;
}

const key = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, " ");

export const presets: Preset[] = [
  { id: "salesforce", label: "Salesforce export", source: "Salesforce", detect: (h) => h.has("id") && (h.has("firstname") || h.has("accountid") || h.has("billingcity") || h.has("isdeleted")) },
  { id: "mailchimp", label: "Mailchimp audience", source: "Mailchimp", detect: (h) => h.has("email address") && (h.has("optin time") || h.has("member rating") || h.has("leid")) },
  { id: "shopify", label: "Shopify customers", source: "Shopify", detect: (h) => h.has("accepts email marketing") || h.has("default address city") },
  { id: "bandcamp", label: "Bandcamp mailing list", source: "Bandcamp", detect: (h) => h.has("fullname") || h.has("num purchases") },
  { id: "eventbrite", label: "Eventbrite attendees", source: "Eventbrite", detect: (h) => h.has("order #") || h.has("attendee #") || h.has("ticket type") },
  { id: "generic", label: "Other CSV", source: "CSV import", detect: () => true },
];

export function detectPreset(headers: string[]): Preset {
  const h = new Set(headers.map(key));
  return presets.find((p) => p.detect(h))!;
}

/** Picks a CSV column for each field by matching header names against aliases. */
export function autoMap(headers: string[], target: ImportTarget): Mapping {
  const byKey = new Map<string, string>();
  headers.forEach((h) => {
    if (!byKey.has(key(h))) byKey.set(key(h), h);
  });
  const used = new Set<string>();
  const mapping: Mapping = {};
  for (const field of fieldsFor(target)) {
    const hit = field.aliases.map(key).find((a) => byKey.has(a) && !used.has(byKey.get(a)!));
    mapping[field.key] = hit ? byKey.get(hit)! : null;
    if (hit) used.add(byKey.get(hit)!);
  }
  // A full-name column wins over a lone first-name column only when no last name exists.
  if (target === "contacts" && mapping.name && mapping.first_name && mapping.last_name) mapping.name = null;
  return mapping;
}

/** Stable signature of a header layout, so a saved mapping is reused for the same report next month. */
export const headerSignature = (target: ImportTarget, headers: string[]) => `${target}:${headers.map(key).join("|")}`;

export function splitTags(v: string | null | undefined): string[] {
  return (v ?? "")
    .split(/[,;|]/)
    .map((t) => t.trim().replace(/^"+|"+$/g, "").trim())
    .filter(Boolean);
}

export function parseContactType(v: string | null | undefined): ContactType | null {
  const s = (v ?? "").trim().toLowerCase();
  if (!s) return null;
  const direct = contactTypes.find((t) => t === s.replace(/\s+/g, "_"));
  if (direct) return direct;
  if (/venue|promoter|booker|talent buyer/.test(s)) return "venue_contact";
  if (/press|media|journalist|editor|writer|critic|blog|radio|dj|podcast|playlist|curator|publicist/.test(s)) return "media";
  if (/collab|producer|band|musician|engineer|songwriter|artist|feature/.test(s)) return "collaborator";
  if (/label|agent|manager|industry|a&r|publisher|sync|lawyer|business/.test(s)) return "industry";
  if (/fan|customer|subscriber|buyer|attendee|supporter/.test(s)) return "fan";
  return null;
}

export function parseOrganizationType(v: string | null | undefined): OrganizationType {
  const s = (v ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  const direct = organizationTypes.find((t) => t === s);
  if (direct) return direct;
  if (/venue|club|bar|theat|hall/.test(s)) return "venue";
  if (/label|records/.test(s)) return "label";
  if (/distribut/.test(s)) return "distributor";
  if (/ascap|bmi|sesac|prs|socan|pro$|performing_rights|soundexchange/.test(s)) return "pro";
  if (/publish/.test(s)) return "publisher";
  if (/retail|store|shop/.test(s)) return "retailer";
  if (/sync/.test(s)) return "sync_agency";
  if (/media|press|magazine|radio|blog|podcast/.test(s)) return "media_outlet";
  if (/manage/.test(s)) return "management";
  if (/promot/.test(s)) return "promoter";
  return "other";
}

export interface ContactDraft {
  name: string;
  type: ContactType | null;
  email: string | null;
  email2: string | null;
  phone: string | null;
  phone2: string | null;
  title: string | null;
  organizationName: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  birthday: string | null;
  notes: string | null;
  tags: string[];
  consentAt: string | null;
  consentSource: string | null;
  emailOptOut: boolean;
  preferredChannel: (typeof preferredChannels)[number] | null;
  externalId: string | null;
  socials: Socials;
}

export interface OrganizationDraft {
  name: string;
  type: OrganizationType;
  website: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  notes: string | null;
  tags: string[];
  externalId: string | null;
}

type Row = Record<string, string>;

const getter = (row: Row, mapping: Mapping) => (field: string) => {
  const col = mapping[field];
  const v = col ? row[col] : undefined;
  return v === undefined || v.trim() === "" ? null : v.trim();
};

export function rowToContact(row: Row, mapping: Mapping, preset: Preset): ContactDraft {
  const g = getter(row, mapping);
  const email = g("email");
  const name = g("name") ?? (joinName(g("first_name") ?? undefined, g("last_name") ?? undefined) || email?.split("@")[0] || "");
  const accepts = g("accepts_marketing");
  const optOutRaw = g("email_opt_out");
  // An unsubscribe column holds a date in some exports (Mailchimp UNSUB_TIME), so any value means opted out there.
  const optedOut = optOutRaw !== null && (isTruthy(optOutRaw) || /\d{4}-\d{2}-\d{2}/.test(optOutRaw));
  const acceptsYes = accepts !== null && isTruthy(accepts);
  const acceptsNo = accepts !== null && !isTruthy(accepts);
  const consentDate = normDate(g("consent_at"));
  const hasConsent = !optedOut && !acceptsNo && (consentDate !== null || acceptsYes);
  const socials: Socials = {};
  for (const k of ["instagram", "tiktok", "x", "youtube", "spotify", "facebook"] as const) {
    const h = normHandle(g(k));
    if (h) socials[k] = h;
  }
  const website = g("website");
  if (website) socials.website = website;
  const channel = g("preferred_channel")?.toLowerCase() ?? null;

  return {
    name,
    // No type column (e.g. Salesforce): guess from the job title, else the import's default applies.
    type: parseContactType(g("type")) ?? parseContactType(g("title")),
    email,
    email2: g("email_2"),
    phone: g("phone"),
    phone2: g("phone_2"),
    title: g("title"),
    organizationName: g("organization"),
    city: g("city"),
    region: g("region"),
    country: g("country"),
    birthday: normDate(g("birthday")),
    notes: g("notes"),
    tags: splitTags(g("tags")),
    consentAt: hasConsent ? (consentDate ?? new Date().toISOString().slice(0, 10)) : null,
    consentSource: hasConsent ? (g("consent_source") ?? preset.source) : null,
    emailOptOut: optedOut || acceptsNo,
    preferredChannel: preferredChannels.find((c) => c === channel) ?? null,
    externalId: g("external_id"),
    socials,
  };
}

export function rowToOrganization(row: Row, mapping: Mapping): OrganizationDraft {
  const g = getter(row, mapping);
  return {
    name: g("name") ?? "",
    type: parseOrganizationType(g("type")),
    website: g("website"),
    email: g("email"),
    phone: g("phone"),
    address: g("address"),
    city: g("city"),
    region: g("region"),
    country: g("country"),
    notes: g("notes"),
    tags: splitTags(g("tags")),
    externalId: g("external_id"),
  };
}

export function rowObject(headers: string[], values: string[]): Row {
  const o: Row = {};
  headers.forEach((h, i) => {
    if (!(h in o)) o[h] = values[i] ?? "";
  });
  return o;
}

export async function rowHash(target: ImportTarget, values: string[]): Promise<string> {
  const data = new TextEncoder().encode(`${target}\u0000${values.map((v) => v.trim()).join("\u0001")}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
