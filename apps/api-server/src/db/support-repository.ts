import type { BugReport, BugReportNotification, ChatMessage, ChatThread, GameSource } from "@lumatl/shared-types";
import type { SupportStore } from "../support.js";
import { withTransaction, type TransactionClient } from "./transaction.js";

export type SupportRepositoryClient = TransactionClient;

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export async function loadSupportStore(client: SupportRepositoryClient, store: SupportStore): Promise<void> {
  const [sources, reports, notifications, threads, messages] = await Promise.all([
    client.query("SELECT id, game_id, type, display_name, url, description, added_by, status, verified_at, created_at FROM game_sources ORDER BY created_at ASC"),
    client.query("SELECT id, game_id, game_version, release_id, resolution_release_id, reporter_user_id, status, title, description, original_text, translated_text, translation_key, diagnostic_consent, created_at, updated_at FROM bug_reports ORDER BY created_at ASC"),
    client.query("SELECT user_id, kind, game_id, bug_report_id, payload FROM notifications ORDER BY created_at ASC"),
    client.query("SELECT id, space, visibility, owner_user_id, game_id FROM chat_threads ORDER BY created_at ASC"),
    client.query("SELECT id, thread_id, author_user_id, body, created_at, edited_at FROM chat_messages ORDER BY created_at ASC"),
  ]);

  store.sources.clear();
  for (const row of sources.rows) {
    const source: GameSource = {
      id: String(row.id), game_id: String(row.game_id), type: row.type as GameSource["type"], display_name: String(row.display_name), url: String(row.url),
      description: row.description ? String(row.description) : undefined, added_by: String(row.added_by), status: row.status as GameSource["status"],
      verified_at: row.verified_at ? iso(row.verified_at) : undefined, created_at: iso(row.created_at),
    };
    store.sources.set(source.id, source);
  }

  store.bugReports.clear();
  for (const row of reports.rows) {
    const report: BugReport = {
      id: String(row.id), game_id: String(row.game_id), game_version: String(row.game_version), release_id: row.release_id ? String(row.release_id) : undefined, resolution_release_id: row.resolution_release_id ? String(row.resolution_release_id) : undefined,
      reporter_user_id: String(row.reporter_user_id), status: row.status as BugReport["status"], title: String(row.title), description: String(row.description),
      original_text: row.original_text ? String(row.original_text) : undefined, translated_text: row.translated_text ? String(row.translated_text) : undefined,
      translation_key: row.translation_key ? String(row.translation_key) : undefined, diagnostic_consent: Boolean(row.diagnostic_consent), created_at: iso(row.created_at), updated_at: row.updated_at ? iso(row.updated_at) : undefined,
    };
    store.bugReports.set(report.id, report);
  }

  store.notifications.clear();
  for (const row of notifications.rows) {
    const notification: BugReportNotification = {
      user_id: String(row.user_id), kind: row.kind as BugReportNotification["kind"], game_id: String(row.game_id), report_id: String(row.bug_report_id ?? (row.payload as { report_id?: string })?.report_id ?? ""),
    };
    const existing = store.notifications.get(notification.user_id) ?? [];
    store.notifications.set(notification.user_id, [...existing, notification]);
  }

  store.chatThreads.clear();
  for (const row of threads.rows) {
    const thread: ChatThread = { id: String(row.id), space: row.space as ChatThread["space"], visibility: row.visibility as ChatThread["visibility"], owner_user_id: row.owner_user_id ? String(row.owner_user_id) : undefined, game_id: row.game_id ? String(row.game_id) : undefined };
    store.chatThreads.set(thread.id, thread);
  }

  store.chatMessages.clear();
  for (const row of messages.rows) {
    const message: ChatMessage = { id: String(row.id), thread_id: String(row.thread_id), author_user_id: String(row.author_user_id), body: String(row.body), created_at: iso(row.created_at), edited_at: row.edited_at ? iso(row.edited_at) : undefined };
    const existing = store.chatMessages.get(message.thread_id) ?? [];
    store.chatMessages.set(message.thread_id, [...existing, message]);
  }
}

export async function insertSource(client: SupportRepositoryClient, source: GameSource): Promise<void> {
  await client.query(
    `INSERT INTO game_sources (id, game_id, type, display_name, url, description, added_by, status, verified_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [source.id, source.game_id, source.type, source.display_name, source.url, source.description ?? null, source.added_by, source.status, source.verified_at ?? null, source.created_at],
  );
}

export async function updateSourceStatus(client: SupportRepositoryClient, source: GameSource): Promise<void> {
  await client.query("UPDATE game_sources SET status = $1, verified_at = $2 WHERE id = $3", [source.status, source.verified_at ?? null, source.id]);
}

export async function insertBugReport(client: SupportRepositoryClient, report: BugReport): Promise<void> {
  await client.query(
    `INSERT INTO bug_reports (id, game_id, game_version, release_id, resolution_release_id, reporter_user_id, status, title, description, original_text, translated_text, translation_key, diagnostic_consent, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [report.id, report.game_id, report.game_version, report.release_id ?? null, report.resolution_release_id ?? null, report.reporter_user_id, report.status, report.title, report.description, report.original_text ?? null, report.translated_text ?? null, report.translation_key ?? null, report.diagnostic_consent, report.created_at],
  );
}

export async function updateBugReportStatus(client: SupportRepositoryClient, reportId: string, status: BugReport["status"], resolutionReleaseId?: string): Promise<void> {
  await client.query("UPDATE bug_reports SET status = $1, resolution_release_id = $2, updated_at = NOW() WHERE id = $3", [status, resolutionReleaseId ?? null, reportId]);
}

export async function insertNotification(client: SupportRepositoryClient, notification: BugReportNotification): Promise<void> {
  await client.query(
    `INSERT INTO notifications (id, user_id, kind, game_id, bug_report_id, payload)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [`notification-${notification.report_id}-${notification.user_id}`, notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
  );
}

export async function insertNotificationOutbox(client: SupportRepositoryClient, notification: BugReportNotification): Promise<void> {
  await client.query(
    `INSERT INTO notification_outbox (id, user_id, kind, game_id, bug_report_id, payload, status)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending')
     ON CONFLICT (id) DO NOTHING`,
    [`notification-${notification.report_id}-${notification.user_id}`, notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
  );
}

export async function insertBugReportWithNotifications(
  client: SupportRepositoryClient,
  report: BugReport,
  notifications: readonly BugReportNotification[],
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `INSERT INTO bug_reports (id, game_id, game_version, release_id, resolution_release_id, reporter_user_id, status, title, description, original_text, translated_text, translation_key, diagnostic_consent, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [report.id, report.game_id, report.game_version, report.release_id ?? null, report.resolution_release_id ?? null, report.reporter_user_id, report.status, report.title, report.description, report.original_text ?? null, report.translated_text ?? null, report.translation_key ?? null, report.diagnostic_consent, report.created_at],
    );
    for (const notification of notifications) {
      await runner.query(
        `INSERT INTO notification_outbox (id, user_id, kind, game_id, bug_report_id, payload, status)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending')
         ON CONFLICT (id) DO NOTHING`,
        [`notification-${notification.report_id}-${notification.user_id}`, notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
      );
    }
  });
}

export async function processNotificationOutbox(client: SupportRepositoryClient, limit = 50): Promise<number> {
  const connection = client.connect ? await client.connect() : null;
  const runner = connection ?? client;
  try {
    await runner.query("BEGIN");
    const pending = await runner.query(
      `SELECT id, user_id, kind, game_id, bug_report_id, payload, attempts
         FROM notification_outbox
        WHERE status = 'pending' AND next_attempt_at <= NOW()
        ORDER BY created_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    for (const row of pending.rows) {
      const notification: BugReportNotification = {
        user_id: String(row.user_id),
        kind: row.kind as BugReportNotification["kind"],
        game_id: String(row.game_id),
        report_id: String(row.bug_report_id ?? (row.payload as { report_id?: string })?.report_id ?? ""),
      };
      await runner.query(
        `INSERT INTO notifications (id, user_id, kind, game_id, bug_report_id, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [String(row.id), notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
      );
      await runner.query(
        `UPDATE notification_outbox
            SET status = 'sent', attempts = attempts + 1, sent_at = NOW(), last_error = NULL
          WHERE id = $1`,
        [String(row.id)],
      );
    }
    await runner.query("COMMIT");
    return pending.rows.length;
  } catch (error) {
    await runner.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    connection?.release();
  }
}

export async function insertChatThread(client: SupportRepositoryClient, thread: ChatThread): Promise<void> {
  await client.query(
    `INSERT INTO chat_threads (id, space, visibility, owner_user_id, game_id) VALUES ($1, $2, $3, $4, $5)`,
    [thread.id, thread.space, thread.visibility, thread.owner_user_id ?? null, thread.game_id ?? null],
  );
}

export async function insertChatMessage(client: SupportRepositoryClient, message: ChatMessage): Promise<void> {
  await client.query(
    `INSERT INTO chat_messages (id, thread_id, author_user_id, body, created_at) VALUES ($1, $2, $3, $4, $5)`,
    [message.id, message.thread_id, message.author_user_id, message.body, message.created_at],
  );
}
