import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apiMigrations } from "../apps/api-server/src/db/migrations";

const migrationPath = join(process.cwd(), "apps/api-server/migrations/001_release_workflow.sql");
const sql = readFileSync(migrationPath, "utf8");

describe("release workflow migration", () => {
  it("registers the migration in deterministic order", () => {
    expect(apiMigrations).toEqual([
      { id: "001_release_workflow", file: "migrations/001_release_workflow.sql" },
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
});
