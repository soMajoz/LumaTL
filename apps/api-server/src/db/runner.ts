import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiMigration } from "./migrations.js";

export type MigrationQueryResult = { rows: readonly Record<string, unknown>[] };

export type MigrationConnection = {
  query(text: string, values?: readonly unknown[]): Promise<MigrationQueryResult>;
  release(): void;
};

export type MigrationClient = {
  query(text: string, values?: readonly unknown[]): Promise<MigrationQueryResult>;
  connect?: () => Promise<MigrationConnection>;
};

export type MigrationReader = (migration: ApiMigration) => string;

const defaultMigrationReader: MigrationReader = (migration) => {
  const migrationName = migration.file.replace(/^migrations[\\/]/, "");
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.LUMATL_MIGRATIONS_DIR,
    join(moduleDirectory, "../../migrations"),
    join(moduleDirectory, "../../../../migrations"),
    join(process.cwd(), "apps", "api-server", "migrations"),
  ].filter((value): value is string => Boolean(value));
  const migrationsDirectory = candidates.find((directory) => existsSync(join(directory, migrationName)));
  if (!migrationsDirectory) throw new Error(`migration file not found: ${migrationName}`);
  return readFileSync(join(migrationsDirectory, migrationName), "utf8");
};

export async function applyMigrations(
  client: MigrationClient,
  migrations: readonly ApiMigration[],
  readMigration: MigrationReader = defaultMigrationReader,
): Promise<void> {
  const connection = client.connect ? await client.connect() : null;
  const runner = connection ?? client;
  try {
  await runner.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const appliedResult = await runner.query("SELECT id, checksum FROM schema_migrations ORDER BY id");
  const applied = new Map(appliedResult.rows.map((row) => [String(row.id), String(row.checksum)]));

  for (const migration of migrations) {
    const sql = readMigration(migration);
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existingChecksum = applied.get(migration.id);
    if (existingChecksum) {
      if (existingChecksum !== checksum) throw new Error(`migration checksum mismatch: ${migration.id}`);
      continue;
    }
    await runner.query("BEGIN");
    try {
      await runner.query(sql);
      await runner.query("INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)", [migration.id, checksum]);
      await runner.query("COMMIT");
      applied.set(migration.id, checksum);
    } catch (error) {
      await runner.query("ROLLBACK");
      throw error;
    }
  }
  } finally {
    connection?.release();
  }
}
