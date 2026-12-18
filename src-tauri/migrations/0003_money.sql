-- 0003: Phase 2, money.
-- Accounts, categories, transactions, receipts (attachments), auto-categorize
-- rules, bank reconciliations, royalty expectations and statement imports.
-- Amounts are stored as whole cents (INTEGER) to avoid floating point errors.

CREATE TABLE accounts (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  kind                  TEXT NOT NULL DEFAULT 'bank'
                        CHECK (kind IN ('bank', 'card', 'stripe', 'paypal', 'cash', 'other')),
  currency              TEXT NOT NULL DEFAULT 'USD',
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,
  opening_date          TEXT,
  notes                 TEXT,
  archived              INTEGER NOT NULL DEFAULT 0,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at            TEXT
);

-- kind: income and expense count on the dashboard; transfer (moving money
-- between your own accounts, owner draws) does not.
CREATE TABLE categories (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  tax_category TEXT,
  sort         INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at   TEXT
);
CREATE UNIQUE INDEX categories_name ON categories (kind, name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE royalty_expectations (
  id              TEXT PRIMARY KEY,
  payer_type      TEXT NOT NULL DEFAULT 'pro'
                  CHECK (payer_type IN ('pro', 'soundexchange', 'publisher', 'distributor', 'label', 'sync', 'other')),
  organization_id TEXT REFERENCES organizations (id),
  payer_name      TEXT NOT NULL,
  period_label    TEXT NOT NULL,
  period_start    TEXT,
  period_end      TEXT,
  expected_cents  INTEGER NOT NULL DEFAULT 0,
  currency        TEXT NOT NULL DEFAULT 'USD',
  due_on          TEXT,
  -- Phase 4 adds agreements; the column is here so the link needs no migration.
  agreement_id    TEXT,
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at      TEXT
);

CREATE TABLE reconciliations (
  id                    TEXT PRIMARY KEY,
  account_id            TEXT NOT NULL REFERENCES accounts (id),
  statement_date        TEXT NOT NULL,
  closing_balance_cents INTEGER NOT NULL,
  status                TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  completed_at          TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX reconciliations_account ON reconciliations (account_id, statement_date);

-- One row per statement import run (bank, Stripe, PayPal, distributor, PRO).
CREATE TABLE money_imports (
  id         TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts (id),
  file_name  TEXT NOT NULL,
  preset     TEXT,
  mapping    TEXT NOT NULL,
  rows_total INTEGER NOT NULL DEFAULT 0,
  created    INTEGER NOT NULL DEFAULT 0,
  skipped    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE transactions (
  id                     TEXT PRIMARY KEY,
  account_id             TEXT REFERENCES accounts (id),
  occurred_on            TEXT NOT NULL,
  direction              TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount_cents           INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency               TEXT NOT NULL DEFAULT 'USD',
  description            TEXT NOT NULL,
  category_id            TEXT REFERENCES categories (id),
  -- Overrides the category's tax category for this one transaction.
  tax_category           TEXT,
  source_platform        TEXT,
  contact_id             TEXT REFERENCES contacts (id) ON DELETE SET NULL,
  organization_id        TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  royalty_expectation_id TEXT REFERENCES royalty_expectations (id) ON DELETE SET NULL,
  -- Later phases link a gig, release, product or agreement here.
  link_type              TEXT CHECK (link_type IS NULL OR link_type IN ('gig', 'release', 'product', 'agreement')),
  link_id                TEXT,
  cleared                INTEGER NOT NULL DEFAULT 0,
  reconciliation_id      TEXT REFERENCES reconciliations (id),
  external_id            TEXT,
  import_id              TEXT REFERENCES money_imports (id),
  -- Hash of the statement row this came from, so re-importing a statement skips it.
  row_hash               TEXT,
  notes                  TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at             TEXT
);
CREATE INDEX transactions_date ON transactions (occurred_on) WHERE deleted_at IS NULL;
CREATE INDEX transactions_account ON transactions (account_id, occurred_on);
CREATE INDEX transactions_category ON transactions (category_id);
CREATE INDEX transactions_contact ON transactions (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX transactions_organization ON transactions (organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX transactions_royalty ON transactions (royalty_expectation_id) WHERE royalty_expectation_id IS NOT NULL;
CREATE UNIQUE INDEX transactions_row_hash ON transactions (row_hash) WHERE row_hash IS NOT NULL;

-- Files kept in the app's attachments folder (receipts now; contracts, riders
-- and press kits later). stored_path is relative to that folder.
CREATE TABLE attachments (
  id          TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  record_id   TEXT NOT NULL,
  file_name   TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  sha256      TEXT NOT NULL,
  size_bytes  INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at  TEXT
);
CREATE INDEX attachments_record ON attachments (record_type, record_id) WHERE deleted_at IS NULL;

-- "If the description contains X, file it under category Y." Applied on import
-- and when adding a transaction by hand. Lower priority number wins.
CREATE TABLE category_rules (
  id              TEXT PRIMARY KEY,
  match_text      TEXT NOT NULL,
  direction       TEXT CHECK (direction IS NULL OR direction IN ('in', 'out')),
  category_id     TEXT NOT NULL REFERENCES categories (id),
  organization_id TEXT REFERENCES organizations (id) ON DELETE SET NULL,
  priority        INTEGER NOT NULL DEFAULT 100,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at      TEXT
);

-- ---------- starter categories ----------
-- tax_category values follow US Schedule C lines; edit them in Money setup.

INSERT INTO categories (id, name, kind, tax_category, sort) VALUES
  ('cat_live_fees',      'Live performance fees',            'income',  'gross_receipts', 10),
  ('cat_ticket_sales',   'Ticket and door sales',            'income',  'gross_receipts', 20),
  ('cat_merch_sales',    'Merch sales',                      'income',  'gross_receipts', 30),
  ('cat_streaming',      'Streaming and downloads',          'income',  'gross_receipts', 40),
  ('cat_pro_royalties',  'Performance royalties (PRO)',      'income',  'gross_receipts', 50),
  ('cat_neighboring',    'Neighboring rights (SoundExchange)', 'income', 'gross_receipts', 60),
  ('cat_publishing',     'Publishing and mechanical royalties', 'income', 'gross_receipts', 70),
  ('cat_sync',           'Sync and licensing',               'income',  'gross_receipts', 80),
  ('cat_session_work',   'Session work and teaching',        'income',  'gross_receipts', 90),
  ('cat_fan_support',    'Fan support and crowdfunding',     'income',  'gross_receipts', 100),
  ('cat_grants',         'Grants',                           'income',  'other_income',   110),
  ('cat_other_income',   'Other income',                     'income',  'other_income',   120),
  ('cat_travel',         'Travel',                           'expense', 'travel',         200),
  ('cat_lodging',        'Lodging',                          'expense', 'travel',         210),
  ('cat_meals',          'Meals on the road',                'expense', 'meals',          220),
  ('cat_vehicle',        'Vehicle and fuel',                 'expense', 'car_truck',      230),
  ('cat_gear',           'Gear and instruments',             'expense', 'supplies',       240),
  ('cat_recording',      'Recording and production',         'expense', 'contract_labor', 250),
  ('cat_mix_master',     'Mixing and mastering',             'expense', 'contract_labor', 260),
  ('cat_musician_pay',   'Musician and crew pay',            'expense', 'contract_labor', 270),
  ('cat_commissions',    'Management and agent commission',  'expense', 'commissions_fees', 280),
  ('cat_platform_fees',  'Distribution and platform fees',   'expense', 'commissions_fees', 290),
  ('cat_payment_fees',   'Payment processing fees',          'expense', 'commissions_fees', 300),
  ('cat_marketing',      'Marketing and ads',                'expense', 'advertising',    310),
  ('cat_merch_cost',     'Merch cost',                       'expense', 'cogs',           320),
  ('cat_software',       'Software and subscriptions',       'expense', 'office',         330),
  ('cat_rehearsal',      'Rehearsal space',                  'expense', 'rent',           340),
  ('cat_legal',          'Legal and professional',           'expense', 'legal_professional', 350),
  ('cat_insurance',      'Insurance',                        'expense', 'insurance',      360),
  ('cat_other_expense',  'Other expense',                    'expense', 'other_expense',  370),
  ('cat_transfer',       'Transfer between my accounts',     'transfer', 'not_taxable',   400),
  ('cat_owner',          'Owner draw or contribution',       'transfer', 'not_taxable',   410);

-- ---------- audit triggers (money changes are always recorded) ----------

CREATE TRIGGER transactions_audit_insert AFTER INSERT ON transactions BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('transactions', NEW.id, 'create',
          json_object('account_id', NEW.account_id, 'occurred_on', NEW.occurred_on, 'direction', NEW.direction,
                      'amount_cents', NEW.amount_cents, 'currency', NEW.currency, 'description', NEW.description,
                      'category_id', NEW.category_id, 'tax_category', NEW.tax_category,
                      'contact_id', NEW.contact_id, 'organization_id', NEW.organization_id,
                      'royalty_expectation_id', NEW.royalty_expectation_id, 'import_id', NEW.import_id));
END;

CREATE TRIGGER transactions_audit_update AFTER UPDATE ON transactions BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('transactions', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('account_id', OLD.account_id, 'occurred_on', OLD.occurred_on, 'direction', OLD.direction,
                      'amount_cents', OLD.amount_cents, 'currency', OLD.currency, 'description', OLD.description,
                      'category_id', OLD.category_id, 'tax_category', OLD.tax_category,
                      'contact_id', OLD.contact_id, 'organization_id', OLD.organization_id,
                      'royalty_expectation_id', OLD.royalty_expectation_id, 'cleared', OLD.cleared,
                      'reconciliation_id', OLD.reconciliation_id, 'notes', OLD.notes, 'deleted_at', OLD.deleted_at),
          json_object('account_id', NEW.account_id, 'occurred_on', NEW.occurred_on, 'direction', NEW.direction,
                      'amount_cents', NEW.amount_cents, 'currency', NEW.currency, 'description', NEW.description,
                      'category_id', NEW.category_id, 'tax_category', NEW.tax_category,
                      'contact_id', NEW.contact_id, 'organization_id', NEW.organization_id,
                      'royalty_expectation_id', NEW.royalty_expectation_id, 'cleared', NEW.cleared,
                      'reconciliation_id', NEW.reconciliation_id, 'notes', NEW.notes, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER accounts_audit_insert AFTER INSERT ON accounts BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('accounts', NEW.id, 'create',
          json_object('name', NEW.name, 'kind', NEW.kind, 'currency', NEW.currency,
                      'opening_balance_cents', NEW.opening_balance_cents, 'opening_date', NEW.opening_date));
END;

CREATE TRIGGER accounts_audit_update AFTER UPDATE ON accounts BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('accounts', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('name', OLD.name, 'kind', OLD.kind, 'currency', OLD.currency,
                      'opening_balance_cents', OLD.opening_balance_cents, 'opening_date', OLD.opening_date,
                      'archived', OLD.archived, 'deleted_at', OLD.deleted_at),
          json_object('name', NEW.name, 'kind', NEW.kind, 'currency', NEW.currency,
                      'opening_balance_cents', NEW.opening_balance_cents, 'opening_date', NEW.opening_date,
                      'archived', NEW.archived, 'deleted_at', NEW.deleted_at));
END;

CREATE TRIGGER royalty_expectations_audit_insert AFTER INSERT ON royalty_expectations BEGIN
  INSERT INTO audit_log (table_name, record_id, action, after)
  VALUES ('royalty_expectations', NEW.id, 'create',
          json_object('payer_name', NEW.payer_name, 'period_label', NEW.period_label,
                      'expected_cents', NEW.expected_cents, 'currency', NEW.currency, 'due_on', NEW.due_on));
END;

CREATE TRIGGER royalty_expectations_audit_update AFTER UPDATE ON royalty_expectations BEGIN
  INSERT INTO audit_log (table_name, record_id, action, before, after)
  VALUES ('royalty_expectations', NEW.id,
          CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
          json_object('payer_name', OLD.payer_name, 'period_label', OLD.period_label,
                      'expected_cents', OLD.expected_cents, 'currency', OLD.currency, 'due_on', OLD.due_on,
                      'deleted_at', OLD.deleted_at),
          json_object('payer_name', NEW.payer_name, 'period_label', NEW.period_label,
                      'expected_cents', NEW.expected_cents, 'currency', NEW.currency, 'due_on', NEW.due_on,
                      'deleted_at', NEW.deleted_at));
END;
