import { afterAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { app } from "../apps/api-server/src/server";
import { encryptPayload, signManifest } from "../tools/package-builder/src/index";

async function loginAdmin(): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: {
      email: "admin@lumatl.local",
      password: "admin-password",
      device_name: "The Fixer admin QA",
      device_fingerprint: `the-fixer-admin-${randomUUID()}`,
    },
  });
  expect(response.statusCode).toBe(200);
  return response.json().access_token as string;
}

describe("The Fixer admin card lifecycle", () => {
  afterAll(async () => {
    await app.close();
  });

  it("creates a draft card without a translation release, then publishes only the card", async () => {
    const token = await loginAdmin();
    const id = `game-the-fixer-qa-${randomUUID().slice(0, 8)}`;
    const created = await app.inject({
      method: "POST",
      url: "/admin/games",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        id,
        slug: id,
        title: "The Fixer",
        author: "Authorized QA fixture",
        description: "Staging publication test card.",
        engine: "renpy",
        adapter_id: "renpy-memory-provider",
        identity_rules: {
          executable_names: ["TheFixer.exe", "TheFixer-32.exe"],
          required_files: ["game/script_version.txt"],
        },
        category_ids: [],
        subscription_tier: "free",
        translation_version: "0.0.0",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().game).toMatchObject({ id, status: "draft", translation_version: "0.0.0" });

    const draftCatalog = await app.inject({ method: "GET", url: "/catalog" });
    expect(draftCatalog.json().games.some((game: { id: string }) => game.id === id)).toBe(false);

    const published = await app.inject({
      method: "PATCH",
      url: `/admin/games/${id}/status`,
      headers: { authorization: `Bearer ${token}` },
      payload: { status: "published" },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json().game.status).toBe("published");

    const publicCatalog = await app.inject({ method: "GET", url: "/catalog" });
    expect(publicCatalog.json().games.find((game: { id: string }) => game.id === id)).toMatchObject({
      id,
      title: "The Fixer",
      translation_version: "0.0.0",
    });

    const selection = await app.inject({
      method: "GET",
      url: `/games/${id}/translation?version=7.5.3`,
    });
    expect(selection.statusCode).toBe(200);
    const selected = selection.json().selection;
    expect(selected?.release ?? null).toBeNull();
    expect(selected?.reason ?? "no_published_release").toBe("no_published_release");

    const publisherLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "publisher@lumatl.local",
        password: "publisher-password",
        device_name: "The Fixer publisher QA",
        device_fingerprint: `the-fixer-publisher-${randomUUID()}`,
      },
    });
    expect(publisherLogin.statusCode).toBe(200);
    const publisherToken = publisherLogin.json().access_token as string;
    const scope = await app.inject({
      method: "PATCH",
      url: `/admin/users/user-publisher/title-scopes/${id}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { role: "publisher", enabled: true },
    });
    expect(scope.statusCode).toBe(200);

    const dataKey = randomUUID().replaceAll("-", "").padEnd(32, "0").slice(0, 32);
    const key = Buffer.from(dataKey, "utf8");
    const packageId = `${id}-ru-v1`;
    const translationTable = {
      "Hello {name}": "Привет, {name}",
      "The Fixer": "The Fixer",
    };
    const encrypted = encryptPayload(Buffer.from(JSON.stringify(translationTable), "utf8"), key);
    const signingKeys = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const manifest = signManifest({
      package_id: packageId,
      game_id: id,
      engine: "renpy",
      language: "ru",
      package_version: "0.3.6.37-ru.1",
      required_game_version: "7.5.3",
      tier: "free",
      install_strategy: "renpy_memory_provider",
      files: [{ path: "translations/table.json", sha256: encrypted.payload.ciphertext_sha256, size: encrypted.ciphertext.length }],
      payload: encrypted.payload,
    }, signingKeys.privateKey);
    const createdRelease = await app.inject({
      method: "POST",
      url: `/games/${id}/releases`,
      headers: { authorization: `Bearer ${publisherToken}` },
      payload: {
        compatibility: { kind: "exact", game_version: "7.5.3" },
        translation_version: "0.3.6.37-ru.1",
        package_id: packageId,
        tier: "free",
      },
    });
    expect(createdRelease.statusCode).toBe(201);
    const releaseId = createdRelease.json().release.id as string;
    const artifact = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/artifact`,
      headers: { authorization: `Bearer ${publisherToken}` },
      payload: {
        manifest,
        ciphertext_base64: encrypted.ciphertext.toString("base64url"),
        data_key_base64: key.toString("base64url"),
      },
    });
    expect(artifact.statusCode).toBe(201);
    const submitted = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${publisherToken}` },
      payload: { action: "submit_for_review" },
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json().release.status).toBe("pending_review");

    const approved = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "approve" },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().release.status).toBe("approved");
    const publishedRelease = await app.inject({
      method: "POST",
      url: `/releases/${releaseId}/actions`,
      headers: { authorization: `Bearer ${token}` },
      payload: { action: "publish" },
    });
    expect(publishedRelease.statusCode).toBe(200);
    expect(publishedRelease.json().release.status).toBe("published");

    const catalogAfterRelease = await app.inject({ method: "GET", url: "/catalog" });
    expect(catalogAfterRelease.json().games.find((game: { id: string }) => game.id === id)?.translation_version).toBe("0.3.6.37-ru.1");
    const selectedRelease = await app.inject({
      method: "GET",
      url: `/games/${id}/translation?version=7.5.3`,
    });
    expect(selectedRelease.statusCode).toBe(200);
    expect(selectedRelease.json().selection.release?.id).toBe(releaseId);
  });
});
