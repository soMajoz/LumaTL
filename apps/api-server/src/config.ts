import { createPublicKey } from "node:crypto";

const DEVELOPMENT_AUTH_SECRET = "lumatl-development-secret-change-me";

export type ApiRuntimeConfig = {
  authSecret: string;
  allowedOrigins: readonly string[];
  metricsToken: string | undefined;
  publicRegistrationEnabled: boolean;
};

function splitOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => {
      try {
        const parsed = new URL(origin);
        return parsed.pathname === "/" && !parsed.search && !parsed.hash && !parsed.username && !parsed.password
          ? parsed.origin
          : origin;
      } catch {
        return origin;
      }
    });
}

function isAllowedProductionOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      return false;
    }
    if (parsed.protocol === "https:") return true;
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
    return parsed.protocol === "http:" && ["localhost", "127.0.0.1", "::1", "tauri.localhost"].includes(hostname);
  } catch {
    return false;
  }
}

function isRsaPublicKey(value: string | undefined): boolean {
  if (!value?.trim()) return false;
  const trimmed = value.trim();
  const pem = trimmed.includes("BEGIN")
    ? trimmed
    : Buffer.from(trimmed, "base64").toString("utf8");
  if (pem.includes("PRIVATE KEY")) return false;
  try {
    return createPublicKey(pem).asymmetricKeyType === "rsa";
  } catch {
    return false;
  }
}

function isBase64Url32ByteKey(value: string | undefined): boolean {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === 32
    && decoded.toString("base64url") === value
    && decoded.some((byte) => byte !== 0);
}

export function readApiRuntimeConfig(env: NodeJS.ProcessEnv = process.env): ApiRuntimeConfig {
  const authSecret = env.LUMATL_AUTH_SECRET ?? DEVELOPMENT_AUTH_SECRET;
  const allowedOrigins = splitOrigins(env.LUMATL_ALLOWED_ORIGINS);
  const metricsToken = env.LUMATL_METRICS_TOKEN?.trim() || undefined;
  const smtpPort = Number(env.LUMATL_SMTP_PORT ?? 465);
  const publicUrl = env.LUMATL_PUBLIC_URL?.trim() || "https://lumatl.ru";
  const publicRegistrationEnabled = env.LUMATL_PUBLIC_REGISTRATION_ENABLED?.trim().toLowerCase() === "true";
  if (env.NODE_ENV !== "production") return { authSecret, allowedOrigins, metricsToken, publicRegistrationEnabled };

  const missing: string[] = [];
  if (!env.LUMATL_AUTH_SECRET || env.LUMATL_AUTH_SECRET === DEVELOPMENT_AUTH_SECRET || env.LUMATL_AUTH_SECRET.length < 32) {
    missing.push("LUMATL_AUTH_SECRET (at least 32 random characters)");
  }
  if (!env.DATABASE_URL) missing.push("DATABASE_URL");
  if (!isRsaPublicKey(env.LUMATL_MANIFEST_PUBLIC_KEY)) missing.push("LUMATL_MANIFEST_PUBLIC_KEY (valid RSA public key)");
  if (!isRsaPublicKey(env.LUMATL_LOADER_UPDATE_PUBLIC_KEY)) missing.push("LUMATL_LOADER_UPDATE_PUBLIC_KEY (valid RSA public key)");
  if (!env.LUMATL_RENPY_ADAPTER_RELEASE_SHA256 || !/^[a-f0-9]{64}$/i.test(env.LUMATL_RENPY_ADAPTER_RELEASE_SHA256.trim())) {
    missing.push("LUMATL_RENPY_ADAPTER_RELEASE_SHA256 (64-character SHA-256 hex digest)");
  }
  const previousAdapterDigests = (env.LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256 ?? "").split(",").map((digest) => digest.trim()).filter(Boolean);
  if (previousAdapterDigests.some((digest) => !/^[a-f0-9]{64}$/i.test(digest))) {
    missing.push("LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256 (comma-separated 64-character SHA-256 hex digests)");
  }
  if (!env.LUMATL_BILLING_WEBHOOK_SECRET) missing.push("LUMATL_BILLING_WEBHOOK_SECRET");
  if (!env.LUMATL_S3_BUCKET && !env.LUMATL_ARTIFACT_MASTER_KEY) {
    missing.push("LUMATL_S3_BUCKET or LUMATL_ARTIFACT_MASTER_KEY");
  }
  if (env.LUMATL_S3_BUCKET && !env.LUMATL_S3_KMS_KEY_ID && !env.LUMATL_ARTIFACT_MASTER_KEY) {
    missing.push("LUMATL_ARTIFACT_MASTER_KEY when S3 KMS is not configured");
  }
  if (env.LUMATL_ARTIFACT_MASTER_KEY && !isBase64Url32ByteKey(env.LUMATL_ARTIFACT_MASTER_KEY.trim())) {
    missing.push("LUMATL_ARTIFACT_MASTER_KEY (base64url-encoded 32-byte key)");
  }
  if (allowedOrigins.length === 0) missing.push("LUMATL_ALLOWED_ORIGINS");
  if (allowedOrigins.some((origin) => !isAllowedProductionOrigin(origin))) {
    missing.push("LUMATL_ALLOWED_ORIGINS must use HTTPS (except loopback staging origins)");
  }
  if (!metricsToken || metricsToken.length < 32) missing.push("LUMATL_METRICS_TOKEN (at least 32 random characters)");
  if (publicRegistrationEnabled) {
    if (!env.LUMATL_SMTP_HOST?.trim()) missing.push("LUMATL_SMTP_HOST");
    if (!env.LUMATL_SMTP_USER?.trim()) missing.push("LUMATL_SMTP_USER");
    if (!env.LUMATL_SMTP_PASSWORD) missing.push("LUMATL_SMTP_PASSWORD");
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65_535) missing.push("LUMATL_SMTP_PORT (valid TCP port)");
    if (env.LUMATL_SMTP_FROM && env.LUMATL_SMTP_FROM.toLowerCase() !== "no-reply@lumatl.ru") {
      missing.push("LUMATL_SMTP_FROM must be no-reply@lumatl.ru");
    }
    try {
      const url = new URL(publicUrl);
      if (url.protocol !== "https:" || url.hostname !== "lumatl.ru" || url.pathname !== "/" || url.search || url.hash) {
        missing.push("LUMATL_PUBLIC_URL must be https://lumatl.ru");
      }
    } catch {
      missing.push("LUMATL_PUBLIC_URL must be a valid HTTPS URL");
    }
  }
  if (missing.length > 0) {
    throw new Error(`production configuration invalid: ${missing.join(", ")}`);
  }
  return { authSecret, allowedOrigins, metricsToken, publicRegistrationEnabled };
}
