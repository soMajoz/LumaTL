import { describe, expect, it } from "vitest";
import { decideApprovalWithTransition, finalizeArtifactUpload, insertApprovalRequest, insertRelease, loadAllReleases, loadApprovalRequests, loadPublishedReleases, loadReleaseArchives, transitionReleaseWithAudit, updateApprovalRequest, updateReleaseStatus, type ReleaseRepositoryClient } from "../apps/api-server/src/db/release-repository";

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

  it("loads release, approval, and active archive state from persistence", async () => {
    const client: ReleaseRepositoryClient = {
      async query(text) {
        if (text.includes("FROM translation_releases")) {
          return {
            rows: [{
              id: "release-current",
              game_id: "game-aurora",
              created_by: "publisher-1",
              engine: "renpy",
              translation_version: "4.0.0",
              package_id: "package-current",
              tier: "vip",
              status: "published",
              published_at: "2026-09-17T00:00:00.000Z",
              release_sequence: 8,
              kind: "exact",
              game_version: "3",
              fingerprint: null,
            }],
          };
        }
        if (text.includes("FROM approval_requests")) {
          return {
            rows: [{
              id: "approval-current",
              release_id: "release-current",
              game_id: "game-aurora",
              kind: "publish",
              requested_by: "publisher-1",
              status: "pending",
              created_at: "2026-09-17T00:00:00.000Z",
            }],
          };
        }
        return {
          rows: [{
            id: "archive-current",
            release_id: "release-old",
            snapshot: { id: "release-old" },
            archived_by: "admin-1",
            reason: "retired",
            archived_at: "2026-09-16T00:00:00.000Z",
            purged_at: null,
            purged_by: null,
          }],
        };
      },
    };

    await expect(loadAllReleases(client)).resolves.toHaveLength(1);
    await expect(loadApprovalRequests(client)).resolves.toMatchObject([{ id: "approval-current", status: "pending" }]);
    await expect(loadReleaseArchives(client)).resolves.toMatchObject([{ id: "archive-current", release_id: "release-old" }]);
  });

  it("commits approval, release, archive, and audit writes as one transaction", async () => {
    const queries: string[] = [];
    const client: ReleaseRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("UPDATE approval_requests") || text.includes("UPDATE translation_releases")) {
          return { rows: [{ id: "updated" }] };
        }
        return { rows: [] };
      },
    };
    const release = {
      id: "release-archive",
      game_id: "game-aurora",
      engine: "renpy" as const,
      compatibility: { kind: "exact" as const, game_version: "3" },
      translation_version: "3.0.0",
      package_id: "package-archive",
      tier: "vip" as const,
      status: "withdrawn" as const,
      published_at: null,
      release_sequence: 6,
      created_by: "publisher-1",
    };
    const result = await decideApprovalWithTransition(client, {
      updated_request: {
        id: "approval-archive",
        release_id: release.id,
        game_id: release.game_id,
        kind: "archive",
        requested_by: "publisher-1",
        status: "approved",
        decided_by: "admin-1",
        decided_at: "2026-09-17T00:00:00.000Z",
      },
      current_release: release,
      updated_release: { ...release, status: "archived" },
      archive: {
        id: "archive-1",
        release_id: release.id,
        snapshot: release,
        archived_by: "admin-1",
        archived_at: "2026-09-17T00:00:00.000Z",
      },
      audit: {
        id: "audit-1",
        actor_id: "admin-1",
        event_type: "approval_approved",
        target_type: "approval_request",
        target_id: "approval-archive",
        details: { status: "archived" },
      },
    });

    expect(result).toBe(true);
    expect(queries[0]).toBe("BEGIN");
    expect(queries.some((query) => query.includes("UPDATE approval_requests") && query.includes("status = 'pending'"))).toBe(true);
    expect(queries.some((query) => query.includes("UPDATE translation_releases") && query.includes("AND status = $4"))).toBe(true);
    expect(queries.some((query) => query.includes("INSERT INTO translation_release_archive"))).toBe(true);
    expect(queries.some((query) => query.includes("INSERT INTO audit_events"))).toBe(true);
    expect(queries.at(-1)).toBe("COMMIT");
  });

  it("rolls back approval when the release status changed concurrently", async () => {
    const queries: string[] = [];
    const client: ReleaseRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("UPDATE approval_requests")) return { rows: [{ id: "approval-1" }] };
        if (text.includes("UPDATE translation_releases")) return { rows: [] };
        return { rows: [] };
      },
    };
    const release = {
      id: "release-raced",
      game_id: "game-aurora",
      engine: "renpy" as const,
      compatibility: { kind: "exact" as const, game_version: "3" },
      translation_version: "3.0.0",
      package_id: "package-raced",
      tier: "vip" as const,
      status: "approved" as const,
      published_at: null,
      release_sequence: 7,
      created_by: "publisher-1",
    };

    await expect(decideApprovalWithTransition(client, {
      updated_request: {
        id: "approval-raced",
        release_id: release.id,
        game_id: release.game_id,
        kind: "publish",
        requested_by: "publisher-1",
        status: "approved",
        decided_by: "admin-1",
      },
      current_release: release,
      updated_release: { ...release, status: "published" },
      audit: {
        id: "audit-raced",
        actor_id: "admin-1",
        event_type: "approval_approved",
        target_type: "approval_request",
        target_id: "approval-raced",
        details: {},
      },
    })).resolves.toBe(false);

    expect(queries).toContain("ROLLBACK");
    expect(queries).not.toContain("COMMIT");
    expect(queries.some((query) => query.includes("INSERT INTO audit_events"))).toBe(false);
  });

  it("commits a direct release transition, archive, and audit as one transaction", async () => {
    const queries: string[] = [];
    const client: ReleaseRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("UPDATE translation_releases")) return { rows: [{ id: "release-direct" }] };
        return { rows: [] };
      },
    };
    const release = {
      id: "release-direct",
      game_id: "game-aurora",
      engine: "renpy" as const,
      compatibility: { kind: "exact" as const, game_version: "3" },
      translation_version: "3.0.0",
      package_id: "package-direct",
      tier: "vip" as const,
      status: "withdrawn" as const,
      published_at: null,
      release_sequence: 9,
      created_by: "admin-1",
    };

    await expect(transitionReleaseWithAudit(client, {
      current_release: release,
      updated_release: { ...release, status: "archived" },
      archive: {
        id: "archive-direct",
        release_id: release.id,
        snapshot: release,
        archived_by: "admin-1",
        reason: "retired",
        archived_at: "2026-09-17T00:00:00.000Z",
      },
      audit: {
        id: "audit-direct",
        actor_id: "admin-1",
        event_type: "release_state_changed",
        target_type: "translation_release",
        target_id: release.id,
        details: { status: "archived" },
      },
    })).resolves.toBe(true);

    expect(queries[0]).toBe("BEGIN");
    expect(queries.some((query) => query.includes("INSERT INTO translation_release_archive"))).toBe(true);
    expect(queries.some((query) => query.includes("INSERT INTO audit_events"))).toBe(true);
    expect(queries.at(-1)).toBe("COMMIT");
  });

  it("rolls back a direct release transition when the status is stale", async () => {
    const queries: string[] = [];
    const client: ReleaseRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("UPDATE translation_releases")) return { rows: [] };
        return { rows: [] };
      },
    };
    const release = {
      id: "release-stale",
      game_id: "game-aurora",
      engine: "renpy" as const,
      compatibility: { kind: "exact" as const, game_version: "3" },
      translation_version: "3.0.0",
      package_id: "package-stale",
      tier: "vip" as const,
      status: "approved" as const,
      published_at: null,
      release_sequence: 10,
      created_by: "admin-1",
    };

    await expect(transitionReleaseWithAudit(client, {
      current_release: release,
      updated_release: { ...release, status: "published" },
      audit: {
        id: "audit-stale",
        actor_id: "admin-1",
        event_type: "release_state_changed",
        target_type: "translation_release",
        target_id: release.id,
        details: { status: "published" },
      },
    })).resolves.toBe(false);

    expect(queries).toContain("ROLLBACK");
    expect(queries).not.toContain("COMMIT");
    expect(queries.some((query) => query.includes("INSERT INTO audit_events"))).toBe(false);
  });

  it("finalizes an already-written artifact idempotently when the release is already validating", async () => {
    const queries: string[] = [];
    const client: ReleaseRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("UPDATE translation_releases")) return { rows: [{ id: "release-upload" }] };
        return { rows: [] };
      },
    };
    const release = {
      id: "release-upload",
      game_id: "game-aurora",
      engine: "renpy" as const,
      compatibility: { kind: "exact" as const, game_version: "3" },
      translation_version: "3.0.0",
      package_id: "package-upload",
      tier: "vip" as const,
      status: "validating" as const,
      published_at: null,
      release_sequence: 11,
      created_by: "publisher-1",
    };

    await expect(finalizeArtifactUpload(client, {
      current_release: { ...release, status: "validating" },
      updated_release: release,
      audit: {
        id: "audit-artifact-upload-release-upload",
        actor_id: "publisher-1",
        event_type: "artifact_uploaded",
        target_type: "translation_release",
        target_id: release.id,
        details: { package_id: release.package_id },
      },
    })).resolves.toBe(true);

    expect(queries.some((query) => query.includes("status IN ($4, $1)"))).toBe(true);
    expect(queries.some((query) => query.includes("ON CONFLICT (id) DO NOTHING"))).toBe(true);
    expect(queries.at(-1)).toBe("COMMIT");
  });
});
