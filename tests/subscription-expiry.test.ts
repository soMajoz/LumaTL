import { describe, expect, it } from "vitest";
import { applySubscriptionEvent, cleanupExpiredRefreshTokens, createAuthStore, expireLaunchSessions, expireSubscriptions, hashOpaqueToken, login, revokeAccessSession, revokeRefreshToken } from "../apps/api-server/src/auth";

describe("subscription expiry", () => {
  it("expires active subscriptions whose end timestamp has passed", () => {
    const store = createAuthStore();
    applySubscriptionEvent(store, {
      event_id: "expiry-1",
      provider: "stripe",
      user_id: "user-demo",
      tier: "vip",
      status: "active",
      ends_at: "2026-09-15T00:00:00.000Z",
    });
    expect(expireSubscriptions(store, Date.parse("2026-09-16T00:00:00.000Z"))).toEqual(["user-demo"]);
    expect(store.users.get("user-demo")).toMatchObject({ subscription_status: "cancelled" });
  });
});

describe("auth state retention", () => {
  it("expires launch sessions and removes expired revocation markers", () => {
    const store = createAuthStore();
    const credentials = login(store, {
      email: "demo@lumatl.local",
      password: "demo-password",
      device_name: "retention-test",
      device_fingerprint: "retention-device",
    }, "secret");
    expect(credentials).not.toBeNull();
    const refreshTokenHash = credentials ? hashOpaqueToken(credentials.refresh_token) : undefined;
    expect(refreshTokenHash).toBeDefined();
    const accessSessionId = "auth-retention";
    const now = Date.now();
    revokeAccessSession(store, accessSessionId, now + 1_000);
    revokeRefreshToken(store, credentials!.refresh_token, now);
    expect(cleanupExpiredRefreshTokens(store, now + 31 * 24 * 60 * 60 * 1000)).toBe(0);
    expect(store.revokedAccessSessions.has(accessSessionId)).toBe(false);
    expect(store.revokedRefreshTokens.has(refreshTokenHash as string)).toBe(false);
    expect(expireLaunchSessions(store, now + 31 * 24 * 60 * 60 * 1000)).toBe(0);
  });
});
