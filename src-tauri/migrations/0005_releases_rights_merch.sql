-- 0005: Phase 4, releases, rights and merch.
-- Releases and tracks, agreements (booking, license, sync, publishing, split
-- sheets...), ownership splits, merch products with stock by location, and
-- the links from money (transactions.link_type 'release' / 'product' /
-- 'agreement', royalty_expectations.agreement_id) that 0003 left room for.
-- Amounts are whole cents; dates are local YYYY-MM-DD.

CREATE TABLE releases (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  artist             TEXT,
  type               TEXT NOT NULL DEFAULT 'single'
                     CHECK (type IN ('single', 'ep', 'album', 'compilation', 'live', 'other')),
  status             TEXT NOT NULL DEFAULT 'planning'
                     CHECK (status IN ('planning', 'scheduled', 'released', 'cancelled')),
  release_on         TEXT,
  distributor_id     TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  label_id           TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  upc                TEXT,
  catalog_number     TEXT,
  presave_url        TEXT,
  notes              TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at         TEXT
);
CREATE INDEX releases_date ON releases (release_on) WHERE deleted_at IS NULL;

-- A track may exist before it is on a release (release_id NULL).
CREATE TABLE tracks (
  id               TEXT PRIMARY KEY,
  release_id       TEXT REFERENCES releases (id) ON DELETE SET NULL,
  track_no         INTEGER CHECK (track_no IS NULL OR track_no >= 1),
  title            TEXT NOT NULL,
  isrc             TEXT,
  iswc             TEXT,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  writers          TEXT,
  producers        TEXT,
  explicit         INTEGER NOT NULL DEFAULT 0,
  notes            TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at       TEXT
);
CREATE INDEX tracks_release ON tracks (release_id, track_no) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX tracks_isrc ON tracks (isrc) WHERE isrc IS NOT NULL AND deleted_at IS NULL;

-- Contracts and deals. A split sheet is an agreement of type 'split_sheet'
-- whose shares live in splits. Optional links to the release, track or gig
-- the agreement is about.
CREATE TABLE agreements (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  type                TEXT NOT NULL DEFAULT 'license'
                      CHECK (type IN ('booking', 'license', 'sync', 'publishing', 'split_sheet', 'distribution',
                                      'management', 'producer', 'other')),
  status              TEXT NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft', 'sent', 'signed', 'active', 'expired', 'terminated')),
  organization_id     TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  contact_id          TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  release_id          TEXT REFERENCES releases (id) ON DELETE SET NULL,
  track_id            TEXT REFERENCES tracks (id) ON DELETE SET NULL,
  gig_id              TEXT REFERENCES gigs (id) ON DELETE SET NULL,
  start_on            TEXT,
  end_on              TEXT,
  renewal_on          TEXT,
  auto_renews         INTEGER NOT NULL DEFAULT 0,
  -- Days before renewal_on (or end_on) by which notice must be given.
  notice_days         INTEGER CHECK (notice_days IS NULL OR notice_days >= 0),
  fee_cents           INTEGER CHECK (fee_cents IS NULL OR fee_cents >= 0),
  -- Whether the fee is paid to the artist ('in') or by the artist ('out').
  fee_direction       TEXT NOT NULL DEFAULT 'in' CHECK (fee_direction IN ('in', 'out')),
  currency            TEXT NOT NULL DEFAULT 'USD',
  payment_due_on      TEXT,
  territory           TEXT,
  media               TEXT,
  terms               TEXT,
  signed_on           TEXT,
  notes               TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at          TEXT
);
CREATE INDEX agreements_renewal ON agreements (renewal_on) WHERE deleted_at IS NULL;
CREATE INDEX agreements_release ON agreements (release_id) WHERE release_id IS NOT NULL;
CREATE INDEX agreements_track ON agreements (track_id) WHERE track_id IS NOT NULL;
CREATE INDEX royalty_expectations_agreement ON royalty_expectations (agreement_id) WHERE agreement_id IS NOT NULL;

-- Who owns what share of a track (or of whatever an agreement covers).
-- share_type: 'publishing' (the song: writers and publishers) or 'master'
-- (the recording: artists, producers, labels). Each adds up to 100.
CREATE TABLE splits (
  id              TEXT PRIMARY KEY,
  track_id        TEXT REFERENCES tracks (id) ON DELETE CASCADE,
  agreement_id    TEXT REFERENCES agreements (id) ON DELETE CASCADE,
  contact_id      TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  organization_id TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  party_name      TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'writer'
                  CHECK (role IN ('writer', 'composer', 'lyricist', 'publisher', 'producer', 'performer',
                                  'featured_artist', 'master_owner', 'label', 'other')),
  share_type      TEXT NOT NULL DEFAULT 'publishing' CHECK (share_type IN ('publishing', 'master')),
  percentage      REAL NOT NULL CHECK (percentage > 0 AND percentage <= 100),
  pro             TEXT,
  ipi             TEXT,
  signed_on       TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at      TEXT,
  CHECK (track_id IS NOT NULL OR agreement_id IS NOT NULL)
);
CREATE INDEX splits_track ON splits (track_id) WHERE deleted_at IS NULL;
CREATE INDEX splits_agreement ON splits (agreement_id) WHERE deleted_at IS NULL;

-- ---------- merch ----------

CREATE TABLE products (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  variant           TEXT,
  sku               TEXT,
  kind              TEXT NOT NULL DEFAULT 'apparel'
                    CHECK (kind IN ('apparel', 'vinyl', 'cd', 'cassette', 'digital', 'poster', 'accessory', 'bundle', 'other')),
  release_id        TEXT REFERENCES releases (id) ON DELETE SET NULL,
  cost_cents        INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0),
  price_cents       INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  currency          TEXT NOT NULL DEFAULT 'USD',
  reorder_threshold INTEGER CHECK (reorder_threshold IS NULL OR reorder_threshold >= 0),
  -- Digital items and services have no stock to count.
  track_stock       INTEGER NOT NULL DEFAULT 1,
  active            INTEGER NOT NULL DEFAULT 1,
  notes             TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at        TEXT
);
CREATE UNIQUE INDEX products_sku ON products (sku COLLATE NOCASE) WHERE sku IS NOT NULL AND deleted_at IS NULL;

-- Where stock sits: home, storage, an online store, or consigned at a venue
-- or shop (organization_id).
CREATE TABLE stock_locations (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'home' CHECK (kind IN ('home', 'storage', 'online', 'consignment', 'other')),
  organization_id TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at      TEXT
);
INSERT INTO stock_locations (id, name, kind) VALUES
  ('loc_home', 'Home', 'home'),
  ('loc_online', 'Online store', 'online');

CREATE TABLE merch_imports (
  id          TEXT PRIMARY KEY,
  source      TEXT NOT NULL,
  file_name   TEXT,
  row_count   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  undone_at   TEXT
);

-- Every change in stock. quantity is signed: + adds stock at the location,
-- - removes it. A transfer is two moves sharing transfer_id.
CREATE TABLE inventory_moves (
  id               TEXT PRIMARY KEY,
  product_id       TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  location_id      TEXT NOT NULL REFERENCES stock_locations (id),
  occurred_on      TEXT NOT NULL,
  quantity         INTEGER NOT NULL CHECK (quantity <> 0),
  reason           TEXT NOT NULL
                   CHECK (reason IN ('restock', 'sale', 'transfer', 'return', 'giveaway', 'damaged', 'count')),
  unit_price_cents INTEGER CHECK (unit_price_cents IS NULL OR unit_price_cents >= 0),
  currency         TEXT,
  transfer_id      TEXT,
  gig_id           TEXT REFERENCES gigs (id) ON DELETE SET NULL,
  transaction_id   TEXT REFERENCES transactions (id) ON DELETE SET NULL,
  source_platform  TEXT,
  external_id      TEXT,
  import_id        TEXT REFERENCES merch_imports (id),
  -- Hash of the order line this came from, so re-importing a file skips it.
  row_hash         TEXT,
  notes            TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at       TEXT
);
CREATE INDEX inventory_moves_product ON inventory_moves (product_id, location_id) WHERE deleted_at IS NULL;
CREATE INDEX inventory_moves_gig ON inventory_moves (gig_id) WHERE gig_id IS NOT NULL;
CREATE UNIQUE INDEX inventory_moves_row_hash ON inventory_moves (row_hash) WHERE row_hash IS NOT NULL;

-- ---------- tasks can now hang off a release or an agreement ----------
-- SQLite cannot change a CHECK constraint, so the table is rebuilt.

CREATE TABLE tasks_new (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  due_on      TEXT,
  due_time    TEXT,
  remind      INTEGER NOT NULL DEFAULT 1,
  notified_at TEXT,
  done_at     TEXT,
  link_type   TEXT CHECK (link_type IS NULL OR link_type IN ('gig', 'tour', 'contact', 'organization', 'release', 'agreement')),
  link_id     TEXT,
  auto_key    TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at  TEXT
);
INSERT INTO tasks_new SELECT id, title, due_on, due_time, remind, notified_at, done_at, link_type, link_id, auto_key, notes, created_at, updated_at, deleted_at FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
CREATE INDEX tasks_due ON tasks (due_on) WHERE done_at IS NULL AND deleted_at IS NULL;
CREATE INDEX tasks_link ON tasks (link_type, link_id);
CREATE UNIQUE INDEX tasks_auto_key ON tasks (auto_key) WHERE auto_key IS NOT NULL AND deleted_at IS NULL;

CREATE TRIGGER tasks_audit_insert AFTER INSERT ON tasks BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('tasks', NEW.id, 'create',
          json_object('title', NEW.title, 'due_on', NEW.due_on, 'due_time', NEW.due_time,
                      'link_type', NEW.link_type, 'link_id', NEW.link_id));
END;

CREATE TRIGGER tasks_audit_update AFTER UPDATE ON tasks
WHEN NOT (OLD.title IS NEW.title AND OLD.due_on IS NEW.due_on AND OLD.due_time IS NEW.due_time
      AND OLD.done_at IS NEW.done_at AND OLD.link_type IS NEW.link_type AND OLD.link_id IS NEW.link_id
      AND OLD.notes IS NEW.notes AND OLD.remind IS NEW.remind AND OLD.deleted_at IS NEW.deleted_at)
BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('tasks', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('title', OLD.title, 'due_on', OLD.due_on, 'due_time', OLD.due_time, 'done_at', OLD.done_at,
                      'link_type', OLD.link_type, 'link_id', OLD.link_id, 'deleted_at', OLD.deleted_at),
          json_object('title', NEW.title, 'due_on', NEW.due_on, 'due_time', NEW.due_time, 'done_at', NEW.done_at,
                      'link_type', NEW.link_type, 'link_id', NEW.link_id, 'deleted_at', NEW.deleted_at));
END;

-- ---------- audit triggers ----------

CREATE TRIGGER releases_audit_insert AFTER INSERT ON releases BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('releases', NEW.id, 'create',
          json_object('title', NEW.title, 'type', NEW.type, 'status', NEW.status, 'release_on', NEW.release_on,
                      'upc', NEW.upc, 'distributor_id', NEW.distributor_id));
END;

CREATE TRIGGER releases_audit_update AFTER UPDATE ON releases BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('releases', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('title', OLD.title, 'artist', OLD.artist, 'type', OLD.type, 'status', OLD.status,
                      'release_on', OLD.release_on, 'distributor_id', OLD.distributor_id, 'label_id', OLD.label_id,
                      'upc', OLD.upc, 'catalog_number', OLD.catalog_number, 'deleted_at', OLD.deleted_at),
          json_object('title', NEW.title, 'artist', NEW.artist, 'type', NEW.type, 'status', NEW.status,
                      'release_on', NEW.release_on, 'distributor_id', NEW.distributor_id, 'label_id', NEW.label_id,
                      'upc', NEW.upc, 'catalog_number', NEW.catalog_number, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER tracks_audit_insert AFTER INSERT ON tracks BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('tracks', NEW.id, 'create',
          json_object('release_id', NEW.release_id, 'track_no', NEW.track_no, 'title', NEW.title, 'isrc', NEW.isrc,
                      'writers', NEW.writers));
END;

CREATE TRIGGER tracks_audit_update AFTER UPDATE ON tracks BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('tracks', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('release_id', OLD.release_id, 'track_no', OLD.track_no, 'title', OLD.title, 'isrc', OLD.isrc,
                      'iswc', OLD.iswc, 'writers', OLD.writers, 'producers', OLD.producers, 'deleted_at', OLD.deleted_at),
          json_object('release_id', NEW.release_id, 'track_no', NEW.track_no, 'title', NEW.title, 'isrc', NEW.isrc,
                      'iswc', NEW.iswc, 'writers', NEW.writers, 'producers', NEW.producers, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER agreements_audit_insert AFTER INSERT ON agreements BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('agreements', NEW.id, 'create',
          json_object('title', NEW.title, 'type', NEW.type, 'status', NEW.status, 'organization_id', NEW.organization_id,
                      'contact_id', NEW.contact_id, 'start_on', NEW.start_on, 'end_on', NEW.end_on,
                      'renewal_on', NEW.renewal_on, 'fee_cents', NEW.fee_cents, 'currency', NEW.currency));
END;

CREATE TRIGGER agreements_audit_update AFTER UPDATE ON agreements BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('agreements', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('title', OLD.title, 'type', OLD.type, 'status', OLD.status, 'organization_id', OLD.organization_id,
                      'contact_id', OLD.contact_id, 'release_id', OLD.release_id, 'track_id', OLD.track_id,
                      'start_on', OLD.start_on, 'end_on', OLD.end_on, 'renewal_on', OLD.renewal_on,
                      'auto_renews', OLD.auto_renews, 'notice_days', OLD.notice_days, 'fee_cents', OLD.fee_cents,
                      'fee_direction', OLD.fee_direction, 'currency', OLD.currency, 'payment_due_on', OLD.payment_due_on,
                      'territory', OLD.territory, 'terms', OLD.terms, 'signed_on', OLD.signed_on, 'deleted_at', OLD.deleted_at),
          json_object('title', NEW.title, 'type', NEW.type, 'status', NEW.status, 'organization_id', NEW.organization_id,
                      'contact_id', NEW.contact_id, 'release_id', NEW.release_id, 'track_id', NEW.track_id,
                      'start_on', NEW.start_on, 'end_on', NEW.end_on, 'renewal_on', NEW.renewal_on,
                      'auto_renews', NEW.auto_renews, 'notice_days', NEW.notice_days, 'fee_cents', NEW.fee_cents,
                      'fee_direction', NEW.fee_direction, 'currency', NEW.currency, 'payment_due_on', NEW.payment_due_on,
                      'territory', NEW.territory, 'terms', NEW.terms, 'signed_on', NEW.signed_on, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER splits_audit_insert AFTER INSERT ON splits BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('splits', NEW.id, 'create',
          json_object('track_id', NEW.track_id, 'agreement_id', NEW.agreement_id, 'party_name', NEW.party_name,
                      'role', NEW.role, 'share_type', NEW.share_type, 'percentage', NEW.percentage));
END;

CREATE TRIGGER splits_audit_update AFTER UPDATE ON splits BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('splits', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('party_name', OLD.party_name, 'contact_id', OLD.contact_id, 'role', OLD.role,
                      'share_type', OLD.share_type, 'percentage', OLD.percentage, 'pro', OLD.pro, 'ipi', OLD.ipi,
                      'signed_on', OLD.signed_on, 'deleted_at', OLD.deleted_at),
          json_object('party_name', NEW.party_name, 'contact_id', NEW.contact_id, 'role', NEW.role,
                      'share_type', NEW.share_type, 'percentage', NEW.percentage, 'pro', NEW.pro, 'ipi', NEW.ipi,
                      'signed_on', NEW.signed_on, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER products_audit_insert AFTER INSERT ON products BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('products', NEW.id, 'create',
          json_object('name', NEW.name, 'variant', NEW.variant, 'sku', NEW.sku, 'cost_cents', NEW.cost_cents,
                      'price_cents', NEW.price_cents, 'reorder_threshold', NEW.reorder_threshold));
END;

CREATE TRIGGER products_audit_update AFTER UPDATE ON products BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('products', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'variant', OLD.variant, 'sku', OLD.sku, 'kind', OLD.kind,
                      'cost_cents', OLD.cost_cents, 'price_cents', OLD.price_cents, 'currency', OLD.currency,
                      'reorder_threshold', OLD.reorder_threshold, 'active', OLD.active, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'variant', NEW.variant, 'sku', NEW.sku, 'kind', NEW.kind,
                      'cost_cents', NEW.cost_cents, 'price_cents', NEW.price_cents, 'currency', NEW.currency,
                      'reorder_threshold', NEW.reorder_threshold, 'active', NEW.active, 'deleted_at', NEW.deleted_at));
END;

-- Stock moves are the history themselves; only removals are audited.
CREATE TRIGGER inventory_moves_audit_update AFTER UPDATE ON inventory_moves
WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before)
  VALUES ('inventory_moves', NEW.id, 'delete',
          json_object('product_id', OLD.product_id, 'location_id', OLD.location_id, 'occurred_on', OLD.occurred_on,
                      'quantity', OLD.quantity, 'reason', OLD.reason, 'import_id', OLD.import_id));
END;
