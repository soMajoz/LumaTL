import { describe, expect, it } from "vitest";
import { readApiRuntimeConfig } from "../apps/api-server/src/config";

const productionEnv = {
  NODE_ENV: "production",
  LUMATL_AUTH_SECRET: "a".repeat(48),
  DATABASE_URL: "postgres://lumatl:secret@db/lumatl",
  LUMATL_MANIFEST_PUBLIC_KEY: "manifest-public-key",
  LUMATL_LOADER_UPDATE_PUBLIC_KEY: "loader-update-public-key",
  LUMATL_BILLING_WEBHOOK_SECRET: "billing-secret",
  LUMATL_ARTIFACT_MASTER_KEY: "artifact-master-key",
  LUMATL_ALLOWED_ORIGINS: "https://lumatl.example, https://admin.lumatl.example",
  LUMATL_METRICS_TOKEN: "m".repeat(48),
} as NodeJS.ProcessEnv;

describe("API runtime configuration", () => {
  it("rejects unsafe production defaults and missing dependencies", () => {
    expect(() => readApiRuntimeConfig({ NODE_ENV: "production" })).toThrow(/LUMATL_AUTH_SECRET/);
  });

  it("accepts complete production configuration and normalizes origins", () => {
    expect(readApiRuntimeConfig(productionEnv)).toEqual({
      authSecret: productionEnv.LUMATL_AUTH_SECRET,
      allowedOrigins: ["https://lumatl.example", "https://admin.lumatl.example"],
      metricsToken: productionEnv.LUMATL_METRICS_TOKEN,
    });
  });

  it("keeps test and development configuration available without production secrets", () => {
    expect(readApiRuntimeConfig({ NODE_ENV: "test" })).toEqual({
      authSecret: "lumatl-development-secret-change-me",
      allowedOrigins: [],
      metricsToken: undefined,
    });
  });
});
