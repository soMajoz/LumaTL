/// <reference types="vite/client" />

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AuthenticatedUser,
  BugReport,
  ChatMessage,
  ChatThread,
  ChatSpace,
  DeviceRecord,
  GameCategory,
  GameIdentityRules,
  GameSource,
  GameSummary,
  GameActivityStats,
  LoaderUpdateManifest,
  ProductUpdateNews,
  LaunchSession,
  ProfileAvatarId,
  ReleaseSelection,
  SubscriptionTier,
} from "@lumatl/shared-types";
import { resolveApiBase } from "./api-config";

const apiBase = resolveApiBase(
  (import.meta.env.VITE_LUMATL_API_URL as string | undefined) ?? "https://api.lumatl.ru",
  import.meta.env.DEV,
);

export function artworkAssetUrl(path: string): string {
  const match = path.match(/^\/games\/([^/?#]+)\/artwork\/(?:shared|spotlight|website|card|portrait)\?v=[a-f0-9]{64}$/i);
  if (!match) return "";
  try {
    const gameId = decodeURIComponent(match[1]);
    if (!gameId || gameId === "." || gameId === ".." || gameId.includes("/") || gameId.includes("\\")) return "";
  } catch { return ""; }
  return `${apiBase}${path}`;
}

export type TaxonomyResponse = {
  categories: GameCategory[];
  filters: { tiers: SubscriptionTier[]; genres: string[] };
};

export type LoaderUpdateResponse = {
  current_version: string;
  update: LoaderUpdateManifest | null;
};

export type NativeLoaderUpdateCheck = LoaderUpdateResponse & { automatic_install_blocked?: boolean };

export type RuntimeInfo = {
  launcher_version: string;
  adapter_id: string;
  adapter_version: string;
  adapter_release_sha256: string;
  provider_protocol: number;
  provider: string;
  strategy: string;
  translation_files_written: boolean;
  injection: string;
};

export type NativeCandidate = {
  path: string;
  source: string;
  label: string;
  confidence: "high" | "medium";
  detected_version: string | null;
  fingerprint: string | null;
};

export type NativeVerification = {
  accepted: boolean;
  path: string;
  reasons: string[];
  detected_version: string | null;
  fingerprint: string | null;
  executables: string[];
};

export type LoginResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: AuthenticatedUser;
  device: DeviceRecord;
};

export type LauncherAccountCabinet = {
  profile: {
    id: string;
    email: string;
    email_verified: boolean;
    device_id: string;
    roles?: readonly string[];
  };
  subscription: {
    tier: string;
    status: string;
    ends_at: string | null;
  };
  devices: Array<{
    id: string;
    name: string;
    status: string;
    first_seen_at: string;
    last_seen_at: string;
  }>;
  installations: Array<{
    id: string;
    game: string;
    version: string;
    status: string;
    device: string;
    last_verified_at: string;
  }>;
  catalog: Array<{
    id: string;
    title: string;
    author: string;
    description: string;
    tier: string;
  }>;
  activity: GameActivityStats[];
};

export type ChatSpaceSummary = { space: ChatSpace; permissions: { can_read: boolean; can_write: boolean; can_moderate: boolean } };

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has("content-type")) headers.set("content-type", "application/json");
  const requestOptions: RequestInit = { ...options, headers };
  let response = await fetch(`${apiBase}${path}`, requestOptions);
  if (response.status === 401 && path !== "/auth/refresh") {
    const refreshToken = localStorage.getItem("lumatl.refresh_token");
    if (refreshToken) {
      const refreshed = await fetch(`${apiBase}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: refreshToken }) });
      if (refreshed.ok) {
        const next = await refreshed.json() as { access_token: string };
        localStorage.setItem("lumatl.access_token", next.access_token);
        const headers = new Headers(requestOptions.headers);
        headers.set("authorization", `Bearer ${next.access_token}`);
        response = await fetch(`${apiBase}${path}`, { ...requestOptions, headers });
      }
    }
  }
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `API ${response.status}`);
  return response.json() as Promise<T>;
}

export async function loadCatalog(): Promise<GameSummary[]> {
  return (await request<{ games: GameSummary[] }>("/catalog")).games;
}

export async function loadPublicCatalog(): Promise<GameSummary[]> {
  return (await request<{ games: GameSummary[] }>("/catalog/public")).games;
}

export async function loadTaxonomy(): Promise<TaxonomyResponse> {
  return request<TaxonomyResponse>("/catalog/taxonomy");
}

export async function loadLoaderUpdate(): Promise<LoaderUpdateResponse> {
  return request<LoaderUpdateResponse>("/updates/loader");
}

export async function loadProductUpdateNews(): Promise<ProductUpdateNews[]> {
  return (await request<{ updates: ProductUpdateNews[] }>("/updates/news")).updates;
}

export async function checkServerReadiness(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${apiBase}/ready`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkLoaderUpdateNative(): Promise<NativeLoaderUpdateCheck> {
  return invoke<NativeLoaderUpdateCheck>("check_loader_update", { apiBaseUrl: apiBase });
}

export async function installLoaderUpdate(): Promise<{ path: string; version: string; sha256: string }> {
  return invoke("install_loader_update", { apiBaseUrl: apiBase });
}

export async function getRuntimeInfo(): Promise<RuntimeInfo> {
  try {
    return await invoke<RuntimeInfo>("runtime_info");
  } catch {
    return {
      launcher_version: "0.1.0",
      adapter_id: "renpy-memory-provider",
      adapter_version: "1.0.0",
      adapter_release_sha256: "development-renpy-adapter-signature",
      provider_protocol: 1,
      provider: "browser preview",
      strategy: "renpy_memory_provider",
      translation_files_written: false,
      injection: "preview_only",
    };
  }
}

export async function loadSources(gameId: string): Promise<GameSource[]> {
  return (await request<{ sources: GameSource[] }>(`/games/${encodeURIComponent(gameId)}/sources`)).sources;
}

export async function login(input: { email: string; password: string; deviceName: string; deviceFingerprint: string }): Promise<LoginResponse> {
  const response = await request<LoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: input.email, password: input.password, device_name: input.deviceName, device_fingerprint: input.deviceFingerprint }),
  });
  localStorage.setItem("lumatl.access_token", response.access_token);
  localStorage.setItem("lumatl.refresh_token", response.refresh_token);
  localStorage.setItem("lumatl.device_id", response.device.id);
  return response;
}

export async function loadCurrentUser(): Promise<AuthenticatedUser> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  return request<AuthenticatedUser>("/me", { headers: { authorization: `Bearer ${token}` } });
}

export async function updateProfileAvatar(avatarId: ProfileAvatarId | null): Promise<ProfileAvatarId | null> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  const response = await request<{ profile_avatar_id: ProfileAvatarId | null }>("/me/profile", {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ avatar_id: avatarId }),
  });
  return response.profile_avatar_id;
}

export async function minimizeLauncherToTray(): Promise<void> {
  await invoke("minimize_to_tray");
}

export async function loadAccountCabinet(): Promise<LauncherAccountCabinet> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  return request<LauncherAccountCabinet>("/me/cabinet", { headers: { authorization: `Bearer ${token}` } });
}

export async function revokeAccountDevice(deviceId: string): Promise<void> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  await request<{ ok: boolean }>("/auth/device/revoke", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ device_id: deviceId }),
  });
}

export async function logout(): Promise<void> {
  const accessToken = localStorage.getItem("lumatl.access_token");
  const refreshToken = localStorage.getItem("lumatl.refresh_token");
  if (accessToken || refreshToken) {
    await fetch(`${apiBase}/auth/logout`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
    }).catch(() => undefined);
  }
  localStorage.removeItem("lumatl.access_token");
  localStorage.removeItem("lumatl.refresh_token");
  localStorage.removeItem("lumatl.device_id");
}

export async function createLaunchSession(input: { gameId: string; gameVersion: string; fingerprint?: string; installationId?: string }): Promise<{ session: LaunchSession; release: { id: string }; identity_rules?: GameIdentityRules; online_check: { required: boolean; verified: boolean } }> {
  const token = localStorage.getItem("lumatl.access_token");
  const deviceId = localStorage.getItem("lumatl.device_id");
  if (!token || !deviceId) throw new Error("authentication_required");
  const runtime = await getRuntimeInfo();
  return request("/launch-sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({
      game_id: input.gameId,
      game_version: input.gameVersion,
      fingerprint: input.fingerprint,
      device_id: deviceId,
      installation_id: input.installationId,
      launcher_version: runtime.launcher_version,
      adapter_id: runtime.adapter_id,
      adapter_version: runtime.adapter_version,
      adapter_release_sha256: runtime.adapter_release_sha256,
      provider_protocol: runtime.provider_protocol,
    }),
  });
}

export async function loadTranslationSelection(gameId: string, gameVersion: string, fingerprint?: string): Promise<{ game_id: string; game_version: string; selection: ReleaseSelection }> {
  const token = localStorage.getItem("lumatl.access_token");
  const query = new URLSearchParams({ version: gameVersion });
  if (fingerprint) query.set("fingerprint", fingerprint);
  return request(`/games/${encodeURIComponent(gameId)}/translation?${query.toString()}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

export async function registerInstallation(input: { gameId: string; path: string; executablePath: string; version: string; fingerprint: string; identityRules?: GameIdentityRules }): Promise<{ id: string }> {
  const token = localStorage.getItem("lumatl.access_token");
  const deviceId = localStorage.getItem("lumatl.device_id");
  if (!token || !deviceId) throw new Error("authentication_required");
  return invoke<{ id: string }>("register_game_installation", {
    apiBaseUrl: apiBase,
    accessToken: token,
    deviceId,
    gameId: input.gameId,
    gamePath: input.path,
    executable: input.executablePath,
    expectedVersion: input.version,
    expectedFingerprint: input.fingerprint,
    expectedExecutableNames: input.identityRules?.executable_names,
    requiredRelativePaths: input.identityRules?.required_files,
  });
}

export async function loadInstallations(): Promise<Array<{ id: string; game_id: string; path: string; executable_path: string; detected_version: string; fingerprint: string; status: string }>> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) return [];
  return (await request<{ installations: Array<{ id: string; game_id: string; path: string; executable_path: string; detected_version: string; fingerprint: string; status: string }> }>("/installations", { headers: { authorization: `Bearer ${token}` } })).installations;
}

export async function postLaunchEvent(sessionId: string, stage: "provider_started" | "game_started" | "game_exited" | "failed", details: Record<string, unknown> = {}): Promise<void> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) return;
  await request(`/launch-sessions/${encodeURIComponent(sessionId)}/events`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ stage, details }),
  });
}

export async function startProvider(gameId: string, launchSessionId: string, gamePath: string, executable: string, gameVersion: string, fingerprint?: string, identityRules?: GameIdentityRules, hideWindow = false): Promise<{ process_id: number; bootstrap_path: string }> {
  const accessToken = localStorage.getItem("lumatl.access_token");
  if (!accessToken) throw new Error("authentication_required");
  return invoke("launch_translated_game", {
    apiBaseUrl: apiBase,
    accessToken,
    launchSessionId,
    gameId,
    gamePath,
    executable,
    gameVersion,
    fingerprint,
    expectedExecutableNames: identityRules?.executable_names,
    requiredRelativePaths: identityRules?.required_files,
    hideWindow,
  });
}

export async function submitBugReport(input: { gameId: string; gameVersion: string; releaseId?: string; title: string; description: string; diagnosticConsent: boolean; attachments?: File[] }): Promise<BugReport> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  const body = new FormData();
  body.append("game_id", input.gameId);
  body.append("game_version", input.gameVersion);
  if (input.releaseId) body.append("release_id", input.releaseId);
  body.append("title", input.title);
  body.append("description", input.description);
  body.append("diagnostic_consent", String(input.diagnosticConsent));
  for (const file of input.attachments ?? []) body.append("attachments", file, file.name);
  return (await request<{ report: BugReport }>("/bug-reports", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body,
  })).report;
}

export async function loadChatSpaces(): Promise<ChatSpaceSummary[]> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) return [];
  return (await request<{ spaces: ChatSpaceSummary[] }>("/chat/spaces", { headers: { authorization: `Bearer ${token}` } })).spaces;
}

export async function loadChatThreads(space?: string): Promise<ChatThread[]> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) return [];
  const suffix = space ? `?space=${encodeURIComponent(space)}` : "";
  return (await request<{ threads: ChatThread[] }>(`/chat/threads${suffix}`, { headers: { authorization: `Bearer ${token}` } })).threads;
}

export async function loadChatMessages(threadId: string): Promise<ChatMessage[]> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) return [];
  return (await request<{ messages: ChatMessage[] }>(`/chat/threads/${encodeURIComponent(threadId)}/messages`, { headers: { authorization: `Bearer ${token}` } })).messages;
}

export async function createChatThread(input: { space: string; visibility: "public" | "private"; gameId?: string }): Promise<ChatThread> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  return (await request<{ thread: ChatThread }>("/chat/threads", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ space: input.space, visibility: input.visibility, game_id: input.gameId }) })).thread;
}

export async function sendChatMessage(threadId: string, body: string): Promise<ChatMessage> {
  const token = localStorage.getItem("lumatl.access_token");
  if (!token) throw new Error("authentication_required");
  return (await request<{ message: ChatMessage }>(`/chat/threads/${encodeURIComponent(threadId)}/messages`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ body }) })).message;
}

export async function discoverGameCandidates(knownPaths: string[] = []): Promise<NativeCandidate[]> {
  return invoke<NativeCandidate[]>("discover_game_candidates", { knownPaths });
}

export async function selectGameFolder(): Promise<string | null> {
  return open({
    directory: true,
    multiple: false,
    title: "Выберите папку с игрой",
  });
}

export async function verifyGameFolder(path: string, expectedVersion?: string, identityRules?: GameIdentityRules): Promise<NativeVerification> {
  return invoke<NativeVerification>("verify_game_folder", {
    path,
    expectedVersion,
    expectedExecutableNames: identityRules?.executable_names,
    requiredRelativePaths: identityRules?.required_files,
  });
}

export async function getDeviceFingerprint(): Promise<string> {
  try {
    return await invoke<string>("device_fingerprint");
  } catch {
    const key = "lumatl.web_device_fingerprint";
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = `web-device-${crypto.randomUUID()}`;
    localStorage.setItem(key, created);
    return created;
  }
}

export async function getDeviceName(): Promise<string> {
  return "Лаунчер · Windows";
}
