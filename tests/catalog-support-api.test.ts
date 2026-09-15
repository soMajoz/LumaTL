import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

async function login(email: string, password: string, fingerprint: string): Promise<{ access_token: string; device: { id: string } }> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password, device_name: "Support QA", device_fingerprint: fingerprint },
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe("catalog, sources, reports, and chat API", () => {
  afterAll(async () => {
    await app.close();
  });

  it("serves taxonomy and approved sources without a launcher release", async () => {
    const taxonomy = await app.inject({ method: "GET", url: "/catalog/taxonomy" });
    expect(taxonomy.statusCode).toBe(200);
    expect(taxonomy.json().categories).toEqual(expect.arrayContaining([expect.objectContaining({ slug: "narrative" })]));

    const sources = await app.inject({ method: "GET", url: "/games/game-aurora/sources" });
    expect(sources.statusCode).toBe(200);
    expect(sources.json().sources).toEqual([expect.objectContaining({ id: "source-aurora-official", status: "approved" })]);
  });

  it("keeps publisher source proposals pending until an admin approves them", async () => {
    const publisher = await login("publisher@lumatl.local", "publisher-password", "publisher-source-device");
    const proposed = await app.inject({
      method: "POST",
      url: "/games/game-aurora/sources",
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { type: "publisher", display_name: "Publisher page", url: "https://publisher.example/aurora" },
    });
    expect(proposed.statusCode).toBe(201);
    expect(proposed.json().source.status).toBe("pending");

    const hidden = await app.inject({ method: "GET", url: "/games/game-aurora/sources" });
    expect(hidden.json().sources).not.toEqual(expect.arrayContaining([expect.objectContaining({ display_name: "Publisher page" })]));

    const admin = await login("admin@lumatl.local", "admin-password", "admin-source-device");
    const approved = await app.inject({
      method: "PATCH",
      url: `/sources/${proposed.json().source.id}/status`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { status: "approved" },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().source.status).toBe("approved");
  });

  it("creates an exact-version bug report and routes staff notifications", async () => {
    const user = await login("demo@lumatl.local", "demo-password", "bug-device");
    const response = await app.inject({
      method: "POST",
      url: "/bug-reports",
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: {
        game_id: "game-aurora",
        game_version: "3",
        release_id: "aurora-v3-latest",
        title: "Missing menu translation",
        description: "One menu item is still English.",
        diagnostic_consent: false,
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ report: { status: "new", game_version: "3", release_id: "aurora-v3-latest" }, notifications_created: 2 });

    const publisher = await login("publisher@lumatl.local", "publisher-password", "bug-publisher-device");
    const notifications = await app.inject({ method: "GET", url: "/notifications", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(notifications.json().notifications).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "bug_report" })]));

    const admin = await login("admin@lumatl.local", "admin-password", "bug-admin-device");
    const adminReports = await app.inject({ method: "GET", url: "/admin/bug-reports", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminReports.json().bug_reports).toEqual(expect.arrayContaining([expect.objectContaining({ id: response.json().report.id })]));
    const adminNotifications = await app.inject({ method: "GET", url: "/admin/notifications", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminNotifications.json().notifications).toEqual(expect.arrayContaining([expect.objectContaining({ report_id: response.json().report.id })]));
  });

  it("exposes only the chat spaces allowed by the account role", async () => {
    const user = await login("demo@lumatl.local", "demo-password", "chat-user-device");
    const userSpaces = await app.inject({ method: "GET", url: "/chat/spaces", headers: { authorization: `Bearer ${user.access_token}` } });
    expect(userSpaces.json().spaces.map((item: { space: string }) => item.space)).toEqual(["users"]);

    const admin = await login("admin@lumatl.local", "admin-password", "chat-admin-device");
    const adminSpaces = await app.inject({ method: "GET", url: "/chat/spaces", headers: { authorization: `Bearer ${admin.access_token}` } });
    expect(adminSpaces.json().spaces.map((item: { space: string }) => item.space)).toEqual(["administration", "publishers", "users", "moderation"]);

    const thread = await app.inject({
      method: "POST",
      url: "/chat/threads",
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: { space: "users", visibility: "public", game_id: "game-aurora" },
    });
    expect(thread.statusCode).toBe(201);
    const message = await app.inject({
      method: "POST",
      url: `/chat/threads/${thread.json().thread.id}/messages`,
      headers: { authorization: `Bearer ${user.access_token}` },
      payload: { body: "Is this line supposed to be translated?" },
    });
    expect(message.statusCode).toBe(201);

    const publisher = await login("publisher@lumatl.local", "publisher-password", "chat-publisher-device");
    const publisherSpaces = await app.inject({ method: "GET", url: "/chat/spaces", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(publisherSpaces.json().spaces.map((item: { space: string }) => item.space)).toEqual(["publishers", "users"]);
    const publisherThreads = await app.inject({ method: "GET", url: "/chat/threads?space=users", headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(publisherThreads.json().threads).toEqual(expect.arrayContaining([expect.objectContaining({ id: thread.json().thread.id })]));
    const messages = await app.inject({ method: "GET", url: `/chat/threads/${thread.json().thread.id}/messages`, headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(messages.json().messages).toEqual(expect.arrayContaining([expect.objectContaining({ body: "Is this line supposed to be translated?" })]));
  });
});
