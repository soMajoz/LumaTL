import { createCipheriv, createDecipheriv, createHash, createSign, createVerify, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { LoaderUpdateManifest, TranslationKeyEnvelope, TranslationPackageManifest, TranslationPayload } from "@lumatl/shared-types";

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== "signature")
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function signManifest(manifest: Omit<TranslationPackageManifest, "signature">, privateKeyPem: string): TranslationPackageManifest {
  const { signature: _ignoredSignature, ...unsignedManifest } = manifest as Omit<TranslationPackageManifest, "signature"> & { signature?: string };
  const canonical = canonicalJson(unsignedManifest);
  const signer = createSign("RSA-SHA256");
  signer.update(canonical);
  signer.end();
  return { ...unsignedManifest, signature: signer.sign(privateKeyPem, "base64") };
}

export function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function verifyManifestSignature(manifest: TranslationPackageManifest, publicKeyPem: string): boolean {
  const { signature, ...unsignedManifest } = manifest;
  const verifier = createVerify("RSA-SHA256");
  verifier.update(canonicalJson(unsignedManifest));
  verifier.end();
  try {
    return verifier.verify(publicKeyPem, signature, "base64");
  } catch {
    return false;
  }
}

export function signLoaderUpdateManifest(manifest: Omit<LoaderUpdateManifest, "signature">, privateKeyPem: string): LoaderUpdateManifest {
  const signer = createSign("RSA-SHA256");
  signer.update(canonicalJson(manifest));
  signer.end();
  return { ...manifest, signature: signer.sign(privateKeyPem, "base64") };
}

export function verifyLoaderUpdateManifest(manifest: LoaderUpdateManifest, publicKeyPem: string): boolean {
  const { signature, ...unsignedManifest } = manifest;
  const verifier = createVerify("RSA-SHA256");
  verifier.update(canonicalJson(unsignedManifest));
  verifier.end();
  try {
    return verifier.verify(publicKeyPem, signature, "base64");
  } catch {
    return false;
  }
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

export function wrapDataKey(dataKey: Buffer, masterKey: Buffer): TranslationKeyEnvelope {
  if (dataKey.length !== 32 || masterKey.length !== 32) throw new Error("key wrapping requires 32-byte keys");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, nonce);
  const ciphertext = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  return {
    algorithm: "aes-256-gcm",
    nonce: nonce.toString("base64url"),
    auth_tag: cipher.getAuthTag().toString("base64url"),
    ciphertext_base64: ciphertext.toString("base64url"),
  };
}

export function unwrapDataKey(envelope: TranslationKeyEnvelope, masterKey: Buffer): Buffer {
  if (masterKey.length !== 32 || envelope.algorithm !== "aes-256-gcm") throw new Error("invalid key envelope");
  const decipher = createDecipheriv("aes-256-gcm", masterKey, Buffer.from(envelope.nonce, "base64url"));
  decipher.setAuthTag(Buffer.from(envelope.auth_tag, "base64url"));
  const dataKey = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext_base64, "base64url")), decipher.final()]);
  if (dataKey.length !== 32) throw new Error("invalid unwrapped data key");
  return dataKey;
}

export function writeManifest(path: string, manifest: TranslationPackageManifest): void {
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}
