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
    ]);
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
    expect(authSql).toContain("fingerprint TEXT NOT NULL");
    expect(authSql).toContain("expires_at TIMESTAMPTZ NOT NULL");
  });
});
