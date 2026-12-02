export const devicePlatforms = ["windows", "linux", "macos", "android", "ios", "unknown"] as const;

export type DevicePlatform = (typeof devicePlatforms)[number];
export type SessionMethod = "browser" | "launcher" | "unknown";

export type DeviceThumbnailPresentation = {
  platform: DevicePlatform;
  method: SessionMethod;
  title: string;
  tileLabel: string;
  accessibleLabel: string;
};

const platformLabels: Record<DevicePlatform, string> = {
  windows: "Windows",
  linux: "Linux",
  macos: "macOS",
  android: "Android",
  ios: "iOS",
  unknown: "",
};

function detectPlatform(name: string): DevicePlatform {
  const normalized = name.toLowerCase();
  if (/\b(?:iphone|ipad|ipados|ipod|ios)\b/.test(normalized)) return "ios";
  if (/\bandroid\b/.test(normalized)) return "android";
  if (/\bwindows\b/.test(normalized)) return "windows";
  if (/\bmac(?:\s?os|intosh)\b/.test(normalized)) return "macos";
  if (/\blinux\b/.test(normalized)) return "linux";
  return "unknown";
}

export function getDeviceThumbnailPresentation(name: string): DeviceThumbnailPresentation {
  const normalized = name.toLowerCase();
  const platform = detectPlatform(name);
  const isLauncher = /(?:launcher|лаунчер)/.test(normalized);
  const isBrowser = /(?:browser|браузер|chrome|chromium|edge|firefox|safari|opera)/.test(normalized);

  let method: SessionMethod = isLauncher ? "launcher" : isBrowser ? "browser" : "unknown";

  // Older native launcher sessions stored only "Windows · computer-name".
  // The current native launcher is Windows-only, so those legacy names map safely.
  if (method === "unknown" && platform === "windows") method = "launcher";
  if (method === "launcher" && platform === "unknown") return presentation(method, "windows");

  return presentation(method, platform);
}

function presentation(method: SessionMethod, platform: DevicePlatform): DeviceThumbnailPresentation {
  const platformLabel = platformLabels[platform];
  const methodLabel = method === "browser" ? "Браузер" : method === "launcher" ? "Лаунчер" : "";
  const title = methodLabel || platformLabel || "Устройство";
  const accessibleLabel = methodLabel && platformLabel
    ? `Вход через ${methodLabel.toLowerCase()}, устройство ${platformLabel}`
    : title;

  return {
    platform,
    method,
    title,
    tileLabel: platformLabel || "Другое",
    accessibleLabel,
  };
}

export function getBrowserDeviceName(userAgent: string, navigatorPlatform: string, maxTouchPoints = 0): string {
  const normalized = userAgent.toLowerCase();
  const platform = /(?:iphone|ipad|ipod)/.test(normalized)
    || (/macintosh|mac os x/.test(normalized) && maxTouchPoints > 1) ? "iOS"
    : /android/.test(normalized) ? "Android"
      : /windows/.test(normalized) || /win/i.test(navigatorPlatform) ? "Windows"
        : /mac os|macintosh/.test(normalized) || /mac/i.test(navigatorPlatform) ? "macOS"
          : /cros|chrome\s?os|chromebook/.test(normalized) ? ""
            : /linux/.test(normalized) || /linux/i.test(navigatorPlatform) ? "Linux"
            : "";

  return platform ? `Браузер · ${platform}` : "Браузер";
}
