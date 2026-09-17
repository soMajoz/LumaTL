import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";

describe("authenticated launch sessions", () => {
  afterAll(async () => {
    await app.close();
  });

  it("logs in and binds a device before creating a translated launch session", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "demo@lumatl.local",
        password: "demo-password",
        device_name: "QA desktop",
        device_fingerprint: "device-fingerprint-qa",
      },
    });

    expect(login.statusCode).toBe(200);
    const credentials = login.json() as { access_token: string; device: { id: string } };
    expect(credentials.access_token).toEqual(expect.any(String));
    expect(credentials.device.id).toEqual(expect.any(String));

    const browserRegistration = await app.inject({
      method: "POST",
      url: "/games/game-aurora/installations",
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: {
        device_id: credentials.device.id,
        path: "C:\\Games\\Aurora",
        executable_path: "C:\\Games\\Aurora\\Aurora.exe",
        detected_version: "3",
        fingerprint: "aurora-fingerprint",
      },
    });
    expect(browserRegistration.statusCode).toBe(403);
    expect(browserRegistration.json()).toEqual({ error: "native_verification_required" });

    const installation = await app.inject({
      method: "POST",
      url: "/games/game-aurora/installations",
      headers: { authorization: `Bearer ${credentials.access_token}`, "x-lumatl-native": "1" },
      payload: {
        device_id: credentials.device.id,
        path: "C:\\Games\\Aurora",
        executable_path: "C:\\Games\\Aurora\\Aurora.exe",
        detected_version: "3",
        fingerprint: "aurora-fingerprint",
      },
    });
    expect(installation.statusCode).toBe(201);

    const refreshed = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh_token: (login.json() as { refresh_token: string }).refresh_token },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json().access_token).toEqual(expect.any(String));

    const launch = await app.inject({
      method: "POST",
      url: "/launch-sessions",
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: {
        game_id: "game-aurora",
        game_version: "3",
        fingerprint: "aurora-fingerprint",
        device_id: credentials.device.id,
        installation_id: installation.json().installation.id,
      },
    });

    expect(launch.statusCode).toBe(201);
    expect(launch.json()).toMatchObject({
      session: { game_id: "game-aurora", release_id: "aurora-v3-latest", installation_id: installation.json().installation.id, status: "active" },
      online_check: { required: true, verified: true },
    });
    expect(launch.json().provider_session_token).toBeUndefined();
    expect(launch.json().session.provider_session_token).toBeUndefined();

    const launchIdentity = await app.inject({
      method: "GET",
      url: `/launch-sessions/${launch.json().session.id}/identity`,
      headers: { authorization: `Bearer ${credentials.access_token}`, "x-lumatl-native": "1" },
    });
    expect(launchIdentity.statusCode).toBe(200);
    expect(launchIdentity.json()).toMatchObject({
      game_id: "game-aurora",
      game_version: "3",
      identity_rules: { executable_names: ["Aurora.exe"], required_files: ["game/identity.marker"] },
    });

    const browserGrant = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/provider-grant`,
      headers: { authorization: `Bearer ${credentials.access_token}` },
    });
    expect(browserGrant.statusCode).toBe(403);
    expect(browserGrant.json()).toEqual({ error: "native_provider_required" });

    const artifact = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/provider-grant`,
      headers: { authorization: `Bearer ${credentials.access_token}`, "x-lumatl-native": "1" },
    });
    expect(artifact.statusCode).toBe(200);
    expect(artifact.json()).toMatchObject({
      provider_session_token: expect.stringMatching(/^provider_/),
      provider_artifact: {
      payload: { algorithm: "aes-256-gcm" },
      ciphertext_base64: expect.any(String),
      key_base64: expect.any(String),
      },
    });

    const providerHeartbeat = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/events`,
      headers: { "x-lumatl-provider-token": artifact.json().provider_session_token },
      payload: { stage: "heartbeat" },
    });
    expect(providerHeartbeat.statusCode).toBe(200);

    const replay = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/provider-grant`,
      headers: { authorization: `Bearer ${credentials.access_token}`, "x-lumatl-native": "1" },
    });
    expect(replay.statusCode).toBe(409);
    expect(replay.json()).toEqual({ error: "provider_artifact_already_issued" });

    const started = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/events`,
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: { stage: "game_started", details: { process_id: 1234 } },
    });
    expect(started.statusCode).toBe(200);
    const exited = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/events`,
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: { stage: "game_exited" },
    });
    expect(exited.statusCode).toBe(200);

    const staleProviderHeartbeat = await app.inject({
      method: "POST",
      url: `/launch-sessions/${launch.json().session.id}/events`,
      headers: { "x-lumatl-provider-token": artifact.json().provider_session_token },
      payload: { stage: "heartbeat" },
    });
    expect(staleProviderHeartbeat.statusCode).toBe(401);
  });

  it("does not create a session for an uncovered game version", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "demo@lumatl.local",
        password: "demo-password",
        device_name: "QA desktop 2",
        device_fingerprint: "device-fingerprint-qa-2",
      },
    });
    const credentials = login.json() as { access_token: string; device: { id: string } };

    const launch = await app.inject({
      method: "POST",
      url: "/launch-sessions",
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: { game_id: "game-aurora", game_version: "2", device_id: credentials.device.id },
    });

    expect(launch.statusCode).toBe(409);
    expect(launch.json()).toEqual({ error: "translation_unavailable", reason: "no_compatible_release" });
  });

  it("rejects an unauthenticated launch request", async () => {
    const launch = await app.inject({
      method: "POST",
      url: "/launch-sessions",
      payload: { game_id: "game-aurora", game_version: "3", device_id: "device-unknown" },
    });

    expect(launch.statusCode).toBe(401);
    expect(launch.json()).toEqual({ error: "authentication_required" });
  });

  it("revokes the current access session and refresh token on logout", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "demo@lumatl.local",
        password: "demo-password",
        device_name: "Logout QA",
        device_fingerprint: "device-fingerprint-logout",
      },
    });
    expect(login.statusCode).toBe(200);
    const credentials = login.json() as { access_token: string; refresh_token: string };

    const beforeLogout = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${credentials.access_token}` },
    });
    expect(beforeLogout.statusCode).toBe(200);

    const logout = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${credentials.access_token}` },
      payload: { refresh_token: credentials.refresh_token },
    });
    expect(logout.statusCode).toBe(200);
    expect(logout.json()).toEqual({ ok: true });

    const afterLogout = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${credentials.access_token}` },
    });
    expect(afterLogout.statusCode).toBe(401);

    const refreshed = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh_token: credentials.refresh_token },
    });
    expect(refreshed.statusCode).toBe(401);
    expect(refreshed.json()).toEqual({ error: "invalid_refresh_token" });
  });

  it("revokes a refresh token even when the access token has expired", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: "demo@lumatl.local",
        password: "demo-password",
        device_name: "Expired Logout QA",
        device_fingerprint: "device-fingerprint-expired-logout",
      },
    });
    expect(login.statusCode).toBe(200);
    const credentials = login.json() as { refresh_token: string };

    const logout = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: "Bearer expired.invalid.token" },
      payload: { refresh_token: credentials.refresh_token },
    });
    expect(logout.statusCode).toBe(200);
    expect(logout.json()).toEqual({ ok: true });

    const refreshed = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      payload: { refresh_token: credentials.refresh_token },
    });
    expect(refreshed.statusCode).toBe(401);
    expect(refreshed.json()).toEqual({ error: "invalid_refresh_token" });
  });
});
