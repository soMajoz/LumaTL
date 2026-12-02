import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const page = readFileSync(new URL("../apps/admin-panel/app/page.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../apps/admin-panel/app/globals.css", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../apps/admin-panel/lib/auth-proxy.ts", import.meta.url), "utf8");
const api = readFileSync(new URL("../apps/api-server/src/server.ts", import.meta.url), "utf8");
const settingsSection = page.split('id="admin-section-settings"')[1]?.split("</section>")[0] ?? "";

describe("admin menu navigation contract", () => {
  it("wires menu items to distinct accessible page routes", () => {
    for (const token of [
      'type AdminSection = "dashboard" | "games" | "releases" | "people" | "support" | "archives" | "operations" | "audit" | "settings";',
      "activeSection",
      "sectionPaths",
      'import Link from "next/link";',
      "return <Link href={sectionPaths[section]}",
      'aria-current={active ? "page" : undefined}',
      'id="admin-section-dashboard"',
      'id="admin-section-games"',
      'id="admin-section-releases"',
      'id="admin-section-people"',
      'id="admin-section-support"',
      'id="admin-section-archives"',
      'id="admin-section-operations"',
      'id="admin-section-audit"',
      'id="admin-section-settings"',
      'href={`${publicApiBase}/ready`}',
    ]) {
      expect(page).toContain(token);
    }

    for (const section of ["dashboard", "games", "releases", "people", "support", "archives", "operations", "audit", "settings"]) {
      expect(page).toMatch(new RegExp(`section="${section}"`));
    }

    const routes = [
      ["games", "games"], ["releases", "releases"], ["users", "people"],
      ["support", "support"], ["archives", "archives"], ["operations", "operations"],
      ["audit", "audit"], ["settings", "settings"],
    ];
    for (const [route, section] of routes) {
      const routeSource = readFileSync(new URL(`../apps/admin-panel/app/${route}/page.tsx`, import.meta.url), "utf8");
      expect(routeSource).toContain(`initialSection="${section}"`);
    }

    for (const selector of [".admin-section", ".settings-grid", ".settings-card", ".admin-nav:focus-visible", ".admin-nav[href]"]) {
      expect(css).toContain(selector);
    }
  });

  it("renders route-specific page headings and does not emulate navigation with scrolling", () => {
    expect(page).toContain("setActiveSection(initialSection);");
    expect(page).not.toContain("scrollToSection");
    expect(page).not.toContain('behavior: "smooth"');
  });

  it("keeps settings informational and free of session-changing actions", () => {
    expect(settingsSection).toContain("Состояние API");
    expect(settingsSection).toContain("HttpOnly cookie");
    expect(settingsSection).not.toContain("signOut()");
  });

  it("surfaces the supported catalog, release, access, support, and operations workflows", () => {
    for (const token of [
      "Создать категорию",
      "Сохранить категории",
      "changeGameStatus",
      "releaseActionsFor",
      "Восстановить",
      "Пользователи и доступ",
      "Проверить подписки",
      "Журнал аудита",
      "Командные переписки",
      "Релиз решения",
    ]) {
      expect(page).toContain(token);
    }
    for (const token of [
      '"/admin/audit-events"',
      '"/admin/subscriptions/reconcile"',
      '"/chat/spaces"',
      '/^\\/chat\\/threads\\/[^/]+\\/messages$/',
      '/^\\/admin\\/games\\/[^/]+\\/categories$/',
      '/^\\/release-archives\\/[^/]+\\/purge$/',
    ]) {
      expect(proxy).toContain(token);
    }
  });

  it("supports staff invitations, account suspension, complete reports, and consent-gated diagnostics", () => {
    expect(page).toContain("Пригласить сотрудника");
    expect(page).toContain("Повторить приглашение");
    expect(page).toContain("Приостановить доступ");
    expect(page).toContain("Возобновить доступ");
    expect(page).toContain("bugReports.map((report)");
    expect(page).not.toContain("bugReports.slice(0, 8)");
    expect(page).toContain("report.diagnostic_consent === true");
    expect(proxy).toContain('/^\\/admin\\/users\\/[^/]+\\/resend-verification$/');
    expect(proxy).toContain('/^\\/admin\\/users\\/[^/]+\\/active$/');
    expect(api).toContain('await issueEmailVerification(user)');
    expect(api).toContain('"user_account_suspended"');
    expect(api).toContain('"cannot_suspend_last_super_admin"');
  });

  it("requires an explicit role selection and protects the final active super administrator", () => {
    expect(page).toContain('const selectedRole = roleDrafts[partner.id] ?? "";');
    expect(page).toContain('<option value="">Выберите роль</option>');
    expect(page).toContain('disabled={!selectedRole}');
    expect(page).not.toContain('roleDrafts[partner.id] ?? "reviewer"');
    expect(api).toContain('"cannot_revoke_last_super_admin"');
  });

  it("hides approval and publication actions from the release creator", () => {
    expect(page).toContain('release.created_by === actorId ? [] : ["approve" as const]');
    expect(page).toContain('release.created_by === actorId ? [] : ["publish"]');
  });
});
