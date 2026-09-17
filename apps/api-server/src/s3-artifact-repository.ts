import { DecryptCommand, EncryptCommand, KMSClient } from "@aws-sdk/client-kms";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, type PutObjectCommandInput } from "@aws-sdk/client-s3";
import type { KmsKeyEnvelope, TranslationKeyEnvelope, TranslationPackageManifest } from "@lumatl/shared-types";
import { unwrapDataKey, wrapDataKey } from "../../../tools/package-builder/src/index.js";
import { ArtifactAlreadyExistsError, assertCiphertextIntegrity, decodeBase64UrlStrict, type StoredTranslationArtifact, type TranslationArtifactRepository } from "./translation-artifacts.js";

export type S3ArtifactClient = {
  send(command: unknown): Promise<unknown>;
};

type S3ObjectBody = {
  transformToString?: () => Promise<string>;
};

type PersistedS3Artifact = {
  package_id: string;
  manifest: TranslationPackageManifest;
  ciphertext_base64: string;
  key_envelope: TranslationKeyEnvelope | KmsKeyEnvelope;
};

export type S3ArtifactRepositoryOptions = {
  client: S3ArtifactClient;
  bucket: string;
  prefix: string;
  masterKey?: Buffer;
  serverSideEncryption?: "AES256" | "aws:kms";
  kmsKeyId?: string;
  kmsClient?: S3ArtifactClient;
};

export class S3ArtifactRepository implements TranslationArtifactRepository {
  constructor(private readonly options: S3ArtifactRepositoryOptions) {}

  private async wrapKey(packageId: string, dataKey: Buffer): Promise<TranslationKeyEnvelope | KmsKeyEnvelope> {
    if (this.options.kmsKeyId && this.options.kmsClient) {
      const response = await this.options.kmsClient.send(new EncryptCommand({
        KeyId: this.options.kmsKeyId,
        Plaintext: dataKey,
        EncryptionContext: { package_id: packageId },
      }));
      const blob = (response as { CiphertextBlob?: Uint8Array }).CiphertextBlob;
      if (!blob) throw new Error("KMS did not return a ciphertext blob");
      return {
        algorithm: "aws-kms",
        key_id: this.options.kmsKeyId,
        ciphertext_base64: Buffer.from(blob).toString("base64url"),
      };
    }
    if (!this.options.masterKey) throw new Error("artifact master key is required when KMS is not configured");
    return wrapDataKey(dataKey, this.options.masterKey);
  }

  private async unwrapKey(packageId: string, envelope: TranslationKeyEnvelope | KmsKeyEnvelope): Promise<Buffer> {
    if (envelope.algorithm === "aws-kms") {
      if (!this.options.kmsClient) throw new Error("KMS client is required for an aws-kms envelope");
      const response = await this.options.kmsClient.send(new DecryptCommand({
        KeyId: envelope.key_id,
        CiphertextBlob: Buffer.from(envelope.ciphertext_base64, "base64url"),
        EncryptionContext: { package_id: packageId },
      }));
      const blob = (response as { Plaintext?: Uint8Array }).Plaintext;
      if (!blob) throw new Error("KMS did not return a plaintext key");
      return Buffer.from(blob);
    }
    if (!this.options.masterKey) throw new Error("artifact master key is required for an AES envelope");
    return unwrapDataKey(envelope, this.options.masterKey);
  }

  private objectKey(packageId: string): string {
    if (!/^[a-zA-Z0-9._-]+$/.test(packageId)) throw new Error("invalid package id");
    return `${this.options.prefix.replace(/\/+$/, "")}/${packageId}.json`;
  }

  async get(packageId: string): Promise<StoredTranslationArtifact | null> {
    let ciphertext: Buffer | undefined;
    let dataKey: Buffer | undefined;
    let response: unknown;
    try {
      response = await this.options.client.send(new GetObjectCommand({
        Bucket: this.options.bucket,
        Key: this.objectKey(packageId),
      }));
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (error as { name?: string }).name === "NoSuchKey") return null;
      throw error;
    }
    try {
      const body = (response as { Body?: S3ObjectBody }).Body;
      if (!body?.transformToString) throw new Error("S3 artifact body is unavailable");
      const persisted = JSON.parse(await body.transformToString()) as PersistedS3Artifact;
      if (persisted.package_id !== packageId || persisted.manifest?.package_id !== packageId) {
        throw new Error("S3 artifact package identity mismatch");
      }
      if (!persisted.key_envelope) throw new Error("artifact key envelope is missing");
      const decodedCiphertext = decodeBase64UrlStrict(persisted.ciphertext_base64);
      if (!decodedCiphertext) throw new Error("S3 artifact ciphertext encoding is invalid");
      ciphertext = decodedCiphertext;
      assertCiphertextIntegrity(persisted.manifest, decodedCiphertext);
      dataKey = await this.unwrapKey(packageId, persisted.key_envelope);
      return {
        package_id: persisted.package_id,
        manifest: persisted.manifest,
        ciphertext,
        data_key: dataKey,
      };
    } catch (error) {
      ciphertext?.fill(0);
      dataKey?.fill(0);
      throw error;
    }
  }

  async put(input: { package_id: string; manifest: TranslationPackageManifest; ciphertext: Buffer; data_key: Buffer }): Promise<void> {
    assertCiphertextIntegrity(input.manifest, input.ciphertext);
    if (input.data_key.length !== 32) throw new Error("artifact data key must be 32 bytes");
    const persisted: PersistedS3Artifact = {
      package_id: input.package_id,
      manifest: input.manifest,
      ciphertext_base64: input.ciphertext.toString("base64url"),
      key_envelope: await this.wrapKey(input.package_id, input.data_key),
    };
    const commandInput: PutObjectCommandInput = {
      Bucket: this.options.bucket,
      Key: this.objectKey(input.package_id),
      IfNoneMatch: "*",
      Body: JSON.stringify(persisted),
      ContentType: "application/json",
      ServerSideEncryption: this.options.serverSideEncryption,
      SSEKMSKeyId: this.options.kmsKeyId,
      Metadata: {
        package_id: input.package_id,
        ciphertext_sha256: input.manifest.payload.ciphertext_sha256,
      },
    };
    try {
      await this.options.client.send(new PutObjectCommand(commandInput));
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      const name = (error as { name?: string }).name;
      if (status === 412 || name === "PreconditionFailed" || name === "ConditionalRequestConflict") {
        throw new ArtifactAlreadyExistsError();
      }
      throw error;
    }
  }

  async delete(packageId: string): Promise<void> {
    await this.options.client.send(new DeleteObjectCommand({
      Bucket: this.options.bucket,
      Key: this.objectKey(packageId),
    }));
  }

  async rewrap(packageId: string, targetKmsKeyId: string): Promise<void> {
    if (!targetKmsKeyId.trim() || !this.options.kmsClient) throw new Error("KMS client and target key are required");
    const response = await this.options.client.send(new GetObjectCommand({
      Bucket: this.options.bucket,
      Key: this.objectKey(packageId),
    }));
    const body = (response as { Body?: S3ObjectBody }).Body;
    if (!body?.transformToString) throw new Error("S3 artifact body is unavailable");
    const persisted = JSON.parse(await body.transformToString()) as PersistedS3Artifact;
    if (persisted.package_id !== packageId || persisted.manifest?.package_id !== packageId) {
      throw new Error("S3 artifact package identity mismatch");
    }
    if (!persisted.key_envelope || persisted.key_envelope.algorithm !== "aws-kms") throw new Error("artifact does not use an AWS KMS envelope");
    const ciphertext = decodeBase64UrlStrict(persisted.ciphertext_base64);
    if (!ciphertext) throw new Error("S3 artifact ciphertext encoding is invalid");
    try {
      assertCiphertextIntegrity(persisted.manifest, ciphertext);
    } finally {
      ciphertext.fill(0);
    }
    const dataKey = await this.unwrapKey(packageId, persisted.key_envelope);
    try {
      const encrypted = await this.options.kmsClient.send(new EncryptCommand({
        KeyId: targetKmsKeyId,
        Plaintext: dataKey,
        EncryptionContext: { package_id: packageId },
      }));
      const blob = (encrypted as { CiphertextBlob?: Uint8Array }).CiphertextBlob;
      if (!blob) throw new Error("KMS did not return a ciphertext blob");
      persisted.key_envelope = {
        algorithm: "aws-kms",
        key_id: targetKmsKeyId,
        ciphertext_base64: Buffer.from(blob).toString("base64url"),
      };
      await this.options.client.send(new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: this.objectKey(packageId),
        Body: JSON.stringify(persisted),
        ContentType: "application/json",
        ServerSideEncryption: this.options.serverSideEncryption,
        SSEKMSKeyId: targetKmsKeyId,
        Metadata: {
          package_id: packageId,
          ciphertext_sha256: persisted.manifest.payload.ciphertext_sha256,
        },
      }));
    } finally {
      dataKey.fill(0);
    }
  }
}

function decodeMasterKey(value: string | undefined): Buffer {
  if (!value) throw new Error("LUMATL_ARTIFACT_MASTER_KEY is required");
  const key = Buffer.from(value.trim(), "base64url");
  if (key.length !== 32) throw new Error("LUMATL_ARTIFACT_MASTER_KEY must be a base64url-encoded 32-byte key");
  return key;
}

export function createS3ArtifactRepositoryFromEnv(): S3ArtifactRepository | null {
  const bucket = process.env.LUMATL_S3_BUCKET;
  if (!bucket) return null;
  const client = new S3Client({
    region: process.env.LUMATL_S3_REGION ?? "us-east-1",
    endpoint: process.env.LUMATL_S3_ENDPOINT,
    forcePathStyle: process.env.LUMATL_S3_FORCE_PATH_STYLE === "true",
  });
  const kmsKeyId = process.env.LUMATL_S3_KMS_KEY_ID?.trim() || undefined;
  const configuredSse = process.env.LUMATL_S3_SSE?.trim().toLowerCase();
  const serverSideEncryption = kmsKeyId
    ? "aws:kms"
    : configuredSse === "aes256"
      ? "AES256"
      : undefined;
  const kmsClient = kmsKeyId
    ? new KMSClient({ region: process.env.LUMATL_S3_REGION ?? "us-east-1" })
    : undefined;
  return new S3ArtifactRepository({
    client,
    bucket,
    prefix: process.env.LUMATL_S3_PREFIX ?? "lumatl-artifacts",
    masterKey: kmsKeyId ? undefined : decodeMasterKey(process.env.LUMATL_ARTIFACT_MASTER_KEY),
    serverSideEncryption,
    kmsKeyId,
    kmsClient,
  });
}
