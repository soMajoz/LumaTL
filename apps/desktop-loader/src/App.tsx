import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Clock3, Download, FolderOpen, Gamepad2, Globe2, History, Link2, LockKeyhole, LogOut, Menu, MessageSquare, Monitor, Paperclip, Pencil, Search, Settings, ShieldCheck, Sparkles, UsersRound, X } from "lucide-react";
import { artworkAssetUrl, checkLoaderUpdateNative, createLaunchSession, discoverGameCandidates, getDeviceFingerprint, getDeviceName, installLoaderUpdate, loadAccountCabinet, loadCatalog, loadCurrentUser, loadInstallations, loadProductUpdateNews, loadPublicCatalog, loadSources, loadTaxonomy, loadTranslationSelection, login, logout, minimizeLauncherToTray as minimizeLauncherToTrayNative, registerInstallation, revokeAccountDevice, selectGameFolder, startProvider, submitBugReport, updateProfileAvatar, verifyGameFolder, type LauncherAccountCabinet, type NativeCandidate, type NativeVerification } from "./api";
import type { AuthenticatedUser, EngineId, GameActivityStats, GameArtworkPlacementKind, GameIdentityRules, GameSource, GameSummary, LoaderUpdateManifest, ProductUpdateNews, SubscriptionTier } from "@lumatl/shared-types";
import { persistRecentLaunches, readRecentLaunches, type RecentLaunch } from "./profile-data";
import { getCatalogCardAccess } from "./catalog-access";
import { checkServerReadiness } from "./api";
import { matchesCatalogView } from "./catalog-view";
import { formatGameStartupError, formatGameVerificationError, formatGameVerificationReasons, formatRussianCount, formatRussianCountNoun, readLauncherErrorMessage } from "./ui-copy";
import { selectGameExecutable } from "./executable-selection";
import { isExpiredSessionError } from "./session-errors";
import { ProfileAvatarChoices, ProfileAvatarMark, profileAvatarPresets, readProfileAvatar, saveProfileAvatar, type ProfileAvatarId } from "./profile-avatars";

type Tier = "Free" | "VIP" | "Premium";
type Game = { id: string; title: string; author: string; description: string; subtitle: string; genre: string; genres: string[]; tier: Tier; color: string; mark: string; engine: EngineId; adapterAvailable: boolean; identityRules?: GameIdentityRules; version: string; coverUrl?: string; artwork?: GameSummary["artwork"]; installedVersions: string[]; progress?: number; installed?: boolean; updated?: boolean };
type UpdateFeedItem = { id: string; kind: "translation" | "launcher" | "website"; title: string; body: string; changes?: string[]; version?: string; gameId?: string; tone: "coral" | "blue" | "green"; installAvailable?: boolean; publishedAt?: string };

const games: Game[] = [];

const reportAttachmentLimits = { count: 3, fileBytes: 3 * 1024 * 1024, totalBytes: 8 * 1024 * 1024 } as const;
const seenUpdateIdsKey = "lumatl.seen_updates.v1";
const reportAttachmentTypes: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const reportAttachmentAccept = ".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp";

function readSeenUpdateIds(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(seenUpdateIdsKey) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / (1024 * 1024)).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`;
}

const tierClass = (tier: Tier) => tier.toLowerCase();
const tierLabels: Record<SubscriptionTier, Tier> = { free: "Free", vip: "VIP", premium: "Premium" };
const gameCover = (id: string, coverUrl?: string) => {
  const normalizedId = id.toLowerCase();
  if (normalizedId.includes("fixer")) return "/assets/the-fixer-main-menu.webp";
  if (normalizedId.includes("aurora")) return "/assets/aurora-letters.svg";
  if (normalizedId.includes("afterlight")) return "/assets/afterlight-protocol.svg";
  if (normalizedId.includes("velvet")) return "/assets/velvet-season.svg";
  if (coverUrl && /^\/assets\/[A-Za-z0-9._/-]+\.(?:webp|png|jpe?g|svg)$/i.test(coverUrl) && !coverUrl.split("/").includes("..")) return coverUrl;
  return undefined;
};
const gameArtwork = (game: Game, placement: GameArtworkPlacementKind) => {
  const position = game.artwork?.placements[placement];
  const asset = position ? game.artwork?.assets[position.asset] : undefined;
  const src = asset?.path ? artworkAssetUrl(asset.path) : "";
  return src && position ? { src, objectPosition: `${position.x}% ${position.y}%` } : null;
};
const roleLabels: Record<string, string> = {
  customer: "Игрок",
  translator: "Переводчик",
  publisher: "Публикатор",
  reviewer: "Рецензент",
  moderator: "Модератор",
  admin: "Администратор",
  super_admin: "Владелец платформы",
};

const genreLabels: Record<string, string> = {
  drama: "Драма",
  fantasy: "Фантастика",
  mystery: "Тайна",
  narrative: "История",
  romance: "Романтика",
  "sci-fi": "Научная фантастика",
  "slice of life": "Повседневность",
  story: "История",
};

const installationStatusLabels: Record<string, string> = {
  active: "Активна",
  invalid: "Не проверена",
  revoked: "Отозвана",
};

const confidenceLabels: Record<NativeCandidate["confidence"], string> = {
  high: "высокая",
  medium: "средняя",
};

function localizedError(error: unknown, fallback: string) {
  const message = readLauncherErrorMessage(error);
  const startupError = formatGameStartupError(message);
  if (startupError) return startupError;
  const verificationError = formatGameVerificationError(message);
  if (verificationError) return verificationError;
  const knownMessages: Record<string, string> = {
    Failed: "Сервис временно недоступен. Попробуйте ещё раз.",
    "Failed to fetch": "Сервис временно недоступен. Попробуйте ещё раз.",
    authentication_required: "Войдите в аккаунт, чтобы продолжить.",
    invalid_credentials: "Проверьте электронную почту и пароль.",
    invalid_email_or_password: "Проверьте электронную почту и пароль.",
    game_access_denied: "Для запуска игры нужен более высокий тариф.",
    insufficient_tier: "Для запуска игры нужен более высокий тариф.",
    subscription_required: "Для запуска игры нужен более высокий тариф.",
    rate_limit_exceeded: "Слишком много попыток. Подождите немного и повторите.",
    device_limit_reached: "Достигнут лимит подключённых устройств.",
  };
  if (knownMessages[message]) return knownMessages[message];
  if (/(?:cannot read properties of undefined.*invoke|__TAURI__(?:_INTERNALS__)?|invoke is not a function)/i.test(message)) {
    return "Эта функция доступна в настольном Лаунчере.";
  }
  if (/^API\s+401$/i.test(message)) return "Сессия истекла. Войдите в аккаунт снова.";
  if (!message || message.length > 200 || /\b(?:bearer|access[_ -]?token|refresh[_ -]?token|password|secret|api[_ -]?key|smtp)\b/i.test(message)) {
    return fallback;
  }
  if (/^[a-z][a-z0-9_]+$/i.test(message)) return fallback;
  return message;
}

function genreLabel(genre: string) {
  return genreLabels[genre.toLowerCase()] ?? genre;
}

function formatDate(value: string | undefined) {
  if (!value || Number.isNaN(Date.parse(value))) return "—";
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));
}

function formatPlaytime(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours === 0) return `${minutes} мин`;
  return minutes ? `${hours} ч ${minutes} мин` : `${hours} ч`;
}

function gameActivityOrEmpty(activity: GameActivityStats | undefined, gameId: string): GameActivityStats {
  return activity ?? {
    game_id: gameId,
    unique_players: 0,
    total_opens: 0,
    playtime_seconds: 0,
    user_opens: 0,
    user_playtime_seconds: 0,
  };
}
function sectionLabel(section: string) {
  const labels: Record<string, string> = {
    Library: "Библиотека",
    "Browse catalog": "Каталог игр",
    Updates: "Обновления",
    Profile: "Профиль",
    Team: "Роли",
    Settings: "Настройки",
  };
  return labels[section] ?? "Библиотека";
}

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(localStorage.getItem("lumatl.access_token")));
  const [account, setAccount] = useState<AuthenticatedUser | null>(null);
  const [cabinet, setCabinet] = useState<LauncherAccountCabinet | null>(null);
  const [accountLoadStatus, setAccountLoadStatus] = useState<"loading" | "ready" | "error">(() => localStorage.getItem("lumatl.access_token") ? "loading" : "ready");
  const [accountLoadError, setAccountLoadError] = useState("");
  const [cabinetLoadStatus, setCabinetLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [cabinetLoadError, setCabinetLoadError] = useState("");
  const [accountLoadAttempt, setAccountLoadAttempt] = useState(0);
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null);
  const [deviceActionMessage, setDeviceActionMessage] = useState("");
  const [deviceActionError, setDeviceActionError] = useState(false);
  const [recentLaunches, setRecentLaunches] = useState<RecentLaunch[]>(() => readRecentLaunches(localStorage.getItem("lumatl.recent_launches")));
  const [section, setSection] = useState(() => localStorage.getItem("lumatl.access_token") ? "Library" : "Browse catalog");
  const [guestBrowse, setGuestBrowse] = useState(false);
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("Все жанры");
  const [tier, setTier] = useState("Все уровни");
  const [selected, setSelected] = useState<Game | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [profileAvatarSelection, setProfileAvatarSelection] = useState<{ accountId: string; avatarId: ProfileAvatarId | null } | null>(null);
  const [profileAvatarNotice, setProfileAvatarNotice] = useState<{ accountId: string; text: string } | null>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [catalog, setCatalog] = useState<Game[]>(games);
  const [genres, setGenres] = useState<string[]>(["narrative", "sci-fi", "drama", "romance", "mystery", "slice of life"]);
  const [catalogLoadState, setCatalogLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [catalogLoadError, setCatalogLoadError] = useState("");
  const [catalogLoadWarning, setCatalogLoadWarning] = useState("");
  const [installationsLoadFailed, setInstallationsLoadFailed] = useState(false);
  const [catalogLoadAttempt, setCatalogLoadAttempt] = useState(0);
  const [loaderUpdate, setLoaderUpdate] = useState<LoaderUpdateManifest | null>(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const [loaderUpdateCheckStatus, setLoaderUpdateCheckStatus] = useState<"checking" | "ready" | "error">("checking");
  const [updateInstallInProgress, setUpdateInstallInProgress] = useState(false);
  const [autoInstallBlocked, setAutoInstallBlocked] = useState(false);
  const autoInstallAtStartup = useRef(localStorage.getItem("lumatl.auto_install_updates") === "1");
  const autoUpdateStarted = useRef(false);
  const [productNews, setProductNews] = useState<ProductUpdateNews[]>([]);
  const [seenUpdateIds, setSeenUpdateIds] = useState<string[]>(readSeenUpdateIds);
  const [productNewsStatus, setProductNewsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [serverReadiness, setServerReadiness] = useState<"checking" | "online" | "offline">("checking");
  const [minimizeLauncherToTrayEnabled, setMinimizeLauncherToTrayEnabled] = useState(() => localStorage.getItem("lumatl.minimize_launcher_to_tray") === "1");
  const [autoInstallUpdates, setAutoInstallUpdates] = useState(() => localStorage.getItem("lumatl.auto_install_updates") === "1");

  useEffect(() => {
    let mounted = true;
    void checkLoaderUpdateNative()
      .then((check) => {
        if (!mounted) return;
        const update = check.update;
        setLoaderUpdate(update);
        setLoaderUpdateCheckStatus("ready");
        if (update && autoInstallAtStartup.current && check.automatic_install_blocked) {
          setAutoInstallBlocked(true);
          setUpdateStatus("Автоустановка не завершилась. Нажмите значок, чтобы повторить.");
        } else if (update && autoInstallAtStartup.current && !autoUpdateStarted.current) {
          autoUpdateStarted.current = true;
          setUpdateInstallInProgress(true);
          setUpdateStatus("Загружаем тихое обновление…");
          void installLoaderUpdate().catch((error) => {
            if (!mounted) return;
            setAutoInstallBlocked(true);
            setUpdateStatus(localizedError(error, "Не удалось подготовить обновление."));
          }).finally(() => { if (mounted) setUpdateInstallInProgress(false); });
        }
      })
      .catch(() => {
        if (mounted) setLoaderUpdateCheckStatus("error");
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    let mounted = true;
    void loadProductUpdateNews()
      .then((updates) => {
        if (!mounted) return;
        setProductNews(updates);
        setProductNewsStatus("ready");
      })
      .catch(() => { if (mounted) setProductNewsStatus("error"); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let mounted = true;
    setAccountLoadStatus("loading");
    setCabinetLoadStatus("loading");
    setAccount(null);
    setAccountLoadError("");
    setCabinetLoadError("");
    setDeviceActionMessage("");
    const endExpiredSession = () => {
      void logout();
      setAccount(null);
      setCabinet(null);
      setSignedIn(false);
      setAccountLoadStatus("ready");
      setCabinetLoadStatus("ready");
    };
    const loadAccountData = async () => {
      try {
        const user = await loadCurrentUser();
        if (!mounted) return;
        setAccount(user);
        setAccountLoadStatus("ready");
      } catch (error) {
        if (!mounted) return;
        if (isExpiredSessionError(error)) {
          endExpiredSession();
          return;
        }
        setAccount(null);
        setAccountLoadError("Не удалось загрузить профиль. Проверьте подключение и повторите запрос.");
        setAccountLoadStatus("error");
      }

      try {
        const accountCabinet = await loadAccountCabinet();
        if (!mounted) return;
        setCabinet(accountCabinet);
        setCabinetLoadStatus("ready");
      } catch (error) {
        if (!mounted) return;
        if (isExpiredSessionError(error)) {
          endExpiredSession();
          return;
        }
        setCabinet(null);
        setCabinetLoadError("Не удалось загрузить данные аккаунта. Проверьте подключение и повторите запрос.");
        setCabinetLoadStatus("error");
      }
    };
    void loadAccountData();
    return () => { mounted = false; };
  }, [signedIn, accountLoadAttempt]);

  useEffect(() => {
    let mounted = true;
    let checking = false;
    const refresh = async () => {
      if (checking) return;
      checking = true;
      const online = await checkServerReadiness();
      if (mounted) setServerReadiness(online ? "online" : "offline");
      checking = false;
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAccountMenuOpen(false);
      accountMenuButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!signedIn && !guestBrowse) return;
    let mounted = true;
    setCatalogLoadState("loading");
    setCatalogLoadError("");
    setCatalogLoadWarning("");
    setInstallationsLoadFailed(false);
    const installationsRequest = signedIn ? loadInstallations() : Promise.resolve([]);
    const catalogRequest = signedIn ? loadCatalog() : loadPublicCatalog();
    void Promise.allSettled([catalogRequest, loadTaxonomy(), installationsRequest]).then(([catalogResult, taxonomyResult, installationsResult]) => {
      if (!mounted) return;
      if (catalogResult.status === "rejected") {
        setCatalog([]);
        setCatalogLoadState("error");
        setCatalogLoadError(localizedError(catalogResult.reason, "Не удалось загрузить каталог."));
        return;
      }
      const remoteCatalog = catalogResult.value;
      const taxonomy = taxonomyResult.status === "fulfilled" ? taxonomyResult.value : undefined;
      const installations = installationsResult.status === "fulfilled" ? installationsResult.value : [];
      setInstallationsLoadFailed(installationsResult.status === "rejected");
      const colors = ["#234b63", "#39584d", "#64454a", "#4c4c3e", "#3e4d62", "#4a5a52"];
      const mapped = remoteCatalog.map((game, index) => ({
        id: game.id,
        title: game.title,
        author: game.author ?? "",
        description: game.description ?? "",
        subtitle: game.slug.replaceAll("-", " "),
        genre: genreLabel(game.genres[0] ?? "Без жанра"),
        genres: game.genres,
        tier: tierLabels[game.subscription_tier],
        color: colors[index % colors.length],
        mark: game.title.split(" ").map((word) => word[0]).join("").slice(0, 2),
        installed: installations.some((installation) => installation.game_id === game.id && installation.status === "active"),
        installedVersions: [...new Set(installations.filter((installation) => installation.game_id === game.id && installation.status === "active").map((installation) => installation.detected_version))],
        updated: game.update_available,
        engine: game.engine,
        adapterAvailable: game.adapter_available !== false,
        identityRules: game.identity_rules,
        version: game.translation_version,
        coverUrl: game.cover_url,
        artwork: game.artwork,
      }));
      setCatalog(mapped);
      if (taxonomy) setGenres(taxonomy.filters.genres);
      const warnings = [
        taxonomyResult.status === "rejected" ? "Не удалось загрузить фильтры каталога." : "",
        signedIn && installationsResult.status === "rejected" ? "Не удалось обновить статусы установленных игр." : "",
      ].filter(Boolean);
      setCatalogLoadWarning(warnings.join(" "));
      setCatalogLoadState("ready");
    });
    return () => { mounted = false; };
  }, [signedIn, guestBrowse, catalogLoadAttempt]);

  const filtered = useMemo(() => catalog.filter((game) => matchesCatalogView(game, {
    section,
    query,
    genre,
    tier,
  })), [catalog, query, genre, tier, section]);
  const installedGames = catalog.filter((game) => game.installed);
  const recentInstalledGameId = recentLaunches.find((launch) => installedGames.some((game) => game.id === launch.game_id))?.game_id;
  const featured = installedGames.find((game) => game.id === recentInstalledGameId) ?? installedGames[0];
  const featuredActivity = featured && signedIn ? gameActivityOrEmpty(cabinet?.activity?.find((item) => item.game_id === featured.id), featured.id) : undefined;
  const installedCount = installedGames.length;
  const featuredWasPlayed = Boolean(featured && (recentLaunches.some((launch) => launch.game_id === featured.id) || (featuredActivity?.user_opens ?? 0) > 0));
  const singlePlayedGame = section === "Library" && installedCount === 1 && featuredWasPlayed;
  const hideLibrarySearch = section === "Library" && (installedCount === 0 || singlePlayedGame);
  const filtersActive = Boolean(query.trim()) || genre !== "Все жанры" || tier !== "Все уровни";
  const showSpotlight = section === "Library" && Boolean(featured) && (!filtersActive || singlePlayedGame);
  const visibleGames = section === "Library" && showSpotlight && featured
    ? filtered.filter((game) => game.id !== featured.id)
    : filtered;
  const emptyState = (() => {
    if (section === "Library") {
      return installedCount > 0
        ? { title: "Нет игр по выбранным фильтрам", description: "Сбросьте фильтры, чтобы увидеть установленные игры.", resetFilters: true }
        : { title: "Пока нет установленных игр", description: "Откройте каталог игр, чтобы найти перевод и выбрать папку с игрой.", resetFilters: false };
    }
    if (section === "Updates") return { title: "Обновлений пока нет", description: "Измените запрос или фильтры.", resetFilters: false };
    return { title: "Игры не найдены", description: "Измените запрос или фильтры.", resetFilters: false };
  })();
  const updateFeed = useMemo<UpdateFeedItem[]>(() => {
    const items: UpdateFeedItem[] = catalog
      .filter((game) => game.updated)
      .map((game) => ({
        id: `translation-${game.id}`,
        kind: "translation",
        title: `Обновление перевода · ${game.title}`,
        body: "При следующем проверенном запуске Лаунчер выберет новейший перевод, совместимый с версией игры.",
        changes: [],
        version: game.version,
        gameId: game.id,
        tone: "blue",
      }));
    for (const news of productNews) {
      items.unshift({
        id: news.id,
        kind: news.product,
        title: news.title,
        body: news.summary,
        changes: news.changes,
        version: news.version,
        tone: news.product === "launcher" ? "coral" : "green",
        installAvailable: news.product === "launcher" && loaderUpdate?.version === news.version,
        publishedAt: news.published_at,
      });
    }
    if (loaderUpdate && !productNews.some((news) => news.product === "launcher" && news.version === loaderUpdate.version)) {
      items.unshift({
        id: `launcher-${loaderUpdate.version}`,
        kind: "launcher",
        title: "Обновление Лаунчера",
        body: loaderUpdate.release_summary || `Доступна новая версия Лаунчера ${loaderUpdate.version}.`,
        changes: loaderUpdate.release_notes,
        version: loaderUpdate.version,
        tone: "coral",
        installAvailable: true,
      });
    }
    return items.sort((left, right) => (right.publishedAt ?? "").localeCompare(left.publishedAt ?? ""));
  }, [catalog, loaderUpdate, productNews]);
  const updateCount = updateFeed.filter((item) => !seenUpdateIds.includes(item.id)).length;
  useEffect(() => {
    if (section !== "Updates" || updateFeed.length === 0) return;
    const nextIds = Array.from(new Set([...seenUpdateIds, ...updateFeed.map((item) => item.id)]));
    if (nextIds.length === seenUpdateIds.length) return;
    setSeenUpdateIds(nextIds);
    try { localStorage.setItem(seenUpdateIdsKey, JSON.stringify(nextIds)); } catch { /* The visible feed remains usable if storage is unavailable. */ }
  }, [section, updateFeed, seenUpdateIds]);
  const requestLoaderUpdate = () => {
    if (!loaderUpdate || updateInstallInProgress) return;
    setUpdateStatus("Загружаем тихое обновление…");
    setUpdateInstallInProgress(true);
    void installLoaderUpdate().catch((error) => {
      setUpdateStatus(localizedError(error, "Не удалось подготовить обновление."));
      setUpdateInstallInProgress(false);
      setAutoInstallBlocked(true);
    });
  };
  const navigateTo = (nextSection: string) => {
    setSection(nextSection);
    setMobileNav(false);
    setAccountMenuOpen(false);
  };

  if (!signedIn && !guestBrowse) return <LoginView onLogin={(user) => { setAccount(user); setAccountLoadStatus("ready"); setAccountLoadError(""); setSection(selected ? section : "Library"); setGuestBrowse(false); setSignedIn(true); }} onBrowseCatalog={() => { setSection("Browse catalog"); setGuestBrowse(true); }} loaderUpdate={loaderUpdate} onUpdateClick={requestLoaderUpdate} />;
  const accountName = accountLoadStatus === "ready" && account ? account.email.split("@")[0] : "Игрок";
  const profileAvatarId = account?.id
    ? profileAvatarSelection?.accountId === account.id
      ? profileAvatarSelection.avatarId
      : account.profile_avatar_id ?? readProfileAvatar(account.id)
    : null;
  const profileAvatarMessage = account?.id && profileAvatarNotice?.accountId === account.id ? profileAvatarNotice.text : "";
  const accountTier: SubscriptionTier | null = signedIn && accountLoadStatus === "ready" && account ? account.subscription_tier : null;
  const accountTierLabel = accountTier?.toUpperCase() ?? (accountLoadStatus === "error" ? "НЕ ПРОВЕРЕН" : "ПРОВЕРЯЕТСЯ");
  const teamRoles = account?.roles.filter((role) => role !== "customer") ?? [];
  const retryAccountData = () => setAccountLoadAttempt((attempt) => attempt + 1);
  const changeProfileAvatar = async (avatarId: ProfileAvatarId | null): Promise<boolean> => {
    if (!account?.id) return false;
    try {
      const savedAvatarId = await updateProfileAvatar(avatarId);
      saveProfileAvatar(account.id, savedAvatarId);
      setProfileAvatarSelection({ accountId: account.id, avatarId: savedAvatarId });
      setAccount((current) => current?.id === account.id ? { ...current, profile_avatar_id: savedAvatarId } : current);
      const selectedAvatar = profileAvatarPresets.find((preset) => preset.id === savedAvatarId);
      setProfileAvatarNotice({ accountId: account.id, text: selectedAvatar ? `Аватар «${selectedAvatar.label}» сохранён в профиле.` : "Аватар сброшен до буквы имени." });
      return true;
    } catch {
      setProfileAvatarNotice({ accountId: account.id, text: "Не удалось сохранить аватар в профиле. Повторите попытку." });
      return false;
    }
  };
  const revokeDevice = async (deviceId: string) => {
    setRevokingDeviceId(deviceId);
    setDeviceActionMessage("");
    setDeviceActionError(false);
    try {
      await revokeAccountDevice(deviceId);
      setDeviceActionMessage("Сессия завершена.");
      try {
        setCabinet(await loadAccountCabinet());
        setCabinetLoadStatus("ready");
        setCabinetLoadError("");
      } catch {
        setCabinetLoadStatus("error");
        setCabinetLoadError("Сессию завершили, но список не обновился.");
        setDeviceActionMessage("Сессия завершена, но список не обновился. Повторите загрузку профиля.");
        setDeviceActionError(true);
      }
    } catch (error) {
      if (isExpiredSessionError(error)) {
        void logout();
        setAccount(null);
        setCabinet(null);
        setSignedIn(false);
      }
      setDeviceActionMessage("Не удалось завершить сессию. Проверьте подключение и повторите.");
      setDeviceActionError(true);
    } finally {
      setRevokingDeviceId(null);
    }
  };

  return <div className="app-shell launcher-shell launcher-window">
    <aside className={mobileNav ? "sidebar launcher-sidebar open" : "sidebar launcher-sidebar"}>
      <div className="brand-lockup"><span className="brand-wordmark"><span className="brand-name">Luma<em>TL</em></span><small>БИБЛИОТЕКА ИГРОВЫХ ПЕРЕВОДОВ</small></span></div>
      <nav id="launcher-navigation">{signedIn && <NavItem icon={<NavGlyph name="library" />} label="Библиотека" active={section === "Library"} onClick={() => navigateTo("Library")} />}<NavItem icon={<NavGlyph name="catalog" />} label="Каталог игр" active={section === "Browse catalog"} onClick={() => navigateTo("Browse catalog")} /><NavItem icon={<NavGlyph name="updates" />} label="Обновления" count={updateCount ? String(updateCount) : undefined} active={section === "Updates"} onClick={() => navigateTo("Updates")} />{signedIn && <NavItem icon={<NavGlyph name="profile" />} label="Профиль" active={section === "Profile"} onClick={() => navigateTo("Profile")} />}{!signedIn && <NavItem icon={<NavGlyph name="settings" />} label="Настройки" active={section === "Settings"} onClick={() => navigateTo("Settings")} />}</nav>
      <div className="sidebar-foot">
        {!signedIn && <button className="button secondary full" type="button" onClick={() => setGuestBrowse(false)}>Войти в аккаунт</button>}
        {signedIn && <>
        <div ref={accountMenuRef} className={accountMenuOpen ? "account-menu open" : "account-menu"}>
          <button ref={accountMenuButtonRef} className="account-chip" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen((open) => !open)}>
            <ProfileAvatarMark avatarId={profileAvatarId} fallback={accountName.slice(0, 2).toUpperCase()} className="avatar" iconSize={16} />
            <div><b>{accountName}</b><small>{accountTierLabel} · аккаунт</small></div>
            <ChevronDown size={17} />
          </button>
          {accountMenuOpen && <div className="account-dropdown">
            <button type="button" onClick={() => navigateTo("Settings")}><Settings size={17} />Настройки</button>
            {teamRoles.length > 0 && <button type="button" onClick={() => navigateTo("Team")}><UsersRound size={17} />Роли</button>}
            <button type="button" className="dropdown-danger" onClick={() => { void logout(); setAccount(null); setCabinet(null); setSection("Browse catalog"); setGuestBrowse(true); setSignedIn(false); setAccountMenuOpen(false); }}><LogOut size={17} />Выйти</button>
          </div>}
        </div>
        </>}
      </div>
    </aside>
    {mobileNav && <button className="scrim" aria-label="Закрыть меню" onClick={() => setMobileNav(false)} />}
    <main className="main-content">
        <header className="topbar"><button className="icon-button mobile-menu" aria-label="Открыть навигацию" aria-controls="launcher-navigation" aria-expanded={mobileNav} onClick={() => setMobileNav(true)}><Menu size={20} /></button><div className="breadcrumb"><span>LumaTL</span><b>/</b><strong>{sectionLabel(section)}</strong></div><div className="top-actions">{loaderUpdate && <LoaderUpdateAction update={loaderUpdate} busy={updateInstallInProgress} onClick={requestLoaderUpdate} />}{signedIn ? <div className={"status-pill device-status server-" + serverReadiness} role="status" aria-live="polite"><ShieldCheck size={17} />{serverReadiness === "online" ? "Сервер онлайн" : serverReadiness === "checking" ? "Проверяем сервер…" : "Сервер недоступен"}</div> : <button className="button primary guest-login" type="button" onClick={() => setGuestBrowse(false)}>Войти</button>}</div></header>
      {signedIn && accountLoadStatus === "loading" && <div className="empty-inline" role="status">Проверяем подписку и доступ к запуску…</div>}
      {signedIn && accountLoadStatus === "error" && <div className="empty-inline" role="alert"><span>Не удалось проверить тариф. Доступ к запуску неизвестен; запуск заблокирован.</span><button className="text-button" type="button" onClick={retryAccountData}>Повторить проверку</button></div>}
      {section === "Profile" ? <Profile account={account} profileAvatarId={profileAvatarId} profileAvatarNotice={profileAvatarMessage} onProfileAvatarChange={changeProfileAvatar} accountLoadStatus={accountLoadStatus} accountLoadError={accountLoadError} cabinet={cabinet} cabinetLoadStatus={cabinetLoadStatus} cabinetLoadError={cabinetLoadError} onRetry={retryAccountData} recentLaunches={recentLaunches} revokingDeviceId={revokingDeviceId} deviceActionMessage={deviceActionMessage} deviceActionError={deviceActionError} onRevokeDevice={(deviceId) => void revokeDevice(deviceId)} /> : section === "Team" ? <TeamView account={account} /> : section === "Settings" ? <SettingsView minimizeLauncherToTray={minimizeLauncherToTrayEnabled} onMinimizeLauncherToTrayChange={(enabled) => { setMinimizeLauncherToTrayEnabled(enabled); localStorage.setItem("lumatl.minimize_launcher_to_tray", enabled ? "1" : "0"); }} autoInstallUpdates={autoInstallUpdates} onAutoInstallUpdatesChange={(enabled) => { setAutoInstallUpdates(enabled); localStorage.setItem("lumatl.auto_install_updates", enabled ? "1" : "0"); }} /> : section === "Updates" ? <UpdatesView items={updateFeed} onOpenGame={(gameId) => { const game = catalog.find((item) => item.id === gameId); if (game) setSelected(game); }} onInstallLoaderUpdate={requestLoaderUpdate} loaderUpdateCheckStatus={loaderUpdateCheckStatus} productNewsStatus={productNewsStatus} updateStatus={updateStatus} /> : <>
        <section className="page-heading"><h1>{section === "Browse catalog" ? "Каталог игр" : "Библиотека"}</h1></section>
        {showSpotlight && featured && <>
          <section className={`feature-strip spotlight-card resume-banner${singlePlayedGame ? " single-resume" : ""}`}>
            {(() => { const art = gameArtwork(featured, "spotlight"); const src = art?.src ?? gameCover(featured.id, featured.coverUrl); return src ? <img className="feature-art" src={src} style={art ? { objectPosition: art.objectPosition } : undefined} alt="" aria-hidden="true" draggable={false} onError={(event) => { event.currentTarget.style.display = "none"; }} /> : null; })()}
            <div className="feature-copy">
            <div className="feature-meta"><span className="new-dot" />{featuredWasPlayed ? "ПОСЛЕДНЯЯ ИГРА" : "ИГРА В БИБЛИОТЕКЕ"}{featured.version && featured.version !== "0.0.0" ? ` · ПЕРЕВОД ${featured.version}` : ""}</div>
              <h2>{featured.title}</h2>
              <p>{featured.description || "Откройте карточку, чтобы проверить папку игры, её версию и доступный перевод."}</p>
              <div className="spotlight-actions">
                <button className="button primary" onClick={() => setSelected(featured)}><Gamepad2 size={16} />{featuredWasPlayed ? "Вернуться к игре" : "Открыть карточку игры"}</button>
              </div>
              {featuredActivity && featuredWasPlayed && <div className="spotlight-stats"><span><Clock3 size={16} /><b>{formatPlaytime(featuredActivity.user_playtime_seconds)}</b><small>в игре</small></span><span><Gamepad2 size={16} /><b>{featuredActivity.user_opens}</b><small>запусков</small></span></div>}
            </div>
          </section>
        </>}
        {!hideLibrarySearch && <section className="catalog-tools"><div className="section-title"><h2>{section === "Library" ? "Ваши игры" : "Выберите игру"}</h2></div><div className="filters"><label className="search"><Search size={17} aria-hidden="true" /><input aria-label="Поиск по названию" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по названию" /></label><select aria-label="Фильтр по жанру" value={genre} onChange={(event) => setGenre(event.target.value)}><option value="Все жанры">Все жанры</option>{genres.map((item) => <option key={item} value={item}>{genreLabel(item)}</option>)}</select><select aria-label="Уровень тарифа" value={tier} onChange={(event) => setTier(event.target.value)}><option value="Все уровни">Все уровни</option><option value="Free">Free</option><option value="VIP">VIP</option><option value="Premium">Premium</option></select></div></section>}
        {catalogLoadWarning && <p className="empty-inline" role="status">{catalogLoadWarning}</p>}
        <section className="game-grid">
          {catalogLoadState === "loading" ? <div className="empty-state" role="status"><h3>Загружаем каталог…</h3><p>Подождите, пока обновятся игры и статусы установок.</p></div>
            : catalogLoadState === "error" ? <div className="empty-state" role="alert"><h3>Каталог временно недоступен</h3><p>{catalogLoadError}</p><button className="button secondary" type="button" onClick={() => setCatalogLoadAttempt((attempt) => attempt + 1)}>Повторить</button></div>
              : section === "Library" && installationsLoadFailed ? <div className="empty-state" role="alert"><h3>Не удалось проверить установки</h3><p>Список игр загружен, но статус установок пока неизвестен. Повторите запрос.</p><button className="button secondary" type="button" onClick={() => setCatalogLoadAttempt((attempt) => attempt + 1)}>Повторить</button></div>
              : visibleGames.length ? visibleGames.map((game) => <GameCard key={game.id} game={game} activity={signedIn ? gameActivityOrEmpty(cabinet?.activity?.find((item) => item.game_id === game.id), game.id) : undefined} accountTier={accountTier} isAuthenticated={signedIn} onOpen={() => setSelected(game)} />)
                : section === "Library" && installedCount === 0 ? <LibraryEmptyState onBrowse={() => { setQuery(""); setGenre("Все жанры"); setTier("Все уровни"); setSection("Browse catalog"); }} />
                  : showSpotlight ? null : <div className="empty-state"><h3>{emptyState.title}</h3><p>{emptyState.description}</p>{emptyState.resetFilters && <button className="button secondary" type="button" onClick={() => { setQuery(""); setGenre("Все жанры"); setTier("Все уровни"); }}>Сбросить фильтры</button>}</div>}
        </section>
      </>}
    </main>
    {selected && <GameModal game={selected} activity={signedIn ? gameActivityOrEmpty(cabinet?.activity?.find((item) => item.game_id === selected.id), selected.id) : undefined} isAuthenticated={signedIn} onLoginRequired={() => { setGuestBrowse(false); }} accountTier={accountTier} accountLoadStatus={accountLoadStatus} onRetryAccountData={retryAccountData} minimizeLauncherToTray={minimizeLauncherToTrayEnabled} onClose={() => setSelected(null)} onLaunchSuccess={(version) => { setRecentLaunches((current) => persistRecentLaunches(localStorage, { game_id: selected.id, title: selected.title, version })); setSelected(null); }} />}
  </div>;
}

function LibraryEmptyState({ onBrowse }: { onBrowse: () => void }) {
  return <section className="library-empty-state" aria-labelledby="library-empty-title">
    <div className="library-empty-art" aria-hidden="true">
      <svg className="library-mascot" viewBox="0 0 180 150" fill="none" focusable="false">
        <ellipse className="mascot-shadow" cx="90" cy="132" rx="48" ry="7" />
        <path className="mascot-arm mascot-arm-left" d="M48 83C35 79 28 69 25 58" />
        <circle className="mascot-hand mascot-hand-left" cx="24" cy="54" r="7" />
        <path className="mascot-arm mascot-arm-right" d="M132 83c13-4 20-14 23-25" />
        <circle className="mascot-hand mascot-hand-right" cx="156" cy="54" r="7" />
        <path className="mascot-book-page mascot-book-left" d="M90 108c-13-7-29-8-47-3V51c17-6 33-4 47 5v52Z" />
        <path className="mascot-book-page mascot-book-right" d="M90 108c13-7 29-8 47-3V51c-17-6-33-4-47 5v52Z" />
        <path className="mascot-book-spine" d="M90 57v50" />
        <path className="mascot-eye" d="M68 76v1m44-1v1" />
        <path className="mascot-smile" d="M80 88c3 4 7 6 10 6s7-2 10-6" />
        <path className="mascot-page-line" d="M54 65c9-2 17-1 24 2m-24 9c5-1 9-1 13 0m41-7c6-2 12-2 18-1m-18 9c5-1 9-1 13 0" />
        <path className="mascot-spark" d="M44 31v10m-5-5h10M133 27v8m-4-4h8" />
      </svg>
    </div>
    <div className="library-empty-copy">
      <span className="eyebrow"><i className="eyebrow-mark" />Библиотека</span>
      <h2 id="library-empty-title">Пока здесь тихо</h2>
      <p>Выберите игру в каталоге и укажите папку установки. После проверки она появится здесь — готовая к запуску с переводом.</p>
      <button className="button primary" type="button" onClick={onBrowse}>Найти игру в каталоге <ArrowRight size={16} /></button>
    </div>
  </section>;
}

type NavigationGlyphName = "library" | "catalog" | "updates" | "profile" | "settings";

function NavGlyph({ name }: { name: NavigationGlyphName }) {
  return <svg className={`nav-glyph nav-glyph-${name}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" focusable="false">
    {name === "library" && <>
      <path d="M4.7 5.4c2.8-.7 5.25-.25 7.3 1.35 2.05-1.6 4.5-2.05 7.3-1.35v12.2c-2.8-.7-5.25-.25-7.3 1.35-2.05-1.6-4.5-2.05-7.3-1.35z" />
      <path className="nav-glyph-accent" d="M12 6.8v12.15" />
      <path d="M7.2 9c1.25-.12 2.4.1 3.45.68M16.8 9c-1.25-.12-2.4.1-3.45.68" />
      <path className="nav-glyph-accent" d="M7.2 12.35c1.2-.08 2.25.1 3.15.52M16.8 12.35c-1.2-.08-2.25.1-3.15.52" />
    </>}
    {name === "catalog" && <>
      <path d="M7.4 5.4V4.9c0-1 .8-1.8 1.8-1.8h8.2c1 0 1.8.8 1.8 1.8v12.6" />
      <rect x="4.8" y="6.2" width="13.5" height="14.6" rx="2.1" />
      <path className="nav-glyph-accent" d="m7.4 14.4 2.65-2.9 2.2 2.15 1.55-1.55 2.05 2.3" />
      <circle className="nav-glyph-accent nav-glyph-dot" cx="15.25" cy="9.45" r=".85" />
      <path d="M8 17.35h7.1" />
    </>}
    {name === "updates" && <>
      <path d="M6 3.8h8l4 4v12.4H6zM14 3.8v4h4" />
      <path d="M9 11h6m-6 3h6m-6 3h3" />
      <path className="nav-glyph-accent" d="M9 11h2" />
    </>}
    {name === "profile" && <>
      <circle cx="12" cy="12" r="8.45" />
      <circle className="nav-glyph-accent nav-glyph-dot" cx="12" cy="9.15" r="2.35" />
      <path className="nav-glyph-accent" d="M7.65 17.4c.72-2.08 2.2-3.2 4.35-3.2s3.63 1.12 4.35 3.2" />
      <path d="M18.1 5.9h.05" />
    </>}
    {name === "settings" && <>
      <path d="M5 7h14M5 12h14M5 17h14" />
      <path className="nav-glyph-accent nav-glyph-knob" d="M9 7v0M15 12v0M11 17v0" />
      <circle className="nav-glyph-accent nav-glyph-dot" cx="9" cy="7" r="1.8" />
      <circle className="nav-glyph-accent nav-glyph-dot" cx="15" cy="12" r="1.8" />
      <circle className="nav-glyph-accent nav-glyph-dot" cx="11" cy="17" r="1.8" />
    </>}
  </svg>;
}

function NavItem({ icon, label, active, count, onClick }: { icon: React.ReactNode; label: string; active: boolean; count?: string; onClick: () => void }) { return <button className={active ? "nav-item active" : "nav-item"} aria-current={active ? "page" : undefined} onClick={onClick}><span className="nav-icon" aria-hidden="true">{icon}</span><span>{label}</span>{count && <em className="nav-unread-count" aria-label={`${count} непрочитанных обновлений`}>{count}</em>}</button>; }

function LoaderUpdateAction({ update, busy, onClick }: { update: LoaderUpdateManifest; busy: boolean; onClick: () => void }) {
  const summary = update.release_summary?.trim();
  const notes = update.release_notes?.map((note) => note.trim()).filter(Boolean).slice(0, 4) ?? [];
  return <div className="loader-update-wrap">
    <button className={`loader-update-action${busy ? " is-busy" : ""}`} type="button" aria-label={busy ? `Загрузка обновления ${update.version}` : `Обновить до версии ${update.version}`} aria-describedby="loader-update-summary" title={busy ? `Загружается версия ${update.version}` : `Обновить до версии ${update.version}`} disabled={busy} onClick={onClick}>{busy ? <span className="loader-update-spinner" aria-hidden="true" /> : <Download size={17} aria-hidden="true" />}</button>
    <div className="loader-update-tooltip" id="loader-update-summary" role="tooltip"><b>Версия {update.version}</b>{summary && <p>{summary}</p>}{notes.length > 0 && <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>}</div>
  </div>;
}

function UpdatesView({ items, onOpenGame, onInstallLoaderUpdate, loaderUpdateCheckStatus, productNewsStatus, updateStatus }: { items: UpdateFeedItem[]; onOpenGame: (gameId: string) => void; onInstallLoaderUpdate: () => void; loaderUpdateCheckStatus: "checking" | "ready" | "error"; productNewsStatus: "loading" | "ready" | "error"; updateStatus: string }) {
  return <section className="updates-view">
    <div className="updates-head">
      <h1>Новости и обновления</h1>
      <p>Коротко о новых версиях сайта, Лаунчера и переводов.</p>
    </div>
    {loaderUpdateCheckStatus === "checking" && <p className="updates-status" role="status">Проверяем версию Лаунчера…</p>}
    {loaderUpdateCheckStatus === "error" && <p className="updates-status is-error" role="status">Не удалось проверить обновление Лаунчера. Повторим проверку при следующем запуске.</p>}
    {updateStatus && <p className="updates-status" role="status">{updateStatus}</p>}
    {productNewsStatus === "error" && <p className="updates-status is-error" role="status">Не удалось загрузить новости сайта и релизов. Проверьте подключение.</p>}
    {items.length ? <div className="updates-list">
      {items.map((item) => <article className={`update-card update-${item.tone}`} key={item.id}>
        <span className="update-card-icon">{item.kind === "launcher" ? <Download size={18} /> : item.kind === "website" ? <Globe2 size={18} /> : <Sparkles size={18} />}</span>
        <div className="update-card-copy"><p className="update-card-kicker">{item.kind === "launcher" ? "Лаунчер" : item.kind === "website" ? "Сайт LumaTL" : "Перевод"}</p><h2>{item.title}</h2><p>{item.body}</p>
          {item.changes?.length ? <ul className="update-card-changes">{item.changes.map((change) => <li key={change}>{change}</li>)}</ul> : null}
          {item.kind === "launcher" ? item.installAvailable ? <button className="button primary update-install-button" type="button" onClick={onInstallLoaderUpdate}><Download size={15} />Обновить сейчас</button> : <span className="update-installed"><Check size={14} />Эта версия установлена</span> : item.gameId ? <button className="text-button" type="button" onClick={() => onOpenGame(item.gameId!)}>Открыть игру</button> : null}</div>
        {item.version && <span className="update-card-version">v{item.version}</span>}
      </article>)}
    </div> : productNewsStatus === "loading" ? <div className="empty-state updates-empty" role="status"><h3>Загружаем ленту обновлений…</h3><p>Проверяем новости сайта, Лаунчера и переводов.</p></div> : <div className="empty-state updates-empty"><h3>Пока нет новых выпусков</h3><p>Когда сайт, Лаунчер или перевод обновятся, здесь появится краткая сводка.</p></div>}
  </section>;
}

function GameCard({ game, activity, accountTier, isAuthenticated, onOpen }: { game: Game; activity?: GameActivityStats; accountTier: SubscriptionTier | null; isAuthenticated: boolean; onOpen: () => void }) {
  const access = getCatalogCardAccess(accountTier, game.tier.toLowerCase() as SubscriptionTier, game.adapterAvailable);
  const art = gameArtwork(game, "card");
  const cover = art?.src ?? gameCover(game.id, game.coverUrl);
  const coverStyle: React.CSSProperties = { backgroundImage: "linear-gradient(135deg, " + game.color + ", #111d2d)" };
  const hasTranslationVersion = Boolean(game.version && game.version !== "0.0.0");
  const hasGenre = game.genre.trim().toLocaleLowerCase("ru-RU") !== "без жанра";
  const cardState = isAuthenticated && access.accessUnknown ? "доступ не проверен" : game.installed ? "установлена" : access.showUpgradeHint ? "нужен тариф " + game.tier : access.runtimeUnavailable ? "движок пока не поддерживается" : "не установлена";
  const cardClasses = ["game-card", access.showUpgradeHint && "is-locked", access.runtimeUnavailable && "runtime-unavailable"].filter(Boolean).join(" ");
  const actionLabel = !isAuthenticated ? "Подробнее" : access.showUpgradeHint ? "Подробнее о тарифе" : access.runtimeUnavailable || !hasTranslationVersion ? "Подробнее" : "Проверить игру";

  return (
    <article className={cardClasses} data-tier={tierClass(game.tier)} role="button" tabIndex={0} aria-label={"Открыть " + game.title + "; " + cardState} onClick={onOpen} onKeyDown={(event) => { if (event.target !== event.currentTarget) return; if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }}>
      <div className="cover" style={coverStyle}>
        {cover ? <img className={cover === "/assets/the-fixer-main-menu.webp" ? "cover-image cover-image-fixer" : "cover-image"} src={cover} style={art ? { objectPosition: art.objectPosition } : undefined} alt="" aria-hidden="true" draggable={false} onError={(event) => { event.currentTarget.style.display = "none"; }} /> : <span className="cover-mark">{game.mark}</span>}
        <span className={"tier-badge tier-" + tierClass(game.tier)}>{game.tier.toUpperCase()}</span>
        {access.showUpgradeHint && <span className="locked-badge"><LockKeyhole size={11} />НЕДОСТУПНО · НУЖЕН ТАРИФ {game.tier.toUpperCase()}</span>}
        {access.runtimeUnavailable && <span className="runtime-badge"><LockKeyhole size={11} />НЕ ПОДДЕРЖИВАЕТСЯ</span>}
        {game.updated && <span className="update-badge">Новое</span>}
      </div>
      <div className="card-body">
        {(hasGenre || hasTranslationVersion || game.installed) && <div className="card-kicker">{hasGenre && <span>{game.genre}</span>}{hasGenre && (hasTranslationVersion || game.installed) && <i />}{game.installed ? <span className="installed"><span />Установлено</span> : hasTranslationVersion ? <span>перевод {game.version}</span> : null}</div>}
        <h3>{game.title}</h3>
        {game.description && <p>{game.description}</p>}
        {activity && <div className="card-activity-row" aria-label="Ваша статистика игры">
          <span className="card-activity-value"><Clock3 size={16} /><span><b>{formatPlaytime(activity.user_playtime_seconds)}</b><small>в игре</small></span></span>
          <span className="card-activity-value"><Gamepad2 size={16} /><span><b>{formatRussianCount(activity.user_opens, "запуск", "запуска", "запусков")}</b><small>всего</small></span></span>
        </div>}
        {game.installed
          ? <div className="progress-row"><span>{game.adapterAvailable ? "Папка сохранена · " + (game.installedVersions[0] ? "версия " + game.installedVersions[0] : "требуется проверка") : "Игра пока не поддерживается"}</span><b>{game.adapterAvailable ? "Проверить" : "—"}</b></div>
          : <span className="card-action">{actionLabel}<span>↗</span></span>}
      </div>
    </article>
  );
}
type GameModalPage = "overview" | "install" | "report" | "candidates" | "candidate-review";
type GameModalTab = "overview" | "report";

function GameModal({ game, activity, isAuthenticated, onLoginRequired, accountTier, accountLoadStatus, onRetryAccountData, minimizeLauncherToTray, onClose, onLaunchSuccess }: { game: Game; activity?: GameActivityStats; isAuthenticated: boolean; onLoginRequired: () => void; accountTier: SubscriptionTier | null; accountLoadStatus: "loading" | "ready" | "error"; onRetryAccountData: () => void; minimizeLauncherToTray: boolean; onClose: () => void; onLaunchSuccess: (version: string) => void }) {
  const portraitArt = gameArtwork(game, "portrait");
  const cover = portraitArt?.src ?? gameCover(game.id, game.coverUrl);
  const displayActivity = gameActivityOrEmpty(activity, game.id);
  const modalRef = useRef<HTMLElement>(null);
  const pageHeadingRef = useRef<HTMLHeadingElement>(null);
  const manualPathRef = useRef<HTMLInputElement>(null);
  const focusManualPathAfterPickerRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [sources, setSources] = useState<GameSource[]>([]);
  const [sourceLoadState, setSourceLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [sourceLoadAttempt, setSourceLoadAttempt] = useState(0);
  const [candidates, setCandidates] = useState<NativeCandidate[]>([]);
  const [candidateToReview, setCandidateToReview] = useState<NativeCandidate | null>(null);
  const [candidatePage, setCandidatePage] = useState(0);
  const [sourcePage, setSourcePage] = useState(0);
  const [manualPath, setManualPath] = useState("");
  const [verified, setVerified] = useState<{ path: string; version: string; fingerprint?: string; executable?: string; installationId?: string } | null>(null);
  const [translationSelection, setTranslationSelection] = useState<{ release: { id: string; translation_version: string } | null; reason: string } | null>(null);
  const [status, setStatus] = useState("");
  const [pageHistory, setPageHistory] = useState<GameModalPage[]>(["overview"]);
  const currentPage = pageHistory[pageHistory.length - 1] ?? "overview";
  const isSetupFlow = currentPage === "install" || currentPage === "candidates" || currentPage === "candidate-review";
  const pageHistoryRef = useRef(pageHistory);
  pageHistoryRef.current = pageHistory;
  const userTouchedFolderRef = useRef(false);
  const [reportTitle, setReportTitle] = useState("Не найден перевод");
  const [customReportTitle, setCustomReportTitle] = useState("");
  const [reportDescription, setReportDescription] = useState("");
  const [reportAttachments, setReportAttachments] = useState<File[]>([]);
  const reportAttachmentInputRef = useRef<HTMLInputElement>(null);
  const [reportSent, setReportSent] = useState(false);
  const [operation, setOperation] = useState<"choose" | "scan" | "verify" | "launch" | "report" | null>(null);
  const operationRef = useRef(operation);
  operationRef.current = operation;
  const [folderStatus, setFolderStatus] = useState("");

  useEffect(() => {
    const heading = pageHeadingRef.current;
    if (heading) heading.focus({ preventScroll: true });
    else modalRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus({ preventScroll: true });
  }, [currentPage]);

  useEffect(() => {
    if (!focusManualPathAfterPickerRef.current || operation !== null) return;
    const input = manualPathRef.current;
    if (!input) return;
    focusManualPathAfterPickerRef.current = false;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [manualPath, operation]);
  const access = getCatalogCardAccess(accountTier, game.tier.toLowerCase() as SubscriptionTier, game.adapterAvailable);
  const accessLabel = access.accessUnknown
    ? isAuthenticated ? accountLoadStatus === "error" ? "доступ не проверен" : "проверяем доступ" : "войдите для проверки"
    : access.showUpgradeHint ? "нужен тариф" : "доступ";
  const activeTab: GameModalTab = currentPage === "report" ? "report" : "overview";
  const visibleCandidateCount = 4;
  const candidatePageCount = Math.max(1, Math.ceil(candidates.length / visibleCandidateCount));
  const visibleCandidates = candidates.slice(candidatePage * visibleCandidateCount, (candidatePage + 1) * visibleCandidateCount);
  const isTheFixer = game.id.toLowerCase().includes("fixer") || game.title.trim().toLowerCase() === "the fixer";
  const showTheFixerFallback = isTheFixer && sourceLoadState === "ready" && sources.length === 0;
  const sourcePageSize = import.meta.env.DEV && isTheFixer ? 2 : 3;
  const downloadSources = sources.filter((source) => source.type === "download");
  const linkSources = sources.filter((source) => source.type !== "download");
  const visibleSources = linkSources.slice(sourcePage * sourcePageSize, (sourcePage + 1) * sourcePageSize);

  const selectTab = (tab: "overview") => {
    if (operation !== null) return;
    setPageHistory([tab]);
  };
  const navigateTo = (page: GameModalPage) => {
    if (operation !== null) return;
    if (page === "install" || page === "candidates" || page === "candidate-review") userTouchedFolderRef.current = true;
    setPageHistory((history) => [...history, page]);
  };
  const goBack = () => {
    if (operation === "report") return;
    setPageHistory((history) => history.length > 1 ? history.slice(0, -1) : ["overview"]);
  };
  const openReport = () => {
    if (operation !== null || currentPage === "report") return;
    setStatus("");
    setReportSent(false);
    setReportAttachments([]);
    setPageHistory((history) => [...history, "report"]);
  };
  const addReportAttachments = (files: FileList | null) => {
    if (!files?.length) return;
    const current = reportAttachments;
    const additions = Array.from(files);
    const rejected: string[] = [];
    const accepted: File[] = [];
    let nextTotal = current.reduce((total, file) => total + file.size, 0);
    for (const file of additions) {
      const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      const expectedType = reportAttachmentTypes[extension];
      if (!expectedType || (file.type && file.type !== expectedType)) {
        rejected.push(`${file.name}: поддерживаются PNG, JPG и WebP`);
        continue;
      }
      if (file.size > reportAttachmentLimits.fileBytes) {
        rejected.push(`${file.name}: размер больше 3 МБ`);
        continue;
      }
      const duplicate = [...current, ...accepted].some((existing) => existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified);
      if (duplicate) continue;
      if (current.length + accepted.length >= reportAttachmentLimits.count) {
        rejected.push(`${file.name}: можно прикрепить не больше 3 файлов`);
        continue;
      }
      if (nextTotal + file.size > reportAttachmentLimits.totalBytes) {
        rejected.push(`${file.name}: общий размер файлов не должен превышать 8 МБ`);
        continue;
      }
      accepted.push(file);
      nextTotal += file.size;
    }
    if (accepted.length) setReportAttachments((items) => [...items, ...accepted]);
    setStatus(rejected[0] ?? "");
  };
  const requestClose = () => {
    if (operation !== null) return;
    onClose();
  };
  const changeManualPath = (path: string) => {
    userTouchedFolderRef.current = true;
    setManualPath(path);
    if (path.trim() !== verified?.path) {
      setVerified(null);
      setTranslationSelection(null);
    }
    setFolderStatus("");
  };

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = modalRef.current;
    const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = () => [...(modal?.querySelectorAll<HTMLElement>(selector) ?? [])].filter((item) => getComputedStyle(item).visibility !== "hidden" && item.getClientRects().length > 0);
    const frame = window.requestAnimationFrame(() => (focusables()[0] ?? modal)?.focus());
    const manageDialogKeys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (operationRef.current !== null) return;
        if (pageHistoryRef.current.length > 1) setPageHistory((history) => history.slice(0, -1));
        else onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) {
        event.preventDefault();
        modal?.focus();
        return;
      }
      const activeElement = document.activeElement;
      const activeIndex = items.indexOf(activeElement as HTMLElement);
      if (activeIndex < 0 && activeElement instanceof Node) {
        const relativeTarget = event.shiftKey
          ? [...items].reverse().find((item) => activeElement.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING)
          : items.find((item) => activeElement.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING);
        if (relativeTarget) {
          event.preventDefault();
          relativeTarget.focus();
          return;
        }
      }
      if (event.shiftKey && activeIndex <= 0) {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (!event.shiftKey && (activeIndex < 0 || activeIndex === items.length - 1)) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener("keydown", manageDialogKeys);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", manageDialogKeys);
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSourceLoadState("loading");
    setSources([]);
    setSourcePage(0);
    void loadSources(game.id)
      .then((nextSources) => { if (!cancelled) { setSources(nextSources); setSourceLoadState("ready"); } })
      .catch(() => { if (!cancelled) { setSources([]); setSourceLoadState("error"); } });
    return () => { cancelled = true; };
  }, [game.id, sourceLoadAttempt]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    const userStartedFolderAction = () => userTouchedFolderRef.current || operationRef.current !== null;
    const restoreSavedInstallation = async () => {
      try {
        const installations = await loadInstallations();
        if (cancelled || userStartedFolderAction()) return;
        const saved = installations.find((installation) => installation.game_id === game.id && installation.status === "active");
        if (!saved) return;

        const verifiedFolder = await verifyGameFolder(saved.path, saved.detected_version, game.identityRules);
        if (cancelled || userStartedFolderAction()) return;
        const sameVersion = verifiedFolder.detected_version === saved.detected_version;
        const sameFingerprint = Boolean(saved.fingerprint) && verifiedFolder.fingerprint === saved.fingerprint;
        const executable = verifiedFolder.accepted && sameVersion && sameFingerprint
          ? selectGameExecutable(verifiedFolder.executables, game.identityRules)
          : undefined;
        if (!verifiedFolder.accepted || !sameVersion || !sameFingerprint || !executable || !verifiedFolder.detected_version || !verifiedFolder.fingerprint) {
          setManualPath(saved.path);
          setFolderStatus("Сохранённую папку не удалось подтвердить. Проверьте её перед использованием.");
          return;
        }

        const selection = await loadTranslationSelection(game.id, verifiedFolder.detected_version, verifiedFolder.fingerprint);
        if (cancelled || userStartedFolderAction()) return;
        setManualPath(verifiedFolder.path);
        setVerified({
          path: verifiedFolder.path,
          version: verifiedFolder.detected_version,
          fingerprint: verifiedFolder.fingerprint,
          executable,
          installationId: saved.id,
        });
        setTranslationSelection(selection.selection);
        setFolderStatus("");
      } catch (error) {
        if (cancelled || userStartedFolderAction()) return;
        setFolderStatus(`Сохранённую папку не удалось подтвердить. ${localizedError(error, "Выберите папку и проверьте её ещё раз.")}`);
      }
    };
    void restoreSavedInstallation();
    return () => { cancelled = true; };
  }, [game.id, game.identityRules, isAuthenticated]);

  const scan = async () => {
    if (operation) return;
    userTouchedFolderRef.current = true;
    setOperation("scan");
    setCandidates([]);
    setCandidateToReview(null);
    setCandidatePage(0);
    setStatus("");
    setFolderStatus("Ищем игру в известных папках…");
    try {
      const knownInstallations = await loadInstallations().catch(() => []);
      const found = await discoverGameCandidates(
        knownInstallations
          .filter((installation) => installation.game_id === game.id && installation.status === "active")
          .map((installation) => installation.path),
      );
      setCandidates(found);
      setFolderStatus(found.length ? "Проверьте найденную папку перед использованием." : "Поиск завершён: папки с этой игрой не найдены. Выберите папку ниже.");
      setPageHistory((history) => history.at(-1) === "candidates" ? history : [...history, "candidates"]);
    } catch (error) {
      setCandidates([]);
      setCandidateToReview(null);
      setFolderStatus(`Поиск в известных папках не выполнен. ${localizedError(error, "Повторите поиск или выберите папку вручную.")}`);
      setPageHistory((history) => history.at(-1) === "candidates" ? history : [...history, "candidates"]);
    } finally {
      setOperation(null);
    }
  };

  const chooseFolder = async () => {
    if (operation) return;
    userTouchedFolderRef.current = true;
    setOperation("choose");
    setStatus("");
    setFolderStatus("");
    try {
      const path = await selectGameFolder();
      if (!path) {
        setFolderStatus("");
        return;
      }
      focusManualPathAfterPickerRef.current = true;
      setManualPath(path);
      setOperation(null);
      await verify(path);
    } catch (error) {
      setFolderStatus(localizedError(error, "Не удалось открыть выбор папки. Повторите попытку или вставьте путь вручную."));
    } finally {
      setOperation(null);
    }
  };

  const verify = async (path: string, expectedVersion?: string) => {
    if (!path.trim() || operation) return;
    userTouchedFolderRef.current = true;
    setOperation("verify");
    if (currentPage !== "candidate-review" || candidateToReview?.path !== path.trim()) setCandidateToReview(null);
    setStatus("");
    setFolderStatus("Проверяем игру и версию…");
    let result: NativeVerification;
    try {
      result = await verifyGameFolder(path.trim(), expectedVersion, game.identityRules);
    } catch (error) {
      setVerified(null);
      setTranslationSelection(null);
      setFolderStatus(localizedError(error, "Не удалось проверить папку игры. Проверьте путь и повторите."));
      setOperation(null);
      return;
    }

    if (!result.accepted || !result.detected_version) {
      setVerified(null);
      setTranslationSelection(null);
      setFolderStatus(formatGameVerificationReasons(result.reasons));
      setOperation(null);
      return;
    }

    const executable = selectGameExecutable(result.executables, game.identityRules);
    let installationId: string | undefined;
    let installationSaveFailed = false;
    if (executable && result.fingerprint) {
      try {
        installationId = (await registerInstallation({ gameId: game.id, path: result.path, executablePath: executable, version: result.detected_version, fingerprint: result.fingerprint, identityRules: game.identityRules })).id;
      } catch {
        installationSaveFailed = true;
      }
    }
    setVerified({ path: result.path, version: result.detected_version, fingerprint: result.fingerprint ?? undefined, executable, installationId });
    try {
      const selection = await loadTranslationSelection(game.id, result.detected_version, result.fingerprint ?? undefined);
      setTranslationSelection(selection.selection);
      setFolderStatus("");
    } catch (error) {
      setTranslationSelection(null);
      setFolderStatus(`Игра проверена, но доступность перевода подтвердить не удалось. ${localizedError(error, "Проверьте подключение и повторите запрос.")}`);
    } finally {
      if (installationSaveFailed) setFolderStatus((current) => `${current ? `${current} ` : ""}Установку не удалось сохранить в профиле. Повторите проверку позже.`);
      setOperation(null);
    }
  };

  const launch = async () => {
    if (operation) return;
    if (!isAuthenticated) {
      onLoginRequired();
      return;
    }
    if (accountLoadStatus !== "ready" || accountTier === null) {
      setStatus("Не удалось подтвердить тариф аккаунта. Запуск заблокирован. Повторите проверку аккаунта.");
      return;
    }
    if (access.showUpgradeHint) {
      setStatus(`Для этой игры нужен тариф ${game.tier.toUpperCase()}.`);
      return;
    }
    if (!game.adapterAvailable) {
      setStatus("Для этой игры нужно обновление Лаунчера.");
      return;
    }
    if (!verified) {
      setStatus("Сначала выберите папку с игрой.");
      return;
    }
    if (!verified.executable) {
      setStatus("В выбранной папке не найден файл запуска игры.");
      return;
    }
    setOperation("launch");
    setStatus("Повторно проверяем игру и доступность перевода…");
    try {
      const fresh = await verifyGameFolder(verified.path, verified.version, game.identityRules);
      if (!fresh.accepted || !fresh.detected_version || (verified.fingerprint && fresh.fingerprint !== verified.fingerprint)) {
        setStatus("Папка изменилась. Проверьте игру ещё раз.");
        setVerified(null);
        return;
      }
      const selection = await loadTranslationSelection(game.id, fresh.detected_version, fresh.fingerprint ?? undefined);
      setTranslationSelection(selection.selection);
      if (!selection.selection.release) {
        setStatus(`Для версии ${fresh.detected_version} перевод пока недоступен.`);
        return;
      }
      const result = await createLaunchSession({ gameId: game.id, gameVersion: fresh.detected_version, fingerprint: fresh.fingerprint ?? undefined, installationId: verified.installationId });
      const launched = await startProvider(game.id, result.session.id, verified.path, verified.executable, fresh.detected_version, fresh.fingerprint ?? undefined, result.identity_rules ?? game.identityRules, false);
      if (minimizeLauncherToTray) await minimizeLauncherToTrayNative();
      onLaunchSuccess(fresh.detected_version);
      setStatus(`Проверка пройдена · игра запущена (процесс ${launched.process_id})`);
    } catch (error) {
      setStatus(localizedError(error, "Не удалось запустить игру."));
    } finally {
      setOperation(null);
    }
  };

  const report = async () => {
    const submittedTitle = reportTitle === "Другая проблема" ? customReportTitle.trim() : reportTitle;
    if (operation || reportSent || !submittedTitle) return;
    setStatus("");
    setOperation("report");
    try {
      await submitBugReport({ gameId: game.id, gameVersion: verified?.version ?? "unknown", releaseId: translationSelection?.release?.id, title: submittedTitle, description: reportDescription, diagnosticConsent: false, attachments: reportAttachments });
      setReportSent(true);
      setReportDescription("");
      setReportAttachments([]);
    } catch (error) {
      setStatus(localizedError(error, "Не удалось отправить сообщение. Проверьте подключение и повторите."));
    } finally {
      setOperation(null);
    }
  };

  const overviewActionLabel = !isAuthenticated
    ? "Войти для установки"
    : access.accessUnknown
      ? accountLoadStatus === "error" ? "Доступ не проверен" : "Проверяем доступ…"
      : access.showUpgradeHint
        ? `Нужен тариф ${game.tier.toUpperCase()}`
        : !game.adapterAvailable ? "Игра пока не поддерживается"
          : verified && translationSelection?.release ? "Запустить игру"
            : verified ? "Проверить доступность перевода" : "Настроить папку игры";
  const overviewActionDisabled = operation !== null || (isAuthenticated && (access.accessUnknown || access.showUpgradeHint || !access.canAttemptLaunch || !game.adapterAvailable));
  const chooseOverviewAction = () => {
    if (!isAuthenticated) { onLoginRequired(); return; }
    if (overviewActionDisabled) return;
    if (verified) void launch();
    else navigateTo("install");
  };

  return <div className="modal-backdrop" role="presentation" onClick={requestClose}>
    <section className={`modal${isSetupFlow ? " is-setup-flow" : ""}`} ref={modalRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={isSetupFlow ? `install-flow-title-${game.id}` : `game-modal-title-${game.id}`} onClick={(event) => event.stopPropagation()}>
      <div className="modal-cover" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${game.color}, #17222c)` }}>
        {cover ? <img className={`modal-cover-image${isTheFixer && !portraitArt ? " modal-cover-image-fixer" : ""}`} src={cover} style={portraitArt ? { objectPosition: portraitArt.objectPosition } : undefined} alt="" aria-hidden="true" draggable={false} onError={(event) => { event.currentTarget.style.display = "none"; }} /> : <span>{game.mark}</span>}
      </div>
      <div className="modal-content" aria-hidden={isSetupFlow || undefined}>
        <header className="game-modal-header">
          <div className="game-modal-header-copy">
            <div className="card-kicker">{(game.genres.length ? game.genres : [game.genre]).filter((genre) => genre.trim().toLocaleLowerCase("ru-RU") !== "без жанра").length > 0 && <><span title={(game.genres.length ? game.genres : [game.genre]).map(genreLabel).join(" · ")}>{(game.genres.length ? game.genres : [game.genre]).map(genreLabel).join(" · ")}</span><i /></>}<span className={`tier-text tier-${tierClass(game.tier)}`}>{game.tier.toUpperCase()} · {accessLabel}</span></div>
            <h2 id={`game-modal-title-${game.id}`}>{game.title}</h2>
            {game.author && <p className="game-modal-author"><span>Автор</span>{game.author}</p>}
          </div>
          <button className="modal-close" aria-label="Закрыть окно игры" disabled={operation !== null} onClick={requestClose}><X size={18} /></button>
        </header>

        <nav className="game-modal-nav" aria-label="Разделы игры">
          <button className="modal-tab" type="button" aria-current={activeTab === "overview" ? "page" : undefined} disabled={operation !== null} onClick={() => selectTab("overview")}><Monitor size={15} />Главная</button>
          <button className="modal-support-action" type="button" aria-current={activeTab === "report" ? "page" : undefined} disabled={operation !== null} onClick={() => { if (!isAuthenticated) onLoginRequired(); else openReport(); }}><MessageSquare size={15} /><span>Сообщить о проблеме</span></button>
        </nav>

        <div className="modal-page-host">
          {currentPage === "overview" && <section className="modal-page overview-page" aria-label="Главная игры">
            <div className="overview-stats" aria-label="Статистика игры">
              <div><b>{displayActivity.unique_players}</b><span>игроков</span></div>
              <div><b>{displayActivity.total_opens}</b><span>запусков</span></div>
              <div><b>{displayActivity.user_opens}</b><span>ваших запусков</span></div>
              <div><b>{formatPlaytime(displayActivity.user_playtime_seconds)}</b><span>в игре</span></div>
            </div>
            <section className="overview-sources" aria-label="Информация и ссылки по игре">
              <div className="overview-sources-scroll">
                <h3>Информация и ссылки</h3>
                {game.description && <p className="overview-game-summary">{game.description}</p>}
                {downloadSources.length ? downloadSources.map((source) => <a className="source-page-link source-page-link-download" href={source.url} target="_blank" rel="noreferrer" key={source.id}><span className="source-page-icon"><Download size={15} /></span><span><b>Файлы игры</b><small>{[source.display_name !== "Файлы игры" ? source.display_name : "Ссылка на загрузку", source.description || source.url].filter(Boolean).join(" · ")}</small></span><span className="source-page-open" aria-hidden="true">↗</span></a>) : showTheFixerFallback ? <a className="source-page-link source-page-link-download" href="https://sam-tail.itch.io/the-fixer#download" target="_blank" rel="noreferrer"><span className="source-page-icon"><Download size={15} /></span><span><b>Файлы игры</b><small>Загрузки · itch.io</small></span><span className="source-page-open" aria-hidden="true">↗</span></a> : null}
                {showTheFixerFallback ? <div className="overview-source-list" aria-label="Пример страниц The Fixer">
                  <a className="source-page-link" href="https://sam-tail.itch.io/the-fixer" target="_blank" rel="noreferrer"><span className="source-page-icon"><Link2 size={15} /></span><span><b>Страница The Fixer</b><small>Официальная страница игры · itch.io</small></span><span className="source-page-open" aria-hidden="true">↗</span></a>
                  <a className="source-page-link" href="https://www.patreon.com/SamTail" target="_blank" rel="noreferrer"><span className="source-page-icon"><Link2 size={15} /></span><span><b>Sam_Tail</b><small>Страница автора игры · Patreon</small></span><span className="source-page-open" aria-hidden="true">↗</span></a>
                  {import.meta.env.DEV && <div className="source-page-link source-page-link-example" role="note"><span className="source-page-icon"><UsersRound size={15} /></span><span><b>Сообщество переводчиков</b><small>Здесь будет ссылка команды перевода</small></span><span className="source-page-open">Скоро</span></div>}
                </div> : sourceLoadState === "loading" ? <p className="overview-source-message" role="status">Загружаем ссылки…</p> : sourceLoadState === "error" ? <button className="overview-source-message" type="button" onClick={() => setSourceLoadAttempt((attempt) => attempt + 1)}>Не удалось загрузить ссылки · Повторить</button> : linkSources.length ? <>
                  <div className="overview-source-list">{visibleSources.map((source) => <a className="source-page-link" href={source.url} target="_blank" rel="noreferrer" key={source.id} title={source.display_name}><span className="source-page-icon"><Link2 size={15} /></span><span><b>{source.display_name}</b><small>{source.description || source.url}</small></span><span className="source-page-open" aria-hidden="true">↗</span></a>)}{import.meta.env.DEV && isTheFixer && <div className="source-page-link source-page-link-example" role="note"><span className="source-page-icon"><UsersRound size={15} /></span><span><b>Сообщество переводчиков</b><small>Здесь будет ссылка команды перевода</small></span><span className="source-page-open">Скоро</span></div>}</div>
                  {linkSources.length > sourcePageSize && <div className="overview-source-pagination"><button type="button" disabled={sourcePage === 0} onClick={() => setSourcePage((page) => Math.max(0, page - 1))}>Назад</button><span>{sourcePage + 1} / {Math.ceil(linkSources.length / sourcePageSize)}</span><button type="button" disabled={(sourcePage + 1) * sourcePageSize >= linkSources.length} onClick={() => setSourcePage((page) => Math.min(Math.ceil(linkSources.length / sourcePageSize) - 1, page + 1))}>Дальше</button></div>}
                </> : downloadSources.length ? <p className="overview-source-message">Дополнительных ссылок пока нет.</p> : <p className="overview-source-message">Команда проекта пока не добавила ссылки.</p>}
              </div>
            </section>
            <div className="overview-bottom">
              {isAuthenticated && access.showUpgradeHint && <div className="overview-access" role="status"><LockKeyhole size={15} /><span>Для этой игры нужен тариф {game.tier.toUpperCase()}.</span></div>}
              {isAuthenticated && !access.showUpgradeHint && access.accessUnknown && <div className="overview-access" role={accountLoadStatus === "error" ? "alert" : "status"}><LockKeyhole size={15} /><span>{accountLoadStatus === "error" ? "Не удалось проверить тариф аккаунта." : "Проверяем тариф аккаунта."}</span>{accountLoadStatus === "error" && <button className="text-button" type="button" onClick={onRetryAccountData}>Повторить</button>}</div>}
              {!isAuthenticated && <div className="overview-access is-login-required" role="status"><LockKeyhole size={15} /><span>Войдите, чтобы выбрать папку и запустить перевод.</span></div>}
              <div className="overview-primary-row">
                <div className="overview-install-state"><span className={verified ? "is-ready" : ""} />{verified ? `Папка подтверждена · ${verified.version}` : "Папка игры ещё не выбрана"}</div>
                <button className="button primary overview-primary" type="button" disabled={overviewActionDisabled} onClick={chooseOverviewAction}>{verified && translationSelection?.release ? <Download size={16} /> : <FolderOpen size={16} />}{operation === "launch" ? "Запускаем…" : overviewActionLabel}</button>
              </div>
              {status && <p className="overview-feedback has-message" role="status" aria-live="polite" title={status}>{status}</p>}
            </div>
          </section>}

          {currentPage === "report" && <section className="modal-page report-page" aria-label="Форма обращения">
            {reportSent ? <div className="report-success" role="status"><span className="report-success-icon"><Check size={19} /></span><div><b>Сообщение отправлено</b><p>Команда переводов получила обращение.</p><button className="button primary" type="button" onClick={goBack}>Вернуться к игре</button></div></div> : <form className={`report-form${reportTitle === "Другая проблема" ? " has-custom-subject" : ""}`} onSubmit={(event) => { event.preventDefault(); void report(); }}>
              <label htmlFor="report-subject">Тема</label><div className="report-select-wrap"><select id="report-subject" value={reportTitle} disabled={operation === "report"} onChange={(event) => { setReportTitle(event.target.value); setStatus(""); }}><option>Не найден перевод</option><option>Ошибка перевода</option><option>Перевод не применяется</option><option>Игра не запускается</option><option>Не удаётся выбрать папку</option><option>Проблема после обновления</option><option>Другая проблема</option></select><ChevronDown size={16} aria-hidden="true" /></div>
              {reportTitle === "Другая проблема" && <><label htmlFor="report-custom-subject">Уточните тему</label><input id="report-custom-subject" value={customReportTitle} maxLength={256} required disabled={operation === "report"} onChange={(event) => { setCustomReportTitle(event.target.value); setStatus(""); }} placeholder="Кратко опишите проблему" /></>}
              <label htmlFor="report-description">Описание</label><textarea id="report-description" value={reportDescription} disabled={operation === "report"} onChange={(event) => setReportDescription(event.target.value)} placeholder="Что пошло не так?" />
              <div className="report-attachments">
                <input ref={reportAttachmentInputRef} className="report-attachment-input" type="file" multiple accept={reportAttachmentAccept} disabled={operation === "report"} onChange={(event) => { addReportAttachments(event.currentTarget.files); event.currentTarget.value = ""; }} />
                <div className="report-attachment-toolbar"><button className="report-attach-button" type="button" disabled={operation === "report" || reportAttachments.length >= reportAttachmentLimits.count} onClick={() => reportAttachmentInputRef.current?.click()}><Paperclip size={15} />Добавить файлы</button><span id="report-attachment-guidance">PNG / JPG / WebP · до 3 · по 3 МБ · 8 МБ всего</span></div>
                {reportAttachments.length > 0 && <ul className="report-attachment-list" aria-label="Прикреплённые файлы">{reportAttachments.map((file, index) => <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`}><span title={file.name}>{file.name}</span><small>{formatFileSize(file.size)}</small><button type="button" aria-label={`Убрать файл ${file.name}`} disabled={operation === "report"} onClick={() => setReportAttachments((items) => items.filter((_, itemIndex) => itemIndex !== index))}><X size={13} /></button></li>)}</ul>}
              </div>
              {status && <p className="modal-status report-status" role="alert" title={status}>{status}</p>}
              <div className="report-page-actions"><button className="button primary" type="submit" disabled={operation !== null || !reportDescription.trim() || (reportTitle === "Другая проблема" && !customReportTitle.trim())}>{operation === "report" ? "Отправляем…" : "Отправить сообщение"}</button></div>
            </form>}
          </section>}
        </div>
      </div>
      {isSetupFlow && <div className="install-flow-screen" aria-label="Настройка папки игры">
        <header className="install-flow-chrome">
          <button className="install-flow-back" type="button" disabled={operation !== null} onClick={goBack}><ArrowLeft size={17} /><span>{currentPage === "install" ? "К карточке игры" : currentPage === "candidates" ? "К выбору папки" : "К результатам поиска"}</span></button>
          <div className="install-flow-title"><small>Настройка игры</small><b id={`install-flow-title-${game.id}`}>{game.title}</b></div>
          <button className="modal-close" aria-label="Закрыть окно игры" disabled={operation !== null} onClick={requestClose}><X size={18} /></button>
        </header>
        <div className="install-flow-body">
          {currentPage === "install" && <section className="modal-page install-page" aria-labelledby="install-page-title">
            <div className="modal-page-heading"><div className="modal-page-heading-copy"><h3 id="install-page-title" ref={pageHeadingRef} tabIndex={-1}>Где установлена игра?</h3><p>Укажите папку игры — версию перевода Лаунчер подберёт сам.</p></div></div>
            {!isAuthenticated ? <div className="page-empty-state"><LockKeyhole size={22} /><b>Войдите, чтобы настроить папку</b><button className="button primary" type="button" onClick={onLoginRequired}>Войти в аккаунт</button></div> : <>
              <div className="folder-actions" aria-busy={operation === "choose" || operation === "scan"}>
                <button className="folder-action-primary" type="button" disabled={operation !== null} onClick={() => void chooseFolder()}><FolderOpen size={18} /><span><b>{operation === "choose" ? "Открываем проводник…" : "Выбрать папку"}</b><small>Указать место установки вручную</small></span></button>
                <button className="folder-action-secondary" type="button" disabled={operation !== null} onClick={() => void scan()}><Search size={17} /><span><b>{operation === "scan" ? "Ищем игру…" : "Найти автоматически"}</b><small>Проверить известные папки</small></span></button>
              </div>
              <div className="manual-path-panel"><label htmlFor="game-folder-path">Или укажите путь</label><div className="manual-path"><input id="game-folder-path" ref={manualPathRef} value={manualPath} title={manualPath || undefined} disabled={operation !== null} onChange={(event) => changeManualPath(event.target.value)} placeholder="Путь к папке с игрой" /><button className="button secondary" type="button" disabled={operation !== null || !manualPath.trim()} onClick={() => void verify(manualPath)}>{operation === "verify" ? "Проверяем…" : "Проверить"}</button></div></div>
              <div className={`install-status-slot${verified ? " is-verified" : folderStatus ? " has-message" : ""}`} role="status" aria-live="polite" title={folderStatus || verified?.path || undefined}>{verified ? <><Check size={15} /><span><b>Папка подтверждена</b><small>{verified.version} · {translationSelection?.release ? `перевод ${translationSelection.release.translation_version}` : "перевод для этой версии недоступен"}</small></span></> : folderStatus ? <><ShieldCheck size={15} /><span>{folderStatus}</span></> : <><span className="install-status-dot" /><span>{game.installedVersions.length ? `Ранее проверялись версии: ${game.installedVersions.join(", ")}` : "Поддерживаемые версии определяются автоматически"}</span></>}</div>
            </>}
          </section>}
          {currentPage === "candidates" && <section className="modal-page candidates-page" aria-labelledby="candidates-page-title">
            <div className="modal-page-heading"><div className="modal-page-heading-copy"><h3 id="candidates-page-title" ref={pageHeadingRef} tabIndex={-1}>{candidates.length ? `Найдено папок: ${candidates.length}` : "Папки не найдены"}</h3><p>{candidates.length ? "Выберите подходящую папку для проверки." : folderStatus || "Попробуйте выбрать папку вручную."}</p></div><button className="icon-button candidate-rescan" type="button" aria-label="Повторить поиск" disabled={operation !== null} onClick={() => void scan()}><Search size={16} /></button></div>
            {candidates.length ? <><div className="candidate-list">{visibleCandidates.map((candidate) => <button className="candidate-select-row" key={candidate.path} type="button" title={candidate.path} onClick={() => { setCandidateToReview(candidate); navigateTo("candidate-review"); }}><span className="candidate-select-icon"><FolderOpen size={16} /></span><span className="candidate-select-copy"><b>{candidate.label}</b><small>{candidate.path}</small></span><span className="candidate-select-version">{candidate.detected_version ?? "Версия ?"}</span><ChevronDown className="candidate-select-chevron" size={16} /></button>)}</div>{candidatePageCount > 1 && <div className="page-pagination"><button className="button secondary" type="button" disabled={candidatePage === 0} onClick={() => setCandidatePage((page) => Math.max(0, page - 1))}>Назад</button><span>{candidatePage + 1} / {candidatePageCount}</span><button className="button secondary" type="button" disabled={candidatePage + 1 >= candidatePageCount} onClick={() => setCandidatePage((page) => Math.min(candidatePageCount - 1, page + 1))}>Дальше</button></div>}</> : <div className="page-empty-state"><Search size={23} /><b>Автопоиск не нашёл папку этой игры</b><span>Укажите путь вручную или выберите папку в проводнике.</span><button className="button primary" type="button" onClick={() => navigateTo("install")}>Выбрать папку</button></div>}
          </section>}
          {currentPage === "candidate-review" && candidateToReview && <section className="modal-page candidate-review-page" aria-labelledby="candidate-review-title">
            <div className="modal-page-heading"><div className="modal-page-heading-copy"><h3 id="candidate-review-title" ref={pageHeadingRef} tabIndex={-1}>{verified?.path === candidateToReview.path ? "Папка подтверждена" : "Проверьте найденную папку"}</h3></div></div>
            <div className="candidate-review-details"><span className="candidate-select-icon"><FolderOpen size={18} /></span><div><small>Путь к игре</small><code title={candidateToReview.path}>{candidateToReview.path}</code></div></div>
            <div className="candidate-review-meta"><span>Версия <b>{candidateToReview.detected_version ?? "Не определена"}</b></span><span>Точность <b>{confidenceLabels[candidateToReview.confidence]}</b></span></div>
            {folderStatus && <p className="modal-status candidate-review-status" role="status" title={folderStatus}>{folderStatus}</p>}
            {verified?.path === candidateToReview.path && translationSelection?.release && <div className="install-status-slot is-verified" role="status"><Check size={15} /><span><b>Перевод готов</b><small>{translationSelection.release.translation_version}</small></span></div>}
            <div className="candidate-review-actions">{verified?.path === candidateToReview.path ? <button className="button primary" type="button" onClick={() => selectTab("overview")}>К карточке игры</button> : <button className="button primary" type="button" disabled={operation !== null} onClick={() => { changeManualPath(candidateToReview.path); void verify(candidateToReview.path, candidateToReview.detected_version ?? undefined); }}>{operation === "verify" ? "Проверяем…" : "Использовать эту папку"}</button>}</div>
          </section>}
        </div>
      </div>}
    </section>
  </div>;
}

function LoginView({ onLogin, onBrowseCatalog, loaderUpdate, onUpdateClick }: { onLogin: (user: AuthenticatedUser) => void; onBrowseCatalog: () => void; loaderUpdate: LoaderUpdateManifest | null; onUpdateClick: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setStatus("");
    try {
      const fingerprint = await getDeviceFingerprint();
      const deviceName = await getDeviceName();
      const result = await login({ email, password, deviceName, deviceFingerprint: fingerprint });
      onLogin(result.user);
    } catch (error) {
      setStatus(localizedError(error, "Проверьте электронную почту и пароль."));
    } finally {
      setBusy(false);
    }
  };

  return <main className="login-shell login-surface">
    <section className="login-intro">
      <div className="brand-lockup login-brand"><span className="brand-wordmark"><span className="brand-name">Luma<em>TL</em></span><small>БИБЛИОТЕКА ИГРОВЫХ ПЕРЕВОДОВ</small></span></div>
      <div className="login-copy">
        <h1>Перевод подключается<br /><em>при запуске игры.</em></h1>
        <p>Выберите игру из каталога. Лаунчер проверит её версию и подключит совместимый перевод во время запуска.</p>
        <article className="login-feature" aria-label="Пример игры из каталога">
          <img src="/assets/the-fixer-main-menu.webp" alt="" />
          <span className="login-feature-copy"><small>Игра в каталоге</small><b>The Fixer</b><span>Визуальная новелла · перевод доступен</span></span>
        </article>
      </div>
    </section>
    <form className="login-card" onSubmit={submit}>
      <div className="login-card-head"><h2>Войти в аккаунт</h2><p>После входа откроется ваша игровая библиотека.</p></div>
      <label>Электронная почта<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="почта@example.ru" autoComplete="email" /></label>
      <label>Пароль<input type="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Введите пароль" autoComplete="current-password" /></label>
      {status && <p className="login-status" role="alert">{status}</p>}
      <button className="button primary full" type="submit" disabled={busy}>{busy ? "Проверяем устройство…" : "Войти"}</button>
      <small className="login-note">Устройство будет связано с вашим аккаунтом для запуска игр.</small>
      <button className="text-button login-browse" type="button" onClick={onBrowseCatalog}>Сначала посмотреть каталог</button>
      {loaderUpdate && <button className="login-update-action" type="button" onClick={onUpdateClick}><Download size={15} />Установить обновление {loaderUpdate.version}</button>}
    </form>
  </main>;
}

function Profile({ account, profileAvatarId, profileAvatarNotice, onProfileAvatarChange, accountLoadStatus, accountLoadError, cabinet, cabinetLoadStatus, cabinetLoadError, onRetry, recentLaunches, revokingDeviceId, deviceActionMessage, deviceActionError, onRevokeDevice }: { account: AuthenticatedUser | null; profileAvatarId: ProfileAvatarId | null; profileAvatarNotice: string; onProfileAvatarChange: (avatarId: ProfileAvatarId | null) => Promise<boolean>; accountLoadStatus: "loading" | "ready" | "error"; accountLoadError: string; cabinet: LauncherAccountCabinet | null; cabinetLoadStatus: "loading" | "ready" | "error"; cabinetLoadError: string; onRetry: () => void; recentLaunches: RecentLaunch[]; revokingDeviceId: string | null; deviceActionMessage: string; deviceActionError: boolean; onRevokeDevice: (deviceId: string) => void }) {
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const avatarBackButtonRef = useRef<HTMLButtonElement>(null);
  const name = account?.email.split("@")[0] ?? "Игрок";
  const tier = accountLoadStatus === "ready" ? account?.subscription_tier ?? null : null;
  const currentDeviceId = localStorage.getItem("lumatl.device_id");
  const activeDevices = cabinet?.devices.filter((device) => device.status === "active") ?? [];
  useEffect(() => {
    if (!avatarEditorOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setAvatarEditorOpen(false); };
    document.addEventListener("keydown", onKeyDown);
    requestAnimationFrame(() => avatarBackButtonRef.current?.focus());
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [avatarEditorOpen]);
  const saveAvatar = async (avatarId: ProfileAvatarId | null) => {
    setAvatarSaving(true);
    try {
      if (await onProfileAvatarChange(avatarId)) setAvatarEditorOpen(false);
    } finally {
      setAvatarSaving(false);
    }
  };
  return <section className="profile-view profile-dashboard">
    <article className="profile-card account-summary">
      <div className="profile-hero"><ProfileAvatarMark avatarId={profileAvatarId} fallback={name.slice(0, 1).toUpperCase()} className="profile-avatar-large" iconSize={30} /><div className="profile-identity"><div className="profile-name">{name}</div><div className="profile-email">{account?.email ?? (accountLoadStatus === "loading" ? "Загружаем профиль…" : "Профиль недоступен")}</div><span className={`profile-badge${tier ? ` tier-${tier}` : ""}`}>{tier?.toUpperCase() ?? (accountLoadStatus === "loading" ? "ПРОВЕРЯЕМ ДОСТУП" : "ДОСТУП НЕ ПРОВЕРЕН")}{account ? ` · ${account.subscription_status === "active" ? "АКТИВЕН" : "АККАУНТ"}` : ""}</span><div className="profile-avatar-controls"><span className="profile-avatar-current"><small>АВАТАР</small>{profileAvatarPresets.find((preset) => preset.id === profileAvatarId)?.label ?? "Буква имени"}</span><button className="profile-avatar-action" type="button" disabled={!account?.id || accountLoadStatus !== "ready"} aria-haspopup="dialog" onClick={() => setAvatarEditorOpen(true)}><Pencil size={14} />Изменить аватар</button></div></div></div>
      {profileAvatarNotice && <p className="profile-avatar-status" role="status" aria-live="polite">{profileAvatarNotice}</p>}
      <div className="profile-stats"><div className="profile-stat"><b>{recentLaunches.length}</b><small>{formatRussianCountNoun(recentLaunches.length, "запуск на этом устройстве", "запуска на этом устройстве", "запусков на этом устройстве")}</small></div><div className="profile-stat"><b>{cabinet ? cabinet.catalog.length : cabinetLoadStatus === "loading" ? "…" : "—"}</b><small>{cabinet ? formatRussianCountNoun(cabinet.catalog.length, "игра в каталоге", "игры в каталоге", "игр в каталоге") : "Каталог аккаунта"}</small></div><div className="profile-stat"><b>{cabinet ? activeDevices.length : cabinetLoadStatus === "loading" ? "…" : "—"}</b><small>{cabinet ? formatRussianCountNoun(activeDevices.length, "активная сессия", "активные сессии", "активных сессий") : "Активные сессии"}</small></div></div>
      {account && !account.email_verified && <div className="profile-row profile-email-unverified"><span>Электронная почта</span><b>Не подтверждена</b></div>}
      {accountLoadStatus === "error" && <div className="profile-load-error" role="alert"><span>{accountLoadError}</span><button className="text-button" type="button" onClick={onRetry}>Повторить</button></div>}
    </article>
    <article className="profile-card sessions-card"><div className="panel-head"><div><p className="profile-section-title">Безопасность</p><h2>Активные сессии</h2></div><span className="result-count">{cabinet ? activeDevices.length : "—"}</span></div><div className="profile-list" aria-busy={cabinetLoadStatus === "loading"}>{cabinetLoadStatus === "loading" ? <div className="empty-inline" role="status"><Monitor size={17} />Загружаем активные сессии…</div> : cabinetLoadStatus === "error" ? <div className="profile-load-error" role="alert"><span>{cabinetLoadError}</span><button className="text-button" type="button" onClick={onRetry}>Повторить</button></div> : activeDevices.length ? activeDevices.map((device) => <div className="profile-session" key={device.id}><span className="session-device"><Monitor size={15} /></span><span><b>{device.name}</b><small>{device.id === currentDeviceId ? "Это устройство · текущая сессия" : `Последняя активность · ${formatDate(device.last_seen_at)}`}</small></span>{device.id === currentDeviceId ? <span className="session-current">ТЕКУЩАЯ</span> : <button className="text-button danger" type="button" disabled={revokingDeviceId === device.id} onClick={() => onRevokeDevice(device.id)}>{revokingDeviceId === device.id ? "Завершаем…" : "Завершить"}</button>}</div>) : <div className="empty-inline"><Monitor size={17} />Активных сессий нет.</div>}</div>{deviceActionMessage && <p className={deviceActionError ? "profile-action-message is-error" : "profile-action-message"} role={deviceActionError ? "alert" : "status"}>{deviceActionMessage}</p>}</article>
    <article className="profile-card launches-card"><div className="panel-head"><div><p className="profile-section-title">История запусков</p><h2>Недавно запущенные</h2></div><History size={17} /></div>{recentLaunches.length ? <div className="profile-list">{recentLaunches.slice(0, 5).map((launch) => <div className="profile-launch" key={`${launch.game_id}-${launch.version}`}><img src={gameCover(launch.game_id) ?? "/assets/aurora-letters.svg"} alt="" /><span><b>{launch.title}</b><small>Версия перевода {launch.version}</small></span><time dateTime={launch.launched_at}>{formatDate(launch.launched_at)}</time></div>)}</div> : <div className="empty-inline"><Clock3 size={17} />История появится после первого запуска игры.</div>}</article>
    <article className="profile-card installations-card"><div className="panel-head"><div><p className="profile-section-title">Это устройство</p><h2>Проверенные игры</h2></div><Link2 size={17} /></div>{cabinetLoadStatus === "loading" ? <div className="empty-inline" role="status"><Link2 size={17} />Загружаем установки…</div> : cabinetLoadStatus === "error" ? <div className="empty-inline" role="alert"><Link2 size={17} />Список установок пока недоступен.</div> : cabinet?.installations.length ? <div className="profile-list">{cabinet.installations.map((installation) => <div className="profile-row" key={installation.id}><span>{installation.game} · версия {installation.version}</span><b>{installationStatusLabels[installation.status] ?? "Статус не определён"}</b></div>)}</div> : <div className="empty-inline"><Link2 size={17} />Здесь появятся игры после проверки папки.</div>}</article>
    {avatarEditorOpen && <div className="avatar-editor-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAvatarEditorOpen(false); }}><section className="avatar-editor-panel" role="dialog" aria-modal="true" aria-labelledby="avatar-editor-title" aria-describedby="avatar-editor-description"><header className="avatar-editor-header"><button ref={avatarBackButtonRef} className="avatar-editor-back" type="button" onClick={() => setAvatarEditorOpen(false)}><ArrowLeft size={16} />Назад в профиль</button><span className="avatar-editor-path">ПРОФИЛЬ <i /> АВАТАР</span><h2 id="avatar-editor-title">Выберите образ</h2><p id="avatar-editor-description">Настройте знак, который будет сопровождать ваш профиль на устройствах.</p></header><div className="avatar-editor-current"><ProfileAvatarMark avatarId={profileAvatarId} fallback={name.slice(0, 1).toUpperCase()} className="profile-avatar-large" iconSize={24} /><span><small>Сейчас выбран</small><b>{profileAvatarPresets.find((preset) => preset.id === profileAvatarId)?.label ?? "Буква имени"}</b></span><span className="avatar-editor-count">20 вариантов</span></div><ProfileAvatarChoices selected={profileAvatarId} onSelect={(avatarId) => { void saveAvatar(avatarId); }} disabled={!account?.id || accountLoadStatus !== "ready" || avatarSaving} />{profileAvatarNotice && <p className="profile-avatar-status" role="status" aria-live="polite">{profileAvatarNotice}</p>}<footer className="avatar-editor-footer"><p>Аватар синхронизируется с профилем и будет виден после входа на другом устройстве.</p><button className="avatar-reset-button" type="button" disabled={!profileAvatarId || !account?.id || avatarSaving} onClick={() => { void saveAvatar(null); }}>{avatarSaving ? "Сохраняем…" : "Сбросить аватар"}</button></footer></section></div>}
  </section>;
}

function TeamView({ account }: { account: AuthenticatedUser | null }) {
  const roles = account?.roles.filter((role) => role !== "customer") ?? [];
  return <section className="profile-view team-view">
    <h1>Назначенные роли</h1>
    <p className="heading-copy">Роли аккаунта определяют доступ к рабочим функциям платформы.</p>
    <article className="profile-card role-card"><p className="profile-section-title">Роли аккаунта</p><div className="role-list">{roles.map((role) => <span className="role-chip" key={role}>{roleLabels[role] ?? role}</span>)}</div></article>
  </section>;
}
function SettingsView({ minimizeLauncherToTray, onMinimizeLauncherToTrayChange, autoInstallUpdates, onAutoInstallUpdatesChange }: { minimizeLauncherToTray: boolean; onMinimizeLauncherToTrayChange: (enabled: boolean) => void; autoInstallUpdates: boolean; onAutoInstallUpdatesChange: (enabled: boolean) => void }) {
  return <section className="profile-view settings-view">
    <h1>Настройки Лаунчера</h1>
    <p className="heading-copy">Управляйте поведением Лаунчера на этом устройстве.</p>
    <div className="settings-list">
      <div><span><b>Проверять игру перед запуском</b><small>Лаунчер проверит выбранную игру и версию перевода.</small></span><span className="setting-state">Всегда</span></div>
      <div><span><b>Автоматически устанавливать обновления</b><small>Если включено, проверенная версия установится при следующем запуске. Если выключено — появится кнопка обновления.</small></span><button className={autoInstallUpdates ? "toggle on" : "toggle"} aria-pressed={autoInstallUpdates} aria-label="Автоматически устанавливать обновления" onClick={() => onAutoInstallUpdatesChange(!autoInstallUpdates)}><i /></button></div>
      <div><span><b>Сворачивать Лаунчер в трей при запуске игры</b><small>После запуска игры окно Лаунчера скроется и останется доступно из системного трея.</small></span><button className={minimizeLauncherToTray ? "toggle on" : "toggle"} aria-pressed={minimizeLauncherToTray} aria-label="Сворачивать Лаунчер в трей при запуске игры" onClick={() => onMinimizeLauncherToTrayChange(!minimizeLauncherToTray)}><i /></button></div>
      <div><span><b>Язык интерфейса</b><small>Язык подписей и сообщений Лаунчера.</small></span><span className="setting-state">Русский</span></div>
    </div>
  </section>;
}
