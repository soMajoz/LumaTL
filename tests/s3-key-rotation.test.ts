import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { S3ArtifactRepository, type S3ArtifactClient } from "../apps/api-server/src/s3-artifact-repository";

describe("S3 envelope key rotation", () => {
  it("rewraps only the DEK envelope and keeps ciphertext unchanged", async () => {
    let storedBody = "";
    const kmsKeys = new Map<string, Buffer>();
    const client: S3ArtifactClient = {
      async send(command) {
        const input = (command as { input: Record<string, unknown> }).input;
        if (input.Body) {
          storedBody = String(input.Body);
          return {};
        }
        if (input.Plaintext) {
          const keyId = String(input.KeyId);
          const key = kmsKeys.get(keyId) ?? randomBytes(32);
          kmsKeys.set(keyId, key);
          return { CiphertextBlob: Buffer.concat([key, Buffer.from(input.Plaintext as Uint8Array)]) };
        }
        if (input.CiphertextBlob) {
          const blob = Buffer.from(input.CiphertextBlob as Uint8Array);
          return { Plaintext: blob.subarray(32) };
        }
        return { Body: { transformToString: async () => storedBody } };
      },
    };
    const repository = new S3ArtifactRepository({
      client,
      kmsClient: client,
      bucket: "lumatl-test",
      prefix: "artifacts",
      masterKey: randomBytes(32),
      kmsKeyId: "kms-key-old",
      serverSideEncryption: "aws:kms",
    });
    const manifest = {
      package_id: "package-rotation",
      game_id: "game-1",
      engine: "renpy" as const,
      language: "ru",
      package_version: "1.0.0",
      required_game_version: "3",
      tier: "vip" as const,
      install_strategy: "renpy_memory_provider" as const,
      files: [],
      payload: {
        algorithm: "aes-256-gcm" as const,
        nonce: "n",
        auth_tag: "a",
        ciphertext_sha256: createHash("sha256").update("ciphertext").digest("hex"),
        size: Buffer.byteLength("ciphertext"),
      },
      signature: "sig",
    };
    const ciphertext = Buffer.from("ciphertext");
    const dataKey = randomBytes(32);
    await repository.put({ package_id: "package-rotation", manifest, ciphertext, data_key: dataKey });
    const before = storedBody;
    await repository.rewrap("package-rotation", "kms-key-new");
    expect(storedBody).not.toBe(before);
    const loaded = await repository.get("package-rotation");
    expect(loaded?.ciphertext).toEqual(ciphertext);
    expect(loaded?.data_key).toEqual(dataKey);
  });
});
