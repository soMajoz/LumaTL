import { randomBytes } from "node:crypto";
import { createHash } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { normalizeGameVersion, validateManifest, type EngineId, type ProviderArtifactGrant, type SubscriptionTier, type TranslationPackageManifest, type TranslationPayload } from "@lumatl/shared-types";
import { decryptPayload, encryptPayload, unwrapDataKey, wrapDataKey } from "../../../tools/package-builder/src/index.js";

export type StoredTranslationArtifact = {
  package_id: string;
  manifest: TranslationPackageManifest;
  ciphertext: Buffer;
  data_key: Buffer;
};

export type TranslationArtifactRepository = {
  get(packageId: string): Promise<StoredTranslationArtifact | null>;
  put(input: { package_id: string; manifest: TranslationPackageManifest; ciphertext: Buffer; data_key: Buffer }): Promise<void>;
  delete(packageId: string): Promise<void>;
};

export class ArtifactAlreadyExistsError extends Error {
  readonly code = "artifact_already_exists";

  constructor() {
    super("artifact already exists");
    this.name = "ArtifactAlreadyExistsError";
  }
}

export type ProviderArtifactExpectation = {
  package_id: string;
  game_id: string;
  translation_version: string;
  engine: EngineId;
  tier: SubscriptionTier;
  required_game_version?: string;
  requireSignature?: boolean;
  verifySignature?: (manifest: TranslationPackageManifest) => boolean;
};

export function decodeBase64UrlStrict(value: string, maxBytes?: number): Buffer | null {
  if (typeof value !== "string" || !value || value.includes("=") || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length === 0 || decoded.toString("base64url") !== value) return null;
  if (maxBytes !== undefined && decoded.length > maxBytes) return null;
  return decoded;
}

export function assertCiphertextIntegrity(manifest: TranslationPackageManifest, ciphertext: Buffer): void {
  if (manifest.payload?.algorithm !== "aes-256-gcm") {
    throw new Error("artifact payload encryption is invalid");
  }
  if (manifest.payload.size !== ciphertext.length) {
    throw new Error("artifact ciphertext size mismatch");
  }
  const expectedHash = manifest.payload.ciphertext_sha256;
  const actualHash = createHash("sha256").update(ciphertext).digest("hex");
  if (typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/i.test(expectedHash) || actualHash !== expectedHash.toLowerCase()) {
    throw new Error("artifact ciphertext hash mismatch");
  }
}

type PersistedArtifact = {
  package_id: string;
  manifest: TranslationPackageManifest;
  ciphertext_base64: string;
  key_envelope: TranslationPackageManifest["key_envelope"];
};

class MemoryArtifactRepository implements TranslationArtifactRepository {
  private readonly records = new Map<string, StoredTranslationArtifact>();

  async get(packageId: string): Promise<StoredTranslationArtifact | null> {
    const record = this.records.get(packageId);
    return record ? { ...record, ciphertext: Buffer.from(record.ciphertext), data_key: Buffer.from(record.data_key) } : null;
  }

  async put(input: { package_id: string; manifest: TranslationPackageManifest; ciphertext: Buffer; data_key: Buffer }): Promise<void> {
    if (this.records.has(input.package_id)) throw new ArtifactAlreadyExistsError();
    this.records.set(input.package_id, { ...input, ciphertext: Buffer.from(input.ciphertext), data_key: Buffer.from(input.data_key) });
  }

  async delete(packageId: string): Promise<void> {
    this.records.delete(packageId);
  }
}

class FileArtifactRepository implements TranslationArtifactRepository {
  constructor(private readonly root: string, private readonly masterKey: Buffer) {}

  private path(packageId: string): string {
    if (!/^[a-zA-Z0-9._-]+$/.test(packageId)) throw new Error("invalid package id");
    return join(this.root, `${packageId}.json`);
  }

  async get(packageId: string): Promise<StoredTranslationArtifact | null> {
    let ciphertext: Buffer | undefined;
    let dataKey: Buffer | undefined;
    try {
      const persisted = JSON.parse(await readFile(this.path(packageId), "utf8")) as PersistedArtifact;
      if (persisted.package_id !== packageId || persisted.manifest?.package_id !== packageId) {
        throw new Error("file artifact package identity mismatch");
      }
      if (!persisted.key_envelope) throw new Error("artifact key envelope is missing");
      if (persisted.key_envelope.algorithm !== "aes-256-gcm") throw new Error("aws-kms envelope requires the S3 repository");
      const decodedCiphertext = decodeBase64UrlStrict(persisted.ciphertext_base64);
      if (!decodedCiphertext) throw new Error("file artifact ciphertext encoding is invalid");
      ciphertext = decodedCiphertext;
      assertCiphertextIntegrity(persisted.manifest, decodedCiphertext);
      dataKey = unwrapDataKey(persisted.key_envelope, this.masterKey);
      return {
        package_id: persisted.package_id,
        manifest: persisted.manifest,
        ciphertext,
        data_key: dataKey,
      };
    } catch (error) {
      ciphertext?.fill(0);
      dataKey?.fill(0);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async put(input: { package_id: string; manifest: TranslationPackageManifest; ciphertext: Buffer; data_key: Buffer }): Promise<void> {
    assertCiphertextIntegrity(input.manifest, input.ciphertext);
    if (input.data_key.length !== 32) throw new Error("artifact data key must be 32 bytes");
    await mkdir(this.root, { recursive: true });
    const persisted: PersistedArtifact = {
      package_id: input.package_id,
      manifest: input.manifest,
      ciphertext_base64: input.ciphertext.toString("base64url"),
      key_envelope: wrapDataKey(input.data_key, this.masterKey),
    };
    const target = this.path(input.package_id);
    const temporary = `${target}.${randomBytes(12).toString("hex")}.part`;
    try {
      await writeFile(temporary, JSON.stringify(persisted), "utf8");
      try {
        // A hard link creates the final name atomically and refuses to
        // replace an existing artifact, while the temporary name keeps
        // incomplete JSON out of the repository namespace.
        await link(temporary, target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          throw new ArtifactAlreadyExistsError();
        }
        throw error;
      }
    } catch (error) {
      throw error;
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  async delete(packageId: string): Promise<void> {
    await unlink(this.path(packageId)).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
  }
}

function decodeMasterKey(value: string | undefined): Buffer {
  if (!value) throw new Error("LUMATL_ARTIFACT_MASTER_KEY is required outside test mode");
  const key = Buffer.from(value.trim(), "base64url");
  if (key.length !== 32) throw new Error("LUMATL_ARTIFACT_MASTER_KEY must be a base64url-encoded 32-byte key");
  return key;
}

export function createTranslationArtifactRepository(): TranslationArtifactRepository {
  if (
    process.env.NODE_ENV === "test"
    || (
      process.env.NODE_ENV !== "production"
      && !process.env.DATABASE_URL
      && !process.env.LUMATL_S3_BUCKET
      && !process.env.LUMATL_ARTIFACT_MASTER_KEY
    )
  ) return new MemoryArtifactRepository();
  return new FileArtifactRepository(process.env.LUMATL_ARTIFACT_ROOT ?? join(process.cwd(), "data", "artifacts"), decodeMasterKey(process.env.LUMATL_ARTIFACT_MASTER_KEY));
}

export function createFileTranslationArtifactRepository(root: string, masterKey: Buffer): TranslationArtifactRepository {
  if (masterKey.length !== 32) throw new Error("file artifact repository requires a 32-byte master key");
  return new FileArtifactRepository(root, Buffer.from(masterKey));
}

export function validateUploadedArtifact(input: {
  release: { package_id: string; game_id: string; translation_version: string; tier: string; compatibility: { kind: string; game_version?: string } };
  manifest: TranslationPackageManifest;
  ciphertext: Buffer;
  dataKey: Buffer;
}): string[] {
  const errors: string[] = [];
  if (input.manifest.package_id !== input.release.package_id) errors.push("manifest package id does not match release");
  if (input.manifest.game_id !== input.release.game_id) errors.push("manifest game id does not match release");
  if (input.manifest.package_version !== input.release.translation_version) errors.push("manifest package version does not match release translation version");
  if (input.manifest.tier !== input.release.tier) errors.push("manifest tier does not match release");
  if (input.manifest.engine !== "renpy") errors.push("unsupported manifest engine");
  if (input.release.compatibility.kind === "exact") {
    const expectedVersion = input.release.compatibility.game_version;
    if (!expectedVersion || normalizeGameVersion(input.manifest.required_game_version) !== normalizeGameVersion(expectedVersion)) errors.push("manifest version does not match release compatibility");
  }
  if (input.dataKey.length !== 32) errors.push("artifact data key must be 32 bytes");
  if (input.manifest.payload.algorithm !== "aes-256-gcm") errors.push("unsupported artifact encryption");
  if (input.manifest.payload.size !== input.ciphertext.length) errors.push("artifact size does not match manifest");
  if (!input.manifest.payload.ciphertext_sha256) errors.push("artifact ciphertext hash is required");
  try {
    const plaintext = decryptPayload(input.ciphertext, input.manifest.payload, input.dataKey);
    plaintext.fill(0);
  } catch {
    errors.push("artifact authentication failed");
  }
  return errors;
}

export async function createProviderArtifact(
  packageId: string,
  repository: TranslationArtifactRepository,
  expectation?: ProviderArtifactExpectation,
): Promise<ProviderArtifactGrant | null> {
  const record = await repository.get(packageId);
  if (!record) return null;
  const launchKey = randomBytes(32);
  let encryptedForLaunch: ReturnType<typeof encryptPayload> | undefined;
  try {
    if (expectation) {
      const manifestErrors = validateManifest(record.manifest);
      const signatureValid = expectation.verifySignature ? expectation.verifySignature(record.manifest) : false;
      const manifestMatches = record.package_id === expectation.package_id
        && record.manifest.package_id === expectation.package_id
        && record.manifest.game_id === expectation.game_id
        && record.manifest.package_version === expectation.translation_version
        && record.manifest.engine === expectation.engine
        && record.manifest.tier === expectation.tier
        && (expectation.required_game_version === undefined
          || normalizeGameVersion(record.manifest.required_game_version) === normalizeGameVersion(expectation.required_game_version))
        && (!expectation.requireSignature || signatureValid)
        && (!expectation.verifySignature || signatureValid);
      if (manifestErrors.length || !manifestMatches) {
        throw new Error("translation artifact manifest does not match the authoritative release");
      }
    }
    const plaintext = decryptPayload(record.ciphertext, record.manifest.payload, record.data_key);
    try {
      encryptedForLaunch = encryptPayload(plaintext, launchKey);
      return {
        ciphertext_base64: encryptedForLaunch.ciphertext.toString("base64url"),
        key_base64: launchKey.toString("base64url"),
        payload: encryptedForLaunch.payload as TranslationPayload,
      };
    } finally {
      plaintext.fill(0);
    }
  } finally {
    record.ciphertext.fill(0);
    record.data_key.fill(0);
    encryptedForLaunch?.ciphertext.fill(0);
    launchKey.fill(0);
  }
}

const demoTranslationTables = new Map<string, Record<string, string>>([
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

export async function seedDemoArtifacts(repository: TranslationArtifactRepository): Promise<void> {
  for (const [packageId, table] of demoTranslationTables) {
    const existing = await repository.get(packageId);
    if (existing) {
      existing.ciphertext.fill(0);
      existing.data_key.fill(0);
      continue;
    }
    const dataKey = randomBytes(32);
    const encrypted = encryptPayload(Buffer.from(JSON.stringify(table), "utf8"), dataKey);
    const manifest: TranslationPackageManifest = {
      package_id: packageId,
      game_id: "game-aurora",
      engine: "renpy",
      language: "ru",
      package_version: packageId.endsWith("latest") ? "2.0.0" : "1.0.0",
      required_game_version: packageId === "aurora-p-212" ? "2.1.2" : "3",
      tier: packageId === "aurora-p-212" ? "free" : "vip",
      install_strategy: "renpy_memory_provider",
      files: [{ path: "translations/table.json", sha256: encrypted.payload.ciphertext_sha256, size: encrypted.ciphertext.length }],
      payload: encrypted.payload,
      signature: "demo-signature",
    };
    try {
      await repository.put({ package_id: packageId, manifest, ciphertext: encrypted.ciphertext, data_key: dataKey });
    } finally {
      dataKey.fill(0);
      encrypted.ciphertext.fill(0);
    }
  }
}
