import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  devicePlatforms,
  getBrowserDeviceName,
  getDeviceThumbnailPresentation,
} from "../apps/web-site/lib/device-thumbnail";

describe("cabinet session access and operating system labels", () => {
  it("uses five platform types plus a neutral fallback", () => {
    expect(devicePlatforms).toEqual(["windows", "linux", "macos", "android", "ios", "unknown"]);

    const css = readFileSync(new URL("../apps/web-site/app/globals.css", import.meta.url), "utf8");
    for (const platform of devicePlatforms) {
      expect(css).toContain(`.platform-thumb.os-${platform}`);
    }
  });

  it.each([
    ["Браузер · Windows", "browser", "windows", "Браузер", "Windows"],
    ["Chrome · Windows", "browser", "windows", "Браузер", "Windows"],
    ["Edge · Linux", "browser", "linux", "Браузер", "Linux"],
    ["Браузер · macOS", "browser", "macos", "Браузер", "macOS"],
    ["Chrome · Android tablet", "browser", "android", "Браузер", "Android"],
    ["Safari · iPhone", "browser", "ios", "Браузер", "iOS"],
    ["Safari · iPadOS", "browser", "ios", "Браузер", "iOS"],
    ["Лаунчер · Windows", "launcher", "windows", "Лаунчер", "Windows"],
    ["Windows · WORKSTATION-01", "launcher", "windows", "Лаунчер", "Windows"],
    ["LumaTL desktop launcher", "launcher", "windows", "Лаунчер", "Windows"],
    ["Браузер", "browser", "unknown", "Браузер", "Другое"],
    ["device-legacy", "unknown", "unknown", "Устройство", "Другое"],
  ] as const)("normalizes %s to access method and OS only", (name, method, platform, title, tileLabel) => {
    expect(getDeviceThumbnailPresentation(name)).toMatchObject({ method, platform, title, tileLabel });
  });

  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0 Safari/537.36", "Win32", 0, "Браузер · Windows"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/125.0 Mobile Safari/537.36", "Linux armv8l", 5, "Браузер · Android"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1", "iPhone", 5, "Браузер · iOS"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", "MacIntel", 0, "Браузер · macOS"],
    ["Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0", "Linux x86_64", 0, "Браузер · Linux"],
    ["Mozilla/5.0 (X11; CrOS x86_64 16000.0.0) Chrome/125.0 Safari/537.36", "Linux x86_64", 0, "Браузер"],
  ] as const)("stores only browser entry method and OS", (userAgent, platform, touchPoints, expected) => {
    expect(getBrowserDeviceName(userAgent, platform, touchPoints)).toBe(expected);
  });
});
