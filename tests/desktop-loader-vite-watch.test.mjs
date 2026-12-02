import { readFileSync } from "node:fs";
import { it } from "vitest";

it("keeps Vite from watching native Rust build outputs", () => {
  const config = readFileSync(new URL("../apps/desktop-loader/vite.config.ts", import.meta.url), "utf8");
  if (!/watch:\s*\{[^}]*ignored:\s*\["\*\*\/src-tauri\/target\/\*\*"\]/s.test(config)) {
    throw new Error("Vite must ignore Tauri target output so Windows does not lock the native DLL while watching it.");
  }
});
