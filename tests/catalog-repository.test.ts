import { describe, expect, it } from "vitest";
import { insertGameWithCategories, type CatalogRepositoryClient } from "../apps/api-server/src/db/catalog-repository";

describe("catalog repository transactions", () => {
  it("inserts a game and category links atomically", async () => {
    const queries: string[] = [];
    const client: CatalogRepositoryClient = {
      async query(text) {
        queries.push(text);
        return { rows: [] };
      },
    };
    await insertGameWithCategories(client, {
      id: "game-transaction",
      title: "Transaction",
      slug: "transaction",
      engine: "renpy",
      adapter_id: "renpy-memory-provider",
      identity_rules: {},
      genres: ["Drama"],
      cover_url: "",
      subscription_tier: "free",
      status: "draft",
      translation_version: "0.0.0",
    }, ["category-drama"]);
    expect(queries[0]).toBe("BEGIN");
    expect(queries).toContain("COMMIT");
    expect(queries).toEqual(expect.arrayContaining([expect.stringContaining("INSERT INTO game_categories")]));
  });

  it("rolls back when a category link fails", async () => {
    const queries: string[] = [];
    const client: CatalogRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("game_categories")) throw new Error("category link failed");
        return { rows: [] };
      },
    };
    await expect(insertGameWithCategories(client, {
      id: "game-rollback",
      title: "Rollback",
      slug: "rollback",
      engine: "renpy",
      adapter_id: "renpy-memory-provider",
      identity_rules: {},
      genres: [],
      cover_url: "",
      subscription_tier: "free",
      status: "draft",
      translation_version: "0.0.0",
    }, ["category-drama"])).rejects.toThrow("category link failed");
    expect(queries.at(-1)).toBe("ROLLBACK");
  });
});
