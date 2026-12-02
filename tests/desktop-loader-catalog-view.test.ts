import { describe, expect, it } from "vitest";
import { matchesCatalogView, type CatalogViewGame } from "../apps/desktop-loader/src/catalog-view";

const installedStory: CatalogViewGame = {
  title: "Aurora Letters",
  author: "LumaTL",
  subtitle: "aurora letters",
  description: "A quiet story",
  genres: ["story"],
  tier: "Free",
  installed: true,
  updated: false,
};

const catalogOnly: CatalogViewGame = {
  title: "Afterlight Protocol",
  author: "Studio",
  subtitle: "afterlight protocol",
  description: "A fantasy story",
  genres: ["fantasy"],
  tier: "Vip",
  installed: false,
  updated: true,
};

const baseFilters = {
  query: "",
  genre: "Все жанры",
  tier: "Все уровни",
};

describe("desktop launcher catalog view filtering", () => {
  it("shows installed games in the library and keeps catalog-only games in Browse catalog", () => {
    expect(matchesCatalogView(installedStory, { ...baseFilters, section: "Library" })).toBe(true);
    expect(matchesCatalogView(catalogOnly, { ...baseFilters, section: "Library" })).toBe(false);
    expect(matchesCatalogView(installedStory, { ...baseFilters, section: "Browse catalog" })).toBe(true);
    expect(matchesCatalogView(catalogOnly, { ...baseFilters, section: "Browse catalog" })).toBe(true);
  });

  it("does not use account tier as a filter for the full catalog", () => {
    expect(matchesCatalogView(catalogOnly, { ...baseFilters, section: "Browse catalog" })).toBe(true);
    expect(matchesCatalogView(catalogOnly, { ...baseFilters, section: "Browse catalog", tier: "VIP" })).toBe(true);
  });

  it("preserves search, genre, and tier filters on the visible view", () => {
    expect(matchesCatalogView(catalogOnly, {
      ...baseFilters,
      section: "Browse catalog",
      query: "fantasy",
      genre: "fantasy",
      tier: "VIP",
    })).toBe(true);
    expect(matchesCatalogView(catalogOnly, {
      ...baseFilters,
      section: "Browse catalog",
      query: "missing",
    })).toBe(false);
    expect(matchesCatalogView(catalogOnly, {
      ...baseFilters,
      section: "Browse catalog",
      genre: "story",
    })).toBe(false);
  });
});
