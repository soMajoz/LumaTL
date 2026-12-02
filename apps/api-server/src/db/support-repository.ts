import type { BugReport, BugReportAttachment, BugReportMessage, BugReportNotification, ChatMessage, ChatThread, GameSource } from "@lumatl/shared-types";
import type { SupportStore } from "../support.js";
import type { UploadedBugReportAttachment } from "../bug-report-attachments.js";
import { withTransaction, type TransactionClient } from "./transaction.js";
import { BUG_REPORT_ATTACHMENT_MAX_TOTAL_BYTES } from "../bug-report-attachments.js";

export type SupportRepositoryClient = TransactionClient;

export class SupportAttachmentLimitError extends Error {
  constructor() { super("bug_report_attachment_total_limit"); }
}

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

export async function loadSupportStore(client: SupportRepositoryClient, store: SupportStore): Promise<void> {
  const [sources, reports, reportAttachments, reportMessages, notifications, threads, messages] = await Promise.all([
    client.query("SELECT id, game_id, type, display_name, url, description, added_by, status, verified_at, created_at FROM game_sources ORDER BY created_at ASC"),
    client.query("SELECT id, game_id, game_version, release_id, resolution_release_id, reporter_user_id, status, category, assigned_user_id, archived_at, archived_by_user_id, title, description, original_text, translated_text, translation_key, diagnostic_consent, created_at, updated_at FROM bug_reports ORDER BY created_at ASC"),
    client.query("SELECT id, bug_report_id, message_id, file_name, mime_type, size_bytes, sha256, created_at FROM bug_report_attachments ORDER BY created_at ASC, id ASC"),
    client.query("SELECT id, bug_report_id, author_user_id, visibility, body, created_at FROM bug_report_messages ORDER BY created_at ASC, id ASC"),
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
  store.bugReportAttachmentContent.clear();
  for (const row of reports.rows) {
    const report: BugReport = {
      id: String(row.id), game_id: String(row.game_id), game_version: String(row.game_version), release_id: row.release_id ? String(row.release_id) : undefined, resolution_release_id: row.resolution_release_id ? String(row.resolution_release_id) : undefined,
      reporter_user_id: String(row.reporter_user_id), status: row.status as BugReport["status"], category: row.category as BugReport["category"], assigned_user_id: row.assigned_user_id ? String(row.assigned_user_id) : undefined,
      archived_at: row.archived_at ? iso(row.archived_at) : undefined, archived_by_user_id: row.archived_by_user_id ? String(row.archived_by_user_id) : undefined, title: String(row.title), description: String(row.description),
      original_text: row.original_text ? String(row.original_text) : undefined, translated_text: row.translated_text ? String(row.translated_text) : undefined,
      translation_key: row.translation_key ? String(row.translation_key) : undefined, diagnostic_consent: Boolean(row.diagnostic_consent), created_at: iso(row.created_at), updated_at: row.updated_at ? iso(row.updated_at) : undefined,
    };
    store.bugReports.set(report.id, report);
  }

  for (const row of reportAttachments.rows) {
    const attachment: BugReportAttachment = {
      id: String(row.id),
      file_name: String(row.file_name),
      mime_type: row.mime_type as BugReportAttachment["mime_type"],
      size_bytes: Number(row.size_bytes),
      sha256: String(row.sha256),
      created_at: iso(row.created_at),
      message_id: row.message_id ? String(row.message_id) : undefined,
    };
    const report = store.bugReports.get(String(row.bug_report_id));
    if (report) report.attachments = [...(report.attachments ?? []), attachment];
  }

  store.bugReportMessages.clear();
  for (const row of reportMessages.rows) {
    const message: BugReportMessage = {
      id: String(row.id), report_id: String(row.bug_report_id), author_user_id: String(row.author_user_id),
      visibility: row.visibility as BugReportMessage["visibility"], body: String(row.body), created_at: iso(row.created_at),
      attachments: [],
    };
    const report = store.bugReports.get(message.report_id);
    message.attachments = (report?.attachments ?? []).filter((attachment) => attachment.message_id === message.id);
    const existing = store.bugReportMessages.get(message.report_id) ?? [];
    store.bugReportMessages.set(message.report_id, [...existing, message]);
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
    `INSERT INTO bug_reports (id, game_id, game_version, release_id, resolution_release_id, reporter_user_id, status, category, title, description, original_text, translated_text, translation_key, diagnostic_consent, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [report.id, report.game_id, report.game_version, report.release_id ?? null, report.resolution_release_id ?? null, report.reporter_user_id, report.status, report.category ?? "other", report.title, report.description, report.original_text ?? null, report.translated_text ?? null, report.translation_key ?? null, report.diagnostic_consent, report.created_at],
  );
}

export async function updateBugReportStatus(client: SupportRepositoryClient, reportId: string, status: BugReport["status"], resolutionReleaseId?: string, archivedByUserId?: string): Promise<void> {
  await client.query(
    `UPDATE bug_reports
        SET status = $1,
            resolution_release_id = $2,
            archived_at = CASE WHEN $4::text IS NOT NULL THEN COALESCE(archived_at, NOW()) ELSE archived_at END,
            archived_by_user_id = CASE WHEN $4::text IS NOT NULL THEN COALESCE(archived_by_user_id, $4) ELSE archived_by_user_id END,
            updated_at = NOW()
      WHERE id = $3`,
    [status, resolutionReleaseId ?? null, reportId, archivedByUserId ?? null],
  );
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
    `INSERT INTO notification_outbox (id, user_id, kind, game_id, bug_report_id, payload, status, email_status)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', 'pending')
     ON CONFLICT (id) DO NOTHING`,
    [`notification-${notification.report_id}-${notification.user_id}`, notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
  );
}

export async function insertBugReportWithNotifications(
  client: SupportRepositoryClient,
  report: BugReport,
  notifications: readonly BugReportNotification[],
  attachments: readonly UploadedBugReportAttachment[] = [],
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query(
      `INSERT INTO bug_reports (id, game_id, game_version, release_id, resolution_release_id, reporter_user_id, status, category, title, description, original_text, translated_text, translation_key, diagnostic_consent, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [report.id, report.game_id, report.game_version, report.release_id ?? null, report.resolution_release_id ?? null, report.reporter_user_id, report.status, report.category ?? "other", report.title, report.description, report.original_text ?? null, report.translated_text ?? null, report.translation_key ?? null, report.diagnostic_consent, report.created_at],
    );
    for (const attachment of attachments) {
      await runner.query(
        `INSERT INTO bug_report_attachments (id, bug_report_id, file_name, mime_type, size_bytes, sha256, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [attachment.id, report.id, attachment.file_name, attachment.mime_type, attachment.size_bytes, attachment.sha256, attachment.bytes, attachment.created_at],
      );
    }
    for (const notification of notifications) {
      await runner.query(
        `INSERT INTO notification_outbox (id, user_id, kind, game_id, bug_report_id, payload, status, email_status)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', 'pending')
         ON CONFLICT (id) DO NOTHING`,
        [`notification-${notification.report_id}-${notification.user_id}`, notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
      );
    }
  });
}

export async function insertBugReportMessageWithAttachments(
  client: SupportRepositoryClient,
  input: { id: string; report_id: string; author_user_id: string; visibility: "public" | "internal"; body: string; created_at: string; new_status?: BugReport["status"] },
  attachments: readonly UploadedBugReportAttachment[] = [],
): Promise<void> {
  await withTransaction(client, async (runner) => {
    await runner.query("SELECT id FROM bug_reports WHERE id = $1 FOR UPDATE", [input.report_id]);
    const totals = await runner.query(
      "SELECT COUNT(*)::integer AS count, COALESCE(SUM(size_bytes), 0)::integer AS bytes FROM bug_report_attachments WHERE bug_report_id = $1",
      [input.report_id],
    );
    const count = Number(totals.rows[0]?.count ?? 0);
    const bytes = Number(totals.rows[0]?.bytes ?? 0);
    if (count + attachments.length > 3 || bytes + attachments.reduce((sum, attachment) => sum + attachment.size_bytes, 0) > BUG_REPORT_ATTACHMENT_MAX_TOTAL_BYTES) {
      throw new SupportAttachmentLimitError();
    }
    await runner.query(
      "INSERT INTO bug_report_messages (id, bug_report_id, author_user_id, visibility, body, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
      [input.id, input.report_id, input.author_user_id, input.visibility, input.body, input.created_at],
    );
    for (const attachment of attachments) {
      await runner.query(
        `INSERT INTO bug_report_attachments (id, bug_report_id, message_id, file_name, mime_type, size_bytes, sha256, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [attachment.id, input.report_id, input.id, attachment.file_name, attachment.mime_type, attachment.size_bytes, attachment.sha256, attachment.bytes, attachment.created_at],
      );
    }
    await runner.query("UPDATE bug_reports SET status = COALESCE($1, status), updated_at = NOW() WHERE id = $2", [input.new_status ?? null, input.report_id]);
  });
}

export async function updateBugReportAssignee(client: SupportRepositoryClient, reportId: string, userId: string | null): Promise<void> {
  await client.query("UPDATE bug_reports SET assigned_user_id = $1, updated_at = NOW() WHERE id = $2", [userId, reportId]);
}

export async function claimBugReport(client: SupportRepositoryClient, reportId: string, userId: string): Promise<boolean> {
  const result = await client.query(
    `UPDATE bug_reports
        SET assigned_user_id = $1, status = 'in_progress', updated_at = NOW()
      WHERE id = $2 AND (assigned_user_id IS NULL OR assigned_user_id = $1)
      RETURNING id`,
    [userId, reportId],
  );
  return result.rows.length > 0;
}

export async function updateBugReportArchive(client: SupportRepositoryClient, reportId: string, actorId: string, archived: boolean): Promise<void> {
  await client.query(
    "UPDATE bug_reports SET archived_at = $1, archived_by_user_id = $2, updated_at = NOW() WHERE id = $3",
    [archived ? new Date().toISOString() : null, archived ? actorId : null, reportId],
  );
}

export async function enqueueSupportNotification(client: SupportRepositoryClient, notification: BugReportNotification, eventId: string): Promise<void> {
  await client.query(
    `INSERT INTO notification_outbox (id, user_id, kind, game_id, bug_report_id, payload, status, email_status)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', 'pending') ON CONFLICT (id) DO NOTHING`,
    [`support-${notification.report_id}-${eventId}-${notification.user_id}`, notification.user_id, notification.kind, notification.game_id, notification.report_id, JSON.stringify({ report_id: notification.report_id })],
  );
}

export async function purgeBugReportWithAudit(client: SupportRepositoryClient, input: { report_id: string; actor_id: string; reason: string; audit_id: string }): Promise<boolean> {
  return withTransaction(client, async (runner) => {
    const found = await runner.query("SELECT id, archived_at FROM bug_reports WHERE id = $1 FOR UPDATE", [input.report_id]);
    if (!found.rows[0] || !found.rows[0].archived_at) return false;
    await runner.query("DELETE FROM notification_outbox WHERE bug_report_id = $1", [input.report_id]);
    await runner.query("DELETE FROM notifications WHERE bug_report_id = $1", [input.report_id]);
    await runner.query("DELETE FROM bug_reports WHERE id = $1", [input.report_id]);
    await runner.query(
      `INSERT INTO audit_events (id, actor_id, event_type, target_type, target_id, details)
       VALUES ($1, $2, 'bug_report_purged', 'bug_report', $3, $4::jsonb)`,
      [input.audit_id, input.actor_id, input.report_id, JSON.stringify({ reason: input.reason })],
    );
    return true;
  });
}

export async function getBugReportAttachmentContent(
  client: SupportRepositoryClient,
  reportId: string,
  attachmentId: string,
): Promise<{ attachment: BugReportAttachment; bytes: Buffer } | null> {
  const result = await client.query(
    `SELECT id, file_name, mime_type, size_bytes, sha256, created_at, content
       FROM bug_report_attachments
      WHERE bug_report_id = $1 AND id = $2`,
    [reportId, attachmentId],
  );
  const row = result.rows[0];
  if (!row) return null;
  const attachment: BugReportAttachment = {
    id: String(row.id),
    file_name: String(row.file_name),
    mime_type: row.mime_type as BugReportAttachment["mime_type"],
    size_bytes: Number(row.size_bytes),
    sha256: String(row.sha256),
    created_at: iso(row.created_at),
  };
  const bytes = Buffer.isBuffer(row.content) ? row.content : Buffer.from(row.content as Uint8Array);
  return { attachment, bytes };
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

export async function processSupportEmailOutbox(
  client: SupportRepositoryClient,
  send: (input: { to: string; kind: BugReportNotification["kind"]; report_id: string; idempotency_key: string; portal: "customer" | "staff" }) => Promise<void>,
  limit = 20,
): Promise<number> {
  const connection = client.connect ? await client.connect() : null;
  const runner = connection ?? client;
  let pending: readonly Record<string, unknown>[] = [];
  try {
    await runner.query("BEGIN");
    const rows = await runner.query(
      `SELECT o.id, o.user_id, o.kind, o.bug_report_id, o.email_attempts, u.email,
              CASE WHEN o.user_id = b.reporter_user_id THEN FALSE ELSE EXISTS (
                SELECT 1 FROM user_roles r
                 WHERE r.user_id = o.user_id
                   AND r.role IN ('translator', 'publisher', 'reviewer', 'moderator', 'admin', 'super_admin')
              ) END AS is_staff
         FROM notification_outbox o JOIN users u ON u.id = o.user_id
         LEFT JOIN bug_reports b ON b.id = o.bug_report_id
        WHERE (o.email_status = 'pending' AND o.next_email_attempt_at <= NOW())
           OR (o.email_status = 'sending' AND o.email_claimed_at < NOW() - INTERVAL '5 minutes')
        ORDER BY o.created_at ASC LIMIT $1 FOR UPDATE OF o SKIP LOCKED`,
      [limit],
    );
    pending = rows.rows;
    for (const row of pending) {
      await runner.query(
        "UPDATE notification_outbox SET email_status = 'sending', email_claimed_at = NOW(), email_attempts = email_attempts + 1 WHERE id = $1",
        [String(row.id)],
      );
    }
    await runner.query("COMMIT");
  } catch (error) {
    await runner.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    connection?.release();
  }

  for (const row of pending) {
    const id = String(row.id);
    try {
      await send({
        to: String(row.email),
        kind: row.kind as BugReportNotification["kind"],
        report_id: String(row.bug_report_id),
        idempotency_key: id,
        portal: row.is_staff === true || row.is_staff === "t" ? "staff" : "customer",
      });
      await client.query("UPDATE notification_outbox SET email_status = 'sent', email_sent_at = NOW(), email_claimed_at = NULL, last_email_error = NULL WHERE id = $1", [id]);
    } catch (error) {
      const attempt = Math.max(1, Number(row.email_attempts ?? 0) + 1);
      const delaySeconds = Math.min(86_400, 30 * 2 ** Math.min(attempt - 1, 11));
      const safeError = "smtp_delivery_failed";
      await client.query(
        `UPDATE notification_outbox
            SET email_status = 'pending', email_claimed_at = NULL, next_email_attempt_at = NOW() + ($2 * INTERVAL '1 second'), last_email_error = $3
          WHERE id = $1`,
        [id, delaySeconds, safeError],
      );
    }
  }
  return pending.length;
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
