import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

async function login(email: string, password: string, fingerprint: string): Promise<{ access_token: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password, device_name: "Staff catalog QA", device_fingerprint: fingerprint },
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe("staff catalog workspace", () => {
  afterAll(async () => {
    await app.close();
  });

  it("returns only scoped titles to publishers and full catalog to admins", async () => {
    const publisher = await login("publisher@lumatl.local", "publisher-password", "staff-catalog-publisher");
    const scoped = await app.inject({ method: "GET", url: "/staff/catalog", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(scoped.statusCode).toBe(200);
    expect(scoped.json().games).toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-aurora" })]));
    expect(scoped.json().games).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: "game-velvet" })]));

    const admin = await login("admin@lumatl.local", "admin-password", "staff-catalog-admin");
    const all = await app.inject({ method: "GET", url: "/staff/catalog", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(all.statusCode).toBe(200);
    expect(all.json().games.length).toBeGreaterThanOrEqual(3);
  });
});
