import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { normalizeGameVersion, type GameIdentityRules } from "@lumatl/shared-types";

export type RenpyInspection = {
  valid: boolean;
  reasons: string[];
  gameDirectory: string;
  executables: string[];
  detected_version: string | null;
  fingerprint: string | null;
};

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function readDetectedVersion(gameRoot: string): string | null {
  const files = [join(gameRoot, "version.txt"), join(gameRoot, "game", "version.txt")];
  for (const file of files) {
    try {
      const content = readFileSync(file, "utf8").trim();
      const match = content.match(/(?:version\s*)?v?(\d+(?:\.\d+){0,3})/i);
      if (match?.[1]) return normalizeGameVersion(match[1]);
    } catch {
      // A missing version marker is acceptable; the API can still use a fingerprint.
    }
  }
  try {
    const content = readFileSync(join(gameRoot, "game", "script_version.txt"), "utf8").trim();
    const tuple = content.startsWith("(") && content.endsWith(")") ? content.slice(1, -1) : content;
    const parts = tuple.split(",").map((part) => part.trim());
    if (parts.length >= 2 && parts.length <= 4 && parts.every((part) => /^\d+$/.test(part))) {
      return normalizeGameVersion(parts.join("."));
    }
    const match = content.match(/\d+(?:\.\d+)*/);
    if (match?.[0]) return normalizeGameVersion(match[0]);
  } catch {
    // Older games may not include Ren'Py's generated script version marker.
  }
  for (const optionsPath of [
    join(gameRoot, "game", "options.rpy"),
    join(gameRoot, "game", "script", "options.rpy"),
  ]) {
    try {
      const options = readFileSync(optionsPath, "utf8");
      const match = options.match(/^\s*define\s+config\.version\s*=\s*["']v?(\d+(?:\.\d+){0,3})["']/im);
      if (match?.[1]) return normalizeGameVersion(match[1]);
    } catch {
      // Try the next bounded options.rpy location.
    }
  }
  return null;
}

function calculateFingerprint(gameRoot: string, gameDirectory: string, executables: string[]): string | null {
  try {
    const entries = [
      ...readdirSync(gameDirectory, { withFileTypes: true }).map((entry) => {
        const path = join(gameDirectory, entry.name);
        return `game/${entry.name}:${entry.isFile() ? statSync(path).size : "dir"}`;
      }),
      ...executables.map((path) => `${relative(gameRoot, path).replaceAll("\\", "/")}:${statSync(path).size}`),
    ].sort();
    return createHash("sha256").update(entries.join("\n")).digest("hex");
  } catch {
    return null;
  }
}

export function inspectRenpyGame(gameRoot: string): RenpyInspection {
  const reasons: string[] = [];
  const gameDirectory = join(gameRoot, "game");
  const executables: string[] = [];
  if (!isDirectory(gameRoot)) reasons.push("game folder does not exist");
  if (!existsSync(gameDirectory)) reasons.push("missing game directory");
  if (isDirectory(gameDirectory)) {
    for (const entry of readdirSync(gameDirectory)) {
      if (/\.(rpa|rpyc?|py)$/i.test(entry)) reasons.push(`found ${entry}`);
    }
  }
  if (isDirectory(gameRoot)) {
    for (const entry of readdirSync(gameRoot, { withFileTypes: true })) {
      if (entry.isFile() && /\.(exe|sh)$/i.test(entry.name)) executables.push(join(gameRoot, entry.name));
    }
  }
  const hasRenpySignal = reasons.some((reason) => /^found /.test(reason)) || executables.length > 0;
  if (!hasRenpySignal) reasons.push("no Ren'Py archive, script or executable detected");
  const valid = isDirectory(gameRoot) && isDirectory(gameDirectory) && hasRenpySignal;
  const detected_version = valid ? readDetectedVersion(gameRoot) : null;
  return {
    valid,
    reasons,
    gameDirectory,
    executables,
    detected_version,
    fingerprint: valid ? calculateFingerprint(gameRoot, gameDirectory, executables) : null,
  };
}

export type DiscoveryRoot = {
  path: string;
  source: "known_installation" | "platform_manifest" | "default_location" | "manual";
  label: string;
};

export type RenpyDiscoveryCandidate = {
  path: string;
  source: DiscoveryRoot["source"];
  label: string;
  confidence: "high" | "medium";
  detected_version: string | null;
  fingerprint: string | null;
  inspection: RenpyInspection;
};

function inspectCandidate(path: string, root: DiscoveryRoot): RenpyDiscoveryCandidate | null {
  const inspection = inspectRenpyGame(path);
  if (!inspection.valid) return null;
  return {
    path: resolve(path),
    source: root.source,
    label: root.label,
    confidence: root.source === "default_location" ? "medium" : "high",
    detected_version: inspection.detected_version,
    fingerprint: inspection.fingerprint,
    inspection,
  };
}

export function discoverRenpyCandidates(roots: readonly DiscoveryRoot[]): RenpyDiscoveryCandidate[] {
  const found = new Map<string, RenpyDiscoveryCandidate>();
  for (const root of roots) {
    if (!isDirectory(root.path)) continue;
    const direct = inspectCandidate(root.path, root);
    if (direct) {
      found.set(direct.path.toLowerCase(), direct);
      continue;
    }
    for (const entry of readdirSync(root.path, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = inspectCandidate(join(root.path, entry.name), root);
      if (candidate) found.set(candidate.path.toLowerCase(), candidate);
    }
  }
  return [...found.values()];
}

export type VerifiedRenpyInstallation = {
  accepted: boolean;
  detected_version: string | null;
  fingerprint: string | null;
  reasons: string[];
  inspection: RenpyInspection;
};

export function verifyRenpyInstallation(input: {
  path: string;
  expected_version?: string;
  expected_fingerprint?: string;
  identity_rules?: GameIdentityRules;
}): VerifiedRenpyInstallation {
  const inspection = inspectRenpyGame(input.path);
  const reasons = [...inspection.reasons];
  let accepted = inspection.valid;
  if (accepted && input.expected_version && normalizeGameVersion(input.expected_version) !== inspection.detected_version) {
    accepted = false;
    reasons.push("game version does not match the selected title version");
  }
  if (accepted && input.expected_fingerprint && input.expected_fingerprint !== inspection.fingerprint) {
    accepted = false;
    reasons.push("game fingerprint does not match the selected title");
  }
  if (input.identity_rules?.executable_names?.length) {
    const actualNames = inspection.executables.map((value) => value.split(/[\\/]/).pop()?.toLowerCase() ?? "");
    if (!input.identity_rules.executable_names.some((expected) => actualNames.includes(expected.toLowerCase()))) {
      accepted = false;
      reasons.push("no expected game executable was found");
    }
  }
  if (input.identity_rules?.required_files?.length) {
    for (const relativePath of input.identity_rules.required_files) {
      const parts = relativePath.split(/[\\/]/);
      if (!relativePath || parts.some((part) => !part || part === "." || part === "..") || /^[\\/]|^[A-Za-z]:/.test(relativePath)) {
        accepted = false;
        reasons.push(`invalid identity rule path: ${relativePath}`);
        continue;
      }
      if (!existsSync(join(input.path, ...parts))) {
        accepted = false;
        reasons.push(`missing required game file: ${relativePath}`);
      }
    }
  }
  return { accepted, detected_version: inspection.detected_version, fingerprint: inspection.fingerprint, reasons, inspection };
}

export type MemoryProviderLaunchPlan = {
  executablePath: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  bootstrapModule: "lumatl_bootstrap.rpy";
  translationFileOperations: [];
};

export function planRenpyMemoryProviderLaunch(input: {
  gameRoot: string;
  executablePath: string;
  bootstrapRoot: string;
  pipeName: string;
  language: string;
}): MemoryProviderLaunchPlan {
  return {
    executablePath: input.executablePath,
    args: [],
    cwd: input.gameRoot,
    env: {
      RENPY_LANGUAGE: input.language,
      RENPY_SEARCHPATH: input.bootstrapRoot,
      LUMATL_PIPE_NAME: input.pipeName,
      LUMATL_MEMORY_PROVIDER: "1",
    },
    bootstrapModule: "lumatl_bootstrap.rpy",
    translationFileOperations: [],
  };
}
