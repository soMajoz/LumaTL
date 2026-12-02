import type { BugReport, BugReportCategory, SystemRole } from "@lumatl/shared-types";

export const bugReportCategoryLabels: Record<BugReportCategory, string> = {
  missing_translation: "Не найден перевод",
  translation_error: "Ошибка перевода",
  translation_not_applied: "Перевод не применяется",
  game_wont_launch: "Игра не запускается",
  folder_selection: "Не удаётся выбрать папку",
  after_update: "Проблема после обновления",
  other: "Другая проблема",
};

const translationCategories = new Set<BugReportCategory>([
  "missing_translation",
  "translation_error",
  "translation_not_applied",
]);

export function categoryFromLegacyTitle(title: string): BugReportCategory {
  const normalized = title.trim().toLocaleLowerCase("ru-RU");
  if (normalized.includes("не найден перевод") || normalized.includes("missing translation")) return "missing_translation";
  if (normalized.includes("ошибка перевода") || normalized.includes("translation error")) return "translation_error";
  if (normalized.includes("перевод не применяется") || normalized.includes("translation not applied")) return "translation_not_applied";
  if (normalized.includes("не удаётся выбрать папку") || normalized.includes("не удается выбрать папку") || normalized.includes("folder selection")) return "folder_selection";
  if (normalized.includes("после обновления") || normalized.includes("after update")) return "after_update";
  if (normalized.includes("не запускается") || normalized.includes("won't launch") || normalized.includes("wont launch")) return "game_wont_launch";
  return "other";
}

export function isTranslationIssue(category: BugReportCategory | undefined): boolean {
  return category !== undefined && translationCategories.has(category);
}

export type SupportActor = {
  id: string;
  roles: readonly SystemRole[];
  assigned_game_ids: readonly string[];
  title_scopes?: readonly { game_id: string; role: "translator" | "publisher" | "reviewer" }[];
};

function hasRole(actor: SupportActor, role: SystemRole): boolean {
  return actor.roles.includes(role);
}

function isGlobalAdmin(actor: SupportActor): boolean {
  return hasRole(actor, "admin") || hasRole(actor, "super_admin");
}

function hasGameRole(actor: SupportActor, gameId: string, role: "translator" | "publisher" | "reviewer"): boolean {
  if (actor.title_scopes !== undefined) {
    return actor.title_scopes.some((scope) => scope.game_id === gameId && scope.role === role) && hasRole(actor, role);
  }
  return hasRole(actor, role) && actor.assigned_game_ids.includes(gameId);
}

export function canReadSupportReport(actor: SupportActor, report: Pick<BugReport, "game_id" | "category">): boolean {
  if (isGlobalAdmin(actor) || hasRole(actor, "moderator") && !isTranslationIssue(report.category)) return true;
  if (!isTranslationIssue(report.category)) return false;
  return hasGameRole(actor, report.game_id, "translator")
    || hasGameRole(actor, report.game_id, "publisher")
    || hasGameRole(actor, report.game_id, "reviewer");
}

export function canWriteSupportReport(actor: SupportActor, report: Pick<BugReport, "game_id" | "category">): boolean {
  if (isGlobalAdmin(actor)) return true;
  if (hasRole(actor, "moderator")) return !isTranslationIssue(report.category);
  if (!isTranslationIssue(report.category)) return false;
  return hasGameRole(actor, report.game_id, "translator") || hasGameRole(actor, report.game_id, "publisher");
}

export function canAssignSupportReport(actor: SupportActor, report: Pick<BugReport, "game_id" | "category">): boolean {
  return isGlobalAdmin(actor) || hasRole(actor, "moderator") && !isTranslationIssue(report.category);
}

export function canTakeSupportReport(actor: SupportActor, report: Pick<BugReport, "game_id" | "category">): boolean {
  return canWriteSupportReport(actor, report);
}

export function canPurgeSupportReport(actor: SupportActor, report: Pick<BugReport, "archived_at">): boolean {
  return hasRole(actor, "super_admin") && Boolean(report.archived_at);
}

export function categoryNeedsGameStaff(category: BugReportCategory): boolean {
  return isTranslationIssue(category);
}

export function categoryTitle(category: BugReportCategory): string {
  return bugReportCategoryLabels[category];
}
