import Fastify from "fastify";
import cors from "@fastify/cors";
import { catalogForTier } from "./domain.js";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, service: "lumatl-api" }));
app.post("/auth/login", async (request) => ({ access_token: "demo-access-token", refresh_token: "demo-refresh-token", user: { email: (request.body as { email?: string })?.email ?? "demo@lumatl.local", subscription_tier: "vip", subscription_status: "active" } }));
app.post("/auth/refresh", async () => ({ access_token: "demo-access-token" }));
app.get("/me", async () => ({ email: "demo@lumatl.local", subscription_tier: "vip", subscription_status: "active" }));
app.get("/catalog", async () => ({ games: catalogForTier("vip") }));
app.get("/games/:id", async (request) => ({ game: catalogForTier("vip").find((game) => game.id === (request.params as { id: string }).id) ?? null }));
app.get("/updates/loader", async () => ({ version: "0.1.0", download_url: null }));

if (process.env.NODE_ENV !== "test") {
  await app.listen({ port: Number(process.env.PORT ?? 4317), host: "127.0.0.1" });
}

export { app };
