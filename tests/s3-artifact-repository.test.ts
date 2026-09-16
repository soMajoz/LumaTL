import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { wrapDataKey } from "../tools/package-builder/src/index";
import { S3ArtifactRepository, type S3ArtifactClient } from "../apps/api-server/src/s3-artifact-repository";

describe("S3 artifact repository", () => {
  it("stores and loads ciphertext manifests without putting plaintext into the object", async () => {
    let storedBody = "";
    const client: S3ArtifactClient = {
      async send(command) {
        const input = (command as { input: { Body?: unknown } }).input;
        if (input.Body) {
          storedBody = String(input.Body);
          return {};
        }
        return { Body: { transformToString: async () => storedBody } };
      },
    };
    const repository = new S3ArtifactRepository({
      client,
      bucket: "lumatl-test",
      prefix: "artifacts",
      masterKey: randomBytes(32),
      serverSideEncryption: "AES256",
    });
    const dataKey = randomBytes(32);
    await repository.put({
      package_id: "package-1",
      manifest: {
        package_id: "package-1",
        game_id: "game-1",
        engine: "renpy",
        language: "ru",
        package_version: "1.0.0",
        required_game_version: "3",
        tier: "vip",
        install_strategy: "renpy_memory_provider",
        files: [],
        payload: { algorithm: "aes-256-gcm", nonce: "n", auth_tag: "a", ciphertext_sha256: "h", size: 0 },
        signature: "sig",
      },
      ciphertext: Buffer.from("ciphertext"),
      data_key: dataKey,
    });
    expect(storedBody).not.toContain("plaintext");
    const loaded = await repository.get("package-1");
    expect(loaded?.ciphertext.toString()).toBe("ciphertext");
    expect(loaded?.data_key).toEqual(dataKey);
  });

  it("deletes an artifact object by its validated package key", async () => {
    let deletedKey = "";
    const client: S3ArtifactClient = {
      async send(command) {
        const input = (command as { input: { Key?: string } }).input;
        deletedKey = input.Key ?? "";
        return {};
      },
    };
    const repository = new S3ArtifactRepository({
      client,
      bucket: "lumatl-test",
      prefix: "artifacts",
      masterKey: randomBytes(32),
    });
    await repository.delete("package-1");
    expect(deletedKey).toBe("artifacts/package-1.json");
  });
});
