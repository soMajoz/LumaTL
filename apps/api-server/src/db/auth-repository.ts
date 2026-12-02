import { randomUUID } from "node:crypto";
import type { AuthStore, AuthUserRecord } from "../auth.js";
import { hashOpaqueToken } from "../auth.js";
import type { DeviceRecord, LaunchJournalEntry, LaunchSession, StaffTitleScope, SubscriptionEvent, SubscriptionStatus, SubscriptionTier, SystemRole } from "@lumatl/shared-types";
import type { ProfileAvatarId } from "@lumatl/shared-types";
import { withTransaction, type QueryRunner, type TransactionClient } from "./transaction.js";
import { insertLaunchJournal } from "./installation-repository.js";
import { insertAuditEvent } from "./audit-repository.js";

export type AuthRepositoryClient = TransactionClient;

export type PersistentAdminUser = {
  id: string;
  email: string;
  account_active: boolean;
  email_verified: boolean;
  roles: SystemRole[];
  assigned_game_ids: string[];
  title_scopes: StaffTitleScope[];
  subscription_tier: SubscriptionTier;
  subscription_status: SubscriptionStatus;
};

export async function listPersistentAdminUsers(client: AuthRepositoryClient): Promise<PersistentAdminUser[]> {
  const result = await client.query(`
    SELECT u.id, u.email, u.active, u.email_verified_at,
           COALESCE(
             (SELECT array_agg(user_role.role ORDER BY user_role.role)
                FROM user_roles user_role
               WHERE user_role.user_id = u.id),
             ARRAY['customer']::text[]
           ) AS roles,
           COALESCE(
             (SELECT json_agg(json_build_object('game_id', scope.game_id, 'role', scope.role)
                              ORDER BY scope.game_id, scope.role)
                FROM (
                  SELECT game_id, role
                    FROM staff_title_scopes
                   WHERE user_id = u.id AND status = 'active'
                  UNION
                  SELECT game_id, 'publisher' AS role
                    FROM publisher_title_scopes
                   WHERE publisher_id = u.id AND status = 'active'
                ) scope),
             '[]'::json
           ) AS title_scopes,
           subscription.tier, subscription.status
      FROM users u
      LEFT JOIN LATERAL (
        SELECT tier, status
          FROM subscriptions
         WHERE user_id = u.id
         ORDER BY updated_at DESC
         LIMIT 1
      ) subscription ON TRUE
     ORDER BY u.created_at DESC, u.id
  `);

  return result.rows.map((row) => {
    const roles = Array.isArray(row.roles) ? row.roles as SystemRole[] : ["customer" as SystemRole];
    const titleScopes = Array.isArray(row.title_scopes)
      ? row.title_scopes as StaffTitleScope[]
      : [];
    const activeTitleScopes = titleScopes.filter((scope) => roles.includes(scope.role));
    return {
      id: String(row.id),
      email: String(row.email),
      account_active: Boolean(row.active),
      email_verified: row.email_verified_at !== null && row.email_verified_at !== undefined,
      roles,
      assigned_game_ids: [...new Set(activeTitleScopes.map((scope) => scope.game_id))],
      title_scopes: activeTitleScopes,
      subscription_tier: (row.tier ?? "free") as SubscriptionTier,
      subscription_status: (row.status ?? "cancelled") as SubscriptionStatus,
    };
  });
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export async function loadAuthStore(client: AuthRepositoryClient, store: AuthStore): Promise<void> {
  const [users, roles, scopes, devices, refreshTokens, launchSessions, revokedSessions] = await Promise.all([
    client.query(`
      SELECT u.id, u.email, u.password_hash, u.active, u.email_verified_at, u.profile_avatar_id, u.auth_version,
             s.tier, s.status, s.ends_at
        FROM users u
        LEFT JOIN LATERAL (
          SELECT tier, status, ends_at
            FROM subscriptions
           WHERE user_id = u.id
           ORDER BY updated_at DESC
           LIMIT 1
        ) s ON TRUE
       ORDER BY u.id
    `),
    client.query("SELECT user_id, role FROM user_roles ORDER BY user_id, role"),
    client.query(`
      SELECT user_id, game_id, role
        FROM staff_title_scopes
       WHERE status = 'active'
      UNION
      SELECT publisher_id AS user_id, game_id, 'publisher' AS role
        FROM publisher_title_scopes
       WHERE status = 'active'
       ORDER BY user_id, game_id, role
    `),
    client.query("SELECT id, user_id, name, fingerprint, status, first_seen_at, last_seen_at FROM devices"),
    client.query("SELECT token_hash, user_id, device_id, expires_at FROM refresh_tokens WHERE revoked_at IS NULL"),
    client.query("SELECT id, user_id, device_id, game_id, game_version, release_id, installation_id, status, created_at, expires_at, provider_token_hash FROM launch_sessions"),
    client.query("SELECT session_id, revoked_at FROM revoked_access_sessions"),
  ]);

  const rolesByUser = new Map<string, SystemRole[]>();
  for (const row of roles.rows) {
    const role = row.role as SystemRole;
    if (!rolesByUser.has(String(row.user_id))) rolesByUser.set(String(row.user_id), []);
    rolesByUser.get(String(row.user_id))!.push(role);
  }
  const gamesByPublisher = new Map<string, string[]>();
  const titleScopesByUser = new Map<string, Array<import("@lumatl/shared-types").StaffTitleScope>>();
  for (const row of scopes.rows) {
    const userId = String(row.user_id);
    const gameId = String(row.game_id);
    if (!gamesByPublisher.has(userId)) gamesByPublisher.set(userId, []);
    if (!gamesByPublisher.get(userId)!.includes(gameId)) gamesByPublisher.get(userId)!.push(gameId);
    const role = (row.role ?? "publisher") as import("@lumatl/shared-types").StaffTitleRole;
    const scopesForUser = titleScopesByUser.get(userId) ?? [];
    if (!scopesForUser.some((scope) => scope.game_id === gameId && scope.role === role)) {
      scopesForUser.push({ game_id: gameId, role });
    }
    titleScopesByUser.set(userId, scopesForUser);
  }

  store.users.clear();
  for (const row of users.rows) {
    const id = String(row.id);
    const rolesForUser = rolesByUser.get(id) ?? ["customer"];
    const activeScopes = (titleScopesByUser.get(id) ?? []).filter((scope) => rolesForUser.includes(scope.role));
    const user: AuthUserRecord = {
      id,
      email: String(row.email),
      active: Boolean(row.active),
      email_verified: row.email_verified_at === undefined ? true : Boolean(row.email_verified_at),
      profile_avatar_id: row.profile_avatar_id == null ? null : row.profile_avatar_id as ProfileAvatarId,
      password_hash: String(row.password_hash),
      auth_version: Number(row.auth_version ?? 0),
      subscription_tier: (row.tier ?? "free") as SubscriptionTier,
      subscription_status: (row.status ?? "cancelled") as SubscriptionStatus,
      subscription_ends_at: row.ends_at ? new Date(String(row.ends_at)).toISOString() : undefined,
      roles: rolesForUser,
      assigned_game_ids: [...new Set(activeScopes.map((scope) => scope.game_id))],
      title_scopes: activeScopes,
    };
    store.users.set(id, user);
  }

  store.devices.clear();
  for (const row of devices.rows) {
    const device: DeviceRecord = {
      id: String(row.id),
      user_id: String(row.user_id),
      name: String(row.name),
      fingerprint: String(row.fingerprint),
      status: row.status as DeviceRecord["status"],
      first_seen_at: iso(row.first_seen_at),
      last_seen_at: iso(row.last_seen_at),
    };
    store.devices.set(device.id, device);
  }

  store.refreshTokens.clear();
  for (const row of refreshTokens.rows) {
    store.refreshTokens.set(String(row.token_hash), {
      user_id: String(row.user_id),
      device_id: String(row.device_id),
      expires_at: Date.parse(iso(row.expires_at)),
    });
  }

  store.launchSessions.clear();
  store.providerTokenHashes.clear();
  store.revokedAccessSessions.clear();
  for (const row of revokedSessions.rows) {
    store.revokedAccessSessions.set(String(row.session_id), Date.parse(iso(row.revoked_at)) + 15 * 60 * 1000);
  }
  for (const row of launchSessions.rows) {
    const session: LaunchSession = {
      id: String(row.id),
      user_id: String(row.user_id),
      device_id: String(row.device_id),
      game_id: String(row.game_id),
      game_version: String(row.game_version),
      release_id: String(row.release_id),
      installation_id: row.installation_id ? String(row.installation_id) : undefined,
      status: row.status as LaunchSession["status"],
      created_at: iso(row.created_at),
      expires_at: iso(row.expires_at),
    };
    store.launchSessions.set(session.id, session);
    if (session.status === "active" && typeof row.provider_token_hash === "string" && row.provider_token_hash.trim()) {
      store.providerTokenHashes.set(session.id, row.provider_token_hash);
    }
  }
}

export async function insertUser(client: AuthRepositoryClient, user: AuthUserRecord): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      "INSERT INTO users (id, email, password_hash, active, email_verified_at) VALUES ($1, $2, $3, TRUE, $4)",
      [user.id, user.email, user.password_hash, user.email_verified ? new Date().toISOString() : null],
    );
    await runner.query("INSERT INTO user_roles (user_id, role) VALUES ($1, $2)", [user.id, user.roles[0] ?? "customer"]);
    await runner.query(
      "INSERT INTO subscriptions (id, user_id, tier, status, starts_at) VALUES ($1, $2, $3, $4, NOW())",
      [`subscription-${user.id}`, user.id, user.subscription_tier, user.subscription_status],
    );
  });
}

export async function updateProfileAvatar(client: AuthRepositoryClient, userId: string, avatarId: ProfileAvatarId | null): Promise<boolean> {
  const result = await client.query(
    "UPDATE users SET profile_avatar_id = $2, updated_at = NOW() WHERE id = $1 RETURNING id",
    [userId, avatarId],
  );
  return result.rows.length > 0;
}

export async function insertRefreshToken(client: AuthRepositoryClient, token: string, record: { user_id: string; device_id: string; expires_at: number }): Promise<void> {
  const tokenHash = hashOpaqueToken(token);
  await client.query(
    `INSERT INTO refresh_tokens (id, user_id, device_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at, revoked_at = NULL`,
    [`refresh-${tokenHash}`, record.user_id, record.device_id, tokenHash, new Date(record.expires_at).toISOString()],
  );
}

export async function persistLogin(
  client: AuthRepositoryClient,
  device: DeviceRecord,
  refreshToken: string,
  refreshRecord: { user_id: string; device_id: string; expires_at: number },
): Promise<DeviceRecord | null> {
  return withTransaction(client, async (runner) => {
    const result = await runner.query(
      `INSERT INTO devices (id, user_id, name, fingerprint, status, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id, fingerprint) DO UPDATE
         SET name = EXCLUDED.name, status = EXCLUDED.status, last_seen_at = EXCLUDED.last_seen_at
         WHERE devices.status = 'active'
       RETURNING id, user_id, name, fingerprint, status, first_seen_at, last_seen_at`,
      [device.id, device.user_id, device.name, device.fingerprint, device.status, device.first_seen_at, device.last_seen_at],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0];
    const persistedDevice: DeviceRecord = {
      id: String(row.id),
      user_id: String(row.user_id ?? device.user_id),
      name: String(row.name ?? device.name),
      fingerprint: String(row.fingerprint ?? device.fingerprint),
      status: row.status as DeviceRecord["status"],
      first_seen_at: iso(row.first_seen_at ?? device.first_seen_at),
      last_seen_at: iso(row.last_seen_at ?? device.last_seen_at),
    };
    await insertRefreshToken(runner, refreshToken, { ...refreshRecord, device_id: persistedDevice.id });
    return persistedDevice;
  });
}

export async function revokeRefreshToken(client: AuthRepositoryClient, token: string): Promise<void> {
  await client.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1", [hashOpaqueToken(token)]);
}

export async function revokeAccessSession(client: AuthRepositoryClient, sessionId: string, userId: string): Promise<void> {
  await client.query(
    "INSERT INTO revoked_access_sessions (session_id, user_id) VALUES ($1, $2) ON CONFLICT (session_id) DO NOTHING",
    [sessionId, userId],
  );
}

export async function insertLaunchSession(client: AuthRepositoryClient, session: LaunchSession): Promise<void> {
  await client.query(
    `INSERT INTO launch_sessions (id, user_id, device_id, game_id, release_id, installation_id, game_version, status, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [session.id, session.user_id, session.device_id, session.game_id, session.release_id, session.installation_id ?? null, session.game_version, session.status, session.created_at, session.expires_at],
  );
}

export async function insertLaunchSessionWithJournal(
  client: AuthRepositoryClient,
  session: LaunchSession,
  journalEntries: readonly LaunchJournalEntry[],
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await insertLaunchSession(runner, session);
    for (const entry of journalEntries) await insertLaunchJournal(runner, entry);
  });
}

export async function updateLaunchSession(client: AuthRepositoryClient, session: LaunchSession): Promise<void> {
  await client.query(
    `UPDATE launch_sessions
        SET status = $1,
            expires_at = $2,
            provider_token_hash = CASE WHEN $1 = 'active' THEN provider_token_hash ELSE NULL END,
            artifact_issued_at = CASE WHEN $1 = 'active' THEN artifact_issued_at ELSE NULL END,
            closed_at = CASE WHEN $1 = 'closed' THEN $2 ELSE closed_at END
      WHERE id = $3`,
    [session.status, session.expires_at, session.id],
  );
}

export async function loadLaunchSessionAccess(
  client: AuthRepositoryClient,
  sessionId: string,
): Promise<{ session: LaunchSession; provider_token_hash: string | null } | null> {
  const result = await client.query(
    `SELECT id, user_id, device_id, game_id, game_version, release_id,
            installation_id, status, created_at, expires_at, provider_token_hash
       FROM launch_sessions
      WHERE id = $1`,
    [sessionId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    session: {
      id: String(row.id),
      user_id: String(row.user_id),
      device_id: String(row.device_id),
      game_id: String(row.game_id),
      game_version: String(row.game_version),
      release_id: String(row.release_id),
      installation_id: row.installation_id ? String(row.installation_id) : undefined,
      status: row.status as LaunchSession["status"],
      created_at: iso(row.created_at),
      expires_at: iso(row.expires_at),
    },
    provider_token_hash: typeof row.provider_token_hash === "string" ? row.provider_token_hash : null,
  };
}

export async function isAccessSessionActive(
  client: AuthRepositoryClient,
  input: { userId: string; deviceId: string; sessionId: string },
): Promise<boolean> {
  const state = await loadAccessSessionState(client, input);
  return state?.active ?? false;
}

export async function loadAccessSessionState(
  client: AuthRepositoryClient,
  input: { userId: string; deviceId: string; sessionId: string; authVersion?: number },
): Promise<{
  active: boolean;
  auth_version?: number;
  subscription_tier: SubscriptionTier;
  subscription_status: SubscriptionStatus;
  subscription_ends_at?: string;
  roles: SystemRole[];
  title_scopes: StaffTitleScope[];
} | null> {
  const result = await client.query(
    `SELECT u.email_verified_at, u.auth_version, subscription.tier, subscription.status, subscription.ends_at,
            COALESCE(
              (SELECT array_agg(role ORDER BY role) FROM user_roles WHERE user_id = u.id),
              ARRAY['customer']::text[]
            ) AS roles,
            COALESCE(
              (SELECT jsonb_agg(jsonb_build_object('game_id', scope.game_id, 'role', scope.role) ORDER BY scope.game_id, scope.role)
                 FROM (
                   SELECT game_id, role
                     FROM staff_title_scopes
                    WHERE user_id = u.id AND status = 'active'
                   UNION
                   SELECT game_id, 'publisher' AS role
                     FROM publisher_title_scopes
                    WHERE publisher_id = u.id AND status = 'active'
                 ) scope),
              '[]'::jsonb
            ) AS title_scopes
        FROM users u
        JOIN devices d ON d.user_id = u.id
        JOIN LATERAL (
          SELECT tier, status, ends_at
            FROM subscriptions
           WHERE user_id = u.id
           ORDER BY updated_at DESC
          LIMIT 1
       ) subscription ON TRUE
      WHERE u.id = $1
        AND u.active = TRUE
        AND u.email_verified_at IS NOT NULL
        AND d.id = $2
        AND d.status = 'active'
        AND subscription.status = 'active'
        AND (subscription.ends_at IS NULL OR subscription.ends_at > NOW())
        AND NOT EXISTS (
          SELECT 1
            FROM revoked_access_sessions revoked
           WHERE revoked.session_id = $3
        )
        ${input.authVersion === undefined ? "" : "AND u.auth_version = $4"}`,
    input.authVersion === undefined
      ? [input.userId, input.deviceId, input.sessionId]
      : [input.userId, input.deviceId, input.sessionId, input.authVersion],
  );
  const row = result.rows[0];
  if (!row) return null;
  const subscriptionStatus = row.status as SubscriptionStatus;
  const endsAt = row.ends_at ? iso(row.ends_at) : undefined;
  const roles: SystemRole[] = Array.isArray(row.roles) ? row.roles as SystemRole[] : ["customer"];
  const titleScopes = Array.isArray(row.title_scopes) ? row.title_scopes as StaffTitleScope[] : [];
  return {
    active: subscriptionStatus === "active"
      && (!endsAt || Date.parse(endsAt) > Date.now()),
    ...(row.auth_version === undefined ? {} : { auth_version: Number(row.auth_version) }),
    subscription_tier: row.tier as SubscriptionTier,
    subscription_status: subscriptionStatus,
    ...(endsAt ? { subscription_ends_at: endsAt } : {}),
    roles,
    title_scopes: titleScopes,
  };
}

export async function loadLoginState(
  client: AuthRepositoryClient,
  email: string,
): Promise<{
  user_id: string;
  email: string;
  password_hash: string;
  auth_version: number;
  email_verified: boolean;
  subscription_tier: SubscriptionTier;
  subscription_status: SubscriptionStatus;
  subscription_ends_at?: string;
  roles: SystemRole[];
  title_scopes: Array<{ game_id: string; role: "translator" | "publisher" | "reviewer" }>;
} | null> {
  const result = await client.query(
    `SELECT u.id, u.email, u.password_hash, u.email_verified_at, u.auth_version,
            subscription.tier, subscription.status, subscription.ends_at,
            COALESCE(
              (SELECT array_agg(role ORDER BY role) FROM user_roles WHERE user_id = u.id),
              ARRAY['customer']::text[]
            ) AS roles,
            COALESCE(
              (SELECT jsonb_agg(jsonb_build_object('game_id', scope.game_id, 'role', scope.role) ORDER BY scope.game_id, scope.role)
                 FROM (
                   SELECT game_id, role
                     FROM staff_title_scopes
                    WHERE user_id = u.id AND status = 'active'
                   UNION
                   SELECT game_id, 'publisher' AS role
                     FROM publisher_title_scopes
                    WHERE publisher_id = u.id AND status = 'active'
                 ) scope),
              '[]'::jsonb
            ) AS title_scopes
       FROM users u
       JOIN LATERAL (
         SELECT tier, status, ends_at
           FROM subscriptions
          WHERE user_id = u.id
          ORDER BY updated_at DESC
          LIMIT 1
      ) subscription ON TRUE
      WHERE u.active = TRUE
        AND LOWER(u.email) = LOWER($1)
      LIMIT 1`,
    [email],
  );
  const row = result.rows[0];
  if (!row) return null;
  const endsAt = row.ends_at ? iso(row.ends_at) : undefined;
  const roles = Array.isArray(row.roles) ? row.roles as SystemRole[] : ["customer" as const];
  const titleScopes = Array.isArray(row.title_scopes)
    ? row.title_scopes as Array<{ game_id: string; role: "translator" | "publisher" | "reviewer" }>
    : [];
  return {
    user_id: String(row.id),
    email: String(row.email),
    password_hash: String(row.password_hash),
    auth_version: Number(row.auth_version ?? 0),
    email_verified: row.email_verified_at === undefined ? true : Boolean(row.email_verified_at),
    subscription_tier: row.tier as SubscriptionTier,
    subscription_status: row.status as SubscriptionStatus,
    ...(endsAt ? { subscription_ends_at: endsAt } : {}),
    roles,
    title_scopes: titleScopes,
  };
}

export async function insertPublicUser(
  client: AuthRepositoryClient,
  user: AuthUserRecord,
  verificationTokenHash: string,
  verificationExpiresAt: string,
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `INSERT INTO users (id, email, password_hash, active, email_verified_at)
       VALUES ($1, $2, $3, TRUE, NULL)`,
      [user.id, user.email, user.password_hash],
    );
    await runner.query(
      "INSERT INTO user_roles (user_id, role) VALUES ($1, 'customer')",
      [user.id],
    );
    await runner.query(
      "INSERT INTO subscriptions (id, user_id, tier, status, starts_at) VALUES ($1, $2, 'free', 'active', NOW())",
      [`subscription-${user.id}`, user.id],
    );
    await runner.query(
      `INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, $3)`,
      [verificationTokenHash, user.id, verificationExpiresAt],
    );
  });
}

export async function createEmailVerificationToken(
  client: AuthRepositoryClient,
  userId: string,
  tokenHash: string,
  expiresAt: string,
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`email-verification:${userId}`]);
    await runner.query(
      "UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL",
      [userId],
    );
    await runner.query(
      "INSERT INTO email_verification_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
      [tokenHash, userId, expiresAt],
    );
  });
}

export async function consumeEmailVerificationToken(
  client: AuthRepositoryClient,
  tokenHash: string,
): Promise<string | null> {
  return withTransaction(client, async (runner) => {
    const result = await runner.query(
      `UPDATE email_verification_tokens
          SET used_at = NOW()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
      RETURNING user_id`,
      [tokenHash],
    );
    const userId = result.rows[0]?.user_id;
    if (!userId) return null;
    await runner.query(
      "UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW() WHERE id = $1",
      [userId],
    );
    return String(userId);
  });
}

export async function loadAccountByEmail(
  client: AuthRepositoryClient,
  email: string,
): Promise<{ id: string; email: string; email_verified: boolean } | null> {
  const result = await client.query(
    `SELECT id, email, email_verified_at
       FROM users
      WHERE active = TRUE AND LOWER(email) = LOWER($1)
      LIMIT 1`,
    [email],
  );
  const row = result.rows[0];
  return row
    ? { id: String(row.id), email: String(row.email), email_verified: row.email_verified_at === undefined ? true : Boolean(row.email_verified_at) }
    : null;
}

export async function createPasswordResetToken(
  client: AuthRepositoryClient,
  userId: string,
  tokenHash: string,
  expiresAt: string,
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`password-reset:${userId}`]);
    await runner.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    await runner.query(
      "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL",
      [userId],
    );
    await runner.query(
      "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
      [tokenHash, userId, expiresAt],
    );
  });
}

async function closeActiveLaunchSessionsForPasswordChange(
  runner: QueryRunner,
  userId: string,
  reason: "password_reset" | "password_changed",
  closedAt: string,
): Promise<void> {
  const sessions = await runner.query(
    `UPDATE launch_sessions
        SET status = 'closed',
            expires_at = $2,
            closed_at = $2,
            provider_token_hash = NULL,
            artifact_issued_at = NULL
      WHERE user_id = $1 AND status = 'active'
      RETURNING id`,
    [userId, closedAt],
  );
  for (const row of sessions.rows) {
    await insertLaunchJournal(runner, {
      id: `journal-${randomUUID()}`,
      launch_session_id: String(row.id),
      user_id: userId,
      stage: "session_closed",
      details: { reason },
      created_at: closedAt,
    });
  }
}

export async function consumePasswordResetToken(
  client: AuthRepositoryClient,
  tokenHash: string,
  passwordHash: string,
): Promise<{ user_id: string; auth_version: number } | null> {
  return withTransaction(client, async (runner) => {
    const account = await runner.query(
      "SELECT id FROM users WHERE active = TRUE AND email_verified_at IS NOT NULL AND id = (SELECT user_id FROM password_reset_tokens WHERE token_hash = $1) FOR UPDATE",
      [tokenHash],
    );
    if (account.rows.length === 0) return null;
    const result = await runner.query(
      `UPDATE password_reset_tokens
          SET used_at = NOW()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
      RETURNING user_id`,
      [tokenHash],
    );
    const userId = result.rows[0]?.user_id;
    if (!userId) return null;
    const updated = await runner.query(
      "UPDATE users SET password_hash = $1, auth_version = auth_version + 1, updated_at = NOW() WHERE id = $2 AND active = TRUE AND email_verified_at IS NOT NULL RETURNING auth_version",
      [passwordHash, userId],
    );
    if (updated.rows.length === 0) throw new Error("password reset account became inactive");
    await runner.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [userId],
    );
    await closeActiveLaunchSessionsForPasswordChange(runner, String(userId), "password_reset", new Date().toISOString());
    return { user_id: String(userId), auth_version: Number(updated.rows[0].auth_version) };
  });
}

export async function updatePassword(
  client: AuthRepositoryClient,
  userId: string,
  passwordHash: string,
): Promise<number> {
  return withTransaction(client, async (runner) => {
    const account = await runner.query(
      "SELECT id FROM users WHERE id = $1 AND active = TRUE AND email_verified_at IS NOT NULL FOR UPDATE",
      [userId],
    );
    if (account.rows.length === 0) throw new Error("password change account became inactive");
    const updated = await runner.query(
      "UPDATE users SET password_hash = $1, auth_version = auth_version + 1, updated_at = NOW() WHERE id = $2 AND active = TRUE AND email_verified_at IS NOT NULL RETURNING auth_version",
      [passwordHash, userId],
    );
    if (updated.rows.length === 0) throw new Error("password change account became inactive");
    await runner.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [userId],
    );
    await closeActiveLaunchSessionsForPasswordChange(runner, userId, "password_changed", new Date().toISOString());
    return Number(updated.rows[0].auth_version);
  });
}

export async function loadAccountDevices(
  client: AuthRepositoryClient,
  userId: string,
): Promise<DeviceRecord[]> {
  const result = await client.query(
    `SELECT id, user_id, name, fingerprint, status, first_seen_at, last_seen_at
       FROM devices
      WHERE user_id = $1
      ORDER BY last_seen_at DESC`,
    [userId],
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    fingerprint: String(row.fingerprint),
    status: row.status as DeviceRecord["status"],
    first_seen_at: iso(row.first_seen_at),
    last_seen_at: iso(row.last_seen_at),
  }));
}

export async function revokeAccountDevice(
  client: AuthRepositoryClient,
  input: {
    userId: string;
    deviceId: string;
    at: string;
    auditId: string;
  },
): Promise<string[] | null> {
  return withTransaction(client, async (runner) => {
    const revoked = await runner.query(
      `UPDATE devices
          SET status = 'revoked', last_seen_at = $3
        WHERE id = $1 AND user_id = $2
      RETURNING id`,
      [input.deviceId, input.userId, input.at],
    );
    if (revoked.rows.length === 0) return null;
    await runner.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE device_id = $1 AND revoked_at IS NULL",
      [input.deviceId],
    );
    const sessions = await runner.query(
      `UPDATE launch_sessions
          SET status = 'closed',
              expires_at = $3,
              closed_at = $3,
              provider_token_hash = NULL,
              artifact_issued_at = NULL
        WHERE device_id = $1 AND user_id = $2 AND status = 'active'
      RETURNING id`,
      [input.deviceId, input.userId, input.at],
    );
    const sessionIds = sessions.rows.map((row) => String(row.id));
    for (const sessionId of sessionIds) {
      await insertLaunchJournal(runner, {
        id: `journal-${randomUUID()}`,
        launch_session_id: sessionId,
        user_id: input.userId,
        stage: "session_closed",
        details: { reason: "device_revoked" },
        created_at: input.at,
      });
    }
    await insertAuditEvent(runner, {
      id: input.auditId,
      actor_id: input.userId,
      event_type: "device_revoked",
      target_type: "device",
      target_id: input.deviceId,
      details: {},
    });
    return sessionIds;
  });
}

export async function loadAccountInstallations(
  client: AuthRepositoryClient,
  userId: string,
): Promise<import("@lumatl/shared-types").GameInstallation[]> {
  const result = await client.query(
    `SELECT id, user_id, device_id, game_id, path, executable_path, detected_version,
            fingerprint, status, last_verified_at, created_at, updated_at
       FROM game_installations
      WHERE user_id = $1
      ORDER BY updated_at DESC`,
    [userId],
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    user_id: String(row.user_id),
    device_id: String(row.device_id),
    game_id: String(row.game_id),
    path: String(row.path),
    executable_path: String(row.executable_path),
    detected_version: String(row.detected_version),
    fingerprint: String(row.fingerprint),
    status: row.status as import("@lumatl/shared-types").GameInstallation["status"],
    last_verified_at: iso(row.last_verified_at),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  }));
}

export async function loadRefreshTokenState(
  client: AuthRepositoryClient,
  tokenHash: string,
): Promise<{
  user_id: string;
  device_id: string;
  device: DeviceRecord;
  expires_at: number;
  subscription_tier: SubscriptionTier;
  subscription_status: SubscriptionStatus;
  auth_version: number;
  subscription_ends_at?: string;
} | null> {
  const result = await client.query(
    `SELECT rt.user_id, rt.device_id, rt.expires_at,
            u.email_verified_at, u.auth_version,
            d.id AS persisted_device_id, d.name AS device_name,
            d.fingerprint AS device_fingerprint, d.status AS device_status,
            d.first_seen_at, d.last_seen_at,
            subscription.tier, subscription.status, subscription.ends_at
       FROM refresh_tokens rt
       JOIN users u ON u.id = rt.user_id
       JOIN devices d ON d.id = rt.device_id AND d.user_id = rt.user_id
       JOIN LATERAL (
         SELECT tier, status, ends_at
           FROM subscriptions
          WHERE user_id = u.id
          ORDER BY updated_at DESC
          LIMIT 1
       ) subscription ON TRUE
      WHERE rt.token_hash = $1
        AND rt.revoked_at IS NULL
        AND rt.expires_at > NOW()
        AND u.active = TRUE
        AND u.email_verified_at IS NOT NULL
        AND d.status = 'active'
        AND subscription.status = 'active'
        AND (subscription.ends_at IS NULL OR subscription.ends_at > NOW())`,
    [tokenHash],
  );
  const row = result.rows[0];
  if (!row) return null;
  const endsAt = row.ends_at ? iso(row.ends_at) : undefined;
  return {
    user_id: String(row.user_id),
    device_id: String(row.device_id),
    device: {
      id: String(row.persisted_device_id),
      user_id: String(row.user_id),
      name: String(row.device_name),
      fingerprint: String(row.device_fingerprint),
      status: row.device_status as DeviceRecord["status"],
      first_seen_at: iso(row.first_seen_at),
      last_seen_at: iso(row.last_seen_at),
    },
    expires_at: Date.parse(iso(row.expires_at)),
    subscription_tier: row.tier as SubscriptionTier,
    subscription_status: row.status as SubscriptionStatus,
    auth_version: Number(row.auth_version ?? 0),
    ...(endsAt ? { subscription_ends_at: endsAt } : {}),
  };
}

export async function updateProviderTokenHash(client: AuthRepositoryClient, sessionId: string, providerTokenHash: string, issuedAt: string): Promise<boolean> {
  const result = await client.query(
    `UPDATE launch_sessions
        SET provider_token_hash = $1
      WHERE id = $2
        AND status = 'active'
        AND expires_at > NOW()
        AND artifact_issued_at = $3
      RETURNING id`,
    [providerTokenHash, sessionId, issuedAt],
  );
  return result.rows.length > 0;
}

export async function finalizeProviderGrant(
  client: AuthRepositoryClient,
  sessionId: string,
  providerTokenHash: string,
  issuedAt: string,
  journal: LaunchJournalEntry,
): Promise<boolean> {
  return withTransaction(client, async (runner) => {
    const updated = await runner.query(
      `UPDATE launch_sessions
          SET provider_token_hash = $1
        WHERE id = $2
          AND status = 'active'
          AND expires_at > NOW()
          AND artifact_issued_at = $3
        RETURNING id`,
      [providerTokenHash, sessionId, issuedAt],
    );
    if (updated.rows.length === 0) return false;
    await insertLaunchJournal(runner, journal);
    return true;
  });
}

export async function setUserRole(client: AuthRepositoryClient, userId: string, role: SystemRole, enabled: boolean): Promise<void> {
  if (enabled) {
    await client.query(
      "INSERT INTO user_roles (user_id, role) VALUES ($1, $2) ON CONFLICT (user_id, role) DO NOTHING",
      [userId, role],
    );
  } else {
    await client.query("DELETE FROM user_roles WHERE user_id = $1 AND role = $2", [userId, role]);
  }
}

export async function setUserActive(client: AuthRepositoryClient, userId: string, active: boolean): Promise<number | null> {
  return withTransaction(client, async (runner) => {
    const updated = await runner.query(
      "UPDATE users SET active = $2, auth_version = auth_version + 1, updated_at = NOW() WHERE id = $1 RETURNING auth_version",
      [userId, active],
    );
    if (updated.rows.length === 0) return null;
    if (!active) {
      await runner.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await runner.query(
        `UPDATE launch_sessions
            SET status = 'closed', expires_at = NOW(), closed_at = NOW(),
                provider_token_hash = NULL, artifact_issued_at = NULL
          WHERE user_id = $1 AND status = 'active'`,
        [userId],
      );
    }
    return Number(updated.rows[0].auth_version);
  });
}

export async function setTitleScope(client: AuthRepositoryClient, userId: string, gameId: string, role: "translator" | "publisher" | "reviewer", enabled: boolean): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `INSERT INTO staff_title_scopes (user_id, game_id, role, status, assigned_at, revoked_at)
       VALUES ($1, $2, $3, $4, NOW(), CASE WHEN $4 = 'revoked' THEN NOW() ELSE NULL END)
       ON CONFLICT (user_id, game_id, role) DO UPDATE
         SET status = EXCLUDED.status, assigned_at = EXCLUDED.assigned_at, revoked_at = EXCLUDED.revoked_at`,
      [userId, gameId, role, enabled ? "active" : "revoked"],
    );
    if (role === "publisher") {
      await runner.query(
        `INSERT INTO publisher_title_scopes (publisher_id, game_id, status, assigned_at, revoked_at)
         VALUES ($1, $2, $3, NOW(), CASE WHEN $3 = 'revoked' THEN NOW() ELSE NULL END)
         ON CONFLICT (publisher_id, game_id) DO UPDATE
         SET status = EXCLUDED.status, assigned_at = EXCLUDED.assigned_at, revoked_at = EXCLUDED.revoked_at`,
        [userId, gameId, enabled ? "active" : "revoked"],
      );
    }
  });
}

export async function persistSubscriptionEvent(client: AuthRepositoryClient, event: SubscriptionEvent): Promise<boolean> {
  return withTransaction(client, async (runner) => {
  const inserted = await runner.query(
    `INSERT INTO subscription_events (event_id, provider, user_id, tier, status, provider_reference, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (event_id) DO NOTHING
     RETURNING event_id`,
    [event.event_id, event.provider, event.user_id, event.tier, event.status, event.provider_reference ?? null, event.ends_at ?? null],
  );
  if (inserted.rows.length === 0) {
    return false;
  }
  await runner.query(
    `INSERT INTO subscriptions (id, user_id, tier, status, provider, provider_reference, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)
     ON CONFLICT (id) DO UPDATE
       SET tier = EXCLUDED.tier, status = EXCLUDED.status, provider = EXCLUDED.provider,
           provider_reference = EXCLUDED.provider_reference, ends_at = EXCLUDED.ends_at, updated_at = NOW()`,
    [`subscription-event-${event.event_id}`, event.user_id, event.tier, event.status, event.provider, event.provider_reference ?? null, event.ends_at ?? null],
  );
  return true;
  });
}

export async function expireSubscriptions(client: AuthRepositoryClient, now: string): Promise<string[]> {
  const result = await client.query(
    `UPDATE subscriptions
        SET status = 'cancelled', updated_at = NOW()
      WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= $1
      RETURNING user_id`,
    [now],
  );
  return result.rows.map((row) => String(row.user_id));
}

export async function claimLaunchArtifact(
  client: AuthRepositoryClient,
  sessionId: string,
  issuedAt: string,
  staleBefore?: string,
): Promise<boolean> {
  const claimCondition = staleBefore
    ? "provider_token_hash IS NULL AND (artifact_issued_at IS NULL OR artifact_issued_at <= $3)"
    : "provider_token_hash IS NULL AND artifact_issued_at IS NULL";
  const result = await client.query(
    `UPDATE launch_sessions
        SET artifact_issued_at = $1
      WHERE id = $2 AND (${claimCondition}) AND status = 'active' AND expires_at > NOW()
      RETURNING id`,
    staleBefore ? [issuedAt, sessionId, staleBefore] : [issuedAt, sessionId],
  );
  return result.rows.length > 0;
}

export async function rollbackLaunchArtifactClaim(
  client: AuthRepositoryClient,
  sessionId: string,
  issuedAt: string,
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `UPDATE launch_sessions
          SET provider_token_hash = NULL,
              artifact_issued_at = NULL
        WHERE id = $1 AND artifact_issued_at = $2 AND status = 'active'`,
      [sessionId, issuedAt],
    );
  });
}

export async function expireLaunchSessions(client: AuthRepositoryClient): Promise<number> {
  const result = await client.query(
    `UPDATE launch_sessions
        SET status = 'expired',
            provider_token_hash = NULL,
            artifact_issued_at = NULL,
            closed_at = COALESCE(closed_at, NOW())
      WHERE status = 'active' AND expires_at <= NOW()
      RETURNING id`,
  );
  return result.rows.length;
}

export async function cleanupAuthState(client: AuthRepositoryClient, refreshRetentionMs: number, revokedSessionRetentionMs: number): Promise<{ refresh_tokens: number; revoked_sessions: number }> {
  return withTransaction(client, async (runner) => {
    const refreshTokens = await runner.query(
      `DELETE FROM refresh_tokens
        WHERE expires_at <= NOW()
           OR (revoked_at IS NOT NULL AND revoked_at < NOW() - ($1::double precision * INTERVAL '1 millisecond'))
        RETURNING id`,
      [refreshRetentionMs],
    );
    const revokedSessions = await runner.query(
      `DELETE FROM revoked_access_sessions
        WHERE revoked_at < NOW() - ($1::double precision * INTERVAL '1 millisecond')
        RETURNING session_id`,
      [revokedSessionRetentionMs],
    );
    return { refresh_tokens: refreshTokens.rows.length, revoked_sessions: revokedSessions.rows.length };
  });
}

export async function cleanupAccountAuthTokens(client: AuthRepositoryClient): Promise<number> {
  const result = await client.query(`
    DELETE FROM email_verification_tokens
     WHERE expires_at < NOW() - INTERVAL '30 days'
        OR used_at < NOW() - INTERVAL '30 days'
    RETURNING token_hash
  `);
  const reset = await client.query(`
    DELETE FROM password_reset_tokens
     WHERE expires_at < NOW() - INTERVAL '30 days'
        OR used_at < NOW() - INTERVAL '30 days'
    RETURNING token_hash
  `);
  return result.rows.length + reset.rows.length;
}
