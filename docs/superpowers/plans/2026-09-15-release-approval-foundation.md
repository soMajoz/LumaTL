# Release Approval Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the shared authorization/state-transition policy and PostgreSQL migration contract needed for publisher submissions, administrator approvals, archival, restoration, and audit history.

**Architecture:** Keep authorization and release transitions pure and deterministic in `packages/shared-types`; the API and future PostgreSQL repositories will consume the same policy. Add an explicit SQL migration contract for users/roles, title scopes, releases, compatibility records, approval requests, and audit events without requiring a live database during this slice.

**Tech Stack:** TypeScript 5.x, Vitest, PostgreSQL SQL migrations, pnpm workspaces.

**Spec:** `docs/superpowers/specs/2026-09-15-lumatl-target-architecture-design.md`

## Global Constraints

- Publisher actions are title-scoped and cannot approve or publish their own changes.
- Publisher removal is a request/withdraw/archive workflow; it is not physical deletion.
- Published releases are immutable records; a new translation update creates a new release.
- Only `admin` or `super_admin` can approve publication and destructive release transitions.
- `super_admin` is the only role allowed to authorize hard deletion later; hard deletion is not implemented in this slice.
- LumaTL distributes translation data only and never distributes original game files.
- Do not add DLL injection, memory patching, executable patching, or plaintext translation files in the game directory.
- The current API remains demo-only; no client-provided role or tier is trusted as production authorization.

---

### Task 1: Add role, approval, and release-transition contracts

**Files:**
- Modify: `packages/shared-types/src/index.ts`
- Create: `tests/release-workflow.test.ts`

**Interfaces:**
- Consumes: `TranslationRelease`, `TranslationReleaseStatus`, `SubscriptionTier`, and existing game IDs.
- Produces:
  - `systemRoles` and `SystemRole`;
  - `approvalRequestKinds`, `ApprovalRequestKind`, and `ApprovalRequestStatus`;
  - `ReleaseWorkflowActor`;
  - `ReleaseApprovalRequest`;
  - `ReleaseWorkflowAction`;
  - `ReleaseWorkflowDecision`;
  - `authorizeReleaseAction(input): ReleaseWorkflowDecision`;
  - `canDecideApprovalRequest(actor, request): boolean`.

- [ ] **Step 1: Write failing policy tests**

Create a published release owned by `publisher-1` for `game-aurora` and actors with explicit roles/scopes. Cover these behaviors:

```ts
const draftRelease: TranslationRelease = {
  id: "release-draft",
  game_id: "game-aurora",
  engine: "renpy",
  compatibility: { kind: "exact", game_version: "3" },
  translation_version: "1.0.0",
  package_id: "package-draft",
  tier: "vip",
  status: "draft",
  published_at: null,
  release_sequence: 1,
  created_by: "publisher-1",
};

const pendingRelease = { ...draftRelease, status: "pending_review" as const };
const approvedRelease = { ...draftRelease, status: "approved" as const };
const publishedRelease = { ...draftRelease, status: "published" as const };

it("allows an assigned publisher to submit a draft for review", () => {
  expect(authorizeReleaseAction({
    action: "submit_for_review",
    release: { ...draftRelease, status: "draft" },
    actor: { user_id: "publisher-1", roles: ["publisher"], assigned_game_ids: ["game-aurora"] },
  })).toEqual({ ok: true, next_status: "pending_review" });
});

it("rejects an unassigned publisher", () => {
  expect(authorizeReleaseAction({
    action: "submit_for_review",
    release: { ...draftRelease, status: "draft" },
    actor: { user_id: "publisher-2", roles: ["publisher"], assigned_game_ids: [] },
  })).toEqual({ ok: false, code: "title_scope_denied" });
});

it("does not let a publisher publish or withdraw directly", () => {
  const actor = { user_id: "publisher-1", roles: ["publisher"] as const, assigned_game_ids: ["game-aurora"] };
  expect(authorizeReleaseAction({ action: "publish", release: approvedRelease, actor })).toEqual({
    ok: true,
    requires_approval: true,
    request_kind: "publish",
  });
  expect(authorizeReleaseAction({ action: "withdraw", release: publishedRelease, actor })).toEqual({
    ok: true,
    requires_approval: true,
    request_kind: "withdraw",
  });
});

it("allows an admin to approve and publish but not a moderator", () => {
  expect(authorizeReleaseAction({
    action: "approve",
    release: pendingRelease,
    actor: { user_id: "admin-1", roles: ["admin"], assigned_game_ids: [] },
  })).toEqual({ ok: true, next_status: "approved" });

  expect(authorizeReleaseAction({
    action: "publish",
    release: approvedRelease,
    actor: { user_id: "moderator-1", roles: ["moderator"], assigned_game_ids: [] },
  })).toEqual({ ok: false, code: "approval_role_required" });
});

it("prevents an approval requester from approving their own request", () => {
  expect(canDecideApprovalRequest(
    { user_id: "publisher-1", roles: ["admin"], assigned_game_ids: [] },
    { id: "request-1", release_id: "release-1", game_id: "game-aurora", kind: "publish", requested_by: "publisher-1", status: "pending" },
  )).toBe(false);
});
```

- [ ] **Step 2: Run the focused tests and verify failure**

Run:

```powershell
pnpm vitest run tests/release-workflow.test.ts
```

Expected result: collection or assertion failure because the policy types and functions do not exist yet.

- [ ] **Step 3: Implement the minimal pure policy**

In `packages/shared-types/src/index.ts`:

1. Extend `TranslationRelease` with `created_by: string` so self-approval and audit records have a stable actor reference.
2. Add system roles `customer`, `translator`, `publisher`, `reviewer`, `moderator`, `admin`, and `super_admin`.
3. Add approval kinds `publish`, `withdraw`, `archive`, and `restore`; statuses `pending`, `approved`, `rejected`, and `cancelled`.
4. Add `ReleaseWorkflowActor` with `user_id`, readonly roles, and assigned game IDs.
5. Add `ReleaseApprovalRequest` with request ID, release ID, game ID, kind, requester, status, optional decision actor, optional decision reason, and timestamps.
6. Add actions `submit_for_review`, `approve`, `reject`, `publish`, `withdraw`, `archive`, and `restore`.
7. Add `ReleaseWorkflowDecision` as the union `{ ok: true; next_status: TranslationReleaseStatus } | { ok: true; requires_approval: true; request_kind: ApprovalRequestKind } | { ok: false; code: "title_scope_denied" | "invalid_state_transition" | "approval_role_required" | "self_approval_denied" | "not_allowed" }`.
8. Return stable decision codes `title_scope_denied`, `invalid_state_transition`, `approval_role_required`, `self_approval_denied`, and `not_allowed`.
9. Let assigned publishers submit `draft`, `uploaded`, or `validating` releases to `pending_review`.
10. Let assigned publishers request `publish`, `withdraw`, `archive`, or `restore`; return `requires_approval: true` and the corresponding request kind without changing the release status.
11. Let admins and super admins perform `approve` (`pending_review -> approved`), `reject` (`pending_review -> rejected`), `publish` (`approved -> published`), `withdraw` (`published -> withdrawn`), `archive` (`withdrawn -> archived`), and `restore` (`archived -> approved`).
12. Require the actor to have `admin` or `super_admin` for those direct transitions, and deny any actor whose requested transition does not match the current status.
13. Make `canDecideApprovalRequest` require an admin/super-admin role, a pending request, and a different user ID from the requester.

The policy must not perform persistence, network calls, or role lookups. Callers provide the actor scope explicitly so the same logic can be reused by API, admin, and background workers.

- [ ] **Step 4: Run focused and full tests**

Run:

```powershell
pnpm vitest run tests/release-workflow.test.ts
pnpm test
pnpm typecheck
```

Expected result: the new workflow tests and all existing tests pass.

- [ ] **Step 5: Commit the pure workflow policy**

```powershell
git add packages/shared-types/src/index.ts tests/release-workflow.test.ts
git commit -m "feat: add release approval policy"
```

### Task 2: Add the PostgreSQL migration contract

**Files:**
- Create: `apps/api-server/migrations/001_release_workflow.sql`
- Create: `apps/api-server/src/db/migrations.ts`
- Create: `tests/release-migration.test.ts`

**Interfaces:**
- Consumes: `TranslationRelease` lifecycle and approval semantics from Task 1.
- Produces:
  - a repeatable migration file for the release/approval foundation;
  - `apiMigrations` metadata with migration name and relative file path;
  - a testable schema contract for a future migration runner.

- [ ] **Step 1: Write failing migration-contract tests**

Read the expected SQL file from the repository and assert that it contains the required tables and constraints:

```ts
it("defines release, compatibility, approval, and audit tables", () => {
  expect(sql).toContain("CREATE TABLE users");
  expect(sql).toContain("CREATE TABLE user_roles");
  expect(sql).toContain("CREATE TABLE publisher_title_scopes");
  expect(sql).toContain("CREATE TABLE translation_releases");
  expect(sql).toContain("CREATE TABLE release_compatibilities");
  expect(sql).toContain("CREATE TABLE approval_requests");
  expect(sql).toContain("CREATE TABLE audit_events");
});

it("keeps release artifacts immutable and prevents physical publisher deletion", () => {
  expect(sql).toContain("status TEXT NOT NULL");
  expect(sql).toContain("published_at TIMESTAMPTZ");
  expect(sql).toContain("requested_by TEXT NOT NULL");
  expect(sql).toContain("ON DELETE RESTRICT");
  expect(sql).toContain("CREATE UNIQUE INDEX");
});
```

- [ ] **Step 2: Run the focused migration test and verify failure**

Run:

```powershell
pnpm vitest run tests/release-migration.test.ts
```

Expected result: failure because the migration file and metadata module do not exist.

- [ ] **Step 3: Write the migration SQL**

Create `apps/api-server/migrations/001_release_workflow.sql` with these concrete elements:

1. `users` with stable text ID, email, password_hash column, timestamps, and active flag.
2. `user_roles` with a role check for all system roles and a unique `(user_id, role)` constraint.
3. `games` with stable ID, slug, title, engine, status, and timestamps.
4. `publisher_title_scopes` with publisher/user ID, game ID, assignment status, and restricted foreign keys.
5. `translation_releases` with game ID, creator, package ID, translation version, tier, lifecycle status, release sequence, publication timestamp, and timestamps.
6. `release_compatibilities` with exactly one exact game version or fingerprint value per record, using a check constraint.
7. `approval_requests` with release/game IDs, kind, requester, status, decision actor/reason, timestamps, and foreign keys that use `ON DELETE RESTRICT`.
8. `audit_events` with actor, event type, target type/ID, structured JSON details, and timestamp.
9. Indexes for active release lookup by `(game_id, status, published_at)`, compatibility lookup by `(game_version)`, pending approvals by `(status, created_at)`, and audit lookup by `(target_type, target_id, created_at)`.
10. A partial unique index preventing multiple pending requests for the same release and kind.

Use `IF NOT EXISTS` for tables and indexes where PostgreSQL permits it. Do not add cascade deletion for release artifacts or audit events.

- [ ] **Step 4: Add migration metadata**

In `apps/api-server/src/db/migrations.ts`, export:

```ts
export type ApiMigration = { id: string; file: string };

export const apiMigrations: readonly ApiMigration[] = [
  { id: "001_release_workflow", file: "migrations/001_release_workflow.sql" },
];
```

The future runner will execute migrations in array order and record applied IDs; this task does not connect to a database.

- [ ] **Step 5: Run focused and full verification**

Run:

```powershell
pnpm vitest run tests/release-migration.test.ts
pnpm test
pnpm typecheck
git diff --check
```

Expected result: all tests, typecheck, and whitespace validation pass.

- [ ] **Step 6: Commit the migration contract**

```powershell
git add apps/api-server/migrations/001_release_workflow.sql apps/api-server/src/db/migrations.ts tests/release-migration.test.ts
git commit -m "feat: add release workflow database migration"
```

## Completion criteria

- Publisher scope and approval decisions are represented by tested pure functions.
- A publisher can submit assigned releases but cannot directly publish, withdraw, archive, restore, or approve them.
- Admins can perform only valid release transitions, and self-approval is denied.
- The migration contains all release, compatibility, role-scope, approval, and audit tables with non-cascading release references.
- The migration metadata is ready for a later PostgreSQL runner.
- Existing resolver/API behavior remains green.

## Deliberate follow-up work

The next slice will add a real PostgreSQL pool and migration runner, repository-backed releases, authenticated role/entitlement lookup, and publisher/admin API routes. It must reuse the shared policy rather than recreate authorization logic in route handlers.
