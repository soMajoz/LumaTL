# LumaTL

Private translation loader for Ren'Py games. LumaTL installs only translation data and launches the user's existing game with a local translation provider. It does not distribute original game files.

## Workspace

- `apps/desktop-loader` - React/Vite desktop loader preview and Tauri host boundary.
- `apps/web-site` - public product and account surface.
- `apps/admin-panel` - release management surface.
- `apps/api-server` - subscription and package API foundation.
- `packages/renpy-adapter` - Ren'Py detection and runtime launch plan.
- `packages/shared-types` - package manifests and API contracts.
- `packages/shared-ui` - LumaTL tokens and brand primitives.
- `tools/package-builder` - signed package manifest builder.
- `tools/renpy-inspector` - game folder inspection CLI.

## Commands

```powershell
pnpm install
pnpm test
pnpm --filter @lumatl/desktop-loader dev
```

The MVP uses a local Windows named-pipe provider at game launch. Translation payloads are encrypted with AES-256-GCM, fetched once per launch by the native Tauri host, decrypted only in provider memory, and never written to the game folder. The launcher temporarily injects only a Ren'Py bootstrap hook and removes it when the game exits.

## Version-aware release selection

The shared domain contract selects the newest eligible `published` translation release for the verified game version. The user chooses or confirms the game installation; the user does not choose a translation package.

The demo API exposes the current resolver through:

```text
GET /games/game-aurora/translation?version=3
```

The response contains the selected release or a stable reason such as `no_compatible_release`. The resolver never substitutes a nearby version: a game detected as `2` does not receive a package targeting `2.1.2`, while a game detected as `3` receives the newest active published release targeting `3`. Persistent release data is still pending.

## Authenticated translated launches

The API foundation now exposes a device-bound online launch flow:

```text
POST /auth/login
POST /auth/refresh
GET  /me
POST /launch-sessions
POST /launch-sessions/:id/artifact   # native host only, one-time
POST /launch-sessions/:id/close
GET  /catalog/taxonomy
GET  /games/:id/sources
POST /games/:id/sources
POST /bug-reports
GET  /notifications
GET  /chat/spaces
GET  /chat/threads
POST /chat/threads
GET  /chat/threads/:id/messages
POST /chat/threads/:id/messages
```

`POST /launch-sessions` requires a valid access token and the device returned by login. It verifies the account status, subscription tier, device binding, game version, and latest published compatible release before creating a short-lived launch session. An uncovered version returns `translation_unavailable`; it never falls back to a nearby translation. The native host then makes one authenticated artifact request; the server refuses to issue that grant twice. With `DATABASE_URL`, users, roles, devices, refresh-token hashes and launch sessions are hydrated and written through PostgreSQL; support data remains in-memory until its repository migration.

Catalog taxonomy, approved sources, structured bug reports, title-routed notifications, and role-filtered chat spaces/threads are server-owned. Publisher source proposals remain pending until an admin approves them. A report keeps the exact game version and optional release ID; it is routed to assigned translation staff without exposing private account or device data. Source proposals, reports, notifications, threads and messages are hydrated and persisted through PostgreSQL when configured.

When `DATABASE_URL` is configured, the API creates a PostgreSQL pool and applies ordered migrations before listening. The runner records a SHA-256 checksum per migration, runs each new migration in a transaction, and fails closed if an applied file is changed. Release, approval, audit, auth, device and launch-session mutations are persisted through parameterized repositories, while the no-database mode remains available for tests and UI preview. Copy `apps/api-server/.env.example` for local configuration; production deployments must provision users, subscriptions, roles and title scopes explicitly rather than relying on demo accounts.

Publisher workflow endpoints are available for assigned titles: `POST /games/:id/releases`, `POST /releases/:id/actions`, `GET /approval-requests`, and `POST /approval-requests/:id/decide`. Uploads start as `uploaded`; submission, admin approval, publication, withdrawal, archive, and restore are explicit state transitions. Publisher publish/withdraw/archive/restore actions create approval requests, and there is deliberately no release delete endpoint.

Ren'Py discovery is intentionally bounded: the adapter accepts only known platform/default roots, checks the root itself or its immediate child folders, and returns a candidate for user confirmation. Manual paths pass through the same engine/version/fingerprint verification before they can be registered or launched.

Translation protection now has four concrete layers in the foundation: package payloads are AES-256-GCM encrypted, manifests are RSA-SHA256 signed, each launch gets a one-time artifact grant and short-lived provider token, and communication uses a randomized local Windows Named Pipe with session-token validation. The native provider checks the artifact hash/authentication tag before keeping the translation table in memory. The token hash is the only provider credential intended for persistence; no translation files are written into the game directory. Production still needs object storage, KMS-backed envelope keys, and real uploaded package artifacts instead of the development fixture table.
