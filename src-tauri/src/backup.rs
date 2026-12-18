//! Backups, retention and restore.
//!
//! A backup is one `.mcrmbak` file (a zip) holding:
//! - `musiccrm.db`: a consistent copy made with `VACUUM INTO` (safe while the app runs)
//! - `attachments/...`: the attachments folder
//! - `manifest.json`: format, app and schema version, timestamp, kind, record counts, SHA-256 of the db
//!
//! Files are written as `.partial` and renamed when complete, so cloud sync
//! clients never upload a half-written backup.
//!
//! With backup encryption on, that zip is built in the app's tmp folder and
//! only its encrypted form (see `crypto`) is written to the backup folder.
//! Plain backups made before encryption was turned on still list, verify and
//! restore as before.

use crate::crypto::{self, BackupKey};
use crate::db;
use chrono::{Datelike, Local, NaiveDateTime};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;

pub const EXTENSION: &str = "mcrmbak";
pub const FORMAT: u32 = 1;
const DB_ENTRY: &str = "musiccrm.db";
const MANIFEST_ENTRY: &str = "manifest.json";
const NAME_TIME_FORMAT: &str = "%Y-%m-%d_%H%M%S";

/// Kinds of backup. Only `auto` is pruned by retention; the rest are kept
/// until the user deletes them.
pub const KINDS: &[&str] = &["auto", "manual", "pre-migration", "pre-update", "pre-restore", "pre-import"];

#[derive(Clone, Debug)]
pub struct Paths {
    pub data_dir: PathBuf,
    pub db: PathBuf,
    pub attachments: PathBuf,
}

impl Paths {
    pub fn new(data_dir: PathBuf) -> Self {
        Paths { db: data_dir.join("musiccrm.db"), attachments: data_dir.join("attachments"), data_dir }
    }
    fn tmp(&self) -> PathBuf {
        self.data_dir.join("tmp")
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Manifest {
    pub format: u32,
    pub app_version: String,
    pub schema_version: i64,
    pub created_at: String,
    pub kind: String,
    pub db_sha256: String,
    pub attachment_count: u64,
    pub record_counts: serde_json::Map<String, serde_json::Value>,
}

#[derive(Clone, Debug, Serialize)]
pub struct BackupInfo {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    /// Local time parsed from the file name, ISO 8601 without offset.
    pub taken_at: String,
    pub kind: String,
    pub manifest: Option<Manifest>,
    pub encrypted: bool,
    /// Encrypted with a key this app doesn't have (another computer, or a
    /// passphrase from before a reinstall): restoring asks for the passphrase.
    pub needs_passphrase: bool,
}

pub const NEEDS_PASSPHRASE: &str = "This backup is encrypted. Enter its passphrase to open it.";

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut reader = BufReader::new(File::open(path).map_err(|e| e.to_string())?);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = reader.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn file_name_for(kind: &str, at: NaiveDateTime) -> String {
    format!("MusicCRM_{}_{}.{}", at.format(NAME_TIME_FORMAT), kind, EXTENSION)
}

/// Parses `MusicCRM_2026-12-18_163000_auto.mcrmbak` into (time, kind).
pub fn parse_file_name(name: &str) -> Option<(NaiveDateTime, String)> {
    let stem = name.strip_prefix("MusicCRM_")?.strip_suffix(&format!(".{EXTENSION}"))?;
    // stem = 2026-12-18_163000_auto  (kind may itself contain '-')
    let date_time = stem.get(..17)?;
    let kind = stem.get(18..)?;
    let at = NaiveDateTime::parse_from_str(date_time, NAME_TIME_FORMAT).ok()?;
    if !KINDS.contains(&kind) {
        return None;
    }
    Some((at, kind.to_string()))
}

/// Creates a backup of the open database and the attachments folder in `backup_dir`.
pub fn create_backup(
    conn: &Connection,
    paths: &Paths,
    backup_dir: &Path,
    kind: &str,
    app_version: &str,
    key: Option<&BackupKey>,
) -> Result<BackupInfo, String> {
    if !KINDS.contains(&kind) {
        return Err(format!("Unknown backup kind: {kind}"));
    }
    fs::create_dir_all(backup_dir).map_err(|e| format!("Backup folder is not reachable: {e}"))?;
    fs::create_dir_all(paths.tmp()).map_err(|e| e.to_string())?;

    let now = Local::now();
    let mut at = now.naive_local();
    // Avoid clobbering a backup taken in the same second.
    let mut file_name = file_name_for(kind, at);
    while backup_dir.join(&file_name).exists() {
        at += chrono::Duration::seconds(1);
        file_name = file_name_for(kind, at);
    }

    let snapshot = paths.tmp().join(format!("snapshot-{}.db", at.format(NAME_TIME_FORMAT)));
    let _ = fs::remove_file(&snapshot);
    conn.execute("VACUUM INTO ?1", [snapshot.to_string_lossy()])
        .map_err(|e| format!("Could not snapshot the database: {e}"))?;

    let result = (|| {
        let db_sha256 = sha256_file(&snapshot)?;
        let (schema_version, record_counts) = {
            let snap =
                Connection::open_with_flags(&snapshot, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
            (db::user_version(&snap)?, db::record_counts(&snap)?)
        };

        let attachment_files: Vec<PathBuf> = if paths.attachments.exists() {
            WalkDir::new(&paths.attachments)
                .into_iter()
                .filter_map(Result::ok)
                .filter(|e| e.file_type().is_file())
                .map(|e| e.into_path())
                .collect()
        } else {
            vec![]
        };

        let manifest = Manifest {
            format: FORMAT,
            app_version: app_version.to_string(),
            schema_version,
            created_at: now.to_rfc3339(),
            kind: kind.to_string(),
            db_sha256,
            attachment_count: attachment_files.len() as u64,
            record_counts,
        };

        let final_path = backup_dir.join(&file_name);
        let partial = backup_dir.join(format!("{file_name}.partial"));
        // Encrypted backups are zipped locally first; the backup folder only
        // ever receives the encrypted file.
        let zip_path = match key {
            Some(_) => paths.tmp().join(format!("plain-{file_name}")),
            None => partial.clone(),
        };
        {
            let file = File::create(&zip_path).map_err(|e| format!("Could not write to backup folder: {e}"))?;
            let mut zip = zip::ZipWriter::new(io::BufWriter::new(file));
            let opts =
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);

            zip.start_file(MANIFEST_ENTRY, opts).map_err(|e| e.to_string())?;
            zip.write_all(serde_json::to_string_pretty(&manifest).unwrap().as_bytes()).map_err(|e| e.to_string())?;

            zip.start_file(DB_ENTRY, opts).map_err(|e| e.to_string())?;
            io::copy(&mut File::open(&snapshot).map_err(|e| e.to_string())?, &mut zip).map_err(|e| e.to_string())?;

            for f in &attachment_files {
                let rel = f.strip_prefix(&paths.attachments).map_err(|e| e.to_string())?;
                let entry = format!("attachments/{}", rel.to_string_lossy().replace('\\', "/"));
                zip.start_file(entry, opts).map_err(|e| e.to_string())?;
                io::copy(&mut File::open(f).map_err(|e| e.to_string())?, &mut zip).map_err(|e| e.to_string())?;
            }
            let mut inner = zip.finish().map_err(|e| e.to_string())?;
            inner.flush().map_err(|e| e.to_string())?;
            inner.get_ref().sync_all().map_err(|e| e.to_string())?;
        }
        if let Some(k) = key {
            let manifest_json = serde_json::to_vec(&manifest).unwrap();
            let r = crypto::encrypt_file(&zip_path, &partial, k, &manifest_json);
            let _ = fs::remove_file(&zip_path);
            if let Err(e) = r {
                let _ = fs::remove_file(&partial);
                return Err(e);
            }
        }
        fs::rename(&partial, &final_path).map_err(|e| e.to_string())?;
        let size_bytes = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);

        conn.execute(
            "INSERT INTO backup_log (created_at, kind, file_name, size_bytes, db_sha256, record_counts) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                manifest.created_at,
                kind,
                file_name,
                size_bytes as i64,
                manifest.db_sha256,
                serde_json::to_string(&manifest.record_counts).unwrap()
            ],
        )
        .ok(); // The log is informational; a missing table must not fail the backup.

        Ok(BackupInfo {
            file_name: file_name.clone(),
            path: final_path.to_string_lossy().into_owned(),
            size_bytes,
            taken_at: at.format("%Y-%m-%dT%H:%M:%S").to_string(),
            kind: kind.to_string(),
            manifest: Some(manifest),
            encrypted: key.is_some(),
            needs_passphrase: false,
        })
    })();
    let _ = fs::remove_file(&snapshot);
    result
}

fn open_zip(path: &Path) -> Result<zip::ZipArchive<BufReader<File>>, String> {
    let file = File::open(path).map_err(|e| format!("Could not open backup: {e}"))?;
    zip::ZipArchive::new(BufReader::new(file)).map_err(|e| format!("Not a valid Music CRM backup: {e}"))
}

/// Reads a backup's manifest. Encrypted backups need their key in `keys`,
/// otherwise this fails with `NEEDS_PASSPHRASE`.
pub fn read_manifest(path: &Path, keys: &[BackupKey]) -> Result<Manifest, String> {
    if crypto::is_encrypted(path) {
        let header = crypto::read_header(path)?;
        let key = keys.iter().find(|k| k.params == header.kdf).ok_or(NEEDS_PASSPHRASE)?;
        let json = crypto::decrypt_manifest(&header, key)?;
        return serde_json::from_slice(&json).map_err(|e| format!("Backup manifest is unreadable: {e}"));
    }
    read_plain_manifest(path)
}

fn read_plain_manifest(path: &Path) -> Result<Manifest, String> {
    let mut zip = open_zip(path)?;
    let mut entry = zip.by_name(MANIFEST_ENTRY).map_err(|_| "Backup has no manifest".to_string())?;
    let mut s = String::new();
    entry.read_to_string(&mut s).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| format!("Backup manifest is unreadable: {e}"))
}

/// Lists backups in `backup_dir`, newest first.
pub fn list_backups(backup_dir: &Path, keys: &[BackupKey]) -> Result<Vec<BackupInfo>, String> {
    let mut out = vec![];
    let entries = fs::read_dir(backup_dir).map_err(|e| format!("Backup folder is not reachable: {e}"))?;
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some((at, kind)) = parse_file_name(&name) else {
            continue;
        };
        let path = entry.path();
        let encrypted = crypto::is_encrypted(&path);
        let manifest = read_manifest(&path, keys);
        out.push(BackupInfo {
            size_bytes: entry.metadata().map(|m| m.len()).unwrap_or(0),
            encrypted,
            needs_passphrase: matches!(&manifest, Err(e) if e == NEEDS_PASSPHRASE),
            manifest: manifest.ok(),
            path: path.to_string_lossy().into_owned(),
            taken_at: at.format("%Y-%m-%dT%H:%M:%S").to_string(),
            kind,
            file_name: name,
        });
    }
    out.sort_by(|a, b| b.taken_at.cmp(&a.taken_at));
    Ok(out)
}

/// Newest backup time of any kind, from file names only (cheap).
pub fn newest_backup_time(backup_dir: &Path) -> Option<NaiveDateTime> {
    fs::read_dir(backup_dir)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|e| parse_file_name(&e.file_name().to_string_lossy()).map(|p| p.0))
        .max()
}

pub fn is_due(backup_dir: &Path, now: NaiveDateTime) -> bool {
    match newest_backup_time(backup_dir) {
        None => true,
        Some(t) => now - t >= chrono::Duration::hours(24),
    }
}

/// Returns which of the given `auto` backups to delete: keep the newest per
/// day for 7 days, per ISO week for 4 weeks and per month for 12 months.
pub fn select_for_pruning(times: &[NaiveDateTime]) -> Vec<NaiveDateTime> {
    let mut sorted: Vec<NaiveDateTime> = times.to_vec();
    sorted.sort_by(|a, b| b.cmp(a));
    let mut keep: HashSet<NaiveDateTime> = HashSet::new();

    let mut pick = |limit: usize, key: &dyn Fn(&NaiveDateTime) -> (i32, u32, u32)| {
        let mut seen = HashSet::new();
        for t in &sorted {
            if seen.len() == limit && !seen.contains(&key(t)) {
                break;
            }
            if seen.insert(key(t)) {
                keep.insert(*t);
            }
        }
    };
    pick(7, &|t| (t.year(), t.ordinal(), 0));
    pick(4, &|t| {
        let w = t.iso_week();
        (w.year(), w.week(), 0)
    });
    pick(12, &|t| (t.year(), t.month(), 0));

    sorted.into_iter().filter(|t| !keep.contains(t)).collect()
}

/// Deletes `auto` backups outside the retention policy. Returns deleted file names.
pub fn prune(backup_dir: &Path) -> Result<Vec<String>, String> {
    let autos: Vec<(NaiveDateTime, PathBuf, String)> = fs::read_dir(backup_dir)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let (at, kind) = parse_file_name(&name)?;
            (kind == "auto").then(|| (at, e.path(), name))
        })
        .collect();
    let times: Vec<NaiveDateTime> = autos.iter().map(|a| a.0).collect();
    let doomed: HashSet<NaiveDateTime> = select_for_pruning(&times).into_iter().collect();
    let mut deleted = vec![];
    for (at, path, name) in autos {
        if doomed.contains(&at) && fs::remove_file(&path).is_ok() {
            deleted.push(name);
        }
    }
    Ok(deleted)
}

/// Extracts and checks a backup into `paths.tmp()`. Returns the manifest and
/// the paths of the extracted database and attachments folder.
fn extract_and_verify(
    backup: &Path,
    paths: &Paths,
    keys: &[BackupKey],
) -> Result<(Manifest, PathBuf, PathBuf), String> {
    let manifest = read_manifest(backup, keys)?;
    if manifest.format > FORMAT {
        return Err("This backup was made by a newer version of Music CRM. Please update the app first.".into());
    }
    if manifest.schema_version > db::latest_version() {
        return Err(format!(
            "This backup uses database schema {} but this app only knows up to {}. Please update the app first.",
            manifest.schema_version,
            db::latest_version()
        ));
    }
    let tmp = paths.tmp();
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let db_out = tmp.join("restore.db");
    let att_out = tmp.join("restore-attachments");
    let _ = fs::remove_file(&db_out);
    let _ = fs::remove_dir_all(&att_out);
    fs::create_dir_all(&att_out).map_err(|e| e.to_string())?;

    // Decrypt to a local plain zip first, then extract it like any backup.
    let decrypted = tmp.join("restore.zip");
    let _ = fs::remove_file(&decrypted);
    let zip_path = if crypto::is_encrypted(backup) {
        let header = crypto::read_header(backup)?;
        let key = keys.iter().find(|k| k.params == header.kdf).ok_or(NEEDS_PASSPHRASE)?;
        crypto::decrypt_file(backup, &decrypted, key)?;
        // The inner zip carries the same manifest; it must agree with the header's.
        if read_plain_manifest(&decrypted)? != manifest {
            let _ = fs::remove_file(&decrypted);
            return Err("Backup manifest does not match its contents; the file may be damaged".into());
        }
        decrypted.clone()
    } else {
        backup.to_path_buf()
    };
    let result = extract_zip(&zip_path, &db_out, &att_out);
    let _ = fs::remove_file(&decrypted);
    result?;
    finish_verify(manifest, db_out, att_out)
}

fn extract_zip(zip_path: &Path, db_out: &Path, att_out: &Path) -> Result<(), String> {
    let mut zip = open_zip(zip_path)?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        // enclosed_name() rejects absolute paths and `..` (zip-slip).
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let target = if rel == Path::new(DB_ENTRY) {
            db_out.to_path_buf()
        } else if let Ok(sub) = rel.strip_prefix("attachments") {
            if entry.is_dir() || sub.as_os_str().is_empty() {
                continue;
            }
            att_out.join(sub)
        } else {
            continue;
        };
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = File::create(&target).map_err(|e| e.to_string())?;
        io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn finish_verify(
    manifest: Manifest,
    db_out: PathBuf,
    att_out: PathBuf,
) -> Result<(Manifest, PathBuf, PathBuf), String> {
    if !db_out.exists() {
        return Err("Backup does not contain a database".into());
    }
    if sha256_file(&db_out)? != manifest.db_sha256 {
        return Err("Backup checksum does not match; the file may be damaged".into());
    }
    let check: String = Connection::open_with_flags(&db_out, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .and_then(|c| c.query_row("PRAGMA integrity_check", [], |r| r.get(0)))
        .map_err(|e| format!("Backup database could not be checked: {e}"))?;
    if check != "ok" {
        return Err(format!("Backup database failed its integrity check: {check}"));
    }
    Ok((manifest, db_out, att_out))
}

/// Checks a backup without changing anything.
pub fn verify(backup: &Path, paths: &Paths, keys: &[BackupKey]) -> Result<Manifest, String> {
    let (m, db_out, att_out) = extract_and_verify(backup, paths, keys)?;
    let _ = fs::remove_file(db_out);
    let _ = fs::remove_dir_all(att_out);
    Ok(m)
}

/// Restores `backup` over the live data.
///
/// Order: verify the backup, take a `pre-restore` safety backup of current
/// data, close the connection, swap the database and attachments, reopen and
/// run migrations forward. If the swap fails the old files are put back.
pub fn restore(
    conn_slot: &mut Option<Connection>,
    paths: &Paths,
    backup: &Path,
    backup_dir: Option<&Path>,
    app_version: &str,
    keys: &[BackupKey],
    new_backup_key: Option<&BackupKey>,
) -> Result<Manifest, String> {
    let (manifest, db_in, att_in) = extract_and_verify(backup, paths, keys)?;

    if let (Some(conn), Some(dir)) = (conn_slot.as_ref(), backup_dir) {
        create_backup(conn, paths, dir, "pre-restore", app_version, new_backup_key)
            .map_err(|e| format!("Safety backup before restore failed, nothing was changed: {e}"))?;
    }

    // Close the live connection so its files can be replaced.
    if let Some(conn) = conn_slot.take() {
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        drop(conn);
    }

    let tmp = paths.tmp();
    let old_db = tmp.join("replaced.db");
    let old_att = tmp.join("replaced-attachments");
    let _ = fs::remove_file(&old_db);
    let _ = fs::remove_dir_all(&old_att);
    for suffix in ["-wal", "-shm"] {
        let _ = fs::remove_file(PathBuf::from(format!("{}{}", paths.db.display(), suffix)));
    }

    let swap = (|| -> Result<(), String> {
        if paths.db.exists() {
            fs::rename(&paths.db, &old_db).map_err(|e| e.to_string())?;
        }
        if paths.attachments.exists() {
            fs::rename(&paths.attachments, &old_att).map_err(|e| e.to_string())?;
        }
        fs::rename(&db_in, &paths.db).map_err(|e| e.to_string())?;
        fs::rename(&att_in, &paths.attachments).map_err(|e| e.to_string())?;
        Ok(())
    })();

    if let Err(e) = swap {
        // Put the previous files back.
        if old_db.exists() {
            let _ = fs::remove_file(&paths.db);
            let _ = fs::rename(&old_db, &paths.db);
        }
        if old_att.exists() {
            let _ = fs::remove_dir_all(&paths.attachments);
            let _ = fs::rename(&old_att, &paths.attachments);
        }
        *conn_slot = Some(db::open(&paths.db)?);
        return Err(format!("Restore failed, your data was left as it was: {e}"));
    }

    let mut conn = db::open(&paths.db)?;
    db::migrate(&mut conn)?;
    *conn_slot = Some(conn);
    let _ = fs::remove_file(&old_db);
    let _ = fs::remove_dir_all(&old_att);
    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn setup() -> (tempfile::TempDir, Paths, Connection, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(dir.path().join("data"));
        fs::create_dir_all(&paths.data_dir).unwrap();
        let mut conn = db::open(&paths.db).unwrap();
        db::migrate(&mut conn).unwrap();
        let backups = dir.path().join("backups");
        (dir, paths, conn, backups)
    }

    fn count(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM contacts", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn file_names_round_trip() {
        let at = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap().and_hms_opt(16, 30, 5).unwrap();
        for kind in KINDS {
            let name = file_name_for(kind, at);
            assert_eq!(parse_file_name(&name), Some((at, kind.to_string())));
        }
        assert_eq!(parse_file_name("MusicCRM_2026-12-18_163005_bogus.mcrmbak"), None);
        assert_eq!(parse_file_name("notes.txt"), None);
    }

    #[test]
    fn backup_then_restore_round_trip() {
        let (_dir, paths, conn, backups) = setup();
        conn.execute("INSERT INTO contacts (id, name) VALUES ('1', 'Ada')", []).unwrap();
        fs::create_dir_all(paths.attachments.join("ab")).unwrap();
        fs::write(paths.attachments.join("ab/rider.pdf"), b"rider").unwrap();

        let info = create_backup(&conn, &paths, &backups, "manual", "0.1.0", None).unwrap();
        let m = info.manifest.unwrap();
        assert_eq!(m.record_counts["contacts"], 1);
        assert_eq!(m.attachment_count, 1);

        // Change data after the backup.
        conn.execute("INSERT INTO contacts (id, name) VALUES ('2', 'Bo')", []).unwrap();
        fs::remove_dir_all(&paths.attachments).unwrap();

        let mut slot = Some(conn);
        restore(&mut slot, &paths, Path::new(&info.path), Some(&backups), "0.1.0", &[], None).unwrap();
        let conn = slot.unwrap();
        assert_eq!(count(&conn), 1);
        assert_eq!(fs::read(paths.attachments.join("ab/rider.pdf")).unwrap(), b"rider");

        // A pre-restore safety backup holding both contacts was made.
        let list = list_backups(&backups, &[]).unwrap();
        let safety = list.iter().find(|b| b.kind == "pre-restore").expect("safety backup");
        assert_eq!(safety.manifest.as_ref().unwrap().record_counts["contacts"], 2);
    }

    #[test]
    fn damaged_backup_is_rejected_and_data_untouched() {
        let (_dir, paths, conn, backups) = setup();
        conn.execute("INSERT INTO contacts (id, name) VALUES ('1', 'Ada')", []).unwrap();
        let info = create_backup(&conn, &paths, &backups, "manual", "0.1.0", None).unwrap();

        // Rewrite the backup with a tampered manifest checksum.
        let mut m = read_manifest(Path::new(&info.path), &[]).unwrap();
        m.db_sha256 = "0".repeat(64);
        let bad = backups.join(file_name_for("manual", Local::now().naive_local() + chrono::Duration::days(1)));
        {
            let mut src = open_zip(Path::new(&info.path)).unwrap();
            let mut zip = zip::ZipWriter::new(File::create(&bad).unwrap());
            let opts = SimpleFileOptions::default();
            zip.start_file(MANIFEST_ENTRY, opts).unwrap();
            zip.write_all(serde_json::to_vec(&m).unwrap().as_slice()).unwrap();
            zip.start_file(DB_ENTRY, opts).unwrap();
            io::copy(&mut src.by_name(DB_ENTRY).unwrap(), &mut zip).unwrap();
            zip.finish().unwrap();
        }
        conn.execute("INSERT INTO contacts (id, name) VALUES ('2', 'Bo')", []).unwrap();
        let mut slot = Some(conn);
        let err = restore(&mut slot, &paths, &bad, Some(&backups), "0.1.0", &[], None).unwrap_err();
        assert!(err.contains("checksum"), "{err}");
        assert_eq!(count(slot.as_ref().unwrap()), 2);
    }

    #[test]
    fn retention_keeps_7_daily_4_weekly_12_monthly() {
        // One auto backup per day for 400 days.
        let start = NaiveDate::from_ymd_opt(2025, 11, 1).unwrap().and_hms_opt(9, 0, 0).unwrap();
        let times: Vec<NaiveDateTime> = (0..400).map(|d| start + chrono::Duration::days(d)).collect();
        let pruned = select_for_pruning(&times);
        let kept = times.len() - pruned.len();
        // 7 daily + up to 4 weekly + up to 12 monthly, with overlap.
        assert!((12..=23).contains(&kept), "kept {kept}");
        let newest = *times.last().unwrap();
        assert!(!pruned.contains(&newest));
        // Oldest is more than 12 months back and must go.
        assert!(pruned.contains(&times[0]));
    }

    #[test]
    fn retention_keeps_everything_when_few() {
        let start = NaiveDate::from_ymd_opt(2026, 12, 1).unwrap().and_hms_opt(9, 0, 0).unwrap();
        let times: Vec<NaiveDateTime> = (0..5).map(|d| start + chrono::Duration::days(d)).collect();
        assert!(select_for_pruning(&times).is_empty());
    }

    #[test]
    fn due_when_no_backup_or_older_than_a_day() {
        let (_dir, paths, conn, backups) = setup();
        fs::create_dir_all(&backups).unwrap();
        let now = Local::now().naive_local();
        assert!(is_due(&backups, now));
        create_backup(&conn, &paths, &backups, "auto", "0.1.0", None).unwrap();
        assert!(!is_due(&backups, now + chrono::Duration::hours(1)));
        assert!(is_due(&backups, now + chrono::Duration::hours(25)));
    }

    fn test_key(p: &str) -> BackupKey {
        BackupKey::derive(p, crypto::test_params()).unwrap()
    }

    #[test]
    fn encrypted_backup_round_trip() {
        let (_dir, paths, conn, backups) = setup();
        conn.execute("INSERT INTO contacts (id, name) VALUES ('1', 'Ada Lovelace')", []).unwrap();
        fs::create_dir_all(paths.attachments.join("ab")).unwrap();
        fs::write(paths.attachments.join("ab/rider.pdf"), b"secret rider").unwrap();
        let key = test_key("correct horse battery");

        let info = create_backup(&conn, &paths, &backups, "manual", "0.7.0", Some(&key)).unwrap();
        assert!(info.encrypted);
        let raw = fs::read(&info.path).unwrap();
        assert!(raw.starts_with(crypto::MAGIC));
        assert!(!raw.windows(12).any(|w| w == b"Ada Lovelace"), "contact name visible in backup");
        assert!(!raw.windows(12).any(|w| w == b"secret rider"), "attachment visible in backup");
        // No plain zip left behind in the backup folder or tmp.
        assert_eq!(fs::read_dir(&backups).unwrap().count(), 1);
        assert!(fs::read_dir(paths.data_dir.join("tmp")).unwrap().all(|e| !e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("plain-")));

        // Listing without the key: shows it, asks for a passphrase.
        let listed = &list_backups(&backups, &[]).unwrap()[0];
        assert!(listed.encrypted && listed.needs_passphrase && listed.manifest.is_none());
        // With the key: manifest readable.
        let listed = &list_backups(&backups, std::slice::from_ref(&key)).unwrap()[0];
        assert!(!listed.needs_passphrase);
        assert_eq!(listed.manifest.as_ref().unwrap().record_counts["contacts"], 1);

        assert_eq!(verify(Path::new(&info.path), &paths, &[]).unwrap_err(), NEEDS_PASSPHRASE);
        verify(Path::new(&info.path), &paths, std::slice::from_ref(&key)).unwrap();

        conn.execute("INSERT INTO contacts (id, name) VALUES ('2', 'Bo')", []).unwrap();
        fs::remove_dir_all(&paths.attachments).unwrap();
        let mut slot = Some(conn);
        // Without the key nothing changes.
        assert!(restore(&mut slot, &paths, Path::new(&info.path), Some(&backups), "0.7.0", &[], Some(&key)).is_err());
        assert_eq!(count(slot.as_ref().unwrap()), 2);

        restore(
            &mut slot,
            &paths,
            Path::new(&info.path),
            Some(&backups),
            "0.7.0",
            std::slice::from_ref(&key),
            Some(&key),
        )
        .unwrap();
        assert_eq!(count(slot.as_ref().unwrap()), 1);
        assert_eq!(fs::read(paths.attachments.join("ab/rider.pdf")).unwrap(), b"secret rider");
        // The safety backup was encrypted too.
        let list = list_backups(&backups, &[key]).unwrap();
        let safety = list.iter().find(|b| b.kind == "pre-restore").unwrap();
        assert!(safety.encrypted);
        assert_eq!(safety.manifest.as_ref().unwrap().record_counts["contacts"], 2);
    }

    #[test]
    fn plain_backups_still_restore_with_encryption_on() {
        let (_dir, paths, conn, backups) = setup();
        conn.execute("INSERT INTO contacts (id, name) VALUES ('1', 'Ada')", []).unwrap();
        let old = create_backup(&conn, &paths, &backups, "manual", "0.6.0", None).unwrap();
        assert!(!old.encrypted);

        let key = test_key("correct horse battery");
        conn.execute("INSERT INTO contacts (id, name) VALUES ('2', 'Bo')", []).unwrap();
        let list = list_backups(&backups, std::slice::from_ref(&key)).unwrap();
        let listed = list.iter().find(|b| b.file_name == old.file_name).unwrap();
        assert!(!listed.encrypted && !listed.needs_passphrase && listed.manifest.is_some());

        let mut slot = Some(conn);
        restore(
            &mut slot,
            &paths,
            Path::new(&old.path),
            Some(&backups),
            "0.7.0",
            std::slice::from_ref(&key),
            Some(&key),
        )
        .unwrap();
        assert_eq!(count(slot.as_ref().unwrap()), 1);
        let list = list_backups(&backups, &[key]).unwrap();
        assert!(list.iter().find(|b| b.kind == "pre-restore").unwrap().encrypted);
    }
}
