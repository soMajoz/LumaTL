# LumaTL Target Product Architecture

**Status:** Proposed target-state design

**Date:** 2026-09-15

## Goal

Define the production architecture for LumaTL as a Windows-first, closed subscription launcher that discovers a user's existing games, selects the newest published translation compatible with the installed game version, connects that translation at launch without unpacking plaintext files into the game directory, and supports controlled publishing, moderation, support, and partner workflows.

## Product boundaries

- LumaTL distributes translation data only and never distributes original game files.
- Free, VIP, and Premium are customer entitlement tiers ordered as Free < VIP < Premium.
- The first supported engine is Ren'Py.
- Translation selection is automatic; users select or confirm a game installation/version, not a translation package.
- Every translated launch requires an online entitlement and device check.
- Publisher and translator changes are proposed through approval workflows; publishers cannot approve their own changes.
- Removed releases are archived or quarantined first and are not physically deleted by publishers.
- Runtime integration uses supported bootstrap/provider/adapter mechanisms. DLL injection, memory patching, executable patching, and protection bypass are out of scope.

## 1. Version and release model

The system distinguishes the original game's version from the translation release:

- `GameVersion` identifies the installed original game version.
- `TranslationRelease` identifies an immutable published translation for a target game version.
- `PackageArtifact` identifies the encrypted payload and signed manifest for that release.
- `ReleaseCompatibility` contains an exact version, an explicit compatible range, or a verified fingerprint rule.

### Resolution behavior

The launcher performs this sequence:

1. Detect the verified game installation and its version/fingerprint.
2. Send the game identity, version, adapter version, device, and account entitlement to the API.
3. Select only active `published` releases compatible with that exact version or an explicitly approved compatibility rule.
4. Select the newest eligible release by `published_at` and release sequence.
5. Start that release without showing a translation picker to the user.

The resolver never selects the nearest version automatically. If the installed version is `2` and only releases for `2.1.2` and `3` exist, no translation is selected. If the installed version is `3`, the newest active published release for version `3` is selected. Draft, rejected, withdrawn, archived, and quarantined releases are never eligible.

If no eligible release exists, the launcher displays the game as detected but translation-unavailable. It does not silently launch an incompatible translation.

### Release lifecycle

```text
draft -> uploaded -> validating -> pending_review -> approved -> published
                                                     |              |
                                                     v              v
                                                  rejected     withdrawn -> archived
                                                                    |
                                                                    v
                                                               quarantined
```

Each new translation update creates a new immutable release. Metadata and payloads are never overwritten in place. Restoring an archived release creates an auditable state transition back to an eligible lifecycle state; it does not mutate the old artifact.

## 2. Game discovery and installation verification

The launcher must avoid broad disk scans. Discovery is implemented through versioned `GameDiscoveryProvider` modules:

- platform manifests and library roots, such as Steam library metadata;
- future providers for GOG, Epic, itch.io, or other supported platforms;
- Windows default locations and user-configured roots;
- previously confirmed installations.

Each provider returns candidates with a confidence score and evidence. The launcher shows a confirmation card before registering a candidate:

```text
We found the game here:
D:\\SteamLibrary\\steamapps\\common\\Title A

Engine: Ren'Py
Detected version: 3
Executable: game.exe
Status: compatible

[Use this folder] [Choose another]
```

Before accepting either an automatic or manually selected path, the adapter must:

- verify that the directory exists and is readable;
- identify the expected engine signals;
- identify the game ID and version/fingerprint;
- locate the expected executable without launching it;
- validate the folder against the selected title;
- record why the path was accepted or rejected.

The launcher never executes an unverified candidate. Registered installations are revalidated before every translated launch because the original game may have been updated or moved.

## 3. Dynamic catalog and engine adapters

Games, categories, genres, tags, languages, sources, versions, and release availability are server data. The launcher contains generic renderers for these data and does not hard-code individual games or categories.

The API supplies:

- catalog entries and localized metadata;
- taxonomy and filter definitions;
- engine and adapter requirements;
- compatible release status;
- source records;
- feature flags and minimum launcher version.

Server data may configure content and presentation within known launcher components, but it may not deliver arbitrary executable code or JavaScript.

An `EngineAdapter` has a stable contract:

```text
adapter_id
adapter_version
detect_game(path)
detect_version(path)
validate_installation(path)
prepare_launch(context)
start_provider(context)
provider_protocol
min_launcher_version
```

Adding a new game or category does not require a launcher update. Adding a new engine or a new runtime mechanism does require a signed launcher/adapter release.

## 4. Ren'Py runtime integration

The first adapter uses:

- a small Ren'Py bootstrap module;
- a Windows Named Pipe transport;
- a local runtime provider owned by the launcher/provider process;
- lookup-oriented translation requests;
- encrypted payload storage outside the game directory;
- in-memory or short-lived decrypted state only while the game is running.

The provider protocol must be versioned and framed. The initial protocol is newline-delimited UTF-8 JSON with request and response types, session authentication, explicit errors, and protocol version negotiation.

The provider must support start, ready, health, translate, and shutdown lifecycle states. A launch journal records the state transitions so an interrupted launch can be recovered without stale processes or partial data.

## 5. Protection model

Absolute protection is impossible once content is rendered on a user's machine. The target is to make casual extraction, bulk copying, and unauthorized reuse substantially harder while keeping the implementation affordable.

Recommended controls:

- AES-256-GCM encrypted package payloads;
- a separate data-encryption key per release;
- envelope encryption protected by a server-side master key/KMS;
- signed manifests containing game identity, compatibility, tier, hashes, and adapter requirements;
- short-lived session keys issued only after online entitlement and device checks;
- key binding to account, device, release, and launch session;
- ciphertext-only local cache;
- no plaintext translation files in the game directory;
- memory-only or bounded-lifetime plaintext provider state;
- randomized per-launch pipe name;
- one-time pipe handshake and session token;
- no bulk package export API;
- code signing for launcher and adapters;
- audit events for key issuance and suspicious activity;
- zeroization and cleanup on provider shutdown where the runtime allows it.

The client never decides its own tier. The server authorizes the release and issues the session material.

## 6. Roles, scopes, and approvals

Customer plans and system roles are separate.

System roles:

- `customer` — use the launcher and submit reports;
- `translator` — work on assigned translation projects;
- `publisher` — manage assigned titles through proposals;
- `reviewer` or `qa` — inspect technical and language quality;
- `moderator` — moderate user and publisher spaces;
- `admin` — approve releases, manage catalog, and review all operational data;
- `super_admin` — manage security, roles, retention, and final deletion.

Publishers are scoped to assigned titles. They may upload packages, edit metadata, add source proposals, and request withdrawal of releases. Every destructive or publication action becomes an `ApprovalRequest`. A publisher cannot approve, publish, or permanently delete their own change.

### Archive and deletion

Publisher removal means withdrawal or archive, not physical deletion. The artifact moves to archive/quarantine storage, disappears from the public catalog, and remains restorable. Hard deletion is available only to `super_admin`, requires an explicit reason and confirmation, obeys retention/legal-hold rules, and leaves a non-content audit record.

## 7. Sources on the game page

Each game may have approved `GameSource` records:

- source type;
- display name;
- HTTPS URL;
- description;
- added by;
- verification status;
- last checked timestamp.

Translators and publishers may propose sources within their title scopes. Admin approval is required before visibility. Sources point users to legitimate game, developer, publisher, or store pages; LumaTL does not host or distribute original game files through this feature.

## 8. Bug reports and notifications

Bug reports are structured records linked to the exact game version and translation release. A report may include the original text, translated text, translation key/location, launcher and adapter versions, optional screenshot, and an explicitly consented diagnostic log.

Statuses:

```text
new -> triaged -> in_progress -> fixed -> released
                       |            |
                       v            v
                 needs_info     duplicate / wont_fix
```

Similar reports are grouped by title, game version, release, and translation key. A fixed report links to the release that resolves it. Users can submit reports from the game page or active launch context.

Notifications are routed by title assignment and role. The system stores notifications separately from chat messages and uses an outbox so delivery retries do not duplicate events.

## 9. Four chat spaces

The system has four top-level spaces:

1. Administration — admins only.
2. Publishers — admins, publishers, and moderators.
3. Users — public user discussions, title threads, bug conversations, and support routing.
4. Moderation — admins and moderators.

Publishers can read all public user discussions and technical bug conversations, as agreed, but they cannot see account, payment, device, or private support data. They can reply and act on assigned title threads. Moderators can moderate user, publisher, and moderation spaces but cannot access the administration space. Users can access only the public user space and their own private support threads.

The chat system uses rooms and threads rather than a single unbounded feed. Permissions distinguish:

- visibility;
- ability to write;
- ability to moderate;
- ability to approve operational changes;
- access to personal data.

Attachments require type/size limits, malware scanning, and retention rules. Executable uploads are not permitted.

## 10. Core data model

The initial relational model includes:

```text
User
Role
UserRole
Subscription
Device
Game
GameVersion
GameInstallation
EngineAdapter
TranslationProject
TranslationRelease
ReleaseCompatibility
PackageArtifact
GameSource
BugReport
ApprovalRequest
AuditEvent
Notification
ChatSpace
ChatThread
ChatMessage
```

Stable IDs, immutable release records, explicit foreign keys, state-transition constraints, and migration files are required. Metadata may use typed JSON fields only where it does not replace core relational constraints.

## 11. Failure handling and maintainability

The implementation should optimize for safe future change:

- API contracts are versioned and validated;
- shared types remain in `packages/shared-types`;
- database changes use migrations;
- operations use idempotency keys;
- release artifacts are immutable;
- all state transitions are auditable;
- adapter versions are independent of game records;
- catalog data is not compiled into the launcher;
- errors are structured with stable error codes;
- background jobs use retryable outbox records;
- correlation IDs connect launcher, API, provider, and admin events;
- fixtures and contract tests cover each engine adapter;
- crash-safe journals prevent stale providers and partial installs.

## 12. Delivery sequence

### Phase 1 — contracts and domain foundation

- version model and release resolver;
- roles, scopes, approvals, archive, and audit;
- catalog taxonomy and source model;
- bug-report model;
- API contracts and migrations.

### Phase 2 — production backend

- PostgreSQL repositories;
- authentication and refresh tokens;
- device registration;
- entitlement checks;
- catalog and release APIs;
- approval and archive APIs;
- notification outbox.

### Phase 3 — launcher foundation

- platform discovery providers;
- candidate confirmation UI;
- manual folder verification;
- dynamic catalog and filters;
- automatic release selection;
- installation and diagnostics state.

### Phase 4 — Ren'Py runtime

- version/fingerprint detection;
- signed manifests;
- encrypted payload delivery;
- Named Pipe provider;
- launch session and lease;
- crash-safe lifecycle;
- real Ren'Py fixture and end-to-end tests.

### Phase 5 — publisher, admin, and communication tools

- package upload and validation;
- review/approval queue;
- publish/withdraw/archive/restore;
- title-scoped publisher workspace;
- sources;
- bug reports;
- four chat spaces and notifications.

### Phase 6 — production hardening

- KMS and key rotation;
- code signing and signed updates;
- backups and retention;
- abuse detection;
- rate limits;
- visual QA;
- operational dashboards;
- security and failure-injection tests.

## Explicit non-goals for the first production target

- open public marketplace for unverified uploads;
- distributing original game files;
- arbitrary executable plugins delivered from the server;
- DLL injection or memory patching;
- automatic translation compatibility based only on nearest version;
- physical deletion by publishers;
- full offline translated launches.
