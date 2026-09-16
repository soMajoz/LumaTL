import { GetObjectCommand, PutObjectCommand, S3Client, type PutObjectCommandInput } from "@aws-sdk/client-s3";
import type { TranslationPackageManifest } from "@lumatl/shared-types";
import { unwrapDataKey, wrapDataKey } from "../../../tools/package-builder/src/index.js";
import type { StoredTranslationArtifact, TranslationArtifactRepository } from "./translation-artifacts.js";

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
  key_envelope: TranslationPackageManifest["key_envelope"];
};

export type S3ArtifactRepositoryOptions = {
  client: S3ArtifactClient;
  bucket: string;
  prefix: string;
  masterKey: Buffer;
  serverSideEncryption?: "AES256" | "aws:kms";
  kmsKeyId?: string;
};

export class S3ArtifactRepository implements TranslationArtifactRepository {
  constructor(private readonly options: S3ArtifactRepositoryOptions) {}

  private objectKey(packageId: string): string {
    if (!/^[a-zA-Z0-9._-]+$/.test(packageId)) throw new Error("invalid package id");
    return `${this.options.prefix.replace(/\/+$/, "")}/${packageId}.json`;
  }

  async get(packageId: string): Promise<StoredTranslationArtifact | null> {
    try {
      const response = await this.options.client.send(new GetObjectCommand({
        Bucket: this.options.bucket,
        Key: this.objectKey(packageId),
      }));
      const body = (response as { Body?: S3ObjectBody }).Body;
      if (!body?.transformToString) throw new Error("S3 artifact body is unavailable");
      const persisted = JSON.parse(await body.transformToString()) as PersistedS3Artifact;
      if (!persisted.key_envelope) throw new Error("artifact key envelope is missing");
      return {
        package_id: persisted.package_id,
        manifest: persisted.manifest,
        ciphertext: Buffer.from(persisted.ciphertext_base64, "base64url"),
        data_key: unwrapDataKey(persisted.key_envelope, this.options.masterKey),
      };
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (error as { name?: string }).name === "NoSuchKey") return null;
      throw error;
    }
  }

  async put(input: { package_id: string; manifest: TranslationPackageManifest; ciphertext: Buffer; data_key: Buffer }): Promise<void> {
    const persisted: PersistedS3Artifact = {
      package_id: input.package_id,
      manifest: input.manifest,
      ciphertext_base64: input.ciphertext.toString("base64url"),
      key_envelope: wrapDataKey(input.data_key, this.options.masterKey),
    };
    const commandInput: PutObjectCommandInput = {
      Bucket: this.options.bucket,
      Key: this.objectKey(input.package_id),
      Body: JSON.stringify(persisted),
      ContentType: "application/json",
      ServerSideEncryption: this.options.serverSideEncryption,
      SSEKMSKeyId: this.options.kmsKeyId,
      Metadata: {
        package_id: input.package_id,
        ciphertext_sha256: input.manifest.payload.ciphertext_sha256,
      },
    };
    await this.options.client.send(new PutObjectCommand(commandInput));
  }
}

function decodeMasterKey(value: string | undefined): Buffer {
  if (!value) throw new Error("LUMATL_ARTIFACT_MASTER_KEY is required");
  const key = Buffer.from(value, "base64url");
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
  const serverSideEncryption = process.env.LUMATL_S3_SSE === "aws:kms" ? "aws:kms" : "AES256";
  return new S3ArtifactRepository({
    client,
    bucket,
    prefix: process.env.LUMATL_S3_PREFIX ?? "lumatl-artifacts",
    masterKey: decodeMasterKey(process.env.LUMATL_ARTIFACT_MASTER_KEY),
    serverSideEncryption,
    kmsKeyId: process.env.LUMATL_S3_KMS_KEY_ID,
  });
}
