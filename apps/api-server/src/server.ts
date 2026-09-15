import Fastify from "fastify";
import cors from "@fastify/cors";
import { randomUUID } from "node:crypto";
import { catalogForTier, demoCategories, demoGames, demoStaffAssignments, demoTranslationReleases, resolveGameRelease, resolveGameReleaseFromReleases } from "./domain.js";
import {
  authenticateAccessToken,
  closeLaunchSession,
  createAuthStore,
  createLaunchSession,
  hashOpaqueToken,
  login,
  refreshAccessToken,
} from "./auth.js";
import { addBugReport, addNotifications, addSource, createSupportStore, setSourceStatus, validateSourceUrl } from "./support.js";
import {
  authorizeReleaseAction,
  canDecideApprovalRequest,
  chatSpaces,
  chatPermissions,
  gameSourceStatuses,
  gameSourceTypes,
  releaseStatuses,
  routeBugReportNotifications,
  subscriptionTiers,
  visibleChatSpaces,
  type ApprovalRequestKind,
  type ChatMessage,
  type ChatThread,
  type ReleaseApprovalRequest,
  type ReleaseWorkflowAction,
  type ReleaseWorkflowActor,
  type ReleaseCompatibility,
  type TranslationRelease,
} from "@lumatl/shared-types";
import { createPostgresPool } from "./db/client.js";
import { apiMigrations } from "./db/migrations.js";
import { applyMigrations } from "./db/runner.js";
import { insertLaunchSession, insertRefreshToken, loadAuthStore, updateLaunchSession, upsertDevice } from "./db/auth-repository.js";
import { insertAuditEvent } from "./db/audit-repository.js";
import { insertBugReport, insertChatMessage, insertChatThread, insertNotification, insertSource, loadSupportStore, updateSourceStatus } from "./db/support-repository.js";
import {
  insertApprovalRequest,
  insertRelease,
  loadAllReleases,
  loadApprovalRequests,
  loadPublishedReleases,
  updateApprovalRequest,
  updateReleaseStatus,
} from "./db/release-repository.js";
import { createProviderArtifact } from "./translation-artifacts.js";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });
const authStore = createAuthStore();
const supportStore = createSupportStore();
const releaseStore = new Map<string, TranslationRelease>(demoTranslationReleases.map((release) => [release.id, { ...release }]));
const approvalStore = new Map<string, ReleaseApprovalRequest>();
const providerArtifactIssued = new Set<string>();
const authSecret = process.env.LUMATL_AUTH_SECRET ?? "lumatl-development-secret-change-me";
const persistencePool = process.env.DATABASE_URL && process.env.NODE_ENV !== "test" ? createPostgresPool() : null;
if (persistencePool) await applyMigrations(persistencePool, apiMigrations);
if (persistencePool) {
  await loadAuthStore(persistencePool, authStore);
  await loadSupportStore(persistencePool, supportStore);
  releaseStore.clear();
  for (const release of await loadAllReleases(persistencePool)) releaseStore.set(release.id, release);
  for (const approvalRequest of await loadApprovalRequests(persistencePool)) approvalStore.set(approvalRequest.id, approvalRequest);
}

function bearerToken(request: { headers: Record<string, string | string[] | undefined> }): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

function authenticatedRequest(request: { headers: Record<string, string | string[] | undefined> }) {
  const token = bearerToken(request);
  return token ? authenticateAccessToken(authStore, token, authSecret) : null;
}

function actorFor(auth: NonNullable<ReturnType<typeof authenticatedRequest>>): ReleaseWorkflowActor {
  return { user_id: auth.user.id, roles: auth.user.roles, assigned_game_ids: auth.user.assigned_game_ids };
}

function releaseStatusCode(code: string): number {
  return ["title_scope_denied", "approval_role_required", "self_approval_denied", "not_allowed"].includes(code) ? 403 : 409;
}

async function setReleaseStatus(release: TranslationRelease, status: TranslationRelease["status"]): Promise<TranslationRelease> {
  const updated = { ...release, status };
  if (status === "published" && !updated.published_at) updated.published_at = new Date().toISOString();
  releaseStore.set(release.id, updated);
  if (persistencePool) await updateReleaseStatus(persistencePool, updated);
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
  approvalStore.set(request.id, request);
  if (persistencePool) await insertApprovalRequest(persistencePool, request);
  return request;
}

async function resolveReleaseForRequest(gameId: string, gameVersion: string, fingerprint: string | undefined, tier: Parameters<typeof resolveGameRelease>[3]) {
  if (persistencePool) {
    const releases = await loadPublishedReleases(persistencePool, gameId);
    return resolveGameReleaseFromReleases(gameId, gameVersion, fingerprint, tier, releases);
  }
  return resolveGameRelease(gameId, gameVersion, fingerprint, tier);
}

async function recordAudit(actorId: string, eventType: string, targetType: string, targetId: string, details: Record<string, unknown>): Promise<void> {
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

app.get("/health", async () => ({ ok: true, service: "lumatl-api" }));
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
app.get("/me", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  return { ...auth.user, device: auth.device };
});
app.get("/catalog", async () => ({ games: catalogForTier("vip") }));
app.get("/catalog/taxonomy", async () => ({
  categories: demoCategories.filter((category) => category.active).sort((left, right) => left.sort_order - right.sort_order),
  filters: {
    tiers: ["free", "vip", "premium"],
    genres: [...new Set(demoGames.flatMap((game) => game.genres))].sort(),
  },
}));
app.get("/games/:id/translation", async (request, reply) => {
  const { id } = request.params as { id: string };
  const { version, fingerprint } = request.query as { version?: string; fingerprint?: string };
  if (!version?.trim()) return reply.code(400).send({ error: "game version is required" });
  if (!demoGames.some((game) => game.id === id)) return reply.code(404).send({ error: "game not found" });

  return {
    game_id: id,
    game_version: version,
    selection: await resolveReleaseForRequest(id, version, fingerprint, "vip"),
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
  if (!demoGames.some((game) => game.id === gameId)) return reply.code(404).send({ error: "game not found" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const isPublisher = auth.user.roles.includes("publisher");
  if (!isAdmin && (!isPublisher || !auth.user.assigned_game_ids.includes(gameId))) return reply.code(403).send({ error: "title_scope_denied" });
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
    engine: "renpy",
    compatibility,
    translation_version: body.translation_version.trim(),
    package_id: body.package_id.trim(),
    tier: body.tier as TranslationRelease["tier"],
    status: "uploaded",
    published_at: null,
    release_sequence: releaseSequence,
    created_by: auth.user.id,
  };
  releaseStore.set(release.id, release);
  if (persistencePool) await insertRelease(persistencePool, release);
  await recordAudit(auth.user.id, "release_uploaded", "translation_release", release.id, { game_id: gameId, package_id: release.package_id });
  return reply.code(201).send({ release });
});
app.post("/releases/:id/actions", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const release = releaseStore.get((request.params as { id: string }).id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const action = (request.body as { action?: string } | undefined)?.action as ReleaseWorkflowAction | undefined;
  if (!action || !releaseStatuses.includes(release.status)) return reply.code(400).send({ error: "valid action is required" });
  const decision = authorizeReleaseAction({ action, release, actor: actorFor(auth) });
  if (!decision.ok) return reply.code(releaseStatusCode(decision.code)).send({ error: decision.code });
  if ("requires_approval" in decision) {
    const approvalRequest = await createApprovalRequest(release, decision.request_kind, actorFor(auth));
    await recordAudit(auth.user.id, "approval_requested", "approval_request", approvalRequest.id, { release_id: release.id, action });
    return reply.code(202).send({ approval_request: approvalRequest, release });
  }
  const updatedRelease = await setReleaseStatus(release, decision.next_status);
  await recordAudit(auth.user.id, "release_state_changed", "translation_release", release.id, { action, status: updatedRelease.status });
  return { release: updatedRelease };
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
    approvalStore.set(updatedRequest.id, updatedRequest);
    if (persistencePool) await updateApprovalRequest(persistencePool, updatedRequest);
    await recordAudit(actor.user_id, "approval_rejected", "approval_request", updatedRequest.id, { release_id: release.id, reason: updatedRequest.decision_reason ?? null });
    return { approval_request: updatedRequest, release };
  }
  const transition = authorizeReleaseAction({ action: approvalRequest.kind, release, actor });
  if (!transition.ok || "requires_approval" in transition) return reply.code(409).send({ error: transition.ok ? "invalid_state_transition" : transition.code });
  const updatedRequest = { ...approvalRequest, status: "approved" as const, decided_by: actor.user_id, decision_reason: (request.body as { reason?: string })?.reason, decided_at: new Date().toISOString() };
  approvalStore.set(updatedRequest.id, updatedRequest);
  if (persistencePool) await updateApprovalRequest(persistencePool, updatedRequest);
  const updatedRelease = await setReleaseStatus(release, transition.next_status);
  await recordAudit(actor.user_id, "approval_approved", "approval_request", updatedRequest.id, { release_id: release.id, status: updatedRelease.status });
  return { approval_request: updatedRequest, release: updatedRelease };
});
app.get("/games/:id/sources", async (request, reply) => {
  const gameId = (request.params as { id: string }).id;
  if (!demoGames.some((game) => game.id === gameId)) return reply.code(404).send({ error: "game not found" });
  return { game_id: gameId, sources: [...supportStore.sources.values()].filter((source) => source.game_id === gameId && source.status === "approved") };
});
app.post("/games/:id/sources", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const gameId = (request.params as { id: string }).id;
  if (!demoGames.some((game) => game.id === gameId)) return reply.code(404).send({ error: "game not found" });
  const isAdmin = auth.user.roles.includes("admin") || auth.user.roles.includes("super_admin");
  const isPublisher = auth.user.roles.includes("publisher");
  if (!isAdmin && (!isPublisher || !auth.user.assigned_game_ids.includes(gameId))) {
    return reply.code(403).send({ error: "title_scope_denied" });
  }
  const body = (request.body ?? {}) as Partial<{ type: string; display_name: string; url: string; description: string }>;
  if (!body.type || !gameSourceTypes.includes(body.type as (typeof gameSourceTypes)[number]) || !body.display_name || !body.url) {
    return reply.code(400).send({ error: "type, display_name and url are required" });
  }
  if (!validateSourceUrl(body.url)) return reply.code(400).send({ error: "source_url_must_be_https" });
  const source = addSource(supportStore, {
    game_id: gameId,
    type: body.type as (typeof gameSourceTypes)[number],
    display_name: body.display_name,
    url: body.url,
    description: body.description,
    added_by: auth.user.id,
    status: isAdmin ? "approved" : "pending",
  });
  if (persistencePool) await insertSource(persistencePool, source);
  return reply.code(201).send({ source });
});
app.patch("/sources/:id/status", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  if (!auth.user.roles.includes("admin") && !auth.user.roles.includes("super_admin")) return reply.code(403).send({ error: "approval_role_required" });
  const status = (request.body as { status?: string } | undefined)?.status;
  if (!status || !gameSourceStatuses.includes(status as (typeof gameSourceStatuses)[number])) return reply.code(400).send({ error: "invalid_source_status" });
  const source = setSourceStatus(supportStore, (request.params as { id: string }).id, status as (typeof gameSourceStatuses)[number]);
  if (!source) return reply.code(404).send({ error: "source_not_found" });
  if (persistencePool) await updateSourceStatus(persistencePool, source);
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
  if (!demoGames.some((game) => game.id === body.game_id)) return reply.code(404).send({ error: "game not found" });
  const selection = await resolveReleaseForRequest(body.game_id, body.game_version, undefined, auth.user.subscription_tier);
  if (body.release_id && (!selection || selection.release?.id !== body.release_id)) return reply.code(400).send({ error: "release_version_mismatch" });
  const report = addBugReport(supportStore, {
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
  const notifications = routeBugReportNotifications(report, demoStaffAssignments);
  addNotifications(supportStore, notifications);
  if (persistencePool) {
    await insertBugReport(persistencePool, report);
    for (const notification of notifications) await insertNotification(persistencePool, notification);
  }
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
  const actor = { user_id: auth.user.id, roles: auth.user.roles, assigned_game_ids: auth.user.assigned_game_ids };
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
  if (body.game_id && !demoGames.some((game) => game.id === body.game_id)) return reply.code(404).send({ error: "game not found" });
  const thread: ChatThread = { id: `thread-${randomUUID()}`, space: body.space as ChatThread["space"], visibility: body.visibility as ChatThread["visibility"], owner_user_id: auth.user.id, game_id: body.game_id };
  if (!chatPermissions(actorFor(auth), thread.space, thread).can_write) return reply.code(403).send({ error: "chat_write_denied" });
  supportStore.chatThreads.set(thread.id, thread);
  if (persistencePool) await insertChatThread(persistencePool, thread);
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
  const existing = supportStore.chatMessages.get(thread.id) ?? [];
  supportStore.chatMessages.set(thread.id, [...existing, message]);
  if (persistencePool) await insertChatMessage(persistencePool, message);
  return reply.code(201).send({ message });
});
app.get("/games/:id", async (request) => ({ game: catalogForTier("vip").find((game) => game.id === (request.params as { id: string }).id) ?? null }));
app.get("/updates/loader", async () => ({ version: "0.1.0", download_url: null }));
app.post("/launch-sessions", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });

  const body = (request.body ?? {}) as Partial<{ game_id: string; game_version: string; fingerprint: string; device_id: string }>;
  if (!body.game_id || !body.game_version || !body.device_id) {
    return reply.code(400).send({ error: "game_id, game_version and device_id are required" });
  }
  if (body.device_id !== auth.device.id) return reply.code(403).send({ error: "device_binding_denied" });
  if (!demoGames.some((game) => game.id === body.game_id)) return reply.code(404).send({ error: "game not found" });

  const selection = await resolveReleaseForRequest(body.game_id, body.game_version, body.fingerprint, auth.user.subscription_tier);
  if (!selection) return reply.code(404).send({ error: "game not found" });
  if (!selection.release) return reply.code(409).send({ error: "translation_unavailable", reason: selection.reason });
  const grant = createLaunchSession(authStore, {
    user_id: auth.user.id,
    device_id: auth.device.id,
    game_id: body.game_id,
    game_version: body.game_version,
    release_id: selection.release.id,
  });
  if (persistencePool) {
    const providerTokenHash = authStore.providerTokenHashes.get(grant.session.id);
    if (!providerTokenHash) return reply.code(500).send({ error: "launch_session_persistence_failed" });
    await insertLaunchSession(persistencePool, grant.session, providerTokenHash);
  }
  return reply.code(201).send({
    session: grant.session,
    provider_session_token: grant.provider_session_token,
    release: selection.release,
    online_check: { required: true, verified: true },
  });
});
app.post("/launch-sessions/:id/artifact", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const sessionId = (request.params as { id: string }).id;
  const session = authStore.launchSessions.get(sessionId);
  if (!session || session.user_id !== auth.user.id || session.device_id !== auth.device.id) return reply.code(404).send({ error: "launch_session_not_found" });
  if (session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return reply.code(409).send({ error: "launch_session_expired" });
  if (providerArtifactIssued.has(session.id)) return reply.code(409).send({ error: "provider_artifact_already_issued" });
  const release = releaseStore.get(session.release_id);
  if (!release) return reply.code(404).send({ error: "release_not_found" });
  const providerArtifact = createProviderArtifact(release.package_id);
  if (!providerArtifact) return reply.code(503).send({ error: "translation_artifact_unavailable" });
  providerArtifactIssued.add(session.id);
  return { provider_artifact: providerArtifact };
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
  await app.listen({ port: Number(process.env.PORT ?? 4317), host: "127.0.0.1" });
}

export { app };
