const DEVELOPMENT_AUTH_SECRET = "lumatl-development-secret-change-me";

export type ApiRuntimeConfig = {
  authSecret: string;
  allowedOrigins: readonly string[];
  metricsToken: string | undefined;
};

function splitOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function readApiRuntimeConfig(env: NodeJS.ProcessEnv = process.env): ApiRuntimeConfig {
  const authSecret = env.LUMATL_AUTH_SECRET ?? DEVELOPMENT_AUTH_SECRET;
  const allowedOrigins = splitOrigins(env.LUMATL_ALLOWED_ORIGINS);
  const metricsToken = env.LUMATL_METRICS_TOKEN?.trim() || undefined;
  if (env.NODE_ENV !== "production") return { authSecret, allowedOrigins, metricsToken };

  const missing: string[] = [];
  if (!env.LUMATL_AUTH_SECRET || env.LUMATL_AUTH_SECRET === DEVELOPMENT_AUTH_SECRET || env.LUMATL_AUTH_SECRET.length < 32) {
    missing.push("LUMATL_AUTH_SECRET (at least 32 random characters)");
  }
  if (!env.DATABASE_URL) missing.push("DATABASE_URL");
  if (!env.LUMATL_MANIFEST_PUBLIC_KEY) missing.push("LUMATL_MANIFEST_PUBLIC_KEY");
  if (!env.LUMATL_LOADER_UPDATE_PUBLIC_KEY) missing.push("LUMATL_LOADER_UPDATE_PUBLIC_KEY");
  if (!env.LUMATL_BILLING_WEBHOOK_SECRET) missing.push("LUMATL_BILLING_WEBHOOK_SECRET");
  if (!env.LUMATL_S3_BUCKET && !env.LUMATL_ARTIFACT_MASTER_KEY) {
    missing.push("LUMATL_S3_BUCKET or LUMATL_ARTIFACT_MASTER_KEY");
  }
  if (env.LUMATL_S3_BUCKET && !env.LUMATL_S3_KMS_KEY_ID && !env.LUMATL_ARTIFACT_MASTER_KEY) {
    missing.push("LUMATL_ARTIFACT_MASTER_KEY when S3 KMS is not configured");
  }
  if (allowedOrigins.length === 0) missing.push("LUMATL_ALLOWED_ORIGINS");
  if (!metricsToken || metricsToken.length < 32) missing.push("LUMATL_METRICS_TOKEN (at least 32 random characters)");
  if (missing.length > 0) {
    throw new Error(`production configuration invalid: ${missing.join(", ")}`);
  }
  return { authSecret, allowedOrigins, metricsToken };
}
