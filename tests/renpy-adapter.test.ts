import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectRenpyGame, planRenpyMemoryProviderLaunch } from "@lumatl/renpy-adapter";

describe("Ren'Py adapter", () => {
  it("detects a game folder", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-"));
    mkdirSync(join(root, "game"));
    writeFileSync(join(root, "game", "script.rpyc"), "fixture");
    expect(inspectRenpyGame(root).valid).toBe(true);
  });
  it("does not use translation file operations for runtime injection", () => {
    const plan = planRenpyMemoryProviderLaunch({ gameRoot: "C:/game", executablePath: "C:/game/game.exe", bootstrapRoot: "C:/lumatl", pipeName: "lumatl-test", language: "ru" });
    expect(plan.translationFileOperations).toEqual([]);
    expect(plan.env.LUMATL_MEMORY_PROVIDER).toBe("1");
  });
});
