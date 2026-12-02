import { randomUUID } from "node:crypto";
import type {
  BugReport,
  BugReportNotification,
  BugReportMessage,
  ChatMessage,
  ChatThread,
  GameSource,
  GameSourceStatus,
  GameSourceType,
} from "@lumatl/shared-types";

export type SupportStore = {
  sources: Map<string, GameSource>;
  bugReports: Map<string, BugReport>;
  bugReportAttachmentContent: Map<string, Buffer>;
  bugReportMessages: Map<string, BugReportMessage[]>;
  notifications: Map<string, BugReportNotification[]>;
  chatThreads: Map<string, ChatThread>;
  chatMessages: Map<string, ChatMessage[]>;
};

export function createSupportStore(): SupportStore {
  const source: GameSource = {
    id: "source-aurora-official",
    game_id: "game-aurora",
    type: "official_store",
    display_name: "Aurora Letters — official page",
    url: "https://example.com/games/aurora-letters",
    description: "Official title page provided by the publisher.",
    added_by: "admin-demo",
    status: "approved",
    verified_at: "2026-01-01T00:00:00.000Z",
    created_at: "2026-01-01T00:00:00.000Z",
  };
  return {
    sources: new Map([[source.id, source]]),
    bugReports: new Map(),
    bugReportAttachmentContent: new Map(),
    bugReportMessages: new Map(),
    notifications: new Map(),
    chatThreads: new Map(),
    chatMessages: new Map(),
  };
}

export function validateSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function addSource(
  store: SupportStore,
  input: { game_id: string; type: GameSourceType; display_name: string; url: string; description?: string; added_by: string; status: GameSourceStatus },
  now = Date.now(),
): GameSource {
  const source = createSource(input, now);
  store.sources.set(source.id, source);
  return source;
}

export function createSource(
  input: { game_id: string; type: GameSourceType; display_name: string; url: string; description?: string; added_by: string; status: GameSourceStatus },
  now = Date.now(),
): GameSource {
  return {
    id: `source-${randomUUID()}`,
    game_id: input.game_id,
    type: input.type,
    display_name: input.display_name.trim(),
    url: input.url.trim(),
    description: input.description?.trim() || undefined,
    added_by: input.added_by,
    status: input.status,
    verified_at: input.status === "approved" ? new Date(now).toISOString() : undefined,
    created_at: new Date(now).toISOString(),
  };
}

export function setSourceStatus(store: SupportStore, sourceId: string, status: GameSourceStatus, now = Date.now()): GameSource | null {
  const source = store.sources.get(sourceId);
  if (!source) return null;
  const updated = withSourceStatus(source, status, now);
  store.sources.set(sourceId, updated);
  return updated;
}

export function withSourceStatus(source: GameSource, status: GameSourceStatus, now = Date.now()): GameSource {
  return {
    ...source,
    status,
    verified_at: status === "approved" ? new Date(now).toISOString() : source.verified_at,
  };
}

export function addBugReport(
  store: SupportStore,
  input: Omit<BugReport, "id" | "status" | "created_at">,
  now = Date.now(),
): BugReport {
  const report = createBugReport(input, now);
  store.bugReports.set(report.id, report);
  return report;
}

export function createBugReport(
  input: Omit<BugReport, "id" | "status" | "created_at">,
  now = Date.now(),
): BugReport {
  return {
    ...input,
    id: `bug-${randomUUID()}`,
    status: "new",
    created_at: new Date(now).toISOString(),
  };
}

export function addNotifications(store: SupportStore, notifications: readonly BugReportNotification[]): void {
  for (const notification of notifications) {
    const existing = store.notifications.get(notification.user_id) ?? [];
    if (!existing.some((item) => item.report_id === notification.report_id && item.kind === notification.kind)) {
      store.notifications.set(notification.user_id, [...existing, notification]);
    }
  }
}
