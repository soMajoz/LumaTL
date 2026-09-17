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

- Ordered PostgreSQL migrations `001` through `014`, checksum validation, transactional migration runner.
- Users, roles, subscriptions, devices, refresh-token hashes, launch sessions, installations, launch journal.
- Roles: `customer`, `translator`, `publisher`, `reviewer`, `moderator`, `admin`, `super_admin`.
- Role-specific title scopes: translator/publisher/reviewer rights are kept separately.
- Publisher release lifecycle:
  `uploaded -> validating -> pending_review -> approved -> published`.
- Approval requests for publish, withdraw, archive, and restore.
- Archive snapshots and super-admin-only purge with audit event.
- Dynamic catalog games/categories and server-driven adapter metadata.
- Production launch negotiation pins the adapter to a configured SHA-256 release digest reported by the native loader.
- Production launch negotiation also requires the native provider protocol version to match the authoritative adapter descriptor.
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
- Prometheus job counters and alerts now cover notification outbox, subscription reconciliation, housekeeping, and database readiness failures.
- Artifact storage reads/writes, purge, provider retrieval, and KMS rewrap failures now emit an `artifact_storage` job metric and alert.
- Missing provider artifacts are counted as storage failures as well as returning a stable 503 error.
- Configurable rate limits for authentication, webhooks, reports, artifact uploads, launches, and chat writes.
- Actor rate limits are stable across access-token refreshes by using authenticated user/device identity.
- Housekeeping for expired launch sessions, auth revocations, and rate-limit windows.
- Production startup fails closed without strong secrets, PostgreSQL, verification keys, artifact storage/encryption, webhook secret, and allowed browser origins.
- Production startup also requires a real 64-character SHA-256 digest for the signed Ren'Py adapter release; the development placeholder is not accepted.
- Production CORS configuration rejects non-loopback HTTP origins and accepts only HTTPS browser origins.
- Production CORS origins are normalized to browser Origin form, and metrics-token checks use constant-time comparison.
- IPv6 loopback origins are normalized and accepted for local staging without weakening public HTTP origin policy.
- Production startup validates both manifest and loader-update verification keys as RSA public keys instead of checking presence only.
- Production startup rejects private-key PEMs and malformed artifact master keys before creating the API service.
- Artifact repositories trim validated master-key configuration consistently before base64url decoding.
- Logout revokes current access session and refresh token; expired-access logout can still revoke refresh token.
- Persisted provider-token hashes are cleared for closed/expired sessions and for pre-claim sessions that never received an artifact.
- Revoked device bindings cannot be reactivated through a repeated login with the same fingerprint.
- Persistent login writes device identity and refresh-token state in one transaction, preserves the database-canonical device ID, and refuses to issue a refresh token when a matching device binding is revoked.
- Persistent bearer requests refresh authoritative roles and title scopes from PostgreSQL in a request-scoped pre-handler, so revoked admin/staff access is not retained in the in-memory cache until access-token expiry.

## Implemented artifact protection

- AES-256-GCM encrypted translation payloads.
- RSA-SHA256 manifest signatures.
- Per-release data encryption keys.
- Local envelope wrapping or AWS KMS envelope encryption.
- S3/R2/MinIO-compatible repository with server-side AES256 or AWS KMS encryption.
- File/S3 artifact loads reject persisted package identity mismatches, and KMS rewrap zeroizes the unwrapped DEK after use.
- Provider artifact creation zeroizes repository ciphertext/data-key buffers even when source authentication fails.
- Provider grants now validate persisted manifest identity/tier/version/signature against the authoritative release before re-encryption.
- Demo artifact seeding zeroizes buffers read while checking for already-persisted artifacts.
- Demo artifact seeding also zeroizes newly generated key/ciphertext buffers when persistence fails.
- API artifact-existence checks zeroize repository buffers instead of discarding loaded ciphertext/DEKs.
- Artifact upload body/ciphertext size limits and strict canonical base64url decoding.
- KMS rewrap endpoint for existing artifact envelopes.
- One-time per-launch ephemeral re-encryption grant and short-lived provider token.
- Native-only provider grant; raw provider token is not returned through React launch-session response.
- Provider grants use a claim-first lifecycle with exact-claim rollback, stale pre-token claim recovery, and token persistence guarded by the same claim timestamp.
- Server temporary plaintext/DEK buffers are zeroized after re-encryption.
- File artifact writes use temporary `.part` files and atomic rename.
- File/S3 artifact repositories now verify canonical ciphertext encoding, manifest size, and ciphertext SHA-256 before unwrapping any persisted data key; corrupt S3 objects are rejected before KMS decrypt.
- Artifact publishing is immutable under concurrent uploads: file storage uses atomic no-clobber creation, S3 uses conditional `If-None-Match: *`, and duplicate conflicts return a stable `artifact_already_exists` response without being counted as storage failures.
- Persistent release, approval, archive, and provider-grant routes refresh their request-scoped state from PostgreSQL before authorization or state transitions, preventing stale multi-instance release decisions.
- Persistent approval decisions update the pending request, release status, optional archive snapshot, and audit event in one transaction with conditional status checks; concurrent decisions roll back and return a stable conflict.
- Direct persistent admin release transitions use the same conditional transactional path for release status, optional archive snapshot, and audit, preventing partial archive/state changes.
- Artifact upload finalization is retry-safe across object storage and PostgreSQL: identical persisted artifacts can complete a failed DB finalization without overwrite, while conflicting ciphertext remains rejected.

## Implemented desktop/runtime

- Tauri React catalog UI with dynamic categories, multi-category filters, sources, bug report form, chat view, profile and settings.
- Exact-version availability is shown after native game verification; no translation picker is shown.
- Auto-discovered candidates require an explicit review/confirmation step before native verification and registration.
- Native game discovery is bounded to previously confirmed installation paths, known/default roots, and Steam `libraryfolders.vdf` roots, with one-level inspection.
- Manual folder paths pass through the same verification.
- Native verification checks Ren'Py signals, exact version, fingerprint, title executable names and required marker files.
- Required identity marker paths must resolve to regular files, not merely existing directories.
- Registered installation is revalidated immediately before launch.
- Windows Named Pipe provider with randomized pipe name and session-token authentication.
- Provider-only launch events and heartbeat use the one-time provider-session token, so a 15-minute browser access-token expiry does not interrupt a valid 30-minute game lease.
- Installation registration and launch revalidation are native-only; browser callers cannot submit arbitrary game paths or fingerprints.
- Named Pipe transport uses byte-mode newline framing compatible with the Ren'Py bootstrap.
- Temporary Ren'Py bootstrap is removed after game exit.
- Provider heartbeat lease; repeated failed heartbeat kills the game process.
- Native control/event/update HTTP calls use bounded timeouts, so a hung API cannot suspend heartbeat failure handling indefinitely.
- Named Pipe protocol requires an authenticated hello/ready handshake, keeps the provider alive across normal client reconnects, and only exits on explicit shutdown or provider stop.
- Provider protocol contract enforces 1 MiB frames, 64 KiB text/session fields, and 256-byte request ids across shared and native implementations.
- Named Pipe reads poll for available bytes, enforce bounded handshake/partial-frame waits, and observe provider stop while a Ren'Py client is connected but idle.
- Native lifecycle watcher fails closed when process wait errors, kills the child, and records a failed launch instead of a false clean exit.
- Native lifecycle watcher polls process exit independently from the 30-second heartbeat interval, so bootstrap/provider cleanup is not delayed after a game exits.
- Native Windows lifecycle coverage launches a verified local fixture process, verifies the temporary bootstrap, and confirms bootstrap/provider cleanup after process exit.
- Provider stop signal wakes blocked pipe lifecycle and zeroizes translation map, keys, plaintext buffers, and session token.
- Native launch watcher also stores its provider token in a zeroizing buffer through the heartbeat/event lifecycle.
- Native installation and launch commands also keep the access token in zeroizing storage through the request and watcher lifecycle.
- Native Named Pipe JSON request/response values are recursively zeroized after processing, with regression coverage for nested secret strings.
- Persistence-backed launch events refresh authoritative session state from PostgreSQL, and terminal close/journal/secret cleanup execute in one transaction.
- Launch-critical access checks validate the current user/device/subscription/revocation state against PostgreSQL when persistence is enabled.
- Login/refresh hydration also refreshes the cached password, roles, and title scopes before credential issuance, preventing stale authorization after a multi-instance admin change.
- Launch-session creation and initial journal entries are persisted atomically; provider-token persistence and `artifact_claimed` journal entry are also atomic.
- Native runtime reports launcher version, adapter id, and adapter version.
- Server rejects incompatible launcher/adapter versions.
- Native installation and launch identity rules are fetched from authoritative native-only API endpoints; React-provided rules are not trusted for registration or launch.
- Native provider HTTP calls fail closed to HTTPS in release builds, allow only loopback HTTP in debug, and reject path/header injection.
- Native signed launcher update flow verifies embedded RSA public key, manifest signature, HTTPS, version/minimum version, installer extension, 512 MiB maximum, and SHA-256 before starting MSI/EXE.
- Release Tauri builds fail if `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM` is missing.
- Native Windows launch supports an explicit privacy setting that starts the game with `CREATE_NO_WINDOW` and repeatedly hides any windows owned by the game process while it runs; the setting is opt-in and persisted by the desktop UI.
- Ren'Py version detection reads exact `config.version` values from both `game/options.rpy` and the bounded `game/script/options.rpy` layout used by the authorized real-game copies.
- The staging API allowlist accepts the Tauri `http://tauri.localhost` WebView origin while production continues to reject arbitrary non-loopback HTTP origins.

## Implemented administration

- Admin panel login with refresh-token support.
- Live release, approval, bug-report, notification, archive, catalog, and partner views.
- Encrypted artifact upload form.
- `tools/package-builder` CLI that creates exact-version encrypted/signed package outputs from a translation JSON table.
- `tools/staging-smoke` explicit-environment live API smoke runner for staging PostgreSQL/S3 deployments.
- Staging smoke validates correlation headers, protected Prometheus metrics, provider-token revocation after a terminal event, and one-time artifact replay protection.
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

- `pnpm test`: 34 test files, 176 tests passed.
- Current post-checkpoint target includes strict API/shared input validation, exact-installation launch enforcement, translator source proposals, multi-category catalog hydration, explicit launcher candidate confirmation, provider URL/path hardening, and staging smoke installation registration.
- `pnpm typecheck`: passed.
- `pnpm build`: API, admin panel, website, desktop, package-builder, and Ren'Py inspector passed.
- `cargo fmt --manifest-path apps/desktop-loader/src-tauri/Cargo.toml -- --check`: passed.
- `cargo test --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`: passed.
- `cargo check --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`: passed.
- Native launcher tests: 15 passed, including verified Windows process launch/cleanup, delayed process-exit detection, regular-file identity markers, Named Pipe handshake/reconnect, idle-client shutdown, recursive protocol-frame zeroization, known-installation and Steam-root discovery plus provider URL/path validation.
- `git diff --check`: passed at the last clean checkpoint.
- Current uncommitted hardening also passes `git diff --check`, desktop Vite build, staging-smoke TypeScript build, TypeScript typecheck, Rust formatting, and 15 native Rust tests.
- The authorized local copies of The Fixer (`0.3.6.34`) and Corrupted Kingdoms (`0.22.1`) pass the native verifier and exact-version checks without launching either game; their copied files remain under the ignored `work/real-game-fixtures` directory.
- The desktop UI now exposes the opt-in hidden game-window setting and the loader catalog is ready for the final visual/UI check. No real game process has been started in this environment.
- The staging-smoke harness was exercised against a compiled local API on September 17, 2026: health/readiness, login/refresh, exact-version selection, installation registration, one-time provider grant, replay rejection, terminal provider-token revocation, protected metrics, and request correlation all passed.
- Added a manual Windows GitHub Actions staging-smoke workflow and an API `/ready` Compose healthcheck; these are executable deployment plumbing, not live staging evidence.
- Staging smoke now forwards the authoritative adapter release digest required by production launch negotiation.
- On September 17, 2026, the Tauri release packaging pipeline also produced Windows `.exe`, MSI, and NSIS bundles with a test-only environment value; production release builds still require the real public key, Authenticode signing, and clean-VM verification.
- Launch-session close is now device-bound; cross-device close regression coverage passes alongside provider-token revocation coverage.
- Launch-session provider grants do not persist an unissued token, recover only stale claims with no provider token, and roll back token/claim state atomically on a failed finalization.
- On September 17, 2026, local Docker Desktop staging was brought up after enabling WSL 2 and Virtual Machine Platform. PostgreSQL 16, MinIO, and the production API container reached healthy/readiness state.
- The local staging smoke caught and fixed two persistent-environment defects: the authoritative subscription query now selects `tier`, and local MinIO no longer receives an incompatible server-side SSE header when application-level AES-GCM key wrapping is configured.
- Local staging catalog/release data was exercised end-to-end: a publisher created and uploaded an encrypted exact-version release, submitted it for review, and a separate super-admin approved and published it. The staging smoke then passed health/readiness, login/refresh, exact-version selection, installation registration, one-time provider grant, replay rejection, terminal provider-token revocation, protected metrics, and request correlation.
- Latest full workspace verification completed on September 17, 2026: 34 Vitest files/180 tests, typecheck, all workspace builds, `git diff --check`, Rust fmt/check, and 16 native Rust tests passed (one authorized-real-copy test is ignored by default and passes when explicitly enabled).
- Tauri release packaging was rerun after the latest native changes and again produced the Windows executable, MSI, and NSIS bundles using only a test-only public-key environment value.

The repository has a Windows CI workflow at `.github/workflows/quality.yml`.

The staging smoke runner compiles as part of the workspace build and intentionally refuses to run without explicit `LUMATL_STAGING_*` variables.

The staging Compose stack is now executable locally with Docker Desktop, PostgreSQL 16, and MinIO. External PostgreSQL/S3/KMS staging is still required for production sign-off.

Compiled API process smoke was executed locally after the runtime package and migration-path fixes: `node apps/api-server/dist/apps/api-server/src/server.js` answered `/health` and `/ready` on a development port. This is not production PostgreSQL readiness evidence.

## Remaining production gates

These are not proven by local mock/in-memory tests:

1. External staging PostgreSQL migration/bootstrap/readiness smoke test.
2. External S3/R2/MinIO artifact upload, restart, KMS decrypt, rewrap, and restore test. Local Docker PostgreSQL/MinIO upload and restart smoke is now covered; local staging uses application-level AES-GCM envelope protection because no external KMS is configured.
3. Backup/restore drill using PostgreSQL and object-versioned artifact storage.
4. Authenticode signing and clean-Windows-VM install/update test.
5. Real Windows Ren'Py process test with a representative packaged game.
6. Crash/heartbeat/provider shutdown failure-injection tests on Windows.
7. Deployment monitoring and alerting for outbox, billing reconciliation, housekeeping, database, and storage.
8. Final visual, accessibility, and localization QA of the loader UI.
9. Real Windows Ren'Py process/hidden-window launch QA, if the product owner later wants to validate the actual game process rather than only the loader UI.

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
2. Run the staging smoke harness against real PostgreSQL/S3/KMS once staging access is available.
3. Complete Windows-specific E2E process QA, Authenticode signing, and deployment packaging.
4. Complete deployment monitoring, backup/restore, visual/accessibility, and localization QA.
5. Update this file whenever the authoritative implementation or verification count changes.

## Continuation prompt

Continue working in `E:\LumaTranslate\.worktrees\version-release-foundation` on branch `feature/version-release-foundation`. Read `CONTEXT_HANDOFF.md`, `README.md`, and `docs/operations/production-runbook.md`. Verify the current state before editing. Do not repeat already implemented PostgreSQL/S3/auth/Named Pipe/signed-update/zeroization work unless auditing or fixing a concrete defect. Keep working toward the full production end state, preserve exact-version automatic translation selection, and do not use DLL injection, memory patching, or original-game distribution.
