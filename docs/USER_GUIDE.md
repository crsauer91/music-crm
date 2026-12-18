# Music CRM user guide

This guide is also inside the app under **Help** in the sidebar, where you can search it.

## Getting started

Music CRM keeps everything about your music business in one place on your own computer: fans and industry contacts, gigs, releases, agreements, merch and money. Nothing is sent to a server. Your data lives in one file, and the app backs it up for you.

**The first time you open the app** it asks for a backup folder. Pick a folder that syncs to the cloud, such as iCloud Drive, OneDrive, Google Drive or Dropbox. That way a copy of your data is safe even if your computer is lost or breaks.

**A good order to set things up:**

1. Import your mailing list or fan list under **Import contacts**.
2. Add your bank accounts under **Money setup**, then import a bank statement under **Transactions**.
3. Add your upcoming shows under **Gigs**.
4. Add your releases under **Releases**.

Each section below explains one part of the app.

## Moving around

- The **sidebar** groups the app into People, Live, Music, Money and Data. The app remembers the page you had open last time.
- **Search everything** with **Cmd+K** on a Mac or **Ctrl+K** on Windows, or the search box at the top of the sidebar. Type part of a name, email, venue, city, ISRC, SKU or page name, use the arrow keys to pick a result and press **Enter** to open it. **Esc** closes search.
- **The launch digest** appears when the app starts if anything needs you today: overdue tasks, shows tonight or tomorrow, deposits due, unsettled shows, agreements to renew and merch that is running low.
- **The status bar** at the bottom shows when the last backup was taken. It turns amber after 3 days without a backup and red after 7 days, or if the backup folder can't be reached. Click it to open Backups & data.

## Contacts

Contacts are the people you work with: fans, venue contacts, collaborators, industry and media.

- Click **New contact** to add someone, or click a row to open them. You can store two emails and two phone numbers, a job title, an organization, a city, a birthday, social handles, a preferred channel and notes.
- **Interactions** are the timeline of everything that happened with a person: an email, a call, a text, a DM, a meeting, a show they came to or a purchase. Add a follow-up date to an interaction and it shows under **Follow-ups this week** at the top of Contacts.
- **Relationships** link a person to another person or an organization, with a role and a strength from 1 to 5.
- **Tags** are free labels. Type a new one and it is created.
- **Engagement score** (0 to 100) is worked out from how recently and how often you have been in touch, shows they came to and purchases, plus a reachable email and consent. It is recalculated every time the app starts. 70 or more is a Superfan, 40 to 69 Engaged, 15 to 39 Warm and under 15 Cold.
- **Find duplicates** lists people who look like the same person (same email, phone, or same name in the same city) and merges them, moving their interactions, tags and relationships.

**Organizations** are venues, labels, distributors, PROs, publishers, retailers, sync agencies, media outlets, management and promoters. Each one shows the people linked to it.

## Importing contacts

**Import contacts** reads a CSV file. It recognises exports from Salesforce (Data Export or Data Loader), Mailchimp, Shopify, Bandcamp and Eventbrite, and matches columns by name for anything else.

1. Choose the file. The app suggests which column goes where. Change anything that is wrong.
2. Check the preview. It shows how many people will be added, updated or skipped.
3. Choose what to do with people who are already in the app: fill in blanks, overwrite, or skip.
4. Click import. The app takes a backup first and writes everything in one go, so a problem halfway through changes nothing.

People are matched by the ID from the other system, by any email or by any phone. Rows you have imported before are skipped, so you can import the same monthly report again without making duplicates. The app remembers your column choices for each file layout.

## Segments and email lists

A **segment** is a saved filter: types, tags (any, all or none), location, organization, minimum score, recently in touch or not in touch for a while, and consent.

- On Contacts, filter the list and click **Save as segment**, or build one under **Segments**.
- **Export for Mailchimp** makes a file Mailchimp can import. People without an email and people who opted out are always left out.
- **Export CSV** makes a plain spreadsheet of the segment.

Music CRM does not send email itself. Use the export with Mailchimp or any other email tool.

## Fan Engagement

**Fan Engagement** (under People) shows how your fan base is doing. It counts contacts whose type is fan.

- **The headline numbers** show how many fans you have, how many you can reach by email (they have an email, a consent date and have not opted out), how many you have been in touch with in the last 90 days, and the average score.
- **Fans by engagement** splits fans into Superfan, Engaged, Warm and Cold. **Save superfans as a segment** turns the top group into a list you can export.
- **Consent and email** shows how many fans you could legally email, and how many need a consent date or an email address.
- **Last 12 months** compares new fans with the interactions you logged each month.
- **Top fans** and **Drifting away** list people to thank and people to check in with. Drifting away means you last heard from them 4 to 12 months ago. Click a name to open the person.
- **Upcoming shows and nearby fans** lists your held and confirmed shows in the next six months with how many fans live in that city, how many you can email, and how many have been to a show before. **Make an invite list** saves those reachable fans as a segment, ready to export.
- **Where fans live** ranks cities by number of fans, which helps when planning where to tour.
- **How you've been in touch** and **Where fans came from** show your channels and import sources.

## Money

Set up first under **Money setup**: add your accounts (bank, card, Stripe, PayPal, cash) with their opening balances. The app comes with 30 music categories, each with a US tax line, which you can rename or add to. **Auto-categorize rules** say "if the description contains X, use category Y".

- **Transactions** lists money in and out. Filter by period, account, category and direction, and select several rows to categorize them at once. Amounts are stored to the cent.
- **Import statement…** reads CSV files from banks and cards, Stripe, PayPal, Bandcamp, DistroKid, TuneCore and CD Baby. It skips rows already imported, applies your rules, takes a backup first and can be undone.
- **Receipts:** open a transaction and click **Attach receipt…** to add a PDF or photo. The file is copied into the app, so backups include it.
- **Reconcile** checks the app against a bank statement. Enter the statement's closing balance, tick the transactions on it, and finish when the difference is zero.
- **Royalties** tracks what each PRO, SoundExchange, publisher or distributor should pay per period. Link payments as they arrive. Late ones are flagged.
- **Revenue Breakdown** shows income, expenses and net for any period, by month, category, source and payer.
- **Finance Pack** (on Revenue Breakdown) makes one folder for your accountant: every transaction, totals by category and tax line, and every receipt.

Transfers between your own accounts are not counted as income or expenses.

## Live

- **Venues** are organizations of type venue, with a profile: capacity, stage, PA and engineer, load-in, parking, hospitality and how well they pay.
- **Gigs** is a board running Inquiry, Hold, Confirmed, Advanced, Played and Paid. Drag a card to move it. Each gig holds the times, billing, the deal (guarantee, door split or guarantee versus split), ticket price, capacity, tickets sold, deposit, contacts, rider and hospitality.
- **Double bookings:** two confirmed shows on the same date are marked "Double-booked", and an inquiry or hold on a booked date is marked "Date already booked".
- **Settlement:** a gig shows what is owed under the deal, what was received and the net. Record a payout or expense from the gig, or link a transaction you already imported.
- **Calendar** shows shows, deposit due dates, tasks, release dates and agreement dates. **Export .ics…** puts them into Apple Calendar, Google Calendar or Outlook. Exporting again updates the same events.
- **Tasks** have a due date and an optional time. While the app is open, a notification pops up at that time, or at 9 AM if there is no time. **Add advance checklist** on a confirmed gig adds the usual advance tasks.
- **Tours** group gigs and track spending against a budget. **Tour Performance** shows attendance, fill, income and net per show and per city.
- **Tour Sheet** makes a printable page for a gig or a whole tour. It opens in your browser, where **Print, then Save as PDF** makes the PDF.

## Releases, agreements and merch

- **Releases** hold singles, EPs and albums with their date, distributor, label, UPC and files. Add **tracks** with ISRC, ISWC, writers and producers.
- **Splits** say who owns what share of the publishing and the master on each track. Each must add up to 100%. Copy one track's splits to the rest of the release in one click. **Split sheet** makes a printable page with signature lines.
- **Add release plan** adds 14 dated tasks counted back from the release date, such as distributor upload, PRO registration and pre-save.
- **Agreements** track booking, license, sync, publishing, distribution, management and producer deals: status, dates, renewal and notice period, fee and the signed PDF. **Coming up** warns you before a renewal, a notice deadline or a fee due date.
- **Merch** holds products with SKU, cost, price and reorder level, and stock by location. Record sales, move stock, correct counts, and see what is running low. **Import Shopify or Bandcamp sales…** takes sold items out of stock.
- Releases, products and agreements each show the money linked to them.

## Backups and your data

Your data is backed up automatically:

- once a day while the app is open, and when you quit if the last backup is over a day old
- before every update, every restore, every import and every database upgrade

The app keeps 7 daily, 4 weekly and 12 monthly automatic backups. Backups you take yourself are kept until you delete them.

**Back up now:** Backups & data, then **Back up now**.

**Restore:** Backups & data lists every backup. Click **Restore** on one. The app checks the file, takes a safety backup of what you have now, and then switches to the backup.

**Move to a new computer:** install Music CRM on the new computer, choose a backup folder, then use **Restore from file…** and pick the newest `.mcrmbak` file from your backup folder.

**Encrypted backups:** if your backups are encrypted (see Security below), restoring on this computer works the same. On a new computer, **Restore from file…** asks for the backup passphrase. Backups made before you turned encryption on are not encrypted and restore without a passphrase.

**Export everything:** **Export** saves every table as CSV and JSON plus all attachments to a folder you choose. Your data can always leave the app.

## Security

Open **Security** in the sidebar.

**App lock** asks for a password whenever Music CRM opens. Choose **Lock when idle** to lock it again after 5, 15, 30 or 60 minutes without use. Lock it yourself any time with **Lock** at the bottom of the sidebar or Cmd+L (Ctrl+L on Windows). While it's locked nothing can be seen or changed, but automatic backups keep running. After five wrong passwords the app makes you wait before trying again.

**Forgot your app password:** the app lock is a lock on the app, not encryption, so your data is safe. Quit Music CRM, open its data folder (`~/Library/Application Support/MusicCRM` on Mac, `%APPDATA%\MusicCRM` on Windows), open `config.json` in a text editor and replace the whole `app_lock` entry, from `"app_lock": {` to its closing `}`, with `"app_lock": null`. Save, open Music CRM, and set a new password under Security. Leave the rest of the file as it is: it also holds your backup folder and backup key.

**Backup encryption** locks every backup with a passphrase before it is saved to your backup folder, which matters because backups hold fans' personal details and your finances and usually sit in a cloud folder. Turn it on under Security, enter a passphrase of at least 10 characters twice, and tick that you've saved it. An encrypted backup is taken straight away.

- This computer remembers the key, so automatic backups and restores here need nothing from you.
- You need the passphrase to restore on another computer. **There is no way to recover a lost passphrase.** Keep it in a password manager.
- If you change the passphrase, older backups still open on this computer. On another computer, they need the passphrase they were made with.
- Backups made before you turned encryption on stay unencrypted. Once you have a recent encrypted backup, you can delete the older ones from your backup folder.

**Your computer:** the database on your computer is not encrypted by the app. Turn on FileVault (Mac) or BitLocker / Device Encryption (Windows) so a lost laptop doesn't expose your data.

## Privacy

Every person has a consent date and source and an opt-out tick. Opt-out survives merges and is respected by every export.

- **Export this person** saves everything held about one person as a file, for a data request under GDPR or CCPA.
- **Erase this person** removes the person and their change history.

The app keeps a change log (audit log) of every create, update and delete.

## Updates

Under Backups & data, **Check for updates** looks for a new version. The app takes a backup before it updates. After an update, the app upgrades the database on first launch, and if anything goes wrong it goes back to the last good version.

## Problems and feedback

If something goes wrong or looks odd:

1. Open **Help** and click **Report a problem**.
2. Click **Copy report**. This copies the app version, your system, how many records of each kind you have, backup health and any recent error messages. It never includes names, emails, amounts or other personal data.
3. Paste it into an email or message to Christopher, with a sentence about what you were doing.

If the app won't open after an update, your backups are still in your backup folder. Install the previous version and use **Restore from file…**.

## Keyboard shortcuts

| Shortcut | What it does |
| --- | --- |
| Cmd+K or Ctrl+K | Search everything |
| Cmd+L or Ctrl+L | Lock the app (when app lock is on) |
| Up and Down arrows | Move through search results |
| Enter | Open the selected result |
| Esc | Close search |
