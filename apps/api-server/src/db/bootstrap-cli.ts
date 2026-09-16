import { createPostgresPool } from "./client.js";
import { apiMigrations } from "./migrations.js";
import { applyMigrations } from "./runner.js";
import { bootstrapSuperAdmin } from "./bootstrap.js";

const databaseUrl = process.env.DATABASE_URL;
const email = process.env.LUMATL_BOOTSTRAP_EMAIL;
const password = process.env.LUMATL_BOOTSTRAP_PASSWORD;
if (!databaseUrl || !email || !password) {
  throw new Error("DATABASE_URL, LUMATL_BOOTSTRAP_EMAIL and LUMATL_BOOTSTRAP_PASSWORD are required");
}

const pool = createPostgresPool({ connectionString: databaseUrl });
try {
  await applyMigrations(pool, apiMigrations);
  const result = await bootstrapSuperAdmin(pool, { email, password });
  console.log(`LumaTL super-admin ready: ${result.email} (${result.user_id})`);
} finally {
  await pool.end();
}
