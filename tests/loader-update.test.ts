import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signLoaderUpdateManifest, verifyLoaderUpdateManifest } from "../tools/package-builder/src/index";

describe("signed loader updates", () => {
  it("accepts an unchanged signed manifest and rejects tampering", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const manifest = signLoaderUpdateManifest({
      channel: "stable",
      version: "0.2.0",
      min_supported_version: "0.1.0",
      download_url: "https://updates.example/lumatl-0.2.0.msi",
      sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    }, privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(verifyLoaderUpdateManifest(manifest, publicKeyPem)).toBe(true);
    expect(verifyLoaderUpdateManifest({ ...manifest, download_url: "https://evil.example/payload" }, publicKeyPem)).toBe(false);
  });
});
