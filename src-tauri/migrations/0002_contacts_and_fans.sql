-- 0002: Phase 1, contacts and fans.
-- Adds organizations, relationships, interactions, tags, segments and CSV
-- import tracking, and extends contacts with socials, consent and scoring.

CREATE TABLE organizations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'other'
              CHECK (type IN ('venue', 'label', 'distributor', 'pro', 'publisher', 'retailer',
                              'sync_agency', 'media_outlet', 'management', 'promoter', 'other')),
  website     TEXT,
  email       TEXT,
  phone       TEXT,
  address     TEXT,
  city        TEXT,
  region      TEXT,
  country     TEXT,
  notes       TEXT,
  source      TEXT,
  external_id TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at  TEXT
);
CREATE INDEX organizations_name ON organizations (name COLLATE NOCASE) WHERE deleted_at IS NULL;
CREATE INDEX organizations_external_id ON organizations (external_id) WHERE external_id IS NOT NULL;

ALTER TABLE contacts ADD COLUMN organization_id TEXT REFERENCES organizations (id);
ALTER TABLE contacts ADD COLUMN title TEXT;
ALTER TABLE contacts ADD COLUMN email_2 TEXT;
ALTER TABLE contacts ADD COLUMN phone_2 TEXT;
ALTER TABLE contacts ADD COLUMN region TEXT;
ALTER TABLE contacts ADD COLUMN country TEXT;
ALTER TABLE contacts ADD COLUMN birthday TEXT;
-- JSON object: {"instagram": "...", "tiktok": "...", "x": "...", "youtube": "...", "spotify": "...", "website": "..."}
ALTER TABLE contacts ADD COLUMN socials TEXT;
ALTER TABLE contacts ADD COLUMN preferred_channel TEXT
  CHECK (preferred_channel IS NULL OR preferred_channel IN ('email', 'sms', 'phone', 'instagram', 'other'));
ALTER TABLE contacts ADD COLUMN consent_at TEXT;
ALTER TABLE contacts ADD COLUMN consent_source TEXT;
ALTER TABLE contacts ADD COLUMN email_opt_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE contacts ADD COLUMN engagement_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE contacts ADD COLUMN last_interaction_at TEXT;
ALTER TABLE contacts ADD COLUMN source TEXT;
ALTER TABLE contacts ADD COLUMN external_id TEXT;

CREATE INDEX contacts_email ON contacts (lower(email)) WHERE deleted_at IS NULL;
CREATE INDEX contacts_external_id ON contacts (external_id) WHERE external_id IS NOT NULL;
CREATE INDEX contacts_organization ON contacts (organization_id) WHERE deleted_at IS NULL;

CREATE TABLE relationships (
  id                 TEXT PRIMARY KEY,
  contact_id         TEXT NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  related_contact_id TEXT REFERENCES contacts (id) ON DELETE CASCADE,
  organization_id    TEXT REFERENCES organizations (id) ON DELETE CASCADE,
  role               TEXT,
  strength           INTEGER CHECK (strength IS NULL OR strength BETWEEN 1 AND 5),
  notes              TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at         TEXT,
  CHECK (related_contact_id IS NOT NULL OR organization_id IS NOT NULL)
);
CREATE INDEX relationships_contact ON relationships (contact_id);
CREATE INDEX relationships_related ON relationships (related_contact_id);

CREATE TABLE interactions (
  id             TEXT PRIMARY KEY,
  contact_id     TEXT NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  occurred_at    TEXT NOT NULL,
  channel        TEXT NOT NULL DEFAULT 'other'
                 CHECK (channel IN ('email', 'call', 'text', 'dm', 'in_person', 'show', 'meeting', 'purchase', 'other')),
  summary        TEXT NOT NULL,
  follow_up_on   TEXT,
  follow_up_done INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at     TEXT
);
CREATE INDEX interactions_contact ON interactions (contact_id, occurred_at);
CREATE INDEX interactions_follow_up ON interactions (follow_up_on)
  WHERE follow_up_on IS NOT NULL AND follow_up_done = 0 AND deleted_at IS NULL;

CREATE TABLE tags (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  tag_group  TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE UNIQUE INDEX tags_name ON tags (name COLLATE NOCASE) WHERE deleted_at IS NULL;

-- Join table: a tag on a contact or an organization.
CREATE TABLE record_tags (
  tag_id      TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  record_type TEXT NOT NULL CHECK (record_type IN ('contact', 'organization')),
  record_id   TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (tag_id, record_type, record_id)
);
CREATE INDEX record_tags_record ON record_tags (record_type, record_id);

-- Saved filters. `filter` is JSON, see src/lib/segments.ts.
CREATE TABLE segments (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  filter     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

-- One row per CSV import run.
CREATE TABLE imports (
  id         TEXT PRIMARY KEY,
  target     TEXT NOT NULL CHECK (target IN ('contacts', 'organizations')),
  file_name  TEXT NOT NULL,
  preset     TEXT,
  mapping    TEXT NOT NULL,
  rows_total INTEGER NOT NULL DEFAULT 0,
  created    INTEGER NOT NULL DEFAULT 0,
  updated    INTEGER NOT NULL DEFAULT 0,
  skipped    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Hash of every imported row, so re-importing the same report skips rows already seen.
CREATE TABLE import_rows (
  row_hash   TEXT PRIMARY KEY,
  import_id  TEXT NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
  record_id  TEXT
);

-- Column mappings remembered per CSV header layout, so a monthly report imports in one step.
CREATE TABLE import_mappings (
  header_signature TEXT PRIMARY KEY,
  target           TEXT NOT NULL,
  preset           TEXT,
  mapping          TEXT NOT NULL,
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------- audit triggers ----------

DROP TRIGGER contacts_audit_insert;
DROP TRIGGER contacts_audit_update;

CREATE TRIGGER contacts_audit_insert AFTER INSERT ON contacts BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('contacts', NEW.id, 'create',
          json_object('name', NEW.name, 'type', NEW.type, 'email', NEW.email, 'phone', NEW.phone,
                      'city', NEW.city, 'notes', NEW.notes, 'organization_id', NEW.organization_id,
                      'title', NEW.title, 'email_2', NEW.email_2, 'phone_2', NEW.phone_2,
                      'region', NEW.region, 'country', NEW.country, 'birthday', NEW.birthday,
                      'socials', NEW.socials, 'preferred_channel', NEW.preferred_channel,
                      'consent_at', NEW.consent_at, 'consent_source', NEW.consent_source,
                      'email_opt_out', NEW.email_opt_out, 'source', NEW.source,
                      'external_id', NEW.external_id));
END;

-- Score and last-interaction changes are derived values, so they are not audited on their own.
CREATE TRIGGER contacts_audit_update AFTER UPDATE ON contacts
WHEN NOT (OLD.name IS NEW.name AND OLD.type IS NEW.type AND OLD.email IS NEW.email AND OLD.phone IS NEW.phone
      AND OLD.city IS NEW.city AND OLD.notes IS NEW.notes AND OLD.organization_id IS NEW.organization_id
      AND OLD.title IS NEW.title AND OLD.email_2 IS NEW.email_2 AND OLD.phone_2 IS NEW.phone_2
      AND OLD.region IS NEW.region AND OLD.country IS NEW.country AND OLD.birthday IS NEW.birthday
      AND OLD.socials IS NEW.socials AND OLD.preferred_channel IS NEW.preferred_channel
      AND OLD.consent_at IS NEW.consent_at AND OLD.consent_source IS NEW.consent_source
      AND OLD.email_opt_out IS NEW.email_opt_out AND OLD.source IS NEW.source
      AND OLD.external_id IS NEW.external_id AND OLD.deleted_at IS NEW.deleted_at)
BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('contacts', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'type', OLD.type, 'email', OLD.email, 'phone', OLD.phone,
                      'city', OLD.city, 'notes', OLD.notes, 'organization_id', OLD.organization_id,
                      'title', OLD.title, 'email_2', OLD.email_2, 'phone_2', OLD.phone_2,
                      'region', OLD.region, 'country', OLD.country, 'birthday', OLD.birthday,
                      'socials', OLD.socials, 'preferred_channel', OLD.preferred_channel,
                      'consent_at', OLD.consent_at, 'consent_source', OLD.consent_source,
                      'email_opt_out', OLD.email_opt_out, 'source', OLD.source,
                      'external_id', OLD.external_id, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'type', NEW.type, 'email', NEW.email, 'phone', NEW.phone,
                      'city', NEW.city, 'notes', NEW.notes, 'organization_id', NEW.organization_id,
                      'title', NEW.title, 'email_2', NEW.email_2, 'phone_2', NEW.phone_2,
                      'region', NEW.region, 'country', NEW.country, 'birthday', NEW.birthday,
                      'socials', NEW.socials, 'preferred_channel', NEW.preferred_channel,
                      'consent_at', NEW.consent_at, 'consent_source', NEW.consent_source,
                      'email_opt_out', NEW.email_opt_out, 'source', NEW.source,
                      'external_id', NEW.external_id, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER organizations_audit_insert AFTER INSERT ON organizations BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('organizations', NEW.id, 'create',
          json_object('name', NEW.name, 'type', NEW.type, 'website', NEW.website, 'email', NEW.email,
                      'phone', NEW.phone, 'address', NEW.address, 'city', NEW.city, 'region', NEW.region,
                      'country', NEW.country, 'notes', NEW.notes));
END;

CREATE TRIGGER organizations_audit_update AFTER UPDATE ON organizations BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('organizations', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'type', OLD.type, 'website', OLD.website, 'email', OLD.email,
                      'phone', OLD.phone, 'address', OLD.address, 'city', OLD.city, 'region', OLD.region,
                      'country', OLD.country, 'notes', OLD.notes, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'type', NEW.type, 'website', NEW.website, 'email', NEW.email,
                      'phone', NEW.phone, 'address', NEW.address, 'city', NEW.city, 'region', NEW.region,
                      'country', NEW.country, 'notes', NEW.notes, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER interactions_audit_insert AFTER INSERT ON interactions BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('interactions', NEW.id, 'create',
          json_object('contact_id', NEW.contact_id, 'occurred_at', NEW.occurred_at, 'channel', NEW.channel,
                      'summary', NEW.summary, 'follow_up_on', NEW.follow_up_on));
END;

CREATE TRIGGER interactions_audit_update AFTER UPDATE ON interactions BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('interactions', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('contact_id', OLD.contact_id, 'occurred_at', OLD.occurred_at, 'channel', OLD.channel,
                      'summary', OLD.summary, 'follow_up_on', OLD.follow_up_on,
                      'follow_up_done', OLD.follow_up_done, 'deleted_at', OLD.deleted_at),
          json_object('contact_id', NEW.contact_id, 'occurred_at', NEW.occurred_at, 'channel', NEW.channel,
                      'summary', NEW.summary, 'follow_up_on', NEW.follow_up_on,
                      'follow_up_done', NEW.follow_up_done, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER relationships_audit_insert AFTER INSERT ON relationships BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('relationships', NEW.id, 'create',
          json_object('contact_id', NEW.contact_id, 'related_contact_id', NEW.related_contact_id,
                      'organization_id', NEW.organization_id, 'role', NEW.role, 'strength', NEW.strength));
END;

CREATE TRIGGER relationships_audit_update AFTER UPDATE ON relationships BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('relationships', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('role', OLD.role, 'strength', OLD.strength, 'notes', OLD.notes, 'deleted_at', OLD.deleted_at),
          json_object('role', NEW.role, 'strength', NEW.strength, 'notes', NEW.notes, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER segments_audit_insert AFTER INSERT ON segments BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('segments', NEW.id, 'create', json_object('name', NEW.name, 'filter', NEW.filter));
END;

CREATE TRIGGER segments_audit_update AFTER UPDATE ON segments BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('segments', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'filter', OLD.filter, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'filter', NEW.filter, 'deleted_at', NEW.deleted_at));
END;
