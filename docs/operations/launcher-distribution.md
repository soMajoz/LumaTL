# LumaTL Launcher distribution

## Release channels

Use the version-selection and synchronization rules in
[`launcher-versioning.md`](launcher-versioning.md) before preparing an installer.

The launcher is distributed through a signed update manifest served over HTTPS.
The native Tauri updater is authoritative: it validates the channel, semantic
version, minimum supported version, HTTPS URL, SHA-256, RSA signatures, and
installer type before downloading or starting an installer.

Recommended channels:

- `stable` — public releases after a clean Windows QA install/update test;
- `beta` — controlled QA accounts and the The Fixer test fixture.

## Release sequence

1. Build a per-user NSIS bundle and the silent update bootstrapper on a trusted Windows runner with
   `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM` and the pinned adapter digest.
2. Calculate SHA-256 for the exact installer bytes.
3. Sign the canonical manifest with the private update key outside Git.
4. Publish the installer on an HTTPS download origin and the signed manifest on the API update channel.
5. Verify a clean Windows VM can install the NSIS package silently for the
   current user, start without a console, and update from the previous version
   without elevation or installer UI.
6. Keep the previous installer available for rollback until the next release
   is accepted.

The client must never trust a React-only update decision. The update download
and installer launch remain native operations. Real signing keys, storage
credentials, database credentials, and `.env` files stay outside the
repository.

Until the installed `0.1.x` clients are retired, manifests with release notes
carry two signatures: `signature` covers the original five installer fields so
old clients can verify and install the update; `release_signature` covers those
fields plus release date, summary, and notes. New clients and the API require
both signatures whenever release metadata is present. This preserves the trust
boundary for displayed release notes without making the first update
unverifiable by existing installations.

When a launcher release changes the Ren'Py bootstrap digest, set the new
`LUMATL_RENPY_ADAPTER_RELEASE_SHA256` and retain the previous digest in
`LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256` during rollout. The API accepts
both digests so already-installed launchers continue to start games. Remove the
previous digest only after the compatibility window ends.

## Public production release

Version `0.8.1` is published through the production API at
`https://api.lumatl.ru/updates/loader`. The signed update bootstrapper is
`https://lumatl.ru/downloads/LumaTL-Loader-0.8.1-update.exe` with SHA-256
`22c6526eeb8b2429fc7abefa12a8e3fa3a62f3592aa84703f44a35c0afe0aed7`; the
ordinary per-user setup is
`https://lumatl.ru/downloads/LumaTL-Loader-0.8.1-x64-setup.exe` with SHA-256
`e2278f7ed43538c84a44a304a4845413142e4c5a63140ff9bf3b0f6ca09611c3`.
The RSA-signed manifest reports `0.8.1`, minimum supported version `0.1.1`,
and contains signed release notes. `/ready`, `/updates/loader`, and
`/updates/news` returned successfully; both public downloads were fetched and
their SHA-256 values matched the manifest; the news feed contained
`launcher-0.8.1` and `website-0.2.6`. Caddy's compatibility redirect from the
stale `0.7.3` MSI URL returned HTTP 308 to the `0.8.1` setup. The Ren'Py
adapter digest was unchanged, and no database migration was needed.

On the production Windows account, the native launcher Updates view showed
the `0.8.1` signed summary with “Эта версия установлена” and “Сервер онлайн”.
The user-scope Start Menu shortcut was verified to target
`%LOCALAPPDATA%\LumaTL Loader\lumatl-loader.exe`, whose ProductVersion was
`0.8.1`. The older machine-wide `0.7.7` copy and its system Start Menu
shortcut remain; use the per-user shortcut for subsequent launches. Removing
the old copy requires administrator rights. This validates the installed
current-user package and live UI state; it is not a clean Windows VM test.

The signing certificate's private key remains non-exportable in the current
Windows user's certificate store. Its public PEM and certificate thumbprint
are under `%LOCALAPPDATA%\LumaTL\signing`; neither belongs in Git. Keep this
key stable and do not rotate it without an explicit migration plan and user
authorization.

Installations on `0.1.1` or newer can accept this update. Older `0.1.0`
installations use a different update key and need the full MSI installed
manually. The MSI does not have an Authenticode publisher signature, so
Windows may show an unknown-publisher warning.

Version `0.6.1` checks for a signed update on startup without requiring sign-in
and presents launcher, website, and translation releases in the Updates tab.
Right-click context menus are disabled throughout the launcher window.
Version `0.7.0` added profile avatars, session device and sign-in labels, game
card and report improvements, and launcher release notes. Version `0.7.1`
matches the launcher wordmark and brand signature to the public website.
Version `0.7.4` updates the release-feed navigation glyph while retaining the
chosen profile, library, and catalog glyphs.
Version `0.6.0` introduced startup update checks, optional next-start automatic
installation, and the product news feed.
Version `0.1.10` increases launcher and profile text sizes, uses a single
controlled image in the library banner, aligns profile panels, and keeps
playtime and launch counts visible for signed-in users, including zero totals.
Version `0.1.9` introduced the server-readiness status. The earlier `0.1.6`
release replaced The Fixer's English
image-based navigation buttons with Russian text buttons in the temporary
runtime overlay. Patreon keeps the developer's original artwork and link.

## News integration

The Updates tab is a user-facing news feed. It contains:

- newly published translation releases;
- updates to an existing translation;
- launcher releases;
- website releases from `apps/web-site/release.json`.

The public API exposes the product items at `/updates/news`. Launcher summaries
and up to six release-note lines are part of the signed update manifest, so the
news text and installer URL share the same signature. Website release notes are
packaged in `apps/web-site/release.json`; the API image copies this file at build
time, so the Updates tab receives a new site item with the site deployment.
Translation updates continue to come from catalog release metadata.

The launcher checks the signed manifest once at startup regardless of account
sign-in. The manifest points to a silent update bootstrapper that embeds the
per-user NSIS setup. It closes the old launcher, runs the nested setup with
`/S /UPDATE`, verifies the installed version, and opens the new copy. With
**Автоматически устанавливать обновления** enabled, this starts on the next
launch. When disabled, the update action next to the server status starts the
same verified process without a confirmation dialog. The preference is local
to the launcher and defaults to off. An older machine-wide install may remain
alongside the per-user copy because Windows does not allow an unprivileged
process to remove files from `Program Files`; after migration the new copy is
the one used for updates.
