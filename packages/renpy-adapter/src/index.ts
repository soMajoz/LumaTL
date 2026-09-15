import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export type RenpyInspection = {
  valid: boolean;
  reasons: string[];
  gameDirectory: string;
  executables: string[];
};

export function inspectRenpyGame(gameRoot: string): RenpyInspection {
  const reasons: string[] = [];
  const gameDirectory = join(gameRoot, "game");
  const executables: string[] = [];
  if (!existsSync(gameRoot) || !statSync(gameRoot).isDirectory()) reasons.push("game folder does not exist");
  if (!existsSync(gameDirectory)) reasons.push("missing game directory");
  if (existsSync(gameDirectory)) {
    for (const entry of readdirSync(gameDirectory)) {
      if (/\.(rpa|rpyc?|py)$/i.test(entry)) reasons.push(`found ${entry}`);
    }
  }
  for (const entry of readdirSync(gameRoot, { withFileTypes: true })) {
    if (entry.isFile() && /\.(exe|sh)$/i.test(entry.name)) executables.push(join(gameRoot, entry.name));
  }
  const hasRenpySignal = reasons.some((reason) => /^found /.test(reason)) || executables.length > 0;
  if (!hasRenpySignal) reasons.push("no Ren'Py archive, script or executable detected");
  return { valid: reasons.length > 0 && hasRenpySignal && !reasons.includes("missing game directory"), reasons, gameDirectory, executables };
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
