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
- Current bridge: temporary localhost HTTP bridge.
- Production bridge to implement next: Windows named pipe.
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
POST /auth/login
POST /auth/refresh
GET  /me
GET  /catalog
GET  /games/:id
GET  /updates/loader
POST /launch-sessions
POST /launch-sessions/:id/artifact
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

The shared domain layer contains a deterministic release resolver and the demo API exposes `GET /games/:id/translation?version=...`. It selects the newest active published release for the exact detected game version, ignores draft/archived/withdrawn releases and releases above the user's tier, and never substitutes a nearby version. `POST /auth/login` now uses scrypt password verification, issues a signed short-lived access token and refresh token, and binds the session to a device fingerprint. `POST /launch-sessions` performs the online entitlement/device/version check on every translated launch and creates a short-lived launch session. The current store is in-memory for development; PostgreSQL migrations `001_release_workflow.sql`, `002_auth_device_launch.sql`, and `003_catalog_support_chat.sql` define persistent users, roles, releases, approvals, devices, subscriptions, refresh tokens, launch sessions, sources, bug reports, notifications, and chat records.

The API uses demo auth/support data when no database is configured. It now has a PostgreSQL pool factory, checksum-protected transactional migration runner, normalized release/auth/support repositories and audit repository. With `DATABASE_URL`, migrations run before the server starts, users/roles/scopes/devices/refresh hashes/launch sessions, releases/approvals, sources/bug reports/notifications and chat threads/messages are loaded from PostgreSQL, and their mutations use parameterized repository writes; without it, tests use deterministic demo fixtures. The release workflow API supports title-scoped publisher uploads, submit-for-review, admin approval, publish, withdraw, archive, restore, and pending approval decisions. Publisher publication/destructive operations become `ApprovalRequest` records; there is no physical release delete endpoint. S3 signed URLs, billing, and KMS-backed key delivery are still pending.

The package builder has RSA-SHA256 manifest signing, SHA-256 file hashing, AES-256-GCM payload encryption/decryption helpers and manifest writing. The Ren'Py bootstrap now speaks the versioned authenticated newline JSON protocol over a Windows Named Pipe. The Tauri shell fetches a one-time artifact natively, validates/decrypts its payload in memory, starts the provider, injects a temporary bootstrap into `game/`, launches the verified executable, and removes the bootstrap after exit. The current server artifact map is a development fixture; full uploaded archive storage, server-side envelope/KMS key management and S3 delivery are not implemented yet.

## Verification

Last test run:

```text
Test Files  15 passed (15)
Tests       49 passed (49)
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

1. Replace the in-memory auth/support stores with PostgreSQL repositories behind the current contracts, including token revocation, device limits, outbox delivery, and audit writes.
2. Add persistent game/version/install repositories and replace remaining demo catalog data when deployment credentials are available.
3. Add platform-aware game discovery and verified installation registration in the launcher.
4. Replace the development artifact fixture with uploaded encrypted archives, manifest signature verification, server-side envelope/KMS key delivery and S3-compatible signed URLs without writing decrypted files into the game folder.
5. Add a real Ren'Py fixture and end-to-end launch with translation.
7. Add S3-compatible storage and short-lived signed URLs.
8. Add billing abstraction and webhook handling.
9. Complete admin creation/upload/publish/archive/restore flow.
10. Add rollback journal, persistent chat/bug-report workflows and crash-safe provider lifecycle.
11. Run visual QA at desktop 1366x768/1920x1080 and mobile widths.

Ren'Py discovery foundation is now implemented in `packages/renpy-adapter`: bounded one-level candidate discovery, version marker detection, stable folder fingerprinting, and explicit manual-path verification. The Tauri shell/UI still needs to expose the native discovery and confirmation flow.

## Prompt for the next chat

```text
Продолжай разработку LumaTL в каталоге
E:\LumaTranslate.

LumaTL — Windows-first закрытый подписочный loader переводов для Ren'Py. Он не скачивает оригинальные игры и не должен распаковывать перевод в папку игры. Доступы: Free, VIP, Premium. Первый экран desktop-loader — каталог. Стек: pnpm workspace, React/Vite/Tauri 2/Rust, Next.js website/admin, Fastify API, shared-types, shared-ui, Ren'Py adapter, package-builder и renpy-inspector.

Проект восстановлен. Сначала прочитай CONTEXT_HANDOFF.md и README.md, затем запусти pnpm test; ожидается 5/5. Готовые Tauri-артефакты находятся в apps/desktop-loader/src-tauri/target/release/. API demo-only, PostgreSQL/S3/Stripe/JWT ещё не подключены. Runtime provider использует временный localhost HTTP bridge. Главный следующий этап — Windows named pipe и encrypted translation payload delivery без записи расшифрованных файлов в game folder.

Перед изменениями предложи короткий технический план, затем реализуй и проверь тестами. Не делай DLL memory injection и не возвращайся к распаковке перевода в папку игры.
```
