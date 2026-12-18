-- 0004: Phase 3, live.
-- Venue profiles (on top of organizations), tours, gigs with a booking
-- pipeline, and tasks with reminders. Money links to gigs through the
-- transactions.link_type / link_id columns that 0003 left room for.
-- Amounts are whole cents; dates are local YYYY-MM-DD, times local HH:MM.

-- One profile per venue organization.
CREATE TABLE venue_profiles (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  capacity        INTEGER CHECK (capacity IS NULL OR capacity >= 0),
  stage_specs     TEXT,
  pa_specs        TEXT,
  load_in_notes   TEXT,
  parking_notes   TEXT,
  hospitality     TEXT,
  audience_notes  TEXT,
  -- 1 (slow or disputed payment) to 5 (pays on the night, no fuss).
  payment_rating  INTEGER CHECK (payment_rating IS NULL OR payment_rating BETWEEN 1 AND 5),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at      TEXT
);
CREATE UNIQUE INDEX venue_profiles_org ON venue_profiles (organization_id);

CREATE TABLE tours (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  start_on     TEXT,
  end_on       TEXT,
  budget_cents INTEGER CHECK (budget_cents IS NULL OR budget_cents >= 0),
  currency     TEXT NOT NULL DEFAULT 'USD',
  notes        TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at   TEXT
);

-- Booking pipeline: inquiry > hold > confirmed > advanced > played > paid,
-- plus cancelled. deal_type decides what the artist is owed:
--   guarantee  : guarantee_cents
--   door_split : split_pct of (ticket gross - house costs)
--   versus     : whichever of the two is higher
--   none       : free, benefit or pay-what-you-can
CREATE TABLE gigs (
  id                  TEXT PRIMARY KEY,
  title               TEXT,
  tour_id             TEXT REFERENCES tours (id) ON DELETE SET NULL,
  venue_id            TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  -- Free-text venue for one-off places that are not worth an organization.
  venue_name          TEXT,
  city                TEXT,
  region              TEXT,
  country             TEXT,
  status              TEXT NOT NULL DEFAULT 'inquiry'
                      CHECK (status IN ('inquiry', 'hold', 'confirmed', 'advanced', 'played', 'paid', 'cancelled')),
  hold_rank           INTEGER CHECK (hold_rank IS NULL OR hold_rank >= 1),
  play_on             TEXT NOT NULL,
  load_in_at          TEXT,
  soundcheck_at       TEXT,
  doors_at            TEXT,
  set_at              TEXT,
  set_minutes         INTEGER CHECK (set_minutes IS NULL OR set_minutes > 0),
  curfew_at           TEXT,
  billing             TEXT,
  deal_type           TEXT NOT NULL DEFAULT 'guarantee'
                      CHECK (deal_type IN ('guarantee', 'door_split', 'versus', 'none')),
  currency            TEXT NOT NULL DEFAULT 'USD',
  guarantee_cents     INTEGER CHECK (guarantee_cents IS NULL OR guarantee_cents >= 0),
  split_pct           REAL CHECK (split_pct IS NULL OR (split_pct >= 0 AND split_pct <= 100)),
  house_costs_cents   INTEGER CHECK (house_costs_cents IS NULL OR house_costs_cents >= 0),
  ticket_price_cents  INTEGER CHECK (ticket_price_cents IS NULL OR ticket_price_cents >= 0),
  -- Overrides the venue's capacity for this show (e.g. a seated layout).
  capacity            INTEGER CHECK (capacity IS NULL OR capacity >= 0),
  tickets_sold        INTEGER CHECK (tickets_sold IS NULL OR tickets_sold >= 0),
  comps               INTEGER CHECK (comps IS NULL OR comps >= 0),
  deposit_cents       INTEGER CHECK (deposit_cents IS NULL OR deposit_cents >= 0),
  deposit_due_on      TEXT,
  deposit_received_on TEXT,
  promoter_contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  day_contact_id      TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  rider               TEXT,
  hospitality         TEXT,
  notes               TEXT,
  settled_on          TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at          TEXT
);
CREATE INDEX gigs_date ON gigs (play_on) WHERE deleted_at IS NULL;
CREATE INDEX gigs_tour ON gigs (tour_id) WHERE deleted_at IS NULL;
CREATE INDEX gigs_venue ON gigs (venue_id) WHERE deleted_at IS NULL;

-- Tasks and reminders. A task can hang off a gig, tour, contact or
-- organization. auto_key marks tasks the app created from a template
-- (e.g. a gig's advance checklist) so they are never added twice.
CREATE TABLE tasks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  due_on      TEXT,
  due_time    TEXT,
  remind      INTEGER NOT NULL DEFAULT 1,
  notified_at TEXT,
  done_at     TEXT,
  link_type   TEXT CHECK (link_type IS NULL OR link_type IN ('gig', 'tour', 'contact', 'organization')),
  link_id     TEXT,
  auto_key    TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at  TEXT
);
CREATE INDEX tasks_due ON tasks (due_on) WHERE done_at IS NULL AND deleted_at IS NULL;
CREATE INDEX tasks_link ON tasks (link_type, link_id);
CREATE UNIQUE INDEX tasks_auto_key ON tasks (auto_key) WHERE auto_key IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX transactions_link ON transactions (link_type, link_id) WHERE link_id IS NOT NULL;

-- ---------- audit triggers ----------

CREATE TRIGGER gigs_audit_insert AFTER INSERT ON gigs BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('gigs', NEW.id, 'create',
          json_object('title', NEW.title, 'tour_id', NEW.tour_id, 'venue_id', NEW.venue_id, 'venue_name', NEW.venue_name,
                      'status', NEW.status, 'play_on', NEW.play_on, 'deal_type', NEW.deal_type,
                      'guarantee_cents', NEW.guarantee_cents, 'split_pct', NEW.split_pct, 'currency', NEW.currency));
END;

CREATE TRIGGER gigs_audit_update AFTER UPDATE ON gigs BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('gigs', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('title', OLD.title, 'tour_id', OLD.tour_id, 'venue_id', OLD.venue_id, 'venue_name', OLD.venue_name,
                      'status', OLD.status, 'play_on', OLD.play_on, 'deal_type', OLD.deal_type,
                      'guarantee_cents', OLD.guarantee_cents, 'split_pct', OLD.split_pct,
                      'house_costs_cents', OLD.house_costs_cents, 'ticket_price_cents', OLD.ticket_price_cents,
                      'tickets_sold', OLD.tickets_sold, 'deposit_cents', OLD.deposit_cents,
                      'deposit_received_on', OLD.deposit_received_on, 'settled_on', OLD.settled_on,
                      'currency', OLD.currency, 'deleted_at', OLD.deleted_at),
          json_object('title', NEW.title, 'tour_id', NEW.tour_id, 'venue_id', NEW.venue_id, 'venue_name', NEW.venue_name,
                      'status', NEW.status, 'play_on', NEW.play_on, 'deal_type', NEW.deal_type,
                      'guarantee_cents', NEW.guarantee_cents, 'split_pct', NEW.split_pct,
                      'house_costs_cents', NEW.house_costs_cents, 'ticket_price_cents', NEW.ticket_price_cents,
                      'tickets_sold', NEW.tickets_sold, 'deposit_cents', NEW.deposit_cents,
                      'deposit_received_on', NEW.deposit_received_on, 'settled_on', NEW.settled_on,
                      'currency', NEW.currency, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER tours_audit_insert AFTER INSERT ON tours BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('tours', NEW.id, 'create',
          json_object('name', NEW.name, 'start_on', NEW.start_on, 'end_on', NEW.end_on,
                      'budget_cents', NEW.budget_cents, 'currency', NEW.currency));
END;

CREATE TRIGGER tours_audit_update AFTER UPDATE ON tours BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('tours', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'start_on', OLD.start_on, 'end_on', OLD.end_on,
                      'budget_cents', OLD.budget_cents, 'currency', OLD.currency, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'start_on', NEW.start_on, 'end_on', NEW.end_on,
                      'budget_cents', NEW.budget_cents, 'currency', NEW.currency, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER venue_profiles_audit_insert AFTER INSERT ON venue_profiles BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('venue_profiles', NEW.id, 'create',
          json_object('organization_id', NEW.organization_id, 'capacity', NEW.capacity, 'payment_rating', NEW.payment_rating));
END;

CREATE TRIGGER venue_profiles_audit_update AFTER UPDATE ON venue_profiles BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('venue_profiles', NEW.id, 'update',
          json_object('capacity', OLD.capacity, 'stage_specs', OLD.stage_specs, 'pa_specs', OLD.pa_specs,
                      'load_in_notes', OLD.load_in_notes, 'parking_notes', OLD.parking_notes,
                      'hospitality', OLD.hospitality, 'audience_notes', OLD.audience_notes,
                      'payment_rating', OLD.payment_rating),
          json_object('capacity', NEW.capacity, 'stage_specs', NEW.stage_specs, 'pa_specs', NEW.pa_specs,
                      'load_in_notes', NEW.load_in_notes, 'parking_notes', NEW.parking_notes,
                      'hospitality', NEW.hospitality, 'audience_notes', NEW.audience_notes,
                      'payment_rating', NEW.payment_rating));
END;

-- Reminder bookkeeping (notified_at) is not worth an audit row.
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

-- Linking money to a gig is now part of a transaction's audited history.
DROP TRIGGER transactions_audit_update;

CREATE TRIGGER transactions_audit_update AFTER UPDATE ON transactions BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('transactions', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('account_id', OLD.account_id, 'occurred_on', OLD.occurred_on, 'direction', OLD.direction,
                      'amount_cents', OLD.amount_cents, 'currency', OLD.currency, 'description', OLD.description,
                      'category_id', OLD.category_id, 'tax_category', OLD.tax_category,
                      'contact_id', OLD.contact_id, 'organization_id', OLD.organization_id,
                      'royalty_expectation_id', OLD.royalty_expectation_id, 'link_type', OLD.link_type,
                      'link_id', OLD.link_id, 'cleared', OLD.cleared,
                      'reconciliation_id', OLD.reconciliation_id, 'notes', OLD.notes, 'deleted_at', OLD.deleted_at),
          json_object('account_id', NEW.account_id, 'occurred_on', NEW.occurred_on, 'direction', NEW.direction,
                      'amount_cents', NEW.amount_cents, 'currency', NEW.currency, 'description', NEW.description,
                      'category_id', NEW.category_id, 'tax_category', NEW.tax_category,
                      'contact_id', NEW.contact_id, 'organization_id', NEW.organization_id,
                      'royalty_expectation_id', NEW.royalty_expectation_id, 'link_type', NEW.link_type,
                      'link_id', NEW.link_id, 'cleared', NEW.cleared,
                      'reconciliation_id', NEW.reconciliation_id, 'notes', NEW.notes, 'deleted_at', NEW.deleted_at));
END;
