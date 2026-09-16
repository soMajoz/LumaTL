import type { EngineAdapterDescriptor, EngineId } from "@lumatl/shared-types";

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

export function findEngineAdapter(engine: EngineId, adapterId?: string): EngineAdapterDescriptor | null {
  return engineAdapters.find((adapter) => adapter.engine === engine && (!adapterId || adapter.adapter_id === adapterId) && adapter.status === "active") ?? null;
}
