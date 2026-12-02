export type CatalogViewGame = {
  title: string;
  author: string;
  subtitle: string;
  description: string;
  genres: readonly string[];
  tier: string;
  installed?: boolean;
  updated?: boolean;
};

export type CatalogViewFilters = {
  section: string;
  query: string;
  genre: string;
  tier: string;
};

export function matchesCatalogView(game: CatalogViewGame, filters: CatalogViewFilters): boolean {
  const normalizedQuery = filters.query.trim().toLowerCase();
  const matchesQuery = !normalizedQuery
    || `${game.title} ${game.author} ${game.subtitle} ${game.description}`.toLowerCase().includes(normalizedQuery);
  const matchesGenre = filters.genre === "Все жанры" || game.genres.includes(filters.genre);
  const matchesTier = filters.tier === "Все уровни" || game.tier.toLowerCase() === filters.tier.toLowerCase();
  const matchesSection = filters.section === "Updates"
    ? Boolean(game.updated)
    : filters.section === "Library"
      ? Boolean(game.installed)
      : true;

  return matchesQuery && matchesGenre && matchesTier && matchesSection;
}
