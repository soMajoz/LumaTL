import { readFileSync } from "node:fs";
import { it } from "vitest";

it("preserves the desktop launcher design and interaction contract", () => {

const app = readFileSync(new URL("../apps/desktop-loader/src/App.tsx", import.meta.url), "utf8");
const api = readFileSync(new URL("../apps/desktop-loader/src/api.ts", import.meta.url), "utf8");
const css = readFileSync(new URL("../apps/desktop-loader/src/styles.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../apps/desktop-loader/index.html", import.meta.url), "utf8");
const siteBrand = readFileSync(new URL("../apps/web-site/components/Brand.tsx", import.meta.url), "utf8");
const tauri = readFileSync(new URL("../apps/desktop-loader/src-tauri/tauri.conf.json", import.meta.url), "utf8");
const icon = readFileSync(new URL("../apps/desktop-loader/public/icon.svg", import.meta.url), "utf8");
const visibleAppCopy = app.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");

if (!siteBrand.includes('<span className="brand-wordmark">') || !app.includes('<span className="brand-wordmark">') || !siteBrand.includes('<span className="brand-name">Luma<em>TL</em></span>') || !app.includes('<span className="brand-name">Luma<em>TL</em></span>') || !siteBrand.includes('<small>БИБЛИОТЕКА ИГРОВЫХ ПЕРЕВОДОВ</small>') || !app.includes('<small>БИБЛИОТЕКА ИГРОВЫХ ПЕРЕВОДОВ</small>') || app.includes('lumatl-mark.svg')) {
  throw new Error("Launcher and website must use the same LumaTL wordmark and single-line brand statement without an extra launcher-only mark.");
}

for (const label of [
  "БИБЛИОТЕКА",
  "ИГРОВЫХ ПЕРЕВОДОВ",
  "Библиотека",
  "Каталог игр",
  "Обновления",
  "Профиль",
  "Выберите игру",
  "Игра в библиотеке",
  "Запустить игру",
  "НЕДОСТУПНО · НУЖЕН ТАРИФ",
  "перевод",
  "Войти в аккаунт",
  "Электронная почта",
  "Пароль",
  "Библиотека",
  "Активные сессии",
  "Недавно запущенные",
]) {
  if (!visibleAppCopy.includes(label.toLocaleLowerCase("ru-RU"))) {
    throw new Error(`Desktop launcher design copy missing: ${label}`);
  }
}

const signedOutBranch = app.indexOf("if (!signedIn && !guestBrowse) return <LoginView");
const signedOutUpdateAction = app.indexOf("loaderUpdate={loaderUpdate} onUpdateClick={requestLoaderUpdate}", signedOutBranch);
const returnBranch = app.indexOf('return <div className="app-shell launcher-shell launcher-window">');
if (signedOutBranch < 0 || signedOutUpdateAction < signedOutBranch || returnBranch < signedOutUpdateAction) {
  throw new Error("Signed-out users must be able to see and open a verified launcher update before entering the main shell.");
}

for (const token of [
  "launcher-shell",
  "launcher-sidebar",
  "spotlight-card",
  "tier-free",
  "tier-vip",
  "tier-premium",
  "is-locked",
  "profile-dashboard",
  "login-shell",
  "login-card",
  "login-surface",
  "launcher-window",
  "window-bar",
  "account-menu",
  "account-dropdown",
  "device-status",
  "nav-icon",
]) {
  if (!css.includes(`.${token}`)) throw new Error(`Desktop launcher style token missing: ${token}`);
}

if (!app.includes('<span className="nav-icon" aria-hidden="true">{icon}</span>') || !css.includes(".nav-icon svg") || !css.includes(".nav-item.active .nav-icon")) {
  throw new Error("Launcher navigation icons must use a shared framed treatment with a distinct active state.");
}

if (!app.includes("function NavGlyph") || !app.includes('name="library"') || !app.includes('name="catalog"') || !app.includes('name="updates"') || !app.includes('name="profile"') || !app.includes("nav-glyph-accent") || !css.includes(".nav-glyph-accent") || !css.includes(".nav-item:hover .nav-glyph-accent")) {
  throw new Error("Launcher navigation must use its custom, role-specific SVG glyph set with coordinated state accents.");
}

if (/\.profile-heading \.tier-badge\.large\s*\{[^}]*position:\s*absolute/.test(css)) {
  throw new Error("The profile tier badge must remain in the profile heading layout.");
}

if (/\.spotlight-status\s*\{[^}]*position:\s*absolute/.test(css)) {
  throw new Error("The spotlight status must not overlay its launch controls.");
}

for (const token of ["loadAccountCabinet", "createLaunchSession", "startProvider", "loadTranslationSelection"]) {
  if (!api.includes(token) && !app.includes(token)) throw new Error(`Existing desktop flow contract missing: ${token}`);
}

if (!/login\(\{[\s\S]*\bdeviceName\b[\s\S]*deviceFingerprint:/.test(app)) {
  throw new Error("Login must keep device binding in the desktop sign-in flow.");
}

if (/translation library|Private launch access|Your stories|Sign in securely|All genres|All tiers/.test(app)) {
  throw new Error("Desktop launcher UI still contains legacy English-facing copy.");
}

if (!/<html lang="ru">/.test(html) || !/<title>LumaTL · Лаунчер<\/title>/.test(html)) {
  throw new Error("Desktop loader document language and title must be Russian.");
}

if (!/"title":\s*"LumaTL · Лаунчер"/.test(tauri)) {
  throw new Error("The native Tauri window title must match the Russian desktop launcher title.");
}

if (!/<path d="M7 15h25v9h-8v25h-9V24H7z" fill="#ff8066"\/>/.test(icon) || !/<path d="M36 15h9v25h13v9H36z" fill="#ff8066"\/>/.test(icon)) {
  throw new Error("The launcher icon must render a legible coral TL monogram matching the website wordmark.");
}

if (!/getCatalogCardAccess\([\s\S]*access\.showUpgradeHint[\s\S]*access\.runtimeUnavailable/.test(app)) {
  throw new Error("Catalog cards must visibly distinguish account-tier and runtime availability.");
}

if (!/matchesCatalogView\(game,\s*\{\s*section,\s*query,\s*genre,\s*tier,\s*\}\)/.test(app)) {
  throw new Error("The library and browse-catalog views must apply their intended filters.");
}

if (!/tierLabels:\s*Record<SubscriptionTier,\s*Tier>\s*=\s*\{\s*free:\s*"Free",\s*vip:\s*"VIP",\s*premium:\s*"Premium"/.test(app)) {
  throw new Error("API subscription tiers must map to the exact labels used in the launcher filters.");
}

if (!/Нет игр по выбранным фильтрам[\s\S]*?Сбросить фильтры/.test(app) || !/installedCount > 0/.test(app)) {
  throw new Error("The library empty state must distinguish active filters from an empty installation list and offer a reset.");
}

if (!/const updateCount = updateFeed\.filter\(\(item\) => !seenUpdateIds\.includes\(item\.id\)\)\.length/.test(app)) {
  throw new Error("The Updates navigation count must include only releases the user has not opened yet.");
}

const spotlightStart = app.indexOf('feature-strip spotlight-card');
const spotlightEnd = app.indexOf("</section>", spotlightStart);
const spotlight = app.slice(spotlightStart, spotlightEnd);
if ((spotlight.match(/className="button (?:primary|secondary)"/g) ?? []).length !== 1) {
  throw new Error("The library spotlight must not show multiple controls that open the same game dialog.");
}
if (/Перевод готов к запуску|продолжайте прохождение с того места/i.test(spotlight)) {
  throw new Error("The library spotlight must not claim launch readiness or saved progress before verification.");
}
if (app.includes('className="spotlight-status"')) {
  throw new Error("The redundant green status line below the library spotlight must stay removed.");
}

if (!/function GameModal\(\{ game, activity, isAuthenticated, onLoginRequired, accountTier, accountLoadStatus, onRetryAccountData, minimizeLauncherToTray, onClose, onLaunchSuccess \}/.test(app)) {
  throw new Error("The game modal must receive verified account-access state and a retry action.");
}

if (/account\?\.subscription_tier \?\? "free"/.test(app) || !/accountLoadStatus !== "ready" \|\| accountTier === null/.test(app)) {
  throw new Error("An unverified account must not be treated as Free and must not launch until its tier is known.");
}

if (!/access\.accessUnknown[\s\S]*?Проверяем тариф аккаунта[\s\S]*?Повторить/.test(app)) {
  throw new Error("Unknown account access must be clearly labeled and provide a retry after an account-load failure.");
}

if (!/setSection\(selected \? section : "Library"\)/.test(app) || !/onLoginRequired=\{\(\) => \{ setGuestBrowse\(false\); \}\}/.test(app)) {
  throw new Error("Signing in from a guest game card must preserve and restore the selected game.");
}

const modalStart = app.indexOf("function GameModal(");
const chatStart = app.indexOf("\nfunction ChatView(", modalStart);
const gameModal = app.slice(modalStart, chatStart);
if (!/const access = getCatalogCardAccess\(accountTier, game\.tier\.toLowerCase\(\) as SubscriptionTier, game\.adapterAvailable\)/.test(gameModal)) {
  throw new Error("The game modal must derive launch availability from account tier and runtime support.");
}

if (!/const overviewActionDisabled = operation !== null \|\| \(isAuthenticated && \(access\.accessUnknown \|\| access\.showUpgradeHint \|\| !access\.canAttemptLaunch \|\| !game\.adapterAvailable\)\)/.test(gameModal)
  || !/if \(!isAuthenticated\)\s*\{ onLoginRequired\(\); return; \}\s*if \(overviewActionDisabled\) return;\s*if \(verified\) void launch\(\)/.test(gameModal)) {
  throw new Error("The game modal must block launch until authentication, tier, and runtime support are verified.");
}

if (!/selectGameFolder\(\)[\s\S]*?setManualPath\(path\)[\s\S]*?await verify\(path\)/.test(gameModal) || !/Поиск завершён: папки с этой игрой не найдены[\s\S]*?Поиск в известных папках не выполнен/.test(gameModal)) {
  throw new Error("Folder selection must verify the chosen path, and known-folder search must distinguish no matches from errors.");
}

if (!/restoreSavedInstallation[\s\S]*?loadInstallations\(\)[\s\S]*?verifyGameFolder\(saved\.path, saved\.detected_version[\s\S]*?sameFingerprint[\s\S]*?setVerified\(/.test(gameModal)) {
  throw new Error("A saved installation must be re-verified before it is restored as ready.");
}

if (!/const downloadSources = sources\.filter\(\(source\) => source\.type === "download"\)/.test(gameModal)
  || !/downloadSources\.length \? downloadSources\.map\(/.test(gameModal)) {
  throw new Error("Every approved game-file source must have its own launcher card.");
}

const sourceLoaderIndex = gameModal.indexOf("loadSources(game.id)");
const sourceLoaderStart = gameModal.lastIndexOf("useEffect(() => {", sourceLoaderIndex);
const sourceLoaderEnd = gameModal.indexOf("}, [game.id, sourceLoadAttempt]);", sourceLoaderIndex);
if (sourceLoaderIndex < 0 || sourceLoaderStart < 0 || sourceLoaderEnd < 0 || /if \(!isAuthenticated\) return/.test(gameModal.slice(sourceLoaderStart, sourceLoaderEnd))) {
  throw new Error("Published game links must load for guests through the public source endpoint.");
}

const folderStatusIndex = gameModal.indexOf('className={`install-status-slot');
const folderPickerIndex = gameModal.indexOf('onClick={() => void chooseFolder()}');
if (folderStatusIndex < 0 || folderPickerIndex < 0 || folderStatusIndex < folderPickerIndex) {
  throw new Error("Folder search and validation results must appear beside the folder controls.");
}

if (!gameModal.includes("focusManualPathAfterPickerRef.current = true;") || !gameModal.includes("input.setSelectionRange(input.value.length, input.value.length)")) {
  throw new Error("A selected folder path must return focus to the end of its input so the chosen folder name stays visible.");
}

if (/setStatus\(result\.reasons\.join/.test(gameModal)) {
  throw new Error("Native folder verification errors must use localized launcher copy.");
}

if (!/\.modal \.report-form input:focus,[\s\S]*?box-shadow: inset 0 0 0 2px/.test(css)
  || !/\.modal \.report-form select:focus[\s\S]*?box-shadow: inset 0 0 0 2px/.test(css)
  || !/@media \(max-height: 700px\)[\s\S]*?\.report-form textarea\s*\{[^}]*min-height: 64px;/.test(css)) {
  throw new Error("Report focus rings must stay inside their controls and the docked submit action must fit in a short launcher window.");
}

if (!/const result = await createLaunchSession\([\s\S]*?const launched = await startProvider\(/.test(gameModal)) {
  throw new Error("The existing launch flow must create its server session before starting the provider.");
}

if (/matchesAccountTier|accountTier\s*!==\s*game\.tier|game\.tier\s*===\s*accountTier/.test(app)) {
  throw new Error("Account tier must not hide games from the catalog.");
}

if (!/data-tier=\{tierClass\(game\.tier\)\}/.test(app)) {
  throw new Error("Game cards must expose Free, VIP, and Premium styling variants.");
}

if (!/onClick=\{onOpen\}/.test(app) || !/access\.showUpgradeHint/.test(app)) {
  throw new Error("Restricted catalog cards must remain openable and visibly explain their tier.");
}

if (/className="window-bar(?: login-window-bar)?"/.test(app)) {
  throw new Error("The native Tauri title bar must not be duplicated by an inner launcher window frame.");
}

if (!/\.launcher-shell\s*\{[\s\S]*?width:\s*100%;[\s\S]*?min-height:\s*100dvh;[\s\S]*?margin:\s*0;/.test(css)) {
  throw new Error("The launcher shell must fill the native window so resize and fullscreen are reflected immediately.");
}

if (!/\.login-shell\s*\{[\s\S]*?width:\s*100%;[\s\S]*?min-height:\s*100dvh;[\s\S]*?margin:\s*0;/.test(css)) {
  throw new Error("The sign-in shell must fill the native window without a nested window frame.");
}

if (!api.includes('?? "https://api.lumatl.ru"')) {
  throw new Error("The installed launcher must default to the public LumaTL API instead of loopback localhost.");
}

if (!/function LoginView\([\s\S]*getDeviceFingerprint\(\)[\s\S]*getDeviceName\(\)[\s\S]*login\(\{[^}]*\bdeviceName\b[^}]*deviceFingerprint: fingerprint/.test(app)) {
  throw new Error("Login must preserve desktop device binding using the native fingerprint.");
}

if (!/onLaunchSuccess=\{\(version\) => \{\s*setRecentLaunches\(\(current\) => persistRecentLaunches\(localStorage, \{ game_id: selected\.id, title: selected\.title, version \}\)\);\s*setSelected\(null\);?\s*\}\}/.test(app)) {
  throw new Error("A successful launch must persist safe recent-launch history and close the game dialog.");
}

if (/Разрешить приложить диагностические данные|diagnosticConsent\s*\}/.test(app) || !/diagnosticConsent:\s*false/.test(app)) {
  throw new Error("The launcher must not offer diagnostics until it can actually attach them to a report.");
}

if (!/@media \(max-width: 760px\)[\s\S]*?\.mobile-menu\s*\{\s*display:\s*grid;/.test(css) || !/\.launcher-sidebar\.open\s*\{[\s\S]*?display:\s*flex;/.test(css)) {
  throw new Error("Mobile navigation must open as an accessible drawer from the launcher menu.");
}

if (!/@media \(max-width: 760px\)[\s\S]*?\.scrim\s*\{[\s\S]*?display:\s*block;/.test(css)) {
  throw new Error("Mobile navigation must provide a dismissible scrim.");
}

if (!/function Profile\(\{[^}]*accountLoadStatus[^}]*cabinetLoadStatus[^}]*recentLaunches[^}]*onRevokeDevice[^}]*\}/.test(app)) {
  throw new Error("The launcher profile must distinguish loading, errors, device actions, and recent launches.");
}

if (!/sourceLoadState === "error"[\s\S]*?Не удалось загрузить ссылки · Повторить/.test(app)) {
  throw new Error("Game source loading must distinguish an empty list from a failed request and offer retry.");
}

if (!/aria-current=\{active \? "page" : undefined\}/.test(app) || !/aria-controls="launcher-navigation"/.test(app)) {
  throw new Error("Launcher navigation must expose the active page and the mobile menu relationship to assistive technology.");
}

if (/label="Обсуждения"|Открыть обсуждения|section === "Chats"|function ChatView/.test(app)) {
  throw new Error("Discussions must remain hidden until the future feature is ready.");
}

if (!/accountMenuOpen \? "account-menu open" : "account-menu"[\s\S]*?account-dropdown/.test(app)) {
  throw new Error("Profile, settings, and logout must live in the account dropdown.");
}

if (!app.includes('"Сервер онлайн"') || !/className=\{"status-pill device-status server-" \+ serverReadiness\}[\s\S]*?ShieldCheck/.test(app)) {
  throw new Error("The top-right status must report server readiness with a shield-check icon.");
}

if (/profile-mini|Открыть профиль|Открыть обсуждения/.test(app)) {
  throw new Error("The top-right profile and discussions buttons must be removed.");
}

if (/className="nav-label">Лаунчер/.test(app)) {
  throw new Error("The redundant sidebar launcher label must be removed.");
}

if (!/function UpdatesView\(\{[^}]*items[^}]*onOpenGame[^}]*onInstallLoaderUpdate/.test(app) || !/Обновление перевода/.test(app)) {
  throw new Error("The Updates tab must render a feed with explicit game and launcher update actions.");
}

if (!/className=\{`loader-update-action/.test(app) || !/loader-update-tooltip/.test(app) || !/Обновить до версии \$\{update\.version\}/.test(app) || !/Версия \{update\.version\}/.test(app)) {
  throw new Error("Loader updates must use the compact version action with a hover summary.");
}

if (!/user-select:\s*none/.test(css) || !/input,\s*textarea,\s*select/.test(css)) {
  throw new Error("Launcher text selection must be disabled without blocking form controls.");
}

if (!/Автоматически устанавливать обновления[\s\S]*aria-label="Автоматически устанавливать обновления"/.test(app) || /<option>Английский<\/option>/.test(app)) {
  throw new Error("Launcher automatic installation must remain an opt-in toggle and the interface must expose Russian only.");
}

if (/className="login-preview"/.test(app)) {
  throw new Error("The sign-in page must not render the decorative inner launcher window.");
}

console.log("Desktop-loader design contract checks passed.");
});
