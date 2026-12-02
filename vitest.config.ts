import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@lumatl/shared-types": resolve(__dirname, "packages/shared-types/src/index.ts"),
      "@lumatl/renpy-adapter": resolve(__dirname, "packages/renpy-adapter/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    exclude: ["**/node_modules/**", "**/.worktrees/**", "**/dist/**", "**/.next/**", "**/target/**"],
  },
});
