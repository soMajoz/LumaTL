# LumaTL context handoff

## Current checkpoint

Date: 2026-09-17

Repository: `git@github.com:soMajoz/LumaTL.git`

Worktree: `E:\LumaTranslate\.worktrees\version-release-foundation`

Branch: `feature/version-release-foundation`

The branch is expected to stay synchronized with `origin/feature/version-release-foundation`.

## Product decisions

- LumaTL is a Windows-first, closed subscription launcher for translations.
- Original game files are never downloaded or distributed.
- The first supported engine is Ren'Py.
- Translations are connected at runtime and plaintext translation files are never unpacked into the game directory.
- Customer tiers are `free`, `vip`, and `premium`.
- Translation selection is automatic. The user confirms a game installation, not a translation package.
- The installed original-game version must match a published translation exactly. If only `2.1.2` and `3` exist, version `2` has no translation; version `3` receives the newest published release targeting `3`.
- Every translated launch performs a fresh online entitlement, device, installation, fingerprint, identity-rule, launcher-version, and adapter-version check.
- Publisher changes require independent approval. Publisher removal is archive/withdrawal, never ordinary physical deletion.
- DLL injection, memory patching, executable patching, protection bypass, and distributing original games are explicit non-goals.

## Stack

- pnpm workspaces
- TypeScript, React, Vite
- Tauri 2 and Rust desktop loader
- Fastify API
- Next.js website and admin panel
- PostgreSQL persistence
- S3-compatible encrypted artifact storage
- Vitest tests
- Ren'Py adapter and package-builder tools

## Implemented backend

- Ordered PostgreSQL migrations `001` through `013`, checksum validation, transactional migration runner.
- Users, roles, subscriptions, devices, refresh-token hashes, launch sessions, installations, launch journal.
- Roles: `customer`, `translator`, `publisher`, `reviewer`, `moderator`, `admin`, `super_admin`.
- Role-specific title scopes: translator/publisher/reviewer rights are kept separately.
- Publisher release lifecycle:
  `uploaded -> validating -> pending_review -> approved -> published`.
- Approval requests for publish, withdraw, archive, and restore.
- Archive snapshots and super-admin-only purge with audit event.
- Dynamic catalog games/categories and server-driven adapter metadata.
- Scoped staff catalog workspace for publisher/translator/reviewer accounts.
- Required game identity rules: expected executable names and required relative marker files.
- Game sources with publisher proposal and admin approval.
- Bug reports with exact game version/release, diagnostic consent, title-routed notifications.
- Bug report lifecycle transitions with scoped status management and an optional resolution release link.
- Four chat spaces: administration, publishers, users, moderation, with role ACL.
- Billing webhook HMAC verification and event idempotency.
- Subscription expiry reconciliation.
- Notification outbox with retryable database processing.
- `/health` liveness and `/ready` PostgreSQL readiness.
- Authenticated Prometheus-compatible `/metrics` endpoint, `x-request-id` correlation headers, and HTTP request/response counters.
- Deployable Prometheus alert rules at `docs/operations/prometheus-alerts.yml` for API availability, readiness, 5xx, pressure, launch, and provider-grant failures.
- Configurable rate limits for authentication, webhooks, reports, artifact uploads, launches, and chat writes.
- Housekeeping for expired launch sessions, auth revocations, and rate-limit windows.
- Production startup fails closed without strong secrets, PostgreSQL, verification keys, artifact storage/encryption, webhook secret, and allowed browser origins.
- Logout revokes current access session and refresh token; expired-access logout can still revoke refresh token.

## Implemented artifact protection

- AES-256-GCM encrypted translation payloads.
- RSA-SHA256 manifest signatures.
- Per-release data encryption keys.
- Local envelope wrapping or AWS KMS envelope encryption.
- S3/R2/MinIO-compatible repository with server-side AES256 or AWS KMS encryption.
- Artifact upload body/ciphertext size limits and strict canonical base64url decoding.
- KMS rewrap endpoint for existing artifact envelopes.
- One-time per-launch ephemeral re-encryption grant and short-lived provider token.
- Native-only provider grant; raw provider token is not returned through React launch-session response.
- Server temporary plaintext/DEK buffers are zeroized after re-encryption.
- File artifact writes use temporary `.part` files and atomic rename.

## Implemented desktop/runtime

- Tauri React catalog UI with dynamic categories, multi-category filters, sources, bug report form, chat view, profile and settings.
- Exact-version availability is shown after native game verification; no translation picker is shown.
- Auto-discovered candidates require an explicit review/confirmation step before native verification and registration.
- Native game discovery is bounded to previously confirmed installation paths, known/default roots, and Steam `libraryfolders.vdf` roots, with one-level inspection.
- Manual folder paths pass through the same verification.
- Native verification checks Ren'Py signals, exact version, fingerprint, title executable names and required marker files.
- Registered installation is revalidated immediately before launch.
- Windows Named Pipe provider with randomized pipe name and session-token authentication.
- Provider-only launch events and heartbeat use the one-time provider-session token, so a 15-minute browser access-token expiry does not interrupt a valid 30-minute game lease.
- Installation registration and launch revalidation are native-only; browser callers cannot submit arbitrary game paths or fingerprints.
- Named Pipe transport uses byte-mode newline framing compatible with the Ren'Py bootstrap.
- Temporary Ren'Py bootstrap is removed after game exit.
- Provider heartbeat lease; repeated failed heartbeat kills the game process.
- Provider stop signal wakes blocked pipe lifecycle and zeroizes translation map, keys, plaintext buffers, and session token.
- Native runtime reports launcher version, adapter id, and adapter version.
- Server rejects incompatible launcher/adapter versions.
- Native installation and launch identity rules are fetched from authoritative native-only API endpoints; React-provided rules are not trusted for registration or launch.
- Native provider HTTP calls fail closed to HTTPS in release builds, allow only loopback HTTP in debug, and reject path/header injection.
- Native signed launcher update flow verifies embedded RSA public key, manifest signature, HTTPS, version/minimum version, installer extension, 512 MiB maximum, and SHA-256 before starting MSI/EXE.
- Release Tauri builds fail if `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM` is missing.

## Implemented administration

- Admin panel login with refresh-token support.
- Live release, approval, bug-report, notification, archive, catalog, and partner views.
- Encrypted artifact upload form.
- `tools/package-builder` CLI that creates exact-version encrypted/signed package outputs from a translation JSON table.
- `tools/staging-smoke` explicit-environment live API smoke runner for staging PostgreSQL/S3 deployments.
- `docker-compose.staging.yml` reproducible PostgreSQL/MinIO/API staging stack.
- `docs/operations/staging.env.example` untracked staging variable template.
- Partner creation, role management, role-specific title scope management.
- Title identity-rule editor.
- Super-admin archive purge action.
- Full dynamic catalog scope controls render every loaded title instead of truncating to the first three.

## API surface

Important routes:

```text
GET  /health
GET  /ready
GET  /runtime/adapters
GET  /updates/loader

POST /auth/login
POST /auth/refresh
POST /auth/logout
GET  /me

GET  /catalog
GET  /catalog/taxonomy
GET  /games/:id
GET  /games/:id/translation
GET  /games/:id/sources
POST /games/:id/sources
POST /games/:id/installations
GET  /games/:id/identity
GET  /installations

POST /launch-sessions
GET  /launch-sessions/:id/identity
POST /launch-sessions/:id/provider-grant
POST /launch-sessions/:id/events
POST /launch-sessions/:id/close

POST /games/:id/releases
POST /releases/:id/artifact
POST /releases/:id/actions
GET  /approval-requests
POST /approval-requests/:id/decide
GET  /release-archives
POST /release-archives/:id/purge

GET  /admin/catalog
POST /admin/categories
POST /admin/games
PATCH /admin/games/:id/status
PATCH /admin/games/:id/identity
GET  /admin/users
POST /admin/users
PATCH /admin/users/:id/roles/:role
PATCH /admin/users/:id/title-scopes/:gameId
POST /admin/subscriptions/reconcile
POST /admin/artifacts/:packageId/rewrap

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
```

## Verification checkpoint

Latest local verification:

- `pnpm test`: 34 test files, 125 tests passed.
- Current post-checkpoint target includes strict API/shared input validation, exact-installation launch enforcement, translator source proposals, multi-category catalog hydration, explicit launcher candidate confirmation, provider URL/path hardening, and staging smoke installation registration.
- `pnpm typecheck`: passed.
- `pnpm build`: API, admin panel, website, desktop, package-builder, and Ren'Py inspector passed.
- `cargo fmt --manifest-path apps/desktop-loader/src-tauri/Cargo.toml -- --check`: passed.
- `cargo test --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`: passed.
- `cargo check --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`: passed.
- Native launcher tests: 9 passed, including known-installation and Steam-root discovery plus provider URL/path validation.
- `git diff --check`: passed at the last clean checkpoint.

The repository has a Windows CI workflow at `.github/workflows/quality.yml`.

The staging smoke runner compiles as part of the workspace build and intentionally refuses to run without explicit `LUMATL_STAGING_*` variables.

The staging Compose stack is an infrastructure artifact only; it has not been executed in this environment because Docker and live database tools are unavailable.

Compiled API process smoke was executed locally after the runtime package and migration-path fixes: `node apps/api-server/dist/apps/api-server/src/server.js` answered `/health` and `/ready` on a development port. This is not production PostgreSQL readiness evidence.

## Remaining production gates

These are not proven by local mock/in-memory tests:

1. Real PostgreSQL migration/bootstrap/readiness smoke test.
2. Real S3/R2/MinIO artifact upload, restart, KMS decrypt, rewrap, and restore test.
3. Backup/restore drill using PostgreSQL and object-versioned artifact storage.
4. Authenticode signing and clean-Windows-VM install/update test.
5. Real Windows Ren'Py process test with a representative packaged game.
6. Crash/heartbeat/provider shutdown failure-injection tests on Windows.
7. Deployment monitoring and alerting for outbox, billing reconciliation, housekeeping, database, and storage.
8. Visual, accessibility, and final localization QA.

The current environment does not provide Docker, `psql`, or a live PostgreSQL/S3 service. Do not claim those gates are complete without staging evidence.

Detailed operational procedures are in `docs/operations/production-runbook.md`.

The requirement evidence matrix is in `docs/operations/requirements-matrix.md`.

## Working rules

- Preserve user changes and do not use destructive git reset/checkout commands.
- Use `apply_patch` for file edits.
- Never commit private keys, tokens, or credentials.
- Keep translation payload plaintext out of game folders.
- Do not reintroduce DLL injection, memory patching, or original-game distribution.
- Use shared types/policies for cross-app contracts.
- Add a migration for persistent schema changes.
- Add tests for each security or lifecycle invariant.
- Re-run the full verification suite after material changes.

## Next working sequence

1. Verify this handoff against current git state and run full quality gates.
2. Run the staging smoke harness against real PostgreSQL/S3/KMS.
3. Run the staging smoke harness against real PostgreSQL/S3/KMS once Docker/staging access is available.
4. Complete Windows-specific E2E process QA, Authenticode signing, and deployment packaging.
5. Update this file whenever the authoritative implementation or verification count changes.

## Continuation prompt

Continue working in `E:\LumaTranslate\.worktrees\version-release-foundation` on branch `feature/version-release-foundation`. Read `CONTEXT_HANDOFF.md`, `README.md`, and `docs/operations/production-runbook.md`. Verify the current state before editing. Do not repeat already implemented PostgreSQL/S3/auth/Named Pipe/signed-update/zeroization work unless auditing or fixing a concrete defect. Keep working toward the full production end state, preserve exact-version automatic translation selection, and do not use DLL injection, memory patching, or original-game distribution.
