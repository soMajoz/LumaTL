# LumaTL: context handoff

## Product

LumaTL ("light for translated stories") is a Windows-first, closed subscription loader for translations of Ren'Py games, visual novels and doujinshi.

Fixed decisions:

- Brand: `LumaTL`.
- Plans: `Free`, `VIP`, `Premium`, ordered Free < VIP < Premium.
- First engine: Ren'Py only.
- Loader never downloads original game files.
- MVP should connect translation during game launch and avoid unpacking translation files into the game folder.
- Runtime strategy: local memory/runtime provider.
- Current bridge: Windows Named Pipe provider with a native-only provider grant.
- Remaining runtime work: signed update installation, zeroization and end-to-end Ren'Py process QA.
- Visual language: premium private catalog, dark ink background, pale text, luminous cyan, warm gold, restrained coral, moon/orbit/glyph associations.
- First loader screen after login: library/catalog.

## Workspace

Current project path:

`E:\LumaTranslate`

The old path `C:\Users\gagar\OneDrive\Рабочий стол\TranslateManager` was not found after Windows reinstall. The project was recreated in the current workspace.

## Stack

- pnpm workspaces
- TypeScript
- React + Vite + Tauri 2 + Rust desktop loader
- Next.js website
- Next.js admin panel
- Fastify API server
- Vitest tests
- Planned production services: PostgreSQL, S3-compatible storage, Stripe-compatible billing abstraction

Environment verified after reinstall:

- Node `v24.18.1`
- pnpm `9.15.4`
- Rust `1.96.0`
- Cargo `1.96.0`
- Tauri CLI `2.x`

## Project areas

- `apps/desktop-loader`: catalog UI, filters, installed/update states, game detail modal, profile, settings, Tauri shell.
- `apps/web-site`: LumaTL public page, catalog preview and Free/VIP/Premium plans.
- `apps/admin-panel`: package/release dashboard with Draft, Internal test and Published states.
- `apps/api-server`: Fastify demo API and catalog domain data.
- `packages/shared-types`: tiers, package manifest, encrypted payload types, access rules and validation.
- `packages/shared-ui`: brand constants and color tokens.
- `packages/renpy-adapter`: Ren'Py folder detection and launch plan.
- `packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy`: runtime translation hook.
- `tools/package-builder`: manifest signing, file hashing and manifest writing.
- `tools/renpy-inspector`: CLI for inspecting a Ren'Py folder.
- `tests`: access rules, manifest validation and Ren'Py adapter tests.
- `assets/brand/lumatl-logo.svg`: LumaTL logo.
- `outputs`: earlier desktop/mobile visual previews.

## Current implementation

Shared manifest validation checks package id, game id, engine, signature, tier, install strategy, required game version, encrypted payload hash and safe relative file paths.

The Ren'Py adapter checks `game/`, `.rpa`, `.rpy`, `.rpyc`, `.py` and executable signals. Its launch plan sets `RENPY_LANGUAGE`, `RENPY_SEARCHPATH`, `LUMATL_PIPE_NAME` and `LUMATL_MEMORY_PROVIDER`. It returns `translationFileOperations: []` to preserve the no-unpack strategy.

The API currently has demo and foundation endpoints:

```text
GET  /health
GET  /runtime/adapters
POST /billing/webhooks/:provider
POST /admin/subscriptions/reconcile
POST /admin/artifacts/:packageId/rewrap
POST /auth/login
POST /auth/refresh
GET  /me
GET  /catalog
GET  /games/:id
GET  /updates/loader
POST /launch-sessions
POST /launch-sessions/:id/provider-grant
POST /launch-sessions/:id/close
GET  /installations
POST /games/:id/installations
POST /launch-sessions/:id/events
POST /releases/:id/artifact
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
GET  /admin/users
PATCH /admin/users/:id/roles/:role
PATCH /admin/users/:id/title-scopes/:gameId
GET  /release-archives
POST /release-archives/:id/purge
POST /releases/:id/artifact
```

The shared domain layer contains a deterministic release resolver and the demo API exposes `GET /games/:id/translation?version=...`. It selects the newest active published release for the exact detected game version, ignores draft/archived/withdrawn releases and releases above the user's tier, and never substitutes a nearby version. `POST /auth/login` uses scrypt password verification, issues signed short-lived access/refresh tokens, and binds the session to a device fingerprint. `POST /launch-sessions` performs the online entitlement/device/version check on every translated launch and creates a short-lived launch session. No-database tests use in-memory fixtures; PostgreSQL migrations `001_release_workflow.sql` through `010_notification_outbox.sql` define persistent users, roles, releases, approvals, devices, subscriptions, refresh tokens, installations, launch journal, billing events, launch sessions, sources, bug reports, notifications/outbox, chat records, catalog metadata, archives, artifact claim state, engine adapters, and staff title scopes.

The API uses demo data only when no database is configured. It has a PostgreSQL pool factory, checksum-protected transactional migration runner, normalized release/auth/support/catalog repositories and audit repository. With `DATABASE_URL`, migrations run before the server starts, users/roles/scopes/devices/refresh hashes/installations/launch journal, releases/approvals, billing events, sources/bug reports/notifications/outbox, catalog metadata and chat threads/messages are loaded from PostgreSQL, and their mutations use parameterized repository writes; provider grants are atomically claimed in PostgreSQL. Staff title scopes support translator/publisher/reviewer roles, and admin endpoints manage role/scope changes with audit events. The release workflow supports title-scoped uploads, artifact validation, review, publication, withdrawal, archive browsing and super-admin purge. Publisher publication/destructive operations become `ApprovalRequest` records; there is no physical release delete endpoint. Artifact storage supports persistent local and S3-compatible AWS/R2/MinIO backends with AES256 or aws:kms server-side encryption; when an AWS KMS key ID is configured, DEK envelopes use KMS Encrypt/Decrypt with package-id encryption context. Billing webhooks are HMAC-validated when configured and idempotent by provider event ID.

The package builder has RSA-SHA256 manifest signing/verification, SHA-256 file hashing, AES-256-GCM payload encryption/decryption and DEK envelope wrapping helpers. Publishers/admins can upload a scoped manifest/ciphertext/data-key release artifact; API validation checks game/version/tier, manifest paths/signature when configured, ciphertext size/hash and GCM authentication, then stores ciphertext plus wrapped DEK. The Ren'Py bootstrap speaks the versioned authenticated newline JSON protocol over a Windows Named Pipe. The Tauri shell makes the one-time provider-grant request, receives per-launch ephemeral ciphertext/key outside React, validates/decrypts in memory, starts the provider, injects a temporary bootstrap into `game/`, launches the verified executable, records native lifecycle events, and removes the bootstrap after exit.

## Verification

Last test run:

```text
Test Files  25 passed (25)
Tests       83 passed (83)
```

Successful builds: desktop Vite, Tauri release, website, admin panel, API TypeScript, Ren'Py inspector and package-builder.

Tauri artifacts:

- `apps/desktop-loader/src-tauri/target/release/lumatl-loader.exe`
- `apps/desktop-loader/src-tauri/target/release/bundle/msi/LumaTL Loader_0.1.0_x64_en-US.msi`
- `apps/desktop-loader/src-tauri/target/release/bundle/nsis/LumaTL Loader_0.1.0_x64-setup.exe`

## Commands

```powershell
pnpm install
pnpm test
pnpm --filter @lumatl/desktop-loader dev
pnpm --filter @lumatl/web-site dev
pnpm --filter @lumatl/admin-panel dev
pnpm --filter @lumatl/api-server dev
pnpm --filter @lumatl/desktop-loader tauri:build
```

## Rules for future work

- Do not return to unpacking translations into the game folder as the primary strategy.
- Do not distribute original game files through LumaTL.
- Do not treat the demo API as production-ready.
- Do not commit private keys or tokens.
- Validate signature, game id, engine, required game version, tier and safe paths before granting access.
- Do not delete user changes without explicit instruction.

## Next priorities

1. Replace the remaining no-database fallback path in deployed environments with provisioned PostgreSQL and add token revocation/device limits.
2. Add KMS key rotation migration/reporting for existing S3 envelopes.
3. Add signed launcher/adapter update installation.
4. Add more platform discovery providers beyond bounded default roots.
5. Add billing provider reconciliation jobs and entitlement audit reporting.
6. Expand admin upload UI with progress, manifest signature tooling and validation details.
7. Add provider lease/heartbeat, zeroization/cleanup and full game-process launch tests.
8. Run visual QA at desktop 1366x768/1920x1080 and mobile widths.

Ren'Py discovery foundation is implemented in `packages/renpy-adapter`: bounded one-level candidate discovery, version marker detection, stable folder fingerprinting, explicit manual-path verification and title identity rules. A checked-in fixture covers version/executable/required-file acceptance and mismatch. The Tauri shell exposes discovery, confirmation and native translated launch; full real-game process QA remains.

## Prompt for the next chat

```text
Продолжай разработку LumaTL в каталоге
E:\LumaTranslate.

LumaTL — Windows-first закрытый подписочный loader переводов для Ren'Py. Он не скачивает оригинальные игры и не должен распаковывать перевод в папку игры. Доступы: Free, VIP, Premium. Первый экран desktop-loader — каталог. Стек: pnpm workspace, React/Vite/Tauri 2/Rust, Next.js website/admin, Fastify API, shared-types, shared-ui, Ren'Py adapter, package-builder и renpy-inspector.

Проект находится в рабочей ветке `feature/version-release-foundation`. Сначала прочитай `CONTEXT_HANDOFF.md` и `README.md`, затем запусти `pnpm test`; текущая проверка ожидает 25 test files / 83 tests. PostgreSQL repositories, dynamic catalog, partner scopes, archive/purge, S3-compatible artifact repository с KMS envelope, billing webhook idempotency/expiry reconciliation, Windows Named Pipe provider, native-only ephemeral grants, installation registration, launch journal, outbox уведомлений, heartbeat lease enforcement и checked-in Ren'Py fixture уже реализованы в foundation. Следующие production-задачи — signed update installation, zeroization и полноценный real-game process QA. Не возвращайся к HTTP bridge и распаковке plaintext в game folder.

Перед изменениями предложи короткий технический план, затем реализуй и проверь тестами. Не делай DLL memory injection и не возвращайся к распаковке перевода в папку игры.
```
