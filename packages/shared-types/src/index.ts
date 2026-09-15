export const subscriptionTiers = ["free", "vip", "premium"] as const;
export type SubscriptionTier = (typeof subscriptionTiers)[number];

export const packageStatuses = ["draft", "internal_test", "published", "archived"] as const;
export type PackageStatus = (typeof packageStatuses)[number];

export const releaseStatuses = [
  "draft",
  "uploaded",
  "validating",
  "pending_review",
  "approved",
  "published",
  "rejected",
  "withdrawn",
  "archived",
  "quarantined",
] as const;
export type TranslationReleaseStatus = (typeof releaseStatuses)[number];

export type ReleaseCompatibility =
  | { kind: "exact"; game_version: string }
  | { kind: "fingerprint"; value: string };

export type TranslationRelease = {
  id: string;
  game_id: string;
  engine: "renpy";
  compatibility: ReleaseCompatibility;
  translation_version: string;
  package_id: string;
  tier: SubscriptionTier;
  status: TranslationReleaseStatus;
  published_at: string | null;
  release_sequence: number;
};

export type ReleaseSelectionReason =
  | "selected"
  | "no_compatible_release"
  | "no_published_release"
  | "no_entitled_release";

export type ReleaseSelection = {
  release: TranslationRelease | null;
  reason: ReleaseSelectionReason;
};

export type ReleaseSelectionInput = {
  game_id: string;
  engine: TranslationRelease["engine"];
  game_version: string;
  game_fingerprint?: string;
  user_tier: SubscriptionTier;
  releases: readonly TranslationRelease[];
};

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

export function normalizeGameVersion(value: string): string {
  return value.trim().replace(/^v(?=\d)/i, "").replace(/\s+/g, " ");
}

function isCompatibleRelease(release: TranslationRelease, input: ReleaseSelectionInput): boolean {
  if (release.compatibility.kind === "exact") {
    return normalizeGameVersion(release.compatibility.game_version) === normalizeGameVersion(input.game_version);
  }
  return Boolean(input.game_fingerprint) && release.compatibility.value === input.game_fingerprint;
}

function compareReleaseRecency(left: TranslationRelease, right: TranslationRelease): number {
  const leftPublishedAt = left.published_at ? Date.parse(left.published_at) : 0;
  const rightPublishedAt = right.published_at ? Date.parse(right.published_at) : 0;
  if (leftPublishedAt !== rightPublishedAt) return rightPublishedAt - leftPublishedAt;
  if (left.release_sequence !== right.release_sequence) return right.release_sequence - left.release_sequence;
  return right.id.localeCompare(left.id);
}

export function selectLatestPublishedRelease(input: ReleaseSelectionInput): ReleaseSelection {
  const publishedForGame = input.releases.filter(
    (release) => release.game_id === input.game_id && release.engine === input.engine && release.status === "published",
  );

  if (publishedForGame.length === 0) return { release: null, reason: "no_published_release" };

  const compatible = publishedForGame.filter((release) => isCompatibleRelease(release, input));
  if (compatible.length === 0) return { release: null, reason: "no_compatible_release" };

  const entitled = compatible.filter((release) => canAccessPackage(input.user_tier, release.tier));
  if (entitled.length === 0) return { release: null, reason: "no_entitled_release" };

  return { release: [...entitled].sort(compareReleaseRecency)[0], reason: "selected" };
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
