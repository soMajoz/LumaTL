import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  discoverRenpyCandidates,
  inspectRenpyGame,
  planRenpyMemoryProviderLaunch,
  verifyRenpyInstallation,
} from "@lumatl/renpy-adapter";
import { validateGameIdentityRules } from "@lumatl/shared-types";

describe("Ren'Py adapter", () => {
  it("verifies the checked-in fixture with title identity rules", () => {
    const fixture = join(process.cwd(), "tests", "fixtures", "renpy-game");
    const verified = verifyRenpyInstallation({
      path: fixture,
      expected_version: "3",
      identity_rules: { executable_names: ["aurora-launcher.sh"], required_files: ["game/identity.marker"] },
    });
    expect(verified.accepted).toBe(true);
    expect(verified.detected_version).toBe("3");
    expect(verified.inspection.executables).toEqual([join(fixture, "aurora-launcher.sh")]);
  });

  it("rejects a fixture when title identity rules do not match", () => {
    const fixture = join(process.cwd(), "tests", "fixtures", "renpy-game");
    const verified = verifyRenpyInstallation({
      path: fixture,
      expected_version: "3",
      identity_rules: { executable_names: ["wrong-game.sh"], required_files: ["game/missing.marker"] },
    });
    expect(verified.accepted).toBe(false);
    expect(verified.reasons).toEqual(expect.arrayContaining(["no expected game executable was found", "missing required game file: game/missing.marker"]));
  });

  it("requires title identity rules to contain executable and marker evidence", () => {
    expect(validateGameIdentityRules({})).toEqual(expect.arrayContaining([
      "at least one expected executable is required",
      "at least one required identity file is required",
    ]));
    expect(validateGameIdentityRules({
      executable_names: ["aurora-launcher.sh"],
      required_files: ["../outside"],
    })).toEqual(expect.arrayContaining([
      "invalid executable identity name: aurora-launcher.sh",
      "invalid required identity path: ../outside",
    ]));
  });

  it("detects a game folder", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-"));
    mkdirSync(join(root, "game"));
    writeFileSync(join(root, "game", "script.rpyc"), "fixture");
    expect(inspectRenpyGame(root).valid).toBe(true);
  });

  it("uses a stable SHA-256 fingerprint format", () => {
    const fixture = join(process.cwd(), "tests", "fixtures", "renpy-game");
    expect(inspectRenpyGame(fixture).fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("detects the exact Ren'Py version from options.rpy", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-options-version-"));
    mkdirSync(join(root, "game"));
    writeFileSync(join(root, "game", "script.rpy"), "label start:\n    return\n");
    writeFileSync(join(root, "game", "options.rpy"), 'define config.version = "0.3.6.34"\n');
    writeFileSync(join(root, "Aurora.exe"), "fixture");

    expect(inspectRenpyGame(root)).toMatchObject({
      valid: true,
      detected_version: "0.3.6.34",
    });
  });

  it("detects the exact Ren'Py version from a nested script/options.rpy", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-nested-options-version-"));
    mkdirSync(join(root, "game", "script"), { recursive: true });
    writeFileSync(join(root, "game", "script", "script.rpy"), "label start:\n    return\n");
    writeFileSync(join(root, "game", "script", "options.rpy"), 'define config.version = "0.22.1"\n');
    writeFileSync(join(root, "CorruptedKingdoms.exe"), "fixture");

    expect(inspectRenpyGame(root)).toMatchObject({
      valid: true,
      detected_version: "0.22.1",
    });
  });

  it("detects the Ren'Py runtime version from script_version.txt tuples", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-script-version-"));
    mkdirSync(join(root, "game"));
    writeFileSync(join(root, "game", "script.rpy"), "label start:\n    return\n");
    writeFileSync(join(root, "game", "script_version.txt"), "(7, 5, 3)\n");
    writeFileSync(join(root, "TheFixer.exe"), "fixture");

    expect(verifyRenpyInstallation({
      path: root,
      expected_version: "7.5.3",
      identity_rules: { executable_names: ["TheFixer.exe"], required_files: ["game/script_version.txt"] },
    })).toMatchObject({
      accepted: true,
      detected_version: "7.5.3",
    });
  });

  it("does not scan beyond the supplied discovery roots and detects the game version", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-discovery-"));
    const gameRoot = join(root, "Aurora Letters");
    mkdirSync(join(gameRoot, "game"), { recursive: true });
    writeFileSync(join(gameRoot, "game", "version.txt"), "Version 3\n");
    writeFileSync(join(gameRoot, "game", "script.rpy"), "label start:", "utf8");

    const candidates = discoverRenpyCandidates([{ path: root, source: "platform_manifest", label: "Steam" }]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ path: gameRoot, source: "platform_manifest", detected_version: "3" });
    expect(discoverRenpyCandidates([{ path: join(root, "outside"), source: "default_location", label: "Default" }])).toEqual([]);
  });

  it("requires explicit verification before accepting a manually selected folder", () => {
    const root = mkdtempSync(join(tmpdir(), "lumatl-verify-"));
    mkdirSync(join(root, "game"));
    writeFileSync(join(root, "game", "script.rpyc"), "fixture");
    writeFileSync(join(root, "version.txt"), "2.1.2");

    expect(verifyRenpyInstallation({ path: root, expected_version: "3" }).accepted).toBe(false);
    expect(verifyRenpyInstallation({ path: root, expected_version: "2.1.2" })).toMatchObject({ accepted: true, detected_version: "2.1.2" });
    expect(inspectRenpyGame(join(root, "missing"))).toMatchObject({ valid: false });
  });
  it("does not use translation file operations for runtime injection", () => {
    const plan = planRenpyMemoryProviderLaunch({ gameRoot: "C:/game", executablePath: "C:/game/game.exe", bootstrapRoot: "C:/lumatl", pipeName: "lumatl-test", language: "ru" });
    expect(plan.translationFileOperations).toEqual([]);
    expect(plan.env.LUMATL_MEMORY_PROVIDER).toBe("1");
  });

  it("uses the authenticated Windows named-pipe protocol in the Ren'Py bootstrap", () => {
    const bootstrap = readFileSync(join(process.cwd(), "packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy"), "utf8");
    expect(bootstrap).toContain("LUMATL_SESSION_TOKEN");
    expect(bootstrap).toContain('pipe\\\\');
    expect(bootstrap).toContain('"protocol": 1');
    expect(bootstrap).toContain('"type": "hello"');
    expect(bootstrap).toContain('ready.get("type")');
    expect(bootstrap).not.toContain("urllib.request");
  });

  it("uses both supported full-line and text-token hooks without probing unknown config", () => {
    const bootstrap = readFileSync(join(process.cwd(), "packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy"), "utf8");
    expect(bootstrap).toContain("config.say_menu_text_filter = _lumatl_replace_text");
    expect(bootstrap).not.toContain("config.say_menu_text_filters.append(lumatl_translate)");
    expect(bootstrap).toContain("config.replace_text = _lumatl_replace_text");
  });

  it("normalizes Python 2 provider responses before Ren'Py string coercion", () => {
    const bootstrap = readFileSync(join(process.cwd(), "packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy"), "utf8");
    expect(bootstrap).toContain("isinstance(_lumatl_translated, unicode)");
    expect(bootstrap).toContain('_lumatl_translated.encode("utf-8")');
  });

  it("replaces the game's Latin-only fonts with Ren'Py's Cyrillic-capable fonts", () => {
    const bootstrap = readFileSync(join(process.cwd(), "packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy"), "utf8");
    expect(bootstrap).toContain('("BRLNSR.TTF", "DejaVuSans.ttf")');
    expect(bootstrap).toContain('("BRLNSB.TTF", "DejaVuSans-Bold.ttf")');
    expect(bootstrap).toContain('("BRLNSDB.TTF", "DejaVuSans-Bold.ttf")');
    expect(bootstrap).toContain('for _lumatl_original_font, _lumatl_cyrillic_font in _lumatl_font_replacements:');
    expect(bootstrap).not.toContain('if "BRLNSR.TTF" in renpy.config.searchpath:');
    expect(bootstrap).toContain('"DejaVuSans.ttf"');
    expect(bootstrap).toContain('"DejaVuSans-Bold.ttf"');
  });

  it("caches repeated text requests before crossing the synchronous provider pipe", () => {
    const bootstrap = readFileSync(join(process.cwd(), "packages/renpy-adapter/bootstrap/lumatl_bootstrap.rpy"), "utf8");
    expect(bootstrap).toContain("_lumatl_translation_cache = OrderedDict()");
    expect(bootstrap).toContain("if text in _lumatl_translation_cache:");
    expect(bootstrap).toContain("_lumatl_translation_cache[text] = translated");
    expect(bootstrap).toContain("_lumatl_translation_cache.popitem(last=False)");
  });

});
