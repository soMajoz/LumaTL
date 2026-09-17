import { describe, expect, it } from "vitest";
import { actorRateLimitIdentity, InMemoryRateLimiter, positiveEnvNumber } from "../apps/api-server/src/rate-limit";
import { consumePersistentRateLimit } from "../apps/api-server/src/db/rate-limit-repository";

describe("rate limiting", () => {
  it("blocks after the configured window quota and resets afterward", () => {
    const limiter = new InMemoryRateLimiter();
    expect(limiter.consume("ip:1", 2, 1_000, 0).allowed).toBe(true);
    expect(limiter.consume("ip:1", 2, 1_000, 1).allowed).toBe(true);
    expect(limiter.consume("ip:1", 2, 1_000, 2).allowed).toBe(false);
    expect(limiter.consume("ip:1", 2, 1_000, 1_001).allowed).toBe(true);
  });

  it("bounds the in-memory key space", () => {
    const limiter = new InMemoryRateLimiter(2);
    limiter.consume("ip:1", 10, 1_000, 0);
    limiter.consume("ip:2", 10, 1_000, 0);
    limiter.consume("ip:3", 1, 1_000, 0);
    expect(limiter.consume("ip:3", 1, 1_000, 1).allowed).toBe(false);
    expect(limiter.consume("ip:1", 1, 1_000, 1).allowed).toBe(true);
  });

  it("uses safe positive defaults for malformed environment values", () => {
    expect(positiveEnvNumber({ LIMIT: "12" }, "LIMIT", 5)).toBe(12);
    expect(positiveEnvNumber({ LIMIT: "0" }, "LIMIT", 5)).toBe(5);
    expect(positiveEnvNumber({}, "LIMIT", 5)).toBe(5);
  });

  it("keeps actor identity stable across access-token rotation", () => {
    expect(actorRateLimitIdentity("user-1", "device-1")).toBe("actor:user-1:device-1");
    expect(actorRateLimitIdentity("user-1", "device-1")).toBe(actorRateLimitIdentity("user-1", "device-1"));
  });

  it("uses an atomic parameterized persistent counter", async () => {
    const queries: Array<{ text: string; values: readonly unknown[] }> = [];
    const decision = await consumePersistentRateLimit({
      async query(text, values = []) {
        queries.push({ text, values });
        return { rows: [{ request_count: 3, window_started_at: "2026-09-16T00:00:00.000Z" }] };
      },
    }, "login:127.0.0.1", 2, 60_000);
    expect(decision.allowed).toBe(false);
    expect(queries[0].text).toContain("ON CONFLICT (bucket_key)");
    expect(queries[0].values).toEqual(["login:127.0.0.1", 60_000]);
  });
});
