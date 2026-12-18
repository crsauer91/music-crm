//! SQLite connection and numbered migrations.
//!
//! Migrations live in `src-tauri/migrations/NNNN_name.sql` and are embedded in
//! the binary. The applied version is stored in `PRAGMA user_version`. Each
//! migration runs in its own transaction, so a failure leaves the database at
//! the last good version; a pre-migration backup is taken by the caller first.

use rusqlite::Connection;
use std::path::Path;

pub const MIGRATIONS: &[(i64, &str, &str)] = &[(1, "init", include_str!("../migrations/0001_init.sql"))];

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
}
