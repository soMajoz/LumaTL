import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import type {
  AuthenticatedUser,
  DeviceRecord,
  LaunchSession,
  SubscriptionStatus,
  SubscriptionTier,
  SystemRole,
  SubscriptionEvent,
} from "@lumatl/shared-types";

export type AuthUserRecord = AuthenticatedUser & {
  password_hash: string;
  auth_version?: number;
  active?: boolean;
};

export type AuthStore = {
  users: Map<string, AuthUserRecord>;
  devices: Map<string, DeviceRecord>;
  refreshTokens: Map<string, { user_id: string; device_id: string; expires_at: number }>;
  launchSessions: Map<string, LaunchSession>;
  providerTokenHashes: Map<string, string>;
  processedSubscriptionEvents: Set<string>;
  revokedAccessSessions: Map<string, number>;
  revokedRefreshTokens: Map<string, number>;
  emailVerificationTokens: Map<string, { user_id: string; expires_at: number }>;
  passwordResetTokens: Map<string, { user_id: string; expires_at: number }>;
};

export type AccessTokenClaims = {
  sub: string;
  device_id: string;
  session_id: string;
  type: "access";
  iat: number;
  exp: number;
  auth_version?: number;
};

export type LoginInput = {
  email: string;
  password: string;
  device_name: string;
  device_fingerprint: string;
};

export type LoginResult = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: AuthenticatedUser;
  device: DeviceRecord;
};

export type CreateUserInput = {
  email: string;
  password: string;
  role: SystemRole;
  subscription_tier: SubscriptionTier;
};

const accessTokenLifetimeSeconds = 15 * 60;
const refreshTokenLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const launchSessionLifetimeMs = 30 * 60 * 1000;

function toBase64Url(value: Uint8Array | string): string {
  return Buffer.from(value).toString("base64url");
}

function fromBase64Url(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

function hasUsableSubscription(user: AuthUserRecord, now: number): boolean {
  if (user.active === false) return false;
  if (!user.email_verified) return false;
  if (user.subscription_status !== "active") return false;
  return !user.subscription_ends_at || Date.parse(user.subscription_ends_at) > now;
}

export function hashPassword(password: string): string {
  if (!password || password.length < 8) throw new Error("password must contain at least 8 characters");
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function verifyPassword(password: string, encoded: string): boolean {
  const [algorithm, encodedSalt, encodedHash] = encoded.split("$");
  if (algorithm !== "scrypt" || !encodedSalt || !encodedHash) return false;
  try {
    const expected = fromBase64Url(encodedHash);
    const actual = scryptSync(password, fromBase64Url(encodedSalt), expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function tokenPayload(claims: AccessTokenClaims): string {
  return `${toBase64Url(JSON.stringify({ alg: "HS256", typ: "LumaTL" }))}.${toBase64Url(JSON.stringify(claims))}`;
}

export function createAccessToken(claims: AccessTokenClaims, secret: string): string {
  const payload = tokenPayload(claims);
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyAccessToken(token: string, secret: string, now = Date.now()): AccessTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedClaims, encodedSignature] = parts;
  const payload = `${encodedHeader}.${encodedClaims}`;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const actual = fromBase64Url(encodedSignature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const header = JSON.parse(fromBase64Url(encodedHeader).toString("utf8")) as { alg?: string; typ?: string };
    const claims = JSON.parse(fromBase64Url(encodedClaims).toString("utf8")) as AccessTokenClaims;
    if (header.alg !== "HS256" || header.typ !== "LumaTL" || claims.type !== "access") return null;
    if (
      !claims.sub
      || !claims.device_id
      || !claims.session_id
      || claims.exp * 1000 <= now
      || (claims.auth_version !== undefined && (!Number.isSafeInteger(claims.auth_version) || claims.auth_version < 0))
    ) return null;
    return { ...claims, auth_version: claims.auth_version ?? 0 };
  } catch {
    return null;
  }
}

export function createAuthStore(): AuthStore {
  const user: AuthUserRecord = {
    id: "user-demo",
    email: "demo@lumatl.local",
    email_verified: true,
    password_hash: hashPassword("demo-password"),
    auth_version: 0,
    subscription_tier: "vip",
    subscription_status: "active",
    roles: ["customer"],
    assigned_game_ids: [],
  };
  const admin: AuthUserRecord = {
    id: "user-admin",
    email: "admin@lumatl.local",
    email_verified: true,
    password_hash: hashPassword("admin-password"),
    auth_version: 0,
    subscription_tier: "premium",
    subscription_status: "active",
    roles: ["admin"],
    assigned_game_ids: [],
  };
  const superAdmin: AuthUserRecord = {
    id: "user-super-admin",
    email: "superadmin@lumatl.local",
    email_verified: true,
    password_hash: hashPassword("superadmin-password"),
    auth_version: 0,
    subscription_tier: "premium",
    subscription_status: "active",
    roles: ["super_admin"],
    assigned_game_ids: [],
  };
  const publisher: AuthUserRecord = {
    id: "user-publisher",
    email: "publisher@lumatl.local",
    email_verified: true,
    password_hash: hashPassword("publisher-password"),
    auth_version: 0,
    subscription_tier: "vip",
    subscription_status: "active",
    roles: ["publisher"],
    assigned_game_ids: ["game-aurora"],
    title_scopes: [{ game_id: "game-aurora", role: "publisher" }],
  };
  const translator: AuthUserRecord = {
    id: "translator-aurora",
    email: "translator@lumatl.local",
    email_verified: true,
    password_hash: hashPassword("translator-password"),
    auth_version: 0,
    subscription_tier: "vip",
    subscription_status: "active",
    roles: ["translator"],
    assigned_game_ids: ["game-aurora"],
    title_scopes: [{ game_id: "game-aurora", role: "translator" }],
  };
  return {
    users: new Map([[user.id, user], [admin.id, admin], [superAdmin.id, superAdmin], [publisher.id, publisher], [translator.id, translator]]),
    devices: new Map(),
    refreshTokens: new Map(),
    launchSessions: new Map(),
    providerTokenHashes: new Map(),
    processedSubscriptionEvents: new Set(),
    revokedAccessSessions: new Map(),
    revokedRefreshTokens: new Map(),
    emailVerificationTokens: new Map(),
    passwordResetTokens: new Map(),
  };
}

export function createUserRecord(input: CreateUserInput, id = `user-${randomUUID()}`): AuthUserRecord {
  return {
    id,
    email: input.email.trim().toLowerCase(),
    active: true,
    email_verified: true,
    password_hash: hashPassword(input.password),
    auth_version: 0,
    subscription_tier: input.subscription_tier,
    subscription_status: "active",
    roles: [input.role],
    assigned_game_ids: [],
    title_scopes: [],
  };
}

export function createPublicCustomerRecord(input: { email: string; password: string }): AuthUserRecord {
  const user = createUserRecord({
    email: input.email,
    password: input.password,
    role: "customer",
    subscription_tier: "free",
  });
  return { ...user, email_verified: false };
}

export function updateUserPassword(user: AuthUserRecord, password: string): AuthUserRecord {
  return { ...user, password_hash: hashPassword(password), auth_version: (user.auth_version ?? 0) + 1 };
}

export function applySubscriptionEvent(store: AuthStore, event: SubscriptionEvent): boolean {
  if (store.processedSubscriptionEvents.has(event.event_id)) return false;
  const user = store.users.get(event.user_id);
  if (!user) return false;
  store.processedSubscriptionEvents.add(event.event_id);
  store.users.set(user.id, {
    ...user,
    subscription_tier: event.tier,
    subscription_status: event.status,
    subscription_ends_at: event.ends_at,
  });
  return true;
}

export function expireSubscriptions(store: AuthStore, now = Date.now()): string[] {
  const expired: string[] = [];
  for (const user of store.users.values()) {
    if (user.subscription_status === "active" && user.subscription_ends_at && Date.parse(user.subscription_ends_at) <= now) {
      store.users.set(user.id, { ...user, subscription_status: "cancelled" });
      expired.push(user.id);
    }
  }
  return expired;
}

export function publicUser(user: AuthUserRecord): AuthenticatedUser {
  const { password_hash: _passwordHash, auth_version: _authVersion, active: _active, ...safeUser } = user;
  return safeUser;
}

export function login(
  store: AuthStore,
  input: LoginInput,
  secret: string,
  now = Date.now(),
): LoginResult | null {
  const user = [...store.users.values()].find((candidate) => candidate.email.toLowerCase() === input.email.trim().toLowerCase());
  if (!user || !user.email_verified || !hasUsableSubscription(user, now) || !verifyPassword(input.password, user.password_hash)) return null;

  const existingDevice = [...store.devices.values()].find(
    (device) => device.user_id === user.id && device.fingerprint === input.device_fingerprint,
  );
  if (existingDevice?.status === "revoked") return null;
  const timestamp = new Date(now).toISOString();
  const device: DeviceRecord = existingDevice
    ? { ...existingDevice, name: input.device_name.trim() || existingDevice.name, last_seen_at: timestamp, status: "active" }
    : {
        id: `device-${randomUUID()}`,
        user_id: user.id,
        name: input.device_name.trim() || "Windows device",
        fingerprint: input.device_fingerprint,
        status: "active",
        first_seen_at: timestamp,
        last_seen_at: timestamp,
      };
  store.devices.set(device.id, device);

  const sessionId = `auth-${randomUUID()}`;
  const iat = Math.floor(now / 1000);
  const exp = iat + accessTokenLifetimeSeconds;
  const accessToken = createAccessToken({
    sub: user.id,
    device_id: device.id,
    session_id: sessionId,
    type: "access",
    iat,
    exp,
    auth_version: user.auth_version ?? 0,
  }, secret);
  const refreshToken = `rt_${toBase64Url(randomBytes(32))}`;
  store.refreshTokens.set(hashOpaqueToken(refreshToken), { user_id: user.id, device_id: device.id, expires_at: now + refreshTokenLifetimeMs });

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: accessTokenLifetimeSeconds,
    user: publicUser(user),
    device,
  };
}

export function refreshAccessToken(store: AuthStore, refreshToken: string, secret: string, now = Date.now()): string | null {
  const refreshTokenHash = hashOpaqueToken(refreshToken);
  const revokedUntil = store.revokedRefreshTokens.get(refreshTokenHash);
  if (revokedUntil !== undefined) {
    if (revokedUntil > now) return null;
    store.revokedRefreshTokens.delete(refreshTokenHash);
  }
  const record = store.refreshTokens.get(refreshTokenHash);
  if (!record || record.expires_at <= now) {
    if (record) store.refreshTokens.delete(refreshTokenHash);
    return null;
  }
  const device = store.devices.get(record.device_id);
  const user = store.users.get(record.user_id);
  if (!device || device.status !== "active" || !user || !hasUsableSubscription(user, now)) return null;
  const iat = Math.floor(now / 1000);
  return createAccessToken({
    sub: user.id,
    device_id: device.id,
    session_id: `auth-${randomUUID()}`,
    type: "access",
    iat,
    exp: iat + accessTokenLifetimeSeconds,
    auth_version: user.auth_version ?? 0,
  }, secret);
}

export function authenticateAccessToken(store: AuthStore, token: string, secret: string, now = Date.now()): {
  user: AuthenticatedUser;
  device: DeviceRecord;
  claims: AccessTokenClaims;
} | null {
  const claims = verifyAccessToken(token, secret, now);
  if (!claims) return null;
  const revokedUntil = store.revokedAccessSessions.get(claims.session_id);
  if (revokedUntil !== undefined) {
    if (revokedUntil > now) return null;
    store.revokedAccessSessions.delete(claims.session_id);
  }
  const user = store.users.get(claims.sub);
  const device = store.devices.get(claims.device_id);
  if (
    !user
    || !device
    || device.user_id !== user.id
    || device.status !== "active"
    || (claims.auth_version ?? 0) !== (user.auth_version ?? 0)
    || !hasUsableSubscription(user, now)
  ) return null;
  return { user: publicUser(user), device, claims };
}

export function revokeRefreshToken(store: AuthStore, refreshToken: string, now = Date.now()): boolean {
  const hash = hashOpaqueToken(refreshToken);
  const record = store.refreshTokens.get(hash);
  const existed = store.refreshTokens.delete(hash);
  store.revokedRefreshTokens.set(hash, record?.expires_at ?? now + refreshTokenLifetimeMs);
  return existed;
}

export function revokeAccessSession(store: AuthStore, sessionId: string, expiresAt = Date.now() + accessTokenLifetimeSeconds * 1000): void {
  store.revokedAccessSessions.set(sessionId, expiresAt);
}

export function createLaunchSession(
  store: AuthStore,
  input: { user_id: string; device_id: string; game_id: string; game_version: string; release_id: string; installation_id?: string },
  now = Date.now(),
): LaunchSession {
  const session: LaunchSession = {
    id: `launch-${randomUUID()}`,
    user_id: input.user_id,
    device_id: input.device_id,
    game_id: input.game_id,
    game_version: input.game_version,
    release_id: input.release_id,
    installation_id: input.installation_id,
    status: "active",
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + launchSessionLifetimeMs).toISOString(),
  };
  store.launchSessions.set(session.id, session);
  return session;
}

export function rotateProviderSessionToken(store: AuthStore, sessionId: string): string | null {
  const session = store.launchSessions.get(sessionId);
  if (!session || session.status !== "active" || Date.parse(session.expires_at) <= Date.now()) return null;
  const providerSessionToken = `provider_${toBase64Url(randomBytes(32))}`;
  store.providerTokenHashes.set(session.id, hashOpaqueToken(providerSessionToken));
  return providerSessionToken;
}

export function closeLaunchSession(store: AuthStore, sessionId: string, userId: string, now = Date.now()): boolean {
  const session = store.launchSessions.get(sessionId);
  if (!session || session.user_id !== userId || session.status !== "active") return false;
  store.launchSessions.set(sessionId, { ...session, status: "closed", expires_at: new Date(now).toISOString() });
  store.providerTokenHashes.delete(sessionId);
  return true;
}

export function expireLaunchSessions(store: AuthStore, now = Date.now()): number {
  let expired = 0;
  for (const [sessionId, session] of store.launchSessions) {
    if (session.status === "active" && Date.parse(session.expires_at) <= now) {
      store.launchSessions.set(sessionId, { ...session, status: "expired" });
      store.providerTokenHashes.delete(sessionId);
      expired += 1;
    }
  }
  return expired;
}

export function cleanupExpiredRefreshTokens(store: AuthStore, now = Date.now()): number {
  let removed = 0;
  for (const [tokenHash, record] of store.refreshTokens) {
    if (record.expires_at <= now) {
      store.refreshTokens.delete(tokenHash);
      removed += 1;
    }
  }
  for (const [sessionId, expiresAt] of store.revokedAccessSessions) {
    if (expiresAt <= now) store.revokedAccessSessions.delete(sessionId);
  }
  for (const [tokenHash, expiresAt] of store.revokedRefreshTokens) {
    if (expiresAt <= now) store.revokedRefreshTokens.delete(tokenHash);
  }
  return removed;
}

export const authDefaults: {
  subscription_tier: SubscriptionTier;
  subscription_status: SubscriptionStatus;
  roles: readonly SystemRole[];
} = {
  subscription_tier: "vip",
  subscription_status: "active",
  roles: ["customer"],
};
