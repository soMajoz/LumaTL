import Fastify from "fastify";
import cors from "@fastify/cors";
import { catalogForTier, resolveGameRelease, demoGames } from "./domain.js";
import {
  authenticateAccessToken,
  closeLaunchSession,
  createAuthStore,
  createLaunchSession,
  login,
  refreshAccessToken,
} from "./auth.js";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });
const authStore = createAuthStore();
const authSecret = process.env.LUMATL_AUTH_SECRET ?? "lumatl-development-secret-change-me";

function bearerToken(request: { headers: Record<string, string | string[] | undefined> }): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

function authenticatedRequest(request: { headers: Record<string, string | string[] | undefined> }) {
  const token = bearerToken(request);
  return token ? authenticateAccessToken(authStore, token, authSecret) : null;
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
app.get("/games/:id/translation", async (request, reply) => {
  const { id } = request.params as { id: string };
  const { version, fingerprint } = request.query as { version?: string; fingerprint?: string };
  if (!version?.trim()) return reply.code(400).send({ error: "game version is required" });
  if (!demoGames.some((game) => game.id === id)) return reply.code(404).send({ error: "game not found" });

  return {
    game_id: id,
    game_version: version,
    selection: resolveGameRelease(id, version, fingerprint, "vip"),
  };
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

  const selection = resolveGameRelease(body.game_id, body.game_version, body.fingerprint, auth.user.subscription_tier);
  if (!selection) return reply.code(404).send({ error: "game not found" });
  if (!selection.release) return reply.code(409).send({ error: "translation_unavailable", reason: selection.reason });

  const session = createLaunchSession(authStore, {
    user_id: auth.user.id,
    device_id: auth.device.id,
    game_id: body.game_id,
    game_version: body.game_version,
    release_id: selection.release.id,
  });
  return reply.code(201).send({
    session,
    release: selection.release,
    online_check: { required: true, verified: true },
  });
});
app.post("/launch-sessions/:id/close", async (request, reply) => {
  const auth = authenticatedRequest(request);
  if (!auth) return reply.code(401).send({ error: "authentication_required" });
  const closed = closeLaunchSession(authStore, (request.params as { id: string }).id, auth.user.id);
  if (!closed) return reply.code(404).send({ error: "launch_session_not_found" });
  return { ok: true };
});

if (process.env.NODE_ENV !== "test") {
  await app.listen({ port: Number(process.env.PORT ?? 4317), host: "127.0.0.1" });
}

export { app };
