import Fastify from "fastify";
import cors from "@fastify/cors";
import { catalogForTier, resolveGameRelease, demoGames } from "./domain.js";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, service: "lumatl-api" }));
app.post("/auth/login", async (request) => ({ access_token: "demo-access-token", refresh_token: "demo-refresh-token", user: { email: (request.body as { email?: string })?.email ?? "demo@lumatl.local", subscription_tier: "vip", subscription_status: "active" } }));
app.post("/auth/refresh", async () => ({ access_token: "demo-access-token" }));
app.get("/me", async () => ({ email: "demo@lumatl.local", subscription_tier: "vip", subscription_status: "active" }));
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

if (process.env.NODE_ENV !== "test") {
  await app.listen({ port: Number(process.env.PORT ?? 4317), host: "127.0.0.1" });
}

export { app };
