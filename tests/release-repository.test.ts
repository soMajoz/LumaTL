import { describe, expect, it } from "vitest";
import { loadPublishedReleases, type ReleaseRepositoryClient } from "../apps/api-server/src/db/release-repository";

describe("release repository", () => {
  it("maps normalized release compatibility rows to shared immutable contracts", async () => {
    const client: ReleaseRepositoryClient = {
      async query() {
        return {
          rows: [
            {
              id: "release-1",
              game_id: "game-aurora",
              created_by: "publisher-1",
              translation_version: "2.0.0",
              package_id: "package-1",
              tier: "vip",
              status: "published",
              published_at: "2026-02-01T00:00:00.000Z",
              release_sequence: 4,
              kind: "exact",
              game_version: "3",
              fingerprint: null,
            },
          ],
        };
      },
    };

    await expect(loadPublishedReleases(client, "game-aurora")).resolves.toEqual([{
      id: "release-1",
      game_id: "game-aurora",
      engine: "renpy",
      compatibility: { kind: "exact", game_version: "3" },
      translation_version: "2.0.0",
      package_id: "package-1",
      tier: "vip",
      status: "published",
      published_at: "2026-02-01T00:00:00.000Z",
      release_sequence: 4,
      created_by: "publisher-1",
    }]);
  });
});
