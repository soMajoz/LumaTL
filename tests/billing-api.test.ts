import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

describe("billing webhook API", () => {
  afterAll(async () => {
    await app.close();
  });

  it("applies an idempotent subscription event to the online entitlement state", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/billing/webhooks/stripe",
      payload: { event_id: "billing-api-1", provider: "stripe", user_id: "user-demo", tier: "premium", status: "active" },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true, duplicate: false });

    const duplicate = await app.inject({
      method: "POST",
      url: "/billing/webhooks/stripe",
      payload: { event_id: "billing-api-1", provider: "stripe", user_id: "user-demo", tier: "premium", status: "active" },
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toEqual({ ok: true, duplicate: true });

    const me = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "demo@lumatl.local", password: "demo-password", device_name: "Billing QA", device_fingerprint: "billing-api-device" },
    });
    expect(me.json().user.subscription_tier).toBe("premium");
  });
});
