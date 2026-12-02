import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type {} from "@fastify/multipart";
import type { GameArtworkAssetKind } from "@lumatl/shared-types";
import { GAME_ARTWORK_MAX_FILE_BYTES, type StoredGameArtwork } from "./db/game-artwork-repository.js";

const mimeByExtension = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
]);

export class GameArtworkUploadError extends Error {
  constructor(readonly statusCode: 400 | 413, readonly code: string) {
    super(code);
    this.name = "GameArtworkUploadError";
  }
}

function dimensions(bytes: Buffer, mimeType: string): { width: number; height: number } | null {
  if (mimeType === "image/png") {
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || bytes.toString("ascii", 12, 16) !== "IHDR") return null;
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue; }
      while (bytes[offset] === 0xff) offset += 1;
      const marker = bytes[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) return null;
      const segmentLength = bytes.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (segmentLength < 7) return null;
        return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
      }
      offset += segmentLength;
    }
    return null;
  }

  if (mimeType === "image/webp") {
    if (bytes.length < 30 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") return null;
    const chunk = bytes.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      return {
        width: 1 + bytes.readUIntLE(24, 3),
        height: 1 + bytes.readUIntLE(27, 3),
      };
    }
    if (chunk === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      return {
        width: 1 + b0 + ((b1 & 0x3f) << 8),
        height: 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)),
      };
    }
  }
  return null;
}

export async function parseGameArtworkUpload(request: FastifyRequest, gameId: string, assetKind: GameArtworkAssetKind): Promise<StoredGameArtwork> {
  let upload: StoredGameArtwork | null = null;
  let invalid = false;
  try {
    for await (const part of request.parts({ limits: { fileSize: GAME_ARTWORK_MAX_FILE_BYTES + 1, files: 1, fields: 0, parts: 1 } })) {
      if (part.type !== "file" || part.fieldname !== "file" || upload || part.file.truncated) {
        invalid = true;
        if (part.type === "file") for await (const _chunk of part.file) { /* drain rejected part */ }
        continue;
      }
      const extension = part.filename.slice(part.filename.lastIndexOf(".")).toLowerCase();
      const expectedMime = mimeByExtension.get(extension);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of part.file) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size <= GAME_ARTWORK_MAX_FILE_BYTES) chunks.push(Buffer.from(buffer));
        else invalid = true;
      }
      if (part.file.truncated || size > GAME_ARTWORK_MAX_FILE_BYTES) {
        for (const chunk of chunks) chunk.fill(0);
        throw new GameArtworkUploadError(413, "game_artwork_file_too_large");
      }
      const bytes = Buffer.concat(chunks, size);
      for (const chunk of chunks) chunk.fill(0);
      if (!expectedMime || part.mimetype.toLowerCase() !== expectedMime) {
        bytes.fill(0);
        invalid = true;
        continue;
      }
      const sizeInfo = dimensions(bytes, expectedMime);
      if (!sizeInfo || sizeInfo.width < 1 || sizeInfo.height < 1 || sizeInfo.width > 8192 || sizeInfo.height > 8192 || sizeInfo.width * sizeInfo.height > 40_000_000) {
        bytes.fill(0);
        invalid = true;
        continue;
      }
      upload = {
        game_id: gameId,
        asset_kind: assetKind,
        mime_type: expectedMime as StoredGameArtwork["mime_type"],
        size_bytes: bytes.length,
        width: sizeInfo.width,
        height: sizeInfo.height,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        content: bytes,
      };
    }
  } catch (error) {
    if (upload) upload.content.fill(0);
    if (error instanceof GameArtworkUploadError) throw error;
    if (typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 413) {
      throw new GameArtworkUploadError(413, "game_artwork_file_too_large");
    }
    throw new GameArtworkUploadError(400, "invalid_game_artwork_upload");
  }
  if (invalid || !upload) {
    if (upload) upload.content.fill(0);
    throw new GameArtworkUploadError(400, "invalid_game_artwork_upload");
  }
  return upload;
}
