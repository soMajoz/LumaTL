import type { EngineId, ReleaseApprovalRequest, TranslationRelease, TranslationReleaseArchive } from "@lumatl/shared-types";
import { insertAuditEvent, insertAuditEventIfAbsent, type AuditEventInput } from "./audit-repository.js";
import { withTransaction, type TransactionClient } from "./transaction.js";

export type ReleaseRepositoryClient = TransactionClient;

function mapReleaseRows(rows: readonly Record<string, unknown>[]): TranslationRelease[] {
  const releases = new Map<string, TranslationRelease>();
  for (const row of rows) {
    if (releases.has(String(row.id))) continue;
    const compatibility = row.kind === "fingerprint"
      ? { kind: "fingerprint" as const, value: String(row.fingerprint) }
      : { kind: "exact" as const, game_version: String(row.game_version) };
    releases.set(String(row.id), {
      id: String(row.id),
      game_id: String(row.game_id),
      engine: (row.engine ?? "renpy") as EngineId,
      compatibility,
      translation_version: String(row.translation_version),
      package_id: String(row.package_id),
      tier: row.tier as TranslationRelease["tier"],
      status: row.status as TranslationRelease["status"],
      published_at: row.published_at ? new Date(String(row.published_at)).toISOString() : null,
      release_sequence: Number(row.release_sequence),
      created_by: String(row.created_by),
    });
  }
  return [...releases.values()];
}

async function queryReleases(client: ReleaseRepositoryClient, gameId?: string, publishedOnly = false): Promise<TranslationRelease[]> {
  const result = await client.query(
    `SELECT r.id, r.game_id, r.created_by, g.engine, r.translation_version, r.package_id, r.tier, r.status,
            r.published_at, r.release_sequence, c.kind, c.game_version, c.fingerprint
       FROM translation_releases r
       JOIN games g ON g.id = r.game_id
       JOIN release_compatibilities c ON c.release_id = r.id
      WHERE ${gameId ? "r.game_id = $1 AND " : ""}${publishedOnly ? "r.status = 'published'" : "TRUE"}
      ORDER BY r.published_at DESC, r.release_sequence DESC, r.id ASC`,
    gameId ? [gameId] : [],
  );
  return mapReleaseRows(result.rows);
}

export function loadPublishedReleases(client: ReleaseRepositoryClient, gameId: string): Promise<TranslationRelease[]> {
  return queryReleases(client, gameId, true);
}

export function loadAllReleases(client: ReleaseRepositoryClient): Promise<TranslationRelease[]> {
  return queryReleases(client);
}

export async function insertRelease(client: ReleaseRepositoryClient, release: TranslationRelease): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `INSERT INTO translation_releases
        (id, game_id, created_by, package_id, translation_version, tier, status, release_sequence, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [release.id, release.game_id, release.created_by, release.package_id, release.translation_version, release.tier, release.status, release.release_sequence, release.published_at],
    );
    await runner.query(
      `INSERT INTO release_compatibilities (id, release_id, kind, game_version, fingerprint)
       VALUES ($1, $2, $3, $4, $5)`,
      [`compat-${release.id}`, release.id, release.compatibility.kind, release.compatibility.kind === "exact" ? release.compatibility.game_version : null, release.compatibility.kind === "fingerprint" ? release.compatibility.value : null],
    );
  });
}

export async function updateReleaseStatus(client: ReleaseRepositoryClient, release: TranslationRelease): Promise<void> {
  await client.query(
    `UPDATE translation_releases SET status = $1, published_at = $2, updated_at = NOW() WHERE id = $3`,
    [release.status, release.published_at, release.id],
  );
}

export async function loadReleaseArchives(client: ReleaseRepositoryClient): Promise<TranslationReleaseArchive[]> {
  const result = await client.query(
    `SELECT id, release_id, snapshot, archived_by, reason, archived_at, purged_at, purged_by
       FROM translation_release_archive
      WHERE purged_at IS NULL
      ORDER BY archived_at DESC, id ASC`,
  );
  return result.rows.map((row) => ({
    id: String(row.id),
    release_id: String(row.release_id),
    snapshot: row.snapshot as TranslationRelease,
    archived_by: String(row.archived_by),
    reason: row.reason ? String(row.reason) : undefined,
    archived_at: new Date(String(row.archived_at)).toISOString(),
    purged_at: row.purged_at ? new Date(String(row.purged_at)).toISOString() : undefined,
    purged_by: row.purged_by ? String(row.purged_by) : undefined,
  }));
}

export async function insertReleaseArchive(
  client: ReleaseRepositoryClient,
  archive: TranslationReleaseArchive,
): Promise<void> {
  await client.query(
    `INSERT INTO translation_release_archive
      (id, release_id, snapshot, archived_by, reason, archived_at)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6)
     ON CONFLICT (release_id) WHERE purged_at IS NULL DO NOTHING`,
    [archive.id, archive.release_id, JSON.stringify(archive.snapshot), archive.archived_by, archive.reason ?? null, archive.archived_at],
  );
}

export async function purgeReleaseArchive(
  client: ReleaseRepositoryClient,
  archiveId: string,
  purgedBy: string,
  purgedAt: string,
): Promise<void> {
  await client.query(
    `DELETE FROM translation_release_archive
      WHERE id = $1 AND purged_at IS NULL`,
    [archiveId],
  );
}

export async function purgeReleaseArchiveWithAudit(
  client: ReleaseRepositoryClient,
  archiveId: string,
  purgedAt: string,
  audit: AuditEventInput,
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `DELETE FROM translation_release_archive
        WHERE id = $1 AND purged_at IS NULL`,
      [archiveId],
    );
    await insertAuditEvent(runner, audit);
  });
}

export async function loadApprovalRequests(client: ReleaseRepositoryClient): Promise<ReleaseApprovalRequest[]> {
  const result = await client.query(`SELECT id, release_id, game_id, kind, requested_by, status, decided_by, decision_reason, created_at, decided_at FROM approval_requests ORDER BY created_at ASC`);
  return result.rows.map((row) => ({
    id: String(row.id),
    release_id: String(row.release_id),
    game_id: String(row.game_id),
    kind: row.kind as ReleaseApprovalRequest["kind"],
    requested_by: String(row.requested_by),
    status: row.status as ReleaseApprovalRequest["status"],
    decided_by: row.decided_by ? String(row.decided_by) : undefined,
    decision_reason: row.decision_reason ? String(row.decision_reason) : undefined,
    created_at: row.created_at ? new Date(String(row.created_at)).toISOString() : undefined,
    decided_at: row.decided_at ? new Date(String(row.decided_at)).toISOString() : undefined,
  }));
}

export async function insertApprovalRequest(client: ReleaseRepositoryClient, request: ReleaseApprovalRequest): Promise<void> {
  await client.query(
    `INSERT INTO approval_requests (id, release_id, game_id, kind, requested_by, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [request.id, request.release_id, request.game_id, request.kind, request.requested_by, request.status, request.created_at],
  );
}

export async function updateApprovalRequest(client: ReleaseRepositoryClient, request: ReleaseApprovalRequest): Promise<void> {
  await client.query(
    `UPDATE approval_requests SET status = $1, decided_by = $2, decision_reason = $3, decided_at = $4 WHERE id = $5`,
    [request.status, request.decided_by ?? null, request.decision_reason ?? null, request.decided_at ?? null, request.id],
  );
}

class ApprovalTransitionConflict extends Error {}

export async function decideApprovalWithTransition(
  client: ReleaseRepositoryClient,
  input: {
    updated_request: ReleaseApprovalRequest;
    current_release?: TranslationRelease;
    updated_release?: TranslationRelease;
    archive?: TranslationReleaseArchive;
    audit: AuditEventInput;
  },
): Promise<boolean> {
  try {
    return await withTransaction(client, async (runner) => {
      const approval = await runner.query(
        `UPDATE approval_requests
            SET status = $1, decided_by = $2, decision_reason = $3, decided_at = $4
          WHERE id = $5 AND status = 'pending'
          RETURNING id`,
        [
          input.updated_request.status,
          input.updated_request.decided_by ?? null,
          input.updated_request.decision_reason ?? null,
          input.updated_request.decided_at ?? null,
          input.updated_request.id,
        ],
      );
      if (approval.rows.length === 0) return false;

      if (input.current_release && input.updated_release) {
        const release = await runner.query(
          `UPDATE translation_releases
              SET status = $1, published_at = $2, updated_at = NOW()
            WHERE id = $3 AND status = $4
            RETURNING id`,
          [
            input.updated_release.status,
            input.updated_release.published_at,
            input.updated_release.id,
            input.current_release.status,
          ],
        );
        if (release.rows.length === 0) throw new ApprovalTransitionConflict();
      }

      if (input.archive) {
        await runner.query(
          `INSERT INTO translation_release_archive
            (id, release_id, snapshot, archived_by, reason, archived_at)
           VALUES ($1, $2, $3::jsonb, $4, $5, $6)
           ON CONFLICT (release_id) WHERE purged_at IS NULL DO NOTHING`,
          [
            input.archive.id,
            input.archive.release_id,
            JSON.stringify(input.archive.snapshot),
            input.archive.archived_by,
            input.archive.reason ?? null,
            input.archive.archived_at,
          ],
        );
      }

      await insertAuditEvent(runner, input.audit);
      return true;
    });
  } catch (error) {
    if (error instanceof ApprovalTransitionConflict) return false;
    throw error;
  }
}

class ReleaseTransitionConflict extends Error {}

export async function transitionReleaseWithAudit(
  client: ReleaseRepositoryClient,
  input: {
    current_release: TranslationRelease;
    updated_release: TranslationRelease;
    archive?: TranslationReleaseArchive;
    audit: AuditEventInput;
  },
): Promise<boolean> {
  try {
    return await withTransaction(client, async (runner) => {
      const release = await runner.query(
        `UPDATE translation_releases
            SET status = $1, published_at = $2, updated_at = NOW()
          WHERE id = $3 AND status = $4
          RETURNING id`,
        [
          input.updated_release.status,
          input.updated_release.published_at,
          input.updated_release.id,
          input.current_release.status,
        ],
      );
      if (release.rows.length === 0) throw new ReleaseTransitionConflict();

      if (input.archive) await insertReleaseArchive(runner, input.archive);
      await insertAuditEvent(runner, input.audit);
      return true;
    });
  } catch (error) {
    if (error instanceof ReleaseTransitionConflict) return false;
    throw error;
  }
}

export async function finalizeArtifactUpload(
  client: ReleaseRepositoryClient,
  input: {
    current_release: TranslationRelease;
    updated_release: TranslationRelease;
    audit: AuditEventInput;
  },
): Promise<boolean> {
  return withTransaction(client, async (runner) => {
    const release = await runner.query(
      `UPDATE translation_releases
          SET status = $1, published_at = $2, updated_at = NOW()
        WHERE id = $3 AND status IN ($4, $1)
        RETURNING id`,
      [
        input.updated_release.status,
        input.updated_release.published_at,
        input.updated_release.id,
        input.current_release.status,
      ],
    );
    if (release.rows.length === 0) return false;
    await insertAuditEventIfAbsent(runner, input.audit);
    return true;
  });
}
