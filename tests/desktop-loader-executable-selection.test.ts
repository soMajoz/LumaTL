import { describe, expect, it } from "vitest";
import { selectGameExecutable } from "../apps/desktop-loader/src/executable-selection";

describe("desktop loader executable selection", () => {
  it("follows title identity rule order instead of directory enumeration order", () => {
    expect(selectGameExecutable(
      [
        "C:/games/TheFixer-32.exe",
        "C:/games/TheFixer.exe",
      ],
      { executable_names: ["TheFixer.exe", "TheFixer-32.exe"], required_files: ["game/script_version.txt"] },
    )).toBe("C:/games/TheFixer.exe");
  });

  it("falls back to the first verified executable without identity rules", () => {
    expect(selectGameExecutable(["C:/games/TheFixer.exe"])).toBe("C:/games/TheFixer.exe");
  });
});
