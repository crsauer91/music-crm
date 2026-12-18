//! Music CRM desktop shell.
//!
//! Rust owns the SQLite connection so it can snapshot, close and swap the
//! database safely during backup and restore. The React app queries through
//! `db_execute` (used by Drizzle's sqlite-proxy driver) and calls the backup,
//! restore and export commands below.

mod backup;
mod crypto;
mod db;
mod export;
mod files;
mod security;

use backup::{BackupInfo, Manifest, Paths};
use chrono::Local;
use crypto::{BackupKey, StoredKey};
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::Connection;
use security::Gate;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

/// Machine-specific settings kept outside the database, so restoring a
/// backup never changes where backups go, the app lock or the backup key.
/// Lives in the app's data folder and is never copied into a backup.
#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default)]
struct Config {
    backup_dir: Option<PathBuf>,
    app_lock: Option<AppLock>,
    /// Key new backups are encrypted with; None means backups are not encrypted.
    backup_key: Option<StoredKey>,
    /// Earlier keys, so backups made before a passphrase change still open here.
    old_backup_keys: Vec<StoredKey>,
}

#[derive(Serialize, Deserialize, Clone)]
struct AppLock {
    /// Argon2id PHC string.
    password_hash: String,
    /// Lock after this many idle minutes; 0 means never.
    idle_minutes: u32,
}

struct AppState {
    conn: Mutex<Option<Connection>>,
    paths: Paths,
    config: Mutex<Config>,
    config_path: PathBuf,
    version: String,
    gate: Mutex<Gate>,
    /// Keys unlocked by typing a passphrase this session (backups from
    /// another computer or a forgotten-on-this-machine passphrase).
    session_keys: Mutex<Vec<BackupKey>>,
}

impl AppState {
    fn backup_dir(&self) -> Option<PathBuf> {
        self.config.lock().unwrap().backup_dir.clone()
    }

    /// Refuses while the app is locked. Every command that touches user data calls this.
    fn unlocked(&self) -> Result<(), String> {
        if self.gate.lock().unwrap().locked {
            Err("Music CRM is locked".into())
        } else {
            Ok(())
        }
    }

    fn current_key(&self) -> Option<BackupKey> {
        self.config.lock().unwrap().backup_key.as_ref().and_then(|k| BackupKey::from_stored(k).ok())
    }

    /// Every key this app can open backups with.
    fn keys(&self) -> Vec<BackupKey> {
        let cfg = self.config.lock().unwrap();
        let mut keys: Vec<BackupKey> = cfg
            .backup_key
            .iter()
            .chain(cfg.old_backup_keys.iter())
            .filter_map(|k| BackupKey::from_stored(k).ok())
            .collect();
        keys.extend(self.session_keys.lock().unwrap().iter().cloned());
        keys
    }

    fn save_config(&self, cfg: &Config) -> Result<(), String> {
        save_config(&self.config_path, cfg)
    }

    /// For commands from the app: refused while locked.
    fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        self.unlocked()?;
        self.with_conn_internal(f)
    }

    /// For the app's own background work (scheduled backups), which runs while locked too.
    fn with_conn_internal<T>(&self, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
        let guard = self.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        let conn = guard.as_ref().ok_or("Database is not open")?;
        f(conn)
    }

    fn run_backup(&self, kind: &str) -> Result<BackupInfo, String> {
        let dir = self.backup_dir().ok_or("Choose a backup folder first (Settings > Backups)")?;
        let key = self.current_key();
        let info = self
            .with_conn_internal(|c| backup::create_backup(c, &self.paths, &dir, kind, &self.version, key.as_ref()))?;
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

/// Writes config.json atomically (it holds the backup key) and, on Mac,
/// readable only by the current user.
fn save_config(path: &Path, config: &Config) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp).map_err(|e| format!("Could not save settings: {e}"))?;
        f.write_all(serde_json::to_string_pretty(config).unwrap().as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    std::fs::rename(&tmp, path).map_err(|e| format!("Could not save settings: {e}"))
}

// ---------- database ----------

fn json_to_sql(v: serde_json::Value) -> SqlValue {
    match v {
        serde_json::Value::Null => SqlValue::Null,
        serde_json::Value::Bool(b) => SqlValue::Integer(b as i64),
        serde_json::Value::Number(n) => {
            n.as_i64().map(SqlValue::Integer).unwrap_or_else(|| SqlValue::Real(n.as_f64().unwrap_or(0.0)))
        }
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
fn read_text_file(state: State<AppState>, path: String) -> Result<String, String> {
    state.unlocked()?;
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
fn write_text_file(state: State<AppState>, path: String, contents: String) -> Result<(), String> {
    state.unlocked()?;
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
    state.unlocked()?;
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
    state.unlocked()?;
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
    state.unlocked()?;
    match state.backup_dir() {
        Some(dir) => backup::list_backups(&dir, &state.keys()),
        None => Ok(vec![]),
    }
}

#[tauri::command]
fn verify_backup(state: State<AppState>, path: String) -> Result<Manifest, String> {
    state.unlocked()?;
    backup::verify(Path::new(&path), &state.paths, &state.keys())
}

#[tauri::command]
fn restore_backup(app: AppHandle, state: State<AppState>, path: String) -> Result<Manifest, String> {
    state.unlocked()?;
    let dir = state.backup_dir();
    let keys = state.keys();
    let current = state.current_key();
    let manifest = {
        let mut slot = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
        backup::restore(
            &mut slot,
            &state.paths,
            Path::new(&path),
            dir.as_deref(),
            &state.version,
            &keys,
            current.as_ref(),
        )?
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
    state.unlocked()?;
    files::store_attachment(&state.paths, Path::new(&path), &category)
}

#[tauri::command]
fn open_attachment(state: State<AppState>, stored_path: String) -> Result<(), String> {
    state.unlocked()?;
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
    state.unlocked()?;
    let (path, missing) = files::write_finance_pack(&state.paths, Path::new(&dest), &folder_name, texts, files)?;
    Ok(PackResult { path: path.to_string_lossy().into_owned(), missing })
}

/// Opens a file the app just exported (a Tour Sheet) in the default browser or viewer.
#[tauri::command]
fn open_export(state: State<AppState>, path: String) -> Result<(), String> {
    state.unlocked()?;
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

// ---------- app lock and backup encryption ----------

#[derive(Serialize)]
struct SecurityStatus {
    lock_enabled: bool,
    locked: bool,
    idle_minutes: u32,
    /// Seconds before another unlock attempt is accepted (after repeated wrong passwords).
    retry_after_secs: u64,
    backup_encryption: bool,
    /// Earlier passphrases whose backups still open on this computer.
    old_backup_keys: usize,
}

fn security_status_of(state: &AppState) -> SecurityStatus {
    let cfg = state.config.lock().unwrap();
    let gate = state.gate.lock().unwrap();
    SecurityStatus {
        lock_enabled: cfg.app_lock.is_some(),
        locked: gate.locked,
        idle_minutes: cfg.app_lock.as_ref().map(|l| l.idle_minutes).unwrap_or(0),
        retry_after_secs: gate.retry_after(Instant::now()),
        backup_encryption: cfg.backup_key.is_some(),
        old_backup_keys: cfg.old_backup_keys.len(),
    }
}

#[tauri::command]
fn security_status(state: State<AppState>) -> SecurityStatus {
    security_status_of(&state)
}

/// Checks the app lock password, counting wrong attempts.
fn check_password(state: &AppState, password: &str) -> Result<(), String> {
    let hash = match &state.config.lock().unwrap().app_lock {
        Some(l) => l.password_hash.clone(),
        None => return Ok(()),
    };
    let wait = state.gate.lock().unwrap().retry_after(Instant::now());
    if wait > 0 {
        return Err(security::wait_message(wait));
    }
    if crypto::verify_password(password, &hash) {
        state.gate.lock().unwrap().record_success();
        Ok(())
    } else {
        let mut gate = state.gate.lock().unwrap();
        gate.record_failure(Instant::now());
        match gate.retry_after(Instant::now()) {
            0 => Err("Wrong password.".into()),
            s => Err(security::wait_message(s)),
        }
    }
}

#[tauri::command]
fn lock_app(app: AppHandle, state: State<AppState>) -> Result<SecurityStatus, String> {
    if state.config.lock().unwrap().app_lock.is_none() {
        return Err("Set an app password first (Security).".into());
    }
    state.gate.lock().unwrap().locked = true;
    let _ = app.emit("app-locked", ());
    Ok(security_status_of(&state))
}

#[tauri::command]
fn unlock_app(state: State<AppState>, password: String) -> Result<SecurityStatus, String> {
    check_password(&state, &password)?;
    state.gate.lock().unwrap().locked = false;
    Ok(security_status_of(&state))
}

/// Turns the app lock on, changes its password, or turns it off
/// (`new_password` None). Changing or removing needs the current password.
#[tauri::command]
fn set_app_lock(
    state: State<AppState>,
    current_password: Option<String>,
    new_password: Option<String>,
    idle_minutes: u32,
) -> Result<SecurityStatus, String> {
    state.unlocked()?;
    if !security::IDLE_CHOICES.contains(&idle_minutes) {
        return Err("Unsupported auto-lock time".into());
    }
    if state.config.lock().unwrap().app_lock.is_some() {
        check_password(&state, current_password.as_deref().unwrap_or("")).map_err(|e| {
            if e == "Wrong password." {
                "Current password is wrong.".into()
            } else {
                e
            }
        })?;
    }
    let lock = match new_password {
        Some(p) => {
            if p.chars().count() < security::MIN_PASSWORD {
                return Err(format!("Use at least {} characters.", security::MIN_PASSWORD));
            }
            Some(AppLock { password_hash: crypto::hash_password(&p)?, idle_minutes })
        }
        None => None,
    };
    let mut cfg = state.config.lock().unwrap().clone();
    cfg.app_lock = lock;
    state.save_config(&cfg)?;
    *state.config.lock().unwrap() = cfg;
    Ok(security_status_of(&state))
}

#[tauri::command]
fn set_lock_idle(state: State<AppState>, idle_minutes: u32) -> Result<SecurityStatus, String> {
    state.unlocked()?;
    if !security::IDLE_CHOICES.contains(&idle_minutes) {
        return Err("Unsupported auto-lock time".into());
    }
    let mut cfg = state.config.lock().unwrap().clone();
    match cfg.app_lock.as_mut() {
        Some(l) => l.idle_minutes = idle_minutes,
        None => return Err("Set an app password first.".into()),
    }
    state.save_config(&cfg)?;
    *state.config.lock().unwrap() = cfg;
    Ok(security_status_of(&state))
}

/// Turns backup encryption on (or sets a new passphrase), or off with None.
/// The previous key is kept so older backups still open on this computer.
/// When turned on, an encrypted backup is taken straight away.
#[tauri::command]
fn set_backup_passphrase(
    app: AppHandle,
    state: State<AppState>,
    passphrase: Option<String>,
) -> Result<SecurityStatus, String> {
    state.unlocked()?;
    let new_key = match passphrase {
        Some(p) => {
            if p.chars().count() < crypto::MIN_PASSPHRASE {
                return Err(format!("Use at least {} characters.", crypto::MIN_PASSPHRASE));
            }
            Some(BackupKey::derive(&p, crypto::KdfParams::new_random())?.to_stored())
        }
        None => None,
    };
    let mut cfg = state.config.lock().unwrap().clone();
    if let Some(old) = cfg.backup_key.take() {
        cfg.old_backup_keys.push(old);
    }
    cfg.backup_key = new_key;
    state.save_config(&cfg)?;
    let turned_on = cfg.backup_key.is_some();
    *state.config.lock().unwrap() = cfg;
    if turned_on && state.backup_dir().is_some() {
        state.run_backup("manual")?;
        let _ = app.emit("backups-changed", ());
    }
    Ok(security_status_of(&state))
}

/// Opens an encrypted backup with a typed passphrase (for one from another
/// computer or an earlier passphrase). The key is remembered until the app quits.
#[tauri::command]
fn unlock_backup(state: State<AppState>, path: String, passphrase: String) -> Result<Manifest, String> {
    state.unlocked()?;
    let p = Path::new(&path);
    if !crypto::is_encrypted(p) {
        return Err("This backup isn't encrypted.".into());
    }
    let header = crypto::read_header(p)?;
    let key = BackupKey::derive(&passphrase, header.kdf.clone())?;
    crypto::decrypt_manifest(&header, &key)?;
    state.session_keys.lock().unwrap().push(key.clone());
    backup::read_manifest(p, &[key])
}

// ---------- startup ----------

fn init_state(app: &AppHandle) -> Result<AppState, String> {
    // ~/Library/Application Support/MusicCRM on Mac, %APPDATA%\MusicCRM on Windows.
    let data_dir = app.path().data_dir().map_err(|e| e.to_string())?.join("MusicCRM");
    std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let paths = Paths::new(data_dir.clone());
    let config_path = data_dir.join("config.json");
    // A damaged config.json must not silently reset: it holds the backup key.
    let config: Config = match std::fs::read_to_string(&config_path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| {
            format!(
                "The settings file {} could not be read ({e}). Fix or restore it, then open Music CRM again.",
                config_path.display()
            )
        })?,
        Err(_) => Config::default(),
    };
    let version = app.package_info().version.to_string();

    let mut conn = db::open(&paths.db)?;
    // Back up before migrating an existing database, so a bad migration can be undone.
    let needs_migration = !db::pending(&conn)?.is_empty();
    if needs_migration && db::user_version(&conn)? > 0 {
        if let Some(dir) = &config.backup_dir {
            let key = config.backup_key.as_ref().map(BackupKey::from_stored).transpose()?;
            backup::create_backup(&conn, &paths, dir, "pre-migration", &version, key.as_ref())
                .map_err(|e| format!("Backup before database upgrade failed, so the upgrade was not run: {e}"))?;
        }
    }
    db::migrate(&mut conn)?;

    let gate = Gate::new(config.app_lock.is_some());
    Ok(AppState {
        conn: Mutex::new(Some(conn)),
        paths,
        config: Mutex::new(config),
        config_path,
        version,
        gate: Mutex::new(gate),
        session_keys: Mutex::new(vec![]),
    })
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
            security_status,
            lock_app,
            unlock_app,
            set_app_lock,
            set_lock_idle,
            set_backup_passphrase,
            unlock_backup,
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
