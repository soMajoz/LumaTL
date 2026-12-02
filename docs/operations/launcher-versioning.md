# Launcher versioning

The desktop launcher uses numeric `MAJOR.MINOR.PATCH` versions. The native updater parses numeric components only, so do not add suffixes such as `-beta.1`; stable and beta are update-manifest channels, separate from the version number.

## Choosing the next version

While the launcher is below `1.0.0`:

- Increase `PATCH` for compatible bug fixes, security fixes, copy, layout, and artwork corrections. Example: `0.1.0` → `0.1.1`.
- Increase `MINOR` and reset `PATCH` for a new capability or a breaking change. Example: `0.1.1` → `0.2.0`.
- Use `1.0.0` for the first release that the project is prepared to support as its stable public baseline. Do not use it just because the product has accumulated features.

After `1.0.0`, use `PATCH` for compatible fixes, `MINOR` for backward-compatible capabilities, and `MAJOR` for breaking changes that need migration or a compatibility plan.

The latest published launcher release is `0.8.1` (2026-11-01 UTC). It fixes the current-user shortcut and launch path while retaining the signed, silent, per-user update flow introduced in `0.8.0`. The normal setup is published at `https://lumatl.ru/downloads/LumaTL-Loader-0.8.1-x64-setup.exe`; the update manifest points to `https://lumatl.ru/downloads/LumaTL-Loader-0.8.1-update.exe`. The production API reports `0.8.1`, with minimum supported version `0.1.1`; setup SHA-256 is `e2278f7ed43538c84a44a304a4845413142e4c5a63140ff9bf3b0f6ca09611c3` and update bootstrapper SHA-256 is `22c6526eeb8b2429fc7abefa12a8e3fa3a62f3592aa84703f44a35c0afe0aed7`. The website's old `0.7.3` MSI URL redirects to the `0.8.1` setup. Release `0.7.1` aligned the launcher wordmark and single-line “Библиотека игровых переводов” signature with the website. Release `0.7.0` added profile avatar selection, clearer session device and login labels, refined game-card information and folder setup, report attachments, and release news. Previous installers remain available for rollback. Do not reuse a version after changing installer contents.

## Where to keep versions in sync

For every launcher bundle, use the same numeric version in:

- `apps/desktop-loader/package.json`
- `apps/desktop-loader/src-tauri/Cargo.toml`
- the `lumatl-loader` package entry in `apps/desktop-loader/src-tauri/Cargo.lock`
- `apps/desktop-loader/src-tauri/tauri.conf.json`

When publishing that launcher version, also coordinate `apps/api-server/src/adapters.ts`'s fallback launcher version and the deployment value `LUMATL_LOADER_VERSION` with the release manifest. Update the published API value only when the matching installer and signed manifest are available. `min_launcher_version` is a compatibility floor; do not bump it to the newest launcher version automatically.

Do not reuse a version after changing installer contents. Translation package versions (for example, `0.3.6.37-ru.1`) and original game versions (for example, `7.5.3`) are independent and must not drive the launcher version.

Version `0.8.1` is published. Routine updates install under `%LOCALAPPDATA%` with the signed NSIS bootstrapper and do not request administrator elevation. The existing machine-wide `0.7.7` copy remains in `Program Files`; an unprivileged update cannot remove its files or rewrite its Start Menu shortcut. Use the per-user Start Menu shortcut created by the `0.8.1` installer for subsequent launches. Removing the old machine-wide copy requires an administrator action. The production Windows account's shortcut was verified to target `%LOCALAPPDATA%\LumaTL Loader\lumatl-loader.exe` with ProductVersion `0.8.1`; the native launcher showed the `0.8.1` release card as installed and the server as online.
