import { randomUUID } from "node:crypto";
import type { GameInstallation, LaunchJournalEntry } from "@lumatl/shared-types";
import { withTransaction, type TransactionClient } from "./transaction.js";

export type InstallationRepositoryClient = {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: readonly Record<string, unknown>[] }>;
};

export async function upsertInstallation(client: InstallationRepositoryClient, installation: GameInstallation): Promise<string> {
  const result = await client.query(
    `INSERT INTO game_installations
      (id, user_id, device_id, game_id, path, executable_path, detected_version, fingerprint, status, last_verified_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (user_id, device_id, game_id, path) DO UPDATE
       SET executable_path = EXCLUDED.executable_path, detected_version = EXCLUDED.detected_version,
           fingerprint = EXCLUDED.fingerprint, status = EXCLUDED.status,
           last_verified_at = EXCLUDED.last_verified_at, updated_at = EXCLUDED.updated_at
     RETURNING id`,
    [installation.id, installation.user_id, installation.device_id, installation.game_id, installation.path, installation.executable_path, installation.detected_version, installation.fingerprint, installation.status, installation.last_verified_at, installation.created_at, installation.updated_at],
  );
  return String(result.rows[0]?.id ?? installation.id);
}

export async function loadInstallations(client: InstallationRepositoryClient, userId: string, deviceId: string): Promise<GameInstallation[]> {
  const result = await client.query(
    `SELECT id, user_id, device_id, game_id, path, executable_path, detected_version,
            fingerprint, status, last_verified_at, created_at, updated_at
       FROM game_installations
      WHERE user_id = $1 AND device_id = $2
      ORDER BY updated_at DESC`,
    [userId, deviceId],
  );
  return result.rows.map((row) => ({
    id: String(row.id), user_id: String(row.user_id), device_id: String(row.device_id),
    game_id: String(row.game_id), path: String(row.path), executable_path: String(row.executable_path),
    detected_version: String(row.detected_version), fingerprint: String(row.fingerprint),
    status: row.status as GameInstallation["status"],
    last_verified_at: new Date(String(row.last_verified_at)).toISOString(),
    created_at: new Date(String(row.created_at)).toISOString(),
    updated_at: new Date(String(row.updated_at)).toISOString(),
  }));
}

export async function insertLaunchJournal(client: InstallationRepositoryClient, entry: LaunchJournalEntry): Promise<void> {
  await client.query(
    `INSERT INTO launch_journal (id, launch_session_id, user_id, stage, details, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [entry.id, entry.launch_session_id, entry.user_id, entry.stage, JSON.stringify(entry.details ?? {}), entry.created_at],
  );
}

export async function closeLaunchSessionWithJournal(
  client: TransactionClient,
  sessionId: string,
  userId: string,
  stage: "game_exited" | "failed" | "session_closed",
  details: Record<string, unknown>,
  closedAt: string,
): Promise<boolean> {
  return withTransaction(client, async (runner) => {
    const closed = await runner.query(
      `UPDATE launch_sessions
          SET status = 'closed',
              provider_token_hash = NULL,
              artifact_issued_at = NULL,
              expires_at = $3,
              closed_at = COALESCE(closed_at, $3)
        WHERE id = $1 AND user_id = $2 AND status = 'active'
        RETURNING id`,
      [sessionId, userId, closedAt],
    );
    if (closed.rows.length === 0) return false;

    if (stage !== "session_closed") {
      await insertLaunchJournal(runner, {
        id: `journal-${randomUUID()}`,
        launch_session_id: sessionId,
        user_id: userId,
        stage,
        details,
        created_at: closedAt,
      });
    }
    await insertLaunchJournal(runner, {
      id: `journal-${randomUUID()}`,
      launch_session_id: sessionId,
      user_id: userId,
      stage: "session_closed",
      details: { closed_by: stage === "session_closed" ? "client" : stage },
      created_at: closedAt,
    });
    return true;
  });
}

export async function recordActiveLaunchEvent(
  client: TransactionClient,
  entry: LaunchJournalEntry,
): Promise<boolean> {
  return withTransaction(client, async (runner) => {
    const active = await runner.query(
      `SELECT id
         FROM launch_sessions
        WHERE id = $1 AND user_id = $2 AND status = 'active' AND expires_at > NOW()
        FOR UPDATE`,
      [entry.launch_session_id, entry.user_id],
    );
    if (active.rows.length === 0) return false;
    await insertLaunchJournal(runner, entry);
    return true;
  });
}
