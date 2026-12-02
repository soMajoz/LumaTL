import { describe, expect, it } from "vitest";
import {
  chatPermissions,
  routeBugReportNotifications,
  visibleChatSpaces,
  type BugReport,
  type ChatThread,
  type ReleaseWorkflowActor,
} from "@lumatl/shared-types";

const publisher: ReleaseWorkflowActor = {
  user_id: "publisher-1",
  roles: ["publisher"],
  assigned_game_ids: ["game-aurora"],
};

const userThread: ChatThread = {
  id: "thread-1",
  space: "users",
  visibility: "public",
  game_id: "game-aurora",
};

const privateThread: ChatThread = {
  id: "thread-private",
  space: "users",
  visibility: "private",
  owner_user_id: "user-1",
  game_id: "game-aurora",
};

describe("catalog support and communication policy", () => {
  it("keeps publisher access title-aware without exposing private user threads", () => {
    expect(chatPermissions(publisher, "publishers")).toMatchObject({ can_read: true, can_write: true });
    expect(chatPermissions(publisher, "users", userThread)).toMatchObject({ can_read: true, can_write: true });
    expect(chatPermissions(publisher, "users", { ...userThread, game_id: "game-other" })).toMatchObject({ can_read: true, can_write: false });
    expect(chatPermissions(publisher, "users", privateThread)).toMatchObject({ can_read: false, can_write: false });
  });

  it("ignores a title scope when the corresponding staff role is revoked", () => {
    const revokedPublisher = {
      ...publisher,
      roles: ["translator"] as const,
      title_scopes: [{ game_id: "game-aurora", role: "publisher" as const }],
    };
    expect(chatPermissions(revokedPublisher, "users", userThread)).toMatchObject({ can_read: true, can_write: false });
  });

  it("shows moderators every space except administration and users only the public user space", () => {
    expect(visibleChatSpaces({ user_id: "mod", roles: ["moderator"], assigned_game_ids: [] })).toEqual(["publishers", "users", "moderation"]);
    expect(visibleChatSpaces({ user_id: "user-1", roles: ["customer"], assigned_game_ids: [] })).toEqual(["users"]);
    expect(visibleChatSpaces({ user_id: "admin", roles: ["admin"], assigned_game_ids: [] })).toEqual(["administration", "publishers", "users", "moderation"]);
  });

  it("routes a translation report to the scoped translators and publishers", () => {
    const report: BugReport = {
      id: "bug-1",
      game_id: "game-aurora",
      game_version: "3",
      release_id: "aurora-v3-latest",
      reporter_user_id: "user-1",
      status: "new",
      category: "missing_translation",
      title: "Missing line",
      description: "The menu item is still in English.",
      diagnostic_consent: false,
      created_at: "2026-09-15T00:00:00.000Z",
    };

    expect(routeBugReportNotifications(report, [
      { user_id: "translator-1", game_id: "game-aurora", roles: ["translator"] },
      { user_id: "publisher-1", game_id: "game-aurora", roles: ["publisher"] },
      { user_id: "publisher-1", game_id: "game-aurora", roles: ["translator", "publisher"] },
      { user_id: "moderator-1", game_id: "game-other", roles: ["moderator"] },
      { user_id: "user-1", game_id: "game-aurora", roles: ["customer"] },
    ])).toEqual([
      { user_id: "translator-1", kind: "bug_report", game_id: "game-aurora", report_id: "bug-1" },
      { user_id: "publisher-1", kind: "bug_report", game_id: "game-aurora", report_id: "bug-1" },
    ]);
  });

  it("routes non-translation problems only to moderators, regardless of game assignment", () => {
    const report: BugReport = {
      id: "bug-tech", game_id: "game-aurora", game_version: "3", reporter_user_id: "user-1",
      status: "new", category: "game_wont_launch", title: "Game will not launch", description: "Crash", diagnostic_consent: false,
      created_at: "2026-09-15T00:00:00.000Z",
    };
    expect(routeBugReportNotifications(report, [
      { user_id: "moderator-1", game_id: "game-other", roles: ["moderator"] },
      { user_id: "translator-1", game_id: "game-aurora", roles: ["translator"] },
      { user_id: "reviewer-1", game_id: "game-aurora", roles: ["reviewer"] },
    ])).toEqual([{ user_id: "moderator-1", kind: "bug_report", game_id: "game-aurora", report_id: "bug-tech" }]);
  });
});
