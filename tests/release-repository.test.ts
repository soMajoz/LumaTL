import { describe, expect, it } from "vitest";
import { insertApprovalRequest, insertRelease, loadPublishedReleases, updateApprovalRequest, updateReleaseStatus, type ReleaseRepositoryClient } from "../apps/api-server/src/db/release-repository";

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

  it("writes release and approval transitions through parameterized SQL", async () => {
    const queries: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: ReleaseRepositoryClient = {
      async query(text, values = []) {
        queries.push({ text, values });
        return { rows: [] };
      },
    };
    const release = {
      id: "release-2", game_id: "game-aurora", engine: "renpy" as const, compatibility: { kind: "exact" as const, game_version: "3" },
      translation_version: "3.0.0", package_id: "package-2", tier: "vip" as const, status: "approved" as const,
      published_at: null, release_sequence: 5, created_by: "publisher-1",
    };
    await insertRelease(client, release);
    await updateReleaseStatus(client, { ...release, status: "published", published_at: "2026-09-15T00:00:00.000Z" });
    const approval = { id: "approval-1", release_id: release.id, game_id: release.game_id, kind: "publish" as const, requested_by: "publisher-1", status: "pending" as const };
    await insertApprovalRequest(client, approval);
    await updateApprovalRequest(client, { ...approval, status: "approved", decided_by: "admin-1" });
    expect(queries.filter((query) => query.text.includes("INSERT INTO translation_releases"))).toHaveLength(1);
    expect(queries.filter((query) => query.text.includes("UPDATE translation_releases"))).toHaveLength(1);
    expect(queries.filter((query) => query.text.includes("INSERT INTO approval_requests"))).toHaveLength(1);
    expect(queries.filter((query) => query.text.includes("UPDATE approval_requests"))).toHaveLength(1);
  });
});
