import { afterAll, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { app } from "../apps/api-server/src/server";
import { resolveGameRelease } from "../apps/api-server/src/domain";
import { signLoaderUpdateManifest } from "../tools/package-builder/src/index";

afterAll(async () => {
  await app.close();
});

describe("demo API release selection", () => {
  it("exposes separate liveness and readiness probes", async () => {
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ ok: true, service: "lumatl-api" });

    const ready = await app.inject({ method: "GET", url: "/ready" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ ok: true, service: "lumatl-api" });
  });

  it("exposes correlation ids and development metrics", async () => {
    const response = await app.inject({ method: "GET", url: "/metrics" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toEqual(expect.any(String));
    expect(response.body).toContain("lumatl_http_requests_total");
  });

  it("accepts the standard bearer credential used by Prometheus scrape jobs", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/metrics",
      headers: { authorization: "Bearer development-metrics-token" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("lumatl_process_uptime_seconds");
  });

  it("resolves the latest published release for version 3", () => {
    const result = resolveGameRelease("game-aurora", "3", undefined, "vip");

    expect(result?.release?.id).toBe("aurora-v3-latest");
    expect(result?.reason).toBe("selected");
  });

  it("returns no compatible release for an uncovered game version", () => {
    expect(resolveGameRelease("game-aurora", "2", undefined, "vip")).toEqual({
      release: null,
      reason: "no_compatible_release",
    });
  });

  it("returns only a release entitled to the requesting account through HTTP", async () => {
    const guestResponse = await app.inject({
      method: "GET",
      url: "/games/game-aurora/translation?version=3",
    });

    expect(guestResponse.statusCode).toBe(200);
    expect(guestResponse.json()).toMatchObject({
      game_id: "game-aurora",
      game_version: "3",
      selection: {
        reason: "no_entitled_release",
        release: null,
      },
    });

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "demo@lumatl.local",
        password: "demo-password",
        device_name: "Release selection QA",
        device_fingerprint: "release-selection-qa-device",
      },
    });
    expect(login.statusCode).toBe(200);

    const vipResponse = await app.inject({
      method: "GET",
      url: "/games/game-aurora/translation?version=3",
      headers: { authorization: `Bearer ${login.json().access_token}` },
    });
    expect(vipResponse.statusCode).toBe(200);
    expect(vipResponse.json()).toMatchObject({
      game_id: "game-aurora",
      game_version: "3",
      selection: {
        reason: "selected",
        release: { id: "aurora-v3-latest" },
      },
    });
  });

  it("rejects a missing game version", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/games/game-aurora/translation",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "game version is required" });
  });

  it("returns not found for an unknown game", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/games/unknown/translation?version=3",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "game not found" });
  });
});

describe("runtime adapter catalog", () => {
  it("exposes signed adapter metadata without allowing arbitrary runtime instructions", async () => {
    const response = await app.inject({ method: "GET", url: "/runtime/adapters" });
    expect(response.statusCode).toBe(200);
    expect(response.json().adapters).toEqual(expect.arrayContaining([
      expect.objectContaining({ adapter_id: "renpy-memory-provider", launch_strategy: "renpy_bootstrap_named_pipe" }),
    ]));
    expect(response.json().adapters[0]).not.toHaveProperty("script");
  });
});

describe("signed loader updates", () => {
  it("serves only a signature-verified update manifest", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const manifest = signLoaderUpdateManifest({
      channel: "stable",
      version: "0.2.0",
      min_supported_version: "0.1.0",
      download_url: "https://updates.example/lumatl-0.2.0.msi",
      sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    }, privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    process.env.LUMATL_LOADER_UPDATE_MANIFEST = JSON.stringify(manifest);
    process.env.LUMATL_LOADER_UPDATE_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
    const response = await app.inject({ method: "GET", url: "/updates/loader" });
    expect(response.statusCode).toBe(200);
    expect(response.json().update).toMatchObject({ version: "0.2.0" });
    process.env.LUMATL_LOADER_UPDATE_MANIFEST = JSON.stringify({ ...manifest, download_url: "https://evil.example/payload" });
    const tampered = await app.inject({ method: "GET", url: "/updates/loader" });
    expect(tampered.statusCode).toBe(503);
    delete process.env.LUMATL_LOADER_UPDATE_MANIFEST;
    delete process.env.LUMATL_LOADER_UPDATE_PUBLIC_KEY;
  });

  it("publishes site news and only signed launcher release notes in the public feed", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const manifest = signLoaderUpdateManifest({
      channel: "stable",
      version: "0.6.0",
      min_supported_version: "0.1.1",
      download_url: "https://updates.example/lumatl-0.6.0.msi",
      sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      published_at: "2026-10-29T16:10:00.000Z",
      release_summary: "Добавлены автообновление и лента релизов.",
      release_notes: ["Проверка запускается при старте.", "Установщик перезапускает Лаунчер."],
    }, privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    process.env.LUMATL_LOADER_UPDATE_MANIFEST = JSON.stringify(manifest);
    process.env.LUMATL_LOADER_UPDATE_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
    try {
      const response = await app.inject({ method: "GET", url: "/updates/news" });
      expect(response.statusCode).toBe(200);
      expect(response.json().updates).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: "website-0.2.6", product: "website", version: "0.2.6", summary: expect.any(String) }),
        expect.objectContaining({ id: "launcher-0.6.0", product: "launcher", version: "0.6.0", changes: manifest.release_notes }),
      ]));
    } finally {
      delete process.env.LUMATL_LOADER_UPDATE_MANIFEST;
      delete process.env.LUMATL_LOADER_UPDATE_PUBLIC_KEY;
    }
  });
});
