import { describe, expect, it } from "vitest";
import { createCatalogStore, insertGameWithCategories, loadCatalogStore, updateGameMetadata, type CatalogRepositoryClient } from "../apps/api-server/src/db/catalog-repository";

describe("catalog repository transactions", () => {
  it("treats persistent catalog metadata as authoritative over demo defaults", async () => {
    const store = createCatalogStore();
    const client: CatalogRepositoryClient = {
      async query(text) {
        if (text.includes("FROM games")) {
          return {
            rows: [{
              id: "game-aurora",
              title: "Aurora Production",
              author: "Production Studio",
              description: "Persistent catalog description",
              slug: "aurora-production",
              engine: "renpy",
              adapter_id: "renpy-memory-provider",
              identity_rules: { executable_names: ["Production.exe"], required_files: ["game/prod.marker"] },
              status: "archived",
              cover_url: "https://cdn.example/aurora.png",
              subscription_tier: "vip",
              translation_version: "9.0.0",
              category_id: "category-drama",
              category_name: "Drama",
            }],
          };
        }
        return { rows: [{ id: "category-drama", slug: "drama", name: "Drama", sort_order: 10, active: true }] };
      },
    };
    await loadCatalogStore(client, store);
    expect(store.games.get("game-aurora")).toMatchObject({
      title: "Aurora Production",
      author: "Production Studio",
      description: "Persistent catalog description",
      slug: "aurora-production",
      status: "archived",
      subscription_tier: "vip",
      translation_version: "9.0.0",
      identity_rules: { executable_names: ["Production.exe"] },
    });
    expect(store.games.get("game-aurora")?.genres).toEqual(["Drama"]);
  });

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
      author: "Test Author",
      description: "Test Description",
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

  it("preserves every category when one game has multiple persisted category rows", async () => {
    const store = createCatalogStore();
    const client: CatalogRepositoryClient = {
      async query(text) {
        if (text.includes("FROM games")) {
          return {
            rows: [
              {
                id: "game-multi-category",
                title: "Multi Category",
                slug: "multi-category",
                engine: "renpy",
                adapter_id: "renpy-memory-provider",
                identity_rules: {},
                status: "published",
                cover_url: "",
                subscription_tier: "free",
                translation_version: "1.0.0",
                category_id: "category-drama",
                category_name: "Drama",
              },
              {
                id: "game-multi-category",
                title: "Multi Category",
                slug: "multi-category",
                engine: "renpy",
                adapter_id: "renpy-memory-provider",
                identity_rules: {},
                status: "published",
                cover_url: "",
                subscription_tier: "free",
                translation_version: "1.0.0",
                category_id: "category-mystery",
                category_name: "Mystery",
              },
            ],
          };
        }
        return {
          rows: [
            { id: "category-drama", slug: "drama", name: "Drama", sort_order: 10, active: true },
            { id: "category-mystery", slug: "mystery", name: "Mystery", sort_order: 20, active: true },
          ],
        };
      },
    };

    await loadCatalogStore(client, store);

    expect(store.games.get("game-multi-category")?.genres).toEqual(["Drama", "Mystery"]);
    expect(store.gameCategories.get("game-multi-category")).toEqual(["category-drama", "category-mystery"]);
    expect(store.games.get("game-multi-category")).toMatchObject({ author: "", description: "" });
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
      author: "Test Author",
      description: "Test Description",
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

  it("persists title metadata without changing identity or release fields", async () => {
    let values: readonly unknown[] | undefined;
    const client: CatalogRepositoryClient = {
      async query(text, queryValues) {
        if (text.startsWith("UPDATE games SET title")) values = queryValues;
        return { rows: [] };
      },
    };

    await updateGameMetadata(client, "game-metadata", "Game title", "Studio", "A short description.", "https://cdn.example.test/game.webp");

    expect(values).toEqual(["Game title", "Studio", "A short description.", "https://cdn.example.test/game.webp", "game-metadata"]);
  });
});
