import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { readApiRuntimeConfig } from "../apps/api-server/src/config";

const { publicKey: manifestPublicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const { publicKey: loaderUpdatePublicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const artifactMasterKey = Buffer.alloc(32, 7).toString("base64url");
const productionEnv = {
  NODE_ENV: "production",
  LUMATL_AUTH_SECRET: "a".repeat(48),
  DATABASE_URL: "postgres://lumatl:secret@db/lumatl",
  LUMATL_MANIFEST_PUBLIC_KEY: manifestPublicKey.export({ type: "spki", format: "pem" }).toString(),
  LUMATL_LOADER_UPDATE_PUBLIC_KEY: loaderUpdatePublicKey.export({ type: "spki", format: "pem" }).toString(),
  LUMATL_RENPY_ADAPTER_RELEASE_SHA256: "a".repeat(64),
  LUMATL_BILLING_WEBHOOK_SECRET: "billing-secret",
  LUMATL_ARTIFACT_MASTER_KEY: artifactMasterKey,
  LUMATL_ALLOWED_ORIGINS: "https://lumatl.example, https://admin.lumatl.example",
  LUMATL_METRICS_TOKEN: "m".repeat(48),
  LUMATL_SMTP_HOST: "smtp.beget.com",
  LUMATL_SMTP_USER: "no-reply@lumatl.ru",
  LUMATL_SMTP_PASSWORD: "smtp-test-only-secret",
  LUMATL_SMTP_PORT: "465",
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
      publicRegistrationEnabled: false,
    });
  });

  it("keeps test and development configuration available without production secrets", () => {
    expect(readApiRuntimeConfig({ NODE_ENV: "test" })).toEqual({
      authSecret: "lumatl-development-secret-change-me",
      allowedOrigins: [],
      metricsToken: undefined,
      publicRegistrationEnabled: false,
    });
  });

  it("requires Beget SMTP only when public registration is enabled", () => {
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_PUBLIC_REGISTRATION_ENABLED: "true",
      LUMATL_SMTP_HOST: undefined,
      LUMATL_SMTP_USER: undefined,
      LUMATL_SMTP_PASSWORD: undefined,
    })).toThrow(/LUMATL_SMTP_HOST/);
    expect(readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_PUBLIC_REGISTRATION_ENABLED: "true",
    }).publicRegistrationEnabled).toBe(true);
  });

  it("rejects non-loopback HTTP origins in production", () => {
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ALLOWED_ORIGINS: "http://admin.lumatl.example",
    })).toThrow(/LUMATL_ALLOWED_ORIGINS must use HTTPS/);
    expect(readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ALLOWED_ORIGINS: "http://localhost:3000/",
    }).allowedOrigins).toEqual(["http://localhost:3000"]);
  });

  it("normalizes origin slashes without changing browser origin matching", () => {
    expect(readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ALLOWED_ORIGINS: "https://admin.lumatl.example/",
    }).allowedOrigins).toEqual(["https://admin.lumatl.example"]);
    expect(readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ALLOWED_ORIGINS: "http://[::1]:3000/",
    }).allowedOrigins).toEqual(["http://[::1]:3000"]);
  });

  it("allows the Tauri localhost origin used by the desktop WebView", () => {
    expect(readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ALLOWED_ORIGINS: "http://tauri.localhost",
    }).allowedOrigins).toEqual(["http://tauri.localhost"]);
  });

  it("rejects production origins with a non-root path", () => {
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ALLOWED_ORIGINS: "https://admin.lumatl.example/control",
    })).toThrow(/LUMATL_ALLOWED_ORIGINS must use HTTPS/);
  });

  it("normalizes surrounding whitespace for the artifact master key", () => {
    expect(readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ARTIFACT_MASTER_KEY: `  ${artifactMasterKey}  `,
    })).toMatchObject({ authSecret: productionEnv.LUMATL_AUTH_SECRET });
  });

  it("rejects a missing or malformed signed adapter release digest", () => {
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_RENPY_ADAPTER_RELEASE_SHA256: "development-renpy-adapter-signature",
    })).toThrow(/LUMATL_RENPY_ADAPTER_RELEASE_SHA256/);
  });

  it("rejects malformed previous adapter compatibility digests", () => {
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256: "old-release",
    })).toThrow(/LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256/);
  });

  it("rejects malformed RSA verification keys", () => {
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_MANIFEST_PUBLIC_KEY: "not-a-public-key",
    })).toThrow(/LUMATL_MANIFEST_PUBLIC_KEY/);
  });

  it("rejects private keys and malformed artifact master keys", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_LOADER_UPDATE_PUBLIC_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    })).toThrow(/LUMATL_LOADER_UPDATE_PUBLIC_KEY/);
    expect(() => readApiRuntimeConfig({
      ...productionEnv,
      LUMATL_ARTIFACT_MASTER_KEY: "not-a-32-byte-key",
    })).toThrow(/LUMATL_ARTIFACT_MASTER_KEY/);
  });
});
