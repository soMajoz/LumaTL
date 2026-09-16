import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildTranslationPackage } from "../tools/package-builder/src/package";
import { decryptPayload, verifyManifestSignature } from "../tools/package-builder/src/index";

describe("publisher package builder", () => {
  it("builds an encrypted exact-version package with a signed manifest", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const built = buildTranslationPackage({
      package_id: "aurora-v3-cli",
      game_id: "game-aurora",
      game_version: "3",
      translation_version: "2.1.0",
      tier: "vip",
      language: "ru",
      translations: { "B line": "Б строка", "A line": "А строка" },
      private_key_pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    });
    expect(verifyManifestSignature(built.manifest, publicKey.export({ type: "spki", format: "pem" }).toString())).toBe(true);
    expect(built.manifest.required_game_version).toBe("3");
    expect(decryptPayload(built.ciphertext, built.manifest.payload, built.data_key).toString("utf8")).toBe('{"A line":"А строка","B line":"Б строка"}');
  });
});
