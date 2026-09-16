import { describe, expect, it } from "vitest";
import { createUserRecord } from "../apps/api-server/src/auth";

describe("partner account creation", () => {
  it("creates a normalized active user with one initial role", () => {
    const user = createUserRecord({
      email: "  Partner@Example.com ",
      password: "partner-password",
      role: "publisher",
      subscription_tier: "vip",
    }, "user-partner");
    expect(user).toMatchObject({
      id: "user-partner",
      email: "partner@example.com",
      roles: ["publisher"],
      subscription_tier: "vip",
      subscription_status: "active",
      assigned_game_ids: [],
    });
    expect(user.password_hash).not.toContain("partner-password");
  });
});
