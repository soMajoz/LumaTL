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

The MVP uses a local Windows named-pipe provider at game launch. Translation payloads are encrypted with AES-256-GCM, fetched once per launch by the native Tauri host, decrypted only in provider memory, and never written to the game folder. The launcher temporarily places only a Ren'Py bootstrap hook and removes it when the game exits.

If the launcher is interrupted, the native host removes a stale bootstrap only when its contents exactly match the checked-in LumaTL bootstrap. A foreign file with the same name is preserved and launch is blocked for review.

## Version-aware release selection

The shared domain contract selects the newest eligible `published` translation release for the verified game version. The user chooses or confirms the game installation; the user does not choose a translation package.

The demo API exposes the current resolver through:

```text
GET /games/game-aurora/translation?version=3
```

The response contains the selected release or a stable reason such as `no_compatible_release`. The resolver never substitutes a nearby version: a game detected as `2` does not receive a package targeting `2.1.2`, while a game detected as `3` receives the newest active published release targeting `3`. Release and approval state is persisted through PostgreSQL when `DATABASE_URL` is configured.

## Authenticated translated launches

The API foundation now exposes a device-bound online launch flow:

```text
POST /auth/login
POST /auth/refresh
POST /auth/logout
GET  /me
GET  /runtime/adapters
POST /billing/webhooks/:provider
GET  /updates/loader
POST /admin/subscriptions/reconcile
POST /admin/artifacts/:packageId/rewrap
POST /launch-sessions
POST /launch-sessions/:id/provider-grant   # native host only, one-time
POST /launch-sessions/:id/close
GET  /installations
POST /games/:id/installations    # native verification path only
GET  /games/:id/identity         # native verification path only
POST /launch-sessions/:id/events
GET  /launch-sessions/:id/identity # native verification path only
GET  /catalog/taxonomy
GET  /games/:id/sources
POST /games/:id/sources
POST /bug-reports
GET  /notifications
GET  /admin/bug-reports
PATCH /admin/bug-reports/:id/status
GET  /admin/notifications
GET  /chat/spaces
GET  /chat/threads
POST /chat/threads
GET  /chat/threads/:id/messages
POST /chat/threads/:id/messages
GET  /admin/users
GET  /staff/catalog
PATCH /admin/users/:id/roles/:role
PATCH /admin/users/:id/title-scopes/:gameId
PATCH /admin/games/:id/identity
GET  /release-archives
POST /release-archives/:id/purge
POST /releases/:id/artifact
```

`POST /launch-sessions` requires a valid access token and the device returned by login. It verifies the account status, subscription tier, device binding, registered installation, game version, fingerprint, and latest published compatible release before creating a short-lived launch session. An uncovered version returns `translation_unavailable`; it never falls back to a nearby translation. The response contains no provider secret. The native Tauri host makes one authenticated `provider-grant` request, atomically claims the launch artifact, receives the token/ciphertext outside the React layer, and starts the provider/game in one native command. With `DATABASE_URL`, users, roles, devices, refresh-token hashes, launch sessions, catalog, releases, support data, notifications, chats and audit records are hydrated and written through PostgreSQL.

Catalog taxonomy, approved sources, structured bug reports, title-routed notifications, and role-filtered chat spaces/threads are server-owned. Publisher source proposals remain pending until an admin approves them. A report keeps the exact game version and optional release ID; it is routed to assigned translator/publisher/reviewer accounts without exposing private account or device data. Source proposals, reports, notifications, threads and messages are hydrated and persisted through PostgreSQL when configured. Partner roles and title scopes are managed through admin routes; super-admin-only role escalation remains auditable.

When `DATABASE_URL` is configured, the API creates a PostgreSQL pool and applies ordered migrations before listening. The runner records a SHA-256 checksum per migration, runs each new migration in a transaction, and fails closed if an applied file is changed. Release, approval, audit, auth, device, installation, billing and launch-session mutations are persisted through parameterized repositories, and artifact grants use a database claim column to prevent replay after API restart. Billing webhooks verify HMAC when `LUMATL_BILLING_WEBHOOK_SECRET` is configured and deduplicate by provider event ID. Run `pnpm --filter @lumatl/api-server db:bootstrap` with `LUMATL_BOOTSTRAP_EMAIL` and `LUMATL_BOOTSTRAP_PASSWORD` to create the first super-admin. The no-database mode remains available for tests and UI preview; production deployments must provision users, subscriptions, roles and title scopes explicitly rather than relying on demo accounts.

Production startup is fail-closed: the API requires a strong non-default auth secret, PostgreSQL, manifest and loader-update verification keys, a billing webhook secret, artifact encryption/storage configuration, and `LUMATL_ALLOWED_ORIGINS`. Native Tauri requests without a browser Origin remain allowed, while browser CORS is limited to the configured origins.

`GET /health` is a liveness probe; `GET /ready` checks PostgreSQL readiness when persistence is configured. Sensitive endpoints have configurable limits for login, refresh, billing webhooks, reports, artifact uploads, launch-session creation, and chat writes. Persistent deployments store rate-limit windows in PostgreSQL; a housekeeping job expires stale launch sessions, removes only expired/revoked auth records past retention, and cleans old rate-limit windows. Release archives, translation artifacts, audit events, reports, and chat history are never removed by housekeeping.

Artifact uploads are bounded by `LUMATL_ARTIFACT_MAX_BYTES` and `LUMATL_API_BODY_LIMIT_BYTES`. Ciphertext and data keys must use canonical unpadded base64url; malformed or oversized bodies are rejected before decryption/storage.

Publisher workflow endpoints are available for assigned titles: `POST /games/:id/releases`, `POST /releases/:id/actions`, `GET /approval-requests`, and `POST /approval-requests/:id/decide`. Uploads start as `uploaded`; submission, admin approval, publication, withdrawal, archive, and restore are explicit state transitions. Publisher publish/withdraw/archive/restore actions create approval requests, and there is deliberately no release delete endpoint. Archived releases are immutable snapshots in a separate archive; only `super_admin` can purge those snapshots, while audit events remain.

Super-admin purge requires an explicit reason and removes the encrypted artifact object before removing the archive snapshot; publisher actions cannot purge or physically delete release content.

Ren'Py discovery is intentionally bounded: the adapter accepts only known platform/default roots, user Steam library roots, and previously confirmed installation paths, checks the root itself or its immediate child folders, and returns a candidate for user confirmation. Manual paths pass through the same engine/version/fingerprint verification before they can be registered or launched.

Translation protection now has four concrete layers in the foundation: package payloads are AES-256-GCM encrypted, manifests are RSA-SHA256 signed, each release data key is envelope-wrapped by a server master key or AWS KMS, and each launch gets a one-time ephemeral re-encryption grant plus short-lived provider token. Provider grants use a database claim with exact rollback and stale pre-token claim recovery; an issued provider token is never returned through the React layer. Communication uses a randomized local Windows Named Pipe with session-token validation. Installation registration and provider-grant are restricted to native requests; native launch re-verifies the game before requesting the artifact. Publishers/admins upload ciphertext + manifest + data key through a scoped API; package IDs are restricted to safe object-key names, the server validates GCM/hash/version/tier, stores ciphertext in local or S3-compatible object storage and only the wrapped key, and the native provider checks the launch artifact before keeping plaintext in memory. S3/R2/MinIO endpoints and server-side AES256/KMS encryption are configurable; billing webhook idempotency, KMS key rotation, Authenticode/code-signing policy, and deployment hardening remain release-operations work.

Authentication logout revokes the current access-session identifier and, when supplied, the refresh-token hash. Revocations are loaded from and persisted to PostgreSQL; audit history is retained.

Launcher updates are fail-closed in the native Tauri host. The release build must embed the stable RSA public key through `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM` before running the Tauri build. The native host independently verifies the signed manifest, requires HTTPS in release builds, checks the installer type/version/minimum-supported-version, downloads to a temporary `.part` file, enforces a 512 MiB limit, verifies the SHA-256 digest, and only then starts an MSI or EXE installer. The public key is never accepted from the API or React layer.

Example release build configuration:

```powershell
$env:LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM = Get-Content .\keys\lumatl-loader-update-public.pem -Raw
$env:LUMATL_RENPY_ADAPTER_RELEASE_SHA256 = (Get-FileHash .\releases\lumatl-renpy-adapter.signed.zip -Algorithm SHA256).Hash.ToLower()
pnpm --filter @lumatl/desktop-loader tauri:build
```

The private signing key must remain outside the repository and be controlled by the release pipeline.

Operational deployment, backup/restore, KMS rotation, signed launcher release, and staging smoke procedures are documented in [`docs/operations/production-runbook.md`](docs/operations/production-runbook.md). The Windows CI quality gate is defined in [`.github/workflows/quality.yml`](.github/workflows/quality.yml).

The requirement-by-requirement evidence matrix is in [`docs/operations/requirements-matrix.md`](docs/operations/requirements-matrix.md).

The live staging smoke runner is `@lumatl/staging-smoke`. Set `LUMATL_STAGING_API_URL`, `LUMATL_STAGING_EMAIL`, `LUMATL_STAGING_PASSWORD`, `LUMATL_STAGING_GAME_ID`, `LUMATL_STAGING_GAME_VERSION`, and `LUMATL_STAGING_METRICS_TOKEN` (the same value as the API's `LUMATL_METRICS_TOKEN`), then run `pnpm --filter @lumatl/staging-smoke build` followed by `pnpm --filter @lumatl/staging-smoke smoke`.

`docker-compose.staging.yml` provisions PostgreSQL, MinIO, bucket bootstrap, and the API container for a reproducible staging environment. Provide its required variables through a local untracked `.env.staging` file and run `docker compose --env-file .env.staging -f docker-compose.staging.yml up --build`.

The API production image builds the shared-types package before starting, listens on `LUMATL_HOST` (the Compose profile uses `0.0.0.0`), applies migrations on startup, and keeps the required secrets in environment/secret-manager configuration rather than in the image.

Copy `docs/operations/staging.env.example` to `.env.staging` and replace every placeholder before starting Compose.

The API and desktop development commands also build shared-types automatically before starting, so a fresh checkout does not depend on generated files already existing.

Publishers can prepare a version-specific encrypted package with the package builder:

```powershell
pnpm --filter @lumatl/package-builder build
pnpm --filter @lumatl/package-builder package -- `
  --translations .\translations\aurora.json `
  --private-key .\secrets\lumatl-release-private.pem `
  --output .\out\aurora-v3 `
  --package-id aurora-v3-2 `
  --game-id game-aurora `
  --game-version 3 `
  --translation-version 2.0.0 `
  --tier vip `
  --language ru
```

The generated `manifest.json`, `ciphertext.base64url` and `data-key.base64url` are uploaded to the matching release; the data-key is sensitive and must be deleted from the working directory after a successful upload.
