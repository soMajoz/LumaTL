import type { RateLimitDecision } from "../rate-limit.js";

export type RateLimitRepositoryClient = {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: readonly Record<string, unknown>[] }>;
};

export async function consumePersistentRateLimit(
  client: RateLimitRepositoryClient,
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitDecision> {
  const result = await client.query(
    `INSERT INTO api_rate_limit_windows (bucket_key, window_started_at, request_count, updated_at)
     VALUES ($1, NOW(), 1, NOW())
     ON CONFLICT (bucket_key) DO UPDATE
       SET window_started_at = CASE
             WHEN api_rate_limit_windows.window_started_at + ($2::double precision * INTERVAL '1 millisecond') <= NOW()
               THEN NOW()
             ELSE api_rate_limit_windows.window_started_at
           END,
           request_count = CASE
             WHEN api_rate_limit_windows.window_started_at + ($2::double precision * INTERVAL '1 millisecond') <= NOW()
               THEN 1
             ELSE api_rate_limit_windows.request_count + 1
           END,
           updated_at = NOW()
     RETURNING request_count, window_started_at`,
    [key, windowMs],
  );
  const row = result.rows[0];
  const count = Number(row?.request_count ?? limit + 1);
  const startedAt = Date.parse(String(row?.window_started_at ?? new Date().toISOString()));
  const retryAfterMs = Math.max(0, startedAt + windowMs - Date.now());
  return {
    allowed: count <= limit,
    retry_after_seconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
  };
}

export async function cleanupRateLimitWindows(client: RateLimitRepositoryClient, olderThanMs: number): Promise<number> {
  const result = await client.query(
    `DELETE FROM api_rate_limit_windows
      WHERE updated_at < NOW() - ($1::double precision * INTERVAL '1 millisecond')
      RETURNING bucket_key`,
    [olderThanMs],
  );
  return result.rows.length;
}
