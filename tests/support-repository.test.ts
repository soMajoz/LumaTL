import { describe, expect, it } from "vitest";
import { createSupportStore } from "../apps/api-server/src/support";
import { loadSupportStore, insertBugReportMessageWithAttachments, insertBugReportWithNotifications, insertChatMessage, insertChatThread, insertNotification, insertNotificationOutbox, insertSource, processNotificationOutbox, processSupportEmailOutbox, SupportAttachmentLimitError, type SupportRepositoryClient } from "../apps/api-server/src/db/support-repository";

describe("support repository", () => {
  it("hydrates support and chat state from normalized rows", async () => {
    const store = createSupportStore();
    const client: SupportRepositoryClient = {
      async query(text) {
        if (text.includes("FROM game_sources")) return { rows: [{ id: "source-1", game_id: "game-1", type: "project", display_name: "Project", url: "https://example.com", added_by: "user-1", status: "approved", created_at: "2026-01-01T00:00:00Z" }] };
        if (text.includes("FROM bug_reports")) return { rows: [{ id: "bug-1", game_id: "game-1", game_version: "3", reporter_user_id: "user-1", status: "new", title: "Missing", description: "Missing line", diagnostic_consent: false, created_at: "2026-01-01T00:00:00Z" }] };
        if (text.includes("FROM bug_report_attachments")) return { rows: [] };
        if (text.includes("FROM bug_report_messages")) return { rows: [] };
        if (text.includes("FROM notifications")) return { rows: [{ user_id: "translator-1", kind: "bug_report", game_id: "game-1", bug_report_id: "bug-1", payload: {} }] };
        if (text.includes("FROM chat_threads")) return { rows: [{ id: "thread-1", space: "users", visibility: "public", game_id: "game-1" }] };
        if (text.includes("FROM chat_messages")) return { rows: [{ id: "message-1", thread_id: "thread-1", author_user_id: "user-1", body: "Hello", created_at: "2026-01-01T00:00:00Z" }] };
        return { rows: [{ id: "message-1", thread_id: "thread-1", author_user_id: "user-1", body: "Hello", created_at: "2026-01-01T00:00:00Z" }] };
      },
    };
    await loadSupportStore(client, store);
    expect(store.sources.get("source-1")).toMatchObject({ status: "approved" });
    expect(store.bugReports.get("bug-1")).toMatchObject({ game_version: "3" });
    expect(store.notifications.get("translator-1")).toEqual([{ user_id: "translator-1", kind: "bug_report", game_id: "game-1", report_id: "bug-1" }]);
    expect(store.chatMessages.get("thread-1")).toEqual([expect.objectContaining({ body: "Hello" })]);
  });

  it("writes source, notification and chat mutations with parameters", async () => {
    const writes: string[] = [];
    const client: SupportRepositoryClient = {
      async query(text) { writes.push(text); return { rows: [] }; },
    };
    await insertSource(client, { id: "source-1", game_id: "game-1", type: "project", display_name: "Project", url: "https://example.com", added_by: "user-1", status: "pending", created_at: "2026-01-01T00:00:00Z" });
    await insertNotification(client, { user_id: "translator-1", kind: "bug_report", game_id: "game-1", report_id: "bug-1" });
    await insertChatThread(client, { id: "thread-1", space: "users", visibility: "public", game_id: "game-1" });
    await insertChatMessage(client, { id: "message-1", thread_id: "thread-1", author_user_id: "user-1", body: "Hello", created_at: "2026-01-01T00:00:00Z" });
    expect(writes).toEqual(expect.arrayContaining([expect.stringContaining("INSERT INTO game_sources"), expect.stringContaining("INSERT INTO notifications"), expect.stringContaining("INSERT INTO chat_threads"), expect.stringContaining("INSERT INTO chat_messages")]));
  });

  it("does not pretend to persist chat mutations when the database write fails", async () => {
    const client: SupportRepositoryClient = {
      async query(text) {
        if (text.includes("chat_threads")) throw new Error("chat write failed");
        return { rows: [] };
      },
    };
    await expect(insertChatThread(client, { id: "thread-fail", space: "users", visibility: "public", game_id: "game-1" })).rejects.toThrow("chat write failed");
  });

  it("moves pending outbox notifications to sent notifications idempotently", async () => {
    const queries: string[] = [];
    const client: SupportRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("FROM notification_outbox")) {
          return { rows: [{ id: "notification-bug-1-translator-1", user_id: "translator-1", kind: "bug_report", game_id: "game-1", bug_report_id: "bug-1", payload: { report_id: "bug-1" }, attempts: 0 }] };
        }
        return { rows: [] };
      },
    };
    await insertNotificationOutbox(client, { user_id: "translator-1", kind: "bug_report", game_id: "game-1", report_id: "bug-1" });
    const processed = await processNotificationOutbox(client);
    expect(processed).toBe(1);
    expect(queries).toEqual(expect.arrayContaining([expect.stringContaining("INSERT INTO notification_outbox"), expect.stringContaining("FROM notification_outbox"), expect.stringContaining("INSERT INTO notifications"), expect.stringContaining("UPDATE notification_outbox")]));
  });

  it("writes a bug report and its notification outbox entries in one transaction", async () => {
    const queries: string[] = [];
    let failOnOutbox = false;
    const client: SupportRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (failOnOutbox && text.includes("notification_outbox")) throw new Error("outbox failure");
        return { rows: [] };
      },
    };
    const report = {
      id: "bug-transaction",
      game_id: "game-1",
      game_version: "3",
      reporter_user_id: "user-1",
      status: "new" as const,
      title: "Missing",
      description: "Line",
      diagnostic_consent: false,
      created_at: "2026-01-01T00:00:00Z",
    };
    await insertBugReportWithNotifications(client, report, [{ user_id: "translator-1", kind: "bug_report", game_id: "game-1", report_id: report.id }]);
    expect(queries[0]).toBe("BEGIN");
    expect(queries).toContain("COMMIT");
    failOnOutbox = true;
    await expect(insertBugReportWithNotifications(client, report, [{ user_id: "translator-1", kind: "bug_report", game_id: "game-1", report_id: report.id }])).rejects.toThrow("outbox failure");
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  it("checks cumulative attachment limits under the ticket lock before inserting a reply", async () => {
    const queries: string[] = [];
    const client: SupportRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("COUNT(*)")) return { rows: [{ count: 3, bytes: 100 }] };
        return { rows: [{ id: "bug-1" }] };
      },
    };
    await expect(insertBugReportMessageWithAttachments(client, {
      id: "message-1", report_id: "bug-1", author_user_id: "user-1", visibility: "public", body: "Reply", created_at: "2026-01-01T00:00:00Z",
    }, [{ id: "attachment-4", file_name: "shot.png", mime_type: "image/png", size_bytes: 1, sha256: "a".repeat(64), created_at: "2026-01-01T00:00:00Z", bytes: Buffer.from([1]) }])).rejects.toBeInstanceOf(SupportAttachmentLimitError);
    expect(queries[0]).toBe("BEGIN");
    expect(queries).toContain("SELECT id FROM bug_reports WHERE id = $1 FOR UPDATE");
    expect(queries.at(-1)).toBe("ROLLBACK");
  });

  it("retries support email delivery without putting report text or file content in the mail job", async () => {
    const queries: string[] = [];
    const sendInputs: Array<Record<string, unknown>> = [];
    const client: SupportRepositoryClient = {
      async query(text) {
        queries.push(text);
        if (text.includes("FROM notification_outbox o JOIN users")) return { rows: [{ id: "outbox-1", user_id: "user-1", kind: "bug_report_reply", bug_report_id: "bug-1", email_attempts: 0, email: "user@example.test", is_staff: false }] };
        return { rows: [] };
      },
    };
    const processed = await processSupportEmailOutbox(client, async (input) => {
      sendInputs.push(input);
      throw new Error("SMTP temporarily unavailable");
    });
    expect(processed).toBe(1);
    expect(sendInputs).toEqual([{ to: "user@example.test", kind: "bug_report_reply", report_id: "bug-1", idempotency_key: "outbox-1", portal: "customer" }]);
    expect(queries.some((query) => query.includes("email_status = 'pending'") && query.includes("last_email_error"))).toBe(true);
  });

  it("routes staff email notices to the protected support workspace", async () => {
    const client: SupportRepositoryClient = {
      async query(text) {
        if (text.includes("FROM notification_outbox o JOIN users")) return { rows: [{ id: "outbox-staff", user_id: "publisher-1", kind: "bug_report", bug_report_id: "bug-2", email_attempts: 0, email: "publisher@example.test", is_staff: true }] };
        return { rows: [] };
      },
    };
    const messages: Array<Record<string, unknown>> = [];
    const processed = await processSupportEmailOutbox(client, async (input) => { messages.push(input); });
    expect(processed).toBe(1);
    expect(messages).toEqual([{ to: "publisher@example.test", kind: "bug_report", report_id: "bug-2", idempotency_key: "outbox-staff", portal: "staff" }]);
  });
});
