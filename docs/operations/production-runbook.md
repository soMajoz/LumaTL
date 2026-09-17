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

Prometheus alert rules are provided in `docs/operations/prometheus-alerts.yml`. Configure the scrape job name as `lumatl-api` or adjust the `job` matcher when importing the rules.

## Catalog and title onboarding

For each title:

1. Register the engine and adapter already shipped in the launcher.
2. Create the game and categories in the admin panel.
3. Configure title identity rules:
   - at least one expected Windows executable name;
   - at least one required title marker file;
   - paths must be relative and cannot contain `..`.
4. Publish the title only after identity rules are valid.
5. Add approved official/developer/publisher sources.
6. Assign role-specific scopes to partners:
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

Artifact uploads are limited by `LUMATL_ARTIFACT_MAX_BYTES` and `LUMATL_API_BODY_LIMIT_BYTES`. Keep these limits below the API worker memory budget and size them for the largest supported translation package plus JSON/base64 overhead. The API accepts only canonical unpadded base64url for ciphertext and the 32-byte data key.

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
2. Authenticode-sign MSI/EXE artifacts.
3. Calculate SHA-256 for the exact installer bytes.
4. Sign the update manifest with the matching private key.
5. Publish the manifest and installer over HTTPS.
6. Verify the native host rejects:
   - a changed manifest;
   - a changed download URL;
   - a wrong SHA-256;
   - an HTTP URL in release mode;
   - an installer older than the installed launcher.
7. Install the update on a clean Windows VM before release.

The launcher never trusts the React layer for update security. Native code verifies the manifest and downloaded installer before starting it.

## Staging smoke checklist

Run in a staging environment with real PostgreSQL and S3-compatible storage:

The scripted version is:

```powershell
$env:LUMATL_STAGING_API_URL = "https://staging-api.example.com"
$env:LUMATL_STAGING_EMAIL = "staging-admin@example.com"
$env:LUMATL_STAGING_PASSWORD = "<staging-password>"
$env:LUMATL_STAGING_GAME_ID = "game-title"
$env:LUMATL_STAGING_GAME_VERSION = "3"
$env:LUMATL_STAGING_METRICS_TOKEN = "<same value as LUMATL_METRICS_TOKEN>"
$env:LUMATL_STAGING_ADAPTER_RELEASE_SHA256 = "<same value as LUMATL_RENPY_ADAPTER_RELEASE_SHA256>"
pnpm --filter @lumatl/staging-smoke build
pnpm --filter @lumatl/staging-smoke smoke
```

The script intentionally fails when any required environment variable is missing. It creates a short-lived launch session and checks that provider-grant replay is rejected.

The same runner can be started manually from the Windows GitHub Actions workflow
`.github/workflows/staging-smoke.yml`. It uses the `staging` environment secrets
`LUMATL_STAGING_PASSWORD`, `LUMATL_METRICS_TOKEN`, and
`LUMATL_RENPY_ADAPTER_RELEASE_SHA256`; it does not provision or mutate
infrastructure.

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

`docker-compose.staging.yml` provisions PostgreSQL, MinIO, bucket bootstrap, and the API container with `LUMATL_HOST=0.0.0.0`. Keep the Compose variable file untracked; it contains staging secrets.

Copy `docs/operations/staging.env.example` to `.env.staging`, replace every placeholder, and keep the resulting file outside Git.
