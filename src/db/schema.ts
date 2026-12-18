// Drizzle schema. Mirrors src-tauri/migrations/*.sql, which are the source of
// truth for the database; keep both in step when adding a migration.
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
};

export const contactTypes = ["fan", "venue_contact", "collaborator", "industry", "media"] as const;
export type ContactType = (typeof contactTypes)[number];

export const contacts = sqliteTable("contacts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type", { enum: contactTypes }).notNull().default("fan"),
  email: text("email"),
  phone: text("phone"),
  city: text("city"),
  notes: text("notes"),
  ...timestamps,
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
