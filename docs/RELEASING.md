# Releasing Music CRM

## Every release

1. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Merge to `main` with CI green.
3. Tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
4. **Build installers** runs, tests, builds the Mac and Windows installers and drafts a GitHub Release.
5. Install the build on a test machine, restore a recent backup into it, and run the smoke check:
   open, add a contact, back up, restore.
6. Publish the draft release.

The app takes a backup before running any new database migrations on first launch after an update.
Each migration runs in a transaction, so a failed one leaves the database at the last good version.

## Turn on in-app updates (one time, free)

The updater code is in place (Backups & data → Check for updates, which backs up first),
but it needs a signing key that only you hold.

1. Generate a key pair on your own computer:
   `npx tauri signer generate -w ~/.tauri/music-crm.key`
   Keep the private key and its password safe and out of this repository. If you lose it,
   existing installs can't receive updates.
2. In GitHub → Settings → Secrets and variables → Actions, add
   `TAURI_SIGNING_PRIVATE_KEY` (the private key file's contents) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. In `src-tauri/tauri.conf.json` paste the **public** key into `plugins.updater.pubkey`
   and set `bundle.createUpdaterArtifacts` to `true`.
4. Tag a release. tauri-action uploads `latest.json`, which installed apps check.

## Code signing (only for public release)

Unsigned builds work for personal and beta use (see the README's install steps).

- **Mac:** Apple Developer Program ($99/year). Add `APPLE_CERTIFICATE`,
  `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`
  and `APPLE_TEAM_ID` as secrets, pass them as `env` to the tauri-action step, and remove
  `"signingIdentity": "-"` (ad-hoc signing) from `tauri.conf.json`.
  See <https://v2.tauri.app/distribute/sign/macos/>.
- **Windows:** Azure Artifact Signing (about $10/month) or another certificate.
  See <https://v2.tauri.app/distribute/sign/windows/>.
