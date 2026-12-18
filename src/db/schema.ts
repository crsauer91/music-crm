// Drizzle schema. Mirrors src-tauri/migrations/*.sql, which are the source of
// truth for the database; keep both in step when adding a migration.
import { sqliteTable, text, integer, real, primaryKey } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
};

export const contactTypes = ["fan", "venue_contact", "collaborator", "industry", "media"] as const;
export type ContactType = (typeof contactTypes)[number];

export const preferredChannels = ["email", "sms", "phone", "instagram", "other"] as const;
export type PreferredChannel = (typeof preferredChannels)[number];

export const socialKeys = ["instagram", "tiktok", "x", "youtube", "spotify", "facebook", "website"] as const;
export type SocialKey = (typeof socialKeys)[number];
export type Socials = Partial<Record<SocialKey, string>>;

export const contacts = sqliteTable("contacts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: contactTypes }).notNull().default("fan"),
  email: text("email"),
  phone: text("phone"),
  city: text("city"),
  notes: text("notes"),
  organizationId: text("organization_id"),
  title: text("title"),
  email2: text("email_2"),
  phone2: text("phone_2"),
  region: text("region"),
  country: text("country"),
  birthday: text("birthday"),
  socials: text("socials"),
  preferredChannel: text("preferred_channel", { enum: preferredChannels }),
  consentAt: text("consent_at"),
  consentSource: text("consent_source"),
  emailOptOut: integer("email_opt_out", { mode: "boolean" }).notNull().default(false),
  engagementScore: integer("engagement_score").notNull().default(0),
  lastInteractionAt: text("last_interaction_at"),
  source: text("source"),
  externalId: text("external_id"),
  ...timestamps,
});

export const organizationTypes = [
  "venue",
  "label",
  "distributor",
  "pro",
  "publisher",
  "retailer",
  "sync_agency",
  "media_outlet",
  "management",
  "promoter",
  "other",
] as const;
export type OrganizationType = (typeof organizationTypes)[number];

export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: organizationTypes }).notNull().default("other"),
  website: text("website"),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  city: text("city"),
  region: text("region"),
  country: text("country"),
  notes: text("notes"),
  source: text("source"),
  externalId: text("external_id"),
  ...timestamps,
});

export const relationships = sqliteTable("relationships", {
  id: text("id").primaryKey(),
  contactId: text("contact_id").notNull(),
  relatedContactId: text("related_contact_id"),
  organizationId: text("organization_id"),
  role: text("role"),
  strength: integer("strength"),
  notes: text("notes"),
  ...timestamps,
});

export const interactionChannels = ["email", "call", "text", "dm", "in_person", "show", "meeting", "purchase", "other"] as const;
export type InteractionChannel = (typeof interactionChannels)[number];

export const interactions = sqliteTable("interactions", {
  id: text("id").primaryKey(),
  contactId: text("contact_id").notNull(),
  occurredAt: text("occurred_at").notNull(),
  channel: text("channel", { enum: interactionChannels }).notNull().default("other"),
  summary: text("summary").notNull(),
  followUpOn: text("follow_up_on"),
  followUpDone: integer("follow_up_done", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
});

export const tags = sqliteTable("tags", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tagGroup: text("tag_group"),
  ...timestamps,
});

export const recordTags = sqliteTable(
  "record_tags",
  {
    tagId: text("tag_id").notNull(),
    recordType: text("record_type", { enum: ["contact", "organization"] }).notNull(),
    recordId: text("record_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tagId, t.recordType, t.recordId] })],
);

export const segments = sqliteTable("segments", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  filter: text("filter").notNull(),
  ...timestamps,
});

export const imports = sqliteTable("imports", {
  id: text("id").primaryKey(),
  target: text("target", { enum: ["contacts", "organizations"] }).notNull(),
  fileName: text("file_name").notNull(),
  preset: text("preset"),
  mapping: text("mapping").notNull(),
  rowsTotal: integer("rows_total").notNull().default(0),
  created: integer("created").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const importRows = sqliteTable("import_rows", {
  rowHash: text("row_hash").primaryKey(),
  importId: text("import_id").notNull(),
  recordId: text("record_id"),
});

export const importMappings = sqliteTable("import_mappings", {
  headerSignature: text("header_signature").primaryKey(),
  target: text("target").notNull(),
  preset: text("preset"),
  mapping: text("mapping").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value"),
  updatedAt: text("updated_at").notNull(),
});

export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  at: text("at").notNull(),
  tableName: text("table_name").notNull(),
  recordId: text("record_id").notNull(),
  action: text("action", { enum: ["create", "update", "delete"] }).notNull(),
  before: text("before"),
  after: text("after"),
});

// ---------- Phase 2: money ----------

export const accountKinds = ["bank", "card", "stripe", "paypal", "cash", "other"] as const;
export type AccountKind = (typeof accountKinds)[number];

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind", { enum: accountKinds }).notNull().default("bank"),
  currency: text("currency").notNull().default("USD"),
  openingBalanceCents: integer("opening_balance_cents").notNull().default(0),
  openingDate: text("opening_date"),
  notes: text("notes"),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
});

export const categoryKinds = ["income", "expense", "transfer"] as const;
export type CategoryKind = (typeof categoryKinds)[number];

export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind", { enum: categoryKinds }).notNull(),
  taxCategory: text("tax_category"),
  sort: integer("sort").notNull().default(0),
  ...timestamps,
});

export const payerTypes = ["pro", "soundexchange", "publisher", "distributor", "label", "sync", "other"] as const;
export type PayerType = (typeof payerTypes)[number];

export const royaltyExpectations = sqliteTable("royalty_expectations", {
  id: text("id").primaryKey(),
  payerType: text("payer_type", { enum: payerTypes }).notNull().default("pro"),
  organizationId: text("organization_id"),
  payerName: text("payer_name").notNull(),
  periodLabel: text("period_label").notNull(),
  periodStart: text("period_start"),
  periodEnd: text("period_end"),
  expectedCents: integer("expected_cents").notNull().default(0),
  currency: text("currency").notNull().default("USD"),
  dueOn: text("due_on"),
  agreementId: text("agreement_id"),
  notes: text("notes"),
  ...timestamps,
});

export const reconciliations = sqliteTable("reconciliations", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  statementDate: text("statement_date").notNull(),
  closingBalanceCents: integer("closing_balance_cents").notNull(),
  status: text("status", { enum: ["open", "done"] }).notNull().default("open"),
  completedAt: text("completed_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const moneyImports = sqliteTable("money_imports", {
  id: text("id").primaryKey(),
  accountId: text("account_id"),
  fileName: text("file_name").notNull(),
  preset: text("preset"),
  mapping: text("mapping").notNull(),
  rowsTotal: integer("rows_total").notNull().default(0),
  created: integer("created").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const directions = ["in", "out"] as const;
export type Direction = (typeof directions)[number];
export const linkTypes = ["gig", "release", "product", "agreement"] as const;

export const transactions = sqliteTable("transactions", {
  id: text("id").primaryKey(),
  accountId: text("account_id"),
  occurredOn: text("occurred_on").notNull(),
  direction: text("direction", { enum: directions }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: text("currency").notNull().default("USD"),
  description: text("description").notNull(),
  categoryId: text("category_id"),
  taxCategory: text("tax_category"),
  sourcePlatform: text("source_platform"),
  contactId: text("contact_id"),
  organizationId: text("organization_id"),
  royaltyExpectationId: text("royalty_expectation_id"),
  linkType: text("link_type", { enum: linkTypes }),
  linkId: text("link_id"),
  cleared: integer("cleared", { mode: "boolean" }).notNull().default(false),
  reconciliationId: text("reconciliation_id"),
  externalId: text("external_id"),
  importId: text("import_id"),
  rowHash: text("row_hash"),
  notes: text("notes"),
  ...timestamps,
});

export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(),
  recordType: text("record_type").notNull(),
  recordId: text("record_id").notNull(),
  fileName: text("file_name").notNull(),
  storedPath: text("stored_path").notNull(),
  sha256: text("sha256").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: text("created_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const categoryRules = sqliteTable("category_rules", {
  id: text("id").primaryKey(),
  matchText: text("match_text").notNull(),
  direction: text("direction", { enum: directions }),
  categoryId: text("category_id").notNull(),
  organizationId: text("organization_id"),
  priority: integer("priority").notNull().default(100),
  ...timestamps,
});

export type Contact = typeof contacts.$inferSelect;
export type NewContact = typeof contacts.$inferInsert;
export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
export type Interaction = typeof interactions.$inferSelect;
export type Relationship = typeof relationships.$inferSelect;
export type Tag = typeof tags.$inferSelect;
export type Segment = typeof segments.$inferSelect;
export type ImportRun = typeof imports.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type RoyaltyExpectation = typeof royaltyExpectations.$inferSelect;
export type NewRoyaltyExpectation = typeof royaltyExpectations.$inferInsert;
export type Reconciliation = typeof reconciliations.$inferSelect;
export type MoneyImport = typeof moneyImports.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Attachment = typeof attachments.$inferSelect;
export type CategoryRule = typeof categoryRules.$inferSelect;

// ---------- Phase 3: live ----------

export const venueProfiles = sqliteTable("venue_profiles", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  capacity: integer("capacity"),
  stageSpecs: text("stage_specs"),
  paSpecs: text("pa_specs"),
  loadInNotes: text("load_in_notes"),
  parkingNotes: text("parking_notes"),
  hospitality: text("hospitality"),
  audienceNotes: text("audience_notes"),
  paymentRating: integer("payment_rating"),
  ...timestamps,
});

export const tours = sqliteTable("tours", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  startOn: text("start_on"),
  endOn: text("end_on"),
  budgetCents: integer("budget_cents"),
  currency: text("currency").notNull().default("USD"),
  notes: text("notes"),
  ...timestamps,
});

export const gigStatuses = ["inquiry", "hold", "confirmed", "advanced", "played", "paid", "cancelled"] as const;
export type GigStatus = (typeof gigStatuses)[number];
export const dealTypes = ["guarantee", "door_split", "versus", "none"] as const;
export type DealType = (typeof dealTypes)[number];

export const gigs = sqliteTable("gigs", {
  id: text("id").primaryKey(),
  title: text("title"),
  tourId: text("tour_id"),
  venueId: text("venue_id"),
  venueName: text("venue_name"),
  city: text("city"),
  region: text("region"),
  country: text("country"),
  status: text("status", { enum: gigStatuses }).notNull().default("inquiry"),
  holdRank: integer("hold_rank"),
  playOn: text("play_on").notNull(),
  loadInAt: text("load_in_at"),
  soundcheckAt: text("soundcheck_at"),
  doorsAt: text("doors_at"),
  setAt: text("set_at"),
  setMinutes: integer("set_minutes"),
  curfewAt: text("curfew_at"),
  billing: text("billing"),
  dealType: text("deal_type", { enum: dealTypes }).notNull().default("guarantee"),
  currency: text("currency").notNull().default("USD"),
  guaranteeCents: integer("guarantee_cents"),
  splitPct: real("split_pct"),
  houseCostsCents: integer("house_costs_cents"),
  ticketPriceCents: integer("ticket_price_cents"),
  capacity: integer("capacity"),
  ticketsSold: integer("tickets_sold"),
  comps: integer("comps"),
  depositCents: integer("deposit_cents"),
  depositDueOn: text("deposit_due_on"),
  depositReceivedOn: text("deposit_received_on"),
  promoterContactId: text("promoter_contact_id"),
  dayContactId: text("day_contact_id"),
  rider: text("rider"),
  hospitality: text("hospitality"),
  notes: text("notes"),
  settledOn: text("settled_on"),
  ...timestamps,
});

export const taskLinkTypes = ["gig", "tour", "contact", "organization"] as const;
export type TaskLinkType = (typeof taskLinkTypes)[number];

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  dueOn: text("due_on"),
  dueTime: text("due_time"),
  remind: integer("remind", { mode: "boolean" }).notNull().default(true),
  notifiedAt: text("notified_at"),
  doneAt: text("done_at"),
  linkType: text("link_type", { enum: taskLinkTypes }),
  linkId: text("link_id"),
  autoKey: text("auto_key"),
  notes: text("notes"),
  ...timestamps,
});

export type VenueProfile = typeof venueProfiles.$inferSelect;
export type Tour = typeof tours.$inferSelect;
export type NewTour = typeof tours.$inferInsert;
export type Gig = typeof gigs.$inferSelect;
export type NewGig = typeof gigs.$inferInsert;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;

export const label = (s: string) => s.replace(/_/g, " ");
