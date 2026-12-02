import type { EngineAdapterDescriptor, EngineId } from "@lumatl/shared-types";

export const currentLauncherVersion = "0.8.1";
const DEVELOPMENT_ADAPTER_RELEASE_SHA256 = "development-renpy-adapter-signature";

export const engineAdapters: readonly EngineAdapterDescriptor[] = [
  {
    adapter_id: "renpy-memory-provider",
    engine: "renpy",
    adapter_version: "1.0.0",
    min_launcher_version: "0.1.0",
    provider_protocol: 1,
    launch_strategy: "renpy_bootstrap_named_pipe",
    signed_release_sha256: process.env.LUMATL_RENPY_ADAPTER_RELEASE_SHA256?.trim().toLowerCase() || DEVELOPMENT_ADAPTER_RELEASE_SHA256,
    status: "active",
  },
];

function parseDottedVersion(value: string): number[] | null {
  const normalized = value.trim().replace(/^v(?=\d)/i, "");
  if (!/^\d+(?:\.\d+)*$/.test(normalized)) return null;
  return normalized.split(".").map((part) => Number(part));
}

export function isVersionAtLeast(current: string, minimum: string): boolean {
  const currentParts = parseDottedVersion(current);
  const minimumParts = parseDottedVersion(minimum);
  if (!currentParts || !minimumParts) return false;
  const length = Math.max(currentParts.length, minimumParts.length);
  for (let index = 0; index < length; index += 1) {
    const currentPart = currentParts[index] ?? 0;
    const minimumPart = minimumParts[index] ?? 0;
    if (currentPart !== minimumPart) return currentPart > minimumPart;
  }
  return true;
}

export type AdapterCompatibilityResult =
  | { ok: true; launcher_version: string }
  | { ok: false; error: "adapter_metadata_required" | "adapter_mismatch" | "adapter_release_mismatch" | "provider_protocol_mismatch" | "adapter_update_required" | "launcher_update_required"; required_adapter_version?: string; min_launcher_version?: string };

export function negotiateAdapterCompatibility(input: {
  adapter: EngineAdapterDescriptor;
  launcher_version?: string;
  adapter_id?: string;
  adapter_version?: string;
  adapter_release_sha256?: string;
  provider_protocol?: number;
  requireMetadata: boolean;
}): AdapterCompatibilityResult {
  if (input.requireMetadata && (!input.launcher_version || !input.adapter_id || !input.adapter_version || !input.adapter_release_sha256 || input.provider_protocol === undefined)) {
    return { ok: false, error: "adapter_metadata_required" };
  }
  if (input.adapter_id && input.adapter_id !== input.adapter.adapter_id) {
    return { ok: false, error: "adapter_mismatch" };
  }
  if (input.adapter_version && input.adapter_version !== input.adapter.adapter_version) {
    return { ok: false, error: "adapter_update_required", required_adapter_version: input.adapter.adapter_version };
  }
  if (
    input.adapter_release_sha256
    && ![
      input.adapter.signed_release_sha256.trim().toLowerCase(),
      ...(process.env.LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256 ?? "").split(",").map((digest) => digest.trim().toLowerCase()).filter(Boolean),
    ].includes(input.adapter_release_sha256.trim().toLowerCase())
  ) {
    return { ok: false, error: "adapter_release_mismatch" };
  }
  if (input.provider_protocol !== undefined && input.provider_protocol !== input.adapter.provider_protocol) {
    return { ok: false, error: "provider_protocol_mismatch" };
  }
  const launcherVersion = input.launcher_version?.trim() || currentLauncherVersion;
  if (!isVersionAtLeast(launcherVersion, input.adapter.min_launcher_version)) {
    return {
      ok: false,
      error: "launcher_update_required",
      min_launcher_version: input.adapter.min_launcher_version,
    };
  }
  return { ok: true, launcher_version: launcherVersion };
}

export function findEngineAdapter(engine: EngineId, adapterId?: string): EngineAdapterDescriptor | null {
  return engineAdapters.find((adapter) => adapter.engine === engine && (!adapterId || adapter.adapter_id === adapterId) && adapter.status === "active") ?? null;
}
