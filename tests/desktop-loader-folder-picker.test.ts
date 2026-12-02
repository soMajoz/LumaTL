import { beforeEach, describe, expect, it, vi } from "vitest";

const { nativeInvokeMock } = vi.hoisted(() => ({ nativeInvokeMock: vi.fn() }));

let api: typeof import("../apps/desktop-loader/src/api");

describe("desktop loader game folder bridge", () => {
  beforeEach(async () => {
    nativeInvokeMock.mockReset();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { __TAURI_INTERNALS__: { invoke: nativeInvokeMock } },
    });
    vi.resetModules();
    api = await import("../apps/desktop-loader/src/api");
  });

  it("opens a single native directory picker and returns the selected path", async () => {
    nativeInvokeMock.mockResolvedValue("C:\\Synthetic\\Games\\Aurora");

    await expect(api.selectGameFolder()).resolves.toBe("C:\\Synthetic\\Games\\Aurora");
    expect(nativeInvokeMock).toHaveBeenCalledWith("plugin:dialog|open", {
      options: {
        directory: true,
        multiple: false,
        title: "Выберите папку с игрой",
      },
    }, undefined);
  });

  it("preserves cancellation as null", async () => {
    nativeInvokeMock.mockResolvedValue(null);

    await expect(api.selectGameFolder()).resolves.toBeNull();
  });

  it("propagates native discovery errors instead of reporting an empty scan", async () => {
    const error = new Error("discovery invoke failed");
    nativeInvokeMock.mockRejectedValue(error);

    await expect(api.discoverGameCandidates(["C:\\Synthetic\\Games"])).rejects.toBe(error);
    expect(nativeInvokeMock).toHaveBeenCalledWith("discover_game_candidates", {
      knownPaths: ["C:\\Synthetic\\Games"],
    }, undefined);
  });

  it("propagates folder picker errors", async () => {
    const error = new Error("folder picker failed");
    nativeInvokeMock.mockRejectedValue(error);

    await expect(api.selectGameFolder()).rejects.toBe(error);
  });
});
