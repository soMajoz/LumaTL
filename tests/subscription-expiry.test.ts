import { describe, expect, it } from "vitest";
import { applySubscriptionEvent, createAuthStore, expireSubscriptions } from "../apps/api-server/src/auth";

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
