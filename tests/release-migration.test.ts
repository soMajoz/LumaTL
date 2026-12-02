import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apiMigrations } from "../apps/api-server/src/db/migrations";

function readMigration(file: string): string {
  return readFileSync(join(process.cwd(), "apps/api-server/migrations", file), "utf8");
}

const sql = readMigration("001_release_workflow.sql");

describe("release workflow migration", () => {
  it("registers the migration in deterministic order", () => {
    expect(apiMigrations).toEqual([
      { id: "001_release_workflow", file: "migrations/001_release_workflow.sql" },
      { id: "002_auth_device_launch", file: "migrations/002_auth_device_launch.sql" },
      { id: "003_catalog_support_chat", file: "migrations/003_catalog_support_chat.sql" },
      { id: "004_dynamic_catalog_metadata", file: "migrations/004_dynamic_catalog_metadata.sql" },
      { id: "005_release_archive", file: "migrations/005_release_archive.sql" },
      { id: "006_staff_title_scopes", file: "migrations/006_staff_title_scopes.sql" },
      { id: "007_engine_adapters", file: "migrations/007_engine_adapters.sql" },
      { id: "008_installations_launch_journal", file: "migrations/008_installations_launch_journal.sql" },
      { id: "009_subscription_events", file: "migrations/009_subscription_events.sql" },
      { id: "010_notification_outbox", file: "migrations/010_notification_outbox.sql" },
      { id: "011_auth_revocation", file: "migrations/011_auth_revocation.sql" },
      { id: "012_rate_limit_windows", file: "migrations/012_rate_limit_windows.sql" },
      { id: "013_bug_report_resolution", file: "migrations/013_bug_report_resolution.sql" },
      { id: "014_provider_token_retention", file: "migrations/014_provider_token_retention.sql" },
      { id: "015_catalog_title_metadata", file: "migrations/015_catalog_title_metadata.sql" },
      { id: "016_auth_email_verification", file: "migrations/016_auth_email_verification.sql" },
      { id: "017_game_activity_aggregates", file: "migrations/017_game_activity_aggregates.sql" },
      { id: "018_bug_report_attachments", file: "migrations/018_bug_report_attachments.sql" },
      { id: "019_game_download_sources", file: "migrations/019_game_download_sources.sql" },
      { id: "020_support_ticket_workflow", file: "migrations/020_support_ticket_workflow.sql" },
    ]);
  });

  it("adds support categories, private messages, assignment and mail retries without dropping legacy data", () => {
    const supportSql = readMigration("020_support_ticket_workflow.sql");
    expect(supportSql).toContain("ADD COLUMN IF NOT EXISTS category");
    expect(supportSql).toContain("UPDATE bug_reports");
    expect(supportSql).toContain("ELSE 'other'");
    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS bug_report_messages");
    expect(supportSql).toContain("visibility IN ('public', 'internal')");
    expect(supportSql).toContain("assigned_user_id");
    expect(supportSql).toContain("archived_at");
    expect(supportSql).toContain("email_status");
    expect(supportSql).not.toMatch(/DROP\s+TABLE|TRUNCATE\s+TABLE/i);
  });

  it("defines release, compatibility, approval, and audit tables", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS users");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS user_roles");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS publisher_title_scopes");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS translation_releases");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS release_compatibilities");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS approval_requests");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS audit_events");
  });

  it("keeps release artifacts immutable and prevents physical publisher deletion", () => {
    expect(sql).toContain("status TEXT NOT NULL");
    expect(sql).toContain("published_at TIMESTAMPTZ");
    expect(sql).toContain("requested_by TEXT NOT NULL");
    expect(sql).toContain("ON DELETE RESTRICT");
    expect(sql).toContain("CREATE UNIQUE INDEX");
  });

  it("defines online entitlement and device-bound launch records", () => {
    const authSql = readMigration("002_auth_device_launch.sql");

    expect(authSql).toContain("CREATE TABLE IF NOT EXISTS subscriptions");
    expect(authSql).toContain("CREATE TABLE IF NOT EXISTS devices");
    expect(authSql).toContain("CREATE TABLE IF NOT EXISTS refresh_tokens");
    expect(authSql).toContain("CREATE TABLE IF NOT EXISTS launch_sessions");
    expect(authSql).toContain("release_id TEXT NOT NULL REFERENCES translation_releases(id) ON DELETE RESTRICT");
    expect(authSql).toContain("provider_token_hash TEXT NOT NULL");
    expect(authSql).toContain("fingerprint TEXT NOT NULL");
    expect(authSql).toContain("expires_at TIMESTAMPTZ NOT NULL");
  });

  it("links bug report completion to an auditable release", () => {
    const supportResolutionSql = readMigration("013_bug_report_resolution.sql");
    expect(supportResolutionSql).toContain("resolution_release_id");
    expect(supportResolutionSql).toContain("REFERENCES translation_releases(id) ON DELETE RESTRICT");
  });

  it("defines dynamic catalog, bug report, notification, and chat records", () => {
    const supportSql = readMigration("003_catalog_support_chat.sql");

    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS game_categories");
    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS game_sources");
    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS bug_reports");
    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS notifications");
    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS chat_threads");
    expect(supportSql).toContain("CREATE TABLE IF NOT EXISTS chat_messages");
    expect(supportSql).toContain("ON DELETE RESTRICT");
  });

  it("adds metadata required for dynamic launcher catalog entries", () => {
    const catalogSql = readMigration("004_dynamic_catalog_metadata.sql");
    expect(catalogSql).toContain("ALTER TABLE games ADD COLUMN IF NOT EXISTS cover_url");
    expect(catalogSql).toContain("subscription_tier");
    expect(catalogSql).toContain("translation_version");
  });

  it("adds persistent title author and description fields", () => {
    const titleMetadataSql = readMigration("015_catalog_title_metadata.sql");
    expect(titleMetadataSql).toContain("ALTER TABLE games ADD COLUMN IF NOT EXISTS author");
    expect(titleMetadataSql).toContain("ALTER TABLE games ADD COLUMN IF NOT EXISTS description");
  });

  it("adds hashed one-time email verification and password reset token storage", () => {
    const authSql = readMigration("016_auth_email_verification.sql");
    expect(authSql).toContain("email_verified_at");
    expect(authSql).toContain("CREATE TABLE IF NOT EXISTS email_verification_tokens");
    expect(authSql).toContain("CREATE TABLE IF NOT EXISTS password_reset_tokens");
    expect(authSql).toContain("token_hash TEXT PRIMARY KEY");
    expect(authSql).toContain("expires_at TIMESTAMPTZ NOT NULL");
  });

  it("keeps archived release snapshots separate and purge-auditable", () => {
    const archiveSql = readMigration("005_release_archive.sql");
    expect(archiveSql).toContain("CREATE TABLE IF NOT EXISTS translation_release_archive");
    expect(archiveSql).toContain("snapshot JSONB NOT NULL");
    expect(archiveSql).toContain("purged_at TIMESTAMPTZ");
    expect(archiveSql).toContain("artifact_issued_at");
    expect(archiveSql).toContain("ON DELETE RESTRICT");
  });

  it("supports title scopes for translator, publisher, and reviewer partners", () => {
    const staffSql = readMigration("006_staff_title_scopes.sql");
    expect(staffSql).toContain("CREATE TABLE IF NOT EXISTS staff_title_scopes");
    expect(staffSql).toContain("role TEXT NOT NULL CHECK (role IN ('translator', 'publisher', 'reviewer'))");
    expect(staffSql).toContain("ON DELETE RESTRICT");
  });

  it("keeps engine adapter requirements as explicit catalog metadata", () => {
    expect(readMigration("007_engine_adapters.sql")).toContain("adapter_id");
    expect(readMigration("007_engine_adapters.sql")).toContain("games_adapter_lookup");
    expect(readMigration("007_engine_adapters.sql")).toContain("identity_rules");
  });

  it("persists verified installations and crash-safe launch journal stages", () => {
    const sql = readMigration("008_installations_launch_journal.sql");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS game_installations");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS launch_journal");
    expect(sql).toContain("installation_id");
    expect(sql).toContain("game_started");
    expect(sql).toContain("heartbeat");
    expect(sql).toContain("ON DELETE RESTRICT");
  });

  it("deduplicates billing webhook events", () => {
    expect(readMigration("009_subscription_events.sql")).toContain("CREATE TABLE IF NOT EXISTS subscription_events");
    expect(readMigration("009_subscription_events.sql")).toContain("event_id TEXT PRIMARY KEY");
  });

  it("keeps notification delivery retryable and idempotent", () => {
    const outboxSql = readMigration("010_notification_outbox.sql");
    expect(outboxSql).toContain("CREATE TABLE IF NOT EXISTS notification_outbox");
    expect(outboxSql).toContain("status TEXT NOT NULL");
    expect(outboxSql).toContain("attempts INTEGER NOT NULL");
    expect(outboxSql).toContain("notification_outbox_pending_lookup");
  });

  it("persists access-session revocations without deleting audit history", () => {
    const authRevocationSql = readMigration("011_auth_revocation.sql");
    expect(authRevocationSql).toContain("CREATE TABLE IF NOT EXISTS revoked_access_sessions");
    expect(authRevocationSql).toContain("session_id TEXT PRIMARY KEY");
    expect(authRevocationSql).toContain("user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT");
    expect(authRevocationSql).toContain("revoked_at TIMESTAMPTZ NOT NULL");
  });

  it("defines persistent API rate-limit windows", () => {
    const rateLimitSql = readMigration("012_rate_limit_windows.sql");
    expect(rateLimitSql).toContain("CREATE TABLE IF NOT EXISTS api_rate_limit_windows");
    expect(rateLimitSql).toContain("bucket_key TEXT PRIMARY KEY");
    expect(rateLimitSql).toContain("request_count INTEGER NOT NULL");
  });

  it("removes persisted provider token hashes after launch termination", () => {
    const providerTokenSql = readMigration("014_provider_token_retention.sql");
    expect(providerTokenSql).toContain("ALTER COLUMN provider_token_hash DROP NOT NULL");
    expect(providerTokenSql).toContain("provider_token_hash = NULL");
    expect(providerTokenSql).toContain("artifact_issued_at = NULL");
    expect(providerTokenSql).toContain("status = 'active' AND expires_at <= NOW()");
    expect(providerTokenSql).toContain("WHERE status <> 'active'");
    expect(providerTokenSql).toContain("OR artifact_issued_at IS NULL");
  });
});
