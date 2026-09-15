import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiMigration } from "./migrations.js";

export type MigrationQueryResult = { rows: readonly Record<string, unknown>[] };

export type MigrationClient = {
  query(text: string, values?: readonly unknown[]): Promise<MigrationQueryResult>;
};

export type MigrationReader = (migration: ApiMigration) => string;

const defaultMigrationReader: MigrationReader = (migration) => {
  const migrationsDirectory = join(dirname(fileURLToPath(import.meta.url)), "../../migrations");
  return readFileSync(join(migrationsDirectory, migration.file.replace(/^migrations[\\/]/, "")), "utf8");
};

export async function applyMigrations(
  client: MigrationClient,
  migrations: readonly ApiMigration[],
  readMigration: MigrationReader = defaultMigrationReader,
): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const appliedResult = await client.query("SELECT id, checksum FROM schema_migrations ORDER BY id");
  const applied = new Map(appliedResult.rows.map((row) => [String(row.id), String(row.checksum)]));

  for (const migration of migrations) {
    const sql = readMigration(migration);
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existingChecksum = applied.get(migration.id);
    if (existingChecksum) {
      if (existingChecksum !== checksum) throw new Error(`migration checksum mismatch: ${migration.id}`);
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)", [migration.id, checksum]);
      await client.query("COMMIT");
      applied.set(migration.id, checksum);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
}
