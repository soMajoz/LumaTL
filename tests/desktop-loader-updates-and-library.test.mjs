import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const app = readFileSync(new URL("../apps/desktop-loader/src/App.tsx", import.meta.url), "utf8");

it("keeps launcher updates quiet, shows release notes, and protects the Library resume banner", () => {
  expect(app).toMatch(/body: "При следующем проверенном запуске Лаунчер выберет новейший перевод, совместимый с версией игры\."/);
  expect(app).toMatch(/onClick=\{\(\) => onOpenGame\(item\.gameId!\)\}>Открыть игру/);
  expect(app).toMatch(/onClick=\{onInstallLoaderUpdate\}><Download size=\{15\} \/>Обновить сейчас/);
  expect(app).toMatch(/onInstallLoaderUpdate=\{requestLoaderUpdate\}/);
  expect(app).toMatch(/const requestLoaderUpdate = \(\) => \{[\s\S]*installLoaderUpdate\(\)/);
  expect(app).not.toMatch(/setUpdateConfirmOpen|onConfirm=\{startLoaderUpdate\}|update-confirm-backdrop/);
  expect(app).toMatch(/<div className="top-actions">\{loaderUpdate && <LoaderUpdateAction update=\{loaderUpdate\} busy=\{updateInstallInProgress\} onClick=\{requestLoaderUpdate\} \/>\}\{signedIn \? <div className=\{"status-pill device-status server-" \+ serverReadiness\} role="status" aria-live="polite">/);
  expect(app).toMatch(/<div className="loader-update-tooltip" id="loader-update-summary" role="tooltip"><b>Версия \{update\.version\}<\/b>\{summary && <p>\{summary\}<\/p>\}/);
  expect(app).toMatch(/const filtersActive = Boolean\(query\.trim\(\)\) \|\| genre !== "Все жанры" \|\| tier !== "Все уровни"/);
  expect(app).toMatch(/const singlePlayedGame = section === "Library" && installedCount === 1 && featuredWasPlayed/);
  expect(app).toMatch(/const showSpotlight = section === "Library" && Boolean\(featured\) && \(!filtersActive \|\| singlePlayedGame\)/);
  expect(app).toMatch(/const visibleGames = section === "Library" && showSpotlight && featured[\s\S]*filtered\.filter\(\(game\) => game\.id !== featured\.id\)/);
  expect(app).toMatch(/visibleGames\.length \? visibleGames\.map[\s\S]*: showSpotlight \? null/);
});
