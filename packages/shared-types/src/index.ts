export const subscriptionTiers = ["free", "vip", "premium"] as const;
export type SubscriptionTier = (typeof subscriptionTiers)[number];

export const packageStatuses = ["draft", "internal_test", "published", "archived"] as const;
export type PackageStatus = (typeof packageStatuses)[number];

export type InstallStrategy = "renpy_memory_provider";

export type TranslationFile = {
  path: string;
  sha256: string;
  size: number;
};

export type TranslationPayload = {
  algorithm: "aes-256-gcm";
  nonce: string;
  auth_tag: string;
  ciphertext_sha256: string;
  size: number;
};

export type TranslationPackageManifest = {
  package_id: string;
  game_id: string;
  engine: "renpy";
  language: string;
  package_version: string;
  required_game_version: string;
  tier: SubscriptionTier;
  install_strategy: InstallStrategy;
  files: TranslationFile[];
  payload: TranslationPayload;
  signature: string;
};

export type GameSummary = {
  id: string;
  title: string;
  slug: string;
  engine: "renpy";
  genres: string[];
  cover_url: string;
  subscription_tier: SubscriptionTier;
  status: "published" | "draft" | "archived";
  translation_version: string;
  installed?: boolean;
  update_available?: boolean;
};

export function tierRank(tier: SubscriptionTier): number {
  return subscriptionTiers.indexOf(tier);
}

export function canAccessPackage(userTier: SubscriptionTier, packageTier: SubscriptionTier): boolean {
  return tierRank(userTier) >= tierRank(packageTier);
}

export function isValidPackagePath(path: string): boolean {
  if (!path || path.includes("\\") || path.startsWith("/") || path.includes("..")) return false;
  return path.split("/").every((segment) => segment.length > 0 && segment !== ".");
}

export function validateManifest(manifest: TranslationPackageManifest): string[] {
  const errors: string[] = [];
  if (!manifest.package_id || !manifest.game_id) errors.push("package_id and game_id are required");
  if (manifest.engine !== "renpy") errors.push("unsupported engine");
  if (!manifest.signature) errors.push("signature is required");
  if (!subscriptionTiers.includes(manifest.tier)) errors.push("invalid subscription tier");
  if (manifest.install_strategy !== "renpy_memory_provider") errors.push("unsupported install strategy");
  if (!manifest.required_game_version) errors.push("required game version is required");
  for (const file of manifest.files ?? []) {
    if (!isValidPackagePath(file.path)) errors.push(`invalid file path: ${file.path}`);
  }
  if (!manifest.payload?.ciphertext_sha256) errors.push("encrypted payload hash is required");
  return errors;
}
