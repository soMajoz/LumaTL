import { randomUUID } from "node:crypto";
import type { SubscriptionTier } from "@lumatl/shared-types";
import { hashPassword } from "../auth.js";

export type BootstrapClient = {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: readonly Record<string, unknown>[] }>;
};

export async function bootstrapSuperAdmin(
  client: BootstrapClient,
  input: { email: string; password: string; subscription_tier?: SubscriptionTier; user_id?: string },
): Promise<{ user_id: string; email: string }> {
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes("@")) throw new Error("a valid bootstrap email is required");
  const userId = input.user_id?.trim() || `user-${randomUUID()}`;
  const passwordHash = hashPassword(input.password);
  const tier = input.subscription_tier ?? "premium";

  await client.query(
    `INSERT INTO users (id, email, password_hash, active, email_verified_at)
     VALUES ($1, $2, $3, TRUE, NOW())
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, active = TRUE,
       email_verified_at = COALESCE(users.email_verified_at, NOW()),
       auth_version = users.auth_version + 1, updated_at = NOW()`,
    [userId, email, passwordHash],
  );
  const result = await client.query("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email]);
  const persistedUserId = String(result.rows[0]?.id ?? userId);
  await client.query(
    `INSERT INTO user_roles (user_id, role)
     VALUES ($1, 'super_admin')
     ON CONFLICT (user_id, role) DO NOTHING`,
    [persistedUserId],
  );
  await client.query(
    `INSERT INTO subscriptions (id, user_id, tier, status, starts_at)
     VALUES ($1, $2, $3, 'active', NOW())
     ON CONFLICT (id) DO UPDATE
       SET tier = EXCLUDED.tier, status = 'active', ends_at = NULL, updated_at = NOW()`,
    [`subscription-${persistedUserId}`, persistedUserId, tier],
  );
  return { user_id: persistedUserId, email };
}
