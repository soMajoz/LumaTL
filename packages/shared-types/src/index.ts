export const subscriptionTiers = ["free", "vip", "premium"] as const;
export type SubscriptionTier = (typeof subscriptionTiers)[number];

export const subscriptionStatuses = ["active", "past_due", "paused", "cancelled"] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];

export type SubscriptionEvent = {
  event_id: string;
  provider: string;
  user_id: string;
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  provider_reference?: string;
  ends_at?: string;
};

export type LoaderUpdateManifest = {
  channel: "stable" | "beta";
  version: string;
  min_supported_version: string;
  download_url: string;
  sha256: string;
  published_at?: string;
  release_summary?: string;
  release_notes?: string[];
  /** Signature covering release notes and all current manifest fields. */
  release_signature?: string;
  signature: string;
};

export type ProductUpdateNews = {
  id: string;
  product: "website" | "launcher";
  version: string;
  title: string;
  summary: string;
  changes: string[];
  published_at: string;
};

export const deviceStatuses = ["active", "revoked"] as const;
export type DeviceStatus = (typeof deviceStatuses)[number];

export const launchSessionStatuses = ["active", "closed", "expired"] as const;
export type LaunchSessionStatus = (typeof launchSessionStatuses)[number];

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
  engine: EngineId;
  compatibility: ReleaseCompatibility;
  translation_version: string;
  package_id: string;
  tier: SubscriptionTier;
  status: TranslationReleaseStatus;
  published_at: string | null;
  release_sequence: number;
  created_by: string;
};

export type TranslationReleaseArchive = {
  id: string;
  release_id: string;
  snapshot: TranslationRelease;
  archived_by: string;
  reason?: string;
  archived_at: string;
  purged_at?: string;
  purged_by?: string;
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
  engine: EngineId;
  game_version: string;
  game_fingerprint?: string;
  user_tier: SubscriptionTier;
  releases: readonly TranslationRelease[];
};

export const systemRoles = [
  "customer",
  "translator",
  "publisher",
  "reviewer",
  "moderator",
  "admin",
  "super_admin",
] as const;
export type SystemRole = (typeof systemRoles)[number];

export const staffTitleRoles = ["translator", "publisher", "reviewer"] as const;
export type StaffTitleRole = (typeof staffTitleRoles)[number];

export type StaffTitleScope = {
  game_id: string;
  role: StaffTitleRole;
};

export const approvalRequestKinds = ["publish", "withdraw", "archive", "restore"] as const;
export type ApprovalRequestKind = (typeof approvalRequestKinds)[number];

export const approvalRequestStatuses = ["pending", "approved", "rejected", "cancelled"] as const;
export type ApprovalRequestStatus = (typeof approvalRequestStatuses)[number];

export type ReleaseWorkflowActor = {
  user_id: string;
  roles: readonly SystemRole[];
  assigned_game_ids: readonly string[];
  title_scopes?: readonly StaffTitleScope[];
};

export type ReleaseApprovalRequest = {
  id: string;
  release_id: string;
  game_id: string;
  kind: ApprovalRequestKind;
  requested_by: string;
  status: ApprovalRequestStatus;
  decided_by?: string;
  decision_reason?: string;
  created_at?: string;
  decided_at?: string;
};

export type ReleaseWorkflowAction =
  | "submit_for_review"
  | "approve"
  | "reject"
  | "publish"
  | "withdraw"
  | "archive"
  | "restore";

export type ReleaseWorkflowDecision =
  | { ok: true; next_status: TranslationReleaseStatus }
  | { ok: true; requires_approval: true; request_kind: ApprovalRequestKind }
  | {
      ok: false;
      code: "title_scope_denied" | "invalid_state_transition" | "approval_role_required" | "self_approval_denied" | "not_allowed";
    };

export type ReleaseWorkflowInput = {
  action: ReleaseWorkflowAction;
  release: TranslationRelease;
  actor: ReleaseWorkflowActor;
};

export const profileAvatarIds = [
  "cat", "dog", "rabbit", "bird", "fish", "moon", "sun", "star", "orbit", "cloud-moon",
  "gamepad", "rocket", "ghost", "sparkles", "gem", "heart", "leaf", "flower", "flame", "shield",
] as const;
export type ProfileAvatarId = (typeof profileAvatarIds)[number];

export function isProfileAvatarId(value: unknown): value is ProfileAvatarId {
  return typeof value === "string" && profileAvatarIds.includes(value as ProfileAvatarId);
}

export type AuthenticatedUser = {
  id: string;
  email: string;
  email_verified: boolean;
  profile_avatar_id?: ProfileAvatarId | null;
  subscription_tier: SubscriptionTier;
  subscription_status: SubscriptionStatus;
  subscription_ends_at?: string;
  roles: readonly SystemRole[];
  assigned_game_ids: readonly string[];
  title_scopes?: readonly StaffTitleScope[];
};

export type DeviceRecord = {
  id: string;
  user_id: string;
  name: string;
  fingerprint: string;
  status: DeviceStatus;
  first_seen_at: string;
  last_seen_at: string;
};

export const installationStatuses = ["active", "invalid", "revoked"] as const;
export type InstallationStatus = (typeof installationStatuses)[number];

export type GameInstallation = {
  id: string;
  user_id: string;
  device_id: string;
  game_id: string;
  path: string;
  executable_path: string;
  detected_version: string;
  fingerprint: string;
  status: InstallationStatus;
  last_verified_at: string;
  created_at: string;
  updated_at: string;
};

export const launchJournalStages = [
  "session_created",
  "entitlement_verified",
  "artifact_claimed",
  "provider_started",
  "game_started",
  "heartbeat",
  "game_exited",
  "session_closed",
  "failed",
] as const;
export type LaunchJournalStage = (typeof launchJournalStages)[number];

export type LaunchJournalEntry = {
  id: string;
  launch_session_id: string;
  user_id: string;
  stage: LaunchJournalStage;
  details?: Record<string, unknown>;
  created_at: string;
};

export type LaunchSession = {
  id: string;
  user_id: string;
  device_id: string;
  game_id: string;
  game_version: string;
  release_id: string;
  installation_id?: string;
  status: LaunchSessionStatus;
  created_at: string;
  expires_at: string;
};

export type ProviderLaunchGrant = {
  session: LaunchSession;
  provider_session_token: string;
};

export const gameSourceTypes = ["download", "official_store", "developer", "publisher", "project", "other"] as const;
export type GameSourceType = (typeof gameSourceTypes)[number];

export const gameSourceStatuses = ["pending", "approved", "rejected", "archived"] as const;
export type GameSourceStatus = (typeof gameSourceStatuses)[number];

export type GameCategory = {
  id: string;
  slug: string;
  name: string;
  sort_order: number;
  active: boolean;
};

export type GameSource = {
  id: string;
  game_id: string;
  type: GameSourceType;
  display_name: string;
  url: string;
  description?: string;
  added_by: string;
  status: GameSourceStatus;
  verified_at?: string;
  created_at: string;
};

export const bugReportStatuses = ["new", "triaged", "in_progress", "needs_info", "fixed", "released", "duplicate", "wont_fix"] as const;
export type BugReportStatus = (typeof bugReportStatuses)[number];

export const bugReportCategories = [
  "missing_translation",
  "translation_error",
  "translation_not_applied",
  "game_wont_launch",
  "folder_selection",
  "after_update",
  "other",
] as const;
export type BugReportCategory = (typeof bugReportCategories)[number];

export type BugReportAttachment = {
  id: string;
  file_name: string;
  mime_type: "image/png" | "image/jpeg" | "image/webp";
  size_bytes: number;
  sha256: string;
  created_at: string;
  message_id?: string;
};

export type BugReport = {
  id: string;
  game_id: string;
  game_version: string;
  release_id?: string;
  resolution_release_id?: string;
  reporter_user_id: string;
  status: BugReportStatus;
  title: string;
  description: string;
  original_text?: string;
  translated_text?: string;
  translation_key?: string;
  diagnostic_consent: boolean;
  category?: BugReportCategory;
  assigned_user_id?: string;
  archived_at?: string;
  archived_by_user_id?: string;
  attachments?: BugReportAttachment[];
  created_at: string;
  updated_at?: string;
};

export type BugReportMessage = {
  id: string;
  report_id: string;
  author_user_id: string;
  visibility: "public" | "internal";
  body: string;
  created_at: string;
  attachments?: BugReportAttachment[];
};

const bugReportTransitions: Readonly<Record<BugReportStatus, readonly BugReportStatus[]>> = {
  new: ["triaged", "in_progress", "duplicate", "wont_fix"],
  triaged: ["in_progress", "needs_info", "duplicate", "wont_fix"],
  in_progress: ["needs_info", "fixed", "duplicate", "wont_fix"],
  needs_info: ["triaged", "in_progress", "duplicate", "wont_fix"],
  fixed: ["released", "in_progress"],
  released: [],
  duplicate: [],
  wont_fix: [],
};

export function canTransitionBugReportStatus(current: BugReportStatus, next: BugReportStatus): boolean {
  return current === next || bugReportTransitions[current].includes(next);
}

export type BugReportAssignment = {
  user_id: string;
  game_id: string;
  roles: readonly SystemRole[];
};

export type BugReportNotification = {
  user_id: string;
  kind: "bug_report" | "bug_report_reply" | "bug_report_status";
  game_id: string;
  report_id: string;
};

export const chatSpaces = ["administration", "publishers", "users", "moderation"] as const;
export type ChatSpace = (typeof chatSpaces)[number];

export type ChatThread = {
  id: string;
  space: ChatSpace;
  visibility: "public" | "private";
  owner_user_id?: string;
  game_id?: string;
};

export type ChatMessage = {
  id: string;
  thread_id: string;
  author_user_id: string;
  body: string;
  created_at: string;
  edited_at?: string;
};

export type ChatPermissions = {
  can_read: boolean;
  can_write: boolean;
  can_moderate: boolean;
};

function isAdmin(actor: ReleaseWorkflowActor): boolean {
  return actor.roles.includes("admin") || actor.roles.includes("super_admin");
}

function isTitleStaff(actor: ReleaseWorkflowActor): boolean {
  return actor.roles.includes("publisher") || actor.roles.includes("translator") || actor.roles.includes("reviewer");
}

function hasAnyTitleScope(actor: ReleaseWorkflowActor, gameId: string): boolean {
  return actor.title_scopes !== undefined
    ? actor.title_scopes.some((scope) => scope.game_id === gameId && actor.roles.includes(scope.role))
    : actor.assigned_game_ids.includes(gameId);
}

export function chatPermissions(actor: ReleaseWorkflowActor, space: ChatSpace, thread?: ChatThread): ChatPermissions {
  if (isAdmin(actor)) return { can_read: true, can_write: true, can_moderate: true };
  if (actor.roles.includes("moderator")) {
    return space === "administration"
      ? { can_read: false, can_write: false, can_moderate: false }
      : { can_read: true, can_write: true, can_moderate: true };
  }
  if (isTitleStaff(actor)) {
    if (space === "publishers") return { can_read: true, can_write: true, can_moderate: false };
    if (space === "users" && thread?.visibility === "public") {
      const canWrite = !thread.game_id || hasAnyTitleScope(actor, thread.game_id);
      return { can_read: true, can_write: canWrite, can_moderate: false };
    }
    return { can_read: false, can_write: false, can_moderate: false };
  }
  if (actor.roles.includes("customer") && space === "users") {
    if (!thread || thread.visibility === "public") return { can_read: true, can_write: true, can_moderate: false };
    const isOwner = thread.owner_user_id === actor.user_id;
    return { can_read: isOwner, can_write: isOwner, can_moderate: false };
  }
  return { can_read: false, can_write: false, can_moderate: false };
}

export function visibleChatSpaces(actor: ReleaseWorkflowActor): ChatSpace[] {
  if (isAdmin(actor)) return [...chatSpaces];
  if (actor.roles.includes("moderator")) return chatSpaces.filter((space) => space !== "administration");
  if (isTitleStaff(actor)) return ["publishers", "users"];
  return chatSpaces.filter((space) => chatPermissions(actor, space).can_read);
}

export function routeBugReportNotifications(
  report: BugReport,
  assignments: readonly BugReportAssignment[],
): BugReportNotification[] {
  const notifications = new Map<string, BugReportNotification>();
  const category = report.category ?? "other";
  const translationIssue = ["missing_translation", "translation_error", "translation_not_applied"].includes(category);
  const eligibleRoles = translationIssue ? ["translator", "publisher"] : ["moderator"];
  for (const assignment of assignments
    .filter((assignment) => !translationIssue && assignment.roles.includes("moderator") || assignment.game_id === report.game_id)
    .filter((assignment) => assignment.user_id !== report.reporter_user_id)
    .filter((assignment) => assignment.roles.some((role) => eligibleRoles.includes(role)))) {
    notifications.set(`${assignment.user_id}:${report.id}`, {
      user_id: assignment.user_id,
      kind: "bug_report",
      game_id: report.game_id,
      report_id: report.id,
    });
  }
  return [...notifications.values()];
}

function hasRole(actor: ReleaseWorkflowActor, role: SystemRole): boolean {
  return actor.roles.includes(role);
}

function hasApprovalRole(actor: ReleaseWorkflowActor): boolean {
  return hasRole(actor, "admin") || hasRole(actor, "super_admin");
}

function hasTitleScope(actor: ReleaseWorkflowActor, gameId: string, requiredRole?: StaffTitleRole): boolean {
  if (hasApprovalRole(actor)) return true;
  if (actor.title_scopes !== undefined) {
    return actor.title_scopes.some((scope) => scope.game_id === gameId && (!requiredRole || scope.role === requiredRole));
  }
  return actor.assigned_game_ids.includes(gameId);
}

function requestedApprovalKind(action: ReleaseWorkflowAction): ApprovalRequestKind | null {
  if (action === "publish" || action === "withdraw" || action === "archive" || action === "restore") return action;
  return null;
}

function matchesRequestedState(action: ReleaseWorkflowAction, status: TranslationReleaseStatus): boolean {
  if (action === "publish") return status === "approved";
  if (action === "withdraw") return status === "published";
  if (action === "archive") return status === "withdrawn";
  if (action === "restore") return status === "archived";
  return true;
}

export function authorizeReleaseAction(input: ReleaseWorkflowInput): ReleaseWorkflowDecision {
  const { action, actor, release } = input;
  const isPublisher = hasRole(actor, "publisher") && !hasApprovalRole(actor);

  if (isPublisher) {
    if (!hasTitleScope(actor, release.game_id, "publisher")) return { ok: false, code: "title_scope_denied" };

    if (action === "submit_for_review") {
      if (!["draft", "uploaded", "validating"].includes(release.status)) return { ok: false, code: "invalid_state_transition" };
      return { ok: true, next_status: "pending_review" };
    }

    const requestKind = requestedApprovalKind(action);
    if (requestKind) {
      if (!matchesRequestedState(action, release.status)) return { ok: false, code: "invalid_state_transition" };
      return { ok: true, requires_approval: true, request_kind: requestKind };
    }

    return { ok: false, code: "not_allowed" };
  }

  if (!hasApprovalRole(actor)) return { ok: false, code: "approval_role_required" };
  if (["approve", "publish"].includes(action) && actor.user_id === release.created_by) {
    return { ok: false, code: "self_approval_denied" };
  }

  const nextStatuses: Partial<Record<ReleaseWorkflowAction, TranslationReleaseStatus>> = {
    approve: "approved",
    reject: "rejected",
    publish: "published",
    withdraw: "withdrawn",
    archive: "archived",
    restore: "approved",
  };
  const nextStatus = nextStatuses[action];
  if (!nextStatus) return { ok: false, code: "not_allowed" };
  if (action === "approve" || action === "reject") {
    if (release.status !== "pending_review") return { ok: false, code: "invalid_state_transition" };
  } else if (!matchesRequestedState(action, release.status)) {
    return { ok: false, code: "invalid_state_transition" };
  }

  return { ok: true, next_status: nextStatus };
}

export function canDecideApprovalRequest(actor: ReleaseWorkflowActor, request: ReleaseApprovalRequest): boolean {
  return hasApprovalRole(actor) && request.status === "pending" && actor.user_id !== request.requested_by;
}

export type InstallStrategy = "renpy_memory_provider";

export type EngineId = "renpy" | "unity";

export type EngineAdapterDescriptor = {
  adapter_id: string;
  engine: EngineId;
  adapter_version: string;
  min_launcher_version: string;
  provider_protocol: number;
  launch_strategy: "renpy_bootstrap_named_pipe" | "unity_signed_runtime";
  signed_release_sha256: string;
  status: "active" | "deprecated";
};

export type GameIdentityRules = {
  executable_names?: string[];
  required_files?: string[];
};

export function validateGameIdentityRules(rules: GameIdentityRules | undefined): string[] {
  const errors: string[] = [];
  const candidate = rules !== null && typeof rules === "object" && !Array.isArray(rules)
    ? rules as Record<string, unknown>
    : {};
  const executableNames = Array.isArray(candidate.executable_names) ? candidate.executable_names : [];
  const requiredFiles = Array.isArray(candidate.required_files) ? candidate.required_files : [];
  if (candidate.executable_names !== undefined && !Array.isArray(candidate.executable_names)) {
    errors.push("executable_names must be an array");
  }
  if (candidate.required_files !== undefined && !Array.isArray(candidate.required_files)) {
    errors.push("required_files must be an array");
  }
  if (executableNames.length === 0) errors.push("at least one expected executable is required");
  if (requiredFiles.length === 0) errors.push("at least one required identity file is required");
  for (const name of executableNames) {
    if (typeof name !== "string" || !name.trim() || /[\\/:\0]/.test(name) || !/\.exe$/i.test(name)) {
      errors.push(`invalid executable identity name: ${name}`);
    }
  }
  for (const value of requiredFiles) {
    if (typeof value !== "string") {
      errors.push(`invalid required identity path: ${value}`);
      continue;
    }
    const normalized = value.replaceAll("\\", "/");
    if (
      !normalized.trim()
      || normalized.startsWith("/")
      || /^[A-Za-z]:/.test(normalized)
      || normalized.split("/").some((part) => !part || part === "." || part === "..")
      || normalized.includes("\0")
    ) {
      errors.push(`invalid required identity path: ${value}`);
    }
  }
  return errors;
}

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

export type TranslationKeyEnvelope = {
  algorithm: "aes-256-gcm";
  nonce: string;
  auth_tag: string;
  ciphertext_base64: string;
};

export type KmsKeyEnvelope = {
  algorithm: "aws-kms";
  key_id: string;
  ciphertext_base64: string;
};

export type ProviderArtifactGrant = {
  ciphertext_base64: string;
  key_base64: string;
  payload: TranslationPayload;
};

export type TranslationPackageManifest = {
  package_id: string;
  game_id: string;
  engine: EngineId;
  language: string;
  package_version: string;
  required_game_version: string;
  tier: SubscriptionTier;
  install_strategy: InstallStrategy;
  files: TranslationFile[];
  payload: TranslationPayload;
  key_envelope?: TranslationKeyEnvelope | KmsKeyEnvelope;
  signature: string;
};

export type GameSummary = {
  id: string;
  title: string;
  author: string;
  description: string;
  slug: string;
  engine: EngineId;
  adapter_id?: string;
  adapter_available?: boolean;
  identity_rules?: GameIdentityRules;
  genres: string[];
  cover_url: string;
  subscription_tier: SubscriptionTier;
  status: "published" | "draft" | "archived";
  translation_version: string;
  artwork?: GameArtwork;
  installed?: boolean;
  update_available?: boolean;
};

export const gameArtworkAssetKinds = ["shared", "spotlight", "website", "card", "portrait"] as const;
export type GameArtworkAssetKind = (typeof gameArtworkAssetKinds)[number];
export const gameArtworkPlacements = ["spotlight", "website", "card", "portrait"] as const;
export type GameArtworkPlacementKind = (typeof gameArtworkPlacements)[number];
export type GameArtworkPosition = { asset: GameArtworkAssetKind; x: number; y: number };
export type GameArtworkAsset = {
  path: string;
  mime_type: "image/png" | "image/jpeg" | "image/webp";
  size_bytes: number;
  width: number;
  height: number;
  sha256: string;
};
export type GameArtwork = {
  assets: Partial<Record<GameArtworkAssetKind, GameArtworkAsset>>;
  placements: Record<GameArtworkPlacementKind, GameArtworkPosition>;
};

export type GameActivityStats = {
  game_id: string;
  unique_players: number;
  total_opens: number;
  playtime_seconds: number;
  user_opens: number;
  user_playtime_seconds: number;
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

export function isValidPackageId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(value);
}

export function validateManifest(manifest: TranslationPackageManifest): string[] {
  const errors: string[] = [];
  const candidate = manifest !== null && typeof manifest === "object" && !Array.isArray(manifest)
    ? manifest as unknown as Record<string, unknown>
    : null;
  if (!candidate) return ["manifest must be an object"];
  if (typeof candidate.package_id !== "string" || !isValidPackageId(candidate.package_id.trim())) errors.push("package_id is invalid");
  if (typeof candidate.game_id !== "string" || !candidate.game_id.trim() || candidate.game_id.length > 160) errors.push("game_id is required");
  if (candidate.engine !== "renpy") errors.push("unsupported engine");
  if (typeof candidate.signature !== "string" || !candidate.signature.trim()) errors.push("signature is required");
  if (!subscriptionTiers.includes(candidate.tier as SubscriptionTier)) errors.push("invalid subscription tier");
  if (candidate.install_strategy !== "renpy_memory_provider") errors.push("unsupported install strategy");
  if (typeof candidate.required_game_version !== "string" || !candidate.required_game_version.trim() || candidate.required_game_version.length > 128) errors.push("required game version is required");
  if (typeof candidate.language !== "string" || !candidate.language.trim() || candidate.language.length > 32) errors.push("language is required");
  if (typeof candidate.package_version !== "string" || !candidate.package_version.trim() || candidate.package_version.length > 128) errors.push("package version is required");
  if (!Array.isArray(candidate.files)) {
    errors.push("files must be an array");
  } else {
    for (const file of candidate.files) {
      if (!file || typeof file !== "object" || Array.isArray(file)) {
        errors.push("invalid translation file entry");
        continue;
      }
      const item = file as Record<string, unknown>;
      if (typeof item.path !== "string" || !isValidPackagePath(item.path)) errors.push(`invalid file path: ${String(item.path)}`);
      if (typeof item.sha256 !== "string" || !item.sha256.trim()) errors.push("invalid translation file hash");
      if (typeof item.size !== "number" || !Number.isInteger(item.size) || item.size < 0) errors.push("invalid translation file size");
    }
  }
  const payload = candidate.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    errors.push("encrypted payload is required");
  } else {
    const payloadRecord = payload as Record<string, unknown>;
    if (payloadRecord.algorithm !== "aes-256-gcm") errors.push("unsupported payload encryption");
    if (typeof payloadRecord.nonce !== "string" || !payloadRecord.nonce) errors.push("payload nonce is required");
    if (typeof payloadRecord.auth_tag !== "string" || !payloadRecord.auth_tag) errors.push("payload auth tag is required");
    if (typeof payloadRecord.ciphertext_sha256 !== "string" || !payloadRecord.ciphertext_sha256.trim()) errors.push("encrypted payload hash is required");
    if (typeof payloadRecord.size !== "number" || !Number.isInteger(payloadRecord.size) || payloadRecord.size < 0) errors.push("invalid encrypted payload size");
  }
  return errors;
}

export const providerProtocolVersion = 1 as const;
export const providerProtocolMaxFrameBytes = 1024 * 1024;
export const providerProtocolMaxTextBytes = 64 * 1024;
export const providerProtocolMaxRequestIdBytes = 256;

export type ProviderRequest =
  | { protocol: typeof providerProtocolVersion; type: "hello"; session_token: string }
  | { protocol: typeof providerProtocolVersion; type: "health"; session_token: string }
  | { protocol: typeof providerProtocolVersion; type: "translate"; session_token: string; request_id: string; text: string }
  | { protocol: typeof providerProtocolVersion; type: "shutdown"; session_token: string };

export type ProviderResponse =
  | { protocol: typeof providerProtocolVersion; type: "hello_ack"; request_id?: string }
  | { protocol: typeof providerProtocolVersion; type: "ready" }
  | { protocol: typeof providerProtocolVersion; type: "health"; status: "ok" }
  | { protocol: typeof providerProtocolVersion; type: "translation"; request_id: string; text: string }
  | { protocol: typeof providerProtocolVersion; type: "error"; code: "invalid_frame" | "unauthorized" | "unsupported_protocol" | "not_ready" | "handshake_required" | "duplicate_hello" | "internal_error"; request_id?: string }
  | { protocol: typeof providerProtocolVersion; type: "shutdown_ack" };

export function serializeProviderFrame(message: ProviderRequest | ProviderResponse): string {
  return `${JSON.stringify(message)}\n`;
}

export function parseProviderRequest(frame: string): ProviderRequest | null {
  if (
    !frame.endsWith("\n")
    || frame.slice(0, -1).includes("\n")
    || Buffer.byteLength(frame, "utf8") > providerProtocolMaxFrameBytes
  ) return null;
  try {
    const value = JSON.parse(frame.slice(0, -1)) as Partial<ProviderRequest>;
    if (
      value.protocol !== providerProtocolVersion
      || typeof value.type !== "string"
      || typeof value.session_token !== "string"
      || !value.session_token
      || Buffer.byteLength(value.session_token, "utf8") > providerProtocolMaxTextBytes
    ) return null;
    if (value.type === "hello" || value.type === "health" || value.type === "shutdown") return value as ProviderRequest;
    if (
      value.type === "translate"
      && typeof value.request_id === "string"
      && Buffer.byteLength(value.request_id, "utf8") <= providerProtocolMaxRequestIdBytes
      && typeof value.text === "string"
      && Buffer.byteLength(value.text, "utf8") <= providerProtocolMaxTextBytes
    ) return value as ProviderRequest;
    return null;
  } catch {
    return null;
  }
}
