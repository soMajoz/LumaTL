# LumaTL production runbook

This runbook is for the first Windows-first production deployment. It assumes:

- PostgreSQL is the source of truth for users, catalog, releases, approvals, audit, sessions, installations, notifications, and rate-limit windows.
- S3-compatible storage is used for encrypted translation artifacts.
- The launcher is built on a Windows release runner with the update public key embedded.
- Original game files are never stored or distributed by LumaTL.

## Required secrets and configuration

The API must fail closed in `NODE_ENV=production`. Provide:

- `DATABASE_URL`
- `LUMATL_AUTH_SECRET` with at least 32 random characters
- `LUMATL_MANIFEST_PUBLIC_KEY`
- `LUMATL_LOADER_UPDATE_PUBLIC_KEY`
- `LUMATL_RENPY_ADAPTER_RELEASE_SHA256` with the SHA-256 digest of the signed adapter release
- `LUMATL_BILLING_WEBHOOK_SECRET`
- `LUMATL_METRICS_TOKEN` with at least 32 random characters
- `LUMATL_ALLOWED_ORIGINS`
- `LUMATL_S3_BUCKET` plus either `LUMATL_S3_KMS_KEY_ID` or `LUMATL_ARTIFACT_MASTER_KEY`
- S3 credentials through the deployment secret manager, never through Git
- `LUMATL_SMTP_HOST`, `LUMATL_SMTP_PORT`, `LUMATL_SMTP_USER`, and
  `LUMATL_SMTP_PASSWORD` for Beget SMTP. The sender is fixed to
  `no-reply@lumatl.ru`; do not place the mailbox password in Git or in a
  Compose file.
- `LUMATL_PUBLIC_URL=https://lumatl.ru`

Use `docs/operations/production.env.example` as a checklist only. Keep the
real `.env.production` outside Git and never print it. The Beget SMTP host
and port must be copied from Beget's mailbox client-settings screen rather
than guessed; the API rejects incomplete SMTP configuration when public
registration is enabled.

The public web deployment uses the checked-in `Caddyfile` and the
`docker-compose.production.yml` overlay. The overlay adds the website,
admin panel, and Caddy to the loopback-only API/PostgreSQL staging stack;
only Caddy publishes ports 80/443. Build-time admin API configuration is
`https://api.lumatl.ru`, while the website's server-side account proxy talks
to `http://api:4317` inside the Compose network.

Before switching DNS:

1. Resolve the current Beget records and preserve MX, SPF, `autoconfig`, and
   `autodiscover` unchanged.
2. Add only:
   - `@ A <Cloud.ru public IPv4>`;
   - `www CNAME lumatl.ru` when the `www` label has no incompatible legacy
     MX/TXT records; otherwise change only its existing A record to the
     Cloud.ru public IPv4 so those legacy mail records remain untouched;
   - `api A <Cloud.ru public IPv4>`;
   - `admin A <Cloud.ru public IPv4>`.
3. Wait for authoritative and public resolver convergence.
4. Start the overlay with the explicit public-edge profile and verify Caddy
   obtains certificates for
   `lumatl.ru`, `www.lumatl.ru`, `api.lumatl.ru`, and `admin.lumatl.ru`.

The production command is:

```powershell
docker compose --env-file .env.staging --profile public-edge `
  -f docker-compose.staging.yml -f docker-compose.production.yml up -d --build
```

Do not enable the `public-edge` profile until all four DNS records point to
the Cloud.ru public address and the real Beget SMTP/ACME values are present.

The API exposes public account routes:

```text
POST /auth/register
POST /auth/verify-email
POST /auth/resend-verification
POST /auth/password-reset/request
POST /auth/password-reset/confirm
POST /auth/password/change
POST /auth/device/revoke
GET  /me/cabinet
GET  /me/bug-reports
GET  /me/bug-reports/:id
POST /me/bug-reports/:id/messages
```

Registration creates a free customer account, stores only SHA-256 hashes of
one-time tokens, requires a verified address before login, and sends generic
responses for duplicate/unknown addresses. Verification tokens expire after
24 hours; reset tokens expire after one hour; old outstanding tokens are
invalidated when a new one is issued. Password reset/change revokes refresh
tokens. The website keeps access and refresh tokens in HttpOnly cookies and
proxies browser account calls same-origin to avoid exposing bearer tokens to
React.

The support routes return only the signed-in customer's requests and public
messages. Support staff use `/admin/bug-reports`; the API applies category and
title-scope access checks before returning queue rows, messages, or attachments.

`LUMATL_PROVIDER_GRANT_CLAIM_TIMEOUT_MS` defaults to 10 minutes. It controls recovery of
database launch claims that never received a provider token; claims with a persisted
provider token are never reclaimed.

For the Windows launcher build, set `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM` in the release runner. `apps/desktop-loader/src-tauri/build.rs` rejects a release build when this value is absent.

Private signing keys, KMS credentials, database passwords, and artifact master keys must remain outside the repository.

## Database deployment

1. Provision PostgreSQL with encrypted storage, automated backups, point-in-time recovery, and restricted network access.
2. Set `DATABASE_URL` and production secrets.
3. Run the API once. Startup applies ordered migrations and validates migration checksums.
4. Create the first administrator:

```powershell
$env:DATABASE_URL = "postgres://..."
$env:LUMATL_BOOTSTRAP_EMAIL = "admin@example.com"
$env:LUMATL_BOOTSTRAP_PASSWORD = "<temporary-password>"
pnpm --filter @lumatl/api-server db:bootstrap
```

5. Remove the bootstrap password from the deployment environment after the command completes.
6. Confirm:

```powershell
Invoke-RestMethod https://api.example.com/health
Invoke-RestMethod https://api.example.com/ready
```

`/health` is liveness. `/ready` is the deployment readiness probe and checks PostgreSQL when persistence is enabled.

`/metrics` exposes Prometheus text metrics and requires the `x-lumatl-metrics-token` header in production. The API also returns an `x-request-id` correlation header; retain it in deployment logs and support reports when diagnosing a launch or upload.

## Support queue and email delivery

Startup applies migration `020_support_ticket_workflow` after the existing
catalog and support migrations. It backfills known legacy subjects into a
category and keeps unknown subjects under `other`. Customer replies and staff
notes are stored in PostgreSQL; internal notes are never included in customer
responses. Attachments remain in PostgreSQL and are limited to three files per
request, 3 MiB per file, and three files/8 MiB total per ticket, including
replies.

Support email uses the existing `LUMATL_SMTP_HOST`, `LUMATL_SMTP_PORT`,
`LUMATL_SMTP_USER`, `LUMATL_SMTP_PASSWORD`, and `LUMATL_PUBLIC_URL` settings.
Set `LUMATL_ADMIN_URL` when the staff portal is hosted somewhere other than
`https://admin.lumatl.ru`. Customer messages link to `/cabinet#support`; staff
messages link to the protected `/support` queue on the admin portal.
New-request, public-reply, and status events enter `notification_outbox` in the
same transaction as the support change. If SMTP is not configured or is down,
the ticket remains saved and its email event stays pending for retry. Emails
contain only a generic event notice and the `/cabinet#support` link; ticket
text and attachments are never mailed. Real SMTP credentials still need to be
provided by the deployment secret manager before live delivery can be confirmed.

Check queue health without selecting report bodies, email addresses, or file
content:

```sql
SELECT status, email_status, count(*)
  FROM notification_outbox
 WHERE bug_report_id IS NOT NULL
 GROUP BY status, email_status
 ORDER BY status, email_status;

SELECT id, kind, email_status, email_attempts, next_email_attempt_at,
       last_email_error, created_at
  FROM notification_outbox
 WHERE bug_report_id IS NOT NULL
   AND email_status IN ('pending', 'sending')
 ORDER BY created_at ASC
 LIMIT 100;
```

The delivery worker runs every `LUMATL_NOTIFICATION_OUTBOX_INTERVAL_MS`
(30 seconds by default). Failed SMTP attempts return to `pending` with capped
exponential delay; a worker crash leaves a `sending` claim that is recovered
after five minutes. After correcting SMTP settings, pending events resume
automatically. For an operator-approved retry of a specific event, use its
outbox ID from the query above:

```sql
UPDATE notification_outbox
   SET email_status = 'pending', email_claimed_at = NULL,
       next_email_attempt_at = NOW(), last_email_error = NULL
 WHERE id = '<outbox-id>' AND email_status = 'pending';
```

Verify the affected row count and the event kind before rerunning the update.
Do not reset an active `sending` claim: a worker may still be delivering it.
Stale claims are recovered automatically after five minutes.
For a staging acceptance check, submit a harmless request with a test account,
confirm the ticket is visible in the customer's cabinet, verify the email has
only the generic notice and cabinet link, and open the link while signed out to
confirm the cabinet still requires authentication. Do not use a real user's
report or production attachments as a delivery test.

Prometheus alert rules are provided in `docs/operations/prometheus-alerts.yml`. Configure the scrape job name as `lumatl-api` or adjust the `job` matcher when importing the rules.

For a minimal Prometheus/Alertmanager deployment, start from
`docs/operations/prometheus.yml` and `docs/operations/alertmanager.yml`.
Mount the metrics token as
`/etc/prometheus/secrets/lumatl-metrics-token`, mount
`prometheus-alerts.yml` under `/etc/prometheus/rules/`, and replace the
example API target with the private HTTPS endpoint. Prometheus can authenticate
with the standard `Authorization: Bearer` header; the API also retains the
`x-lumatl-metrics-token` form for existing probes. Configure the final
notification receiver through the deployment secret manager, not Git.

## Catalog and title onboarding

For each title:

1. Register the engine and adapter already shipped in the launcher.
2. Create the game and categories in the admin panel.
3. Set the title author/studio and short catalog description, then verify they
   render in the launcher catalog and detail view.
4. Configure title identity rules:
   - at least one expected Windows executable name;
   - at least one required title marker file;
   - paths must be relative and cannot contain `..`.
5. Publish the title only after identity rules are valid.
6. Add approved official/developer/publisher sources.
7. Assign role-specific scopes to partners:
   - `publisher` for release operations;
   - `translator` for translation/support work;
   - `reviewer` for review work.

Scopes are intentionally role-specific. A translator scope does not grant publisher approval or publication rights.

After a user confirms an installation, its path is retained as a bounded `known_installation` discovery root on that device. It is checked directly on the next scan; LumaTL does not broaden discovery into a full-disk search.

## Translation release flow

1. Build an encrypted artifact with `tools/package-builder`.
2. Sign the manifest with the release signing key.
3. Create a release for the exact original game version or approved fingerprint.
4. Upload manifest, ciphertext, and the per-release data key through the admin panel.
5. Verify the artifact authentication and signature response.
6. Submit for review.
7. Have an independent admin approve it.
8. Publish only after the approval request is approved.

The launcher chooses the newest published release for the verified exact game version. It never selects a nearby version and never exposes a translation picker.

For example, to build the translation targeting original game version `3`:

```powershell
pnpm --filter @lumatl/package-builder build
pnpm --filter @lumatl/package-builder package -- `
  --translations .\translations\title.json `
  --private-key .\secrets\release-private.pem `
  --output .\out\title-v3 `
  --package-id title-v3-1 `
  --game-id game-title `
  --game-version 3 `
  --translation-version 1.0.0 `
  --tier vip `
  --language ru
```

To support another original version, run the same command with a new `--game-version` and unique package id. The launcher will select the latest published release for the detected exact version automatically.

Regular API request bodies are capped at 1 MiB. Encrypted artifact uploads have a separate `LUMATL_ARTIFACT_BODY_LIMIT_BYTES` cap, defaulting to the base64url-expanded `LUMATL_ARTIFACT_MAX_BYTES` plus 1 MiB of JSON overhead. The upload route authenticates and checks title scope before parsing that larger body. Keep artifact limits within the API worker memory budget. The API accepts only canonical unpadded base64url for ciphertext and the 32-byte data key.

## Backup and restore

PostgreSQL:

```powershell
pg_dump --format=custom --file=lumatl-$(Get-Date -Format yyyyMMdd-HHmmss).dump $env:DATABASE_URL
pg_restore --list .\lumatl-<timestamp>.dump
```

Test restores into an isolated database regularly. A restore is not considered verified until:

1. migrations/checksums pass;
2. `/ready` returns database ready;
3. a test account can log in and refresh;
4. catalog/release selection returns an exact-version result;
5. a provider-grant can be claimed once and replay is rejected.

Artifact storage:

- enable bucket versioning;
- enable server-side encryption (`AES256` or `aws:kms`);
- enable access logging and restricted bucket policy;
- back up the metadata/database and object versions together;
- do not delete archived artifacts as part of routine retention.

## KMS rotation

1. Create the target KMS key and grant the API only `Encrypt`/`Decrypt` access required for the artifact bucket.
2. Use the super-admin rewrap operation per package:

```text
POST /admin/artifacts/:packageId/rewrap
{ "kms_key_id": "new-key-id" }
```

3. Verify the artifact ciphertext hash is unchanged after rewrap.
4. Keep the previous key available until every object has been rewrapped and restored successfully.
5. Record the rotation in the audit log and then disable the old key according to the retention policy.

Super-admin archive purge requires a non-empty reason and deletes the encrypted artifact object before removing the archive snapshot. A failed storage delete leaves the archive visible and returns an error; the audit event records the purge reason.

## Launcher release

Before publishing a launcher installer:

1. Build on a trusted Windows runner with `LUMATL_LOADER_UPDATE_PUBLIC_KEY_PEM`.
2. Calculate SHA-256 for the exact installer bytes. Paid Authenticode signing
   is intentionally not required for the current release plan; unsigned or
   locally self-signed installers are acceptable for controlled QA.
3. Sign the update manifest with the matching private key.
4. Publish the manifest and installer over HTTPS.
5. Verify the native host rejects:
   - a changed manifest;
   - a changed download URL;
   - a wrong SHA-256;
   - an HTTP URL in release mode;
   - an installer older than the installed launcher.
6. Install the unsigned or locally self-signed update on the installed clean
   Windows QA VM before release and record Windows trust-warning behavior.

The launcher never trusts the React layer for update security. Native code verifies the manifest and downloaded installer before starting it.

The Windows CI workflow also runs `tools/windows-installer-smoke.ps1`. It
builds fresh MSI and NSIS bundles with an ephemeral update key and a
test-only adapter digest, then reports their SHA-256 and Authenticode status.
This catches packaging regressions but is not a production-signed build and
does not replace installation/update testing on the Windows QA VM.

## Staging smoke checklist

The current Cloud.ru staging VM uses the encrypted local artifact repository, mounted from the `lumatl-staging-artifacts` named volume. Keep this volume name, the Compose project name, and `LUMATL_ARTIFACT_ROOT=/data/artifacts` unchanged across deployments. Do not run `docker compose down -v`, prune volumes, or configure S3 for this API as part of an ordinary deploy.

Storage migration is unresolved. An older staging Compose revision used MinIO and the `lumatl-staging-minio` volume; that volume may contain artifacts referenced by PostgreSQL, while the current local volume may contain newer uploads. No copy or reconciliation between these sources has been performed. Before changing storage, an operator with VM Docker access must inventory both volumes and the database's release/package references, take restorable snapshots, copy all referenced objects, resolve duplicate package IDs, and verify object counts and byte hashes. Then read each artifact back through the configured repository/provider validation path using the existing encryption configuration. Keep both source volumes until that verification and a restore test pass. Do not reconnect the API to MinIO just to inspect it, because that can make the current local artifacts appear missing.

The scripted version is:

```powershell
$env:LUMATL_STAGING_API_URL = "https://api.lumatl.ru"
$env:LUMATL_STAGING_EMAIL = "staging-admin@example.com"
$env:LUMATL_STAGING_PASSWORD = "<staging-password>"
$env:LUMATL_STAGING_GAME_ID = "game-title"
$env:LUMATL_STAGING_GAME_VERSION = "3"
$env:LUMATL_STAGING_UNCOVERED_GAME_VERSION = "2"
$env:LUMATL_STAGING_METRICS_TOKEN = "<same value as LUMATL_METRICS_TOKEN>"
$env:LUMATL_STAGING_ADAPTER_RELEASE_SHA256 = "<same value as LUMATL_RENPY_ADAPTER_RELEASE_SHA256>"
pnpm --filter @lumatl/staging-smoke build
pnpm --filter @lumatl/staging-smoke smoke
```

The script intentionally fails when any required environment variable is missing. It creates a short-lived launch session and checks that provider-grant replay is rejected.

The GitHub Actions workflow `.github/workflows/staging-smoke.yml` runs a
credential-free public smoke against the fixed `https://api.lumatl.ru` origin.
It does not receive staging secrets. Run the full authenticated smoke only from
a trusted local environment; its API client rejects any other origin before
making a request.

- apply migrations from an empty database;
- restart API and confirm migration checksum idempotency;
- create super-admin and partner accounts;
- assign separate publisher/translator/reviewer scopes;
- upload an exact-version `2.1.2` artifact and an exact-version `3` artifact;
- verify version `2` returns `translation_unavailable`;
- verify version `3` returns the newest published `3` release;
- archive a release and confirm it remains in the archive;
- confirm publisher cannot approve or purge;
- submit a bug report and verify title-scoped notifications;
- exercise all four chat ACLs;
- launch the Ren'Py fixture on Windows;
- confirm bootstrap cleanup, heartbeat lease failure handling, provider shutdown, and plaintext zeroization path;
- replay provider-grant and confirm rejection;
- confirm provider-token revocation after terminal launch events and verify authenticated `/metrics` plus `x-request-id` correlation;
- stop/restart API during an active session and confirm journal/housekeeping behavior;
- restore the database and artifact object version, then repeat login and launch checks.

The repository test suite does not replace this live staging checklist. The current development environment may not contain Docker, `psql`, or a running PostgreSQL/S3 service.

`docker-compose.staging.yml` provisions PostgreSQL and the API with encrypted local artifact storage. PostgreSQL and API ports bind to loopback only; the Compose variable file must remain untracked because it contains staging secrets. Keep the existing `lumatl-staging-artifacts` volume across deployments. This stack is for lightweight staging only and does not replace external S3/KMS production sign-off.

Copy `docs/operations/staging.env.example` to `.env.staging`, replace every placeholder, and keep the resulting file outside Git.
