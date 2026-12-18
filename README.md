# Music CRM

A free, local-first CRM for independent musicians, for **Mac and Windows**.
All data lives in one SQLite file on your computer and is **backed up automatically**
to a folder you choose (iCloud Drive, OneDrive, Google Drive or Dropbox work well).

This started as a Salesforce design and was rescoped to a standalone desktop app.
See the [rescoped project plan](https://claude.ai/artifact/LesWrpPwoaBNm1LHqT6EDA).

**Status: version 0.3 (Phase 2, money)** on top of contacts and fans (0.2) and the
Phase 0 foundation (database, backups, restore, export, installers). Next is Phase 3, live.

## What 0.3 adds: money

| Feature | How |
| --- | --- |
| Transactions | Income and expenses with date, amount, currency, account, category, tax line, payer or payee (organization or person), source and notes. Filter by period, account, category and direction; bulk categorize. Amounts are stored as whole cents. |
| Accounts | Bank accounts, cards, Stripe, PayPal and cash, each with an opening balance and currency. Shows the balance the app expects. |
| Categories | 30 starter music categories (gig fees, streaming, PRO royalties, sync, travel, gear, mixing, commissions…), each with a US Schedule C style tax line. Transfers between your own accounts are not counted as income or expense. |
| Receipts | Attach PDFs or photos to any transaction. They are copied into the app's attachments folder, so backups, restores and the full export include them. |
| Statement import | CSV import from banks and cards (signed amount or debit/credit columns, US or European dates, flipped card signs), Stripe, PayPal and Bandcamp (fees split out as their own expense), and DistroKid, TuneCore and CD Baby (combined into one transaction per month). Remembers column choices, applies auto-categorize rules, skips rows already imported, backs up first, and can be undone. |
| Auto-categorize rules | "Description contains X → category Y (and payer Z)", applied on import and when typing a new transaction. Create one from any transaction. |
| Reconcile | Enter a statement's closing balance, tick the transactions on it, and finish when the difference is zero. Reconciled transactions are locked; the last reconciliation can be reopened. |
| Royalties | What each PRO, SoundExchange, publisher or distributor should pay per period; link the payments as they arrive; overdue ones are flagged. |
| Revenue Breakdown | Income, expenses and net for any period: by month, by category, by source platform and top payers. |
| Finance Pack | One folder for your accountant for any date range: `transactions.csv`, `summary_by_category.csv`, `summary_by_tax_line.csv`, a README and every receipt named by date, description and amount. |
| Audit trail | Every change to a transaction, account or royalty expectation is recorded in the audit log. |

## What 0.2 adds: contacts and fans

| Feature | How |
| --- | --- |
| Contacts | Fans, venue contacts, collaborators, industry and media, with two emails and phones, job title, organization, location, birthday, socials, preferred channel and notes. Search, filter by type and tag, sort by engagement. |
| Organizations | Venues, labels, distributors, PROs, publishers, retailers, sync agencies, media outlets, management and promoters, with the people linked to each. |
| Interactions | A timeline per contact (email, call, text, DM, in person, show, meeting, purchase) with follow-up dates. Follow-ups due this week show at the top of Contacts. |
| Relationships | Link a person to another person or an organization, with a role and a 1–5 strength. |
| Tags | Free tags on contacts and organizations, created as you type. |
| Engagement score | 0–100, from how recently and how often you have been in touch, shows attended and purchases, plus a reachable email and consent. Recomputed at every launch. |
| Segments | Saved filters (types, tags any/all/none, location, organization, score, recent or lapsed contact, consent). Export a segment for Mailchimp or as a plain CSV. |
| CSV import | Recognises Salesforce (Data Export / Data Loader), Mailchimp, Shopify, Bandcamp and Eventbrite exports and matches columns by name for anything else. Remembers your column choices per file layout. Previews what will happen, takes a backup first, and writes everything in one transaction. |
| No duplicates | Rows are matched to existing people by the ID from the other system, any email or any phone; you choose to merge (fill blanks or overwrite) or skip. Rows already imported are skipped, so the same report can be imported every month. **Find duplicates** lists look-alikes (including same name in the same city) and merges them, moving interactions, tags and relationships. |
| Privacy | Consent date and source on every person, opt-out that survives merges, **Export this person** (JSON of everything held) and **Erase this person** (removes the person and their change history). |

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
cd src-tauri && cargo test   # backup, restore, retention, migration, export, attachment tests
npm run tauri build     # build for this machine (or use scripts/build-*)
```

## Project layout

```
src/                     React + TypeScript interface
  db/schema.ts           Drizzle schema (mirrors the SQL migrations)
  db/client.ts           Drizzle over the Rust-owned SQLite connection
  data/repo.ts           Data access used by the screens (queries, merges, erasure, imports)
  data/moneyRepo.ts      Data access for money (transactions, accounts, rules, royalties, reconciliation)
  lib/                   Pure logic with unit tests: CSV, import mapping and plan,
                         dedupe and merge, engagement score, segments, money,
                         statement import, Finance Pack
  components/            Screens: Contacts, Organizations, Segments, Import,
                         Duplicates, Backups & data, first-run, status bar
  components/money/      Transactions, Import statement, Reconcile, Royalties,
                         Revenue Breakdown, Money setup
src-tauri/
  migrations/            Numbered SQL migrations (source of truth for the schema)
  src/db.rs              Connection and migration runner
  src/backup.rs          Backup, retention, verify and restore
  src/export.rs          CSV / JSON export
  src/files.rs           Attachments (receipts) and the Finance Pack folder
  src/lib.rs             Tauri commands, startup, daily backup scheduler
.github/workflows/       CI tests and installer builds
docs/RELEASING.md        Releases, updater key and code signing
```

## Adding a table

1. Add `src-tauri/migrations/000N_name.sql` and register it in `MIGRATIONS` in `src-tauri/src/db.rs`.
2. Mirror it in `src/db/schema.ts`.
3. Give it `id`, `created_at`, `updated_at` and `deleted_at`. Backups and export pick up new tables automatically.

**Never commit real data, backups or exports.** This repository is public.
