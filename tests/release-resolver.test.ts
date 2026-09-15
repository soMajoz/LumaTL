import { describe, expect, it } from "vitest";
import {
  selectLatestPublishedRelease,
  type TranslationRelease,
} from "@lumatl/shared-types";

const releases = [
  {
    id: "r-212-old",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "2.1.2" } as const,
    translation_version: "1.0.0",
    package_id: "p-212-old",
    tier: "free" as const,
    status: "published" as const,
    published_at: "2026-01-01T00:00:00.000Z",
    release_sequence: 1,
    created_by: "publisher-1",
  },
  {
    id: "r-3-older",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "3" } as const,
    translation_version: "1.0.0",
    package_id: "p-3-older",
    tier: "vip" as const,
    status: "published" as const,
    published_at: "2026-01-15T00:00:00.000Z",
    release_sequence: 2,
    created_by: "publisher-1",
  },
  {
    id: "r-3-latest",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "3" } as const,
    translation_version: "2.0.0",
    package_id: "p-3-latest",
    tier: "vip" as const,
    status: "published" as const,
    published_at: "2026-02-01T00:00:00.000Z",
    release_sequence: 3,
    created_by: "publisher-1",
  },
  {
    id: "r-3-newer-draft",
    game_id: "game-aurora",
    engine: "renpy" as const,
    compatibility: { kind: "exact", game_version: "3" } as const,
    translation_version: "3.0.0",
    package_id: "p-3-newer-draft",
    tier: "vip" as const,
    status: "draft" as const,
    published_at: null,
    release_sequence: 4,
    created_by: "publisher-1",
  },
] satisfies TranslationRelease[];

describe("translation release selection", () => {
  it("selects the newest published release for the selected game version", () => {
    const result = selectLatestPublishedRelease({
      game_id: "game-aurora",
      engine: "renpy",
      game_version: "3",
      user_tier: "vip",
      releases,
    });

    expect(result).toEqual({ reason: "selected", release: releases[2] });
  });

  it("does not substitute a nearby version", () => {
    const result = selectLatestPublishedRelease({
      game_id: "game-aurora",
      engine: "renpy",
      game_version: "2",
      user_tier: "vip",
      releases,
    });

    expect(result).toEqual({ release: null, reason: "no_compatible_release" });
  });

  it("ignores unpublished releases and releases above the user tier", () => {
    const result = selectLatestPublishedRelease({
      game_id: "game-aurora",
      engine: "renpy",
      game_version: "3",
      user_tier: "free",
      releases,
    });

    expect(result).toEqual({ release: null, reason: "no_entitled_release" });
  });

  it("matches a normalized version label without converting its segments", () => {
    const result = selectLatestPublishedRelease({
      game_id: "game-aurora",
      engine: "renpy",
      game_version: " v3 ",
      user_tier: "vip",
      releases,
    });

    expect(result.release?.id).toBe("r-3-latest");
  });
});
