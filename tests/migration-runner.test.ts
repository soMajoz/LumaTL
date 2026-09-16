import { describe, expect, it } from "vitest";
import { apiMigrations } from "../apps/api-server/src/db/migrations";
import { applyMigrations, type MigrationClient } from "../apps/api-server/src/db/runner";

function fakeClient(failOn?: string): { client: MigrationClient; queries: string[]; applied: Map<string, string> } {
  const queries: string[] = [];
  const applied = new Map<string, string>();
  return {
    queries,
    applied,
    client: {
      async query(text, values = []) {
        queries.push(text);
        if (failOn && text.includes(failOn)) throw new Error("database failure");
        if (text.startsWith("SELECT id, checksum")) {
          return { rows: [...applied.entries()].map(([id, checksum]) => ({ id, checksum })) };
        }
        if (text.startsWith("INSERT INTO schema_migrations")) {
          applied.set(String(values[0]), String(values[1]));
        }
        return { rows: [] };
      },
    },
  };
}

describe("PostgreSQL migration runner", () => {
  it("applies ordered migrations once and records checksums", async () => {
    const fake = fakeClient();
    await applyMigrations(fake.client, apiMigrations.slice(0, 1), () => "CREATE TABLE demo (id TEXT);");
    await applyMigrations(fake.client, apiMigrations.slice(0, 1), () => "CREATE TABLE demo (id TEXT);");

    expect(fake.applied.size).toBe(1);
    expect(fake.queries.filter((query) => query === "CREATE TABLE demo (id TEXT);")).toHaveLength(1);
    expect(fake.queries).toContain("BEGIN");
    expect(fake.queries).toContain("COMMIT");
  });

  it("reads a real migration through the default source or compiled-path fallback", async () => {
    const fake = fakeClient();
    await applyMigrations(fake.client, apiMigrations.slice(0, 1));
    expect(fake.queries.some((query) => query.includes("CREATE TABLE IF NOT EXISTS users"))).toBe(true);
  });

  it("fails closed when an applied migration changes", async () => {
    const fake = fakeClient();
    await applyMigrations(fake.client, apiMigrations.slice(0, 1), () => "CREATE TABLE demo (id TEXT);");
    await expect(applyMigrations(fake.client, apiMigrations.slice(0, 1), () => "CREATE TABLE changed (id TEXT);")).rejects.toThrow("checksum mismatch");
  });

  it("rolls back a failed migration transaction", async () => {
    const fake = fakeClient("CREATE TABLE demo");
    await expect(applyMigrations(fake.client, apiMigrations.slice(0, 1), () => "CREATE TABLE demo (id TEXT);")).rejects.toThrow("database failure");
    expect(fake.queries).toContain("ROLLBACK");
  });

  it("uses one connected client for pool-backed migration transactions", async () => {
    const queries: string[] = [];
    const connection = {
      async query(text: string) {
        queries.push(text);
        return { rows: [] };
      },
      release() { queries.push("RELEASE"); },
    };
    const pool: MigrationClient = {
      async query() { throw new Error("pool query should not be used when connect is available"); },
      async connect() { return connection; },
    };
    await applyMigrations(pool, [{ id: "001", file: "001.sql" }], () => "CREATE TABLE demo (id TEXT);");
    expect(queries).toEqual([
      expect.stringContaining("CREATE TABLE IF NOT EXISTS schema_migrations"),
      "SELECT id, checksum FROM schema_migrations ORDER BY id",
      "BEGIN",
      "CREATE TABLE demo (id TEXT);",
      "INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)",
      "COMMIT",
      "RELEASE",
    ]);
  });
});
