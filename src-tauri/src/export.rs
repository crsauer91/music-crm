//! Full data export (no lock-in): every table to CSV and JSON, plus the
//! attachments folder, in a new dated folder.

use crate::backup::Paths;
use crate::db;
use chrono::Local;
use rusqlite::types::ValueRef;
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

fn to_json(v: ValueRef<'_>) -> serde_json::Value {
    match v {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(i) => i.into(),
        ValueRef::Real(f) => serde_json::Number::from_f64(f).map(Into::into).unwrap_or(serde_json::Value::Null),
        ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned().into(),
        ValueRef::Blob(b) => hex::encode(b).into(),
    }
}

fn to_cell(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Null => String::new(),
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

pub fn export_all(conn: &Connection, paths: &Paths, dest_parent: &Path) -> Result<PathBuf, String> {
    let dest = dest_parent.join(format!("MusicCRM-export-{}", Local::now().format("%Y-%m-%d_%H%M%S")));
    let csv_dir = dest.join("csv");
    let json_dir = dest.join("json");
    fs::create_dir_all(&csv_dir).map_err(|e| format!("Could not create export folder: {e}"))?;
    fs::create_dir_all(&json_dir).map_err(|e| e.to_string())?;

    for table in db::table_names(conn)? {
        let mut stmt = conn
            .prepare(&format!("SELECT * FROM \"{}\"", table.replace('"', "\"\"")))
            .map_err(|e| e.to_string())?;
        let cols: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();

        let mut writer = csv::Writer::from_path(csv_dir.join(format!("{table}.csv"))).map_err(|e| e.to_string())?;
        writer.write_record(&cols).map_err(|e| e.to_string())?;
        let mut json_rows = Vec::new();

        let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let mut obj = serde_json::Map::new();
            let mut record = Vec::with_capacity(cols.len());
            for (i, c) in cols.iter().enumerate() {
                let v = to_json(row.get_ref(i).map_err(|e| e.to_string())?);
                record.push(to_cell(&v));
                obj.insert(c.clone(), v);
            }
            writer.write_record(&record).map_err(|e| e.to_string())?;
            json_rows.push(serde_json::Value::Object(obj));
        }
        writer.flush().map_err(|e| e.to_string())?;
        fs::write(
            json_dir.join(format!("{table}.json")),
            serde_json::to_string_pretty(&json_rows).unwrap(),
        )
        .map_err(|e| e.to_string())?;
    }

    if paths.attachments.exists() {
        for entry in WalkDir::new(&paths.attachments).into_iter().filter_map(Result::ok) {
            if !entry.file_type().is_file() {
                continue;
            }
            let rel = entry.path().strip_prefix(&paths.attachments).map_err(|e| e.to_string())?;
            let target = dest.join("attachments").join(rel);
            if let Some(p) = target.parent() {
                fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            fs::copy(entry.path(), &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_every_table_to_csv_and_json() {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(dir.path().join("data"));
        fs::create_dir_all(&paths.data_dir).unwrap();
        let mut conn = db::open(&paths.db).unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute("INSERT INTO contacts (id, name, city) VALUES ('1', 'Ada, \"the\" fan', 'Austin')", [])
            .unwrap();

        let out = export_all(&conn, &paths, dir.path()).unwrap();
        let csv = fs::read_to_string(out.join("csv/contacts.csv")).unwrap();
        assert!(csv.starts_with("id,name,type,"));
        assert!(csv.contains("\"Ada, \"\"the\"\" fan\""));
        let json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(out.join("json/contacts.json")).unwrap()).unwrap();
        assert_eq!(json[0]["city"], "Austin");
        assert!(out.join("csv/audit_log.csv").exists());
    }
}
