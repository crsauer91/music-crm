-- 0001: foundation tables. Every business table has id (UUID), created_at,
-- updated_at and deleted_at (soft delete) so restores and future sync stay simple.

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE backup_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT NOT NULL,
  kind          TEXT NOT NULL,
  file_name     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  db_sha256     TEXT NOT NULL,
  record_counts TEXT NOT NULL
);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  table_name TEXT NOT NULL,
  record_id  TEXT NOT NULL,
  action     TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  before     TEXT,
  after      TEXT
);
CREATE INDEX audit_log_record ON audit_log (table_name, record_id);

-- Minimal contacts table so Phase 0 has real data to back up, restore and
-- export. Phase 1 extends it (socials, consent, engagement score, ...).
CREATE TABLE contacts (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL DEFAULT 'fan'
             CHECK (type IN ('fan', 'venue_contact', 'collaborator', 'industry', 'media')),
  email      TEXT,
  phone      TEXT,
  city       TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);
CREATE INDEX contacts_name ON contacts (name) WHERE deleted_at IS NULL;

CREATE TRIGGER contacts_audit_insert AFTER INSERT ON contacts BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('contacts', NEW.id, 'create',
          json_object('name', NEW.name, 'type', NEW.type, 'email', NEW.email,
                      'phone', NEW.phone, 'city', NEW.city, 'notes', NEW.notes));
END;

CREATE TRIGGER contacts_audit_update AFTER UPDATE ON contacts BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('contacts', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'type', OLD.type, 'email', OLD.email,
                      'phone', OLD.phone, 'city', OLD.city, 'notes', OLD.notes, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'type', NEW.type, 'email', NEW.email,
                      'phone', NEW.phone, 'city', NEW.city, 'notes', NEW.notes, 'deleted_at', NEW.deleted_at));
END;
