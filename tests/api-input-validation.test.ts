import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

async function login(email: string, password: string, fingerprint: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password, device_name: "Input validation QA", device_fingerprint: fingerprint },
  });
  expect(response.statusCode).toBe(200);
  return response.json().access_token as string;
}

describe("API request input validation", () => {
  afterAll(async () => {
    await app.close();
  });

  it("rejects non-string and oversized authentication fields with 400", async () => {
    const malformedLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: 42, password: "password", device_fingerprint: "fingerprint" },
    });
    expect(malformedLogin.statusCode).toBe(400);

    const oversizedDeviceName = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "demo@lumatl.local",
        password: "demo-password",
        device_name: "x".repeat(129),
        device_fingerprint: "input-validation-auth",
      },
    });
    expect(oversizedDeviceName.statusCode).toBe(400);

    const malformedRefresh = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh_token: { value: "not-a-token" } },
    });
    expect(malformedRefresh.statusCode).toBe(400);
  });

  it("rejects malformed catalog and release payloads without throwing", async () => {
    const adminToken = await login("admin@lumatl.local", "admin-password", "input-validation-admin");
    const publisherToken = await login("publisher@lumatl.local", "publisher-password", "input-validation-publisher");

    const category = await app.inject({
      method: "POST",
      url: "/admin/categories",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { slug: "invalid-input-category", name: 123 },
    });
    expect(category.statusCode).toBe(400);

    const game = await app.inject({
      method: "POST",
      url: "/admin/games",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug: "invalid-input-game",
        title: "Invalid Input Game",
        engine: "renpy",
        subscription_tier: "free",
        category_ids: {},
      },
    });
    expect(game.statusCode).toBe(400);

    const release = await app.inject({
      method: "POST",
      url: "/games/game-aurora/releases",
      headers: { authorization: `Bearer ${publisherToken}` },
      payload: {
        compatibility: { kind: "exact", game_version: 3 },
        translation_version: "1.0.0",
        package_id: "invalid-input-package",
        tier: "vip",
      },
    });
    expect(release.statusCode).toBe(400);
  });

  it("rejects malformed support, chat, billing, and launch payloads with stable 400 responses", async () => {
    const userToken = await login("demo@lumatl.local", "demo-password", "input-validation-user");
    const publisherToken = await login("publisher@lumatl.local", "publisher-password", "input-validation-publisher-2");

    const report = await app.inject({
      method: "POST",
      url: "/bug-reports",
      headers: { authorization: `Bearer ${userToken}` },
      payload: { game_id: "game-aurora", game_version: "3", title: "Broken", description: { text: "not text" } },
    });
    expect(report.statusCode).toBe(400);

    const source = await app.inject({
      method: "POST",
      url: "/games/game-aurora/sources",
      headers: { authorization: `Bearer ${publisherToken}` },
      payload: { type: "publisher", display_name: "Publisher", url: 7 },
    });
    expect(source.statusCode).toBe(400);

    const thread = await app.inject({
      method: "POST",
      url: "/chat/threads",
      headers: { authorization: `Bearer ${userToken}` },
      payload: { space: { value: "users" }, visibility: "public" },
    });
    expect(thread.statusCode).toBe(400);

    const launch = await app.inject({
      method: "POST",
      url: "/launch-sessions",
      headers: { authorization: `Bearer ${userToken}` },
      payload: { game_id: {}, game_version: "3", device_id: "device-not-real" },
    });
    expect(launch.statusCode).toBe(400);

    const malformedProtocol = await app.inject({
      method: "POST",
      url: "/launch-sessions",
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        game_id: "game-aurora",
        game_version: "3",
        device_id: "device-not-real",
        provider_protocol: "one",
      },
    });
    expect(malformedProtocol.statusCode).toBe(400);

    const billing = await app.inject({
      method: "POST",
      url: "/billing/webhooks/stripe",
      payload: { event_id: "invalid-input-billing", provider: "stripe", user_id: "user-demo", tier: {}, status: "active" },
    });
    expect(billing.statusCode).toBe(400);
  });
});
