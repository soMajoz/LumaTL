import type { GameArtwork, GameArtworkAsset, GameArtworkAssetKind, GameArtworkPlacementKind, GameArtworkPosition, GameSummary } from "@lumatl/shared-types";
import { withTransaction, type QueryRunner, type TransactionClient } from "./transaction.js";

export const GAME_ARTWORK_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const GAME_ARTWORK_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const gameArtworkAssetKinds: readonly GameArtworkAssetKind[] = ["shared", "spotlight", "website", "card", "portrait"];
export const gameArtworkPlacementKinds: readonly GameArtworkPlacementKind[] = ["spotlight", "website", "card", "portrait"];

export type StoredGameArtwork = {
  game_id: string;
  asset_kind: GameArtworkAssetKind;
  mime_type: GameArtworkAsset["mime_type"];
  size_bytes: number;
  width: number;
  height: number;
  sha256: string;
  content: Buffer;
};

export class GameArtworkTotalLimitError extends Error {
  constructor() {
    super("game_artwork_total_size_exceeded");
    this.name = "GameArtworkTotalLimitError";
  }
}

export type GameArtworkRepositoryClient = TransactionClient;

export function defaultGameArtworkPlacements(): GameArtwork["placements"] {
  return {
    spotlight: { asset: "shared", x: 55, y: 50 },
    website: { asset: "shared", x: 50, y: 50 },
    card: { asset: "shared", x: 50, y: 50 },
    portrait: { asset: "shared", x: 50, y: 50 },
  };
}

function normalizePlacements(value: unknown): GameArtwork["placements"] {
  const defaults = defaultGameArtworkPlacements();
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaults;
  const raw = value as Record<string, unknown>;
  for (const placement of gameArtworkPlacementKinds) {
    const candidate = raw[placement];
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const item = candidate as Record<string, unknown>;
    const asset = gameArtworkAssetKinds.includes(item.asset as GameArtworkAssetKind) ? item.asset as GameArtworkAssetKind : "shared";
    const x = typeof item.x === "number" && Number.isFinite(item.x) ? Math.max(0, Math.min(100, item.x)) : 50;
    const y = typeof item.y === "number" && Number.isFinite(item.y) ? Math.max(0, Math.min(100, item.y)) : 50;
    defaults[placement] = { asset, x, y };
  }
  return defaults;
}

function assetPath(gameId: string, assetKind: GameArtworkAssetKind, sha256: string): string {
  return `/games/${encodeURIComponent(gameId)}/artwork/${assetKind}?v=${sha256}`;
}

export async function loadGameArtwork(client: GameArtworkRepositoryClient, games: Map<string, GameSummary>): Promise<void> {
  const [configs, assets] = await Promise.all([
    client.query("SELECT id, artwork_config FROM games"),
    client.query("SELECT game_id, asset_kind, mime_type, size_bytes, width, height, sha256 FROM game_artwork ORDER BY game_id, asset_kind"),
  ]);
  const artworkByGame = new Map<string, GameArtwork>();
  for (const row of configs.rows) {
    const id = String(row.id);
    const game = games.get(id);
    if (!game) continue;
    artworkByGame.set(id, { assets: {}, placements: normalizePlacements(row.artwork_config) });
  }
  for (const row of assets.rows) {
    const gameId = String(row.game_id);
    const assetKind = String(row.asset_kind) as GameArtworkAssetKind;
    if (!gameArtworkAssetKinds.includes(assetKind)) continue;
    const artwork = artworkByGame.get(gameId) ?? { assets: {}, placements: defaultGameArtworkPlacements() };
    const sha256 = String(row.sha256);
    artwork.assets[assetKind] = {
      path: assetPath(gameId, assetKind, sha256),
      mime_type: String(row.mime_type) as NonNullable<GameArtwork["assets"][GameArtworkAssetKind]>["mime_type"],
      size_bytes: Number(row.size_bytes),
      width: Number(row.width),
      height: Number(row.height),
      sha256,
    };
    artworkByGame.set(gameId, artwork);
  }
  for (const [id, game] of games) game.artwork = artworkByGame.get(id) ?? { assets: {}, placements: defaultGameArtworkPlacements() };
}

export async function upsertGameArtwork(
  client: GameArtworkRepositoryClient,
  artwork: StoredGameArtwork,
): Promise<boolean> {
  return withTransaction(client, async (runner) => {
    const game = await runner.query("SELECT id FROM games WHERE id = $1 FOR UPDATE", [artwork.game_id]);
    if (game.rows.length === 0) return false;
    const total = await runner.query(
      "SELECT COALESCE(SUM(size_bytes), 0) AS total FROM game_artwork WHERE game_id = $1 AND asset_kind <> $2",
      [artwork.game_id, artwork.asset_kind],
    );
    if (Number(total.rows[0]?.total ?? 0) + artwork.size_bytes > GAME_ARTWORK_MAX_TOTAL_BYTES) {
      throw new GameArtworkTotalLimitError();
    }
    await runner.query(
      `INSERT INTO game_artwork (game_id, asset_kind, mime_type, size_bytes, width, height, sha256, content, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (game_id, asset_kind) DO UPDATE SET
         mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes,
         width = EXCLUDED.width, height = EXCLUDED.height, sha256 = EXCLUDED.sha256,
         content = EXCLUDED.content, updated_at = NOW()`,
      [artwork.game_id, artwork.asset_kind, artwork.mime_type, artwork.size_bytes, artwork.width, artwork.height, artwork.sha256, artwork.content],
    );
    return true;
  });
}

export async function deleteGameArtwork(client: GameArtworkRepositoryClient, gameId: string, assetKind: GameArtworkAssetKind): Promise<boolean> {
  const result = await client.query("DELETE FROM game_artwork WHERE game_id = $1 AND asset_kind = $2 RETURNING game_id", [gameId, assetKind]);
  return result.rows.length > 0;
}

export async function updateGameArtworkPlacements(client: GameArtworkRepositoryClient, gameId: string, placements: GameArtwork["placements"]): Promise<boolean> {
  const result = await client.query("UPDATE games SET artwork_config = $1::jsonb, updated_at = NOW() WHERE id = $2 RETURNING id", [JSON.stringify(placements), gameId]);
  return result.rows.length > 0;
}

export async function getGameArtwork(client: QueryRunner, gameId: string, assetKind: GameArtworkAssetKind): Promise<StoredGameArtwork | null> {
  const result = await client.query(
    "SELECT game_id, asset_kind, mime_type, size_bytes, width, height, sha256, content FROM game_artwork WHERE game_id = $1 AND asset_kind = $2",
    [gameId, assetKind],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    game_id: String(row.game_id),
    asset_kind: String(row.asset_kind) as GameArtworkAssetKind,
    mime_type: String(row.mime_type) as StoredGameArtwork["mime_type"],
    size_bytes: Number(row.size_bytes),
    width: Number(row.width),
    height: Number(row.height),
    sha256: String(row.sha256),
    content: Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content as Uint8Array),
  };
}

export function updateGameArtworkStore(game: GameSummary, assetKind: GameArtworkAssetKind, asset: StoredGameArtwork | null): GameSummary {
  const artwork: GameArtwork = game.artwork ?? { assets: {}, placements: defaultGameArtworkPlacements() };
  const assets = { ...artwork.assets };
  if (!asset) delete assets[assetKind];
  else assets[assetKind] = {
    path: assetPath(game.id, assetKind, asset.sha256),
    mime_type: asset.mime_type,
    size_bytes: asset.size_bytes,
    width: asset.width,
    height: asset.height,
    sha256: asset.sha256,
  };
  return { ...game, artwork: { ...artwork, assets } };
}

export function normalizeGameArtworkPlacements(value: unknown): GameArtworkPosition[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const placements: GameArtwork["placements"] = defaultGameArtworkPlacements();
  for (const placement of gameArtworkPlacementKinds) {
    const candidate = raw[placement];
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const item = candidate as Record<string, unknown>;
    if (!gameArtworkAssetKinds.includes(item.asset as GameArtworkAssetKind)
      || typeof item.x !== "number" || !Number.isFinite(item.x) || item.x < 0 || item.x > 100
      || typeof item.y !== "number" || !Number.isFinite(item.y) || item.y < 0 || item.y > 100) return null;
    placements[placement] = { asset: item.asset as GameArtworkAssetKind, x: item.x, y: item.y };
  }
  return gameArtworkPlacementKinds.map((placement) => placements[placement]);
}

export function placementsFromInput(value: unknown): GameArtwork["placements"] | null {
  const normalized = normalizeGameArtworkPlacements(value);
  if (!normalized) return null;
  return {
    spotlight: normalized[0],
    website: normalized[1],
    card: normalized[2],
    portrait: normalized[3],
  };
}
