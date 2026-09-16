import Fastify from "fastify";
import cors from "@fastify/cors";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { demoTranslationReleases, resolveGameRelease, resolveGameReleaseFromReleases } from "./domain.js";
import {
  authenticateAccessToken,
  applySubscriptionEvent,
  closeLaunchSession,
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
} from "./auth.js";
import { addNotifications, createBugReport, createSource, createSupportStore, withSourceStatus, validateSourceUrl } from "./support.js";
import {
  authorizeReleaseAction,
  canDecideApprovalRequest,
  chatSpaces,
  chatPermissions,
  gameSourceStatuses,
  gameSourceTypes,
  normalizeGameVersion,
  releaseStatuses,
  routeBugReportNotifications,
  subscriptionTiers,
  visibleChatSpaces,
  validateGameIdentityRules,
  type ApprovalRequestKind,
  type GameCategory,
  type GameSummary,
  type ChatMessage,
  type ChatThread,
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
import { claimLaunchArtifact, cleanupAuthState, expireLaunchSessions as expireLaunchSessionsInDatabase, expireSubscriptions as expireSubscriptionsInDatabase, insertLaunchSession, insertRefreshToken, insertUser, loadAuthStore, persistSubscriptionEvent, revokeAccessSession as revokeAccessSessionInDatabase, revokeRefreshToken as revokeRefreshTokenInDatabase, setTitleScope, setUserRole, updateLaunchSession, updateProviderTokenHash, upsertDevice } from "./db/auth-repository.js";
import { cleanupRateLimitWindows, consumePersistentRateLimit } from "./db/rate-limit-repository.js";
import { insertAuditEvent } from "./db/audit-repository.js";
import { insertLaunchJournal, loadInstallations, upsertInstallation } from "./db/installation-repository.js";
import { insertBugReportWithNotifications, insertChatMessage, insertChatThread, insertSource, loadSupportStore, processNotificationOutbox, updateSourceStatus } from "./db/support-repository.js";
import { catalogForTierFromStore, createCatalogStore, insertCategory, insertGameWithCategories, loadCatalogStore, updateGameIdentityRules, updateGameStatus } from "./db/catalog-repository.js";
import {
  insertApprovalRequest,
  insertRelease,
  loadAllReleases,
  loadApprovalRequests,
  loadReleaseArchives,
  loadPublishedReleases,
  insertReleaseArchive,
  purgeReleaseArchive,
  purgeReleaseArchiveWithAudit,
  updateApprovalRequest,
  updateReleaseStatus,
} from "./db/release-repository.js";
import { createProviderArtifact, createTranslationArtifactRepository, decodeBase64UrlStrict, seedDemoArtifacts, validateUploadedArtifact, type TranslationArtifactRepository } from "./translation-artifacts.js";
import { createS3ArtifactRepositoryFromEnv } from "./s3-artifact-repository.js";
import { validateManifest } from "@lumatl/shared-types";
import { verifyLoaderUpdateManifest, verifyManifestSignature } from "../../../tools/package-builder/src/index.js";
import { engineAdapters, findEngineAdapter, negotiateAdapterCompatibility } from "./adapters.js";
import { readApiRuntimeConfig } from "./config.js";
import { InMemoryRateLimiter, positiveEnvNumber } from "./rate-limit.js";

const artifactMaxBytes = positiveEnvNumber(process.env, "LUMATL_ARTIFACT_MAX_BYTES", 128 * 1024 * 1024);
const apiBodyLimit = positiveEnvNumber(process.env, "LUMATL_API_BODY_LIMIT_BYTES", Math.ceil(artifactMaxBytes * 2.5));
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
const providerArtifactIssued = new Set<string>();
const installationStore = new Map<string, import("@lumatl/shared-types").GameInstallation>();
const artifactRepository: TranslationArtifactRepository = createS3ArtifactRepositoryFromEnv() ?? createTranslationArtifactRepository();
const authSecret = runtimeConfig.authSecret;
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

function bearerToken(request: { headers: Record<string, string | string[] | undefined> }): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

function authenticatedRequest(request: { headers: Record<string, string | string[] | undefined> }) {
  const token = bearerToken(request);
  return token ? authenticateAccessToken(authStore, token, authSecret) : null;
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
  return expiredUserIds;
}

async function runHousekeeping(): Promise<void> {
  const refreshRetentionMs = positiveEnvNumber(process.env, "LUMATL_REFRESH_RETENTION_MS", 7 * 24 * 60 * 60 * 1000);
  const revokedSessionRetentionMs = positiveEnvNumber(process.env, "LUMATL_REVOKED_SESSION_RETENTION_MS", 30 * 24 * 60 * 60 * 1000);
  const rateLimitRetentionMs = positiveEnvNumber(process.env, "LUMATL_RATE_LIMIT_RETENTION_MS", 24 * 60 * 60 * 1000);
  const expiredLaunchSessions = expireLaunchSessionsInMemory(authStore);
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
}

app.get("/health", async () => ({ ok: true, service: "lumatl-api" }));
app.get("/ready", async (_request, reply) => {
  if (!persistencePool) {
    return { ok: true, service: "lumatl-api", mode: process.env.NODE_ENV === "production" ? "persistent" : "development" };
  }
  try {
    await persistencePool.query("SELECT 1");
    return { ok: true, service: "lumatl-api", mode: "persistent", database: "ready" };
  } catch {
    return reply.code(503).send({ ok: false, service: "lumatl-api", database: "unavailable" });
  }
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
  const configuredPublicKey = process.env.LUMATL_LOADER_UPDATE_PUBLIC_KEY;
  const publicKey = configuredPublicKey?.includes("BEGIN")
    ? configuredPublicKey
    : configuredPublicKey
      ? Buffer.from(configuredPublicKey, "base64").toString("utf8")
      : undefined;
  if (!publicKey || !verifyLoaderUpdateManifest(manifest, publicKey)) return reply.code(503).send({ error: "loader_update_signature_unavailable" });
  return { current_version: currentVersion, update: manifest };
});
app.post("/auth/login", async (request, reply) => {
  const body = (request.body ?? {}) as Partial<{ email: string; password: string; device_name: string; device_fingerprint: string }>;
  if (!body.email || !body.password || !body.device_fingerprint) return reply.code(400).send({ error: "email, password and device_fingerprint are required" });
  const result = login(authStore, {
    email: body.email,
    password: body.password,
    device_name: body.device_name ?? "Windows device",
    device_fingerprint: body.device_fingerprint,
  }, authSecret);
  if (!result) return reply.code(401).send({ error: "invalid_credentials" });
  if (persistencePool) {
    await upsertDevice(persistencePool, result.device);
    const refreshRecord = authStore.refreshTokens.get(hashOpaqueToken(result.refresh_token));
    if (refreshRecord) await insertRefreshToken(persistencePool, result.refresh_token, refreshRecord);
  }
  return result;
});
app.post("/auth/refresh", async (request, reply) => {
  const refreshToken = (request.body as { refresh_token?: string } | undefined)?.refresh_token;
  if (!refreshToken) return reply.code(400).send({ error: "refresh_token is required" });
  const accessToken = refreshAccessToken(authStore, refreshToken, authSecret);
  if (!accessToken) return reply.code(401).send({ error: "invalid_refresh_token" });
  return { access_token: accessToken, expires_in: 15 * 60 };
});
app.post("/auth/logout", async (request, reply) => {
  const auth = authenticatedRequest(request);
  const refreshToken = (request.body as { refresh_token?: string } | undefined)?.refresh_token?.trim();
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
  const body = (request.body ?? {}) as Partial<SubscriptionEvent>;
  if (body.provider !== provider || !body.event_id || !body.user_id || !body.tier || !body.status) {
    return reply.code(400).send({ error: "invalid_subscription_event" });
  }
  const event: SubscriptionEvent = {
    event_id: body.event_id,
    provider,
    user_id: body.user_id,
    tier: body.tier,
    status: body.status,
    provider_reference: body.provider_reference,
    ends_at: body.ends_at,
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
  const targetKmsKeyId = (request.body as { kms_key_id?: string } | undefined)?.kms_key_id?.trim();
  if (!targetKmsKeyId) return reply.code(400).send({ error: "kms_key_id is required" });
  const rewrap = (artifactRepository as { rewrap?: (packageId: string, keyId: string) => Promise<void> }).rewrap;
  if (!rewrap) return reply.code(409).send({ error: "artifact_repository_does_not_support_kms_rewrap" });
  const packageId = (request.params as { packageId: string }).packageId;
  try {
    await rewrap.call(artifactRepository, packageId, targetKmsKeyId);
  } catch (error) {
    return reply.code(409).send({ error: "artifact_rewrap_failed", reason: error instanceof Error ? error.message : "unknown" });
  }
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
  const gameId = (request.params as { id: string }).id;
  const game = catalogStore.games.get(gameId);
  if (!game) return reply.code(404).send({ error: "game_not_found" });
  const identityErrors = validateGameIdentityRules(game.identity_rules);
  if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  const body = (request.body ?? {}) as Partial<{ device_id: string; path: string; executable_path: string; detected_version: string; fingerprint: string }>;
  if (body.device_id !== auth.device.id || !body.path?.trim() || !body.executable_path?.trim() || !body.detected_version?.trim() || !body.fingerprint?.trim()) {
    return reply.code(400).send({ error: "device_id, path, executable_path, detected_version and fingerprint are required" });
  }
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
  installationStore.set(installation.id, installation);
  if (persistencePool) await upsertInstallation(persistencePool, installation);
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
  const body = (request.body ?? {}) as Partial<{ email: string; password: string; role: string; subscription_tier: string }>;
  const role = body.role as SystemRole;
  const tier = body.subscription_tier as (typeof subscriptionTiers)[number];
  if (!body.email?.trim() || !body.password || !["customer", "translator", "publisher", "reviewer", "moderator"].includes(role) || !subscriptionTiers.includes(tier)) {
    return reply.code(400).send({ error: "email, password, partner role and valid subscription tier are required" });
  }
  if ([...authStore.users.values()].some((user) => user.email === body.email!.trim().toLowerCase())) return reply.code(409).send({ error: "email_already_exists" });
  const user = createUserRecord({ email: body.email, password: body.password, role, subscription_tier: tier });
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
  const enabled = (request.body as { enabled?: boolean } | undefined)?.enabled;
  if (!authStore.users.has(id)) return reply.code(404).send({ error: "user_not_found" });
  if (!["customer", "translator", "publisher", "reviewer", "moderator", "admin", "super_admin"].includes(role) || typeof enabled !== "boolean") {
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
  const enabled = (request.body as { enabled?: boolean } | undefined)?.enabled;
  const role = (request.body as { role?: string } | undefined)?.role ?? "publisher";
  if (!authStore.users.has(id)) return reply.code(404).send({ error: "user_not_found" });
  if (!catalogStore.games.has(gameId) || typeof enabled !== "boolean" || !["translator", "publisher", "reviewer"].includes(role)) return reply.code(400).send({ error: "valid game, staff role and enabled flag are required" });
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
  const body = (request.body ?? {}) as Partial<{ slug: string; name: string; sort_order: number }>;
  const slug = body.slug?.trim().toLowerCase();
  const name = body.name?.trim();
  if (!slug || !name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return reply.code(400).send({ error: "valid slug and name are required" });
  if ([...catalogStore.categories.values()].some((category) => category.slug === slug)) return reply.code(409).send({ error: "category_slug_already_exists" });
  const category: GameCategory = { id: `category-${slug}`, slug, name, sort_order: Number.isFinite(body.sort_order) ? Number(body.sort_order) : 100, active: true };
  if (persistencePool) await insertCategory(persistencePool, category);
  catalogStore.categories.set(category.id, category);
  return reply.code(201).send({ category });
});
app.post("/admin/games", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.some((role) => role === "admin" || role === "super_admin")) return reply.code(403).send({ error: "admin_role_required" });
  const body = (request.body ?? {}) as Partial<{ id: string; slug: string; title: string; engine: string; adapter_id: string; identity_rules: import("@lumatl/shared-types").GameIdentityRules; subscription_tier: string; cover_url: string; translation_version: string; category_ids: string[] }>;
  const id = body.id?.trim() || `game-${randomUUID()}`;
  const slug = body.slug?.trim().toLowerCase();
  const title = body.title?.trim();
  const categoryIds = body.category_ids ?? [];
  const adapter = body.engine === "renpy" ? findEngineAdapter("renpy", body.adapter_id) : null;
  if (!slug || !title || !adapter || !subscriptionTiers.includes(body.subscription_tier as (typeof subscriptionTiers)[number])) return reply.code(400).send({ error: "slug, title, supported engine adapter and valid subscription_tier are required" });
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || catalogStore.games.has(id) || [...catalogStore.games.values()].some((game) => game.slug === slug)) return reply.code(409).send({ error: "game_id_or_slug_already_exists" });
  if (categoryIds.some((categoryId) => !catalogStore.categories.has(categoryId))) return reply.code(400).send({ error: "unknown_category" });
  const game: GameSummary = { id, slug, title, engine: adapter.engine, adapter_id: adapter.adapter_id, identity_rules: body.identity_rules ?? {}, genres: categoryIds.map((categoryId) => catalogStore.categories.get(categoryId)!.name), cover_url: body.cover_url?.trim() ?? "", subscription_tier: body.subscription_tier as GameSummary["subscription_tier"], status: "draft", translation_version: body.translation_version?.trim() || "0.0.0" };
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
  const status = (request.body as { status?: string } | undefined)?.status;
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
  const identityRules = (request.body as { identity_rules?: import("@lumatl/shared-types").GameIdentityRules } | undefined)?.identity_rules;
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
  const { version, fingerprint } = request.query as { version?: string; fingerprint?: string };
  if (!version?.trim()) return reply.code(400).send({ error: "game version is required" });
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
  const body = (request.body ?? {}) as Partial<{ compatibility: ReleaseCompatibility; translation_version: string; package_id: string; tier: string }>;
  const compatibility = body.compatibility;
  const validCompatibility = compatibility && ((compatibility.kind === "exact" && Boolean(compatibility.game_version?.trim())) || (compatibility.kind === "fingerprint" && Boolean(compatibility.value?.trim())));
  if (!validCompatibility || !body.translation_version?.trim() || !body.package_id?.trim() || !subscriptionTiers.includes(body.tier as (typeof subscriptionTiers)[number])) {
    return reply.code(400).send({ error: "compatibility, translation_version, package_id and valid tier are required" });
  }
  if ([...releaseStore.values()].some((release) => release.package_id === body.package_id)) return reply.code(409).send({ error: "package_id_already_exists" });
  const releaseSequence = Math.max(0, ...[...releaseStore.values()].filter((release) => release.game_id === gameId).map((release) => release.release_sequence)) + 1;
  const release: TranslationRelease = {
    id: `release-${randomUUID()}`,
    game_id: gameId,
    engine: game.engine,
    compatibility,
    translation_version: body.translation_version.trim(),
    package_id: body.package_id.trim(),
    tier: body.tier as TranslationRelease["tier"],
    status: "uploaded",
    published_at: null,
    release_sequence: releaseSequence,
    created_by: auth.user.id,
  };
  if (persistencePool) await insertRelease(persistencePool, release);
  releaseStore.set(release.id, release);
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
  if (await artifactRepository.get(release.package_id)) return reply.code(409).send({ error: "artifact_already_exists" });
  const body = (request.body ?? {}) as Partial<{ manifest: TranslationRelease["compatibility"] & Record<string, unknown>; ciphertext_base64: string; data_key_base64: string }>;
  const manifest = body.manifest as Parameters<typeof validateUploadedArtifact>[0]["manifest"] | undefined;
  if (!manifest || typeof body.ciphertext_base64 !== "string" || typeof body.data_key_base64 !== "string" || !body.ciphertext_base64 || !body.data_key_base64) {
    return reply.code(400).send({ error: "manifest, ciphertext_base64 and data_key_base64 are required" });
  }
  const manifestErrors = validateManifest(manifest);
  if (manifestErrors.length) return reply.code(400).send({ error: "invalid_manifest", details: manifestErrors });
  const configuredPublicKey = process.env.LUMATL_MANIFEST_PUBLIC_KEY;
  const publicKey = configuredPublicKey?.includes("BEGIN")
    ? configuredPublicKey
    : configuredPublicKey
      ? Buffer.from(configuredPublicKey, "base64").toString("utf8")
      : undefined;
  if (publicKey && !verifyManifestSignature(manifest, publicKey)) return reply.code(400).send({ error: "manifest_signature_invalid" });
  if (!publicKey && process.env.NODE_ENV === "production") return reply.code(503).send({ error: "manifest_verification_key_unavailable" });
  if (manifest.payload.size > artifactMaxBytes) {
    return reply.code(413).send({ error: "artifact_too_large", max_bytes: artifactMaxBytes });
  }
  const ciphertext = decodeBase64UrlStrict(body.ciphertext_base64, artifactMaxBytes);
  const dataKey = decodeBase64UrlStrict(body.data_key_base64, 32);
  if (!ciphertext || !dataKey || dataKey.length !== 32) {
    return reply.code(400).send({ error: "artifact_encoding_invalid" });
  }
  const artifactErrors = validateUploadedArtifact({ release, manifest, ciphertext, dataKey });
  if (artifactErrors.length) return reply.code(400).send({ error: "invalid_artifact", details: artifactErrors });
  await artifactRepository.put({ package_id: release.package_id, manifest, ciphertext, data_key: dataKey });
  const updatedRelease = release.status === "uploaded" ? await setReleaseStatus(release, "validating") : release;
  await recordAudit(auth.user.id, "artifact_uploaded", "translation_release", release.id, { package_id: release.package_id });
  return reply.code(201).send({ release: updatedRelease });
});
app.post("/releases/:id/actions", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const release = releaseStore.get((request.params as { id: string }).id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const action = (request.body as { action?: string } | undefined)?.action as ReleaseWorkflowAction | undefined;
  if (!action || !releaseStatuses.includes(release.status)) return reply.code(400).send({ error: "valid action is required" });
  if (["submit_for_review", "approve", "publish"].includes(action) && !(await artifactRepository.get(release.package_id))) {
    return reply.code(409).send({ error: "artifact_required_before_review" });
  }
  const decision = authorizeReleaseAction({ action, release, actor: actorFor(auth) });
  if (!decision.ok) return reply.code(releaseStatusCode(decision.code)).send({ error: decision.code });
  if ("requires_approval" in decision) {
    const approvalRequest = await createApprovalRequest(release, decision.request_kind, actorFor(auth));
    await recordAudit(auth.user.id, "approval_requested", "approval_request", approvalRequest.id, { release_id: release.id, action });
    return reply.code(202).send({ approval_request: approvalRequest, release });
  }
  if (decision.next_status === "archived") {
    const archive: TranslationReleaseArchive = {
      id: `archive-${randomUUID()}`,
      release_id: release.id,
      snapshot: { ...release },
      archived_by: auth.user.id,
      reason: (request.body as { reason?: string } | undefined)?.reason,
      archived_at: new Date().toISOString(),
    };
    if (persistencePool) await insertReleaseArchive(persistencePool, archive);
    archiveStore.set(archive.id, archive);
  }
  const updatedRelease = await setReleaseStatus(release, decision.next_status);
  await recordAudit(auth.user.id, "release_state_changed", "translation_release", release.id, { action, status: updatedRelease.status });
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
  const reason = (request.body as { reason?: string } | undefined)?.reason?.trim();
  if (!reason) return reply.code(400).send({ error: "purge_reason_required" });
  const purgedAt = new Date().toISOString();
  const updated = { ...archive, purged_at: purgedAt, purged_by: auth.user.id, reason: archive.reason ? `${archive.reason}; purge: ${reason}` : `purge: ${reason}` };
  try {
    await artifactRepository.delete(archive.snapshot.package_id);
  } catch (error) {
    return reply.code(409).send({ error: "artifact_purge_failed", reason: error instanceof Error ? error.message : "unknown" });
  }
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
  const decision = (request.body as { decision?: string; reason?: string } | undefined)?.decision;
  if (decision !== "approve" && decision !== "reject") return reply.code(400).send({ error: "decision must be approve or reject" });
  const release = releaseStore.get(approvalRequest.release_id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  if (decision === "reject") {
    const updatedRequest = { ...approvalRequest, status: "rejected" as const, decided_by: actor.user_id, decision_reason: (request.body as { reason?: string })?.reason, decided_at: new Date().toISOString() };
    if (persistencePool) await updateApprovalRequest(persistencePool, updatedRequest);
    approvalStore.set(updatedRequest.id, updatedRequest);
    await recordAudit(actor.user_id, "approval_rejected", "approval_request", updatedRequest.id, { release_id: release.id, reason: updatedRequest.decision_reason ?? null });
    return { approval_request: updatedRequest, release };
  }
  const transition = authorizeReleaseAction({ action: approvalRequest.kind, release, actor });
  if (!transition.ok || "requires_approval" in transition) return reply.code(409).send({ error: transition.ok ? "invalid_state_transition" : transition.code });
  const updatedRequest = { ...approvalRequest, status: "approved" as const, decided_by: actor.user_id, decision_reason: (request.body as { reason?: string })?.reason, decided_at: new Date().toISOString() };
  if (persistencePool) await updateApprovalRequest(persistencePool, updatedRequest);
  approvalStore.set(updatedRequest.id, updatedRequest);
  if (transition.next_status === "archived" && ![...archiveStore.values()].some((archive) => archive.release_id === release.id)) {
    const archive: TranslationReleaseArchive = {
      id: `archive-${randomUUID()}`,
      release_id: release.id,
      snapshot: { ...release },
      archived_by: actor.user_id,
      reason: updatedRequest.decision_reason,
      archived_at: new Date().toISOString(),
    };
    if (persistencePool) await insertReleaseArchive(persistencePool, archive);
    archiveStore.set(archive.id, archive);
  }
  const updatedRelease = await setReleaseStatus(release, transition.next_status);
  await recordAudit(actor.user_id, "approval_approved", "approval_request", updatedRequest.id, { release_id: release.id, status: updatedRelease.status });
  return { approval_request: updatedRequest, release: updatedRelease };
});
app.get("/games/:id/sources", async (request, reply) => {
  const gameId = (request.params as { id: string }).id;
  if (!catalogStore.games.has(gameId)) return reply.code(404).send({ error: "game not found" });
  return { game_id: gameId, sources: [...supportStore.sources.values()].filter((source) => source.game_id === gameId && source.status === "approved") };
});
app.post("/games/:id/sources", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const gameId = (request.params as { id: string }).id;
  if (!catalogStore.games.has(gameId)) return reply.code(404).send({ error: "game not found" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const isPublisher = auth.user.roles.includes("publisher");
  if (!isAdmin && (!isPublisher || !hasActiveTitleScope(auth.user, gameId, "publisher"))) {
    return reply.code(403).send({ error: "title_scope_denied" });
  }
  const body = (request.body ?? {}) as Partial<{ type: string; display_name: string; url: string; description: string }>;
  if (!body.type || !gameSourceTypes.includes(body.type as (typeof gameSourceTypes)[number]) || !body.display_name || !body.url) {
    return reply.code(400).send({ error: "type, display_name and url are required" });
  }
  if (!validateSourceUrl(body.url)) return reply.code(400).send({ error: "source_url_must_be_https" });
  const source = createSource({
    game_id: gameId,
    type: body.type as (typeof gameSourceTypes)[number],
    display_name: body.display_name,
    url: body.url,
    description: body.description,
    added_by: auth.user.id,
    status: isAdmin ? "approved" : "pending",
  });
  if (persistencePool) await insertSource(persistencePool, source);
  supportStore.sources.set(source.id, source);
  return reply.code(201).send({ source });
});
app.patch("/sources/:id/status", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.includes("admin") && !auth.user.roles.includes("super_admin")) return reply.code(403).send({ error: "approval_role_required" });
  const status = (request.body as { status?: string } | undefined)?.status;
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
  const body = (request.body ?? {}) as Partial<{
    game_id: string;
    game_version: string;
    release_id: string;
    title: string;
    description: string;
    original_text: string;
    translated_text: string;
    translation_key: string;
    diagnostic_consent: boolean;
  }>;
  if (!body.game_id || !body.game_version || !body.title || !body.description) {
    return reply.code(400).send({ error: "game_id, game_version, title and description are required" });
  }
  const game = catalogStore.games.get(body.game_id);
  if (!game) return reply.code(404).send({ error: "game not found" });
  if (!findEngineAdapter(game.engine, game.adapter_id)) return reply.code(409).send({ error: "engine_adapter_unavailable" });
  const selection = await resolveReleaseForRequest(body.game_id, body.game_version, undefined, auth.user.subscription_tier);
  if (body.release_id && (!selection || selection.release?.id !== body.release_id)) return reply.code(400).send({ error: "release_version_mismatch" });
  const report = createBugReport({
    game_id: body.game_id,
    game_version: body.game_version,
    release_id: body.release_id,
    reporter_user_id: auth.user.id,
    title: body.title.trim(),
    description: body.description.trim(),
    original_text: body.original_text?.trim(),
    translated_text: body.translated_text?.trim(),
    translation_key: body.translation_key?.trim(),
    diagnostic_consent: body.diagnostic_consent === true,
  });
  const notifications = routeBugReportNotifications(report, staffAssignments());
  if (persistencePool) {
    await insertBugReportWithNotifications(persistencePool, report, notifications);
    await processNotificationOutbox(persistencePool);
  }
  supportStore.bugReports.set(report.id, report);
  addNotifications(supportStore, notifications);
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
  const query = request.query as { space?: string };
  if (query.space && !chatSpaces.includes(query.space as (typeof chatSpaces)[number])) return reply.code(400).send({ error: "invalid_chat_space" });
  const visibleSpaces = query.space ? [query.space as (typeof chatSpaces)[number]] : visibleChatSpaces(actor);
  const threads = [...supportStore.chatThreads.values()].filter((thread) => visibleSpaces.includes(thread.space) && chatPermissions(actor, thread.space, thread).can_read);
  return { threads };
});
app.post("/chat/threads", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const body = (request.body ?? {}) as Partial<{ space: string; visibility: string; game_id: string }>;
  if (!body.space || !chatSpaces.includes(body.space as (typeof chatSpaces)[number]) || (body.visibility !== "public" && body.visibility !== "private")) return reply.code(400).send({ error: "space and visibility are required" });
  if (body.game_id && !catalogStore.games.has(body.game_id)) return reply.code(404).send({ error: "game not found" });
  const thread: ChatThread = { id: `thread-${randomUUID()}`, space: body.space as ChatThread["space"], visibility: body.visibility as ChatThread["visibility"], owner_user_id: auth.user.id, game_id: body.game_id };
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
  const body = (request.body ?? {}) as Partial<{ body: string }>;
  if (!body.body?.trim()) return reply.code(400).send({ error: "message_body_is_required" });
  const message: ChatMessage = { id: `message-${randomUUID()}`, thread_id: thread.id, author_user_id: auth.user.id, body: body.body.trim(), created_at: new Date().toISOString() };
  if (persistencePool) await insertChatMessage(persistencePool, message);
  const existing = supportStore.chatMessages.get(thread.id) ?? [];
  supportStore.chatMessages.set(thread.id, [...existing, message]);
  return reply.code(201).send({ message });
});
app.get("/games/:id", async (request) => ({
  game: catalogForTierFromStore("vip", catalogStore)
    .map((game) => ({ ...game, adapter_available: Boolean(findEngineAdapter(game.engine, game.adapter_id)) }))
    .find((game) => game.id === (request.params as { id: string }).id) ?? null,
}));
app.post("/launch-sessions", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });

  const body = (request.body ?? {}) as Partial<{
    game_id: string;
    game_version: string;
    fingerprint: string;
    device_id: string;
    installation_id: string;
    launcher_version: string;
    adapter_id: string;
    adapter_version: string;
  }>;
  if (!body.game_id || !body.game_version || !body.device_id) {
    return reply.code(400).send({ error: "game_id, game_version and device_id are required" });
  }
  if (body.device_id !== auth.device.id) return reply.code(403).send({ error: "device_binding_denied" });
  const launchGame = catalogStore.games.get(body.game_id);
  if (!launchGame) return reply.code(404).send({ error: "game not found" });
  const adapter = findEngineAdapter(launchGame.engine, launchGame.adapter_id);
  if (!adapter) return reply.code(409).send({ error: "engine_adapter_unavailable" });
  const identityErrors = validateGameIdentityRules(launchGame.identity_rules);
  if (identityErrors.length) return reply.code(409).send({ error: "game_identity_rules_required", details: identityErrors });
  const compatibility = negotiateAdapterCompatibility({
    adapter,
    launcher_version: body.launcher_version,
    adapter_id: body.adapter_id,
    adapter_version: body.adapter_version,
    requireMetadata: process.env.NODE_ENV === "production",
  });
  if (!compatibility.ok) {
    return reply.code(409).send({
      error: compatibility.error,
      ...(compatibility.required_adapter_version ? { required_adapter_version: compatibility.required_adapter_version } : {}),
      ...(compatibility.min_launcher_version ? { min_launcher_version: compatibility.min_launcher_version } : {}),
    });
  }
  const installation = body.installation_id
    ? (persistencePool
      ? (await loadInstallations(persistencePool, auth.user.id, auth.device.id)).find((candidate) => candidate.id === body.installation_id)
      : installationStore.get(body.installation_id))
    : undefined;
  if (body.installation_id && (!installation || installation.game_id !== body.game_id || installation.status !== "active")) return reply.code(409).send({ error: "installation_invalid" });
  if (installation && (
    normalizeGameVersion(installation.detected_version) !== normalizeGameVersion(body.game_version)
    || !body.fingerprint
    || installation.fingerprint !== body.fingerprint
  )) return reply.code(409).send({ error: "installation_verification_mismatch" });

  const selection = await resolveReleaseForRequest(body.game_id, body.game_version, body.fingerprint, auth.user.subscription_tier);
  if (!selection) return reply.code(404).send({ error: "game not found" });
  if (!selection.release) return reply.code(409).send({ error: "translation_unavailable", reason: selection.reason });
  const grant = createLaunchSession(authStore, {
    user_id: auth.user.id,
    device_id: auth.device.id,
    game_id: body.game_id,
    game_version: body.game_version,
    release_id: selection.release.id,
    installation_id: installation?.id,
  });
  if (persistencePool) {
    const providerTokenHash = authStore.providerTokenHashes.get(grant.session.id);
    if (!providerTokenHash) return reply.code(500).send({ error: "launch_session_persistence_failed" });
    try {
      await insertLaunchSession(persistencePool, grant.session, providerTokenHash);
    } catch (error) {
      authStore.launchSessions.delete(grant.session.id);
      authStore.providerTokenHashes.delete(grant.session.id);
      throw error;
    }
  }
  await recordLaunchJournal(grant.session.id, auth.user.id, "session_created", { game_id: body.game_id, game_version: body.game_version });
  await recordLaunchJournal(grant.session.id, auth.user.id, "entitlement_verified", { release_id: selection.release.id });
  return reply.code(201).send({
    session: grant.session,
    release: selection.release,
    identity_rules: launchGame.identity_rules,
    online_check: { required: true, verified: true },
  });
});
app.post("/launch-sessions/:id/events", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const sessionId = (request.params as { id: string }).id;
  const session = authStore.launchSessions.get(sessionId);
  if (!session || session.user_id !== auth.user.id || session.device_id !== auth.device.id) return reply.code(404).send({ error: "launch_session_not_found" });
  const body = (request.body ?? {}) as { stage?: string; details?: Record<string, unknown> };
  const stage = body.stage as import("@lumatl/shared-types").LaunchJournalStage;
  if (!["provider_started", "game_started", "heartbeat", "game_exited", "failed"].includes(stage)) return reply.code(400).send({ error: "invalid_launch_event" });
  if (session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return reply.code(409).send({ error: "launch_session_expired" });
  await recordLaunchJournal(session.id, auth.user.id, stage, body.details ?? {});
  if (stage === "game_exited" || stage === "failed") {
    const closed = closeLaunchSession(authStore, session.id, auth.user.id);
    if (closed && persistencePool) {
      const updated = authStore.launchSessions.get(session.id);
      if (updated) await updateLaunchSession(persistencePool, updated);
    }
    if (closed) await recordLaunchJournal(session.id, auth.user.id, "session_closed", { closed_by: stage });
  }
  return { ok: true };
});
app.post("/launch-sessions/:id/provider-grant", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const sessionId = (request.params as { id: string }).id;
  const session = authStore.launchSessions.get(sessionId);
  if (!session || session.user_id !== auth.user.id || session.device_id !== auth.device.id) return reply.code(404).send({ error: "launch_session_not_found" });
  if (session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return reply.code(409).send({ error: "launch_session_expired" });
  const release = releaseStore.get(session.release_id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const providerArtifact = await createProviderArtifact(release.package_id, artifactRepository);
  if (!providerArtifact) return reply.code(503).send({ error: "translation_artifact_unavailable" });
  if (persistencePool) {
    const claimed = await claimLaunchArtifact(persistencePool, session.id, new Date().toISOString());
    if (!claimed) return reply.code(409).send({ error: "provider_artifact_already_issued" });
  } else if (providerArtifactIssued.has(session.id)) {
    return reply.code(409).send({ error: "provider_artifact_already_issued" });
  } else {
    providerArtifactIssued.add(session.id);
  }
  await recordLaunchJournal(session.id, auth.user.id, "artifact_claimed", { release_id: release.id });
  const providerSessionToken = rotateProviderSessionToken(authStore, session.id);
  if (!providerSessionToken) return reply.code(409).send({ error: "launch_session_expired" });
  if (persistencePool) await updateProviderTokenHash(persistencePool, session.id, hashOpaqueToken(providerSessionToken));
  return { provider_session_token: providerSessionToken, provider_artifact: providerArtifact };
});
app.post("/launch-sessions/:id/close", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const closed = closeLaunchSession(authStore, (request.params as { id: string }).id, auth.user.id);
  if (!closed) return reply.code(404).send({ error: "launch_session_not_found" });
  if (persistencePool) {
    const session = authStore.launchSessions.get((request.params as { id: string }).id);
    if (session) await updateLaunchSession(persistencePool, session);
  }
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
    void reconcileSubscriptionAccess().catch((error) => app.log.error({ error }, "subscription reconciliation failed"));
  }, intervalMs);
  subscriptionReconcileTimer.unref?.();
  app.addHook("onClose", async () => {
    if (subscriptionReconcileTimer) clearInterval(subscriptionReconcileTimer);
  });
  const outboxIntervalMs = Number(process.env.LUMATL_NOTIFICATION_OUTBOX_INTERVAL_MS ?? 30_000);
  if (persistencePool) {
    notificationOutboxTimer = setInterval(() => {
      void processNotificationOutbox(persistencePool).catch((error) => app.log.error({ error }, "notification outbox processing failed"));
    }, outboxIntervalMs);
    notificationOutboxTimer.unref?.();
    app.addHook("onClose", async () => {
      if (notificationOutboxTimer) clearInterval(notificationOutboxTimer);
    });
  }
  const housekeepingIntervalMs = positiveEnvNumber(process.env, "LUMATL_HOUSEKEEPING_INTERVAL_MS", 15 * 60 * 1000);
  void runHousekeeping().catch((error) => app.log.error({ error }, "API housekeeping failed"));
  housekeepingTimer = setInterval(() => {
    void runHousekeeping().catch((error) => app.log.error({ error }, "API housekeeping failed"));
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
