import { afterAll, describe, expect, it } from "vitest";
import { app } from "../apps/api-server/src/server";
import { resolveGameRelease } from "../apps/api-server/src/domain";

afterAll(async () => {
  await app.close();
});

describe("demo API release selection", () => {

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

  it("returns the selected release through the HTTP endpoint", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/games/game-aurora/translation?version=3",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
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
