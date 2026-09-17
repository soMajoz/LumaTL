export type RateLimitDecision = {
  allowed: boolean;
  retry_after_seconds: number;
};

export function actorRateLimitIdentity(userId: string, deviceId: string): string {
  return `actor:${userId}:${deviceId}`;
}

type Bucket = {
  started_at: number;
  count: number;
};

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly maxKeys = 10_000) {}

  consume(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitDecision {
    for (const [bucketKey, bucket] of this.buckets) {
      if (now - bucket.started_at >= windowMs) this.buckets.delete(bucketKey);
    }
    const current = this.buckets.get(key);
    const bucket = !current || now - current.started_at >= windowMs
      ? { started_at: now, count: 0 }
      : current;
    if (!current && this.buckets.size >= this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey) this.buckets.delete(oldestKey);
    }
    bucket.count += 1;
    this.buckets.set(key, bucket);
    const remainingMs = Math.max(0, bucket.started_at + windowMs - now);
    return {
      allowed: bucket.count <= limit,
      retry_after_seconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }

  clear(): void {
    this.buckets.clear();
  }
}

export function positiveEnvNumber(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const parsed = Number(env[name] ?? fallback);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
