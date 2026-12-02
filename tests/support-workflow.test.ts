import { describe, expect, it } from "vitest";
import { canAssignSupportReport, canPurgeSupportReport, canReadSupportReport, canTakeSupportReport, canWriteSupportReport, categoryFromLegacyTitle } from "../apps/api-server/src/support-workflow";

const translation = { game_id: "game-a", category: "translation_error" as const };
const technical = { game_id: "game-a", category: "game_wont_launch" as const };
const scopedTranslator = { id: "translator", roles: ["translator"] as const, assigned_game_ids: ["game-a"], title_scopes: [{ game_id: "game-a", role: "translator" as const }] };
const scopedReviewer = { id: "reviewer", roles: ["reviewer"] as const, assigned_game_ids: ["game-a"], title_scopes: [{ game_id: "game-a", role: "reviewer" as const }] };
const moderator = { id: "moderator", roles: ["moderator"] as const, assigned_game_ids: [] };
const admin = { id: "admin", roles: ["admin"] as const, assigned_game_ids: [] };

describe("support category access", () => {
  it("gives translation access to scoped translators and read-only reviewers", () => {
    expect(canReadSupportReport(scopedTranslator, translation)).toBe(true);
    expect(canWriteSupportReport(scopedTranslator, translation)).toBe(true);
    expect(canReadSupportReport(scopedReviewer, translation)).toBe(true);
    expect(canWriteSupportReport(scopedReviewer, translation)).toBe(false);
    expect(canReadSupportReport({ ...scopedTranslator, assigned_game_ids: ["game-b"], title_scopes: [{ game_id: "game-b", role: "translator" }] }, translation)).toBe(false);
  });

  it("routes technical and other work to moderators while admins retain global access", () => {
    expect(canReadSupportReport(moderator, technical)).toBe(true);
    expect(canWriteSupportReport(moderator, technical)).toBe(true);
    expect(canAssignSupportReport(moderator, technical)).toBe(true);
    expect(canReadSupportReport(moderator, translation)).toBe(false);
    expect(canTakeSupportReport(scopedTranslator, technical)).toBe(false);
    expect(canReadSupportReport(admin, translation)).toBe(true);
    expect(canWriteSupportReport(admin, technical)).toBe(true);
  });

  it("allows only the super administrator to purge an archived case", () => {
    expect(canPurgeSupportReport({ id: "admin", roles: ["admin"], assigned_game_ids: [] }, { archived_at: "2026-01-01T00:00:00.000Z" })).toBe(false);
    expect(canPurgeSupportReport({ id: "root", roles: ["super_admin"], assigned_game_ids: [] }, { archived_at: undefined })).toBe(false);
    expect(canPurgeSupportReport({ id: "root", roles: ["super_admin"], assigned_game_ids: [] }, { archived_at: "2026-01-01T00:00:00.000Z" })).toBe(true);
  });

  it("maps known legacy titles and keeps unknown custom titles under other", () => {
    expect(categoryFromLegacyTitle("Не найден перевод")).toBe("missing_translation");
    expect(categoryFromLegacyTitle("Не удаётся выбрать папку")).toBe("folder_selection");
    expect(categoryFromLegacyTitle("Непонятная старая тема")).toBe("other");
  });
});
