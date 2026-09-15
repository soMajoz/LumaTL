import { createCipheriv, createHash, randomBytes } from "node:crypto";
import type { ProviderArtifactGrant, TranslationPayload } from "@lumatl/shared-types";

type TranslationTable = Record<string, string>;

// Development fixtures mirror the package ids in domain.ts. Production replaces
// this map with encrypted object storage and a KMS-backed envelope key.
const demoTranslationTables = new Map<string, TranslationTable>([
  ["aurora-p-212", {
    "Welcome to Aurora Letters": "Добро пожаловать в Aurora Letters",
    "The city remembers what you forgot.": "Город помнит то, что ты забыл.",
  }],
  ["aurora-p-v3-old", {
    "Welcome to Aurora Letters": "Добро пожаловать в Aurora Letters",
    "The city remembers what you forgot.": "Город помнит то, что ты забыл.",
  }],
  ["aurora-p-v3-latest", {
    "Welcome to Aurora Letters": "Добро пожаловать в Aurora Letters",
    "The city remembers what you forgot.": "Город помнит то, что ты забыл — обновлённый перевод.",
  }],
]);

export function createProviderArtifact(packageId: string): ProviderArtifactGrant | null {
  const table = demoTranslationTables.get(packageId);
  if (!table) return null;
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(table), "utf8")), cipher.final()]);
  const payload: TranslationPayload = {
    algorithm: "aes-256-gcm",
    nonce: nonce.toString("base64url"),
    auth_tag: cipher.getAuthTag().toString("base64url"),
    ciphertext_sha256: createHash("sha256").update(ciphertext).digest("hex"),
    size: ciphertext.length,
  };
  return {
    ciphertext_base64: ciphertext.toString("base64url"),
    key_base64: key.toString("base64url"),
    payload,
  };
}
