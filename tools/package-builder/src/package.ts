import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { isValidPackageId, type SubscriptionTier, type TranslationPackageManifest } from "@lumatl/shared-types";
import { encryptPayload, signManifest, type EncryptedPayload } from "./index.js";

export type TranslationTable = Record<string, string>;

export type TranslationPackageBuildInput = {
  package_id: string;
  game_id: string;
  game_version: string;
  translation_version: string;
  tier: SubscriptionTier;
  language: string;
  translations: TranslationTable;
  private_key_pem: string;
};

export type BuiltTranslationPackage = {
  manifest: TranslationPackageManifest;
  ciphertext: Buffer;
  data_key: Buffer;
};

function normalizeTable(table: TranslationTable): TranslationTable {
  return Object.fromEntries(
    Object.entries(table)
      .map(([key, value]) => [key.trim(), value])
      .filter(([key, value]) => Boolean(key) && typeof value === "string")
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

export function buildTranslationPackage(input: TranslationPackageBuildInput): BuiltTranslationPackage {
  const translations = normalizeTable(input.translations);
  if (Object.keys(translations).length === 0) throw new Error("translation table must contain at least one string");
  if (!isValidPackageId(input.package_id.trim()) || !input.game_id.trim() || !input.game_version.trim() || !input.translation_version.trim()) {
    throw new Error("package id, game id, game version and translation version are required");
  }
  const dataKey = randomBytes(32);
  const encrypted: EncryptedPayload = encryptPayload(Buffer.from(JSON.stringify(translations), "utf8"), dataKey);
  const unsignedManifest: Omit<TranslationPackageManifest, "signature"> = {
    package_id: input.package_id.trim(),
    game_id: input.game_id.trim(),
    engine: "renpy",
    language: input.language.trim() || "ru",
    package_version: input.translation_version.trim(),
    required_game_version: input.game_version.trim(),
    tier: input.tier,
    install_strategy: "renpy_memory_provider",
    files: [{
      path: "translations/table.json",
      sha256: encrypted.payload.ciphertext_sha256,
      size: encrypted.ciphertext.length,
    }],
    payload: encrypted.payload,
  };
  return {
    manifest: signManifest(unsignedManifest, input.private_key_pem),
    ciphertext: encrypted.ciphertext,
    data_key: dataKey,
  };
}

export function buildTranslationPackageFromFiles(input: Omit<TranslationPackageBuildInput, "translations"> & { translations_file: string }): BuiltTranslationPackage {
  const parsed = JSON.parse(readFileSync(input.translations_file, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("translations file must contain a JSON object");
  return buildTranslationPackage({
    ...input,
    translations: parsed as TranslationTable,
  });
}

export function writeTranslationPackage(outputDirectory: string, built: BuiltTranslationPackage): void {
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(join(outputDirectory, "manifest.json"), `${JSON.stringify(built.manifest, null, 2)}\n`, "utf8");
  writeFileSync(join(outputDirectory, "ciphertext.base64url"), built.ciphertext.toString("base64url"), "utf8");
  writeFileSync(join(outputDirectory, "data-key.base64url"), built.data_key.toString("base64url"), "utf8");
}
