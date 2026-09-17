# LumaTL requirements matrix

Applicable checkpoint date: 2026-09-17.

This matrix distinguishes repository evidence from checks that require external staging or a real Windows game process.

| Requirement | Repository evidence | Status |
| --- | --- | --- |
| Exact original-game versions, no nearest-version fallback | `packages/shared-types` resolver, `tests/release-resolver.test.ts`, `tests/api-release-selection.test.ts`, launcher exact-version selection | Verified in repository |
| Newest published release for the detected exact version | recency resolver tests and release workflow API tests | Verified in repository |
| Bounded game discovery and manual-path confirmation | native discovery roots, previously confirmed installation paths, Steam `libraryfolders.vdf`, Ren'Py adapter discovery tests | Verified in repository |
| Engine/version/fingerprint/executable/title marker verification | native verifier, `validateGameIdentityRules`, Ren'Py fixture tests, pre-launch revalidation | Verified in repository |
| Online entitlement/device check every translated launch | `/launch-sessions`, provider-grant authorization, auth launch tests | Verified in repository |
| Four chat spaces and ACL | shared chat policy and catalog/support API tests | Verified in repository |
| Customer/translator/publisher/reviewer/moderator/admin/super-admin roles | shared role model, auth repository, admin API tests | Verified in repository |
| Role-specific title scopes | `staff_title_scopes`, scope hydration, publisher authorization regression test, admin scope editor | Verified in repository |
| Publisher upload with independent approval | release workflow policy and API tests | Verified in repository |
| Archive instead of publisher deletion, super-admin purge | archive migration, workflow tests, archive UI/API, required purge reason, artifact delete contract | Verified in repository |
| Dynamic categories/games without launcher update | catalog repository/API tests, authoritative DB hydration regression, and server-driven launcher catalog | Verified in repository |
| New engine requires a signed adapter/launcher update | adapter descriptor with pinned release SHA-256, production metadata negotiation, native signed updater and release-build digest gate | Verified in repository; signed production artifact still live-gated |
| Bug reports routed to title staff | bug report, notification, outbox and API tests | Verified in repository |
| Approved game sources | source workflow and catalog/support API tests | Verified in repository |
| Encrypted translation payload and no game-folder plaintext | AES-GCM, signed manifests, envelope/KMS, native provider, zeroization tests | Verified in repository; real Windows process still live-gated |
| Native Named Pipe provider and one-time grant | authenticated hello/ready protocol, reconnect-safe native provider tests, provider protocol and replay rejection tests | Verified in repository; real game integration still live-gated |
| Auth logout/revocation and bounded retention | migrations 011 and 014, expiry-aware revocation maps, provider-token clearing, logout tests, housekeeping | Verified in repository |
| Production configuration fail-closed | `readApiRuntimeConfig` and API config tests | Verified in repository |
| Rate limiting/readiness/housekeeping | migration 012, persistent limiter, `/ready`, tests | Verified in repository |
| Reproducible encrypted package publishing | package-builder API/CLI, exact-version command, CLI tests | Verified in repository |
| Backup/restore and PostgreSQL/S3/KMS behavior | production runbook and staging-smoke tool | Requires live staging |
| Compiled API container/runtime entrypoint | API Dockerfile, shared-types JavaScript build, migration directory configuration, local compiled process smoke, staging Compose | Repository/local process verified; container/staging execution still required |
| Authenticode installer and clean Windows update install | native verification code and release runbook | Requires signed release + Windows VM |
| Real Ren'Py process/heartbeat/crash QA | fixture and native lifecycle code | Requires Windows game-process staging |
| Monitoring/alerting and visual/accessibility QA | authenticated `/metrics`, `x-request-id` correlation headers, operational runbook, and CI foundation | Requires deployment QA |

The matrix is intentionally not a production sign-off. Production sign-off requires completing every row marked “Requires live”.
