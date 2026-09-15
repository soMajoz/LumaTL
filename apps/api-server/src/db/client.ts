import { Pool, type PoolConfig } from "pg";

export function createPostgresPool(config: PoolConfig = {}): Pool {
  const connectionString = config.connectionString ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for PostgreSQL persistence");
  return new Pool({
    connectionString,
    max: Number(process.env.LUMATL_DB_POOL_SIZE ?? 10),
    idleTimeoutMillis: 30_000,
    ...config,
  });
}
