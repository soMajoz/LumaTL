import type { GameSummary, ReleaseSelection, SubscriptionTier, TranslationRelease } from "@lumatl/shared-types";
import { canAccessPackage, selectLatestPublishedRelease } from "@lumatl/shared-types";

export const demoGames: GameSummary[] = [
  { id: "game-aurora", title: "Aurora Letters", slug: "aurora-letters", engine: "renpy", genres: ["Drama", "Mystery"], cover_url: "", subscription_tier: "free", status: "published", translation_version: "1.2.0" },
  { id: "game-afterlight", title: "Afterlight Protocol", slug: "afterlight-protocol", engine: "renpy", genres: ["Sci-fi", "Romance"], cover_url: "", subscription_tier: "vip", status: "published", translation_version: "0.9.4" },
  { id: "game-velvet", title: "Velvet Season", slug: "velvet-season", engine: "renpy", genres: ["Drama", "Slice of life"], cover_url: "", subscription_tier: "premium", status: "published", translation_version: "2.0.1" },
];

export const demoTranslationReleases: TranslationRelease[] = [
  {
    id: "aurora-v212",
    game_id: "game-aurora",
    engine: "renpy",
    compatibility: { kind: "exact", game_version: "2.1.2" },
    translation_version: "1.0.0",
    package_id: "aurora-p-212",
    tier: "free",
    status: "published",
    published_at: "2026-01-01T00:00:00.000Z",
    release_sequence: 1,
    created_by: "publisher-aurora",
  },
  {
    id: "aurora-v3-old",
    game_id: "game-aurora",
    engine: "renpy",
    compatibility: { kind: "exact", game_version: "3" },
    translation_version: "1.0.0",
    package_id: "aurora-p-v3-old",
    tier: "vip",
    status: "published",
    published_at: "2026-01-15T00:00:00.000Z",
    release_sequence: 2,
    created_by: "publisher-aurora",
  },
  {
    id: "aurora-v3-latest",
    game_id: "game-aurora",
    engine: "renpy",
    compatibility: { kind: "exact", game_version: "3" },
    translation_version: "2.0.0",
    package_id: "aurora-p-v3-latest",
    tier: "vip",
    status: "published",
    published_at: "2026-02-01T00:00:00.000Z",
    release_sequence: 3,
    created_by: "publisher-aurora",
  },
  {
    id: "aurora-v3-draft",
    game_id: "game-aurora",
    engine: "renpy",
    compatibility: { kind: "exact", game_version: "3" },
    translation_version: "3.0.0",
    package_id: "aurora-p-v3-draft",
    tier: "vip",
    status: "draft",
    published_at: null,
    release_sequence: 4,
    created_by: "publisher-aurora",
  },
];

export function resolveGameRelease(
  gameId: string,
  gameVersion: string,
  gameFingerprint: string | undefined,
  userTier: SubscriptionTier,
): ReleaseSelection | null {
  const game = demoGames.find((candidate) => candidate.id === gameId);
  if (!game) return null;

  return selectLatestPublishedRelease({
    game_id: gameId,
    engine: game.engine,
    game_version: gameVersion,
    game_fingerprint: gameFingerprint,
    user_tier: userTier,
    releases: demoTranslationReleases,
  });
}

export function catalogForTier(tier: SubscriptionTier): GameSummary[] {
  return demoGames.map((game) => ({ ...game, installed: false, update_available: false, subscription_tier: game.subscription_tier, ...(canAccessPackage(tier, game.subscription_tier) ? {} : {}) }));
}
