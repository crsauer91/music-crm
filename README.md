# Music CRM

A free, local-first CRM for independent musicians, for **Mac and Windows**.
All data lives in one SQLite file on your computer and is **backed up automatically**
to a folder you choose (iCloud Drive, OneDrive, Google Drive or Dropbox work well).

This started as a Salesforce design and was rescoped to a standalone desktop app.
See the [rescoped project plan](https://claude.ai/artifact/LesWrpPwoaBNm1LHqT6EDA).

**Status: Phase 0 (foundation).** App shell, database with migrations, backups,
restore, export, and installers. A minimal Contacts screen exists so there is
real data to back up; the full contacts and fans module is Phase 1.

## What Phase 0 does

| Feature | How |
| --- | --- |
| Database | SQLite (`musiccrm.db`) in `~/Library/Application Support/MusicCRM` (Mac) or `%APPDATA%\MusicCRM` (Windows). Numbered migrations in `src-tauri/migrations/`. |
| First run | Asks for a backup folder before you start, and recommends a cloud-synced one. |
| Automatic backups | Once a day while the app is open and on quit if the last one is over 24 hours old. Before every database upgrade, update and restore. |
| Backup file | One `.mcrmbak` (zip): a `VACUUM INTO` copy of the database, the attachments folder and `manifest.json` (versions, record counts, SHA-256). |
| Retention | Keeps 7 daily, 4 weekly and 12 monthly automatic backups. Manual and safety backups are kept until you delete them. |
| Restore | Backups & data lists every snapshot; Restore checks the checksum and `PRAGMA integrity_check`, takes a safety backup of current data, then swaps files. **Restore from file…** moves your data to a new computer. |
| Health | Status bar shows "Last backup: 3 hours ago"; amber after 3 days, red after 7 or if the folder is unreachable. |
| Export | Every table to CSV and JSON plus attachments, so data can always leave the app. |
| Installers | GitHub Actions builds a universal Mac `.dmg` and Windows `.msi`/`.exe`. |

## Build an installer on your own computer

No GitHub Actions or paid services needed. Each installer is built on the system it is for.
The scripts install anything missing (Rust, Node 22, and on Windows the Visual Studio C++ Build Tools).

**Mac** (makes a universal `.dmg` for Apple Silicon and Intel):

```bash
git clone https://github.com/crsauer91/music-crm.git
cd music-crm
./scripts/build-mac.sh
```

**Windows** (makes an `.msi` and a setup `.exe`), in PowerShell:

```powershell
git clone https://github.com/crsauer91/music-crm.git
cd music-crm
powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1
```

Each script finishes by opening the folder that holds the installer.

## Build installers on GitHub

1. On GitHub open **Actions → Build installers → Run workflow** (or push a `v*` tag).
2. Download `music-crm-mac` or `music-crm-windows` from the finished run.

## Installing an unsigned build

The builds are unsigned for now (free):
- **Mac:** open the `.dmg`, drag Music CRM to Applications, open it once, then
  **System Settings → Privacy & Security → Open Anyway**.
- **Windows:** run the installer, and on the SmartScreen warning click
  **More info → Run anyway**.

## Develop

Prerequisites: [Node 22+](https://nodejs.org), [Rust](https://rustup.rs) and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```bash
npm install
npm run tauri dev       # run the app with hot reload
npm test                # frontend tests
cd src-tauri && cargo test   # backup, restore, retention, migration, export tests
npm run tauri build     # build for this machine (or use scripts/build-*)
```

## Project layout

```
src/                     React + TypeScript interface
  db/schema.ts           Drizzle schema (mirrors the SQL migrations)
  db/client.ts           Drizzle over the Rust-owned SQLite connection
  components/            Screens: Contacts, Backups & data, first-run, status bar
src-tauri/
  migrations/            Numbered SQL migrations (source of truth for the schema)
  src/db.rs              Connection and migration runner
  src/backup.rs          Backup, retention, verify and restore
  src/export.rs          CSV / JSON export
  src/lib.rs             Tauri commands, startup, daily backup scheduler
.github/workflows/       CI tests and installer builds
docs/RELEASING.md        Releases, updater key and code signing
```

## Adding a table

1. Add `src-tauri/migrations/000N_name.sql` and register it in `MIGRATIONS` in `src-tauri/src/db.rs`.
2. Mirror it in `src/db/schema.ts`.
3. Give it `id`, `created_at`, `updated_at` and `deleted_at`. Backups and export pick up new tables automatically.

**Never commit real data, backups or exports.** This repository is public.
