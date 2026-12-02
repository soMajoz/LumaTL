import { createHash, randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { BugReportAttachment } from "@lumatl/shared-types";
import type {} from "@fastify/multipart";

export const BUG_REPORT_ATTACHMENT_MAX_FILE_BYTES = 3 * 1024 * 1024;
export const BUG_REPORT_ATTACHMENT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const BUG_REPORT_MULTIPART_MAX_REQUEST_BYTES = 10 * 1024 * 1024;
export const BUG_REPORT_MULTIPART_LIMITS = {
  fileSize: BUG_REPORT_ATTACHMENT_MAX_FILE_BYTES + 1,
  files: 3,
  fields: 7,
  parts: 10,
  fieldNameSize: 64,
  fieldSize: 80_000,
  headerPairs: 16,
} as const;

const reportFieldNames = new Set([
  "game_id",
  "game_version",
  "release_id",
  "title",
  "category",
  "description",
  "diagnostic_consent",
]);

const extensionMimeTypes: Record<string, BugReportAttachment["mime_type"]> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

export type UploadedBugReportAttachment = BugReportAttachment & {
  bytes: Buffer;
};

export type ParsedBugReportMultipart = {
  fields: Record<string, string>;
  attachments: UploadedBugReportAttachment[];
};

export class BugReportMultipartError extends Error {
  constructor(readonly statusCode: 400 | 413, readonly code: string) {
    super(code);
    this.name = "BugReportMultipartError";
  }
}

function mimeFromFilename(filename: string, declaredMime: string): { mimeType: BugReportAttachment["mime_type"]; safeName: string } | null {
  const leafName = filename.replace(/\\/g, "/").split("/").pop() ?? "";
  const extension = leafName.slice(leafName.lastIndexOf(".")).toLowerCase();
  const mimeType = extensionMimeTypes[extension];
  if (!mimeType || declaredMime.trim().toLowerCase() !== mimeType) return null;

  const rawStem = leafName.slice(0, leafName.lastIndexOf("."));
  const stem = rawStem
    .normalize("NFC")
    .replace(/[\p{C}]/gu, "")
    .replace(/[^\p{L}\p{N} _-]/gu, "_")
    .trim()
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 100);
  const safeStem = stem || "screenshot";
  return { mimeType, safeName: `${safeStem}${extension}` };
}

function hasImageSignature(bytes: Buffer, mimeType: BugReportAttachment["mime_type"]): boolean {
  if (mimeType === "image/png") {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return bytes.length >= 12
    && bytes.toString("ascii", 0, 4) === "RIFF"
    && bytes.toString("ascii", 8, 12) === "WEBP";
}

function clearAttachmentBuffers(attachments: readonly UploadedBugReportAttachment[]): void {
  for (const attachment of attachments) attachment.bytes.fill(0);
}

export async function parseBugReportMultipart(request: FastifyRequest): Promise<ParsedBugReportMultipart> {
  const fields: Record<string, string> = Object.create(null) as Record<string, string>;
  const attachments: UploadedBugReportAttachment[] = [];
  let invalidForm = false;
  let sizeExceeded = false;
  let totalFileBytes = 0;
  let pendingChunks: Buffer[] | null = null;

  try {
    for await (const part of request.parts()) {
      if (part.type === "field") {
        if (!reportFieldNames.has(part.fieldname) || Object.hasOwn(fields, part.fieldname)) {
          invalidForm = true;
          continue;
        }
        if (part.fieldnameTruncated || part.valueTruncated || typeof part.value !== "string") {
          invalidForm = true;
          continue;
        }
        fields[part.fieldname] = part.value;
        continue;
      }

      const acceptedFile = part.fieldname === "attachments"
        ? mimeFromFilename(part.filename, part.mimetype)
        : null;
      if (!acceptedFile) invalidForm = true;

      const chunks: Buffer[] = [];
      pendingChunks = chunks;
      let fileBytes = 0;
      let mayStore = Boolean(acceptedFile);
      for await (const rawChunk of part.file) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        fileBytes += chunk.length;
        totalFileBytes += chunk.length;
        if (fileBytes > BUG_REPORT_ATTACHMENT_MAX_FILE_BYTES || totalFileBytes > BUG_REPORT_ATTACHMENT_MAX_TOTAL_BYTES) {
          sizeExceeded = true;
          mayStore = false;
          for (const storedChunk of chunks) storedChunk.fill(0);
          chunks.length = 0;
        } else if (mayStore) {
          chunks.push(Buffer.from(chunk));
        }
      }

      if (part.file.truncated || fileBytes > BUG_REPORT_ATTACHMENT_MAX_FILE_BYTES) {
        sizeExceeded = true;
        for (const storedChunk of chunks) storedChunk.fill(0);
        pendingChunks = null;
        continue;
      }
      if (!acceptedFile || !mayStore) {
        for (const storedChunk of chunks) storedChunk.fill(0);
        pendingChunks = null;
        continue;
      }

      const bytes = Buffer.concat(chunks, fileBytes);
      for (const storedChunk of chunks) storedChunk.fill(0);
      pendingChunks = null;
      if (bytes.length === 0 || !hasImageSignature(bytes, acceptedFile.mimeType)) {
        bytes.fill(0);
        invalidForm = true;
        continue;
      }

      attachments.push({
        id: `bug-attachment-${randomUUID()}`,
        file_name: acceptedFile.safeName,
        mime_type: acceptedFile.mimeType,
        size_bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        created_at: new Date().toISOString(),
        bytes,
      });
    }
  } catch (error) {
    for (const pendingChunk of pendingChunks ?? []) pendingChunk.fill(0);
    clearAttachmentBuffers(attachments);
    const statusCode = typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 413
      ? 413
      : 400;
    throw new BugReportMultipartError(statusCode, statusCode === 413 ? "bug_report_attachments_too_large" : "invalid_bug_report_multipart");
  }

  if (sizeExceeded) {
    clearAttachmentBuffers(attachments);
    throw new BugReportMultipartError(413, "bug_report_attachments_too_large");
  }
  if (invalidForm) {
    clearAttachmentBuffers(attachments);
    throw new BugReportMultipartError(400, "invalid_bug_report_attachments");
  }
  return { fields, attachments };
}
