import type { GameSummary, SubscriptionTier } from "@lumatl/shared-types";
import { canAccessPackage } from "@lumatl/shared-types";

export const demoGames: GameSummary[] = [
  { id: "game-aurora", title: "Aurora Letters", slug: "aurora-letters", engine: "renpy", genres: ["Drama", "Mystery"], cover_url: "", subscription_tier: "free", status: "published", translation_version: "1.2.0" },
  { id: "game-afterlight", title: "Afterlight Protocol", slug: "afterlight-protocol", engine: "renpy", genres: ["Sci-fi", "Romance"], cover_url: "", subscription_tier: "vip", status: "published", translation_version: "0.9.4" },
  { id: "game-velvet", title: "Velvet Season", slug: "velvet-season", engine: "renpy", genres: ["Drama", "Slice of life"], cover_url: "", subscription_tier: "premium", status: "published", translation_version: "2.0.1" },
];

export function catalogForTier(tier: SubscriptionTier): GameSummary[] {
  return demoGames.map((game) => ({ ...game, installed: false, update_available: false, subscription_tier: game.subscription_tier, ...(canAccessPackage(tier, game.subscription_tier) ? {} : {}) }));
}
