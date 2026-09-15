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

The first MVP intentionally uses a local provider process at game launch. Translation payloads remain encrypted at rest and are delivered only after subscription validation. A production build must replace the development HTTP bridge with a Windows named-pipe implementation and real package delivery credentials.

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
POST /launch-sessions/:id/close
GET  /catalog/taxonomy
GET  /games/:id/sources
POST /games/:id/sources
POST /bug-reports
GET  /notifications
GET  /chat/spaces
```

`POST /launch-sessions` requires a valid access token and the device returned by login. It verifies the account status, subscription tier, device binding, game version, and latest published compatible release before creating a short-lived launch session. An uncovered version returns `translation_unavailable`; it never falls back to a nearby translation. The current implementation uses an in-memory repository for development, while migrations `001_release_workflow.sql` and `002_auth_device_launch.sql` define the PostgreSQL persistence contract.

Catalog taxonomy, approved sources, structured bug reports, title-routed notifications, and role-filtered chat spaces are server-owned. Publisher source proposals remain pending until an admin approves them. A report keeps the exact game version and optional release ID; it is routed to assigned translation staff without exposing private account or device data.

When `DATABASE_URL` is configured, the API creates a PostgreSQL pool and applies ordered migrations before listening. The runner records a SHA-256 checksum per migration, runs each new migration in a transaction, and fails closed if an applied file is changed. Copy `apps/api-server/.env.example` for local configuration; the no-database mode remains available for tests and UI preview.

Publisher workflow endpoints are available for assigned titles: `POST /games/:id/releases`, `POST /releases/:id/actions`, `GET /approval-requests`, and `POST /approval-requests/:id/decide`. Uploads start as `uploaded`; submission, admin approval, publication, withdrawal, archive, and restore are explicit state transitions. Publisher publish/withdraw/archive/restore actions create approval requests, and there is deliberately no release delete endpoint.

Ren'Py discovery is intentionally bounded: the adapter accepts only known platform/default roots, checks the root itself or its immediate child folders, and returns a candidate for user confirmation. Manual paths pass through the same engine/version/fingerprint verification before they can be registered or launched.

Translation protection now has three concrete layers in the foundation: package payloads are AES-256-GCM encrypted, manifests are RSA-SHA256 signed, and every launch receives a short-lived provider token that is passed through a randomized local Windows Named Pipe. The token hash is the only provider credential intended for persistence; no translation files are written into the game directory.
