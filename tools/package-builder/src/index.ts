import { createCipheriv, createDecipheriv, createHash, createSign, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { TranslationPackageManifest, TranslationPayload } from "@lumatl/shared-types";

export function signManifest(manifest: Omit<TranslationPackageManifest, "signature">, privateKeyPem: string): TranslationPackageManifest {
  const canonical = JSON.stringify(manifest);
  const signer = createSign("RSA-SHA256");
  signer.update(canonical);
  signer.end();
  return { ...manifest, signature: signer.sign(privateKeyPem, "base64") };
}

export function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export type EncryptedPayload = {
  ciphertext: Buffer;
  payload: TranslationPayload;
};

export function encryptPayload(plaintext: Buffer, key: Buffer): EncryptedPayload {
  if (key.length !== 32) throw new Error("AES-256-GCM requires a 32-byte key");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ciphertext,
    payload: {
      algorithm: "aes-256-gcm",
      nonce: nonce.toString("base64url"),
      auth_tag: cipher.getAuthTag().toString("base64url"),
      ciphertext_sha256: createHash("sha256").update(ciphertext).digest("hex"),
      size: ciphertext.length,
    },
  };
}

export function decryptPayload(ciphertext: Buffer, payload: TranslationPayload, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error("AES-256-GCM requires a 32-byte key");
  if (createHash("sha256").update(ciphertext).digest("hex") !== payload.ciphertext_sha256) throw new Error("ciphertext hash mismatch");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(payload.nonce, "base64url"));
  decipher.setAuthTag(Buffer.from(payload.auth_tag, "base64url"));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function writeManifest(path: string, manifest: TranslationPackageManifest): void {
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}
