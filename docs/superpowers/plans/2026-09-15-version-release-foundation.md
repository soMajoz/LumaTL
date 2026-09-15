# Version-Aware Release Selection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the first production-oriented domain slice for exact game-version matching and automatic selection of the newest eligible published translation release.

**Architecture:** Keep release selection as a pure function in `packages/shared-types` so the launcher, API, admin tools, and future database repositories share one deterministic rule. The demo API will expose that rule through a read-only endpoint while retaining its current demo authentication and catalog behavior. This slice deliberately does not add database persistence or runtime decryption; it establishes the contract those later layers will consume.

**Tech Stack:** TypeScript 5.x, pnpm workspaces, Vitest, Fastify, shared package aliases.

**Spec:** `docs/superpowers/specs/2026-09-15-lumatl-target-architecture-design.md`

## Global Constraints

- LumaTL distributes translation data only and never distributes original game files.
- Translation selection is automatic; users select or confirm a game installation/version, not a translation package.
- The resolver never selects the nearest version automatically.
- Only active `published` releases that satisfy entitlement and compatibility rules are eligible.
- Every new translation update is an immutable release; metadata and payloads are not overwritten in place.
- The current demo API remains demo-only; this slice does not claim production authentication or persistence.
- Do not add DLL injection, memory patching, executable patching, or plaintext translation files in the game directory.

---

### Task 1: Add shared release contracts and a deterministic resolver

**Files:**
- Modify: `packages/shared-types/src/index.ts`
- Create: `tests/release-resolver.test.ts`

**Interfaces:**
- Consumes: existing `SubscriptionTier`, `tierRank`, and package validation types.
- Produces:
  - `releaseStatuses` and `TranslationReleaseStatus`;
  - `ReleaseCompatibility` with `exact` and `fingerprint` variants;
  - `TranslationRelease`;
  - `ReleaseSelectionReason` and `ReleaseSelection`;
  - `selectLatestPublishedRelease(input): ReleaseSelection`.

- [ ] **Step 1: Write the failing tests for exact automatic selection**

Add a release fixture with these records:

```ts
const releases = [
  {
    id: "r-212-old",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "2.1.2" } as const,
    translation_version: "1.0.0",
    package_id: "p-212-old",
    tier: "free" as const,
    status: "published" as const,
    published_at: "2026-01-01T00:00:00.000Z",
    release_sequence: 1,
  },
  {
    id: "r-3-latest",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "3" } as const,
    translation_version: "2.0.0",
    package_id: "p-3-latest",
    tier: "vip" as const,
    status: "published" as const,
    published_at: "2026-02-01T00:00:00.000Z",
    release_sequence: 2,
  },
  {
    id: "r-3-newer-draft",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "3" } as const,
    translation_version: "3.0.0",
    package_id: "p-3-newer-draft",
    tier: "vip" as const,
    status: "draft" as const,
    published_at: null,
    release_sequence: 3,
  },
] satisfies TranslationRelease[];
```

Add tests that assert:

```ts
it("selects the newest published release for the selected game version", () => {
  const result = selectLatestPublishedRelease({
    game_id: "game-aurora",
    engine: "renpy",
    game_version: "3",
    user_tier: "vip",
    releases,
  });

  expect(result).toEqual({ reason: "selected", release: releases[1] });
});

it("does not substitute a nearby version", () => {
  const result = selectLatestPublishedRelease({
    game_id: "game-aurora",
    engine: "renpy",
    game_version: "2",
    user_tier: "vip",
    releases,
  });

  expect(result).toEqual({ release: null, reason: "no_compatible_release" });
});

it("ignores unpublished releases and releases above the user tier", () => {
  const result = selectLatestPublishedRelease({
    game_id: "game-aurora",
    engine: "renpy",
    game_version: "3",
    user_tier: "free",
    releases,
  });

  expect(result).toEqual({ release: null, reason: "no_entitled_release" });
});
```

- [ ] **Step 2: Run the focused test and verify the expected failure**

Run:

```powershell
pnpm vitest run tests/release-resolver.test.ts
```

Expected result: the test fails because `TranslationRelease` and `selectLatestPublishedRelease` are not exported yet. It must fail during collection or assertion for the missing production contract, not because of a test syntax error.

- [ ] **Step 3: Implement the minimal shared contract and resolver**

In `packages/shared-types/src/index.ts`:

1. Add `releaseStatuses` with `draft`, `uploaded`, `validating`, `pending_review`, `approved`, `published`, `rejected`, `withdrawn`, `archived`, and `quarantined`.
2. Add `ReleaseCompatibility` with exact normalized game-version and exact fingerprint variants.
3. Add `TranslationRelease` with release ID, game ID, Ren'Py engine, compatibility, translation version, package ID, tier, status, nullable ISO publication timestamp, and release sequence.
4. Add `ReleaseSelectionReason` values `selected`, `no_compatible_release`, `no_published_release`, and `no_entitled_release`.
5. Add `ReleaseSelectionInput` with game ID, engine, game version, optional fingerprint, user tier, and a readonly release list.
6. Normalize version labels by trimming whitespace, removing a leading `v` only when followed by a digit, and preserving the remaining segments exactly. Do not convert `2` into `2.0.0`.
7. Filter releases by game ID, engine, `published` status, exact version or exact matching fingerprint, and `canAccessPackage(user_tier, release.tier)`.
8. Return `no_compatible_release` when no published release matches the game version/fingerprint; return `no_entitled_release` when compatible published releases exist but all exceed the user tier; otherwise choose the greatest `published_at`, breaking equal timestamps with greatest `release_sequence`.

The resolver must not accept a client-supplied translation ID or a nearest-version fallback.

- [ ] **Step 4: Run the focused test and the full suite**

Run:

```powershell
pnpm vitest run tests/release-resolver.test.ts
pnpm test
```

Expected result: the new resolver tests and the existing 5 tests pass with zero failures.

- [ ] **Step 5: Commit the shared domain slice**

```powershell
git add packages/shared-types/src/index.ts tests/release-resolver.test.ts
git commit -m "feat: add version-aware release resolver"
```

### Task 2: Integrate release selection into the demo API domain

**Files:**
- Modify: `apps/api-server/src/domain.ts`
- Modify: `apps/api-server/src/server.ts`
- Create: `tests/api-release-selection.test.ts`

**Interfaces:**
- Consumes: `TranslationRelease` and `selectLatestPublishedRelease` from `@lumatl/shared-types`.
- Produces:
  - `demoTranslationReleases: TranslationRelease[]`;
  - `resolveGameRelease(gameId, gameVersion, fingerprint, userTier): ReleaseSelection | null`;
  - `GET /games/:id/translation?version=<game-version>&fingerprint=<optional-fingerprint>` returning `{ game_id, game_version, selection }`.

- [ ] **Step 1: Write failing domain and endpoint tests**

Add demo releases for one existing game with exact targets `2.1.2` and `3`, including two published releases for `3` and one newer draft. Test the pure domain function:

```ts
it("resolves the latest published release for version 3", () => {
  const result = resolveGameRelease("game-aurora", "3", undefined, "vip");
  expect(result?.release?.id).toBe("aurora-v3-latest");
  expect(result?.reason).toBe("selected");
});

it("returns no compatible release for an uncovered game version", () => {
  expect(resolveGameRelease("game-aurora", "2", undefined, "vip")).toEqual({
    release: null,
    reason: "no_compatible_release",
  });
});
```

Add a Fastify injection test for the endpoint:

```ts
const response = await app.inject({
  method: "GET",
  url: "/games/game-aurora/translation?version=3",
});

expect(response.statusCode).toBe(200);
expect(response.json().selection.release.id).toBe("aurora-v3-latest");
```

- [ ] **Step 2: Run the focused API tests and verify failure**

Run:

```powershell
pnpm vitest run tests/api-release-selection.test.ts
```

Expected result: failure because the domain resolver, demo release collection, and route do not exist.

- [ ] **Step 3: Implement the demo domain integration**

In `apps/api-server/src/domain.ts`:

1. Import `ReleaseSelection`, `TranslationRelease`, `SubscriptionTier`, and `selectLatestPublishedRelease`.
2. Add immutable demo releases for `game-aurora` targeting `2.1.2` and `3`; include two published releases for `3` so the resolver demonstrates latest-publication selection, plus a draft that must be ignored.
3. Implement `resolveGameRelease` by returning `null` for an unknown game and otherwise passing the game's engine, requested version, optional fingerprint, requested tier, and filtered releases to the shared resolver.

In `apps/api-server/src/server.ts`:

1. Register `GET /games/:id/translation`.
2. Require the `version` query parameter and return status `400` with `{ error: "game version is required" }` when it is missing or blank.
3. Resolve the demo user as `vip`, matching the current demo `/catalog` behavior; do not accept a tier from the client query.
4. Return status `404` with `{ error: "game not found" }` for an unknown game.
5. Return `{ game_id, game_version, selection }` for a known game, including a null release and stable reason when no compatible release exists.

The endpoint is explicitly a demo endpoint and must not be described as production authorization.

- [ ] **Step 4: Run focused and full verification**

Run:

```powershell
pnpm vitest run tests/api-release-selection.test.ts
pnpm test
pnpm typecheck
```

Expected result: all tests pass and TypeScript reports no errors.

- [ ] **Step 5: Commit the API integration**

```powershell
git add apps/api-server/src/domain.ts apps/api-server/src/server.ts tests/api-release-selection.test.ts
git commit -m "feat: expose version-aware demo release selection"
```

### Task 3: Document and verify the first vertical slice

**Files:**
- Modify: `README.md`
- Modify: `CONTEXT_HANDOFF.md`
- Modify: `tsconfig.base.json`

**Interfaces:**
- Consumes: the shared resolver and demo API endpoint from Tasks 1–2.
- Produces: explicit developer documentation for the automatic release-selection contract and the next implementation boundary.

- [ ] **Step 1: Add a README example**

Document the request and response shape:

```text
GET /games/game-aurora/translation?version=3
```

Explain that the response contains the newest `published` release compatible with the detected version and that the user does not choose a translation package.

- [ ] **Step 2: Update the handoff with completed foundation work**

Record that exact version resolution is implemented in shared types and exposed by the demo API, while database persistence, authenticated entitlement checks, and runtime payload delivery remain later phases.

- [ ] **Step 3: Keep workspace typechecking scoped to the correct project boundaries**

The root `tsconfig.base.json` must include shared packages, tools, API TypeScript, and tests, but not Next.js application JSX. The Next.js apps own their `tsconfig.json` and are checked independently by their build/typecheck commands. This prevents root TypeScript resolution from looking for React runtime packages in the workspace root instead of each app's dependency boundary.

- [ ] **Step 4: Run final verification**

Run:

```powershell
pnpm test
pnpm typecheck
git diff --check
git status --short --branch
```

Expected result: 0 test failures, 0 type errors, no whitespace errors, and only the intended feature-branch commits in the worktree.

- [ ] **Step 5: Commit the documentation and typecheck boundary update**

```powershell
git add README.md CONTEXT_HANDOFF.md tsconfig.base.json
git commit -m "docs: record version-aware release foundation"
```

## Completion criteria

- Selecting game version `3` returns the newest published translation release for `3` without a translation-choice parameter.
- Selecting uncovered version `2` returns `no_compatible_release`; the resolver never chooses `2.1.2` as a nearest match.
- Draft, archived, withdrawn, quarantined, and over-tier releases are not selected.
- Unknown games and missing API version parameters return stable errors.
- Existing tests continue to pass.
- The shared contract is ready for a later PostgreSQL repository, authenticated entitlement service, launcher installation flow, and Ren'Py runtime session.

## Deliberate follow-up work

The next plans will cover persistent PostgreSQL releases and approvals, authenticated entitlement/device checks, platform game discovery, launcher UI integration, encrypted payload delivery, Named Pipe runtime, publisher/admin workflows, and chat/reporting. None of those should bypass or duplicate the shared resolver created here.
