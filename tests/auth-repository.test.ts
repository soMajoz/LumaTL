import { describe, expect, it } from "vitest";
import { createAuthStore } from "../apps/api-server/src/auth";
import { loadAuthStore, insertRefreshToken, revokeAccessSession, revokeRefreshToken, setTitleScope, type AuthRepositoryClient } from "../apps/api-server/src/db/auth-repository";
import { insertAuditEvent } from "../apps/api-server/src/db/audit-repository";

describe("persistent auth and audit repositories", () => {
  it("hydrates users, roles, devices and hashed session state without retaining raw tokens", async () => {
    const store = createAuthStore();
    let userQuery = "";
    const client: AuthRepositoryClient = {
      async query(text) {
        if (text.includes("FROM users")) {
          userQuery = text;
          return { rows: [{ id: "user-1", email: "one@example.com", password_hash: "hash", tier: "vip", status: "active", ends_at: "2026-12-01T00:00:00Z" }] };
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
    expect(store.users.get("user-1")).toMatchObject({ roles: ["publisher"], assigned_game_ids: ["game-1"], password_hash: "hash" });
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
});
