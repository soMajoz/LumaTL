import { describe, expect, it } from "vitest";
import { applySubscriptionEvent, createAuthStore } from "../apps/api-server/src/auth";

describe("billing subscription events", () => {
  it("applies an event once and ignores duplicate delivery", () => {
    const store = createAuthStore();
    const event = { event_id: "evt-1", provider: "stripe", user_id: "user-demo", tier: "premium" as const, status: "active" as const };
    expect(applySubscriptionEvent(store, event)).toBe(true);
    expect(applySubscriptionEvent(store, event)).toBe(false);
    expect(store.users.get("user-demo")).toMatchObject({ subscription_tier: "premium", subscription_status: "active" });
  });

  it("rejects events for unknown users without mutating the store", () => {
    const store = createAuthStore();
    expect(applySubscriptionEvent(store, { event_id: "evt-2", provider: "stripe", user_id: "missing", tier: "vip", status: "active" })).toBe(false);
  });

  it("stores an expiry timestamp that can be enforced by authentication", () => {
    const store = createAuthStore();
    applySubscriptionEvent(store, {
      event_id: "evt-expiring",
      provider: "stripe",
      user_id: "user-demo",
      tier: "vip",
      status: "active",
      ends_at: "2026-09-17T00:00:00.000Z",
    });
    expect(store.users.get("user-demo")).toMatchObject({ subscription_ends_at: "2026-09-17T00:00:00.000Z" });
  });
});
