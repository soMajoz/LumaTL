import { readFileSync, existsSync } from "node:fs";
import { it } from "vitest";

it("preserves the public website design and interaction contract", () => {
  const page = readFileSync(new URL("../apps/web-site/app/page.tsx", import.meta.url), "utf8");
  const cabinetPath = new URL("../apps/web-site/app/cabinet/page.tsx", import.meta.url);
  const css = readFileSync(new URL("../apps/web-site/app/globals.css", import.meta.url), "utf8");
  const dockerfile = readFileSync(new URL("../apps/web-site/Dockerfile", import.meta.url), "utf8");

  if (!existsSync(cabinetPath)) {
    throw new Error("Expected a separate /cabinet page for the approved customer cabinet design.");
  }

  const cabinet = readFileSync(cabinetPath, "utf8");

  for (const copy of [
    "ПРОГРАММА ДЛЯ ВАШИХ ИГР И ИСТОРИЙ",
    "Выберите игру",
    "Каталог LumaTL собирает игры",
    "КАТАЛОГ ИГР",
    "Играй на понятном языке",
    "Выберите игру",
    "Выберите проект",
    "Войти",
  ]) {
    if (!page.includes(copy)) throw new Error(`Landing design copy missing: ${copy}`);
  }

  if (/Ren.?Py/i.test(page)) throw new Error("Landing copy must not narrow the product to Ren'Py.");
  if (/точн(ая|ую) верси/i.test(page)) throw new Error("Landing copy must avoid technical exact-version wording.");
  if (!/Каталог LumaTL собирает игры, для которых готовятся русские локализации/.test(page)) throw new Error("Landing hero copy differs from the current product story.");
  if (/множество переводов в одном месте/.test(page)) throw new Error("Landing hero copy has drifted from the approved product story.");
  for (const token of [
    "LumaTL — понятный язык для <em>ваших историй.</em>",
    "Каталог историй",
    "process-stage ${processVisible",
    "flow-card",
    "console-lines",
    "novel-card",
    "Проекты<br />в каталоге LumaTL.",
    "Просмотр доступен без регистрации.",
  ]) {
    if (!page.includes(token)) throw new Error(`Approved product-story structure missing: ${token}`);
  }
  if (/className="manifesto"/.test(page)) throw new Error("Landing contains an extra section not present in the approved layout.");
  if (!/href=["']\/cabinet["']/.test(page)) throw new Error("Authenticated header must link to the separate cabinet route.");

  for (const copy of ["ЛИЧНЫЙ КАБИНЕТ", "Недавно запущенные", "Активные сессии", "Настройки", "Устройства и время активности"]) {
    if (!cabinet.includes(copy)) throw new Error(`Cabinet design copy missing: ${copy}`);
  }

  if (/Provider status|Ваши переводы|СЕЙЧАС/.test(cabinet)) {
    throw new Error("Cabinet must use user-facing Russian labels without legacy technical copy.");
  }

  for (const token of ["--night", "--coral", "--yellow", ".launcher-window", ".nav-highlight", "@media (max-width: 720px)"]) {
    if (!css.includes(token)) throw new Error(`Approved design token or responsive rule missing: ${token}`);
  }
  if (!/@media \(max-width: 720px\)[\s\S]*?\.launcher-shell\s*\{[^}]*transform:\s*none/i.test(css)) {
    throw new Error("Mobile launcher preview must not create horizontal page overflow.");
  }
  if (!/sectionCenter|viewportCenter/.test(page) || /intersectionRatio\s*>=\s*0\.45/.test(page)) {
    throw new Error("Launch-process animation must wait until the section is near the viewport center.");
  }
  for (const selector of [".process-stage", ".process-revealed .process-console", ".process-revealed .flow", ".novels", ".novel-card", ".catalog-search", ".genre-filter"]) {
    if (!css.includes(selector)) throw new Error(`Approved component styling missing: ${selector}`);
  }
  if (!/COPY --from=build \/workspace\/apps\/web-site\/public \.\/public/.test(dockerfile)) {
    throw new Error("Web runtime image must include public visual assets.");
  }

  console.log("Web-site design contract checks passed.");
});
