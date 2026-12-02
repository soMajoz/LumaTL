import { describe, expect, it } from "vitest";
import { createAuthStore, login } from "../apps/api-server/src/auth";
import { claimLaunchArtifact, consumePasswordResetToken, expireLaunchSessions, finalizeProviderGrant, isAccessSessionActive, listPersistentAdminUsers, loadAccessSessionState, loadAuthStore, insertLaunchSessionWithJournal, insertRefreshToken, loadLaunchSessionAccess, loadLoginState, loadRefreshTokenState, persistLogin, revokeAccessSession, revokeRefreshToken, rollbackLaunchArtifactClaim, setTitleScope, setUserActive, type AuthRepositoryClient, updateLaunchSession, updatePassword } from "../apps/api-server/src/db/auth-repository";
import { insertAuditEvent } from "../apps/api-server/src/db/audit-repository";

describe("persistent auth and audit repositories", () => {
  it("lists current admin account state and access without exposing credential hashes", async () => {
    let statement = "";
    const client: AuthRepositoryClient = {
      async query(text) {
        statement = text;
        return { rows: [{
          id: "user-1", email: "one@example.com", active: true,
          email_verified_at: "2026-10-01T00:00:00Z", roles: ["publisher"],
          title_scopes: [{ game_id: "game-1", role: "publisher" }],
          tier: "free", status: "cancelled",
        }] };
      },
    };

    const users = await listPersistentAdminUsers(client);

    expect(statement).toContain("FROM users u");
    expect(statement).not.toContain("password_hash");
    expect(users).toEqual([{
      id: "user-1", email: "one@example.com", account_active: true,
      email_verified: true, roles: ["publisher"], assigned_game_ids: ["game-1"],
      title_scopes: [{ game_id: "game-1", role: "publisher" }],
      subscription_tier: "free", subscription_status: "cancelled",
    }]);
  });

  it("hydrates users, roles, devices and hashed session state without retaining raw tokens", async () => {
    const store = createAuthStore();
    let userQuery = "";
    const client: AuthRepositoryClient = {
      async query(text) {
        if (text.includes("FROM users")) {
          userQuery = text;
          return { rows: [{ id: "user-1", email: "one@example.com", password_hash: "hash", active: false, tier: "vip", status: "active", ends_at: "2026-12-01T00:00:00Z" }] };
        }
        if (text.includes("FROM user_roles")) return { rows: [{ user_id: "user-1", role: "publisher" }] };
        if (text.includes("publisher_title_scopes")) return { rows: [{ user_id: "user-1", game_id: "game-1" }] };
        if (text.includes("FROM devices")) return { rows: [{ id: "device-1", user_id: "user-1", name: "QA", fingerprint: "fp", status: "active", first_seen_at: "2026-01-01T00:00:00Z", last_seen_at: "2026-01-02T00:00:00Z" }] };
        if (text.includes("FROM refresh_tokens")) return { rows: [{ token_hash: "hash-token", user_id: "user-1", device_id: "device-1", expires_at: "2026-12-01T00:00:00Z" }] };
        if (text.includes("FROM revoked_access_sessions")) return { rows: [{ session_id: "auth-revoked", revoked_at: "2026-09-16T00:00:00Z" }] };
        return { rows: [{ id: "launch-1", user_id: "user-1", device_id: "device-1", game_id: "game-1", game_version: "3", release_id: "release-1", status: "active", created_at: "2026-01-01T00:00:00Z", expires_at: "2026-01-01T01:00:00Z", provider_token_hash: "provider-hash" }] };
      },
    };

    await loadAuthStore(client, store);
    expect(userQuery).toContain("SELECT tier, status, ends_at");
    expect(userQuery).not.toContain("WHERE u.active = TRUE");
    expect(store.users.get("user-1")).toMatchObject({ active: false, roles: ["publisher"], assigned_game_ids: ["game-1"], password_hash: "hash", auth_version: 0 });
    expect(store.users.get("user-1")?.subscription_ends_at).toBe("2026-12-01T00:00:00.000Z");
    expect(store.refreshTokens.get("hash-token")).toMatchObject({ user_id: "user-1" });
    expect(store.launchSessions.get("launch-1")).toMatchObject({ game_version: "3" });
    expect(store.providerTokenHashes.get("launch-1")).toBe("provider-hash");
    expect(store.revokedAccessSessions.has("auth-revoked")).toBe(true);
  });

  it("uses parameterized writes for refresh tokens and audit events", async () => {
    const writes: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        writes.push({ text, values });
        return { rows: [] };
      },
    };
    await insertRefreshToken(client, "rt-secret", { user_id: "user-1", device_id: "device-1", expires_at: Date.parse("2026-12-01T00:00:00Z") });
    await revokeRefreshToken(client, "rt-secret");
    await revokeAccessSession(client, "auth-session-1", "user-1");
    await insertAuditEvent(client, { id: "audit-1", actor_id: "admin-1", event_type: "release_state_changed", target_type: "translation_release", target_id: "release-1", details: { status: "archived" } });
    expect(writes).toHaveLength(4);
    expect(writes[0].text).toContain("INSERT INTO refresh_tokens");
    expect(writes[0].values).not.toContain("rt-secret");
    expect(writes[1].text).toContain("UPDATE refresh_tokens");
    expect(writes[1].values).not.toContain("rt-secret");
    expect(writes[2].text).toContain("revoked_access_sessions");
    expect(writes[3].text).toContain("INSERT INTO audit_events");
  });

  it("does not hydrate provider token hashes for terminated launch sessions", async () => {
    const store = createAuthStore();
    const client: AuthRepositoryClient = {
      async query(text) {
        if (text.includes("FROM users")) {
          return { rows: [{ id: "user-1", email: "one@example.com", password_hash: "hash", active: true, tier: "vip", status: "active", ends_at: null }] };
        }
        if (text.includes("FROM user_roles")) return { rows: [{ user_id: "user-1", role: "customer" }] };
        if (text.includes("FROM devices")) return { rows: [{ id: "device-1", user_id: "user-1", name: "QA", fingerprint: "fp", status: "active", first_seen_at: "2026-01-01T00:00:00Z", last_seen_at: "2026-01-02T00:00:00Z" }] };
        if (text.includes("FROM revoked_access_sessions")) return { rows: [] };
        if (text.includes("FROM launch_sessions")) {
          return { rows: [{ id: "launch-closed", user_id: "user-1", device_id: "device-1", game_id: "game-1", game_version: "3", release_id: "release-1", status: "closed", created_at: "2026-01-01T00:00:00Z", expires_at: "2026-01-01T01:00:00Z", provider_token_hash: null }] };
        }
        return { rows: [] };
      },
    };
    await loadAuthStore(client, store);
    expect(store.launchSessions.get("launch-closed")).toMatchObject({ status: "closed" });
    expect(store.providerTokenHashes.has("launch-closed")).toBe(false);
  });

  it("does not reactivate a revoked device during login", () => {
    const store = createAuthStore();
    const firstLogin = login(store, {
      email: "demo@lumatl.local",
      password: "demo-password",
      device_name: "Revocation QA",
      device_fingerprint: "revoked-device-fingerprint",
    }, "auth-secret");
    expect(firstLogin).not.toBeNull();
    const device = store.devices.get(firstLogin!.device.id);
    expect(device).toBeDefined();
    store.devices.set(device!.id, { ...device!, status: "revoked" });

    expect(login(store, {
      email: "demo@lumatl.local",
      password: "demo-password",
      device_name: "Revocation QA retry",
      device_fingerprint: "revoked-device-fingerprint",
    }, "auth-secret")).toBeNull();
    expect(store.devices.get(device!.id)?.status).toBe("revoked");
  });

  it("updates publisher scope tables atomically", async () => {
    const queries: string[] = [];
    let failOnPublisherScope = false;
    const client: AuthRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (failOnPublisherScope && text.includes("publisher_title_scopes")) throw new Error("scope write failed");
        return { rows: [] };
      },
    };
    await setTitleScope(client, "user-1", "game-1", "publisher", true);
    expect(queries[0]).toBe("BEGIN");
    expect(queries).toContain("COMMIT");

    failOnPublisherScope = true;
    await expect(setTitleScope(client, "user-1", "game-1", "publisher", true)).rejects.toThrow("scope write failed");
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  it("suspends an account and revokes refresh and launch sessions in one transaction", async () => {
    const queries: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        queries.push({ text, values });
        if (text.includes("UPDATE users SET active")) return { rows: [{ auth_version: 8 }] };
        return { rows: [] };
      },
    };

    await expect(setUserActive(client, "user-1", false)).resolves.toBe(8);
    expect(queries[0].text).toBe("BEGIN");
    expect(queries.some((query) => query.text.includes("UPDATE refresh_tokens SET revoked_at"))).toBe(true);
    expect(queries.some((query) => query.text.includes("UPDATE launch_sessions") && query.text.includes("status = 'closed'"))).toBe(true);
    expect(queries.at(-1)?.text).toBe("COMMIT");
    expect(queries.filter((query) => query.values.includes("user-1"))).toHaveLength(3);
  });

  it("closes active launch sessions and clears provider grants after password reset or change", async () => {
    const queries: Array<{ text: string; values: readonly unknown[] }> = [];
    let sessionUpdate = 0;
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        queries.push({ text, values });
        if (text.includes("SELECT id FROM users WHERE active = TRUE AND email_verified_at")) return { rows: [{ id: "user-1" }] };
        if (text.includes("SELECT id FROM users WHERE id = $1 AND active = TRUE")) return { rows: [{ id: "user-1" }] };
        if (text.includes("UPDATE password_reset_tokens")) return { rows: [{ user_id: "user-1" }] };
        if (text.includes("UPDATE users SET password_hash")) return { rows: [{ auth_version: 9 }] };
        if (text.includes("UPDATE launch_sessions")) {
          sessionUpdate += 1;
          return { rows: [{ id: `launch-${sessionUpdate}` }] };
        }
        return { rows: [] };
      },
    };

    await expect(consumePasswordResetToken(client, "reset-hash", "new-password-hash"))
      .resolves.toEqual({ user_id: "user-1", auth_version: 9 });
    await expect(updatePassword(client, "user-1", "changed-password-hash")).resolves.toBe(9);

    const sessionRevocations = queries.filter((query) => query.text.includes("UPDATE launch_sessions"));
    expect(sessionRevocations).toHaveLength(2);
    for (const query of sessionRevocations) {
      expect(query.text).toContain("status = 'closed'");
      expect(query.text).toContain("provider_token_hash = NULL");
      expect(query.text).toContain("artifact_issued_at = NULL");
      expect(query.text).toContain("WHERE user_id = $1 AND status = 'active'");
    }
    const journalDetails = queries
      .filter((query) => query.text.includes("INSERT INTO launch_journal"))
      .map((query) => JSON.parse(String(query.values[4])) as { reason: string });
    expect(journalDetails).toEqual([{ reason: "password_reset" }, { reason: "password_changed" }]);
    expect(queries.filter((query) => query.text.includes("UPDATE refresh_tokens SET revoked_at"))).toHaveLength(2);
    expect(queries.filter((query) => query.text === "COMMIT")).toHaveLength(2);
  });

  it("persists a login device and refresh token atomically using the canonical fingerprint device id", async () => {
    const queries: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        queries.push({ text, values });
        if (text.includes("INSERT INTO devices")) {
          expect(values[0]).toBe("device-generated");
          return { rows: [{ id: "device-existing" }] };
        }
        return { rows: [] };
      },
    };

    const device = await persistLogin(
      client,
      {
        id: "device-generated",
        user_id: "user-1",
        name: "QA",
        fingerprint: "fingerprint",
        status: "active",
        first_seen_at: "2026-09-17T00:00:00.000Z",
        last_seen_at: "2026-09-17T00:00:00.000Z",
      },
      "refresh-secret",
      { user_id: "user-1", device_id: "device-generated", expires_at: Date.parse("2026-10-17T00:00:00.000Z") },
    );

    expect(device).not.toBeNull();
    expect(device!.id).toBe("device-existing");
    expect(queries[0].text).toBe("BEGIN");
    expect(queries.map((query) => query.text)).toContain("COMMIT");
    expect(queries.some((query) => query.text.includes("ON CONFLICT (user_id, fingerprint)") && query.text.includes("WHERE devices.status = 'active'"))).toBe(true);
    const refreshInsert = queries.find((query) => query.text.includes("INSERT INTO refresh_tokens"));
    expect(refreshInsert?.values).toContain("device-existing");
  });

  it("does not issue a refresh token when the fingerprint is already revoked", async () => {
    const queries: string[] = [];
    const client: AuthRepositoryClient = {
      async query(text) {
        queries.push(text);
        return { rows: [] };
      },
    };

    await expect(persistLogin(
      client,
      {
        id: "device-generated",
        user_id: "user-1",
        name: "QA",
        fingerprint: "revoked-fingerprint",
        status: "active",
        first_seen_at: "2026-09-17T00:00:00.000Z",
        last_seen_at: "2026-09-17T00:00:00.000Z",
      },
      "refresh-secret",
      { user_id: "user-1", device_id: "device-generated", expires_at: Date.parse("2026-10-17T00:00:00.000Z") },
    )).resolves.toBeNull();

    expect(queries.some((query) => query.includes("INSERT INTO refresh_tokens"))).toBe(false);
    expect(queries.at(-1)).toBe("COMMIT");
  });

  it("can reclaim only a stale claim that never received a provider token", async () => {
    const writes: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        writes.push({ text, values });
        return { rows: [{ id: "launch-1" }] };
      },
    };

    await expect(claimLaunchArtifact(
      client,
      "launch-1",
      "2026-09-17T00:10:00.000Z",
      "2026-09-17T00:00:00.000Z",
    )).resolves.toBe(true);
    expect(writes[0].text).toContain("artifact_issued_at <= $3");
    expect(writes[0].text).toContain("provider_token_hash IS NULL AND");
    expect(writes[0].values).toEqual(["2026-09-17T00:10:00.000Z", "launch-1", "2026-09-17T00:00:00.000Z"]);
  });

  it("clears provider token and artifact claim when a launch session terminates", async () => {
    const writes: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        writes.push({ text, values });
        return { rows: [] };
      },
    };

    await updateLaunchSession(client, {
      id: "launch-1",
      user_id: "user-1",
      device_id: "device-1",
      game_id: "game-1",
      game_version: "3",
      release_id: "release-1",
      status: "closed",
      created_at: "2026-09-17T00:00:00.000Z",
      expires_at: "2026-09-17T01:00:00.000Z",
    });

    expect(writes).toHaveLength(1);
    expect(writes[0].text).toContain("provider_token_hash = CASE WHEN $1 = 'active' THEN provider_token_hash ELSE NULL END");
    expect(writes[0].text).toContain("artifact_issued_at = CASE WHEN $1 = 'active' THEN artifact_issued_at ELSE NULL END");
    expect(writes[0].values).toEqual(["closed", "2026-09-17T01:00:00.000Z", "launch-1"]);
  });

  it("persists a provider token and its journal atomically for the active claim", async () => {
    const writes: string[] = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        writes.push(text);
        if (text.includes("UPDATE launch_sessions")) {
          expect(text).toContain("artifact_issued_at = $3");
          expect(values).toEqual(["provider-hash", "launch-1", "2026-09-17T00:00:00.000Z"]);
          return { rows: [{ id: "launch-1" }] };
        }
        return { rows: [] };
      },
    };

    await expect(finalizeProviderGrant(
      client,
      "launch-1",
      "provider-hash",
      "2026-09-17T00:00:00.000Z",
      { id: "journal-1", launch_session_id: "launch-1", user_id: "user-1", stage: "artifact_claimed", details: {}, created_at: "2026-09-17T00:00:01.000Z" },
    )).resolves.toBe(true);

    expect(writes[0]).toBe("BEGIN");
    expect(writes[1]).toContain("UPDATE launch_sessions");
    expect(writes[2]).toContain("INSERT INTO launch_journal");
    expect(writes[3]).toBe("COMMIT");
  });

  it("rolls back provider-token persistence if the grant journal cannot be written", async () => {
    const writes: string[] = [];
    const client: AuthRepositoryClient = {
      async query(text) {
        writes.push(text);
        if (text.includes("UPDATE launch_sessions")) return { rows: [{ id: "launch-1" }] };
        if (text.includes("INSERT INTO launch_journal")) throw new Error("journal unavailable");
        return { rows: [] };
      },
    };

    await expect(finalizeProviderGrant(
      client,
      "launch-1",
      "provider-hash",
      "2026-09-17T00:00:00.000Z",
      { id: "journal-1", launch_session_id: "launch-1", user_id: "user-1", stage: "artifact_claimed", details: {}, created_at: "2026-09-17T00:00:01.000Z" },
    )).rejects.toThrow("journal unavailable");

    expect(writes).toContain("ROLLBACK");
    expect(writes).not.toContain("COMMIT");
  });

  it("loads launch event authorization state from the persistence source of truth", async () => {
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        expect(text).toContain("FROM launch_sessions");
        expect(values).toEqual(["launch-1"]);
        return {
          rows: [{
            id: "launch-1",
            user_id: "user-1",
            device_id: "device-1",
            game_id: "game-1",
            game_version: "3",
            release_id: "release-1",
            installation_id: null,
            status: "active",
            created_at: "2026-09-17T00:00:00.000Z",
            expires_at: "2026-09-17T01:00:00.000Z",
            provider_token_hash: "provider-hash",
          }],
        };
      },
    };

    await expect(loadLaunchSessionAccess(client, "launch-1")).resolves.toEqual({
      session: {
        id: "launch-1",
        user_id: "user-1",
        device_id: "device-1",
        game_id: "game-1",
        game_version: "3",
        release_id: "release-1",
        status: "active",
        created_at: "2026-09-17T00:00:00.000Z",
        expires_at: "2026-09-17T01:00:00.000Z",
      },
      provider_token_hash: "provider-hash",
    });
  });

  it("checks access session, device, subscription, and revocation state atomically", async () => {
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        expect(text).toContain("NOT EXISTS");
        expect(text).toContain("subscription.ends_at > NOW()");
        expect(values).toEqual(["user-1", "device-1", "auth-1"]);
        return {
          rows: [{
            tier: "vip",
            status: "active",
            ends_at: null,
            roles: ["publisher"],
            title_scopes: [{ game_id: "game-1", role: "publisher" }],
          }],
        };
      },
    };

    await expect(isAccessSessionActive(client, {
      userId: "user-1",
      deviceId: "device-1",
      sessionId: "auth-1",
    })).resolves.toBe(true);
  });

  it("returns the current subscription tier for launch authorization", async () => {
    const client: AuthRepositoryClient = {
      async query(text) {
        expect(text).toContain("SELECT tier, status, ends_at");
        return { rows: [{ tier: "premium", status: "active", ends_at: "2026-12-01T00:00:00.000Z" }] };
      },
    };

    await expect(loadAccessSessionState(client, {
      userId: "user-1",
      deviceId: "device-1",
      sessionId: "auth-1",
    })).resolves.toMatchObject({
      active: true,
      subscription_tier: "premium",
      subscription_status: "active",
      subscription_ends_at: "2026-12-01T00:00:00.000Z",
    });
  });

  it("hydrates current roles and title scopes with the authoritative access session", async () => {
    const client: AuthRepositoryClient = {
      async query(text) {
        expect(text).toContain("FROM user_roles");
        expect(text).toContain("FROM staff_title_scopes");
        expect(text).toContain("FROM publisher_title_scopes");
        return {
          rows: [{
            tier: "vip",
            status: "active",
            ends_at: null,
            roles: ["publisher"],
            title_scopes: [{ game_id: "game-aurora", role: "publisher" }],
          }],
        };
      },
    };

    await expect(loadAccessSessionState(client, {
      userId: "user-publisher",
      deviceId: "device-1",
      sessionId: "auth-1",
    })).resolves.toEqual({
      active: true,
      subscription_tier: "vip",
      subscription_status: "active",
      roles: ["publisher"],
      title_scopes: [{ game_id: "game-aurora", role: "publisher" }],
    });
  });

  it("loads current login eligibility from PostgreSQL", async () => {
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        expect(text).toContain("LOWER(u.email)");
        expect(values).toEqual(["one@example.com"]);
        return {
          rows: [{
            id: "user-1",
            email: "one@example.com",
            password_hash: "scrypt$hash",
            tier: "premium",
            status: "active",
            ends_at: "2026-12-01T00:00:00.000Z",
            roles: ["publisher"],
            title_scopes: [{ game_id: "game-1", role: "publisher" }],
          }],
        };
      },
    };
    await expect(loadLoginState(client, "one@example.com")).resolves.toMatchObject({
      user_id: "user-1",
      subscription_tier: "premium",
      subscription_status: "active",
      roles: ["publisher"],
      title_scopes: [{ game_id: "game-1", role: "publisher" }],
    });
  });

  it("loads only active unrevoked refresh-token state", async () => {
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        expect(text).toContain("rt.revoked_at IS NULL");
        expect(text).toContain("d.status = 'active'");
        expect(values).toEqual(["token-hash"]);
        return {
          rows: [{
            user_id: "user-1",
            device_id: "device-1",
            expires_at: "2026-10-01T00:00:00.000Z",
            persisted_device_id: "device-1",
            device_name: "QA",
            device_fingerprint: "fp",
            device_status: "active",
            first_seen_at: "2026-01-01T00:00:00.000Z",
            last_seen_at: "2026-01-02T00:00:00.000Z",
            tier: "vip",
            status: "active",
            ends_at: null,
          }],
        };
      },
    };
    await expect(loadRefreshTokenState(client, "token-hash")).resolves.toMatchObject({
      user_id: "user-1",
      device_id: "device-1",
      subscription_tier: "vip",
      device: { id: "device-1", status: "active" },
    });
  });

  it("rolls back a launch session if an initial journal entry cannot be persisted", async () => {
    const writes: string[] = [];
    const client: AuthRepositoryClient = {
      async query(text) {
        writes.push(text);
        if (text.includes("INSERT INTO launch_journal")) throw new Error("journal unavailable");
        return { rows: [] };
      },
    };
    const session = {
      id: "launch-atomic",
      user_id: "user-1",
      device_id: "device-1",
      game_id: "game-1",
      game_version: "3",
      release_id: "release-1",
      status: "active" as const,
      created_at: "2026-09-17T00:00:00.000Z",
      expires_at: "2026-09-17T00:30:00.000Z",
    };

    await expect(insertLaunchSessionWithJournal(client, session, [{
      id: "journal-atomic",
      launch_session_id: session.id,
      user_id: session.user_id,
      stage: "session_created",
      details: {},
      created_at: session.created_at,
    }])).rejects.toThrow("journal unavailable");

    expect(writes).toContain("ROLLBACK");
    expect(writes).not.toContain("COMMIT");
  });

  it("clears the artifact claim when the database expires a launch session", async () => {
    const writes: string[] = [];
    const client: AuthRepositoryClient = {
      async query(text) {
        writes.push(text);
        return { rows: [{ id: "launch-1" }] };
      },
    };

    await expect(expireLaunchSessions(client)).resolves.toBe(1);
    expect(writes[0]).toContain("artifact_issued_at = NULL");
  });

  it("rolls back token and artifact claim atomically", async () => {
    const writes: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: AuthRepositoryClient = {
      async query(text, values = []) {
        writes.push({ text, values });
        return { rows: [] };
      },
    };

    await rollbackLaunchArtifactClaim(client, "launch-1", "2026-09-17T00:00:00.000Z");

    expect(writes.map((write) => write.text)).toEqual([
      "BEGIN",
      expect.stringContaining("provider_token_hash = NULL"),
      "COMMIT",
    ]);
    expect(writes[1].text).toContain("artifact_issued_at = NULL");
    expect(writes[1].values).toEqual(["launch-1", "2026-09-17T00:00:00.000Z"]);
  });
});
