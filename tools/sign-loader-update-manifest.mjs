import { createVerify } from "node:crypto";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([key]) => key !== "signature" && key !== "release_signature")
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const [inputPath, outputPath] = process.argv.slice(2);
if (!inputPath || !outputPath) {
  throw new Error("Usage: node tools/sign-loader-update-manifest.mjs <unsigned-manifest.json> <signed-manifest.json>");
}

const manifest = JSON.parse(await readFile(resolve(inputPath), "utf8"));
const { signature: _oldSignature, release_signature: _oldReleaseSignature, ...unsignedManifest } = manifest;
const requiredFields = ["channel", "version", "min_supported_version", "download_url", "sha256"];
if (requiredFields.some((field) => typeof unsignedManifest[field] !== "string")) {
  throw new Error("Manifest is missing a required signed update field.");
}
if (!Array.isArray(unsignedManifest.release_notes) || typeof unsignedManifest.release_summary !== "string") {
  throw new Error("Release summary and notes are required for launcher release news.");
}

const legacyManifest = Object.fromEntries(requiredFields.map((field) => [field, unsignedManifest[field]]));
const temporaryDirectory = await mkdtemp(resolve(tmpdir(), "lumatl-loader-sign-"));
try {
  const legacyPayloadPath = resolve(temporaryDirectory, "legacy-canonical.json");
  const releasePayloadPath = resolve(temporaryDirectory, "release-canonical.json");
  const legacyCanonical = canonicalJson(legacyManifest);
  const releaseCanonical = canonicalJson(unsignedManifest);
  await Promise.all([
    writeFile(legacyPayloadPath, legacyCanonical, { encoding: "utf8", flag: "wx" }),
    writeFile(releasePayloadPath, releaseCanonical, { encoding: "utf8", flag: "wx" }),
  ]);

  const powershellPath = resolve(dirname(fileURLToPath(import.meta.url)), "sign-loader-update-cng.ps1");
  const result = spawnSync("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", powershellPath,
    "-LegacyPayloadPath", legacyPayloadPath,
    "-ReleasePayloadPath", releasePayloadPath,
  ], { encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || "Windows certificate-store signing failed.");

  const signatures = JSON.parse(result.stdout.trim());
  const publicKeyPath = resolve(process.env.LOCALAPPDATA ?? "", "LumaTL", "signing", "launcher-update-public.pem");
  const publicKey = await readFile(publicKeyPath, "utf8");
  const verify = (payload, candidate) => {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(payload);
    verifier.end();
    return verifier.verify(publicKey, candidate, "base64");
  };
  if (!verify(legacyCanonical, signatures.signature) || !verify(releaseCanonical, signatures.release_signature)) {
    throw new Error("The local public key did not validate the generated release signatures.");
  }

  const signedManifest = {
    ...unsignedManifest,
    signature: signatures.signature,
    release_signature: signatures.release_signature,
  };
  await writeFile(resolve(outputPath), `${JSON.stringify(signedManifest, null, 2)}\n`, { encoding: "utf8" });
  process.stdout.write("Signed manifest with backward-compatible and release-metadata signatures.\n");
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
