import { afterAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { app } from "../apps/api-server/src/server";
import { encryptPayload } from "../tools/package-builder/src/index";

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

    const dataKey = randomBytes(32);
    const encrypted = encryptPayload(Buffer.from(JSON.stringify({ "Missing line": "Пропущенная строка" }), "utf8"), dataKey);
    const manifest = {
      package_id: "aurora-package-4",
      game_id: "game-aurora",
      engine: "renpy" as const,
      language: "ru",
      package_version: "4.0.0",
      required_game_version: "3",
      tier: "vip" as const,
      install_strategy: "renpy_memory_provider" as const,
      files: [{ path: "translations/table.json", sha256: encrypted.payload.ciphertext_sha256, size: encrypted.ciphertext.length }],
      payload: encrypted.payload,
      signature: "test-signature",
    };
    const mismatchedVersion = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/artifact`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: {
        manifest: { ...manifest, package_version: "3.9.9" },
        ciphertext_base64: encrypted.ciphertext.toString("base64url"),
        data_key_base64: dataKey.toString("base64url"),
      },
    });
    expect(mismatchedVersion.statusCode).toBe(400);
    expect(mismatchedVersion.json().details).toContain("manifest package version does not match release translation version");

    const uploadedArtifact = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/artifact`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: {
        manifest,
        ciphertext_base64: encrypted.ciphertext.toString("base64url"),
        data_key_base64: dataKey.toString("base64url"),
      },
    });
    expect(uploadedArtifact.statusCode).toBe(201);
    expect(uploadedArtifact.json().release.status).toBe("validating");

    const replayedArtifact = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/artifact`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: {
        manifest,
        ciphertext_base64: encrypted.ciphertext.toString("base64url"),
        data_key_base64: dataKey.toString("base64url"),
      },
    });
    expect(replayedArtifact.statusCode).toBe(200);
    expect(replayedArtifact.json().release.status).toBe("validating");

    const differentKey = randomBytes(32);
    const differentEncrypted = encryptPayload(Buffer.from(JSON.stringify({ "Missing line": "Другой вариант" }), "utf8"), differentKey);
    const differentManifest = { ...manifest, payload: differentEncrypted.payload };
    const conflictingArtifact = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/artifact`,
      headers: { authorization: `Bearer ${publisher.access_token}` },
      payload: {
        manifest: differentManifest,
        ciphertext_base64: differentEncrypted.ciphertext.toString("base64url"),
        data_key_base64: differentKey.toString("base64url"),
      },
    });
    expect(conflictingArtifact.statusCode).toBe(409);
    expect(conflictingArtifact.json().error).toBe("artifact_already_exists");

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

    const anonymousSelection = await app.inject({ method: "GET", url: "/games/game-aurora/translation?version=3" });
    expect(anonymousSelection.statusCode).toBe(200);
    expect(anonymousSelection.json().selection).toMatchObject({ release: null, reason: "no_entitled_release" });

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

    const archiveList = await app.inject({
      method: "GET",
      url: "/release-archives",
      headers: { authorization: `Bearer ${admin.access_token}` },
    });
    expect(archiveList.statusCode).toBe(200);
    expect(archiveList.json().archives).toEqual(expect.arrayContaining([expect.objectContaining({ release_id: releaseId })]));

    const superAdmin = await login("superadmin@lumatl.local", "superadmin-password", "release-super-admin-device");
    const archiveId = archiveList.json().archives.find((archive: { release_id: string }) => archive.release_id === releaseId).id as string;
    const purged = await app.inject({
      method: "POST",
      url: `/release-archives/${archiveId}/purge`,
      headers: { authorization: `Bearer ${superAdmin.access_token}` },
      payload: { reason: "Retention policy approved" },
    });
    expect(purged.statusCode).toBe(200);
    expect(purged.json().archive).toMatchObject({ release_id: releaseId, purged_by: "user-super-admin" });
    const artifactAfterPurge = await app.inject({
      method: "POST",
      url: `/launch-sessions/${"missing-after-purge"}/provider-grant`,
      headers: { authorization: `Bearer ${publisher.access_token}`, "x-lumatl-native": "1" },
    });
    expect(artifactAfterPurge.statusCode).toBe(404);

    const deleted = await app.inject({ method: "DELETE", url: `/releases/${releaseId}`, headers: { authorization: `Bearer ${publisher.access_token}` } });
    expect(deleted.statusCode).toBe(404);
  });
});
