// Drizzle schema. Mirrors src-tauri/migrations/*.sql, which are the source of
// truth for the database; keep both in step when adding a migration.
import { sqliteTable, text, integer, primaryKey } from "drizzle-orm/sqlite-core";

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

export type Contact = typeof contacts.$inferSelect;
export type NewContact = typeof contacts.$inferInsert;
export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
export type Interaction = typeof interactions.$inferSelect;
export type Relationship = typeof relationships.$inferSelect;
export type Tag = typeof tags.$inferSelect;
export type Segment = typeof segments.$inferSelect;
export type ImportRun = typeof imports.$inferSelect;

export const label = (s: string) => s.replace(/_/g, " ");
