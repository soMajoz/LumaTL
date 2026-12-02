import { canAccessPackage, type GameCategory, type GameIdentityRules, type GameSource, type GameSummary, type SubscriptionTier } from "@lumatl/shared-types";
import { demoCategories, demoGames } from "../domain.js";
import { withTransaction, type TransactionClient } from "./transaction.js";

export type CatalogRepositoryClient = TransactionClient;

export type CatalogStore = {
  games: Map<string, GameSummary>;
  categories: Map<string, GameCategory>;
  gameCategories: Map<string, string[]>;
};

export function createCatalogStore(): CatalogStore {
  const games = new Map(demoGames.map((game) => [game.id, { ...game, adapter_id: game.adapter_id ?? "renpy-memory-provider", genres: [...game.genres] }]));
  const categories = new Map(demoCategories.map((category) => [category.id, { ...category }]));
  const gameCategories = new Map<string, string[]>();
  for (const game of demoGames) {
    gameCategories.set(game.id, game.genres.flatMap((genre) => {
      const category = demoCategories.find((candidate) => candidate.name === genre);
      return category ? [category.id] : [];
    }));
  }
  return { games, categories, gameCategories };
}

export async function loadCatalogStore(client: CatalogRepositoryClient, store: CatalogStore): Promise<void> {
  const [gameRows, categoryRows] = await Promise.all([
    client.query(`
      SELECT g.id, g.title, g.author, g.description, g.slug, g.engine, g.adapter_id, g.identity_rules, g.status, g.cover_url, g.subscription_tier, g.translation_version,
             c.id AS category_id, c.name AS category_name
        FROM games g
        LEFT JOIN game_categories gc ON gc.game_id = g.id
        LEFT JOIN categories c ON c.id = gc.category_id
       ORDER BY g.id, c.sort_order, c.id
    `),
    client.query("SELECT id, slug, name, sort_order, active FROM categories ORDER BY sort_order, id"),
  ]);

  store.games.clear();
  store.gameCategories.clear();
  for (const row of gameRows.rows) {
    const id = String(row.id);
    const existing = store.games.get(id);
    const game: GameSummary = existing ?? {
      id,
      title: String(row.title),
      author: String(row.author ?? ""),
      description: String(row.description ?? ""),
      slug: String(row.slug),
      engine: row.engine as GameSummary["engine"],
      adapter_id: String(row.adapter_id ?? "renpy-memory-provider"),
      identity_rules: (row.identity_rules ?? {}) as GameSummary["identity_rules"],
      genres: [],
      cover_url: String(row.cover_url ?? ""),
      subscription_tier: row.subscription_tier as SubscriptionTier,
      status: row.status as GameSummary["status"],
      translation_version: String(row.translation_version ?? "0.0.0"),
    };
    const categoryId = row.category_id ? String(row.category_id) : undefined;
    const categoryName = row.category_name ? String(row.category_name) : undefined;
    if (categoryId && categoryName && !game.genres.includes(categoryName)) {
      game.genres = [...game.genres, categoryName];
      store.gameCategories.set(id, [...(store.gameCategories.get(id) ?? []), categoryId]);
    }
    store.games.set(id, game);
  }

  store.categories.clear();
  for (const row of categoryRows.rows) {
    store.categories.set(String(row.id), {
      id: String(row.id), slug: String(row.slug), name: String(row.name), sort_order: Number(row.sort_order), active: Boolean(row.active),
    });
  }
}

export async function insertCategory(client: CatalogRepositoryClient, category: GameCategory): Promise<void> {
  await client.query("INSERT INTO categories (id, slug, name, sort_order, active) VALUES ($1, $2, $3, $4, $5)", [category.id, category.slug, category.name, category.sort_order, category.active]);
}

export async function updateCategory(client: CatalogRepositoryClient, category: GameCategory): Promise<void> {
  await client.query(
    "UPDATE categories SET name = $1, sort_order = $2, active = $3 WHERE id = $4",
    [category.name, category.sort_order, category.active, category.id],
  );
}

export async function insertGame(client: CatalogRepositoryClient, game: GameSummary): Promise<void> {
  await client.query(
    `INSERT INTO games (id, slug, title, author, description, engine, adapter_id, identity_rules, status, cover_url, subscription_tier, translation_version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)`,
    [game.id, game.slug, game.title, game.author, game.description, game.engine, game.adapter_id ?? "renpy-memory-provider", JSON.stringify(game.identity_rules ?? {}), game.status, game.cover_url, game.subscription_tier, game.translation_version],
  );
}

export async function assignGameCategory(client: CatalogRepositoryClient, gameId: string, categoryId: string): Promise<void> {
  await client.query("INSERT INTO game_categories (game_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [gameId, categoryId]);
}

export async function insertGameWithCategories(client: CatalogRepositoryClient, game: GameSummary, categoryIds: readonly string[], sources: readonly GameSource[] = []): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `INSERT INTO games (id, slug, title, author, description, engine, adapter_id, identity_rules, status, cover_url, subscription_tier, translation_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)`,
      [game.id, game.slug, game.title, game.author, game.description, game.engine, game.adapter_id ?? "renpy-memory-provider", JSON.stringify(game.identity_rules ?? {}), game.status, game.cover_url, game.subscription_tier, game.translation_version],
    );
    for (const categoryId of categoryIds) {
      await runner.query(
        "INSERT INTO game_categories (game_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [game.id, categoryId],
      );
    }
    for (const source of sources) {
      await runner.query(
        `INSERT INTO game_sources (id, game_id, type, display_name, url, description, added_by, status, verified_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [source.id, source.game_id, source.type, source.display_name, source.url, source.description ?? null, source.added_by, source.status, source.verified_at ?? null, source.created_at],
      );
    }
  });
}

export async function updateGameCategories(client: CatalogRepositoryClient, gameId: string, categoryIds: readonly string[]): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query("DELETE FROM game_categories WHERE game_id = $1", [gameId]);
    for (const categoryId of categoryIds) {
      await runner.query(
        "INSERT INTO game_categories (game_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [gameId, categoryId],
      );
    }
  });
}

export async function updateGameStatus(client: CatalogRepositoryClient, game: GameSummary): Promise<void> {
  await client.query("UPDATE games SET status = $1, updated_at = NOW() WHERE id = $2", [game.status, game.id]);
}

export async function updateGameIdentityRules(client: CatalogRepositoryClient, gameId: string, identityRules: GameIdentityRules): Promise<void> {
  await client.query(
    "UPDATE games SET identity_rules = $1::jsonb, updated_at = NOW() WHERE id = $2",
    [JSON.stringify(identityRules), gameId],
  );
}

export async function updateGameMetadata(client: CatalogRepositoryClient, gameId: string, title: string, author: string, description: string, coverUrl: string): Promise<void> {
  await client.query(
    "UPDATE games SET title = $1, author = $2, description = $3, cover_url = $4, updated_at = NOW() WHERE id = $5",
    [title, author, description, coverUrl, gameId],
  );
}

export async function updateGameTranslationVersion(client: CatalogRepositoryClient, gameId: string, translationVersion: string): Promise<void> {
  await client.query(
    "UPDATE games SET translation_version = $1, updated_at = NOW() WHERE id = $2",
    [translationVersion, gameId],
  );
}

export function catalogForTierFromStore(tier: SubscriptionTier, store: CatalogStore): GameSummary[] {
  return [...store.games.values()]
    .filter((game) => game.status === "published")
    .filter((game) => canAccessPackage(tier, game.subscription_tier))
    .map((game) => ({ ...game, genres: [...game.genres], installed: false, update_available: false }));
}
