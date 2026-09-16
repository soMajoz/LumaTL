import { readFileSync } from "node:fs";
import { buildTranslationPackageFromFiles, writeTranslationPackage } from "./package.js";

function value(args: Map<string, string>, name: string, required = true): string {
  const result = args.get(name);
  if (!result && required) throw new Error(`missing required option: ${name}`);
  return result ?? "";
}

function parseArgs(argv: readonly string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`missing value for ${token}`);
    args.set(token, next);
    index += 1;
  }
  return args;
}

function printHelp(): void {
  console.log(`LumaTL encrypted translation package builder

Usage:
  pnpm --filter @lumatl/package-builder build
  node tools/package-builder/dist/tools/package-builder/src/cli.js \\
    --translations translations.json \\
    --private-key private-key.pem \\
    --output out/package \\
    --package-id aurora-v3-2 \\
    --game-id game-aurora \\
    --game-version 3 \\
    --translation-version 2.0.0 \\
    --tier vip \\
    --language ru

The output directory contains manifest.json, ciphertext.base64url and data-key.base64url.
The data-key file is an upload secret and must never be committed or placed in a game folder.`);
}

try {
  if (process.argv.includes("--help") || process.argv.length <= 2) {
    printHelp();
    process.exit(0);
  }
  const args = parseArgs(process.argv.slice(2));
  const built = buildTranslationPackageFromFiles({
    translations_file: value(args, "--translations"),
    private_key_pem: readFileSync(value(args, "--private-key"), "utf8"),
    package_id: value(args, "--package-id"),
    game_id: value(args, "--game-id"),
    game_version: value(args, "--game-version"),
    translation_version: value(args, "--translation-version"),
    tier: value(args, "--tier") as "free" | "vip" | "premium",
    language: value(args, "--language", false) || "ru",
  });
  writeTranslationPackage(value(args, "--output"), built);
  console.log(`Encrypted package written to ${value(args, "--output")}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
