import type { AuthStore, AuthUserRecord } from "../auth.js";
import { hashOpaqueToken } from "../auth.js";
import type { DeviceRecord, LaunchSession, SubscriptionEvent, SubscriptionStatus, SubscriptionTier, SystemRole } from "@lumatl/shared-types";
import { withTransaction, type TransactionClient } from "./transaction.js";

export type AuthRepositoryClient = TransactionClient;

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export async function loadAuthStore(client: AuthRepositoryClient, store: AuthStore): Promise<void> {
  const [users, roles, scopes, devices, refreshTokens, launchSessions, revokedSessions] = await Promise.all([
    client.query(`
      SELECT u.id, u.email, u.password_hash, u.active,
             s.tier, s.status, s.ends_at
        FROM users u
        LEFT JOIN LATERAL (
          SELECT tier, status, ends_at
            FROM subscriptions
           WHERE user_id = u.id
           ORDER BY updated_at DESC
           LIMIT 1
        ) s ON TRUE
       WHERE u.active = TRUE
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
      password_hash: String(row.password_hash),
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
    store.providerTokenHashes.set(session.id, String(row.provider_token_hash));
  }
}

export async function insertUser(client: AuthRepositoryClient, user: AuthUserRecord): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      "INSERT INTO users (id, email, password_hash, active) VALUES ($1, $2, $3, TRUE)",
      [user.id, user.email, user.password_hash],
    );
    await runner.query("INSERT INTO user_roles (user_id, role) VALUES ($1, $2)", [user.id, user.roles[0] ?? "customer"]);
    await runner.query(
      "INSERT INTO subscriptions (id, user_id, tier, status, starts_at) VALUES ($1, $2, $3, $4, NOW())",
      [`subscription-${user.id}`, user.id, user.subscription_tier, user.subscription_status],
    );
  });
}

export async function upsertDevice(client: AuthRepositoryClient, device: DeviceRecord): Promise<void> {
  await client.query(
    `INSERT INTO devices (id, user_id, name, fingerprint, status, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status, last_seen_at = EXCLUDED.last_seen_at`,
    [device.id, device.user_id, device.name, device.fingerprint, device.status, device.first_seen_at, device.last_seen_at],
  );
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

export async function revokeRefreshToken(client: AuthRepositoryClient, token: string): Promise<void> {
  await client.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1", [hashOpaqueToken(token)]);
}

export async function revokeAccessSession(client: AuthRepositoryClient, sessionId: string, userId: string): Promise<void> {
  await client.query(
    "INSERT INTO revoked_access_sessions (session_id, user_id) VALUES ($1, $2) ON CONFLICT (session_id) DO NOTHING",
    [sessionId, userId],
  );
}

export async function insertLaunchSession(client: AuthRepositoryClient, session: LaunchSession, providerTokenHash: string): Promise<void> {
  await client.query(
    `INSERT INTO launch_sessions (id, user_id, device_id, game_id, release_id, installation_id, game_version, provider_token_hash, status, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [session.id, session.user_id, session.device_id, session.game_id, session.release_id, session.installation_id ?? null, session.game_version, providerTokenHash, session.status, session.created_at, session.expires_at],
  );
}

export async function updateLaunchSession(client: AuthRepositoryClient, session: LaunchSession): Promise<void> {
  await client.query(
    `UPDATE launch_sessions SET status = $1, expires_at = $2, closed_at = CASE WHEN $1 = 'closed' THEN $2 ELSE closed_at END WHERE id = $3`,
    [session.status, session.expires_at, session.id],
  );
}

export async function updateProviderTokenHash(client: AuthRepositoryClient, sessionId: string, providerTokenHash: string): Promise<void> {
  await client.query(
    "UPDATE launch_sessions SET provider_token_hash = $1 WHERE id = $2 AND status = 'active'",
    [providerTokenHash, sessionId],
  );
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

export async function claimLaunchArtifact(client: AuthRepositoryClient, sessionId: string, issuedAt: string): Promise<boolean> {
  const result = await client.query(
    `UPDATE launch_sessions
        SET artifact_issued_at = $1
      WHERE id = $2 AND artifact_issued_at IS NULL AND status = 'active' AND expires_at > NOW()
      RETURNING id`,
    [issuedAt, sessionId],
  );
  return result.rows.length > 0;
}

export async function expireLaunchSessions(client: AuthRepositoryClient): Promise<number> {
  const result = await client.query(
    `UPDATE launch_sessions
        SET status = 'expired', closed_at = COALESCE(closed_at, NOW())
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
