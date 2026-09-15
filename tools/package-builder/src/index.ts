import { createHash, createSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { TranslationPackageManifest } from "@lumatl/shared-types";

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

export function writeManifest(path: string, manifest: TranslationPackageManifest): void {
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}
