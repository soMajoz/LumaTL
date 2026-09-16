import { afterAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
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

  it("rejects an invalid HMAC when billing webhook verification is configured", async () => {
    process.env.LUMATL_BILLING_WEBHOOK_SECRET = "billing-secret";
    const response = await app.inject({
      method: "POST",
      url: "/billing/webhooks/stripe",
      headers: { "x-lumatl-signature": "sha256=invalid" },
      payload: { event_id: "billing-api-invalid", provider: "stripe", user_id: "user-demo", tier: "vip", status: "active" },
    });
    expect(response.statusCode).toBe(401);
    delete process.env.LUMATL_BILLING_WEBHOOK_SECRET;
  });

  it("accepts the canonical HMAC signature", async () => {
    const payload = { event_id: "billing-api-signed", provider: "stripe", user_id: "user-demo", tier: "vip", status: "active" };
    process.env.LUMATL_BILLING_WEBHOOK_SECRET = "billing-secret";
    const signature = createHmac("sha256", "billing-secret").update(JSON.stringify(payload)).digest("hex");
    const response = await app.inject({
      method: "POST",
      url: "/billing/webhooks/stripe",
      headers: { "x-lumatl-signature": `sha256=${signature}` },
      payload,
    });
    expect(response.statusCode).toBe(200);
    delete process.env.LUMATL_BILLING_WEBHOOK_SECRET;
  });
});
