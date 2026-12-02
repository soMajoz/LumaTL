# Launcher UI, Updates, and Game Metrics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Refine the desktop launcher UI, add a news-oriented Updates surface, make signed loader updates discoverable, and establish privacy-safe per-user game activity statistics without changing provider/bootstrap authorization flow.

**Architecture:** Keep the existing Tauri signed MSI/NSIS updater and launch-session journal as the source of truth. The React loader receives news and user-facing aggregates through API contracts; no secrets, raw paths, credentials, or game files leave the client. UI-only cleanup stays in `App.tsx`/`styles.css`; server persistence uses additive migrations and existing auth/installation repositories.

**Tech Stack:** React 18, Vite, Tauri 2/Rust, Fastify, PostgreSQL migrations, Vitest, Playwright/Edge QA.

**Spec:** User request and annotated launcher screenshots from September 30, 2026.

## Global Constraints

- Preserve device binding and `createLaunchSession → startProvider`.
- Do not use real credentials, print secrets, read `.env`, or modify The Fixer game files.
- Do not change production provider/bootstrap behavior or commit/push.
- Keep catalog tier visibility and server-side entitlement enforcement.
- English UI option remains removed; only Russian is exposed.
- Statistics shown to users are aggregates only: unique opens, total opens, and playtime.

---

### Task 1: Launcher visual cleanup

**Files:**
- Modify: `apps/desktop-loader/src/App.tsx`
- Modify: `apps/desktop-loader/src/styles.css`
- Test: `tests/desktop-loader-design-contract.test.mjs`

- [ ] Remove the redundant sidebar `Лаунчер` label and the Updates page duplicate heading block.
- [ ] Add `user-select: none` to the app shell while restoring selection for inputs/textareas.
- [ ] Increase settings/profile typography and remove the English language option.
- [ ] Replace the settings update status text with a real switch defaulting to off.
- [ ] Keep account/profile dropdown and launch flow intact.

### Task 2: News-oriented Updates surface and compact updater CTA

**Files:**
- Modify: `apps/desktop-loader/src/App.tsx`
- Modify: `apps/desktop-loader/src/styles.css`
- Modify: `apps/desktop-loader/src/api.ts`
- Test: `tests/desktop-loader-ui-copy.test.ts`, `tests/desktop-loader-design-contract.test.mjs`

- [ ] Derive a Russian news feed from catalog changes and signed loader update metadata until the server news endpoint is available.
- [ ] Render translation-release, translation-update, and launcher-update cards instead of an empty catalog on `Updates`.
- [ ] Render the loader update action as a left-of-status download icon that expands to `Доступно обновление` on hover/focus.
- [ ] Preserve the existing signed update confirmation/install path.

### Task 3: User-facing activity aggregates

**Files:**
- Modify: `packages/shared-types/src/index.ts`
- Modify: `apps/api-server/src/server.ts`
- Modify: `apps/api-server/src/db/installation-repository.ts`
- Create: `apps/api-server/migrations/017_game_activity_aggregates.sql`
- Modify: `apps/desktop-loader/src/api.ts`
- Modify: `apps/desktop-loader/src/App.tsx`
- Test: `tests/desktop-loader-profile-data.test.ts`, `tests/account-auth-api.test.ts`

- [ ] Aggregate launch journal stages into per-user/game unique opens, total opens, and playtime seconds.
- [ ] Return aggregates through the authenticated cabinet/game response without exposing raw telemetry.
- [ ] Count one unique open per user/game and one total open per completed `game_started` session.
- [ ] Calculate playtime from paired `game_started`/`game_exited` timestamps, capped to a sane maximum per session.
- [ ] Show the three values on the game modal/profile game panel.

### Task 4: Distribution and The Fixer test-readiness note

**Files:**
- Create: `docs/operations/launcher-distribution.md`
- Create: `docs/operations/the-fixer-test-readiness.md`
- Inspect only: `E:/ht/TheFixer-0.3.6.37-pc`

- [ ] Document staged launcher distribution: signed manifest, HTTPS installer hosting, SHA-256, rollback, minimum supported version, and QA channel.
- [ ] Document The Fixer test fixture boundaries, expected executable identity, and safe publication/loader test sequence.
- [ ] Do not copy, upload, patch, or commit game files.

### Task 5: Verification

- [ ] Run focused Vitest and contract tests.
- [ ] Run TypeScript checks and desktop/web builds.
- [ ] Run `git diff --check`.
- [ ] Run Playwright desktop/mobile QA with mock API and no credentials.
- [ ] Inspect git status and report remaining limitations.