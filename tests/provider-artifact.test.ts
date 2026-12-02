import { describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { decryptPayload, encryptPayload } from "../tools/package-builder/src/index";
import { ArtifactAlreadyExistsError, createFileTranslationArtifactRepository, createProviderArtifact, createTranslationArtifactRepository, seedDemoArtifacts } from "../apps/api-server/src/translation-artifacts";

describe("provider artifacts", () => {
  it("creates a fresh authenticated encryption grant for every launch", async () => {
    const repository = createTranslationArtifactRepository();
    await seedDemoArtifacts(repository);
    const first = await createProviderArtifact("aurora-p-v3-latest", repository);
    const second = await createProviderArtifact("aurora-p-v3-latest", repository);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first?.key_base64).not.toBe(second?.key_base64);

    const plaintext = decryptPayload(
      Buffer.from(first!.ciphertext_base64, "base64url"),
      first!.payload,
      Buffer.from(first!.key_base64, "base64url"),
    );
    expect(JSON.parse(plaintext.toString("utf8"))).toMatchObject({
      "Welcome to Aurora Letters": "Добро пожаловать в Aurora Letters",
    });
  });

  it("does not issue an artifact for a release without a registered payload", async () => {
    const repository = createTranslationArtifactRepository();
    expect(await createProviderArtifact("unknown-package", repository)).toBeNull();
  });

  it("zeroizes repository buffers when source artifact authentication fails", async () => {
    const ciphertext = Buffer.from("corrupted-ciphertext");
    const dataKey = randomBytes(32);
    const originalCiphertext = Buffer.from(ciphertext);
    const originalDataKey = Buffer.from(dataKey);
    const repository = {
      async get() {
        return {
          package_id: "corrupted-package",
          manifest: {
            package_id: "corrupted-package",
            game_id: "game-aurora",
            engine: "renpy" as const,
            language: "ru",
            package_version: "1.0.0",
            required_game_version: "3",
            tier: "vip" as const,
            install_strategy: "renpy_memory_provider" as const,
            files: [],
            payload: {
              algorithm: "aes-256-gcm" as const,
              nonce: Buffer.alloc(12).toString("base64url"),
              auth_tag: Buffer.alloc(16).toString("base64url"),
              ciphertext_sha256: createHash("sha256").update(ciphertext).digest("hex"),
              size: ciphertext.length,
            },
            signature: "signature",
          },
          ciphertext,
          data_key: dataKey,
        };
      },
      async put() {},
      async delete() {},
    };

    await expect(createProviderArtifact("corrupted-package", repository)).rejects.toThrow();
    expect(ciphertext).toEqual(Buffer.alloc(originalCiphertext.length));
    expect(dataKey).toEqual(Buffer.alloc(originalDataKey.length));
  });

  it("zeroizes buffers read while checking for an existing seeded artifact", async () => {
    const ciphertext = Buffer.from("stored-ciphertext");
    const dataKey = Buffer.from("stored-data-key-32-byte-material!!").subarray(0, 32);
    const repository = {
      async get() {
        return {
          package_id: "existing-package",
          manifest: {} as never,
          ciphertext,
          data_key: dataKey,
        };
      },
      async put() {},
      async delete() {},
    };

    await seedDemoArtifacts(repository);
    expect(ciphertext).toEqual(Buffer.alloc(ciphertext.length));
    expect(dataKey).toEqual(Buffer.alloc(dataKey.length));
  });

  it("zeroizes newly built buffers when artifact persistence fails", async () => {
    let capturedCiphertext: Buffer | undefined;
    let capturedDataKey: Buffer | undefined;
    const repository = {
      async get() {
        return null;
      },
      async put(input: { ciphertext: Buffer; data_key: Buffer }) {
        capturedCiphertext = input.ciphertext;
        capturedDataKey = input.data_key;
        throw new Error("storage unavailable");
      },
      async delete() {},
    };

    await expect(seedDemoArtifacts(repository)).rejects.toThrow("storage unavailable");
    expect(capturedCiphertext).toBeDefined();
    expect(capturedDataKey).toBeDefined();
    expect(capturedCiphertext).toEqual(Buffer.alloc(capturedCiphertext!.length));
    expect(capturedDataKey).toEqual(Buffer.alloc(capturedDataKey!.length));
  });

  it("rejects a persisted artifact that does not match the authoritative release", async () => {
    const repository = createTranslationArtifactRepository();
    await seedDemoArtifacts(repository);
    await expect(createProviderArtifact("aurora-p-v3-latest", repository, {
      package_id: "aurora-p-v3-latest",
      game_id: "different-game",
      translation_version: "2.0.0",
      engine: "renpy",
      tier: "vip",
      required_game_version: "3",
    })).rejects.toThrow("manifest does not match");
  });

  it("rejects a provider grant when the stored package version differs from the release", async () => {
    const repository = createTranslationArtifactRepository();
    await seedDemoArtifacts(repository);
    await expect(createProviderArtifact("aurora-p-v3-latest", repository, {
      package_id: "aurora-p-v3-latest",
      game_id: "game-aurora",
      translation_version: "3.0.0",
      engine: "renpy",
      tier: "vip",
      required_game_version: "3",
    })).rejects.toThrow("manifest does not match");
  });

  it("requires a valid manifest signature when the authoritative path is in production mode", async () => {
    const ciphertext = Buffer.from("ciphertext");
    const dataKey = Buffer.alloc(32, 5);
    const repository = {
      async get() {
        return {
          package_id: "package-1",
          manifest: {} as never,
          ciphertext,
          data_key: dataKey,
        };
      },
      async put() {},
      async delete() {},
    };
    await expect(createProviderArtifact("aurora-p-v3-latest", repository, {
      package_id: "package-1",
      game_id: "game-aurora",
      translation_version: "2.0.0",
      engine: "renpy",
      tier: "vip",
      required_game_version: "3",
      requireSignature: true,
      verifySignature: () => false,
    })).rejects.toThrow("manifest does not match");
    expect(ciphertext).toEqual(Buffer.alloc(ciphertext.length));
    expect(dataKey).toEqual(Buffer.alloc(dataKey.length));
  });

  it("persists encrypted artifacts across repository instances without leaving partial files", async () => {
    const root = await mkdtemp(`${tmpdir()}\\lumatl-artifact-restart-`);
    const masterKey = randomBytes(32);
    const dataKey = randomBytes(32);
    const payload = encryptPayload(Buffer.from('{"hello":"world"}', "utf8"), dataKey);
    const manifest = {
      package_id: "restart-package",
      game_id: "game-aurora",
      engine: "renpy" as const,
      language: "ru",
      package_version: "1.0.0",
      required_game_version: "3",
      tier: "vip" as const,
      install_strategy: "renpy_memory_provider" as const,
      files: [],
      payload: payload.payload,
      signature: "signature",
    };
    try {
      const first = createFileTranslationArtifactRepository(root, masterKey);
      await first.put({ package_id: manifest.package_id, manifest, ciphertext: payload.ciphertext, data_key: dataKey });
      const second = createFileTranslationArtifactRepository(root, masterKey);
      const restored = await second.get(manifest.package_id);
      expect(restored?.ciphertext).toEqual(payload.ciphertext);
      expect(restored?.data_key).toEqual(dataKey);
      restored?.ciphertext.fill(0);
      restored?.data_key.fill(0);
      expect((await readdir(root)).filter((name) => name.endsWith(".part"))).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not overwrite an immutable file artifact on a duplicate put", async () => {
    const root = await mkdtemp(`${tmpdir()}\\lumatl-artifact-immutable-`);
    const masterKey = randomBytes(32);
    const dataKey = randomBytes(32);
    const payload = encryptPayload(Buffer.from('{"hello":"world"}', "utf8"), dataKey);
    const manifest = {
      package_id: "immutable-package",
      game_id: "game-aurora",
      engine: "renpy" as const,
      language: "ru",
      package_version: "1.0.0",
      required_game_version: "3",
      tier: "vip" as const,
      install_strategy: "renpy_memory_provider" as const,
      files: [],
      payload: payload.payload,
      signature: "signature",
    };
    try {
      const repository = createFileTranslationArtifactRepository(root, masterKey);
      await repository.put({ package_id: manifest.package_id, manifest, ciphertext: payload.ciphertext, data_key: dataKey });
      await expect(repository.put({ package_id: manifest.package_id, manifest, ciphertext: payload.ciphertext, data_key: dataKey }))
        .rejects.toBeInstanceOf(ArtifactAlreadyExistsError);
      const restored = await repository.get(manifest.package_id);
      expect(restored?.ciphertext).toEqual(payload.ciphertext);
      restored?.ciphertext.fill(0);
      restored?.data_key.fill(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
