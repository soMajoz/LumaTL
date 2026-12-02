# LumaTL context handoff

## Current checkpoint

Date: 2026-10-26

Repository: `git@github.com:soMajoz/LumaTL.git`

Worktree: `E:\LumaTranslate`

Branch: `main`

`main` now contains the production-foundation line through commit
`99751b5` and is ahead of `origin/main` by 84 commits. The pre-integration
uncommitted work is preserved in `codex/pre-production-main-backup` and the
stash entry `codex: preserve main work before production foundation integration`.

### 2026-10-26 staging and first-release checkpoint

- The public endpoints remain a temporary staging/preview, not an accepted
  production launch. The active Docker Compose project is `lumatl`; PostgreSQL
  and encrypted artifacts remain on the existing persistent staging volumes.
- The API and redesigned admin panel were deployed selectively. The latest
  follow-up rebuilt only the admin container to hide approve/publish controls
  from the creator of a release. API, website, Caddy, and PostgreSQL were not
  recreated in that follow-up; all active services are healthy and `/ready`
  reports persistent database readiness.
- The first package is `the-fixer-753-ru-03637-1`, game version `7.5.3`,
  translation version `0.3.6.37-ru.1`, with 36,047 checked records. The stored
  artifact is encrypted and its manifest signature has been verified. No
  original game files were uploaded or modified.
- Release `release-8a89e072-b714-4726-998c-e005acd3029e` was approved by the
  separate admin account and published on staging; the The Fixer catalog card
  is also published. The creator remains unable to approve or publish its own
  release. The first supplied account has the minimum `admin` role; the second
  remains an ordinary customer. The API denied same-publisher approval with
  HTTP 403. The temporary publisher test account is disabled and its game
  scope revoked. Live verification on October 26 returned HTTP 200 for
  `/catalog` (The Fixer status `published`), exact-version selection for game
  `7.5.3` (release `0.3.6.37-ru.1`, status `published`), and `/ready`
  (`database: ready`).
- The targeted release workflow, The Fixer catalog-card, and admin-access tests
  were rerun on October 26: 4 files and 11 tests passed.
- Live user rows now come from PostgreSQL. The users page confirms the first
  supplied account has `admin` plus `customer`, while the second has only
  `customer` and login remains allowed. The latest real Ren'Py integration
  rerun did not confirm heartbeat; do not report that check as successful.
  Native UI QA against the clean game copy remains pending owner confirmation.

Cloud.ru staging VM status:

- VM `lumatl-prod` is running Ubuntu 22.04.5 with 2 vCPU, 4 GiB RAM, 30 GiB SSD,
  private address `10.0.0.5`, and public address `176.108.246.222`.
- The current SSH ingress rule is TCP/22 from the owner's current non-VPN
  address `95.25.94.170/32`; it must be updated when the dynamic address changes
  and removed after deployment work is complete.
- Docker Engine and Compose are installed on the VM.
- PostgreSQL 16 and the production API are running through
  `docker-compose.staging.yml`; `/health` and `/ready` both pass with
  persistent database readiness.
- This VM staging path uses the API's encrypted local artifact repository to
  avoid an unnecessary second storage service. External S3-compatible storage
  and KMS remain required for production sign-off.

## Domain, DNS, and public-site checkpoint

- The registered domain is `lumatl.ru`; authoritative DNS remains at Beget
  (`ns1/ns2.beget.com`, `.pro`, and `.ru`).
- Beget DNS is now switched to the Cloud.ru VM. The authoritative Beget
  servers and public resolvers return `176.108.246.222` for the root,
  `www`, `api`, and `admin` A records. The existing MX and SPF records were
  preserved. `www` uses an A record rather than the initially planned CNAME,
  because its existing MX/TXT records were intentionally left intact.
- The `no-reply@lumatl.ru` mailbox exists. Production SMTP is configured for
  Beget TLS on `smtp.beget.com:465`; a TLS connection and SMTP authentication
  succeeded without sending a message. Never record or print its password.
- Agreed public hostnames:
  - `lumatl.ru` and `www.lumatl.ru` — public website;
  - `api.lumatl.ru` — API;
  - `admin.lumatl.ru` — admin panel.
- Agreed first public release: Russian website plus customer cabinet and open
  registration with email verification. Payment and real tariff prices are
  deferred; Free/VIP/Premium remain visible without fabricated prices.
- The website now has Russian landing/auth/customer-cabinet flows, open
  registration, email verification, password reset/change, device
  revocation, and no-price Free/VIP/Premium presentation. Account bearer
  tokens stay in HttpOnly same-origin cookies behind Next route handlers.
- The API now has public registration/security routes, migration 016, hashed
  one-time verification/reset tokens, TTLs, generic duplicate/unknown
  responses, per-address delivery limits, audit events, auth-version session
  invalidation, SMTP delivery, `/me/cabinet`, and staff-device revocation.
- The admin panel now uses a same-origin HttpOnly-cookie proxy, checks staff
  roles at login, and has Russian operator-facing labels.
- Checked-in production plumbing includes `Caddyfile`,
  `docker-compose.production.yml`, website/admin Dockerfiles, and
  `docs/operations/production.env.example`. Caddy is the only public edge;
  API/PostgreSQL remain internal/loopback-only and `/metrics` is not proxied
  publicly.
- On September 27, 2026, the source tree was staged on the Cloud.ru VM at
  `/opt/lumatl-publish-20260927` without `.env`, keys, or credentials.
  Compose config validation, Caddy validation, and remote API/website/admin
  image builds passed. The existing `lumatl` project was then recreated in
  private QA mode using the persistent PostgreSQL/artifact volumes: API,
  website, admin, and PostgreSQL are healthy; API/PostgreSQL remain
  loopback-only, Caddy is not running, registration returns 404, and the
  Russian website/admin pages return 200 from inside their containers.
  Migration 016 is applied, verification/reset tables exist, there are no
  duplicate case-insensitive user emails, and the pre-deploy API image is
  tagged `lumatl-api:pre-publish-20260927` for rollback.
- On September 27, 2026, the public-edge Compose profile was enabled from
  `/opt/lumatl-publish-20260927` using a mode-600, untracked `.env.production`
  copied from the existing staging environment and completed with SMTP/ACME
  settings. The running `lumatl` project is healthy, including Caddy. Let's
  Encrypt certificates were obtained for all four public hostnames.
  `lumatl.ru`, `www.lumatl.ru`, and `admin.lumatl.ru` return HTTPS 200;
  `api.lumatl.ru/health` and `/ready` return 200, and public `/metrics`
  returns 404. PostgreSQL and the API remain bound to loopback on the VM.
  An empty registration request returns the expected validation error; a
  real verification-email delivery/customer registration have been exercised
  by the owner. The owner also completed the super-admin bootstrap for
  `admin@lumatl.ru` and successfully signed in at `https://admin.lumatl.ru`.
  No administrator password is recorded here.
- The owner has explicitly clarified that this is **not a product launch or
  production sign-off**. Treat the live public endpoints as a temporary
  preview/staging environment while the visual design, launcher, and first
  end-to-end translation scenario are unfinished. Public registration is
  currently enabled; it has not been disabled.
- Customer password recovery was confusing during owner QA and remains
  unresolved from the user's perspective. Sanitized API request logs showed
  two reset confirmations accepted (HTTP 200); after the second, login returned
  401 and later attempts were rate-limited (429); replaying that reset token
  returned 400 as expected for a one-time token. Do not infer or record any
  password. Re-test recovery later with the owner using a password manager and
  allow the login rate-limit window to expire before retrying.
- The owner has bootstrapped and successfully signed into the super-admin
  account. Keep the temporary Cloud.ru SSH ingress in place for now; the owner
  has explicitly deferred removing it and production hardening until product
  QA is substantially further along.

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

- Ordered PostgreSQL migrations `001` through `015`, checksum validation, transactional migration runner.
- Users, roles, subscriptions, devices, refresh-token hashes, launch sessions, installations, launch journal.
- Roles: `customer`, `translator`, `publisher`, `reviewer`, `moderator`, `admin`, `super_admin`.
- Role-specific title scopes: translator/publisher/reviewer rights are kept separately.
- Publisher release lifecycle:
  `uploaded -> validating -> pending_review -> approved -> published`.
- Approval requests for publish, withdraw, archive, and restore.
- Archive snapshots and super-admin-only purge with audit event.
- Dynamic catalog games/categories, persistent title author/description metadata, and server-driven adapter metadata.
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
- Prometheus/Alertmanager starter deployment configs at `docs/operations/prometheus.yml` and `docs/operations/alertmanager.yml`; `/metrics` accepts both the legacy header token and standard bearer-token scrape authentication.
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
- Title author/description metadata editor with protected API persistence.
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
PATCH /admin/games/:id/metadata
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

Latest local verification (September 27, 2026):

- `pnpm test`: 35 test files, 189 tests passed, including public
  registration/email-verification/password-reset/cabinet/device-revocation
  coverage.
- Current post-checkpoint target includes strict API/shared input validation, exact-installation launch enforcement, translator source proposals, multi-category catalog hydration, persistent title author/description metadata, explicit launcher candidate confirmation, provider URL/path hardening, uncovered-version staging smoke, and staging smoke installation registration.
- `pnpm typecheck`: passed.
- `pnpm build`: API, admin panel, website, desktop, package-builder,
  staging-smoke, and Ren'Py inspector passed.
- `cargo fmt --manifest-path apps/desktop-loader/src-tauri/Cargo.toml -- --check`: passed.
- `cargo test --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`: passed.
- `cargo check --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`: passed.
- Native launcher tests: 20 passed, one ignored, including verified Windows
  process launch/cleanup, delayed process-exit detection, heartbeat lease
  failure injection with process reaping, regular-file identity markers,
  Named Pipe handshake/reconnect, idle-client shutdown, recursive
  protocol-frame zeroization, known-installation and Steam-root discovery plus
  provider URL/path validation.
- Remote private QA on September 27, 2026 passed API `/health` and `/ready`,
  disabled-registration behavior, same-origin admin CSRF rejection, staff
  proxy invalid-login handling, Russian website/admin container responses,
  migration-016 schema checks, and Caddyfile validation. Public DNS and
  public-edge profile remain disabled.
- Compose production overlay config validation and remote Docker builds for
  API, website, and admin passed on September 27, 2026. The public-edge
  profile was not started because DNS, mailbox/SMTP, and ACME contact remain
  user-sensitive deployment gates.
- `git diff --check`: passed at the last clean checkpoint.
- Current uncommitted hardening also passes `git diff --check`, desktop Vite build, staging-smoke TypeScript build, TypeScript typecheck, Rust formatting, and 17 native Rust tests.
- The authorized local copies of The Fixer (`0.3.6.34`) and Corrupted Kingdoms (`0.22.1`) pass the native verifier and exact-version checks without launching either game; their copied files remain under the ignored `work/real-game-fixtures` directory.
- The desktop UI now exposes the opt-in hidden game-window setting and the loader catalog is ready for the final visual/UI check. No real game process has been started in this environment.
- On September 18, 2026, local browser QA covered the loader sign-in,
  authenticated catalog, catalog browse, game-detail dialog, desktop and
  mobile preview surfaces, and accessible names for search/filter/chat inputs.
  The loader received explicit labels for catalog filters and chat composition;
  production visual/localization sign-off remains open.
- On September 18, 2026, a local Docker backup/restore drill passed:
  PostgreSQL `pg_dump/pg_restore` restored a probe record into a fresh
  database, and a MinIO artifact object was copied out and restored byte-for-
  byte. This is local evidence only; production backup retention and
  object-version restore remain external gates.
- The authorized real-game fixtures are available through the ignored
  junction `E:\LumaTranslate\work\real-game-fixtures`:
  `TheFixer-0.3.6.34-pc` and `CorruptedKingdoms-0.22.1-pc_Rus`. The ignored
  native verifier test was rerun against both copies on September 18, 2026
  and passed. A bounded 8-second process smoke also started and stopped both
  Windows executables successfully; no game files were modified.
- The staging-smoke harness was exercised against a compiled local API on September 17, 2026: health/readiness, login/refresh, exact-version selection, installation registration, one-time provider grant, replay rejection, terminal provider-token revocation, protected metrics, and request correlation all passed.
- The uncommitted catalog metadata hardening is now complete: migration 015, shared/API contracts, PostgreSQL hydration and writes, admin metadata editing, loader search/detail rendering, and malformed-input coverage all pass.
- On September 18, 2026, the current worktree was rebuilt in a fresh local Docker Compose project. PostgreSQL applied migrations 001-015 including `author` and `description`, the catalog/release was provisioned through the admin/publisher APIs, and the updated staging smoke passed persistent readiness, login/refresh, exact-version release selection, explicit rejection of uncovered version `2`, installation registration, provider-grant replay rejection, terminal token revocation, protected metrics, and request correlation.
- On September 18, 2026, the monitoring contract was extended with bearer-token Prometheus scraping and starter Prometheus/Alertmanager deployment configs; focused API, metrics, typecheck, and staging-smoke builds passed.
- The clean QA VM `LumaTL-ClientQA` was rebuilt on September 19, 2026 at `D:\LumaTL-VM\LumaTL-ClientQA`: the previous VM/VHDX was removed, Windows 11 Pro was reapplied from the local Business x64 ISO, and a fresh Gen2 VHDX was created. Hyper-V startup memory is now 4 GB with dynamic memory from 2–6 GB because the host could not allocate 8 GB.
- The rebuilt VM is registered and running; its firmware boot order was corrected to VHDX first, then DVD, then network. The final guest-screen inspection was interrupted by the user's physical Escape key before login/OOBE QA completed.
- Added a manual Windows GitHub Actions staging-smoke workflow and an API `/ready` Compose healthcheck; these are executable deployment plumbing, not live staging evidence.
- Staging smoke now forwards the authoritative adapter release digest required by production launch negotiation.
- On September 17, 2026, the Tauri release packaging pipeline also produced Windows `.exe`, MSI, and NSIS bundles with a test-only environment value; release builds still require the real update public key and adapter digest, while paid Authenticode is intentionally not required.
- Launch-session close is now device-bound; cross-device close regression coverage passes alongside provider-token revocation coverage.
- Launch-session provider grants do not persist an unissued token, recover only stale claims with no provider token, and roll back token/claim state atomically on a failed finalization.
- On September 17, 2026, local Docker Desktop staging was brought up after enabling WSL 2 and Virtual Machine Platform. PostgreSQL 16, MinIO, and the production API container reached healthy/readiness state.
- The local staging smoke caught and fixed two persistent-environment defects: the authoritative subscription query now selects `tier`, and local MinIO no longer receives an incompatible server-side SSE header when application-level AES-GCM key wrapping is configured.
- Local staging catalog/release data was exercised end-to-end: a publisher created and uploaded an encrypted exact-version release, submitted it for review, and a separate super-admin approved and published it. The staging smoke then passed health/readiness, login/refresh, exact-version selection, installation registration, one-time provider grant, replay rejection, terminal provider-token revocation, protected metrics, and request correlation.
- Latest full workspace verification completed on September 18, 2026: 34 Vitest files/184 tests, typecheck, all workspace builds, `git diff --check`, Rust fmt/check, and 17 native Rust tests passed (one authorized-real-copy test is ignored by default and passes when explicitly enabled).
- Reverification on September 25, 2026 against the current uncommitted worktree passed: `pnpm test` (34 files/184 tests), `pnpm typecheck`, `pnpm build`, `cargo fmt --manifest-path apps/desktop-loader/src-tauri/Cargo.toml -- --check`, `cargo test --manifest-path apps/desktop-loader/src-tauri/Cargo.toml` (17 passed, one ignored), `cargo check --manifest-path apps/desktop-loader/src-tauri/Cargo.toml`, and `git diff --check`.
- After adding updater-policy tests, verification on September 25, 2026 passed again: `pnpm test` (34 files/184 tests), `pnpm typecheck`, `pnpm build`, Rust formatting, `cargo test` (20 passed, one ignored), `cargo check`, and a release-mode run of the six updater tests.
- Tauri release packaging was rerun after the latest native changes and again produced the Windows executable, MSI, and NSIS bundles using only a test-only public-key environment value. Unsigned/local-self-signed installer QA is the supported budget-conscious path.
- On September 18, 2026, local Docker staging completed an end-to-end persistent smoke:
  PostgreSQL 16, MinIO, and the production API container reached healthy
  state; a bootstrap super-admin created a staging title and publisher,
  uploaded a signed exact-version encrypted artifact, independent approval
  published it, and `@lumatl/staging-smoke` passed health/readiness,
  login/refresh, exact-version selection, installation registration,
  one-time provider grant, replay rejection, terminal provider-token
  revocation, protected metrics, and request correlation. Local staging used
  application-level AES-GCM key wrapping; no external KMS was involved.
- On September 25, 2026, the owner reported a separate Windows 11 VM named
  `LumaTL` at `D:\LumaVM\LumaTL`. Its Hyper-V config, base VHDX, and
  differencing disk are present there. After the owner started it, the host
  `vmwp.exe` process and changing VM runtime-state files confirmed that the VM
  is running. Hyper-V management and VMConnect still return access denied to
  the agent session, so guest readiness has not been verified and no guest
  files or VM disks were modified. The older `LumaTL-ClientQA` folder remains
  untouched.
- On September 25, 2026, current sources produced fresh unsigned local-QA MSI
  and NSIS installers. This was a packaging smoke only: the build used a
  process-local ephemeral update public key and the bootstrap file digest as
  a test adapter pin, not production signing material or a signed adapter
  release. The installers were not installed because the VM console is
  blocked by Hyper-V authorization.
- Signed-updater manifest regression coverage now also checks unsupported
  channels and installer types, minimum/newer-version policy, and the
  debug-only loopback HTTP exception.
- The Windows quality workflow now runs
  `tools/windows-installer-smoke.ps1`, which builds fresh unsigned MSI and
  NSIS QA installers with ephemeral test metadata and reports their hashes and
  Authenticode status without installing them.
- The installer smoke script was executed locally on September 25, 2026 and
  successfully generated both bundles. Both were correctly reported as
  `NotSigned`; this is expected for the local QA build.
- On September 25, 2026, the owner copied the QA MSI into the running
  `LumaTL` Windows 11 VM using PowerShell Direct. The guest SHA-256 matched
  the host artifact (`9F1BE9B94AAF913E2B23678B83E83190CF6863F97827310096E804157D6A14B4`),
  and the guest uninstall registry reported `LumaTL Loader` version `0.1.0`
  installed at `C:\Program Files\LumaTL Loader\`. The install command's
  returned `ExitCode` field was blank, so the registry evidence confirms
  installation.
- On September 25, 2026, the owner confirmed the installed LumaTL Loader
  opens successfully in the Windows 11 `LumaTL` VM. This verifies basic
  install-and-launch only; authenticated catalog, update, and real-game QA
  remain open.

The repository has a Windows CI workflow at `.github/workflows/quality.yml`.

The staging smoke runner compiles as part of the workspace build and intentionally refuses to run without explicit `LUMATL_STAGING_*` variables.

The staging Compose stack is executable locally with Docker Desktop and
PostgreSQL. The lightweight VM/local path uses the API's encrypted local
artifact repository; external PostgreSQL/S3/KMS staging is still required for
production sign-off.

Compiled API process smoke was executed locally after the runtime package and migration-path fixes: `node apps/api-server/dist/apps/api-server/src/server.js` answered `/health` and `/ready` on a development port. This is not production PostgreSQL readiness evidence.

## Product readiness and remaining work

The website's current visual design is not acceptable to the owner and needs
a deliberate redesign before it can be considered customer-ready. Registration
and some account flows work, but this does not count as visual, responsive, or
accessibility sign-off.

The launcher has only passed basic install-and-open QA in the owner's Windows
11 VM. The full customer path has not yet been verified against a first
published translation and a real Ren'Py game process. Existing unit tests,
native verifier tests, local API/staging smoke, and game-process smoke against
authorized local copies are useful evidence, but do not prove this missing
product vertical slice.

Recommended priority:

1. Visually audit the current `https://lumatl.ru` experience at desktop and
   mobile widths; redesign the public site in the existing app, then run
   browser interaction, responsive, and accessibility checks. Preserve Russian
   localization and no-price/no-checkout policy.
2. Build a controlled first Ren'Py vertical slice: a clearly owned/authorized
   test game and first translation fixture; produce the exact-version
   encrypted/signed artifact with `tools/package-builder`; publish/approve it
   through the existing API/admin flow; then exercise login, installation
   verification, exact-version selection, provider grant, actual game launch,
   and cleanup on Windows.
3. Resolve customer password-reset UX with owner-assisted QA.
4. Only after product acceptance resume production work: backup/restore,
   external S3/KMS, monitoring, mail-domain policy (DKIM/DMARC), and final SSH
   ingress tightening/removal.

Runtime translation connection through the checked-in provider/bootstrap is
the product design. DLL injection, memory or executable patching, protection
bypass, and distributing original game files remain explicit non-goals.
Do not bundle or modify a third-party game without authorization.

## Deferred production gates

These are not complete and remain deferred while product validation has higher
priority:

1. External staging PostgreSQL migration/bootstrap/readiness smoke test.
2. External S3/R2/MinIO artifact upload, restart, KMS decrypt, rewrap, and restore test. Local/VM lightweight staging uses application-level AES-GCM envelope protection with encrypted local artifact storage; it does not replace the external-object-storage test.
3. Production backup retention and object-version restore drill. Local PostgreSQL backup/restore and the encrypted local artifact path still require a production retention/restore drill.
4. Clean-Windows-VM install/update QA using unsigned or locally self-signed
   installers. Paid Authenticode is intentionally out of scope; the owner has
   provided a Windows 11 VM, but guest access/readiness must be established
   before this QA can be recorded as passed.
5. Real Windows Ren'Py process test with a representative packaged game.
6. Crash/heartbeat/provider shutdown failure-injection tests on Windows.
7. Deployment monitoring and alerting for outbox, billing reconciliation, housekeeping, database, and storage.
8. Final localization and production accessibility sign-off of the loader UI. Local browser visual/accessibility QA passed.
9. Real Ren'Py process/hidden-window launch QA, if the product owner later wants to validate the actual game process rather than only the loader UI.

The current environment has Docker Desktop and `psql` is not installed. The
local Docker staging smoke above is evidence for the local Compose path only;
external PostgreSQL/S3/KMS, backup/restore, and clean-VM QA still require their
respective environments. Paid Authenticode is intentionally not a release
requirement.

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

1. Start with the public-site visual audit/redesign; do not alter live
   infrastructure as part of that UI task.
2. Then deliver the first authorized Ren'Py game + translation vertical slice
   through Windows end-to-end QA.
3. Re-test password reset with the owner.
4. Resume production hardening only after the owner accepts the product
   experience and launcher scenario.

## Continuation prompt

Continue in `E:\LumaTranslate` on branch `main`, preserving all existing
changes and never using destructive reset/checkout commands. Public DNS and
HTTPS are live on Cloud.ru at `176.108.246.222`; Caddy obtained Let's Encrypt
certificates for `lumatl.ru`, `www.lumatl.ru`, `api.lumatl.ru`, and
`admin.lumatl.ru`. Site/API/admin HTTPS and health endpoints are live, Beget
SMTP and registration email were tested by the owner, and the super-admin was
bootstrapped and successfully signed in. However, the owner says the site
design is unacceptable, the launcher has not completed a real end-to-end run
with the first published translation, and customer password recovery needs
owner-assisted retest. Treat the live service as temporary preview/staging,
not production sign-off. Do not remove SSH ingress or do backup/S3/KMS
finalization yet. Next work: redesign the Russian website, then make and run a
controlled authorized Ren'Py game + first translation vertical slice on
Windows. Preserve all existing user changes; never expose secrets or `.env`
contents; do not add payments or invented prices; exact-version matching and
the non-goals around DLL injection, patching, protection bypass, and
original-game distribution remain in force.

## Start prompt for the next chat

```text
Continue in E:\LumaTranslate on branch main. First read CONTEXT_HANDOFF.md,
README.md, and docs/operations/production-runbook.md, then inspect git status.
Preserve every existing tracked and untracked change; do not run git reset,
checkout, clean, or otherwise discard user work. Never read aloud, print,
copy, or commit credentials, keys, tokens, SMTP passwords, or any .env file.

The public site/API/admin are reachable on Cloud.ru and have valid HTTPS, and
the owner has successfully registered/logged in and bootstrapped the
super-admin. This is only a preview/staging deployment, NOT an accepted
production launch. The owner considers the website design unacceptable. Do
not remove temporary SSH ingress or start backup/S3/KMS/production
finalization. Public registration is currently enabled; do not change its
state unless explicitly asked.

Prioritize product work:
1. Audit lumatl.ru visually at desktop and mobile widths, then improve its
   Russian landing/auth/customer-cabinet experience to a polished,
   accessible, responsive standard. Use the available browser for screenshots
   and interaction QA. Keep Free/VIP/Premium labels without fabricated prices;
   do not add payment or checkout.
2. Build a controlled first end-to-end Windows vertical slice with a clearly
   owned/authorized Ren'Py test game and first translation fixture. Inspect
   the existing Tauri/Rust provider, Ren'Py adapter, package-builder, API,
   admin publishing/approval, and existing QA fixtures before changing code.
   Create an exact-version encrypted/signed artifact, publish and approve it,
   verify installation/version, obtain a provider grant, launch the game, and
   verify bootstrap/provider cleanup. Add focused regression tests and run the
   full suite. Do not distribute or alter third-party game files without
   authorization.
3. Re-test customer password recovery with the owner after login throttling
   expires; the API accepted resets, but owner login after the latest reset
   failed and hit 429. Never ask for or handle the password.

Runtime translation integration through the existing provider/bootstrap is
the intended design. DLL injection, memory/executable patching, protection
bypass, and original-game distribution remain explicit non-goals. Do not
finalize infrastructure until the owner accepts the website and launcher
vertical slice.
```
