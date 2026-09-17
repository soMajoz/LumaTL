import Fastify from "fastify";
import cors from "@fastify/cors";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { demoTranslationReleases, resolveGameRelease, resolveGameReleaseFromReleases } from "./domain.js";
import {
  authenticateAccessToken,
  applySubscriptionEvent,
  closeLaunchSession,
  createAccessToken,
  createAuthStore,
  createLaunchSession,
  createUserRecord,
  cleanupExpiredRefreshTokens,
  expireSubscriptions as expireSubscriptionsInMemory,
  expireLaunchSessions as expireLaunchSessionsInMemory,
  hashOpaqueToken,
  login,
  refreshAccessToken,
  revokeAccessSession,
  revokeRefreshToken,
  rotateProviderSessionToken,
  type AccessTokenClaims,
} from "./auth.js";
import { addNotifications, createBugReport, createSource, createSupportStore, withSourceStatus, validateSourceUrl } from "./support.js";
import {
  authorizeReleaseAction,
  bugReportStatuses,
  canTransitionBugReportStatus,
  canDecideApprovalRequest,
  chatSpaces,
  chatPermissions,
  gameSourceStatuses,
  gameSourceTypes,
  normalizeGameVersion,
  isValidPackageId,
  releaseStatuses,
  routeBugReportNotifications,
  subscriptionTiers,
  visibleChatSpaces,
  validateGameIdentityRules,
  type ApprovalRequestKind,
  type AuthenticatedUser,
  type GameCategory,
  type GameSummary,
  type ChatMessage,
  type ChatThread,
  type DeviceRecord,
  type ReleaseApprovalRequest,
  type ReleaseWorkflowAction,
  type ReleaseWorkflowActor,
  type ReleaseCompatibility,
  type SystemRole,
  type SubscriptionEvent,
  type TranslationRelease,
  type TranslationReleaseArchive,
} from "@lumatl/shared-types";
import { createPostgresPool } from "./db/client.js";
import { apiMigrations } from "./db/migrations.js";
import { applyMigrations } from "./db/runner.js";
import { claimLaunchArtifact, cleanupAuthState, expireLaunchSessions as expireLaunchSessionsInDatabase, expireSubscriptions as expireSubscriptionsInDatabase, finalizeProviderGrant, insertLaunchSessionWithJournal, insertUser, loadAccessSessionState, loadAuthStore, loadLaunchSessionAccess, loadLoginState, loadRefreshTokenState, persistLogin, persistSubscriptionEvent, rollbackLaunchArtifactClaim, revokeAccessSession as revokeAccessSessionInDatabase, revokeRefreshToken as revokeRefreshTokenInDatabase, setTitleScope, setUserRole } from "./db/auth-repository.js";
import { cleanupRateLimitWindows, consumePersistentRateLimit } from "./db/rate-limit-repository.js";
import { insertAuditEvent } from "./db/audit-repository.js";
import { closeLaunchSessionWithJournal, insertLaunchJournal, loadInstallations, recordActiveLaunchEvent, upsertInstallation } from "./db/installation-repository.js";
import { insertBugReportWithNotifications, insertChatMessage, insertChatThread, insertSource, loadSupportStore, processNotificationOutbox, updateBugReportStatus, updateSourceStatus } from "./db/support-repository.js";
import { catalogForTierFromStore, createCatalogStore, insertCategory, insertGameWithCategories, loadCatalogStore, updateGameIdentityRules, updateGameStatus } from "./db/catalog-repository.js";
import {
  insertApprovalRequest,
  insertRelease,
  loadAllReleases,
  loadApprovalRequests,
  loadReleaseArchives,
  loadPublishedReleases,
  decideApprovalWithTransition,
  finalizeArtifactUpload,
  purgeReleaseArchive,
  purgeReleaseArchiveWithAudit,
  transitionReleaseWithAudit,
  updateReleaseStatus,
} from "./db/release-repository.js";
import { ArtifactAlreadyExistsError, createProviderArtifact, createTranslationArtifactRepository, decodeBase64UrlStrict, seedDemoArtifacts, validateUploadedArtifact, type TranslationArtifactRepository } from "./translation-artifacts.js";
import { createS3ArtifactRepositoryFromEnv } from "./s3-artifact-repository.js";
import { validateManifest } from "@lumatl/shared-types";
import { verifyLoaderUpdateManifest, verifyManifestSignature } from "../../../tools/package-builder/src/index.js";
import { engineAdapters, findEngineAdapter, negotiateAdapterCompatibility } from "./adapters.js";
import { readApiRuntimeConfig } from "./config.js";
import { actorRateLimitIdentity, InMemoryRateLimiter, positiveEnvNumber } from "./rate-limit.js";
import { createMetrics, recordEvent, recordJobFailure, recordJobSuccess, recordRequest, recordResponse, renderPrometheus } from "./metrics.js";

const artifactMaxBytes = positiveEnvNumber(process.env, "LUMATL_ARTIFACT_MAX_BYTES", 128 * 1024 * 1024);
const apiBodyLimit = positiveEnvNumber(process.env, "LUMATL_API_BODY_LIMIT_BYTES", Math.ceil(artifactMaxBytes * 2.5));
const releaseActions: readonly ReleaseWorkflowAction[] = [
  "submit_for_review",
  "approve",
  "reject",
  "publish",
  "withdraw",
  "archive",
  "restore",
];
const app = Fastify({ logger: true, bodyLimit: apiBodyLimit });
const runtimeConfig = readApiRuntimeConfig();
await app.register(cors, {
  origin: runtimeConfig.allowedOrigins.length > 0
    ? (origin, callback) => callback(null, !origin || runtimeConfig.allowedOrigins.includes(origin))
    : true,
});
const authStore = createAuthStore();
const supportStore = createSupportStore();
const catalogStore = createCatalogStore();
const releaseStore = new Map<string, TranslationRelease>(demoTranslationReleases.map((release) => [release.id, { ...release }]));
const approvalStore = new Map<string, ReleaseApprovalRequest>();
const archiveStore = new Map<string, TranslationReleaseArchive>();
const providerArtifactIssued = new Map<string, string>();
const installationStore = new Map<string, import("@lumatl/shared-types").GameInstallation>();
const artifactRepository: TranslationArtifactRepository = createS3ArtifactRepositoryFromEnv() ?? createTranslationArtifactRepository();
const authSecret = runtimeConfig.authSecret;
const metrics = createMetrics();
const persistencePool = process.env.DATABASE_URL && process.env.NODE_ENV !== "test" ? createPostgresPool() : null;
if (
  process.env.NODE_ENV === "test"
  || (
    process.env.NODE_ENV !== "production"
    && !process.env.DATABASE_URL
    && !process.env.LUMATL_S3_BUCKET
    && !process.env.LUMATL_ARTIFACT_MASTER_KEY
  )
) await seedDemoArtifacts(artifactRepository);
if (persistencePool) await applyMigrations(persistencePool, apiMigrations);
if (persistencePool) {
  await loadAuthStore(persistencePool, authStore);
  await loadSupportStore(persistencePool, supportStore);
  await loadCatalogStore(persistencePool, catalogStore);
  releaseStore.clear();
  for (const release of await loadAllReleases(persistencePool)) releaseStore.set(release.id, release);
  for (const approvalRequest of await loadApprovalRequests(persistencePool)) approvalStore.set(approvalRequest.id, approvalRequest);
  for (const archive of await loadReleaseArchives(persistencePool)) archiveStore.set(archive.id, archive);
}
let subscriptionReconcileTimer: NodeJS.Timeout | undefined;
let notificationOutboxTimer: NodeJS.Timeout | undefined;
let housekeepingTimer: NodeJS.Timeout | undefined;
const memoryRateLimiter = new InMemoryRateLimiter();

function requestRouteLabel(request: { url: string; routeOptions?: { url?: string } }): string {
  return request.routeOptions?.url ?? request.url.split("?")[0].replace(/\/[0-9a-f]{8,}(?:-[0-9a-f-]+)?(?=\/|$)/gi, "/:id");
}

app.addHook("onRequest", async (request, reply) => {
  recordRequest(metrics, request.method);
  reply.header("x-request-id", request.id);
});

app.addHook("onResponse", async (request) => {
  recordResponse(metrics, request.method, requestRouteLabel(request), request.raw.statusCode ?? 200);
});

function bearerToken(request: { headers: Record<string, string | string[] | undefined> }): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

const inputLimits = {
  id: 160,
  token: 4_096,
  email: 320,
  password: 1024,
  deviceName: 128,
  deviceFingerprint: 512,
  path: 32768,
  version: 128,
  fingerprint: 256,
  slug: 128,
  name: 256,
  title: 256,
  description: 20_000,
  url: 2_048,
  packageId: 256,
  translationVersion: 128,
  language: 32,
  provider: 64,
  eventId: 256,
  providerReference: 256,
  kmsKeyId: 256,
  reason: 4_000,
  chatBody: 20_000,
  translationKey: 1_024,
  translationText: 50_000,
  launcherVersion: 64,
  adapterVersion: 64,
  adapterReleaseSha256: 64,
  launchDetailsBytes: 64 * 1024,
} as const;

function bodyObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function nonEmptyText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength;
}

function isOptionalText(value: unknown, maxLength: number): boolean {
  return value === undefined || (typeof value === "string" && value.trim().length <= maxLength);
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength
    ? value.trim()
    : undefined;
}

function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || typeof value === "boolean";
}

function isOptionalRecord(value: unknown): boolean {
  return value === undefined || bodyObject(value) !== null;
}

function isOptionalBoundedRecord(value: unknown, maxBytes: number): boolean {
  if (value === undefined) return true;
  const object = bodyObject(value);
  if (!object) return false;
  try {
    return Buffer.byteLength(JSON.stringify(object), "utf8") <= maxBytes;
  } catch {
    return false;
  }
}

function isStringArray(value: unknown, maxItems: number, maxItemLength: number): value is string[] {
  return Array.isArray(value)
    && value.length <= maxItems
    && value.every((item) => typeof item === "string" && item.trim().length > 0 && item.trim().length <= maxItemLength);
}

function isFiniteInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function isOptionalIsoTimestamp(value: unknown): boolean {
  return value === undefined
    || (typeof value === "string" && value.length <= 64 && Number.isFinite(Date.parse(value)));
}

function isIdentityRulesInput(value: unknown): value is import("@lumatl/shared-types").GameIdentityRules {
  const rules = bodyObject(value);
  if (!rules) return false;
  return (rules.executable_names === undefined || isStringArray(rules.executable_names, 32, 256))
    && (rules.required_files === undefined || isStringArray(rules.required_files, 128, 512));
}

function isReleaseCompatibilityInput(value: unknown): value is ReleaseCompatibility {
  const compatibility = bodyObject(value);
  if (!compatibility || typeof compatibility.kind !== "string") return false;
  if (compatibility.kind === "exact") {
    return nonEmptyText(compatibility.game_version, inputLimits.version);
  }
  if (compatibility.kind === "fingerprint") {
    return nonEmptyText(compatibility.value, inputLimits.fingerprint);
  }
  return false;
}

function isHexDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function isBase64UrlText(value: unknown, maxLength: number): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && /^[A-Za-z0-9_-]+$/.test(value);
}

function isTranslationManifestInput(value: unknown): value is import("@lumatl/shared-types").TranslationPackageManifest {
  const manifest = bodyObject(value);
  if (
    !manifest
    || !nonEmptyText(manifest.package_id, inputLimits.packageId)
    || !nonEmptyText(manifest.game_id, inputLimits.id)
    || manifest.engine !== "renpy"
    || !nonEmptyText(manifest.language, inputLimits.language)
    || !nonEmptyText(manifest.package_version, inputLimits.translationVersion)
    || !nonEmptyText(manifest.required_game_version, inputLimits.version)
    || typeof manifest.tier !== "string"
    || !subscriptionTiers.includes(manifest.tier as (typeof subscriptionTiers)[number])
    || manifest.install_strategy !== "renpy_memory_provider"
    || !nonEmptyText(manifest.signature, 8_192)
    || !isPayloadInput(manifest.payload)
    || !Array.isArray(manifest.files)
    || manifest.files.length > 10_000
    || !manifest.files.every((file) => {
      const item = bodyObject(file);
      return Boolean(
        item
        && nonEmptyText(item.path, 512)
        && isHexDigest(item.sha256)
        && isFiniteInteger(item.size, 0, artifactMaxBytes),
      );
    })
    || (manifest.key_envelope !== undefined && !isKeyEnvelopeInput(manifest.key_envelope))
  ) {
    return false;
  }
  return true;
}

function isPayloadInput(value: unknown): value is import("@lumatl/shared-types").TranslationPayload {
  const payload = bodyObject(value);
  return Boolean(
    payload
    && payload.algorithm === "aes-256-gcm"
    && isBase64UrlText(payload.nonce, 128)
    && isBase64UrlText(payload.auth_tag, 128)
    && isHexDigest(payload.ciphertext_sha256)
    && isFiniteInteger(payload.size, 0, artifactMaxBytes),
  );
}

function isKeyEnvelopeInput(value: unknown): value is import("@lumatl/shared-types").TranslationKeyEnvelope | import("@lumatl/shared-types").KmsKeyEnvelope {
  const envelope = bodyObject(value);
  if (!envelope || !isBase64UrlText(envelope.ciphertext_base64, 16_384)) return false;
  if (envelope.algorithm === "aes-256-gcm") {
    return isBase64UrlText(envelope.nonce, 128) && isBase64UrlText(envelope.auth_tag, 128);
  }
  return envelope.algorithm === "aws-kms" && nonEmptyText(envelope.key_id, inputLimits.kmsKeyId);
}

function manifestVerificationPublicKey(): string | undefined {
  const configuredPublicKey = process.env.LUMATL_MANIFEST_PUBLIC_KEY?.trim();
  return configuredPublicKey?.includes("BEGIN")
    ? configuredPublicKey
    : configuredPublicKey
      ? Buffer.from(configuredPublicKey, "base64").toString("utf8")
      : undefined;
}

type AuthenticatedRequest = {
  user: AuthenticatedUser;
  device: DeviceRecord;
  claims: AccessTokenClaims;
};
const requestAuthorizationCache = new WeakMap<object, AuthenticatedRequest | null>();

function authenticatedRequest(request: { headers: Record<string, string | string[] | undefined> }): AuthenticatedRequest | null {
  if (persistencePool && requestAuthorizationCache.has(request)) {
    return requestAuthorizationCache.get(request) ?? null;
  }
  const token = bearerToken(request);
  return token ? authenticateAccessToken(authStore, token, authSecret) : null;
}

async function authoritativeAuthenticatedRequest(
  request: { headers: Record<string, string | string[] | undefined> },
): Promise<AuthenticatedRequest | null> {
  if (persistencePool && requestAuthorizationCache.has(request)) {
    return requestAuthorizationCache.get(request) ?? null;
  }
  const auth = authenticatedRequest(request);
  if (!persistencePool) return auth;
  if (!auth) {
    requestAuthorizationCache.set(request, null);
    return null;
  }
  const state = await loadAccessSessionState(persistencePool, {
    userId: auth.user.id,
    deviceId: auth.device.id,
    sessionId: auth.claims.session_id,
  });
  if (!state?.active) {
    requestAuthorizationCache.set(request, null);
    return null;
  }
  const scoped = deriveActiveScopes(state.roles, state.title_scopes);
  const user = {
    ...auth.user,
    roles: state.roles,
    ...scoped,
    subscription_tier: state.subscription_tier,
    subscription_status: state.subscription_status,
    ...(state.subscription_ends_at ? { subscription_ends_at: state.subscription_ends_at } : { subscription_ends_at: undefined }),
  };
  const currentUser = authStore.users.get(user.id);
  if (currentUser) authStore.users.set(user.id, { ...currentUser, ...user });
  const authoritative = { ...auth, user };
  requestAuthorizationCache.set(request, authoritative);
  return authoritative;
}

function opaqueTokenMatches(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashOpaqueToken(token), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function secretMatches(actualValue: unknown, expectedValue: string): boolean {
  if (typeof actualValue !== "string") return false;
  const actual = Buffer.from(actualValue);
  const expected = Buffer.from(expectedValue);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function launchEventAuthorization(
  request: { headers: Record<string, string | string[] | undefined> },
  sessionId: string,
): Promise<{ user_id: string; session: import("@lumatl/shared-types").LaunchSession } | null> {
  let session = authStore.launchSessions.get(sessionId);
  let providerTokenHash = authStore.providerTokenHashes.get(sessionId);
  if (persistencePool) {
    const persisted = await loadLaunchSessionAccess(persistencePool, sessionId);
    if (!persisted) {
      authStore.launchSessions.delete(sessionId);
      authStore.providerTokenHashes.delete(sessionId);
      return null;
    }
    session = persisted.session;
    authStore.launchSessions.set(sessionId, session);
    if (
      session.status !== "active"
      || Date.parse(session.expires_at) <= Date.now()
    ) {
      authStore.providerTokenHashes.delete(sessionId);
      return null;
    }
    if (persisted.provider_token_hash) {
      providerTokenHash = persisted.provider_token_hash;
      authStore.providerTokenHashes.set(sessionId, persisted.provider_token_hash);
    } else {
      providerTokenHash = undefined;
      authStore.providerTokenHashes.delete(sessionId);
    }
  }
  if (!session) return null;
  const auth = await authoritativeAuthenticatedRequest(request);
  if (auth && session.user_id === auth.user.id && session.device_id === auth.device.id) {
    return { user_id: auth.user.id, session };
  }
  const providerToken = request.headers["x-lumatl-provider-token"];
  if (
    session.status === "active"
    && Date.parse(session.expires_at) > Date.now()
    && typeof providerToken === "string"
    && providerToken.trim()
    && providerTokenHash
    && opaqueTokenMatches(providerToken, providerTokenHash)
  ) {
    return { user_id: session.user_id, session };
  }
  return null;
}

type RateLimitRule = {
  scope: string;
  limit: number;
  windowMs: number;
  identity: "ip" | "actor";
};

function rateLimitRule(request: { method: string; url: string }): RateLimitRule | null {
  const path = request.url.split("?")[0];
  const method = request.method.toUpperCase();
  if (method === "POST" && path === "/auth/login") {
    return {
      scope: "auth-login",
      limit: positiveEnvNumber(process.env, "LUMATL_LOGIN_RATE_LIMIT", 10),
      windowMs: positiveEnvNumber(process.env, "LUMATL_LOGIN_RATE_WINDOW_MS", 15 * 60 * 1000),
      identity: "ip",
    };
  }
  if (method === "POST" && path === "/auth/refresh") {
    return {
      scope: "auth-refresh",
      limit: positiveEnvNumber(process.env, "LUMATL_REFRESH_RATE_LIMIT", 30),
      windowMs: positiveEnvNumber(process.env, "LUMATL_REFRESH_RATE_WINDOW_MS", 15 * 60 * 1000),
      identity: "ip",
    };
  }
  if (method === "POST" && path.startsWith("/billing/webhooks/")) {
    return {
      scope: "billing-webhook",
      limit: positiveEnvNumber(process.env, "LUMATL_WEBHOOK_RATE_LIMIT", 120),
      windowMs: positiveEnvNumber(process.env, "LUMATL_WEBHOOK_RATE_WINDOW_MS", 60 * 1000),
      identity: "ip",
    };
  }
  if (method === "POST" && path === "/bug-reports") {
    return {
      scope: "bug-report",
      limit: positiveEnvNumber(process.env, "LUMATL_BUG_REPORT_RATE_LIMIT", 20),
      windowMs: positiveEnvNumber(process.env, "LUMATL_BUG_REPORT_RATE_WINDOW_MS", 60 * 60 * 1000),
      identity: "actor",
    };
  }
  if (method === "POST" && path.startsWith("/releases/") && path.endsWith("/artifact")) {
    return {
      scope: "artifact-upload",
      limit: positiveEnvNumber(process.env, "LUMATL_ARTIFACT_RATE_LIMIT", 20),
      windowMs: positiveEnvNumber(process.env, "LUMATL_ARTIFACT_RATE_WINDOW_MS", 60 * 60 * 1000),
      identity: "actor",
    };
  }
  if (method === "POST" && path === "/launch-sessions") {
    return {
      scope: "launch-session",
      limit: positiveEnvNumber(process.env, "LUMATL_LAUNCH_RATE_LIMIT", 30),
      windowMs: positiveEnvNumber(process.env, "LUMATL_LAUNCH_RATE_WINDOW_MS", 60 * 1000),
      identity: "actor",
    };
  }
  if (method === "POST" && /^\/launch-sessions\/[^/]+\/provider-grant$/.test(path)) {
    return {
      scope: "provider-grant",
      limit: positiveEnvNumber(process.env, "LUMATL_PROVIDER_GRANT_RATE_LIMIT", 10),
      windowMs: positiveEnvNumber(process.env, "LUMATL_PROVIDER_GRANT_RATE_WINDOW_MS", 60 * 1000),
      identity: "actor",
    };
  }
  if (method === "POST" && /^\/launch-sessions\/[^/]+\/events$/.test(path)) {
    return {
      scope: "launch-event",
      limit: positiveEnvNumber(process.env, "LUMATL_LAUNCH_EVENT_RATE_LIMIT", 120),
      windowMs: positiveEnvNumber(process.env, "LUMATL_LAUNCH_EVENT_RATE_WINDOW_MS", 60 * 1000),
      identity: "actor",
    };
  }
  if (method === "POST" && /^\/launch-sessions\/[^/]+\/close$/.test(path)) {
    return {
      scope: "launch-close",
      limit: positiveEnvNumber(process.env, "LUMATL_LAUNCH_CLOSE_RATE_LIMIT", 30),
      windowMs: positiveEnvNumber(process.env, "LUMATL_LAUNCH_CLOSE_RATE_WINDOW_MS", 60 * 1000),
      identity: "actor",
    };
  }
  if (method === "POST" && (path === "/chat/threads" || path.endsWith("/messages"))) {
    return {
      scope: "chat-write",
      limit: positiveEnvNumber(process.env, "LUMATL_CHAT_RATE_LIMIT", 60),
      windowMs: positiveEnvNumber(process.env, "LUMATL_CHAT_RATE_WINDOW_MS", 60 * 1000),
      identity: "actor",
    };
  }
  return null;
}

function requestRateIdentity(request: { ip: string; headers: Record<string, string | string[] | undefined> }, identity: RateLimitRule["identity"]): string {
  if (identity === "ip") return request.ip || "unknown";
  const auth = authenticatedRequest(request);
  if (auth) return actorRateLimitIdentity(auth.user.id, auth.device.id);
  const token = bearerToken(request);
  return token ? `actor:${hashOpaqueToken(token)}` : `ip:${request.ip || "unknown"}`;
}

app.addHook("onRequest", async (request, reply) => {
  if (process.env.NODE_ENV === "test") return;
  const rule = rateLimitRule(request);
  if (!rule) return;
  const key = `${rule.scope}:${requestRateIdentity(request, rule.identity)}`;
  const decision = persistencePool
    ? await consumePersistentRateLimit(persistencePool, key, rule.limit, rule.windowMs)
    : memoryRateLimiter.consume(key, rule.limit, rule.windowMs);
  if (!decision.allowed) {
    return reply
      .code(429)
      .header("retry-after", String(decision.retry_after_seconds))
      .send({ error: "rate_limit_exceeded", retry_after_seconds: decision.retry_after_seconds });
  }
});

app.addHook("preHandler", async (request) => {
  if (!persistencePool || !bearerToken(request)) return;
  const auth = await authoritativeAuthenticatedRequest(request);
  if (auth && requiresAuthoritativeReleaseState(request.url)) await refreshAuthoritativeReleaseState();
});

function actorFor(auth: NonNullable<ReturnType<typeof authenticatedRequest>>): ReleaseWorkflowActor {
  return {
    user_id: auth.user.id,
    roles: auth.user.roles,
    assigned_game_ids: auth.user.assigned_game_ids,
    title_scopes: auth.user.title_scopes,
  };
}

function staffAssignments() {
  return [...authStore.users.values()].flatMap((user) => {
    if (user.title_scopes !== undefined) {
      return user.title_scopes
        .filter((scope) => user.roles.includes(scope.role))
        .map((scope) => ({
          user_id: user.id,
          game_id: scope.game_id,
          roles: [scope.role] as readonly SystemRole[],
        }));
    }
    return user.assigned_game_ids.map((game_id) => ({
      user_id: user.id,
      game_id,
      roles: user.roles,
    }));
  });
}

function hasActiveTitleScope(
  user: { roles: readonly SystemRole[]; assigned_game_ids: readonly string[]; title_scopes?: readonly import("@lumatl/shared-types").StaffTitleScope[] },
  gameId: string,
  role: import("@lumatl/shared-types").StaffTitleRole,
): boolean {
  if (!user.roles.includes(role)) return false;
  return user.title_scopes !== undefined
    ? user.title_scopes.some((scope) => scope.game_id === gameId && scope.role === role)
    : user.assigned_game_ids.includes(gameId);
}

function deriveActiveScopes(
  roles: readonly SystemRole[],
  scopes: readonly import("@lumatl/shared-types").StaffTitleScope[],
): { title_scopes: import("@lumatl/shared-types").StaffTitleScope[]; assigned_game_ids: string[] } {
  const title_scopes = scopes.filter((scope) => roles.includes(scope.role));
  return {
    title_scopes,
    assigned_game_ids: [...new Set(title_scopes.map((scope) => scope.game_id))],
  };
}

function releaseStatusCode(code: string): number {
  return ["title_scope_denied", "approval_role_required", "self_approval_denied", "not_allowed"].includes(code) ? 403 : 409;
}

async function setReleaseStatus(release: TranslationRelease, status: TranslationRelease["status"]): Promise<TranslationRelease> {
  const updated = { ...release, status };
  if (status === "published" && !updated.published_at) updated.published_at = new Date().toISOString();
  if (persistencePool) await updateReleaseStatus(persistencePool, updated);
  releaseStore.set(release.id, updated);
  return updated;
}

async function createApprovalRequest(release: TranslationRelease, kind: ApprovalRequestKind, actor: ReleaseWorkflowActor): Promise<ReleaseApprovalRequest> {
  const request: ReleaseApprovalRequest = {
    id: `approval-${randomUUID()}`,
    release_id: release.id,
    game_id: release.game_id,
    kind,
    requested_by: actor.user_id,
    status: "pending",
    created_at: new Date().toISOString(),
  };
  if (persistencePool) await insertApprovalRequest(persistencePool, request);
  approvalStore.set(request.id, request);
  return request;
}

async function resolveReleaseForRequest(gameId: string, gameVersion: string, fingerprint: string | undefined, tier: Parameters<typeof resolveGameRelease>[3]) {
  if (persistencePool) {
    const releases = await loadPublishedReleases(persistencePool, gameId);
    return resolveGameReleaseFromReleases(gameId, gameVersion, fingerprint, tier, releases, catalogStore.games.get(gameId)?.engine);
  }
  return resolveGameRelease(gameId, gameVersion, fingerprint, tier);
}

async function recordAudit(actorId: string | null, eventType: string, targetType: string, targetId: string, details: Record<string, unknown>): Promise<void> {
  if (!persistencePool) return;
  await insertAuditEvent(persistencePool, {
    id: `audit-${randomUUID()}`,
    actor_id: actorId,
    event_type: eventType,
    target_type: targetType,
    target_id: targetId,
    details,
  });
}

async function recordLaunchJournal(sessionId: string, userId: string, stage: import("@lumatl/shared-types").LaunchJournalStage, details: Record<string, unknown> = {}): Promise<void> {
  if (!persistencePool) return;
  await insertLaunchJournal(persistencePool, {
    id: `journal-${randomUUID()}`,
    launch_session_id: sessionId,
    user_id: userId,
    stage,
    details,
    created_at: new Date().toISOString(),
  });
}

async function loadAuthoritativeLaunchSession(sessionId: string): Promise<import("@lumatl/shared-types").LaunchSession | null> {
  const local = authStore.launchSessions.get(sessionId);
  if (!persistencePool) return local ?? null;
  const persisted = await loadLaunchSessionAccess(persistencePool, sessionId);
  if (!persisted) {
    authStore.launchSessions.delete(sessionId);
    authStore.providerTokenHashes.delete(sessionId);
    return null;
  }
  authStore.launchSessions.set(sessionId, persisted.session);
  if (persisted.provider_token_hash) {
    authStore.providerTokenHashes.set(sessionId, persisted.provider_token_hash);
  } else {
    authStore.providerTokenHashes.delete(sessionId);
  }
  return persisted.session;
}

function syncClosedLaunchSession(sessionId: string, closedAt: string): void {
  const session = authStore.launchSessions.get(sessionId);
  if (session) {
    authStore.launchSessions.set(sessionId, {
      ...session,
      status: "closed",
      expires_at: closedAt,
    });
  }
  authStore.providerTokenHashes.delete(sessionId);
  providerArtifactIssued.delete(sessionId);
}

async function artifactExists(packageId: string): Promise<boolean> {
  try {
    const record = await artifactRepository.get(packageId);
    recordJobSuccess(metrics, "artifact_storage");
    if (!record) return false;
    record.ciphertext.fill(0);
    record.data_key.fill(0);
    return true;
  } catch (error) {
    recordJobFailure(metrics, "artifact_storage");
    throw error;
  }
}

async function rollbackArtifactClaim(sessionId: string, issuedAt: string, claimed: boolean, providerTokenHash?: string): Promise<void> {
  if (providerArtifactIssued.get(sessionId) === issuedAt) providerArtifactIssued.delete(sessionId);
  if (!providerTokenHash || authStore.providerTokenHashes.get(sessionId) === providerTokenHash) {
    authStore.providerTokenHashes.delete(sessionId);
  }
  if (!persistencePool || !claimed) return;
  try {
    await rollbackLaunchArtifactClaim(persistencePool, sessionId, issuedAt);
  } catch (error) {
    app.log.error({ error, sessionId }, "could not roll back launch provider state");
  }
}

async function reconcileSubscriptionAccess(): Promise<string[]> {
  const now = new Date().toISOString();
  const expiredUserIds = persistencePool
    ? await expireSubscriptionsInDatabase(persistencePool, now)
    : expireSubscriptionsInMemory(authStore, Date.parse(now));
  for (const userId of expiredUserIds) {
    const user = authStore.users.get(userId);
    if (user) authStore.users.set(userId, { ...user, subscription_status: "cancelled" });
    await recordAudit(null, "subscription_expired", "user", userId, { reconciled_at: now });
  }
  recordJobSuccess(metrics, "subscription_reconcile");
  return expiredUserIds;
}

async function runHousekeeping(): Promise<void> {
  const refreshRetentionMs = positiveEnvNumber(process.env, "LUMATL_REFRESH_RETENTION_MS", 7 * 24 * 60 * 60 * 1000);
  const revokedSessionRetentionMs = positiveEnvNumber(process.env, "LUMATL_REVOKED_SESSION_RETENTION_MS", 30 * 24 * 60 * 60 * 1000);
  const rateLimitRetentionMs = positiveEnvNumber(process.env, "LUMATL_RATE_LIMIT_RETENTION_MS", 24 * 60 * 60 * 1000);
  const expiredLaunchSessions = expireLaunchSessionsInMemory(authStore);
  const now = Date.now();
  for (const [sessionId] of providerArtifactIssued) {
    const session = authStore.launchSessions.get(sessionId);
    if (!session || session.status !== "active" || Date.parse(session.expires_at) <= now) {
      providerArtifactIssued.delete(sessionId);
    }
  }
  const persistedExpiredLaunchSessions = persistencePool
    ? await expireLaunchSessionsInDatabase(persistencePool)
    : 0;
  const expiredRefreshTokens = persistencePool
    ? (await cleanupAuthState(persistencePool, refreshRetentionMs, revokedSessionRetentionMs)).refresh_tokens
    : cleanupExpiredRefreshTokens(authStore);
  const deletedRateLimitWindows = persistencePool
    ? await cleanupRateLimitWindows(persistencePool, rateLimitRetentionMs)
    : 0;
  if (expiredLaunchSessions || persistedExpiredLaunchSessions || expiredRefreshTokens || deletedRateLimitWindows) {
    app.log.info(
      { expiredLaunchSessions, persistedExpiredLaunchSessions, expiredRefreshTokens, deletedRateLimitWindows },
      "API housekeeping completed",
    );
  }
  recordJobSuccess(metrics, "housekeeping");
}

function requiresAuthoritativeReleaseState(url: string): boolean {
  const path = url.split("?")[0];
  return /^\/games\/[^/]+\/releases$/.test(path)
    || path === "/releases"
    || path.startsWith("/releases/")
    || path === "/approval-requests"
    || path.startsWith("/approval-requests/")
    || path === "/release-archives"
    || path.startsWith("/release-archives/")
    || /^\/launch-sessions\/[^/]+\/provider-grant$/.test(path);
}

async function refreshAuthoritativeReleaseState(): Promise<void> {
  if (!persistencePool) return;
  const [releases, approvalRequests, archives] = await Promise.all([
    loadAllReleases(persistencePool),
    loadApprovalRequests(persistencePool),
    loadReleaseArchives(persistencePool),
  ]);
  releaseStore.clear();
  for (const release of releases) releaseStore.set(release.id, release);
  approvalStore.clear();
  for (const approvalRequest of approvalRequests) approvalStore.set(approvalRequest.id, approvalRequest);
  archiveStore.clear();
  for (const archive of archives) archiveStore.set(archive.id, archive);
}

app.get("/health", async () => ({ ok: true, service: "lumatl-api" }));
app.get("/ready", async (_request, reply) => {
  if (!persistencePool) {
    return { ok: true, service: "lumatl-api", mode: process.env.NODE_ENV === "production" ? "persistent" : "development" };
  }
  try {
    await persistencePool.query("SELECT 1");
    recordJobSuccess(metrics, "database_readiness");
    return { ok: true, service: "lumatl-api", mode: "persistent", database: "ready" };
  } catch {
    recordJobFailure(metrics, "database_readiness");
    return reply.code(503).send({ ok: false, service: "lumatl-api", database: "unavailable" });
  }
});
app.get("/metrics", async (request, reply) => {
  const configuredToken = runtimeConfig.metricsToken;
  const suppliedToken = request.headers["x-lumatl-metrics-token"];
  if (configuredToken && !secretMatches(suppliedToken, configuredToken)) {
    return reply.code(401).send({ error: "metrics_authentication_required" });
  }
  return reply.type("text/plain; version=0.0.4").send(renderPrometheus(metrics));
});
app.get("/runtime/adapters", async () => ({ adapters: engineAdapters }));
app.get("/updates/loader", async (request, reply) => {
  const currentVersion = process.env.LUMATL_LOADER_VERSION ?? "0.1.0";
  const rawManifest = process.env.LUMATL_LOADER_UPDATE_MANIFEST;
  if (!rawManifest) return { current_version: currentVersion, update: null };
  let manifest: import("@lumatl/shared-types").LoaderUpdateManifest;
  try {
    manifest = JSON.parse(rawManifest);
  } catch {
    return reply.code(503).send({ error: "loader_update_manifest_invalid" });
  }
  const configuredPublicKey = process.env.LUMATL_LOADER_UPDATE_PUBLIC_KEY?.trim();
  const publicKey = configuredPublicKey?.includes("BEGIN")
    ? configuredPublicKey
    : configuredPublicKey
      ? Buffer.from(configuredPublicKey, "base64").toString("utf8")
      : undefined;
  if (!publicKey || !verifyLoaderUpdateManifest(manifest, publicKey)) return reply.code(503).send({ error: "loader_update_signature_unavailable" });
  return { current_version: currentVersion, update: manifest };
});
app.post("/auth/login", async (request, reply) => {
  const body = bodyObject(request.body);
  if (
    !body
    || !nonEmptyText(body.email, inputLimits.email)
    || !nonEmptyText(body.password, inputLimits.password)
    || !nonEmptyText(body.device_fingerprint, inputLimits.deviceFingerprint)
    || !isOptionalText(body.device_name, inputLimits.deviceName)
  ) {
    return reply.code(400).send({ error: "email, password and device_fingerprint are required" });
  }
  const loginEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const loginFingerprint = typeof body.device_fingerprint === "string" ? body.device_fingerprint.trim() : "";
  const loginUser = [...authStore.users.values()].find((user) => user.email === loginEmail);
  const previousDevice = loginUser
    ? [...authStore.devices.values()].find((device) => device.user_id === loginUser.id && device.fingerprint === loginFingerprint)
    : undefined;
  if (persistencePool) {
    const persistedLogin = await loadLoginState(persistencePool, loginEmail);
    if (
      !persistedLogin
      || persistedLogin.subscription_status !== "active"
      || (persistedLogin.subscription_ends_at !== undefined && Date.parse(persistedLogin.subscription_ends_at) <= Date.now())
    ) {
      return reply.code(401).send({ error: "invalid_credentials" });
    }
    const persistedUser = authStore.users.get(persistedLogin.user_id);
    const hydratedUser = {
      ...(persistedUser ?? {
        id: persistedLogin.user_id,
        email: persistedLogin.email,
        password_hash: persistedLogin.password_hash,
        roles: persistedLogin.roles,
        assigned_game_ids: [],
        title_scopes: persistedLogin.title_scopes,
        subscription_tier: persistedLogin.subscription_tier,
        subscription_status: persistedLogin.subscription_status,
        subscription_ends_at: persistedLogin.subscription_ends_at,
      }),
      email: persistedLogin.email,
      password_hash: persistedLogin.password_hash,
      roles: persistedLogin.roles,
      title_scopes: persistedLogin.title_scopes,
      assigned_game_ids: [...new Set(persistedLogin.title_scopes.map((scope) => scope.game_id))],
      subscription_tier: persistedLogin.subscription_tier,
      subscription_status: persistedLogin.subscription_status,
      subscription_ends_at: persistedLogin.subscription_ends_at,
    };
    authStore.users.set(persistedLogin.user_id, hydratedUser);
  }
  const result = login(authStore, {
    email: body.email.trim(),
    password: body.password,
    device_name: optionalText(body.device_name, inputLimits.deviceName) ?? "Windows device",
    device_fingerprint: body.device_fingerprint.trim(),
  }, authSecret);
  if (!result) return reply.code(401).send({ error: "invalid_credentials" });
  if (persistencePool) {
    const refreshRecord = authStore.refreshTokens.get(hashOpaqueToken(result.refresh_token));
    try {
      if (!refreshRecord) throw new Error("login refresh state is missing");
      const persistedDevice = await persistLogin(persistencePool, result.device, result.refresh_token, refreshRecord);
      if (!persistedDevice) {
        authStore.refreshTokens.delete(hashOpaqueToken(result.refresh_token));
        authStore.devices.delete(result.device.id);
        if (previousDevice) authStore.devices.set(previousDevice.id, { ...previousDevice, status: "revoked" });
        return reply.code(401).send({ error: "invalid_credentials" });
      }
      authStore.devices.set(persistedDevice.id, persistedDevice);
      if (persistedDevice.id !== result.device.id) {
        authStore.devices.delete(result.device.id);
        authStore.refreshTokens.set(hashOpaqueToken(result.refresh_token), { ...refreshRecord, device_id: persistedDevice.id });
        const iat = Math.floor(Date.now() / 1000);
        return {
          ...result,
          access_token: createAccessToken({
            sub: result.user.id,
            device_id: persistedDevice.id,
            session_id: `auth-${randomUUID()}`,
            type: "access",
            iat,
            exp: iat + result.expires_in,
          }, authSecret),
          device: persistedDevice,
        };
      }
      return { ...result, device: persistedDevice };
    } catch (error) {
      authStore.refreshTokens.delete(hashOpaqueToken(result.refresh_token));
      if (previousDevice) authStore.devices.set(previousDevice.id, previousDevice);
      else authStore.devices.delete(result.device.id);
      throw error;
    }
  }
  return result;
});
app.post("/auth/refresh", async (request, reply) => {
  const body = bodyObject(request.body);
  const refreshToken = body ? optionalText(body.refresh_token, inputLimits.token) : undefined;
  if (!body || !refreshToken) return reply.code(400).send({ error: "refresh_token is required" });
  if (persistencePool) {
    const persisted = await loadRefreshTokenState(persistencePool, hashOpaqueToken(refreshToken));
    if (!persisted) {
      authStore.refreshTokens.delete(hashOpaqueToken(refreshToken));
      return reply.code(401).send({ error: "invalid_refresh_token" });
    }
    const cachedUser = authStore.users.get(persisted.user_id);
    if (cachedUser) {
      authStore.users.set(persisted.user_id, {
        ...cachedUser,
        subscription_tier: persisted.subscription_tier,
        subscription_status: persisted.subscription_status,
        subscription_ends_at: persisted.subscription_ends_at,
      });
    }
    authStore.devices.set(persisted.device.id, persisted.device);
    authStore.refreshTokens.set(hashOpaqueToken(refreshToken), {
      user_id: persisted.user_id,
      device_id: persisted.device_id,
      expires_at: persisted.expires_at,
    });
  }
  const accessToken = refreshAccessToken(authStore, refreshToken, authSecret);
  if (!accessToken) return reply.code(401).send({ error: "invalid_refresh_token" });
  return { access_token: accessToken, expires_in: 15 * 60 };
});
app.post("/auth/logout", async (request, reply) => {
  const auth = authenticatedRequest(request);
  const body = request.body === undefined ? {} : bodyObject(request.body);
  if (!body) return reply.code(400).send({ error: "invalid_logout_payload" });
  const refreshToken = optionalText(body.refresh_token, inputLimits.token);
  if (!isOptionalText(body.refresh_token, inputLimits.token)) return reply.code(400).send({ error: "invalid_refresh_token" });
  if (!auth && !refreshToken) return reply.code(401).send({ error: "authentication_required" });
  if (auth) revokeAccessSession(authStore, auth.claims.session_id, auth.claims.exp * 1000);
  if (refreshToken) revokeRefreshToken(authStore, refreshToken);
  if (persistencePool) {
    if (auth) await revokeAccessSessionInDatabase(persistencePool, auth.claims.session_id, auth.user.id);
    if (refreshToken) await revokeRefreshTokenInDatabase(persistencePool, refreshToken);
  }
  if (auth) {
    await recordAudit(auth.user.id, "auth_logged_out", "auth_session", auth.claims.session_id, { refresh_token_revoked: Boolean(refreshToken) });
  }
  return { ok: true };
});
app.post("/billing/webhooks/:provider", async (request, reply) => {
  const provider = (request.params as { provider: string }).provider;
  const body = bodyObject(request.body);
  if (
    !nonEmptyText(provider, inputLimits.provider)
    || !body
    || !nonEmptyText(body.provider, inputLimits.provider)
    || body.provider !== provider
    || !nonEmptyText(body.event_id, inputLimits.eventId)
    || !nonEmptyText(body.user_id, inputLimits.id)
    || typeof body.tier !== "string"
    || !subscriptionTiers.includes(body.tier as (typeof subscriptionTiers)[number])
    || typeof body.status !== "string"
    || !(["active", "past_due", "paused", "cancelled"] as const).includes(body.status as SubscriptionEvent["status"])
    || !isOptionalText(body.provider_reference, inputLimits.providerReference)
    || !isOptionalIsoTimestamp(body.ends_at)
  ) {
    return reply.code(400).send({ error: "invalid_subscription_event" });
  }
  const event: SubscriptionEvent = {
    event_id: body.event_id.trim(),
    provider,
    user_id: body.user_id.trim(),
    tier: body.tier as SubscriptionEvent["tier"],
    status: body.status as SubscriptionEvent["status"],
    provider_reference: optionalText(body.provider_reference, inputLimits.providerReference),
    ends_at: optionalText(body.ends_at, 64),
  };
  const secret = process.env.LUMATL_BILLING_WEBHOOK_SECRET;
  const signature = request.headers["x-lumatl-signature"];
  if (secret) {
    if (typeof signature !== "string" || !signature.startsWith("sha256=")) return reply.code(401).send({ error: "webhook_signature_required" });
    const expected = createHmac("sha256", secret).update(JSON.stringify(request.body ?? {})).digest("hex");
    const actual = signature.slice("sha256=".length);
    if (expected.length !== actual.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) return reply.code(401).send({ error: "webhook_signature_invalid" });
  } else if (process.env.NODE_ENV === "production") {
    return reply.code(503).send({ error: "billing_webhook_secret_unavailable" });
  }
  if (!authStore.users.has(event.user_id)) return reply.code(404).send({ error: "billing_user_not_found" });
  const applied = persistencePool
    ? await persistSubscriptionEvent(persistencePool, event)
    : applySubscriptionEvent(authStore, event);
  if (persistencePool && applied) applySubscriptionEvent(authStore, event);
  return { ok: true, duplicate: !applied };
});
app.post("/admin/subscriptions/reconcile", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const expiredUserIds = await reconcileSubscriptionAccess();
  for (const userId of expiredUserIds) await recordAudit(auth.user.id, "subscription_expired", "user", userId, { reconciled_by: auth.user.id });
  return { expired_user_ids: expiredUserIds };
});
app.post("/admin/artifacts/:packageId/rewrap", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.includes("super_admin")) return reply.code(403).send({ error: "super_admin_role_required" });
  const body = bodyObject(request.body);
  const targetKmsKeyId = body ? optionalText(body.kms_key_id, inputLimits.kmsKeyId) : undefined;
  if (!body || !isOptionalText(body.kms_key_id, inputLimits.kmsKeyId)) return reply.code(400).send({ error: "kms_key_id is required" });
  if (!targetKmsKeyId) return reply.code(400).send({ error: "kms_key_id is required" });
  const rewrap = (artifactRepository as { rewrap?: (packageId: string, keyId: string) => Promise<void> }).rewrap;
  if (!rewrap) return reply.code(409).send({ error: "artifact_repository_does_not_support_kms_rewrap" });
  const packageId = (request.params as { packageId: string }).packageId;
  try {
    await rewrap.call(artifactRepository, packageId, targetKmsKeyId);
  } catch (error) {
    recordJobFailure(metrics, "artifact_storage");
    return reply.code(409).send({ error: "artifact_rewrap_failed", reason: error instanceof Error ? error.message : "unknown" });
  }
  recordJobSuccess(metrics, "artifact_storage");
  await recordAudit(auth.user.id, "artifact_key_rewrapped", "translation_artifact", packageId, { kms_key_id: targetKmsKeyId });
  return { ok: true, package_id: packageId, kms_key_id: targetKmsKeyId };
});
app.get("/me", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  return { ...auth.user, device: auth.device };
});
app.get("/installations", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (persistencePool) return { installations: await loadInstallations(persistencePool, auth.user.id, auth.device.id) };
  return { installations: [...installationStore.values()].filter((installation) => installation.user_id === auth.user.id && installation.device_id === auth.device.id) };
});
app.post("/games/:id/installations", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (request.headers["x-lumatl-native"] !== "1") return reply.code(403).send({ error: "native_verification_required" });
  const gameId = (request.params as { id: string }).id;
  const game = catalogStore.games.get(gameId);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  const identityErrors = validateGameIdentityRules(game.identity_rules);
  if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  const body = bodyObject(request.body);
  if (
    !body
    || !nonEmptyText(body.device_id, inputLimits.id)
    || !nonEmptyText(body.path, inputLimits.path)
    || !nonEmptyText(body.executable_path, inputLimits.path)
    || !nonEmptyText(body.detected_version, inputLimits.version)
    || !nonEmptyText(body.fingerprint, inputLimits.fingerprint)
  ) {
    return reply.code(400).send({ error: "device_id, path, executable_path, detected_version and fingerprint are required" });
  }
  if (body.device_id !== auth.device.id) return reply.code(403).send({ error: "device_binding_denied" });
  const now = new Date().toISOString();
  const installation = {
    id: `installation-${randomUUID()}`,
    user_id: auth.user.id,
    device_id: auth.device.id,
    game_id: gameId,
    path: body.path.trim(),
    executable_path: body.executable_path.trim(),
    detected_version: body.detected_version.trim(),
    fingerprint: body.fingerprint.trim(),
    status: "active" as const,
    last_verified_at: now,
    created_at: now,
    updated_at: now,
  };
  if (persistencePool) {
    const persistedId = await upsertInstallation(persistencePool, installation);
    installation.id = persistedId;
  }
  recordEvent(metrics, "installation_registered");
  installationStore.set(installation.id, installation);
  return reply.code(201).send({ installation });
});
app.get("/catalog", async (request) => {
  const auth = authenticatedRequest(request);
  return {
    games: catalogForTierFromStore(auth?.user.subscription_tier ?? "free", catalogStore)
      .map((game) => ({ ...game, adapter_available: Boolean(findEngineAdapter(game.engine, game.adapter_id)) })),
  };
});
app.get("/catalog/taxonomy", async () => ({
  categories: [...catalogStore.categories.values()].filter((category) => category.active).sort((left, right) => left.sort_order - right.sort_order),
  filters: {
    tiers: ["free", "vip", "premium"],
    genres: [...new Set([...catalogStore.games.values()].flatMap((game) => game.genres))].sort(),
  },
}));
app.get("/admin/catalog", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  return {
    games: [...catalogStore.games.values()].map((game) => ({ ...game, adapter_available: Boolean(findEngineAdapter(game.engine, game.adapter_id)) })),
    categories: [...catalogStore.categories.values()],
  };
});
app.get("/staff/catalog", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const staffRoles: readonly SystemRole[] = ["translator", "publisher", "reviewer", "moderator", "admin", "super_admin"];
  if (!auth.user.roles.some((role) => staffRoles.includes(role))) return reply.code(403).send({ error: "staff_role_required" });
  const elevated = auth.user.roles.some((role) => role === "admin" || role === "super_admin");
  const assigned = new Set(auth.user.assigned_game_ids);
  return {
    games: [...catalogStore.games.values()]
      .filter((game) => elevated || assigned.has(game.id))
      .map((game) => ({ ...game, adapter_available: Boolean(findEngineAdapter(game.engine, game.adapter_id)) })),
    categories: [...catalogStore.categories.values()],
  };
});
app.get("/admin/users", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  return {
    users: [...authStore.users.values()].map((user) => ({
      id: user.id,
      email: user.email,
      roles: user.roles,
      assigned_game_ids: user.assigned_game_ids,
      title_scopes: user.title_scopes ?? [],
      subscription_tier: user.subscription_tier,
      subscription_status: user.subscription_status,
    })),
  };
});
app.post("/admin/users", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const body = bodyObject(request.body);
  const role = typeof body?.role === "string" ? body.role as SystemRole : undefined;
  const tier = typeof body?.subscription_tier === "string"
    ? body.subscription_tier as (typeof subscriptionTiers)[number]
    : undefined;
  if (
    !body
    || !nonEmptyText(body.email, inputLimits.email)
    || !nonEmptyText(body.password, inputLimits.password)
    || body.password.length < 8
    || !["customer", "translator", "publisher", "reviewer", "moderator"].includes(role as SystemRole)
    || !subscriptionTiers.includes(tier as (typeof subscriptionTiers)[number])
  ) {
    return reply.code(400).send({ error: "email, password, partner role and valid subscription tier are required" });
  }
  const email = body.email.trim().toLowerCase();
  if ([...authStore.users.values()].some((user) => user.email === email)) return reply.code(409).send({ error: "email_already_exists" });
  const user = createUserRecord({ email, password: body.password, role: role as SystemRole, subscription_tier: tier as (typeof subscriptionTiers)[number] });
  if (persistencePool) await insertUser(persistencePool, user);
  authStore.users.set(user.id, user);
  await recordAudit(auth.user.id, "user_created", "user", user.id, { role, subscription_tier: tier });
  return reply.code(201).send({ user: { id: user.id, email: user.email, roles: user.roles, subscription_tier: user.subscription_tier, assigned_game_ids: [], title_scopes: [] } });
});
app.patch("/admin/users/:id/roles/:role", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.includes("super_admin")) return reply.code(403).send({ error: "super_admin_role_required" });
  const { id, role: roleValue } = request.params as { id: string; role: string };
  const role = roleValue as SystemRole;
  const body = bodyObject(request.body);
  const enabled = body?.enabled;
  if (!authStore.users.has(id)) return reply.code(404).send({ error: "user_not_found" });
  if (!body || !["customer", "translator", "publisher", "reviewer", "moderator", "admin", "super_admin"].includes(role) || typeof enabled !== "boolean") {
    return reply.code(400).send({ error: "valid role and enabled flag are required" });
  }
  if (persistencePool) await setUserRole(persistencePool, id, role, enabled);
  const user = authStore.users.get(id)!;
  const roles = enabled ? [...new Set([...user.roles, role])] : user.roles.filter((candidate) => candidate !== role);
  const derived = deriveActiveScopes(roles, user.title_scopes ?? []);
  authStore.users.set(id, { ...user, roles, ...derived });
  await recordAudit(auth.user.id, enabled ? "user_role_granted" : "user_role_revoked", "user", id, { role });
  return { user: { id, email: user.email, roles, assigned_game_ids: user.assigned_game_ids, title_scopes: user.title_scopes ?? [] } };
});
app.patch("/admin/users/:id/title-scopes/:gameId", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const { id, gameId } = request.params as { id: string; gameId: string };
  const body = bodyObject(request.body);
  const enabled = body?.enabled;
  const role = typeof body?.role === "string" ? body.role : "publisher";
  if (!authStore.users.has(id)) return reply.code(404).send({ error: "user_not_found" });
  if (!body || !catalogStore.games.has(gameId) || typeof enabled !== "boolean" || !["translator", "publisher", "reviewer"].includes(role)) return reply.code(400).send({ error: "valid game, staff role and enabled flag are required" });
  if (persistencePool) await setTitleScope(persistencePool, id, gameId, role as "translator" | "publisher" | "reviewer", enabled);
  const user = authStore.users.get(id)!;
  const titleScopes = user.title_scopes ?? [];
  const nextScopes = enabled
    ? [...titleScopes.filter((scope) => scope.game_id !== gameId || scope.role !== role), { game_id: gameId, role: role as import("@lumatl/shared-types").StaffTitleRole }]
    : titleScopes.filter((scope) => !(scope.game_id === gameId && scope.role === role));
  const derived = deriveActiveScopes(user.roles, nextScopes);
  authStore.users.set(id, { ...user, ...derived });
  await recordAudit(auth.user.id, enabled ? "title_scope_granted" : "title_scope_revoked", "user", id, { game_id: gameId, role });
  return { user: { id, email: user.email, roles: user.roles, ...derived } };
});
app.post("/admin/categories", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const body = bodyObject(request.body);
  const slug = optionalText(body?.slug, inputLimits.slug)?.toLowerCase();
  const name = optionalText(body?.name, inputLimits.name);
  if (
    !body
    || !nonEmptyText(body.slug, inputLimits.slug)
    || !nonEmptyText(body.name, inputLimits.name)
    || !slug
    || !name
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    || (body.sort_order !== undefined && !isFiniteInteger(body.sort_order, 0, 100_000))
  ) return reply.code(400).send({ error: "valid slug and name are required" });
  if ([...catalogStore.categories.values()].some((category) => category.slug === slug)) return reply.code(409).send({ error: "category_slug_already_exists" });
  const category: GameCategory = { id: `category-${slug}`, slug, name, sort_order: body.sort_order === undefined ? 100 : body.sort_order, active: true };
  if (persistencePool) await insertCategory(persistencePool, category);
  catalogStore.categories.set(category.id, category);
  return reply.code(201).send({ category });
});
app.post("/admin/games", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const body = bodyObject(request.body);
  const id = optionalText(body?.id, inputLimits.id) || `game-${randomUUID()}`;
  const slug = optionalText(body?.slug, inputLimits.slug)?.toLowerCase();
  const title = optionalText(body?.title, inputLimits.title);
  const categoryIds = body?.category_ids === undefined ? [] : body.category_ids;
  const engine = typeof body?.engine === "string" ? body.engine : undefined;
  const adapterId = body?.adapter_id === undefined ? undefined : optionalText(body.adapter_id, inputLimits.id);
  const tier = typeof body?.subscription_tier === "string" ? body.subscription_tier : undefined;
  if (
    !body
    || !isOptionalText(body.id, inputLimits.id)
    || !nonEmptyText(body.slug, inputLimits.slug)
    || !nonEmptyText(body.title, inputLimits.title)
    || engine !== "renpy"
    || (body.adapter_id !== undefined && !nonEmptyText(body.adapter_id, inputLimits.id))
    || (body.identity_rules !== undefined && !isIdentityRulesInput(body.identity_rules))
    || !isStringArray(categoryIds, 128, inputLimits.id)
    || !isOptionalText(body.cover_url, inputLimits.url)
    || !isOptionalText(body.translation_version, inputLimits.translationVersion)
    || !slug
    || !title
    || !tier
    || !subscriptionTiers.includes(tier as (typeof subscriptionTiers)[number])
  ) return reply.code(400).send({ error: "slug, title, supported engine adapter and valid subscription_tier are required" });
  const adapter = findEngineAdapter(engine, adapterId);
  if (!adapter) return reply.code(400).send({ error: "slug, title, supported engine adapter and valid subscription_tier are required" });
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || catalogStore.games.has(id) || [...catalogStore.games.values()].some((game) => game.slug === slug)) return reply.code(409).send({ error: "game_id_or_slug_already_exists" });
  if (categoryIds.some((categoryId) => !catalogStore.categories.has(categoryId))) return reply.code(400).send({ error: "unknown_category" });
  const game: GameSummary = {
    id,
    slug,
    title,
    engine: adapter.engine,
    adapter_id: adapter.adapter_id,
    identity_rules: body.identity_rules ?? {},
    genres: categoryIds.map((categoryId) => catalogStore.categories.get(categoryId)!.name),
    cover_url: optionalText(body.cover_url, inputLimits.url) ?? "",
    subscription_tier: tier as GameSummary["subscription_tier"],
    status: "draft",
    translation_version: optionalText(body.translation_version, inputLimits.translationVersion) || "0.0.0",
  };
  if (persistencePool) {
    await insertGameWithCategories(persistencePool, game, categoryIds);
  }
  catalogStore.games.set(game.id, game);
  catalogStore.gameCategories.set(game.id, [...categoryIds]);
  return reply.code(201).send({ game });
});
app.patch("/admin/games/:id/status", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const game = catalogStore.games.get((request.params as { id: string }).id);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  const body = bodyObject(request.body);
  const status = typeof body?.status === "string" ? body.status : undefined;
  if (!status || !["draft", "published", "archived"].includes(status)) return reply.code(400).send({ error: "invalid_game_status" });
  if (status === "published") {
    const identityErrors = validateGameIdentityRules(game.identity_rules);
    if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  }
  const updated = { ...game, status: status as GameSummary["status"] };
  if (persistencePool) await updateGameStatus(persistencePool, updated);
  catalogStore.games.set(updated.id, updated);
  return { game: updated };
});
app.patch("/admin/games/:id/identity", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const id = (request.params as { id: string }).id;
  const game = catalogStore.games.get(id);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  const body = bodyObject(request.body);
  const identityRules = body?.identity_rules;
  if (!body || !isIdentityRulesInput(identityRules)) return reply.code(400).send({ error: "invalid_game_identity_rules" });
  const errors = validateGameIdentityRules(identityRules);
  if (errors.length) return reply.code(400).send({ error: "invalid_game_identity_rules", details: errors });
  const updated = { ...game, identity_rules: identityRules };
  if (persistencePool) await updateGameIdentityRules(persistencePool, id, identityRules!);
  catalogStore.games.set(id, updated);
  await recordAudit(auth.user.id, "game_identity_rules_updated", "game", id, { identity_rules: identityRules });
  return { game: updated };
});
app.get("/games/:id/translation", async (request, reply) => {
  const { id } = request.params as { id: string };
  const query = bodyObject(request.query) ?? {};
  const version = optionalText(query.version, inputLimits.version);
  const fingerprint = optionalText(query.fingerprint, inputLimits.fingerprint);
  if (!nonEmptyText(query.version, inputLimits.version) || !version || !isOptionalText(query.fingerprint, inputLimits.fingerprint)) {
    return reply.code(400).send({ error: "game version is required" });
  }
  if (!catalogStore.games.has(id)) return reply.code(404).send({ error: "game not found" });
  const auth = authenticatedRequest(request);

  return {
    game_id: id,
    game_version: version,
    selection: await resolveReleaseForRequest(id, version, fingerprint, auth?.user.subscription_tier ?? "vip"),
  };
});
app.get("/releases", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const releases = [...releaseStore.values()].filter((release) => isAdmin || auth.user.assigned_game_ids.includes(release.game_id));
  return { releases };
});
app.post("/games/:id/releases", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const gameId = (request.params as { id: string }).id;
  const game = catalogStore.games.get(gameId);
  if (!game) return reply.code(404).send({ error: "game not found" });
  if (!findEngineAdapter(game.engine, game.adapter_id)) return reply.code(409).send({ error: "engine_adapter_unavailable" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const isPublisher = auth.user.roles.includes("publisher");
  if (!isAdmin && (!isPublisher || !hasActiveTitleScope(auth.user, gameId, "publisher"))) return reply.code(403).send({ error: "title_scope_denied" });
  const body = bodyObject(request.body);
  const compatibility = body?.compatibility;
  const translationVersion = optionalText(body?.translation_version, inputLimits.translationVersion);
  const packageId = optionalText(body?.package_id, inputLimits.packageId);
  const tier = typeof body?.tier === "string" ? body.tier : undefined;
  if (
    !body
    || !isReleaseCompatibilityInput(compatibility)
    || !nonEmptyText(body.translation_version, inputLimits.translationVersion)
    || !nonEmptyText(body.package_id, inputLimits.packageId)
    || !translationVersion
    || !packageId
    || !tier
    || !subscriptionTiers.includes(tier as (typeof subscriptionTiers)[number])
  ) {
    return reply.code(400).send({ error: "compatibility, translation_version, package_id and valid tier are required" });
  }
  if (!isValidPackageId(packageId)) return reply.code(400).send({ error: "invalid_package_id" });
  if ([...releaseStore.values()].some((release) => release.package_id === packageId)) return reply.code(409).send({ error: "package_id_already_exists" });
  const releaseSequence = Math.max(0, ...[...releaseStore.values()].filter((release) => release.game_id === gameId).map((release) => release.release_sequence)) + 1;
  const release: TranslationRelease = {
    id: `release-${randomUUID()}`,
    game_id: gameId,
    engine: game.engine,
    compatibility,
    translation_version: translationVersion,
    package_id: packageId,
    tier: tier as TranslationRelease["tier"],
    status: "uploaded",
    published_at: null,
    release_sequence: releaseSequence,
    created_by: auth.user.id,
  };
  if (persistencePool) await insertRelease(persistencePool, release);
  releaseStore.set(release.id, release);
  recordEvent(metrics, "release_created");
  await recordAudit(auth.user.id, "release_uploaded", "translation_release", release.id, { game_id: gameId, package_id: release.package_id });
  return reply.code(201).send({ release });
});
app.post("/releases/:id/artifact", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const releaseId = (request.params as { id: string }).id;
  const release = releaseStore.get(releaseId);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const isPublisher = auth.user.roles.includes("publisher");
  if (!isAdmin && (!isPublisher || !hasActiveTitleScope(auth.user, release.game_id, "publisher"))) return reply.code(403).send({ error: "title_scope_denied" });
  const body = bodyObject(request.body);
  const manifest = body?.manifest;
  const ciphertextBase64 = body?.ciphertext_base64;
  const dataKeyBase64 = body?.data_key_base64;
  const maxCiphertextTextLength = Math.ceil(artifactMaxBytes * 4 / 3) + 4;
  if (
    !body
    || !isTranslationManifestInput(manifest)
    || !isBase64UrlText(ciphertextBase64, maxCiphertextTextLength)
    || !isBase64UrlText(dataKeyBase64, 64)
  ) {
    return reply.code(400).send({ error: "manifest, ciphertext_base64 and data_key_base64 are required" });
  }
  let manifestErrors: string[];
  try {
    manifestErrors = validateManifest(manifest);
  } catch {
    return reply.code(400).send({ error: "invalid_manifest" });
  }
  if (manifestErrors.length) return reply.code(400).send({ error: "invalid_manifest", details: manifestErrors });
  const publicKey = manifestVerificationPublicKey();
  if (publicKey && !verifyManifestSignature(manifest, publicKey)) return reply.code(400).send({ error: "manifest_signature_invalid" });
  if (!publicKey && process.env.NODE_ENV === "production") return reply.code(503).send({ error: "manifest_verification_key_unavailable" });
  if (manifest.payload.size > artifactMaxBytes) {
    return reply.code(413).send({ error: "artifact_too_large", max_bytes: artifactMaxBytes });
  }
  const ciphertext = decodeBase64UrlStrict(ciphertextBase64, artifactMaxBytes);
  const dataKey = decodeBase64UrlStrict(dataKeyBase64, 32);
  if (!ciphertext || !dataKey || dataKey.length !== 32) {
    ciphertext?.fill(0);
    dataKey?.fill(0);
    return reply.code(400).send({ error: "artifact_encoding_invalid" });
  }
  let replayedArtifact = false;
  try {
    const artifactErrors = validateUploadedArtifact({ release, manifest, ciphertext, dataKey });
    if (artifactErrors.length) return reply.code(400).send({ error: "invalid_artifact", details: artifactErrors });
    let existing: Awaited<ReturnType<TranslationArtifactRepository["get"]>>;
    try {
      existing = await artifactRepository.get(release.package_id);
      recordJobSuccess(metrics, "artifact_storage");
    } catch (error) {
      recordJobFailure(metrics, "artifact_storage");
      throw error;
    }
    if (existing) {
      try {
        replayedArtifact = isDeepStrictEqual(existing.manifest, manifest)
          && existing.ciphertext.equals(ciphertext);
      } finally {
        existing.ciphertext.fill(0);
        existing.data_key.fill(0);
      }
      if (!replayedArtifact) return reply.code(409).send({ error: "artifact_already_exists" });
    } else {
      try {
        await artifactRepository.put({ package_id: release.package_id, manifest, ciphertext, data_key: dataKey });
        recordJobSuccess(metrics, "artifact_storage");
      } catch (error) {
        if (error instanceof ArtifactAlreadyExistsError) {
          // A concurrent writer won the immutable create. The retry path
          // below reloads and verifies the exact persisted artifact.
          let winner: Awaited<ReturnType<TranslationArtifactRepository["get"]>>;
          try {
            winner = await artifactRepository.get(release.package_id);
            recordJobSuccess(metrics, "artifact_storage");
          } catch (lookupError) {
            recordJobFailure(metrics, "artifact_storage");
            throw lookupError;
          }
          if (!winner) return reply.code(409).send({ error: "artifact_already_exists" });
          try {
            replayedArtifact = isDeepStrictEqual(winner.manifest, manifest)
              && winner.ciphertext.equals(ciphertext);
          } finally {
            winner.ciphertext.fill(0);
            winner.data_key.fill(0);
          }
          if (!replayedArtifact) return reply.code(409).send({ error: "artifact_already_exists" });
        } else {
          recordJobFailure(metrics, "artifact_storage");
          throw error;
        }
      }
    }
    recordEvent(metrics, replayedArtifact ? "artifact_upload_replayed" : "artifact_uploaded");
  } finally {
    dataKey.fill(0);
    ciphertext.fill(0);
  }
  const updatedRelease: TranslationRelease = release.status === "uploaded"
    ? { ...release, status: "validating" }
    : release;
  const audit = {
    id: `audit-artifact-upload-${release.id}`,
    actor_id: auth.user.id,
    event_type: "artifact_uploaded",
    target_type: "translation_release",
    target_id: release.id,
    details: { package_id: release.package_id },
  };
  if (persistencePool) {
    const finalized = await finalizeArtifactUpload(persistencePool, {
      current_release: release,
      updated_release: updatedRelease,
      audit,
    });
    if (!finalized) return reply.code(409).send({ error: "release_state_changed" });
  } else {
    if (release.status === "uploaded") await setReleaseStatus(release, "validating");
    await recordAudit(auth.user.id, audit.event_type, audit.target_type, audit.target_id, audit.details);
  }
  releaseStore.set(updatedRelease.id, updatedRelease);
  return reply.code(replayedArtifact ? 200 : 201).send({ release: updatedRelease });
});
app.post("/releases/:id/actions", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const release = releaseStore.get((request.params as { id: string }).id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const body = bodyObject(request.body);
  const action = typeof body?.action === "string" ? body.action as ReleaseWorkflowAction : undefined;
  if (!body || !isOptionalText(body.reason, inputLimits.reason)) return reply.code(400).send({ error: "invalid release action payload" });
  if (!action || !releaseActions.includes(action) || !releaseStatuses.includes(release.status)) return reply.code(400).send({ error: "valid action is required" });
  if (["submit_for_review", "approve", "publish"].includes(action) && !(await artifactExists(release.package_id))) {
    return reply.code(409).send({ error: "artifact_required_before_review" });
  }
  const decision = authorizeReleaseAction({ action, release, actor: actorFor(auth) });
  if (!decision.ok) return reply.code(releaseStatusCode(decision.code)).send({ error: decision.code });
  if ("requires_approval" in decision) {
    const approvalRequest = await createApprovalRequest(release, decision.request_kind, actorFor(auth));
    await recordAudit(auth.user.id, "approval_requested", "approval_request", approvalRequest.id, { release_id: release.id, action });
    return reply.code(202).send({ approval_request: approvalRequest, release });
  }
  const updatedRelease: TranslationRelease = {
    ...release,
    status: decision.next_status,
    ...(decision.next_status === "published" && !release.published_at
      ? { published_at: new Date().toISOString() }
      : {}),
  };
  const archive: TranslationReleaseArchive | undefined = decision.next_status === "archived"
    ? {
      id: `archive-${randomUUID()}`,
      release_id: release.id,
      snapshot: { ...release },
      archived_by: auth.user.id,
      reason: optionalText(body.reason, inputLimits.reason),
      archived_at: new Date().toISOString(),
    }
    : undefined;
  const audit = {
    id: `audit-${randomUUID()}`,
    actor_id: auth.user.id,
    event_type: "release_state_changed",
    target_type: "translation_release",
    target_id: release.id,
    details: { action, status: updatedRelease.status },
  };
  if (persistencePool) {
    const applied = await transitionReleaseWithAudit(persistencePool, {
      current_release: release,
      updated_release: updatedRelease,
      archive,
      audit,
    });
    if (!applied) return reply.code(409).send({ error: "release_state_changed" });
  }
  releaseStore.set(updatedRelease.id, updatedRelease);
  if (archive) archiveStore.set(archive.id, archive);
  if (!persistencePool) await recordAudit(auth.user.id, audit.event_type, audit.target_type, audit.target_id, audit.details);
  return { release: updatedRelease };
});
app.get("/release-archives", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  if (!isAdmin) return reply.code(403).send({ error: "admin_role_required" });
  return { archives: [...archiveStore.values()] };
});
app.post("/release-archives/:id/purge", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.includes("super_admin")) return reply.code(403).send({ error: "super_admin_role_required" });
  const archiveId = (request.params as { id: string }).id;
  const archive = archiveStore.get(archiveId);
  if (!archive) return reply.code(404).send({ error: "release_archive_not_found" });
  const body = bodyObject(request.body);
  const reason = body ? optionalText(body.reason, inputLimits.reason) : undefined;
  if (!body || !nonEmptyText(body.reason, inputLimits.reason) || !reason) return reply.code(400).send({ error: "purge_reason_required" });
  const purgedAt = new Date().toISOString();
  const updated = { ...archive, purged_at: purgedAt, purged_by: auth.user.id, reason: archive.reason ? `${archive.reason}; purge: ${reason}` : `purge: ${reason}` };
  try {
    await artifactRepository.delete(archive.snapshot.package_id);
  } catch (error) {
    recordJobFailure(metrics, "artifact_storage");
    return reply.code(409).send({ error: "artifact_purge_failed", reason: error instanceof Error ? error.message : "unknown" });
  }
  recordJobSuccess(metrics, "artifact_storage");
  if (persistencePool) {
    await purgeReleaseArchiveWithAudit(persistencePool, archive.id, purgedAt, {
      id: `audit-${randomUUID()}`,
      actor_id: auth.user.id,
      event_type: "release_archive_purged",
      target_type: "translation_release_archive",
      target_id: archive.id,
      details: { release_id: archive.release_id, reason },
    });
  } else {
    await recordAudit(auth.user.id, "release_archive_purged", "translation_release_archive", archive.id, { release_id: archive.release_id, reason });
  }
  archiveStore.delete(archive.id);
  return { archive: updated };
});
app.get("/approval-requests", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const actor = actorFor(auth);
  const requests = [...approvalStore.values()].filter((approval) => actor.roles.includes("admin") || actor.roles.includes("super_admin") || actor.assigned_game_ids.includes(approval.game_id));
  return { approval_requests: requests };
});
app.post("/approval-requests/:id/decide", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const approvalRequest = approvalStore.get((request.params as { id: string }).id);
  if (!approvalRequest) return reply.code(404).send({ error: "approval_request_not_found" });
  const actor = actorFor(auth);
  if (!canDecideApprovalRequest(actor, approvalRequest)) return reply.code(403).send({ error: "approval_decision_denied" });
  const body = bodyObject(request.body);
  const decision = typeof body?.decision === "string" ? body.decision : undefined;
  if (!body || !isOptionalText(body.reason, inputLimits.reason)) return reply.code(400).send({ error: "invalid approval decision payload" });
  if (decision !== "approve" && decision !== "reject") return reply.code(400).send({ error: "decision must be approve or reject" });
  const release = releaseStore.get(approvalRequest.release_id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  if (decision === "reject") {
    const updatedRequest = { ...approvalRequest, status: "rejected" as const, decided_by: actor.user_id, decision_reason: optionalText(body.reason, inputLimits.reason), decided_at: new Date().toISOString() };
    const audit = {
      id: `audit-${randomUUID()}`,
      actor_id: actor.user_id,
      event_type: "approval_rejected",
      target_type: "approval_request",
      target_id: updatedRequest.id,
      details: { release_id: release.id, reason: updatedRequest.decision_reason ?? null },
    };
    if (persistencePool) {
      const applied = await decideApprovalWithTransition(persistencePool, { updated_request: updatedRequest, audit });
      if (!applied) return reply.code(409).send({ error: "approval_state_changed" });
    }
    approvalStore.set(updatedRequest.id, updatedRequest);
    if (!persistencePool) await recordAudit(actor.user_id, audit.event_type, audit.target_type, audit.target_id, audit.details);
    return { approval_request: updatedRequest, release };
  }
  const transition = authorizeReleaseAction({ action: approvalRequest.kind, release, actor });
  if (!transition.ok || "requires_approval" in transition) return reply.code(409).send({ error: transition.ok ? "invalid_state_transition" : transition.code });
  const updatedRequest = { ...approvalRequest, status: "approved" as const, decided_by: actor.user_id, decision_reason: optionalText(body.reason, inputLimits.reason), decided_at: new Date().toISOString() };
  const updatedRelease = {
    ...release,
    status: transition.next_status,
    ...(transition.next_status === "published" && !release.published_at
      ? { published_at: new Date().toISOString() }
      : {}),
  };
  const archive = transition.next_status === "archived" && ![...archiveStore.values()].some((candidate) => candidate.release_id === release.id)
    ? {
      id: `archive-${randomUUID()}`,
      release_id: release.id,
      snapshot: { ...release },
      archived_by: actor.user_id,
      reason: updatedRequest.decision_reason,
      archived_at: new Date().toISOString(),
    }
    : undefined;
  const audit = {
    id: `audit-${randomUUID()}`,
    actor_id: actor.user_id,
    event_type: "approval_approved",
    target_type: "approval_request",
    target_id: updatedRequest.id,
    details: { release_id: release.id, status: updatedRelease.status },
  };
  if (persistencePool) {
    const applied = await decideApprovalWithTransition(persistencePool, {
      updated_request: updatedRequest,
      current_release: release,
      updated_release: updatedRelease,
      archive,
      audit,
    });
    if (!applied) return reply.code(409).send({ error: "approval_state_changed" });
  }
  approvalStore.set(updatedRequest.id, updatedRequest);
  if (archive) archiveStore.set(archive.id, archive);
  releaseStore.set(updatedRelease.id, updatedRelease);
  if (!persistencePool) await recordAudit(actor.user_id, audit.event_type, audit.target_type, audit.target_id, audit.details);
  return { approval_request: updatedRequest, release: updatedRelease };
});
app.get("/games/:id/sources", async (request, reply) => {
  const gameId = (request.params as { id: string }).id;
  if (!catalogStore.games.has(gameId)) return reply.code(404).send({ error: "game not found" });
  return { game_id: gameId, sources: [...supportStore.sources.values()].filter((source) => source.game_id === gameId && source.status === "approved") };
});
app.get("/admin/sources", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const elevated = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin") || auth.user.roles.includes("moderator");
  const assigned = new Set(auth.user.assigned_game_ids);
  const staff = auth.user.roles.some((role) => ["translator", "publisher", "reviewer"].includes(role));
  if (!elevated && !staff) return reply.code(403).send({ error: "source_visibility_denied" });
  return {
    sources: [...supportStore.sources.values()].filter((source) => elevated || assigned.has(source.game_id)),
  };
});
app.get("/staff/sources", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const staff = auth.user.roles.some((role) => ["translator", "publisher", "reviewer"].includes(role));
  if (!staff) return reply.code(403).send({ error: "staff_role_required" });
  const assigned = new Set(auth.user.assigned_game_ids);
  return {
    sources: [...supportStore.sources.values()].filter((source) => assigned.has(source.game_id)),
  };
});
app.post("/games/:id/sources", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const gameId = (request.params as { id: string }).id;
  if (!catalogStore.games.has(gameId)) return reply.code(404).send({ error: "game not found" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const isPublisher = auth.user.roles.includes("publisher");
  const isTranslator = auth.user.roles.includes("translator");
  const canProposeSource = isAdmin
    || (isPublisher && hasActiveTitleScope(auth.user, gameId, "publisher"))
    || (isTranslator && hasActiveTitleScope(auth.user, gameId, "translator"));
  if (!canProposeSource) {
    return reply.code(403).send({ error: "title_scope_denied" });
  }
  const body = bodyObject(request.body);
  if (
    !body
    || typeof body.type !== "string"
    || !gameSourceTypes.includes(body.type as (typeof gameSourceTypes)[number])
    || !nonEmptyText(body.display_name, inputLimits.name)
    || !nonEmptyText(body.url, inputLimits.url)
    || !isOptionalText(body.description, inputLimits.description)
  ) {
    return reply.code(400).send({ error: "type, display_name and url are required" });
  }
  if (!validateSourceUrl(body.url.trim())) return reply.code(400).send({ error: "source_url_must_be_https" });
  const source = createSource({
    game_id: gameId,
    type: body.type as (typeof gameSourceTypes)[number],
    display_name: body.display_name.trim(),
    url: body.url.trim(),
    description: optionalText(body.description, inputLimits.description),
    added_by: auth.user.id,
    status: isAdmin ? "approved" : "pending",
  });
  if (persistencePool) await insertSource(persistencePool, source);
  supportStore.sources.set(source.id, source);
  recordEvent(metrics, "source_proposed");
  return reply.code(201).send({ source });
});
app.patch("/sources/:id/status", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.includes("admin") && !auth.user.roles.includes("super_admin")) return reply.code(403).send({ error: "approval_role_required" });
  const body = bodyObject(request.body);
  const status = typeof body?.status === "string" ? body.status : undefined;
  if (!status || !gameSourceStatuses.includes(status as (typeof gameSourceStatuses)[number])) return reply.code(400).send({ error: "invalid_source_status" });
  const sourceId = (request.params as { id: string }).id;
  const currentSource = supportStore.sources.get(sourceId);
  if (!currentSource) return reply.code(404).send({ error: "source_not_found" });
  const source = withSourceStatus(currentSource, status as (typeof gameSourceStatuses)[number]);
  if (persistencePool) {
    await updateSourceStatus(persistencePool, source);
  }
  supportStore.sources.set(source.id, source);
  return { source };
});
app.post("/bug-reports", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const body = bodyObject(request.body);
  if (
    !body
    || !nonEmptyText(body.game_id, inputLimits.id)
    || !nonEmptyText(body.game_version, inputLimits.version)
    || !nonEmptyText(body.title, inputLimits.title)
    || !nonEmptyText(body.description, inputLimits.description)
    || !isOptionalText(body.release_id, inputLimits.id)
    || !isOptionalText(body.original_text, inputLimits.translationText)
    || !isOptionalText(body.translated_text, inputLimits.translationText)
    || !isOptionalText(body.translation_key, inputLimits.translationKey)
    || !isOptionalBoolean(body.diagnostic_consent)
  ) {
    return reply.code(400).send({ error: "game_id, game_version, title and description are required" });
  }
  const gameId = body.game_id.trim();
  const gameVersion = body.game_version.trim();
  const releaseId = optionalText(body.release_id, inputLimits.id);
  const game = catalogStore.games.get(gameId);
  if (!game) return reply.code(404).send({ error: "game not found" });
  if (!findEngineAdapter(game.engine, game.adapter_id)) return reply.code(409).send({ error: "engine_adapter_unavailable" });
  const selection = await resolveReleaseForRequest(gameId, gameVersion, undefined, auth.user.subscription_tier);
  if (releaseId && (!selection || selection.release?.id !== releaseId)) return reply.code(400).send({ error: "release_version_mismatch" });
  const report = createBugReport({
    game_id: gameId,
    game_version: gameVersion,
    release_id: releaseId,
    reporter_user_id: auth.user.id,
    title: body.title.trim(),
    description: body.description.trim(),
    original_text: optionalText(body.original_text, inputLimits.translationText),
    translated_text: optionalText(body.translated_text, inputLimits.translationText),
    translation_key: optionalText(body.translation_key, inputLimits.translationKey),
    diagnostic_consent: body.diagnostic_consent === true,
  });
  const notifications = routeBugReportNotifications(report, staffAssignments());
  if (persistencePool) {
    await insertBugReportWithNotifications(persistencePool, report, notifications);
    await processNotificationOutbox(persistencePool);
  }
  supportStore.bugReports.set(report.id, report);
  addNotifications(supportStore, notifications);
  recordEvent(metrics, "bug_report_created");
  return reply.code(201).send({ report, notifications_created: notifications.length });
});
app.get("/notifications", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  return { notifications: supportStore.notifications.get(auth.user.id) ?? [] };
});
app.get("/admin/notifications", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const elevated = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin") || auth.user.roles.includes("moderator");
  const assigned = new Set(auth.user.assigned_game_ids);
  if (!elevated && !auth.user.roles.some((role) => ["publisher", "translator", "reviewer"].includes(role))) return reply.code(403).send({ error: "operational_visibility_denied" });
  const notifications = [...supportStore.notifications.values()].flat().filter((notification) => elevated || assigned.has(notification.game_id));
  return { notifications };
});
app.get("/admin/bug-reports", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const elevated = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin") || auth.user.roles.includes("moderator");
  const assigned = new Set(auth.user.assigned_game_ids);
  if (!elevated && !auth.user.roles.some((role) => ["publisher", "translator", "reviewer"].includes(role))) return reply.code(403).send({ error: "operational_visibility_denied" });
  const reports = [...supportStore.bugReports.values()].filter((report) => elevated || assigned.has(report.game_id));
  return { bug_reports: reports };
});
app.patch("/admin/bug-reports/:id/status", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const reportId = (request.params as { id: string }).id;
  const report = supportStore.bugReports.get(reportId);
  if (!report) return reply.code(404).send({ error: "bug_report_not_found" });
  const elevated = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin") || auth.user.roles.includes("moderator");
  const assigned = auth.user.assigned_game_ids.includes(report.game_id);
  const titleStaff = auth.user.roles.some((role) => ["publisher", "translator", "reviewer"].includes(role));
  if (!elevated && (!titleStaff || !assigned)) return reply.code(403).send({ error: "bug_report_scope_denied" });
  const body = bodyObject(request.body);
  const status = typeof body?.status === "string" ? body.status as import("@lumatl/shared-types").BugReportStatus : undefined;
  const resolutionReleaseId = body ? optionalText(body.resolution_release_id, inputLimits.id) : undefined;
  if (!body || !status || !bugReportStatuses.includes(status) || !isOptionalText(body.resolution_release_id, inputLimits.id)) return reply.code(400).send({ error: "invalid_bug_report_status" });
  if (!canTransitionBugReportStatus(report.status, status)) return reply.code(409).send({ error: "invalid_bug_report_transition" });
  const nextResolutionReleaseId = resolutionReleaseId ?? report.resolution_release_id;
  if (status === "released") {
    if (!nextResolutionReleaseId) return reply.code(400).send({ error: "resolution_release_required" });
    const resolutionRelease = releaseStore.get(nextResolutionReleaseId);
    const versionMatches = resolutionRelease?.compatibility.kind === "exact"
      && normalizeGameVersion(resolutionRelease.compatibility.game_version) === normalizeGameVersion(report.game_version);
    if (!resolutionRelease || resolutionRelease.game_id !== report.game_id || resolutionRelease.status !== "published" || (!versionMatches && report.release_id !== resolutionRelease.id)) {
      return reply.code(409).send({ error: "resolution_release_mismatch" });
    }
  }
  const updated = { ...report, status, resolution_release_id: nextResolutionReleaseId, updated_at: new Date().toISOString() };
  if (persistencePool) await updateBugReportStatus(persistencePool, report.id, status, nextResolutionReleaseId);
  supportStore.bugReports.set(report.id, updated);
  await recordAudit(auth.user.id, "bug_report_status_changed", "bug_report", report.id, { from: report.status, to: status, resolution_release_id: nextResolutionReleaseId ?? null });
  recordEvent(metrics, "bug_report_status_changed");
  return { report: updated };
});
app.get("/chat/spaces", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const actor = actorFor(auth);
  return {
    spaces: visibleChatSpaces(actor).map((space) => ({ space, permissions: chatPermissions(actor, space) })),
  };
});
app.get("/chat/threads", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const actor = actorFor(auth);
  const query = bodyObject(request.query) ?? {};
  if (!isOptionalText(query.space, inputLimits.name)) return reply.code(400).send({ error: "invalid_chat_space" });
  const space = optionalText(query.space, inputLimits.name);
  if (space && !chatSpaces.includes(space as (typeof chatSpaces)[number])) return reply.code(400).send({ error: "invalid_chat_space" });
  const visibleSpaces = space ? [space as (typeof chatSpaces)[number]] : visibleChatSpaces(actor);
  const threads = [...supportStore.chatThreads.values()].filter((thread) => visibleSpaces.includes(thread.space) && chatPermissions(actor, thread.space, thread).can_read);
  return { threads };
});
app.post("/chat/threads", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const body = bodyObject(request.body);
  const space = typeof body?.space === "string" ? body.space : undefined;
  const visibility = typeof body?.visibility === "string" ? body.visibility : undefined;
  const gameId = body ? optionalText(body.game_id, inputLimits.id) : undefined;
  if (
    !body
    || !space
    || !chatSpaces.includes(space as (typeof chatSpaces)[number])
    || (visibility !== "public" && visibility !== "private")
    || !isOptionalText(body.game_id, inputLimits.id)
  ) return reply.code(400).send({ error: "space and visibility are required" });
  if (gameId && !catalogStore.games.has(gameId)) return reply.code(404).send({ error: "game not found" });
  const thread: ChatThread = { id: `thread-${randomUUID()}`, space: space as ChatThread["space"], visibility: visibility as ChatThread["visibility"], owner_user_id: auth.user.id, game_id: gameId };
  if (!chatPermissions(actorFor(auth), thread.space, thread).can_write) return reply.code(403).send({ error: "chat_write_denied" });
  if (persistencePool) await insertChatThread(persistencePool, thread);
  supportStore.chatThreads.set(thread.id, thread);
  return reply.code(201).send({ thread });
});
app.get("/chat/threads/:id/messages", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const thread = supportStore.chatThreads.get((request.params as { id: string }).id);
  if (!thread) return reply.code(404).send({ error: "chat_thread_not_found" });
  if (!chatPermissions(actorFor(auth), thread.space, thread).can_read) return reply.code(403).send({ error: "chat_read_denied" });
  return { messages: supportStore.chatMessages.get(thread.id) ?? [] };
});
app.post("/chat/threads/:id/messages", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const thread = supportStore.chatThreads.get((request.params as { id: string }).id);
  if (!thread) return reply.code(404).send({ error: "chat_thread_not_found" });
  if (!chatPermissions(actorFor(auth), thread.space, thread).can_write) return reply.code(403).send({ error: "chat_write_denied" });
  const body = bodyObject(request.body);
  if (!body || !nonEmptyText(body.body, inputLimits.chatBody)) return reply.code(400).send({ error: "message_body_is_required" });
  const message: ChatMessage = { id: `message-${randomUUID()}`, thread_id: thread.id, author_user_id: auth.user.id, body: body.body.trim(), created_at: new Date().toISOString() };
  if (persistencePool) await insertChatMessage(persistencePool, message);
  const existing = supportStore.chatMessages.get(thread.id) ?? [];
  supportStore.chatMessages.set(thread.id, [...existing, message]);
  return reply.code(201).send({ message });
});
app.get("/games/:id", async (request, reply) => {
  const auth = authenticatedRequest(request);
  const tier = auth?.user.subscription_tier ?? "free";
  const game = catalogForTierFromStore(tier, catalogStore)
    .map((candidate) => ({ ...candidate, adapter_available: Boolean(findEngineAdapter(candidate.engine, candidate.adapter_id)) }))
    .find((candidate) => candidate.id === (request.params as { id: string }).id);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  return { game };
});
app.get("/games/:id/identity", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (request.headers["x-lumatl-native"] !== "1") return reply.code(403).send({ error: "native_verification_required" });
  const gameId = (request.params as { id: string }).id;
  const game = catalogForTierFromStore(auth.user.subscription_tier, catalogStore).find((candidate) => candidate.id === gameId);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  const identityErrors = validateGameIdentityRules(game.identity_rules);
  if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  return { game_id: game.id, identity_rules: game.identity_rules };
});
app.post("/launch-sessions", async (request, reply) => {
  const auth = await authoritativeAuthenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });

  const body = bodyObject(request.body);
  if (
    !body
    || !nonEmptyText(body.game_id, inputLimits.id)
    || !nonEmptyText(body.game_version, inputLimits.version)
    || !nonEmptyText(body.device_id, inputLimits.id)
    || !isOptionalText(body.fingerprint, inputLimits.fingerprint)
    || !isOptionalText(body.installation_id, inputLimits.id)
    || !isOptionalText(body.launcher_version, inputLimits.launcherVersion)
    || !isOptionalText(body.adapter_id, inputLimits.id)
    || !isOptionalText(body.adapter_version, inputLimits.adapterVersion)
    || !isOptionalText(body.adapter_release_sha256, inputLimits.adapterReleaseSha256)
    || (body.provider_protocol !== undefined && !isFiniteInteger(body.provider_protocol, 1, 255))
  ) {
    return reply.code(400).send({ error: "game_id, game_version and device_id are required" });
  }
  const gameId = body.game_id.trim();
  const gameVersion = body.game_version.trim();
  const deviceId = body.device_id.trim();
  const fingerprint = optionalText(body.fingerprint, inputLimits.fingerprint);
  const installationId = optionalText(body.installation_id, inputLimits.id);
  if (deviceId !== auth.device.id) return reply.code(403).send({ error: "device_binding_denied" });
  const launchGame = catalogStore.games.get(gameId);
  if (!launchGame) return reply.code(404).send({ error: "game not found" });
  const adapter = findEngineAdapter(launchGame.engine, launchGame.adapter_id);
  if (!adapter) return reply.code(409).send({ error: "engine_adapter_unavailable" });
  const identityErrors = validateGameIdentityRules(launchGame.identity_rules);
  if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  const compatibility = negotiateAdapterCompatibility({
    adapter,
    launcher_version: optionalText(body.launcher_version, inputLimits.launcherVersion),
    adapter_id: optionalText(body.adapter_id, inputLimits.id),
    adapter_version: optionalText(body.adapter_version, inputLimits.adapterVersion),
    adapter_release_sha256: optionalText(body.adapter_release_sha256, inputLimits.adapterReleaseSha256),
    provider_protocol: body.provider_protocol === undefined ? undefined : body.provider_protocol as number,
    requireMetadata: process.env.NODE_ENV === "production",
  });
  if (!compatibility.ok) {
    return reply.code(409).send({
      error: compatibility.error,
      ...(compatibility.required_adapter_version ? { required_adapter_version: compatibility.required_adapter_version } : {}),
      ...(compatibility.min_launcher_version ? { min_launcher_version: compatibility.min_launcher_version } : {}),
    });
  }
  const selection = await resolveReleaseForRequest(gameId, gameVersion, fingerprint, auth.user.subscription_tier);
  if (!selection) return reply.code(404).send({ error: "game not found" });
  if (!selection.release) return reply.code(409).send({ error: "translation_unavailable", reason: selection.reason });
  if (!installationId || !fingerprint) return reply.code(409).send({ error: "installation_verification_required" });
  const installation = installationId
    ? (persistencePool
      ? (await loadInstallations(persistencePool, auth.user.id, auth.device.id)).find((candidate) => candidate.id === installationId)
      : installationStore.get(installationId))
    : undefined;
  if (installationId && (!installation || installation.game_id !== gameId || installation.status !== "active")) return reply.code(409).send({ error: "installation_invalid" });
  if (installation && (
    normalizeGameVersion(installation.detected_version) !== normalizeGameVersion(gameVersion)
    || !fingerprint
    || installation.fingerprint !== fingerprint
  )) return reply.code(409).send({ error: "installation_verification_mismatch" });
  if (!installation) return reply.code(409).send({ error: "installation_verification_required" });
  const launchSession = createLaunchSession(authStore, {
    user_id: auth.user.id,
    device_id: auth.device.id,
    game_id: gameId,
    game_version: gameVersion,
    release_id: selection.release.id,
    installation_id: installation?.id,
  });
  if (persistencePool) {
    try {
      await insertLaunchSessionWithJournal(persistencePool, launchSession, [
        {
          id: `journal-${randomUUID()}`,
          launch_session_id: launchSession.id,
          user_id: auth.user.id,
          stage: "session_created",
          details: { game_id: gameId, game_version: gameVersion },
          created_at: launchSession.created_at,
        },
        {
          id: `journal-${randomUUID()}`,
          launch_session_id: launchSession.id,
          user_id: auth.user.id,
          stage: "entitlement_verified",
          details: { release_id: selection.release.id },
          created_at: launchSession.created_at,
        },
      ]);
    } catch (error) {
      authStore.launchSessions.delete(launchSession.id);
      authStore.providerTokenHashes.delete(launchSession.id);
      throw error;
    }
  } else {
    await recordLaunchJournal(launchSession.id, auth.user.id, "session_created", { game_id: gameId, game_version: gameVersion });
    await recordLaunchJournal(launchSession.id, auth.user.id, "entitlement_verified", { release_id: selection.release.id });
  }
  recordEvent(metrics, "launch_session_created");
  return reply.code(201).send({
    session: launchSession,
    release: selection.release,
    identity_rules: launchGame.identity_rules,
    online_check: { required: true, verified: true },
  });
});
app.get("/launch-sessions/:id/identity", async (request, reply) => {
  const auth = await authoritativeAuthenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (request.headers["x-lumatl-native"] !== "1") return reply.code(403).send({ error: "native_verification_required" });
  const sessionId = (request.params as { id: string }).id;
  const session = await loadAuthoritativeLaunchSession(sessionId);
  if (!session || session.user_id !== auth.user.id || session.device_id !== auth.device.id) return reply.code(404).send({ error: "launch_session_not_found" });
  if (session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return reply.code(409).send({ error: "launch_session_expired" });
  const game = catalogStore.games.get(session.game_id);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  const identityErrors = validateGameIdentityRules(game.identity_rules);
  if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  return {
    game_id: game.id,
    game_version: session.game_version,
    identity_rules: game.identity_rules,
  };
});
app.post("/launch-sessions/:id/events", async (request, reply) => {
  const sessionId = (request.params as { id: string }).id;
  const authorization = await launchEventAuthorization(request, sessionId);
  if (!authorization) return reply.code(401).send({ error: "launch_event_authentication_required" });
  const { session } = authorization;
  const body = bodyObject(request.body);
  const stage = typeof body?.stage === "string" ? body.stage as import("@lumatl/shared-types").LaunchJournalStage : undefined;
  if (
    !body
    || !stage
    || !["provider_started", "game_started", "heartbeat", "game_exited", "failed"].includes(stage)
    || !isOptionalBoundedRecord(body.details, inputLimits.launchDetailsBytes)
  ) return reply.code(400).send({ error: "invalid_launch_event" });
  if (session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return reply.code(409).send({ error: "launch_session_expired" });
  const details = body.details ? body.details as Record<string, unknown> : {};
  if (stage === "game_exited" || stage === "failed") {
    const closedAt = new Date().toISOString();
    const closed = persistencePool
      ? await closeLaunchSessionWithJournal(persistencePool, session.id, authorization.user_id, stage, details, closedAt)
      : closeLaunchSession(authStore, session.id, authorization.user_id, Date.parse(closedAt));
    if (closed) {
      syncClosedLaunchSession(session.id, closedAt);
      recordEvent(metrics, "launch_session_closed");
    } else {
      return reply.code(409).send({ error: "launch_session_expired" });
    }
  } else if (persistencePool) {
    const recorded = await recordActiveLaunchEvent(persistencePool, {
      id: `journal-${randomUUID()}`,
      launch_session_id: session.id,
      user_id: authorization.user_id,
      stage,
      details,
      created_at: new Date().toISOString(),
    });
    if (!recorded) return reply.code(409).send({ error: "launch_session_expired" });
  } else {
    await recordLaunchJournal(session.id, authorization.user_id, stage, details);
  }
  return { ok: true };
});
app.post("/launch-sessions/:id/provider-grant", async (request, reply) => {
  const auth = await authoritativeAuthenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (request.headers["x-lumatl-native"] !== "1") return reply.code(403).send({ error: "native_provider_required" });
  const sessionId = (request.params as { id: string }).id;
  const session = await loadAuthoritativeLaunchSession(sessionId);
  if (!session || session.user_id !== auth.user.id || session.device_id !== auth.device.id) return reply.code(404).send({ error: "launch_session_not_found" });
  if (session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return reply.code(409).send({ error: "launch_session_expired" });
  const release = releaseStore.get(session.release_id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const issuedAt = new Date().toISOString();
  let artifactClaimed = false;
  if (persistencePool) {
    const claimTimeoutMs = positiveEnvNumber(process.env, "LUMATL_PROVIDER_GRANT_CLAIM_TIMEOUT_MS", 10 * 60 * 1000);
    const staleBefore = new Date(Date.now() - claimTimeoutMs).toISOString();
    artifactClaimed = await claimLaunchArtifact(persistencePool, session.id, issuedAt, staleBefore);
    if (!artifactClaimed) return reply.code(409).send({ error: "provider_artifact_already_issued" });
  } else if (providerArtifactIssued.has(session.id)) {
    return reply.code(409).send({ error: "provider_artifact_already_issued" });
  } else {
    providerArtifactIssued.set(session.id, issuedAt);
    artifactClaimed = true;
  }
  let providerArtifact: Awaited<ReturnType<typeof createProviderArtifact>>;
  try {
    providerArtifact = await createProviderArtifact(release.package_id, artifactRepository, {
      package_id: release.package_id,
      game_id: release.game_id,
      engine: release.engine,
      tier: release.tier,
      required_game_version: release.compatibility.kind === "exact" ? release.compatibility.game_version : undefined,
      requireSignature: process.env.NODE_ENV === "production",
      verifySignature: manifestVerificationPublicKey()
        ? (manifest) => verifyManifestSignature(manifest, manifestVerificationPublicKey()!)
        : undefined,
    });
  } catch {
    await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed);
    recordJobFailure(metrics, "artifact_storage");
    return reply.code(503).send({ error: "translation_artifact_invalid" });
  }
  if (!providerArtifact) {
    await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed);
    recordJobFailure(metrics, "artifact_storage");
    return reply.code(503).send({ error: "translation_artifact_unavailable" });
  }
  recordJobSuccess(metrics, "artifact_storage");
  try {
    const providerSessionToken = rotateProviderSessionToken(authStore, session.id);
    if (!providerSessionToken) {
      await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed);
      return reply.code(409).send({ error: "launch_session_expired" });
    }
    if (persistencePool) {
      const providerTokenHash = hashOpaqueToken(providerSessionToken);
      const tokenPersisted = await finalizeProviderGrant(persistencePool, session.id, providerTokenHash, issuedAt, {
        id: `journal-${randomUUID()}`,
        launch_session_id: session.id,
        user_id: auth.user.id,
        stage: "artifact_claimed",
        details: { release_id: release.id },
        created_at: new Date().toISOString(),
      });
      if (!tokenPersisted) {
        await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed, providerTokenHash);
        return reply.code(409).send({ error: "launch_session_expired" });
      }
      if (session.status !== "active" || authStore.providerTokenHashes.get(session.id) !== providerTokenHash) {
        await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed, providerTokenHash);
        return reply.code(409).send({ error: "launch_session_expired" });
      }
      recordEvent(metrics, "provider_grant_issued");
      return { provider_session_token: providerSessionToken, provider_artifact: providerArtifact };
    }
    await recordLaunchJournal(session.id, auth.user.id, "artifact_claimed", { release_id: release.id });
    if (session.status !== "active" || !authStore.providerTokenHashes.has(session.id)) {
      await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed);
      return reply.code(409).send({ error: "launch_session_expired" });
    }
    recordEvent(metrics, "provider_grant_issued");
    return { provider_session_token: providerSessionToken, provider_artifact: providerArtifact };
  } catch (error) {
    const providerTokenHash = authStore.providerTokenHashes.get(session.id);
    await rollbackArtifactClaim(session.id, issuedAt, artifactClaimed, providerTokenHash);
    app.log.error({ error, sessionId: session.id }, "could not finalize provider grant");
    return reply.code(503).send({ error: "provider_grant_unavailable" });
  }
});
app.post("/launch-sessions/:id/close", async (request, reply) => {
  const auth = await authoritativeAuthenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const sessionId = (request.params as { id: string }).id;
  const session = await loadAuthoritativeLaunchSession(sessionId);
  if (!session || session.user_id !== auth.user.id || session.device_id !== auth.device.id) {
    return reply.code(404).send({ error: "launch_session_not_found" });
  }
  const closedAt = new Date().toISOString();
  const closed = persistencePool
    ? await closeLaunchSessionWithJournal(persistencePool, sessionId, auth.user.id, "session_closed", {}, closedAt)
    : closeLaunchSession(authStore, sessionId, auth.user.id, Date.parse(closedAt));
  if (closed) {
    syncClosedLaunchSession(sessionId, closedAt);
  } else {
    return reply.code(404).send({ error: "launch_session_not_found" });
  }
  recordEvent(metrics, "launch_session_closed");
  return { ok: true };
});

if (persistencePool) {
  app.addHook("onClose", async () => {
    await persistencePool.end();
  });
}

if (process.env.NODE_ENV !== "test") {
  const intervalMs = Number(process.env.LUMATL_SUBSCRIPTION_RECONCILE_INTERVAL_MS ?? 15 * 60 * 1000);
  subscriptionReconcileTimer = setInterval(() => {
    void reconcileSubscriptionAccess().catch((error) => {
      recordJobFailure(metrics, "subscription_reconcile");
      app.log.error({ error }, "subscription reconciliation failed");
    });
  }, intervalMs);
  subscriptionReconcileTimer.unref?.();
  app.addHook("onClose", async () => {
    if (subscriptionReconcileTimer) clearInterval(subscriptionReconcileTimer);
  });
  const outboxIntervalMs = Number(process.env.LUMATL_NOTIFICATION_OUTBOX_INTERVAL_MS ?? 30_000);
  if (persistencePool) {
    notificationOutboxTimer = setInterval(() => {
      void processNotificationOutbox(persistencePool)
        .then(() => recordJobSuccess(metrics, "notification_outbox"))
        .catch((error) => {
          recordJobFailure(metrics, "notification_outbox");
          app.log.error({ error }, "notification outbox processing failed");
        });
    }, outboxIntervalMs);
    notificationOutboxTimer.unref?.();
    app.addHook("onClose", async () => {
      if (notificationOutboxTimer) clearInterval(notificationOutboxTimer);
    });
  }
  const housekeepingIntervalMs = positiveEnvNumber(process.env, "LUMATL_HOUSEKEEPING_INTERVAL_MS", 15 * 60 * 1000);
  void runHousekeeping().catch((error) => {
    recordJobFailure(metrics, "housekeeping");
    app.log.error({ error }, "API housekeeping failed");
  });
  housekeepingTimer = setInterval(() => {
    void runHousekeeping().catch((error) => {
      recordJobFailure(metrics, "housekeeping");
      app.log.error({ error }, "API housekeeping failed");
    });
  }, housekeepingIntervalMs);
  housekeepingTimer.unref?.();
  app.addHook("onClose", async () => {
    if (housekeepingTimer) clearInterval(housekeepingTimer);
  });
}

if (process.env.NODE_ENV !== "test") {
  await app.listen({ port: Number(process.env.PORT ?? 4317), host: process.env.LUMATL_HOST ?? "127.0.0.1" });
}

export { app };
