//! Music CRM desktop shell.
//!
//! Rust owns the SQLite connection so it can snapshot, close and swap the
//! database safely during backup and restore. The React app queries through
//! `db_execute` (used by Drizzle's sqlite-proxy driver) and calls the backup,
//! restore and export commands below.

mod backup;
mod db;
mod export;
mod files;

use backup::{BackupInfo, Manifest, Paths};
use chrono::Local;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

/// Machine-specific settings kept outside the database, so restoring a
/// backup never changes where backups go.
#[derive(Default, Serialize, Deserialize, Clone)]
struct Config {
    backup_dir: Option<PathBuf>,
}

struct AppState {
    conn: Mutex<Option<Connection>>,
    paths: Paths,
    config: Mutex<Config>,
    config_path: PathBuf,
    version: String,
}

impl AppState {
    fn backup_dir(&self) -> Option<PathBuf> {
        self.config.lock().unwrap().backup_dir.clone()
    }

    fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let guard = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let conn = guard.as_ref().ok_or("Database is not open")?;
        f(conn)
    }

    fn run_backup(&self, kind: &str) -> Result<BackupInfo, String> {
        let dir = self.backup_dir().ok_or("Choose a backup folder first (Settings > Backups)")?;
        let info = self.with_conn(|c| backup::create_backup(c, &self.paths, &dir, kind, &self.version))?;
        if kind == "auto" {
            let _ = backup::prune(&dir);
        }
        Ok(info)
    }

    /// Runs an automatic backup if one is configured and the newest backup is older than 24 hours.
    fn backup_if_due(&self) -> Option<Result<BackupInfo, String>> {
        let dir = self.backup_dir()?;
        if backup::is_due(&dir, Local::now().naive_local()) {
            Some(self.run_backup("auto"))
        } else {
            None
        }
    }
}

fn save_config(path: &Path, config: &Config) -> Result<(), String> {
    std::fs::write(path, serde_json::to_string_pretty(config).unwrap()).map_err(|e| e.to_string())
}

// ---------- database ----------

fn json_to_sql(v: serde_json::Value) -> SqlValue {
    match v {
        serde_json::Value::Null => SqlValue::Null,
        serde_json::Value::Bool(b) => SqlValue::Integer(b as i64),
        serde_json::Value::Number(n) => n
            .as_i64()
            .map(SqlValue::Integer)
            .unwrap_or_else(|| SqlValue::Real(n.as_f64().unwrap_or(0.0))),
        serde_json::Value::String(s) => SqlValue::Text(s),
        other => SqlValue::Text(other.to_string()),
    }
}

fn sql_to_json(v: ValueRef<'_>) -> serde_json::Value {
    match v {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(i) => i.into(),
        ValueRef::Real(f) => serde_json::Number::from_f64(f).map(Into::into).unwrap_or(serde_json::Value::Null),
        ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned().into(),
        ValueRef::Blob(b) => b.to_vec().into(),
    }
}

type Rows = Vec<Vec<serde_json::Value>>;

fn run_statement(conn: &Connection, sql: &str, params: Vec<serde_json::Value>) -> Result<Rows, String> {
    let mut stmt = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
    let n = stmt.column_count();
    let params: Vec<SqlValue> = params.into_iter().map(json_to_sql).collect();
    let mut rows = stmt.query(rusqlite::params_from_iter(params)).map_err(|e| e.to_string())?;
    let mut out = vec![];
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut r = Vec::with_capacity(n);
        for i in 0..n {
            r.push(sql_to_json(row.get_ref(i).map_err(|e| e.to_string())?));
        }
        out.push(r);
    }
    Ok(out)
}

/// Runs statements in one transaction: all of them apply, or none do.
fn run_batch(conn: &Connection, statements: Vec<Statement>) -> Result<Vec<Rows>, String> {
    conn.execute_batch("BEGIN IMMEDIATE").map_err(|e| e.to_string())?;
    let mut results = Vec::with_capacity(statements.len());
    for s in statements {
        match run_statement(conn, &s.sql, s.params) {
            Ok(rows) => results.push(rows),
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                return Err(e);
            }
        }
    }
    conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
    Ok(results)
}

#[derive(Deserialize)]
struct Statement {
    sql: String,
    #[serde(default)]
    params: Vec<serde_json::Value>,
}

/// Runs one SQL statement and returns its rows as arrays of values.
#[tauri::command]
fn db_execute(state: State<AppState>, sql: String, params: Vec<serde_json::Value>) -> Result<Rows, String> {
    state.with_conn(|conn| run_statement(conn, &sql, params))
}

/// Runs several statements in one transaction (Drizzle's `db.batch`), used by imports, merges and erasure.
#[tauri::command]
fn db_batch(state: State<AppState>, statements: Vec<Statement>) -> Result<Vec<Rows>, String> {
    state.with_conn(|conn| run_batch(conn, statements))
}

// ---------- files chosen by the user in a dialog ----------

/// Reads a CSV the user picked. Strips a UTF-8 byte-order mark and falls back
/// to Windows-1252/Latin-1 for files that are not UTF-8 (common in Excel exports).
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Could not read {path}: {e}"))?;
    Ok(decode_text(&bytes))
}

fn decode_text(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    }
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("Could not save {path}: {e}"))
}

// ---------- backups ----------

#[derive(Serialize)]
struct BackupStatus {
    backup_dir: Option<String>,
    reachable: bool,
    last_backup_at: Option<String>,
    data_dir: String,
}

#[tauri::command]
fn backup_status(state: State<AppState>) -> BackupStatus {
    let dir = state.backup_dir();
    let reachable = dir.as_ref().map(|d| d.is_dir()).unwrap_or(false);
    let last = dir.as_ref().and_then(|d| backup::newest_backup_time(d));
    BackupStatus {
        backup_dir: dir.map(|d| d.to_string_lossy().into_owned()),
        reachable,
        last_backup_at: last.map(|t| t.format("%Y-%m-%dT%H:%M:%S").to_string()),
        data_dir: state.paths.data_dir.to_string_lossy().into_owned(),
    }
}

#[tauri::command]
fn set_backup_dir(app: AppHandle, state: State<AppState>, path: String) -> Result<BackupInfo, String> {
    let dir = PathBuf::from(&path);
    if !dir.is_dir() {
        return Err("That folder does not exist".into());
    }
    if dir.starts_with(&state.paths.data_dir) {
        return Err("Pick a folder outside the app's own data folder".into());
    }
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.backup_dir = Some(dir);
        save_config(&state.config_path, &cfg)?;
    }
    // Take a first backup straight away so the new folder is proven to work.
    let info = state.run_backup("manual")?;
    let _ = app.emit("backups-changed", ());
    Ok(info)
}

#[tauri::command]
fn backup_now(app: AppHandle, state: State<AppState>, kind: Option<String>) -> Result<BackupInfo, String> {
    let kind = kind.unwrap_or_else(|| "manual".into());
    if !["manual", "pre-update", "pre-import"].contains(&kind.as_str()) {
        return Err(format!("Backup kind {kind} cannot be requested from the app"));
    }
    let info = state.run_backup(&kind)?;
    let _ = app.emit("backups-changed", ());
    Ok(info)
}

#[tauri::command]
fn list_backups(state: State<AppState>) -> Result<Vec<BackupInfo>, String> {
    match state.backup_dir() {
        Some(dir) => backup::list_backups(&dir),
        None => Ok(vec![]),
    }
}

#[tauri::command]
fn verify_backup(state: State<AppState>, path: String) -> Result<Manifest, String> {
    backup::verify(Path::new(&path), &state.paths)
}

#[tauri::command]
fn restore_backup(app: AppHandle, state: State<AppState>, path: String) -> Result<Manifest, String> {
    let dir = state.backup_dir();
    let manifest = {
        let mut slot = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        backup::restore(&mut slot, &state.paths, Path::new(&path), dir.as_deref(), &state.version)?
    };
    let _ = app.emit("backups-changed", ());
    Ok(manifest)
}

#[tauri::command]
fn export_all(state: State<AppState>, dest: String) -> Result<String, String> {
    let out = state.with_conn(|c| export::export_all(c, &state.paths, Path::new(&dest)))?;
    Ok(out.to_string_lossy().into_owned())
}

// ---------- attachments and Finance Pack ----------

#[tauri::command]
fn attach_file(state: State<AppState>, path: String, category: String) -> Result<files::StoredFile, String> {
    files::store_attachment(&state.paths, Path::new(&path), &category)
}

#[tauri::command]
fn open_attachment(state: State<AppState>, stored_path: String) -> Result<(), String> {
    let full = files::resolve_attachment(&state.paths, &stored_path)?;
    files::open_with_system(&full)
}

#[derive(Serialize)]
struct PackResult {
    path: String,
    missing: Vec<String>,
}

#[tauri::command]
fn finance_pack(
    state: State<AppState>,
    dest: String,
    folder_name: String,
    texts: Vec<files::PackText>,
    files: Vec<files::PackFile>,
) -> Result<PackResult, String> {
    let (path, missing) = files::write_finance_pack(&state.paths, Path::new(&dest), &folder_name, texts, files)?;
    Ok(PackResult { path: path.to_string_lossy().into_owned(), missing })
}

/// Opens a file the app just exported (a Tour Sheet) in the default browser or viewer.
#[tauri::command]
fn open_export(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if !matches!(ext.as_str(), "html" | "htm" | "ics") {
        return Err("Only exported Tour Sheets and calendar files can be opened this way.".into());
    }
    if !p.is_file() {
        return Err("The exported file could not be found.".into());
    }
    files::open_with_system(p)
}

#[tauri::command]
fn app_version(state: State<AppState>) -> String {
    state.version.clone()
}

// ---------- startup ----------

fn init_state(app: &AppHandle) -> Result<AppState, String> {
    // ~/Library/Application Support/MusicCRM on Mac, %APPDATA%\MusicCRM on Windows.
    let data_dir = app.path().data_dir().map_err(|e| e.to_string())?.join("MusicCRM");
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let paths = Paths::new(data_dir.clone());
    let config_path = data_dir.join("config.json");
    let config: Config = std::fs::read_to_string(&config_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let version = app.package_info().version.to_string();

    let mut conn = db::open(&paths.db)?;
    // Back up before migrating an existing database, so a bad migration can be undone.
    let needs_migration = !db::pending(&conn)?.is_empty();
    if needs_migration && db::user_version(&conn)? > 0 {
        if let Some(dir) = &config.backup_dir {
            backup::create_backup(&conn, &paths, dir, "pre-migration", &version)
                .map_err(|e| format!("Backup before database upgrade failed, so the upgrade was not run: {e}"))?;
        }
    }
    db::migrate(&mut conn)?;

    Ok(AppState { conn: Mutex::new(Some(conn)), paths, config: Mutex::new(config), config_path, version })
}

/// Checks every 30 minutes (first check after one minute) and backs up once a day.
fn start_backup_scheduler(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(60));
        loop {
            let state = app.state::<AppState>();
            match state.backup_if_due() {
                Some(Ok(_)) => {
                    let _ = app.emit("backups-changed", ());
                }
                Some(Err(e)) => {
                    let _ = app.emit("backup-failed", e);
                }
                None => {}
            }
            std::thread::sleep(Duration::from_secs(30 * 60));
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let state = init_state(app.handle()).inspect_err(|e| show_startup_error(app.handle(), e))?;
            app.manage(state);
            start_backup_scheduler(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_execute,
            db_batch,
            read_text_file,
            write_text_file,
            backup_status,
            set_backup_dir,
            backup_now,
            list_backups,
            verify_backup,
            restore_backup,
            export_all,
            attach_file,
            open_attachment,
            finance_pack,
            open_export,
            app_version,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Music CRM");

    app.run(|app, event| {
        if let RunEvent::ExitRequested { .. } = event {
            // Back up on quit if the last backup is older than 24 hours.
            if let Some(state) = app.try_state::<AppState>() {
                let _ = state.backup_if_due();
            }
        }
    });
}

fn show_startup_error(app: &AppHandle, message: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    app.dialog()
        .message(format!("Music CRM could not start.\n\n{message}"))
        .kind(MessageDialogKind::Error)
        .title("Music CRM")
        .blocking_show();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batch_rolls_back_everything_on_error() {
        let dir = tempfile::tempdir().unwrap();
        let mut conn = db::open(&dir.path().join("t.db")).unwrap();
        db::migrate(&mut conn).unwrap();
        let stmt = |sql: &str, p: Vec<serde_json::Value>| Statement { sql: sql.into(), params: p };
        let err = run_batch(
            &conn,
            vec![
                stmt("INSERT INTO contacts (id, name) VALUES (?, ?)", vec!["1".into(), "Ada".into()]),
                stmt("INSERT INTO contacts (id, name) VALUES (?, ?)", vec!["2".into(), serde_json::Value::Null]),
            ],
        );
        assert!(err.is_err());
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM contacts", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);

        let ok = run_batch(
            &conn,
            vec![
                stmt("INSERT INTO contacts (id, name) VALUES (?, ?)", vec!["1".into(), "Ada".into()]),
                stmt("SELECT name FROM contacts", vec![]),
            ],
        )
        .unwrap();
        assert_eq!(ok[1], vec![vec![serde_json::Value::from("Ada")]]);
    }

    #[test]
    fn decodes_bom_and_latin1() {
        assert_eq!(decode_text(b"\xEF\xBB\xBFname\n"), "name\n");
        assert_eq!(decode_text(b"Beyonc\xE9"), "Beyonc\u{e9}");
    }
}
