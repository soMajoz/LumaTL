import { generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptPayload, encryptPayload, signManifest, unwrapDataKey, verifyManifestSignature, wrapDataKey } from "../tools/package-builder/src/index";
import { isValidPackageId, validateManifest } from "@lumatl/shared-types";

const base = {
  package_id: "p-1", game_id: "g-1", engine: "renpy" as const, language: "ru", package_version: "1.0.0", required_game_version: "1.0.0", tier: "vip" as const, install_strategy: "renpy_memory_provider" as const, files: [{ path: "translations/dialogue.json", sha256: "a", size: 1 }], payload: { algorithm: "aes-256-gcm" as const, nonce: "a", auth_tag: "b", ciphertext_sha256: "c", size: 1 }, signature: "sig"
};

describe("manifest validation", () => {
  it("accepts a signed Ren'Py manifest", () => expect(validateManifest(base)).toEqual([]));
  it("rejects package ids that cannot be used as artifact object keys", () => {
    expect(isValidPackageId("safe-package-1")).toBe(true);
    expect(isValidPackageId("../escape")).toBe(false);
    expect(validateManifest({ ...base, package_id: "../escape" })).toContain("package_id is invalid");
  });
  it("rejects unsafe paths and missing signature", () => {
    expect(validateManifest({ ...base, signature: "", files: [{ ...base.files[0], path: "../escape" }] })).toEqual(expect.arrayContaining(["signature is required", "invalid file path: ../escape"]));
  });

  it("encrypts payloads with AES-256-GCM without putting the key in the artifact", () => {
    const key = randomBytes(32);
    const plaintext = Buffer.from("private translation content", "utf8");
    const encrypted = encryptPayload(plaintext, key);

    expect(encrypted.ciphertext.equals(plaintext)).toBe(false);
    expect(encrypted.payload.algorithm).toBe("aes-256-gcm");
    expect(encrypted.payload.ciphertext_sha256).not.toBe("");
    expect(encrypted.payload).not.toHaveProperty("key");
    expect(decryptPayload(encrypted.ciphertext, encrypted.payload, key).toString("utf8")).toBe("private translation content");
  });

  it("rejects invalid encryption key lengths", () => {
    expect(() => encryptPayload(Buffer.from("content"), randomBytes(16))).toThrow("32-byte");
  });

  it("wraps the per-release data key without storing it in the payload", () => {
    const dataKey = randomBytes(32);
    const masterKey = randomBytes(32);
    const envelope = wrapDataKey(dataKey, masterKey);
    expect(envelope.ciphertext_base64).not.toBe("");
    expect(unwrapDataKey(envelope, masterKey)).toEqual(dataKey);
  });

  it("verifies the signed manifest before an artifact is accepted", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const signed = signManifest(base, privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(verifyManifestSignature(signed, publicKey.export({ type: "spki", format: "pem" }).toString())).toBe(true);
    expect(verifyManifestSignature({ ...signed, package_id: "tampered" }, publicKey.export({ type: "spki", format: "pem" }).toString())).toBe(false);
  });
});
