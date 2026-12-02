type JsonObject = Record<string, unknown>;

export {};

const stagingApiOrigin = "https://api.lumatl.ru";
const configuredApiUrl = process.env.LUMATL_STAGING_API_URL?.trim() || stagingApiOrigin;
let apiBase: string;
try {
  const parsedApiUrl = new URL(configuredApiUrl);
  if (parsedApiUrl.origin !== stagingApiOrigin || parsedApiUrl.pathname !== "/" || parsedApiUrl.search || parsedApiUrl.hash || parsedApiUrl.username || parsedApiUrl.password) {
    throw new Error();
  }
  apiBase = parsedApiUrl.origin;
} catch {
  throw new Error(`LUMATL_STAGING_API_URL must be exactly ${stagingApiOrigin}`);
}
const email = process.env.LUMATL_STAGING_EMAIL;
const password = process.env.LUMATL_STAGING_PASSWORD;
const gameId = process.env.LUMATL_STAGING_GAME_ID;
const gameVersion = process.env.LUMATL_STAGING_GAME_VERSION;
const uncoveredGameVersion = process.env.LUMATL_STAGING_UNCOVERED_GAME_VERSION;
const expectedReleaseId = process.env.LUMATL_STAGING_EXPECT_RELEASE_ID;
const deviceFingerprint = process.env.LUMATL_STAGING_DEVICE_FINGERPRINT ?? `staging-smoke-${Date.now()}`;
const metricsToken = process.env.LUMATL_STAGING_METRICS_TOKEN ?? process.env.LUMATL_METRICS_TOKEN;
const adapterReleaseSha256 = process.env.LUMATL_STAGING_ADAPTER_RELEASE_SHA256 ?? process.env.LUMATL_RENPY_ADAPTER_RELEASE_SHA256;

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`missing ${name}; staging smoke is intentionally not run without explicit environment configuration`);
  return value;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<{ status: number; body: T; headers: Headers }> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers,
  });
  const contentType = response.headers.get("content-type") ?? "";
  const body = (contentType.includes("application/json")
    ? await response.json().catch(() => ({}))
    : await response.text()) as T;
  return { status: response.status, body, headers: response.headers };
}

function assertStatus<T>(result: { status: number; body: T }, expected: number, label: string): T {
  if (result.status !== expected) throw new Error(`${label}: expected HTTP ${expected}, received ${result.status}: ${JSON.stringify(result.body)}`);
  return result.body;
}

if (process.argv.includes("--public")) {
  try {
    const health = await request<JsonObject>("/health");
    assertStatus(health, 200, "health");
    if (!health.headers.get("x-request-id")) throw new Error("health response did not contain an x-request-id correlation header");
    assertStatus(await request<JsonObject>("/ready"), 200, "readiness");
    const catalog = assertStatus(await request<JsonObject>("/catalog/public"), 200, "public catalog");
    if (!(catalog.games instanceof Array)) throw new Error("public catalog response did not contain games");
    console.log(JSON.stringify({ ok: true, health: true, ready: true, public_catalog_games: catalog.games.length }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
} else {

try {
  const health = await request<JsonObject>("/health");
  assertStatus(health, 200, "health");
  if (!health.headers.get("x-request-id")) throw new Error("health response did not contain an x-request-id correlation header");
  const ready = await request<JsonObject>("/ready");
  assertStatus(ready, 200, "readiness");

  const credentials = assertStatus(await request<JsonObject>("/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: required("LUMATL_STAGING_EMAIL", email),
      password: required("LUMATL_STAGING_PASSWORD", password),
      device_name: "LumaTL staging smoke",
      device_fingerprint: deviceFingerprint,
    }),
  }), 200, "login");
  const accessToken = String(credentials.access_token);
  const refreshToken = String(credentials.refresh_token);
  const device = credentials.device as JsonObject;
  if (!accessToken || !refreshToken || !device?.id) throw new Error("login response did not contain access token, refresh token, and device id");

  const refreshed = assertStatus(await request<JsonObject>("/auth/refresh", {
    method: "POST",
    body: JSON.stringify({ refresh_token: refreshToken }),
  }), 200, "refresh");
  if (!refreshed.access_token) throw new Error("refresh response did not contain an access token");

  const catalog = assertStatus(await request<JsonObject>("/catalog", {
    headers: { authorization: `Bearer ${accessToken}` },
  }), 200, "catalog");
  if (!(catalog.games instanceof Array)) throw new Error("catalog response did not contain games");

  const stagingGameId = required("LUMATL_STAGING_GAME_ID", gameId);
  const stagingGameVersion = required("LUMATL_STAGING_GAME_VERSION", gameVersion);
  const stagingAdapterReleaseSha256 = required("LUMATL_STAGING_ADAPTER_RELEASE_SHA256 (or LUMATL_RENPY_ADAPTER_RELEASE_SHA256)", adapterReleaseSha256);
  if (!/^[a-f0-9]{64}$/i.test(stagingAdapterReleaseSha256)) {
    throw new Error("LUMATL_STAGING_ADAPTER_RELEASE_SHA256 must be a 64-character SHA-256 hex digest");
  }
  const selection = assertStatus(await request<JsonObject>(`/games/${encodeURIComponent(stagingGameId)}/translation?version=${encodeURIComponent(stagingGameVersion)}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  }), 200, "exact-version selection");
  const selected = (selection.selection as JsonObject | undefined)?.release as JsonObject | null | undefined;
  if (!selected) throw new Error(`exact-version selection returned no release: ${JSON.stringify(selection.selection)}`);
  if (expectedReleaseId && selected.id !== expectedReleaseId) throw new Error(`expected release ${expectedReleaseId}, received ${String(selected.id)}`);
  const uncoveredVersion = uncoveredGameVersion ?? `${stagingGameVersion}-uncovered`;
  const uncoveredSelection = assertStatus(await request<JsonObject>(`/games/${encodeURIComponent(stagingGameId)}/translation?version=${encodeURIComponent(uncoveredVersion)}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  }), 200, "uncovered exact-version selection");
  const uncovered = uncoveredSelection.selection as JsonObject | undefined;
  if (uncovered?.release !== null || uncovered?.reason !== "no_compatible_release") {
    throw new Error(`uncovered exact-version selection unexpectedly returned a release: ${JSON.stringify(uncoveredSelection.selection)}`);
  }

  const stagingFingerprint = `staging-fingerprint-${deviceFingerprint}`;
  const installationResponse = assertStatus(await request<JsonObject>(`/games/${encodeURIComponent(stagingGameId)}/installations`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "x-lumatl-native": "1" },
    body: JSON.stringify({
      device_id: device.id,
      path: "C:\\LumaTL\\staging-fixture",
      executable_path: "C:\\LumaTL\\staging-fixture\\game.exe",
      detected_version: stagingGameVersion,
      fingerprint: stagingFingerprint,
    }),
  }), 201, "installation registration");
  const installation = installationResponse.installation as JsonObject | undefined;
  if (!installation?.id) throw new Error("installation registration did not return an id");

  const launch = assertStatus(await request<JsonObject>("/launch-sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      game_id: stagingGameId,
      game_version: stagingGameVersion,
      fingerprint: stagingFingerprint,
      device_id: device.id,
      installation_id: installation.id,
      launcher_version: "0.1.0",
      adapter_id: "renpy-memory-provider",
      adapter_version: "1.0.0",
      adapter_release_sha256: stagingAdapterReleaseSha256,
      provider_protocol: 1,
    }),
  }), 201, "launch session");
  const session = launch.session as JsonObject;
  if (!session?.id) throw new Error("launch response did not contain a session id");

  const grant = assertStatus(await request<JsonObject>(`/launch-sessions/${encodeURIComponent(String(session.id))}/provider-grant`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "x-lumatl-native": "1" },
  }), 200, "provider grant");
  const providerToken = typeof grant.provider_session_token === "string" ? grant.provider_session_token : "";
  if (!providerToken || !grant.provider_artifact) throw new Error("provider grant did not contain an ephemeral token and artifact");

  const replay = await request<JsonObject>(`/launch-sessions/${encodeURIComponent(String(session.id))}/provider-grant`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "x-lumatl-native": "1" },
  });
  assertStatus(replay, 409, "provider grant replay");

  assertStatus(await request<JsonObject>(`/launch-sessions/${encodeURIComponent(String(session.id))}/events`, {
    method: "POST",
    headers: { "x-lumatl-provider-token": providerToken },
    body: JSON.stringify({ stage: "failed", details: { source: "staging-smoke" } }),
  }), 200, "provider lifecycle close");

  const staleHeartbeat = await request<JsonObject>(`/launch-sessions/${encodeURIComponent(String(session.id))}/events`, {
    method: "POST",
    headers: { "x-lumatl-provider-token": providerToken },
    body: JSON.stringify({ stage: "heartbeat" }),
  });
  assertStatus(staleHeartbeat, 401, "stale provider token");

  const stagingMetricsToken = required("LUMATL_STAGING_METRICS_TOKEN (or LUMATL_METRICS_TOKEN)", metricsToken);
  const unauthenticatedMetrics = await request<JsonObject>("/metrics");
  assertStatus(unauthenticatedMetrics, 401, "metrics authentication");
  const metrics = await request<string>("/metrics", {
    headers: { "x-lumatl-metrics-token": stagingMetricsToken },
  });
  assertStatus(metrics, 200, "protected metrics");
  if (!metrics.body.includes("lumatl_http_responses_total")) throw new Error("metrics response did not contain HTTP counters");

  assertStatus(await request<JsonObject>("/auth/logout", {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ refresh_token: refreshToken }),
  }), 200, "logout");

  console.log(JSON.stringify({
    ok: true,
    game_id: stagingGameId,
    game_version: stagingGameVersion,
    release_id: selected.id,
    uncovered_version: uncoveredVersion,
    uncovered_version_rejected: true,
    launch_session_id: session.id,
    replay_rejected: true,
    provider_session_closed: true,
    stale_provider_rejected: true,
    metrics_checked: true,
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
}
