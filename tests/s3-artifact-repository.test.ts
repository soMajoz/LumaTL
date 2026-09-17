import { createHash, randomBytes } from "node:crypto";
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
        payload: {
          algorithm: "aes-256-gcm",
          nonce: "n",
          auth_tag: "a",
          ciphertext_sha256: createHash("sha256").update("ciphertext").digest("hex"),
          size: Buffer.byteLength("ciphertext"),
        },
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

  it("rejects an object whose persisted package identity does not match its key", async () => {
    const client: S3ArtifactClient = {
      async send(command) {
        const input = (command as { input: { Body?: unknown } }).input;
        if (input.Body) return {};
        return {
          Body: {
            transformToString: async () => JSON.stringify({
              package_id: "package-other",
              manifest: { package_id: "package-other" },
              ciphertext_base64: "Y2lwaGVydGV4dA",
              key_envelope: {
                algorithm: "aes-256-gcm",
                nonce: "bm9uY2U",
                auth_tag: "YXV0aC10YWc",
                ciphertext_base64: "a2V5",
              },
            }),
          },
        };
      },
    };
    const repository = new S3ArtifactRepository({
      client,
      bucket: "lumatl-test",
      prefix: "artifacts",
      masterKey: randomBytes(32),
    });
    await expect(repository.get("package-1")).rejects.toThrow("package identity mismatch");
  });

  it("rejects ciphertext whose size or digest does not match the manifest before unwrapping the key", async () => {
    let kmsDecryptCalled = false;
    const client: S3ArtifactClient = {
      async send(command) {
        const input = (command as { input: { Key?: string; CiphertextBlob?: unknown } }).input;
        if (input.CiphertextBlob) {
          kmsDecryptCalled = true;
          throw new Error("KMS decrypt must not run for corrupt ciphertext");
        }
        return {
          Body: {
            transformToString: async () => JSON.stringify({
              package_id: "package-1",
              manifest: {
                package_id: "package-1",
                payload: {
                  algorithm: "aes-256-gcm",
                  nonce: "n",
                  auth_tag: "a",
                  ciphertext_sha256: "00".repeat(32),
                  size: 999,
                },
              },
              ciphertext_base64: Buffer.from("ciphertext").toString("base64url"),
              key_envelope: {
                algorithm: "aes-256-gcm",
                nonce: "bm9uY2U",
                auth_tag: "YXV0aC10YWc",
                ciphertext_base64: "a2V5",
              },
            }),
          },
        };
      },
    };
    const repository = new S3ArtifactRepository({
      client,
      bucket: "lumatl-test",
      prefix: "artifacts",
      masterKey: randomBytes(32),
    });

    await expect(repository.get("package-1")).rejects.toThrow("artifact ciphertext size mismatch");
    expect(kmsDecryptCalled).toBe(false);
  });
});
