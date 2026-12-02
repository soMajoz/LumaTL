# LumaTL requirements matrix

Applicable checkpoint date: 2026-09-19.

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
| Dynamic categories/games/title metadata without launcher update | catalog repository/API tests, migration 015, authoritative DB hydration regression, and server-driven launcher catalog | Verified in repository |
| Public catalog viewing without registration | `/catalog/public` projection and public website; the site shows six equally sized cards per page (3 columns on desktop, 2 on tablet, 1 on mobile) with search, genre filters, and previous/next navigation; launcher guests can browse every published game, while launch, profile, and installation actions remain account-gated | Verified in repository; clean installer UX pending |
| Public catalog image presentation | Cover images use centered `object-fit: cover` within their fixed display frames; covers marked 18+ stay blurred on the site until the visitor confirms age in a warning dialog, with confirmation remembered in browser `localStorage` | Implemented in website |
| New engine requires a signed adapter/launcher update | adapter descriptor with pinned release SHA-256, production metadata negotiation, native signed updater and release-build digest gate | Verified in repository; signed production artifact still live-gated |
| Bug reports routed to title staff | bug report, notification, outbox and API tests | Verified in repository |
| Approved game sources | source workflow and catalog/support API tests | Verified in repository |
| Encrypted translation payload and no game-folder plaintext | AES-GCM, signed manifests, envelope/KMS, native provider, zeroization tests | Verified in repository; real Windows process still live-gated |
| Native Named Pipe provider and one-time grant | authenticated hello/ready protocol, reconnect-safe native provider tests, provider protocol and replay rejection tests | Verified in repository; real game integration still live-gated |
| Auth logout/revocation and bounded retention | migrations 011 and 014, expiry-aware revocation maps, provider-token clearing, logout tests, housekeeping | Verified in repository |
| Production configuration fail-closed | `readApiRuntimeConfig` and API config tests | Verified in repository |
| Rate limiting/readiness/housekeeping | migration 012, persistent limiter, `/ready`, tests | Verified in repository |
| Open registration and email verification | migration 016, public register/verify/resend routes, hashed one-time tokens, generic responses, rate limits, SMTP mailer, `tests/account-auth-api.test.ts` | Verified in repository; Beget mailbox/live delivery pending |
| Password reset/change and session invalidation | one-time reset route, refresh-token revocation, auth-version invalidation, change-password route, account-auth tests | Verified in repository |
| Customer cabinet and device controls | `/me/cabinet`, profile/subscription/catalog/devices/installations reads, device revocation route and same-origin web proxy | Verified in repository |
| Russian public website without fabricated prices | Russian landing/auth/cabinet UI, Free/VIP/Premium no-price cards, no checkout routes | Verified in repository; production visual sign-off pending |
| Staff-only public admin panel | Russian admin UI, staff-role gate, HttpOnly same-origin admin proxy, production API URL configuration | Verified in repository; production login pending |
| Caddy HTTPS and public service topology | `Caddyfile`, production Compose overlay, healthchecks, internal API/admin/site services, ports 80/443 only at Caddy | Verified in repository; live DNS/certificate deployment pending |
| Beget DNS/mailbox and public hostnames | production runbook, `production.env.example`, agreed A/CNAME plan | Requires user-sensitive Beget mailbox/DNS action |
| Reproducible encrypted package publishing | package-builder API/CLI, exact-version command, CLI tests | Verified in repository |
| Backup/restore and PostgreSQL/S3/KMS behavior | production runbook and staging-smoke tool; local Docker PostgreSQL/MinIO smoke, migration 015, exact-version/uncovered-version smoke, and backup/restore drill passed on 2026-09-18 without external KMS | Requires external staging/KMS and production retention/restore drill |
| Compiled API container/runtime entrypoint | API Dockerfile, shared-types JavaScript build, migration directory configuration, local compiled process smoke, Docker Compose staging smoke passed on 2026-09-18 | External production deployment still required |
| Installer/update integrity and clean Windows update install | native signed-manifest verification code, unsigned/self-signed bundle smoke, release-build public-key gate, and installed Windows QA VM | Requires clean-VM install/update QA; paid Authenticode is intentionally out of scope |
| Real Ren'Py process/heartbeat/crash QA | authorized The Fixer/Corrupted Kingdoms copies, native verifier test, bounded process smoke, and heartbeat lease failure-injection test passed locally | Requires real translated launch/heartbeat/crash staging |
| Monitoring/alerting and visual/accessibility QA | authenticated `/metrics` with bearer/header credentials, `x-request-id` correlation headers, Prometheus/Alertmanager starter configs, operational runbook, CI foundation, and local loader browser QA at desktop/mobile surfaces | Requires deployment QA and final localization/accessibility sign-off |

The matrix is intentionally not a production sign-off. Production sign-off requires completing every row marked “Requires live”.
