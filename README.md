# Music CRM

A free, local-first CRM for independent musicians, for **Mac and Windows**.
All data lives in one SQLite file on your computer and is **backed up automatically**
to a folder you choose (iCloud Drive, OneDrive, Google Drive or Dropbox work well).

This started as a Salesforce design and was rescoped to a standalone desktop app.
See the [rescoped project plan](https://claude.ai/artifact/LesWrpPwoaBNm1LHqT6EDA).

**Status: version 0.7 (app lock and encrypted backups)** on top of the beta prep in 0.6, releases, rights and merch (0.5), live (0.4),
money (0.3), contacts and fans (0.2) and the Phase 0 foundation (database, backups, restore, export, installers).
Next is the two-week beta with 2 to 3 artists ([docs/BETA.md](docs/BETA.md)), then v1.0.

**New here?** Read the [user guide](docs/USER_GUIDE.md). It is also inside the app under **Help**.

## What 0.7 adds: app lock and encrypted backups

| Feature | How |
| --- | --- |
| App lock | Security page. Optional password (Argon2id hash in `config.json`, outside the database so a restore never changes it), asked at launch; auto-lock after 5, 15, 30 or 60 idle minutes; Lock button and Cmd/Ctrl+L. Enforced in Rust: while locked every data command is refused, while scheduled backups keep running. After 5 wrong passwords, waits of 30 seconds doubling to 15 minutes. |
| Encrypted backups | Security page. Optional passphrase (at least 10 characters). Backups are zipped in the app's own tmp folder and only the encrypted file (AES-256-GCM in 1 MiB chunks, key from Argon2id with a random salt) reaches the backup folder. The manifest is encrypted separately so the list still shows record counts. Covers automatic, manual and every safety backup. |
| Old backups still restore | Unencrypted backups list, verify and restore exactly as before. Changing the passphrase keeps the old key, so older encrypted backups still open on the same computer. On a new computer, Restore from file asks for the passphrase. |
| Where the key lives | The derived key (not the passphrase) is kept in `config.json` in the app's data folder, next to the unencrypted live database, so it adds nothing for someone who can already read that folder. It is never written to a backup or the backup folder. Encrypting the live database itself (SQLCipher) is left for later; FileVault or BitLocker covers it. |

## What 0.6 adds: fan engagement, search, help and beta

| Feature | How |
| --- | --- |
| Fan Engagement dashboard | Under People. Fans, how many you can reach by email (email, consent, no opt-out), active in 90 days and average score; fans by engagement band; consent and email coverage; new fans and interactions over 12 months; top fans; fans drifting away (last heard from 4 to 12 months ago); upcoming held and confirmed shows with how many fans live in that city, can be emailed, are superfans or have been to a show; fans by city; channels and import sources. Superfans, drifting fans, a city and a show's invite list each save as a segment in one click, ready for the Mailchimp export. |
| Search everything | Cmd+K (Mac) or Ctrl+K (Windows), or Search at the top of the sidebar. Finds contacts (also by email and phone), organizations, gigs, tours, releases, tracks (also by ISRC), agreements, merch (also by SKU), pages and help topics. Ignores accents and case; arrow keys and Enter to open. |
| Remembers your place | The app opens on the page you had open last. |
| Help | The user guide inside the app, with a contents list and search. The same text is in [docs/USER_GUIDE.md](docs/USER_GUIDE.md). |
| Report a problem | On Help. Copies a plain-text report (app and database version, system, record counts, backup health, recent errors with emails, user folders and quoted values removed) to paste into an email. No names, emails, amounts or notes. Errors are kept in memory only. |
| Beta kit | [docs/BETA.md](docs/BETA.md): a pre-release checklist, how to run the two-week beta, and a tester handout with install steps for the unsigned Mac and Windows builds. |

## What 0.5 adds: releases, rights and merch

| Feature | How |
| --- | --- |
| Releases | Singles, EPs and albums with artist, type, status (planning, scheduled, released), release date, distributor and label (from Organizations), UPC/EAN (check digit verified), catalog number, pre-save link and files (artwork, credits). The list shows track count, whether every track's splits add up, and income and net including the release's merch. |
| Tracks | Number, title, ISRC (validated and unique), ISWC, length, writers, producers, explicit flag. A track can exist before it is on a release. |
| Splits | Per track (or per agreement): who owns what share of the publishing (the song) and the master (the recording), with role, PRO, IPI/CAE and a Signed tick. Each share type is checked to add up to 100%. "Divide a payment" shows each person's cut in whole cents that add up exactly. Copy one track's splits to the rest of the release in one click. |
| Split sheet | A printable page for a release or an agreement: every track's codes, publishing and master tables with totals and signature lines. It opens in your browser, where Print > Save as PDF makes the PDF. |
| Release plan | "Add release plan" adds 14 dated tasks counted back from the release date (masters, distributor upload 6 weeks out, PRO and publishing registration, split sheet signatures, editorial pitch, pre-save, press, announce, teasers, release day, thank-yous, SoundExchange, first earnings check). They remind you like any other task and are never added twice. |
| Agreements | Booking, license, sync, publishing, split sheet, distribution, management, producer and other agreements: status (draft, sent, signed, active, expired, terminated), organization and contact, the release, track or gig it covers, start, end and renewal dates, automatic renewal and notice period, fee (to you or by you) and due date, territory and media for licenses, key terms and the signed PDF. |
| Renewal and payment alerts | "Coming up" on Agreements and in the launch digest: the last day to give notice before a renewal or end date, renewals, endings, agreements past their end date, and fees due within a week or overdue (unless the linked money already covers them). "Add date reminders" turns those dates into tasks with notifications. They also appear on the Calendar and in the .ics export. |
| Merch | Products with variant, SKU (unique), kind, release, cost, price, currency and reorder level; digital items can skip stock counting. Margin per item, units sold, sales and stock at cost. |
| Stock by location | Home and Online store to start; add storage or consignment at a venue or shop. Add stock (optionally recording the cost as a Merch cost expense), record a sale (optionally at a gig and as Merch sales income), move stock between locations, correct a count, or record giveaways, damage and returns. Every change is logged and can be undone. "Running low" lists products at or below their reorder level, also in the launch digest. |
| Sales import | Shopify orders exports and Bandcamp sales reports (or any CSV with a SKU or item name and quantity) take sold items out of stock. Matches products by SKU, then name and option; skips refunds, digital downloads and lines already imported; can create products for unknown items; backs up first and can be undone. It adds no money, because payouts already arrive through the statement import. |
| Money links | Transactions have one "Linked to" box for a gig, release, product or agreement, and royalty expectations can sit under an agreement. Releases, products and agreements each show their linked income, costs and net, with "Record income or a cost" and "Link a transaction that is already in Money". Every link is in the audit log. |

## What 0.4 adds: live

| Feature | How |
| --- | --- |
| Venues | Venue organizations get a profile: capacity, stage, PA and engineer, load-in, parking, hospitality, audience notes and a 1–5 "how they pay" rating. Each venue shows its shows, average fill and net. |
| Tours | Name, dates, expense budget and currency. Shows the tour's shows, what the deals are worth, income, spending against budget and net. |
| Gigs pipeline | A board running Inquiry → Hold (with hold order) → Confirmed → Advanced → Played → Paid, plus Cancelled. Drag a card or use "Move to …". Each gig holds times (load-in, soundcheck, doors, set and length, curfew), billing, the deal (guarantee, door split after house costs, or guarantee vs. split), ticket price, capacity, tickets sold, comps, deposit and due date, promoter and day-of contacts, rider and hospitality. Upcoming view keeps played-but-unpaid shows in sight. |
| Double-booking detection | Two confirmed shows on one date are flagged "Double-booked"; an inquiry or hold on a booked date is flagged "Date already booked"; several holds on an open date are noted. Shown on the board, the gig, the calendar and the agenda. |
| Settlement and money links | Each gig shows what is owed under the deal, fee received, still owed and net. Record a payout or expense right from the gig, or link a transaction already imported from the bank (nearby dates are suggested). Transactions have a "Linked to" box too. Linked money counts in the gig, tour, venue and Tour Performance results, and the link is in the audit log. |
| Calendar | Month view and an agenda list of shows, deposit due dates and tasks, with conflicts outlined. **Export .ics** for Apple Calendar, Google Calendar or Outlook; re-exporting updates the same events. |
| Tasks and reminders | Tasks with due date and optional time, linked to a gig or tour or standalone. "Add advance checklist" adds dated tasks for a confirmed show (deposit check, advance email, rider, promo, times, guest list, settlement, thank-you) without duplicates. While the app is open, reminders pop up as system notifications (and an in-app banner) at the task's time or 9 AM. A digest of overdue tasks, today's tasks, shows tonight or tomorrow, deposits due and unsettled shows appears when the app starts. |
| Tour Performance | For a tour, one-off shows or any period: shows, attendance, average fill, income, deal value, net after expenses and budget; net by show and by city; a per-show table. |
| Tour Sheet | A printable page for a gig or a whole tour (overview, times, address, capacity, contacts, venue specs, rider, optional deal and money). It opens in your browser, where Print → Save as PDF makes the PDF. |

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
  src/crypto.rs          Backup encryption (AES-256-GCM, Argon2id) and app lock password hashing
  src/security.rs        App lock state and wrong-password delays
  src/export.rs          CSV / JSON export
  src/files.rs           Attachments (receipts) and the Finance Pack folder
  src/lib.rs             Tauri commands, startup, daily backup scheduler
.github/workflows/       CI tests and installer builds
docs/RELEASING.md        Releases, updater key and code signing
docs/USER_GUIDE.md       User guide (also shown in the app under Help)
docs/BETA.md             Beta checklist and tester handout
```

## Adding a table

1. Add `src-tauri/migrations/000N_name.sql` and register it in `MIGRATIONS` in `src-tauri/src/db.rs`.
2. Mirror it in `src/db/schema.ts`.
3. Give it `id`, `created_at`, `updated_at` and `deleted_at`. Backups and export pick up new tables automatically.

**Never commit real data, backups or exports.** This repository is public.
