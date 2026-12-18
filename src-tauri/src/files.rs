//! Attachments (receipts now; contracts, riders and press kits later) and the
//! Finance Pack export.
//!
//! Attached files are copied into the app's `attachments` folder, so backups,
//! restores and the full export carry them. The database stores the path
//! relative to that folder.

use crate::backup::Paths;
use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

#[derive(Serialize, Debug)]
pub struct StoredFile {
    pub file_name: String,
    pub stored_path: String,
    pub sha256: String,
    pub size_bytes: u64,
}

const MAX_ATTACHMENT_BYTES: u64 = 50 * 1024 * 1024;

fn sha256_of(path: &Path) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Keeps letters, digits, spaces, dots, dashes and underscores, so a name is safe on Mac and Windows.
pub fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || " .-_".contains(c) { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    let mut out = if trimmed.is_empty() { "file".to_string() } else { trimmed };
    if out.chars().count() > 80 {
        let ext = Path::new(&out).extension().map(|e| e.to_string_lossy().into_owned());
        let stem: String = out.chars().take(70).collect();
        out = match ext {
            Some(e) if e.len() <= 8 => format!("{stem}.{e}"),
            _ => stem,
        };
    }
    out
}

/// Copies a file the user picked into `attachments/<category>/<YYYY-MM>/<hash8>-<name>`.
pub fn store_attachment(paths: &Paths, source: &Path, category: &str) -> Result<StoredFile, String> {
    let meta = fs::metadata(source).map_err(|e| format!("Could not read {}: {e}", source.display()))?;
    if !meta.is_file() {
        return Err("Choose a file, not a folder".into());
    }
    if meta.len() > MAX_ATTACHMENT_BYTES {
        return Err("That file is larger than 50 MB. Attach a smaller copy (for example a compressed PDF).".into());
    }
    let sha = sha256_of(source)?;
    let original = source.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let rel = PathBuf::from(safe_name(category))
        .join(Local::now().format("%Y-%m").to_string())
        .join(format!("{}-{}", &sha[..8], safe_name(&original)));
    let dest = paths.attachments.join(&rel);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create the attachments folder: {e}"))?;
    }
    if !dest.exists() {
        fs::copy(source, &dest).map_err(|e| format!("Could not copy the file: {e}"))?;
    }
    Ok(StoredFile {
        file_name: original,
        stored_path: rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"),
        sha256: sha,
        size_bytes: meta.len(),
    })
}

/// Resolves a stored path, refusing anything that would leave the attachments folder.
pub fn resolve_attachment(paths: &Paths, stored_path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(stored_path);
    if rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("Invalid attachment path".into());
    }
    let full = paths.attachments.join(rel);
    if !full.is_file() {
        return Err("The attached file is missing. Restoring a backup brings attachments back.".into());
    }
    Ok(full)
}

/// Opens a file with the system's default app (Preview, Photos, Acrobat...).
pub fn open_with_system(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(path);
        c
    };
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        c.arg(path);
        c
    };
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(path);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| format!("Could not open the file: {e}"))
}

#[derive(Deserialize)]
pub struct PackText {
    pub name: String,
    pub contents: String,
}

#[derive(Deserialize)]
pub struct PackFile {
    pub stored_path: String,
    pub export_name: String,
}

/// Writes a Finance Pack folder: the CSVs built by the app plus copies of the
/// receipts. Returns the new folder's path and any receipts that were missing.
pub fn write_finance_pack(
    paths: &Paths,
    dest_parent: &Path,
    folder_name: &str,
    texts: Vec<PackText>,
    files: Vec<PackFile>,
) -> Result<(PathBuf, Vec<String>), String> {
    if !dest_parent.is_dir() {
        return Err("That folder does not exist".into());
    }
    let dest = dest_parent.join(safe_name(folder_name));
    if dest.exists() {
        return Err(format!("{} already exists there. Pick another folder or delete it first.", dest.display()));
    }
    fs::create_dir_all(&dest).map_err(|e| format!("Could not create {}: {e}", dest.display()))?;
    for t in texts {
        fs::write(dest.join(safe_name(&t.name)), t.contents).map_err(|e| e.to_string())?;
    }
    let mut missing = vec![];
    if !files.is_empty() {
        let receipts = dest.join("receipts");
        fs::create_dir_all(&receipts).map_err(|e| e.to_string())?;
        for f in files {
            match resolve_attachment(paths, &f.stored_path) {
                Ok(src) => {
                    fs::copy(&src, receipts.join(safe_name(&f.export_name))).map_err(|e| e.to_string())?;
                }
                Err(_) => missing.push(f.export_name),
            }
        }
    }
    Ok((dest, missing))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, Paths) {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(dir.path().join("data"));
        fs::create_dir_all(&paths.data_dir).unwrap();
        (dir, paths)
    }

    #[test]
    fn stores_and_resolves_attachments_inside_the_folder() {
        let (dir, paths) = setup();
        let src = dir.path().join("Gas receipt #1.pdf");
        fs::write(&src, b"%PDF-1.4 receipt").unwrap();
        let stored = store_attachment(&paths, &src, "receipts").unwrap();
        assert_eq!(stored.file_name, "Gas receipt #1.pdf");
        assert!(stored.stored_path.starts_with("receipts/"));
        assert!(stored.stored_path.ends_with("Gas receipt _1.pdf"));
        assert_eq!(stored.size_bytes, 16);
        let full = resolve_attachment(&paths, &stored.stored_path).unwrap();
        assert_eq!(fs::read(full).unwrap(), b"%PDF-1.4 receipt");

        assert!(resolve_attachment(&paths, "../musiccrm.db").is_err());
        assert!(resolve_attachment(&paths, "/etc/passwd").is_err());
    }

    #[test]
    fn finance_pack_writes_csvs_and_receipts() {
        let (dir, paths) = setup();
        let src = dir.path().join("r.jpg");
        fs::write(&src, b"jpg").unwrap();
        let stored = store_attachment(&paths, &src, "receipts").unwrap();
        let out_parent = dir.path().join("out");
        fs::create_dir_all(&out_parent).unwrap();
        let (out, missing) = write_finance_pack(
            &paths,
            &out_parent,
            "Finance Pack 2026-01-01 to 2026-03-31",
            vec![PackText { name: "transactions.csv".into(), contents: "a,b\r\n".into() }],
            vec![
                PackFile { stored_path: stored.stored_path, export_name: "2026-01-05 Fuel 42.10.jpg".into() },
                PackFile { stored_path: "receipts/2026-01/gone.pdf".into(), export_name: "gone.pdf".into() },
            ],
        )
        .unwrap();
        assert_eq!(fs::read_to_string(out.join("transactions.csv")).unwrap(), "a,b\r\n");
        assert!(out.join("receipts/2026-01-05 Fuel 42.10.jpg").exists());
        assert_eq!(missing, vec!["gone.pdf".to_string()]);
        // Never overwrites an existing pack.
        assert!(write_finance_pack(&paths, &out_parent, "Finance Pack 2026-01-01 to 2026-03-31", vec![], vec![]).is_err());
    }

    #[test]
    fn safe_names() {
        assert_eq!(safe_name("a/b\\c:d.pdf"), "a_b_c_d.pdf");
        assert_eq!(safe_name("..."), "file");
        assert!(safe_name(&"x".repeat(200)).chars().count() <= 80);
    }
}
