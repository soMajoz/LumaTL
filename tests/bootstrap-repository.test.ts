import { describe, expect, it } from "vitest";
import { bootstrapSuperAdmin, type BootstrapClient } from "../apps/api-server/src/db/bootstrap";

describe("database bootstrap", () => {
  it("creates an idempotent super-admin account through parameterized writes", async () => {
    const writes: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: BootstrapClient = {
      async query(text, values = []) {
        writes.push({ text, values });
        if (text.includes("SELECT id FROM users")) return { rows: [{ id: "user-existing" }] };
        return { rows: [] };
      },
    };
    const result = await bootstrapSuperAdmin(client, { email: "Owner@Example.com", password: "secure-password" });
    expect(result).toEqual({ user_id: "user-existing", email: "owner@example.com" });
    expect(writes).toHaveLength(4);
    expect(writes[0].text).toContain("ON CONFLICT (email)");
    expect(writes[0].values).not.toContain("secure-password");
    expect(writes[1].values).toEqual(["owner@example.com"]);
    expect(writes[2].text).toContain("super_admin");
    expect(writes[3].text).toContain("subscriptions");
    expect(writes[3].text).toContain("ON CONFLICT (id)");
  });
});
