import type { EngineAdapterDescriptor, EngineId } from "@lumatl/shared-types";

export const currentLauncherVersion = "0.1.0";

export const engineAdapters: readonly EngineAdapterDescriptor[] = [
  {
    adapter_id: "renpy-memory-provider",
    engine: "renpy",
    adapter_version: "1.0.0",
    min_launcher_version: "0.1.0",
    provider_protocol: 1,
    launch_strategy: "renpy_bootstrap_named_pipe",
    signed_release_sha256: "development-renpy-adapter-signature",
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

export function findEngineAdapter(engine: EngineId, adapterId?: string): EngineAdapterDescriptor | null {
  return engineAdapters.find((adapter) => adapter.engine === engine && (!adapterId || adapter.adapter_id === adapterId) && adapter.status === "active") ?? null;
}
