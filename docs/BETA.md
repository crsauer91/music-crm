# Music CRM beta

Version 0.7 is the beta build. The plan is 2 to 3 artists (found through Billy O'Connell) using it
for two weeks. The beta passes when nobody loses data.

Part 1 is for Christopher, who runs the beta. Part 2 is the handout for testers.

## Part 1: running the beta

### Before sending a build

- [ ] Version is bumped in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
- [ ] `npm test` and `cd src-tauri && cargo test` pass.
- [ ] Build the Mac installer with `./scripts/build-mac.sh` (and Windows with `scripts\build-windows.ps1` on a PC, if a tester uses Windows).
- [ ] Install the build on your own machine over the previous version. Check that your data is still there and that a "Before upgrade" backup appears under Backups & data.
- [ ] Smoke test: add a contact, log an interaction, add a gig, import a bank CSV, back up now, restore that backup, open Help and click **Copy report**.
- [ ] Restore a backup into a fresh install (another user account on the Mac works) to prove a tester could recover on a new computer.

### Sending the build

- Share the `.dmg` (and `.msi` or `.exe`) through a private link, such as an iCloud Drive or Google Drive share. Never attach builds or tester data to the public GitHub repository.
- Send Part 2 of this document with it.

### During the two weeks

- Day 1: check each tester picked a cloud-synced backup folder (ask them to read you the status bar).
- Day 3 and day 10: a short check-in. What did they try, what was confusing, did anything look wrong?
- Ask for a **Copy report** with every problem. It says which version and database version they are on and whether backups are healthy, without any of their data.
- Keep a list of issues with: tester, date, version, what happened, report text, fixed in which version.

### Ending the beta

The beta passes when, after two weeks of use by each tester:

- [ ] no tester lost data, and every tester's newest backup restores into a fresh install (Restore checks the file before it replaces anything)
- [ ] every problem that could lose or corrupt data is fixed
- [ ] the issues list has been sorted into fix before 1.0 and fix later

Then follow `docs/RELEASING.md` to tag v1.0.

### Fixing something during the beta

1. Fix it, bump the patch version (0.7.1, 0.7.2…) and rebuild.
2. Testers install the new build over the old one. Their data stays where it is, and the app backs up before any database upgrade.
3. Once the updater key is set up (`docs/RELEASING.md`), later builds can update themselves.

## Part 2: tester handout

Thank you for trying Music CRM. It is a free app for independent musicians that keeps fans, gigs, releases, agreements, merch and money in one place, on your own computer. Nothing you enter is sent anywhere.

### Install on a Mac

1. Open the `.dmg` file and drag **Music CRM** into **Applications**.
2. Open Music CRM from Applications. macOS will say it can't check the app, because this beta isn't registered with Apple yet. Click **Done** (or **Cancel**).
3. Open **System Settings → Privacy & Security**, scroll down to the message about Music CRM, and click **Open Anyway**. Enter your password if asked.
4. Open Music CRM again and click **Open**. You only need to do this once.

If macOS says the app "is damaged and can't be opened", open **Terminal** and run:

```
xattr -dr com.apple.quarantine "/Applications/Music CRM.app"
```

then open the app again.

### Install on Windows

1. Run the `.msi` or `-setup.exe` file.
2. If Windows shows "Windows protected your PC", click **More info**, then **Run anyway**. This appears because the beta isn't signed with a paid certificate yet.
3. Follow the installer, then open Music CRM from the Start menu.

### First steps

1. **Choose a backup folder** when asked. Pick one inside iCloud Drive, OneDrive, Google Drive or Dropbox so your data is safe if your computer isn't.
2. Open **Help** in the sidebar. The **Getting started** section suggests an order for setting things up.
3. Try importing something you already have: a mailing list, a Bandcamp or Shopify export, or a bank statement as CSV.

### What we'd like you to try

Use it for real work for two weeks, as much or as little as suits you. Some ideas:

- import your fan or mailing list and look at **Fan Engagement**
- add your next few gigs and move them along the board as they get confirmed, played and paid
- import a month of bank transactions and categorize them
- add a release with its tracks and splits
- take a backup, then restore it from **Backups & data**

### When something goes wrong

1. Open **Help** and click **Report a problem**, then **Copy report**.
2. Paste it into an email or message to Christopher, and add a sentence about what you were doing.

The report has the app version, your system, how many records of each kind you have, backup health and recent error messages. It never includes names, emails, amounts or notes.

### Your data

- Everything stays on your computer and in your backup folder.
- **Backups & data → Export** saves all your data as spreadsheets (CSV) at any time, so you are never locked in.
- At the end of the beta you can keep using the app, or export your data and uninstall it.
