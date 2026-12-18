//! SQLite connection and numbered migrations.
//!
//! Migrations live in `src-tauri/migrations/NNNN_name.sql` and are embedded in
//! the binary. The applied version is stored in `PRAGMA user_version`. Each
//! migration runs in its own transaction, so a failure leaves the database at
//! the last good version; a pre-migration backup is taken by the caller first.

use rusqlite::Connection;
use std::path::Path;

pub const MIGRATIONS: &[(i64, &str, &str)] = &[
    (1, "init", include_str!("../migrations/0001_init.sql")),
    (2, "contacts_and_fans", include_str!("../migrations/0002_contacts_and_fans.sql")),
    (3, "money", include_str!("../migrations/0003_money.sql")),
    (4, "live", include_str!("../migrations/0004_live.sql")),
    (5, "releases_rights_merch", include_str!("../migrations/0005_releases_rights_merch.sql")),
];

pub fn latest_version() -> i64 {
    MIGRATIONS.last().map(|m| m.0).unwrap_or(0)
}

pub fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("Could not open database: {e}"))?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )
    .map_err(|e| format!("Could not configure database: {e}"))?;
    Ok(conn)
}

pub fn user_version(conn: &Connection) -> Result<i64, String> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())
}

pub fn pending(conn: &Connection) -> Result<Vec<i64>, String> {
    let current = user_version(conn)?;
    Ok(MIGRATIONS.iter().filter(|m| m.0 > current).map(|m| m.0).collect())
}

pub fn migrate(conn: &mut Connection) -> Result<i64, String> {
    let current = user_version(conn)?;
    if current > latest_version() {
        return Err(format!(
            "This database was made by a newer version of Music CRM (schema {current}). Please update the app."
        ));
    }
    for (version, name, sql) in MIGRATIONS.iter().filter(|m| m.0 > current) {
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute_batch(sql).map_err(|e| format!("Migration {version} ({name}) failed: {e}"))?;
        tx.pragma_update(None, "user_version", version).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| format!("Migration {version} ({name}) failed to commit: {e}"))?;
    }
    user_version(conn)
}

/// Names of user tables, in a stable order (excludes SQLite internals).
pub fn table_names(conn: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map_err(|e| e.to_string())?;
    let names = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(names)
}

pub fn record_counts(conn: &Connection) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    let mut out = serde_json::Map::new();
    for t in table_names(conn)? {
        let n: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM \"{}\"", t.replace('"', "\"\"")), [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        out.insert(t, n.into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_fresh_database_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        assert_eq!(migrate(&mut conn).unwrap(), latest_version());
        assert_eq!(migrate(&mut conn).unwrap(), latest_version());
        assert!(table_names(&conn).unwrap().contains(&"contacts".to_string()));
    }

    #[test]
    fn audit_trigger_records_changes() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        migrate(&mut conn).unwrap();
        conn.execute("INSERT INTO contacts (id, name) VALUES ('a', 'Ada')", []).unwrap();
        conn.execute("UPDATE contacts SET deleted_at = 'x' WHERE id = 'a'", []).unwrap();
        let actions: Vec<String> = conn
            .prepare("SELECT action FROM audit_log ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(actions, vec!["create", "delete"]);
    }

    #[test]
    fn phase1_tables_and_derived_fields_are_not_audited() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        migrate(&mut conn).unwrap();
        for t in ["organizations", "relationships", "interactions", "tags", "record_tags", "segments", "imports"] {
            assert!(table_names(&conn).unwrap().contains(&t.to_string()), "missing {t}");
        }
        conn.execute("INSERT INTO organizations (id, name, type) VALUES ('o', 'Mohawk', 'venue')", []).unwrap();
        conn.execute("INSERT INTO contacts (id, name, organization_id) VALUES ('a', 'Ada', 'o')", []).unwrap();
        conn.execute("INSERT INTO interactions (id, contact_id, occurred_at, summary) VALUES ('i', 'a', '2026-12-01', 'Met at show')", []).unwrap();
        // Score updates are derived and must not flood the audit log.
        conn.execute("UPDATE contacts SET engagement_score = 40 WHERE id = 'a'", []).unwrap();
        conn.execute("UPDATE contacts SET city = 'Austin' WHERE id = 'a'", []).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM audit_log WHERE table_name = 'contacts' AND record_id = 'a'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 2);
        // Hard delete (erase) cascades to interactions.
        conn.execute("DELETE FROM contacts WHERE id = 'a'", []).unwrap();
        let left: i64 = conn.query_row("SELECT COUNT(*) FROM interactions", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn upgrades_a_version_1_database_keeping_contacts() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        let tx = conn.transaction().unwrap();
        tx.execute_batch(MIGRATIONS[0].2).unwrap();
        tx.pragma_update(None, "user_version", 1).unwrap();
        tx.commit().unwrap();
        conn.execute("INSERT INTO contacts (id, name, email) VALUES ('a', 'Ada', 'ada@example.com')", []).unwrap();
        assert_eq!(migrate(&mut conn).unwrap(), latest_version());
        let (email, score): (String, i64) = conn
            .query_row("SELECT email, engagement_score FROM contacts WHERE id = 'a'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!((email.as_str(), score), ("ada@example.com", 0));
    }

    #[test]
    fn phase2_money_tables_seed_categories_and_audit() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        // Upgrade path: a 0.2 database with a contact gains the money tables.
        let tx = conn.transaction().unwrap();
        tx.execute_batch(MIGRATIONS[0].2).unwrap();
        tx.execute_batch(MIGRATIONS[1].2).unwrap();
        tx.pragma_update(None, "user_version", 2).unwrap();
        tx.commit().unwrap();
        conn.execute("INSERT INTO contacts (id, name) VALUES ('a', 'Ada')", []).unwrap();
        assert_eq!(migrate(&mut conn).unwrap(), latest_version());
        for t in ["accounts", "categories", "transactions", "attachments", "category_rules", "reconciliations", "royalty_expectations", "money_imports"] {
            assert!(table_names(&conn).unwrap().contains(&t.to_string()), "missing {t}");
        }
        let cats: i64 = conn.query_row("SELECT COUNT(*) FROM categories WHERE kind = 'income'", [], |r| r.get(0)).unwrap();
        assert!(cats >= 10);

        conn.execute("INSERT INTO accounts (id, name) VALUES ('acc', 'Checking')", []).unwrap();
        conn.execute(
            "INSERT INTO transactions (id, account_id, occurred_on, direction, amount_cents, description, category_id, contact_id, row_hash)
             VALUES ('t1', 'acc', '2026-12-01', 'in', 50000, 'Gig fee', 'cat_live_fees', 'a', 'h1')",
            [],
        )
        .unwrap();
        // Negative amounts are rejected (direction carries the sign).
        assert!(conn
            .execute("INSERT INTO transactions (id, occurred_on, direction, amount_cents, description) VALUES ('t2', '2026-12-01', 'out', -5, 'x')", [])
            .is_err());
        // The same statement row cannot be imported twice.
        assert!(conn
            .execute("INSERT INTO transactions (id, occurred_on, direction, amount_cents, description, row_hash) VALUES ('t3', '2026-12-01', 'in', 5, 'x', 'h1')", [])
            .is_err());
        conn.execute("UPDATE transactions SET amount_cents = 45000 WHERE id = 't1'", []).unwrap();
        let actions: Vec<String> = conn
            .prepare("SELECT action FROM audit_log WHERE table_name = 'transactions' ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(actions, vec!["create", "update"]);
        // Erasing a contact keeps the money but drops the link.
        conn.execute("DELETE FROM contacts WHERE id = 'a'", []).unwrap();
        let contact: Option<String> = conn.query_row("SELECT contact_id FROM transactions WHERE id = 't1'", [], |r| r.get(0)).unwrap();
        assert_eq!(contact, None);
    }
    #[test]
    fn phase3_live_tables_link_money_and_audit() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        // Upgrade path: a 0.3 database with a transaction gains the live tables.
        let tx = conn.transaction().unwrap();
        for m in &MIGRATIONS[..3] {
            tx.execute_batch(m.2).unwrap();
        }
        tx.pragma_update(None, "user_version", 3).unwrap();
        tx.commit().unwrap();
        conn.execute("INSERT INTO organizations (id, name, type) VALUES ('v', 'Mohawk', 'venue')", []).unwrap();
        conn.execute(
            "INSERT INTO transactions (id, occurred_on, direction, amount_cents, description) VALUES ('t1', '2026-12-01', 'in', 50000, 'Gig fee')",
            [],
        )
        .unwrap();
        assert_eq!(migrate(&mut conn).unwrap(), latest_version());
        for t in ["venue_profiles", "tours", "gigs", "tasks"] {
            assert!(table_names(&conn).unwrap().contains(&t.to_string()), "missing {t}");
        }
        conn.execute("INSERT INTO venue_profiles (id, organization_id, capacity) VALUES ('vp', 'v', 300)", []).unwrap();
        // One profile per venue.
        assert!(conn.execute("INSERT INTO venue_profiles (id, organization_id) VALUES ('vp2', 'v')", []).is_err());
        conn.execute("INSERT INTO tours (id, name) VALUES ('tr', 'Winter run')", []).unwrap();
        conn.execute(
            "INSERT INTO gigs (id, tour_id, venue_id, status, play_on, guarantee_cents) VALUES ('g', 'tr', 'v', 'hold', '2027-01-10', 50000)",
            [],
        )
        .unwrap();
        assert!(conn
            .execute("INSERT INTO gigs (id, status, play_on) VALUES ('g2', 'maybe', '2027-01-10')", [])
            .is_err());
        conn.execute("UPDATE transactions SET link_type = 'gig', link_id = 'g' WHERE id = 't1'", []).unwrap();
        let after: String = conn
            .query_row("SELECT after FROM audit_log WHERE table_name = 'transactions' ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert!(after.contains("\"link_id\":\"g\""), "{after}");
        // Template tasks are never added twice.
        conn.execute("INSERT INTO tasks (id, title, auto_key) VALUES ('k1', 'Advance', 'gig:g:advance')", []).unwrap();
        assert!(conn.execute("INSERT INTO tasks (id, title, auto_key) VALUES ('k2', 'Advance', 'gig:g:advance')", []).is_err());
        // Reminder bookkeeping is not audited.
        conn.execute("UPDATE tasks SET notified_at = 'x' WHERE id = 'k1'", []).unwrap();
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM audit_log WHERE table_name = 'tasks'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        // Deleting a tour keeps its gigs.
        conn.execute("DELETE FROM tours WHERE id = 'tr'", []).unwrap();
        let tour: Option<String> = conn.query_row("SELECT tour_id FROM gigs WHERE id = 'g'", [], |r| r.get(0)).unwrap();
        assert_eq!(tour, None);
    }
    #[test]
    fn phase4_releases_rights_merch_link_money_and_keep_tasks() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = open(&dir.path().join("t.db")).unwrap();
        // Upgrade path: a 0.4 database with a gig task gains the Phase 4 tables
        // and keeps its tasks through the tasks table rebuild.
        let tx = conn.transaction().unwrap();
        for m in &MIGRATIONS[..4] {
            tx.execute_batch(m.2).unwrap();
        }
        tx.pragma_update(None, "user_version", 4).unwrap();
        tx.commit().unwrap();
        conn.execute("INSERT INTO gigs (id, play_on) VALUES ('g', '2027-01-10')", []).unwrap();
        conn.execute(
            "INSERT INTO tasks (id, title, due_on, link_type, link_id, auto_key) VALUES ('k1', 'Advance', '2026-12-20', 'gig', 'g', 'gig:g:advance')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO transactions (id, occurred_on, direction, amount_cents, description) VALUES ('t1', '2027-02-01', 'in', 1500, 'Shirt')",
            [],
        )
        .unwrap();
        assert_eq!(migrate(&mut conn).unwrap(), latest_version());
        for t in ["releases", "tracks", "agreements", "splits", "products", "stock_locations", "inventory_moves", "merch_imports"] {
            assert!(table_names(&conn).unwrap().contains(&t.to_string()), "missing {t}");
        }
        let kept: String = conn.query_row("SELECT auto_key FROM tasks WHERE id = 'k1'", [], |r| r.get(0)).unwrap();
        assert_eq!(kept, "gig:g:advance");
        // Template tasks are still never added twice, and tasks can link to releases.
        assert!(conn.execute("INSERT INTO tasks (id, title, auto_key) VALUES ('k2', 'Advance', 'gig:g:advance')", []).is_err());
        conn.execute("INSERT INTO releases (id, title, type, release_on) VALUES ('r', 'Night Drive', 'ep', '2027-03-05')", []).unwrap();
        conn.execute("INSERT INTO tasks (id, title, link_type, link_id) VALUES ('k3', 'Pitch to playlists', 'release', 'r')", []).unwrap();
        assert!(conn.execute("INSERT INTO tasks (id, title, link_type) VALUES ('k4', 'x', 'nope')", []).is_err());
        let audited: i64 = conn.query_row("SELECT COUNT(*) FROM audit_log WHERE table_name = 'tasks' AND record_id = 'k3'", [], |r| r.get(0)).unwrap();
        assert_eq!(audited, 1);
        // Tracks, splits and the one-ISRC-per-track rule.
        conn.execute("INSERT INTO tracks (id, release_id, track_no, title, isrc) VALUES ('tr1', 'r', 1, 'Night Drive', 'USABC2700001')", []).unwrap();
        assert!(conn.execute("INSERT INTO tracks (id, title, isrc) VALUES ('tr2', 'Copy', 'USABC2700001')", []).is_err());
        conn.execute("INSERT INTO splits (id, track_id, party_name, role, percentage) VALUES ('s1', 'tr1', 'Chris', 'writer', 50)", []).unwrap();
        assert!(conn.execute("INSERT INTO splits (id, party_name, percentage) VALUES ('s2', 'Nobody', 50)", []).is_err());
        assert!(conn.execute("INSERT INTO splits (id, track_id, party_name, percentage) VALUES ('s3', 'tr1', 'Too much', 150)", []).is_err());
        // Agreements link to royalty expectations and money.
        conn.execute("INSERT INTO agreements (id, title, type, release_id, renewal_on) VALUES ('a', 'Sync for ad', 'sync', 'r', '2027-06-01')", []).unwrap();
        conn.execute("INSERT INTO royalty_expectations (id, payer_name, period_label, agreement_id) VALUES ('re', 'Ad agency', '2027', 'a')", []).unwrap();
        // Merch: seeded locations, SKU unique, stock moves, product link on money.
        let locs: i64 = conn.query_row("SELECT COUNT(*) FROM stock_locations", [], |r| r.get(0)).unwrap();
        assert_eq!(locs, 2);
        conn.execute("INSERT INTO products (id, name, sku, price_cents) VALUES ('p', 'Tour shirt', 'TS-M', 2500)", []).unwrap();
        assert!(conn.execute("INSERT INTO products (id, name, sku) VALUES ('p2', 'Dup', 'ts-m')", []).is_err());
        conn.execute("INSERT INTO inventory_moves (id, product_id, location_id, occurred_on, quantity, reason) VALUES ('m1', 'p', 'loc_home', '2027-01-01', 24, 'restock')", []).unwrap();
        assert!(conn
            .execute("INSERT INTO inventory_moves (id, product_id, location_id, occurred_on, quantity, reason) VALUES ('m2', 'p', 'loc_home', '2027-01-01', 0, 'sale')", [])
            .is_err());
        conn.execute("UPDATE transactions SET link_type = 'product', link_id = 'p' WHERE id = 't1'", []).unwrap();
        let after: String = conn
            .query_row("SELECT after FROM audit_log WHERE table_name = 'transactions' ORDER BY id DESC LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert!(after.contains("\"link_type\":\"product\""), "{after}");
        // Deleting a track removes its splits.
        conn.execute("DELETE FROM tracks WHERE id = 'tr1'", []).unwrap();
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM splits", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }
}
