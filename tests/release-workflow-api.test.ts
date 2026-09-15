import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

async function login(email: string, password: string, fingerprint: string): Promise<{ access_token: string }> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email, password, device_name: "Release QA", device_fingerprint: fingerprint },
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

describe("release workflow API", () => {
  afterAll(async () => {
    await app.close();
  });

  it("keeps publisher changes scoped and requires admin approval before publication and archive", async () => {
    const publisher = await login("publisher@lumatl.local", "publisher-password", "release-publisher-device");
    const created = await app.inject({
      method: "POST",
      url: "/games/game-aurora/releases",
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: {
        compatibility: { kind: "exact", game_version: "3" },
        translation_version: "4.0.0",
        package_id: "aurora-package-4",
        tier: "vip",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().release).toMatchObject({ status: "uploaded", created_by: "user-publisher" });
    const releaseId = created.json().release.id as string;

    const submitted = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { action: "submit_for_review" },
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json().release.status).toBe("pending_review");

    const forbiddenPublish = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { action: "publish" },
    });
    expect(forbiddenPublish.statusCode).toBe(409);

    const admin = await login("admin@lumatl.local", "admin-password", "release-admin-device");
    const approved = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { action: "approve" },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().release.status).toBe("approved");

    const publishRequest = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { action: "publish" },
    });
    expect(publishRequest.statusCode).toBe(202);
    expect(publishRequest.json().approval_request).toMatchObject({ kind: "publish", status: "pending", requested_by: "user-publisher" });

    const published = await app.inject({
      method: "POST",
      url: `/approval-requests/${publishRequest.json().approval_request.id}/decide`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { decision: "approve" },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json().release.status).toBe("published");

    const withdrawRequest = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { action: "withdraw" },
    });
    expect(withdrawRequest.statusCode).toBe(202);
    const withdrawn = await app.inject({
      method: "POST",
      url: `/approval-requests/${withdrawRequest.json().approval_request.id}/decide`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { decision: "approve" },
    });
    expect(withdrawn.json().release.status).toBe("withdrawn");

    const archiveRequest = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: { action: "archive" },
    });
    expect(archiveRequest.statusCode).toBe(202);
    const archived = await app.inject({
      method: "POST",
      url: `/approval-requests/${archiveRequest.json().approval_request.id}/decide`,
      headers: { authorization: `Bearer ${admin.access_token}` },
      payload: { decision: "approve" },
    });
    expect(archived.json().release.status).toBe("archived");

    const deleted = await app.inject({ method: "DELETE", url: `/releases/${releaseId}`, headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(deleted.statusCode).toBe(404);
  });
});
