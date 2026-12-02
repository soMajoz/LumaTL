import type { EngineId, GameCategory, GameSummary, ReleaseSelection, SubscriptionTier, TranslationRelease } from "@lumatl/shared-types";
import { canAccessPackage, selectLatestPublishedRelease } from "@lumatl/shared-types";

export const demoGames: GameSummary[] = [
  { id: "game-aurora", title: "Северные письма", author: "LumaTL Stories", description: "Тихая история о переписке и тайне под бесконечным северным небом.", slug: "aurora-letters", engine: "renpy", adapter_id: "renpy-memory-provider", identity_rules: { executable_names: ["Aurora.exe"], required_files: ["game/identity.marker"] }, genres: ["Драма", "Тайна"], cover_url: "", subscription_tier: "free", status: "published", translation_version: "1.2.0" },
  { id: "game-the-fixer", title: "The Fixer", author: "Sam_Tail", description: "Взрослая сюжетная визуальная новелла с элементами симулятора жизни. Исследуйте Бластон, решайте проблемы влиятельных групп и определяйте собственный путь.", slug: "the-fixer", engine: "renpy", adapter_id: "renpy-memory-provider", identity_rules: { executable_names: ["TheFixer.exe", "TheFixer-32.exe"], required_files: ["game/script_version.txt"] }, genres: ["Визуальная новелла", "Симулятор жизни", "Сюжетная игра"], cover_url: "/assets/the-fixer-main-menu.webp", subscription_tier: "free", status: "published", translation_version: "0.0.0" },
  { id: "game-afterlight", title: "Протокол «Послесвет»", author: "LumaTL Stories", description: "Научно-фантастическая история о памяти, расстоянии и невозможном сигнале.", slug: "afterlight-protocol", engine: "renpy", genres: ["Фантастика", "Романтика"], cover_url: "", subscription_tier: "vip", status: "published", translation_version: "0.9.4" },
  { id: "game-velvet", title: "Бархатный сезон", author: "LumaTL Stories", description: "История о лете, которое не хочет заканчиваться.", slug: "velvet-season", engine: "renpy", genres: ["Драма", "Повседневность"], cover_url: "", subscription_tier: "premium", status: "published", translation_version: "2.0.1" },
];

export const demoCategories: GameCategory[] = [
  { id: "category-narrative", slug: "narrative", name: "Истории", sort_order: 10, active: true },
  { id: "category-sci-fi", slug: "sci-fi", name: "Фантастика", sort_order: 20, active: true },
  { id: "category-drama", slug: "drama", name: "Драма", sort_order: 30, active: true },
  { id: "category-romance", slug: "romance", name: "Романтика", sort_order: 40, active: true },
  { id: "category-mystery", slug: "mystery", name: "Тайна", sort_order: 50, active: true },
  { id: "category-slice-of-life", slug: "slice-of-life", name: "Повседневность", sort_order: 60, active: true },
];

export const demoStaffAssignments = [
  { user_id: "user-publisher", game_id: "game-aurora", roles: ["publisher"] as const },
  { user_id: "translator-aurora", game_id: "game-aurora", roles: ["translator"] as const },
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

export function resolveGameReleaseFromReleases(
  gameId: string,
  gameVersion: string,
  gameFingerprint: string | undefined,
  userTier: SubscriptionTier,
  releases: readonly TranslationRelease[],
  engine: EngineId = "renpy",
): ReleaseSelection | null {
  const game = demoGames.find((candidate) => candidate.id === gameId);
  return selectLatestPublishedRelease({
    game_id: gameId,
    engine: game?.engine ?? engine,
    game_version: gameVersion,
    game_fingerprint: gameFingerprint,
    user_tier: userTier,
    releases,
  });
}

export function catalogForTier(tier: SubscriptionTier): GameSummary[] {
  return demoGames.map((game) => ({ ...game, installed: false, update_available: false, subscription_tier: game.subscription_tier, ...(canAccessPackage(tier, game.subscription_tier) ? {} : {}) }));
}
