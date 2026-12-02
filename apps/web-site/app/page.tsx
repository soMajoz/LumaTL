"use client";

import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Check,
  CircleUserRound,
  Mail,
  ShieldCheck,
  X,
  KeyRound,
  LoaderCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Brand } from "../components/Brand";
import { getBrowserDeviceName } from "../lib/device-thumbnail";

type FormMode = "login" | "register" | "forgot" | "reset" | "verify";
type User = { id: string; email: string; email_verified: boolean; roles?: string[] };
type PublicCatalogGame = {
  id: string;
  title: string;
  author?: string;
  description?: string;
  slug?: string;
  engine?: string;
  genres?: string[];
  cover_url?: string;
  artwork?: {
    assets?: Record<string, { path?: string; sha256?: string } | undefined>;
    placements?: Record<string, { asset?: string; x?: number; y?: number } | undefined>;
  };
  content_label?: string;
  official_url?: string;
  translation_version?: string;
  status?: string;
  latest_release?: { game_version?: string; translation_version: string; tier: string };
  subscription_tier: string;
};

const tierNames: Record<string, string> = { free: "FREE", vip: "VIP", premium: "PREMIUM" };
const ageConfirmationStorageKey = "lumatl.age-confirmation.v1";
const catalogPageSize = 6;

function requiresAgeConfirmation(game: Pick<PublicCatalogGame, "content_label">): boolean {
  return /18\+|взросл|adult/i.test(game.content_label ?? "");
}

function releaseAccessDescription(tier: string): string {
  return tier === "free" ? "Бесплатно · через Лаунчер" : `${tierNames[tier] ?? tier.toUpperCase()} · через Лаунчер`;
}

function gameCountLabel(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const noun = lastTwo >= 11 && lastTwo <= 14 ? "игр" : last === 1 ? "игра" : last >= 2 && last <= 4 ? "игры" : "игр";
  return `${count} ${noun}`;
}

function safeCoverUrl(value?: string): string | null {
  const candidate = value?.trim();
  if (!candidate) return null;
  if (candidate.startsWith("/") && !candidate.startsWith("//")) return candidate;
  try {
    return new URL(candidate).protocol === "https:" ? candidate : null;
  } catch {
    return null;
  }
}

function browserDeviceName(): string {
  return getBrowserDeviceName(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);
}

function GameCover({ game, compact = false, blurred = false }: { game: PublicCatalogGame; compact?: boolean; blurred?: boolean }) {
  const placementName = compact ? "portrait" : "website";
  const placement = game.artwork?.placements?.[placementName];
  const asset = placement?.asset ? game.artwork?.assets?.[placement.asset] : undefined;
  const artworkUrl = placement?.asset && asset?.sha256
    ? `/api/game-artwork/${encodeURIComponent(game.id)}/${encodeURIComponent(placement.asset)}?v=${encodeURIComponent(asset.sha256)}`
    : null;
  const objectPosition = placement ? `${placement.x ?? 50}% ${placement.y ?? 50}%` : undefined;
  const imageUrl = artworkUrl ?? safeCoverUrl(game.cover_url);
  if (imageUrl) return <img className={blurred ? "cover-age-blurred" : undefined} src={imageUrl} style={objectPosition ? { objectPosition } : undefined} alt={blurred ? `Изображение 18+ игры ${game.title}, скрыто до подтверждения возраста` : game.id === "game-the-fixer" ? "Главное меню The Fixer с тремя персонажами" : `Обложка игры ${game.title}`} />;

  return (
    <div className={`cover-editorial ${compact ? "compact" : ""} ${blurred ? "cover-age-blurred" : ""}`} role="img" aria-label={blurred ? `Изображение 18+ игры ${game.title}, скрыто до подтверждения возраста` : `Иллюстрация игры ${game.title}`}>
      <span className="cover-serial">LUMATL / PROJECT FILE 001</span>
      <span className="cover-mark" aria-hidden="true">LT</span>
      <span className="cover-divider" aria-hidden="true" />
      <strong>{game.title}</strong>
      <span className="cover-caption">RUSSIAN LOCALIZATION</span>
    </div>
  );
}

async function api<T>(url: string, method: "POST" | "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    cache: "no-store",
    credentials: "same-origin",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((payload as { error?: string }).error ?? "account_service_unavailable");
  return payload as T;
}

function readableError(code: string): string {
  const messages: Record<string, string> = {
    invalid_credentials: "Проверьте адрес почты и пароль. Для входа сначала подтвердите почту.",
    email_delivery_unavailable: "Регистрация временно недоступна. Попробуйте немного позже.",
    account_service_unavailable: "Сервис временно недоступен. Попробуйте позже.",
    origin_not_allowed: "Запрос отклонён. Обновите страницу и повторите попытку.",
    valid_email_and_password_minimum_12_characters_required: "Укажите корректный email и пароль не короче 12 символов.",
    valid_token_and_password_minimum_12_characters_required: "Ссылка недействительна или пароль короче 12 символов.",
    invalid_or_expired_verification_token: "Ссылка подтверждения недействительна или срок её действия истёк.",
    invalid_or_expired_reset_token: "Ссылка сброса недействительна или срок её действия истёк.",
  };
  if (/failed to fetch|networkerror|load failed/i.test(code)) {
    return "Не удалось связаться с сервисом. Проверьте соединение и повторите попытку.";
  }
  return messages[code] ?? "Не удалось выполнить запрос. Проверьте соединение и попробуйте позже.";
}

function passwordIsStrong(password: string): boolean {
  return password.length >= 12 && password.length <= 1024;
}

function LauncherPreview({ game, catalogStatus, ageConfirmed }: { game?: PublicCatalogGame; catalogStatus: "loading" | "ready" | "error"; ageConfirmed: boolean }) {
  return (
    <div className="launcher-shell" aria-label="Предпросмотр Лаунчера LumaTL">
      <div className="launcher-window">
        <div className="window-bar">
          <i className="window-dot" />
          <i className="window-dot" />
          <i className="window-dot" />
          <span className="window-title">LumaTL / Библиотека</span>
        </div>
        <div className="launcher-body">
          <aside className="launcher-sidebar">
            <div className="launcher-brand">Luma<span>TL</span></div>
            <div className="launcher-nav" role="navigation" aria-label="Навигация Лаунчера">
              <button className="active" type="button">Библиотека</button>
              <button type="button">Обновления</button>
              <button type="button">Профиль</button>
            </div>
            <div className="sidebar-footer">
              <span className="profile-avatar">LT</span>
              <span><b>Профиль</b><small>Аккаунт LumaTL</small></span>
            </div>
          </aside>
          <div className="launcher-content">
            <div className="launcher-content-head">
              <div><span className="feature-meta">КАТАЛОГ ИГР</span><h3>{game ? "Доступный проект" : "Каталог LumaTL"}</h3></div>
            </div>
            {game ? (
              <div className="launcher-feature">
                <div className="cover-mini"><GameCover game={game} compact blurred={requiresAgeConfirmation(game) && !ageConfirmed} /></div>
                <div><span className="feature-meta">{game.engine ? `${game.engine} · ` : ""}{game.latest_release ? `Игра ${game.latest_release.game_version ?? "совместимая"}` : (tierNames[game.subscription_tier] ?? game.subscription_tier)}</span><h4>{game.title}</h4><p>{game.latest_release ? `Русский перевод · версия ${game.latest_release.translation_version}` : "Игра в каталоге LumaTL"}</p></div>
                <a className="launch-button" href="#catalog">Открыть</a>
              </div>
            ) : (
              <div className="launcher-preview-empty" role="status">
                {catalogStatus === "loading" ? "Загружаем список проектов…" : catalogStatus === "error" ? "Каталог временно недоступен." : "Пока нет опубликованных проектов."}
              </div>
            )}
            {game && <p className="launcher-preview-note">Новые проекты появятся здесь после публикации.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [token, setToken] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [catalogPreview, setCatalogPreview] = useState<PublicCatalogGame[]>([]);
  const [catalogStatus, setCatalogStatus] = useState<"loading" | "ready" | "error">("loading");
  const [catalogRetryKey, setCatalogRetryKey] = useState(0);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [genreFilter, setGenreFilter] = useState("Все");
  const [catalogPage, setCatalogPage] = useState(1);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [ageDialogGame, setAgeDialogGame] = useState<PublicCatalogGame | null>(null);
  const accountDialogRef = useRef<HTMLElement>(null);
  const ageDialogRef = useRef<HTMLElement>(null);
  const ageDialogTriggerRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [processVisible, setProcessVisible] = useState(false);
  const processRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      setAgeConfirmed(window.localStorage.getItem(ageConfirmationStorageKey) === "confirmed");
    } catch {
      setAgeConfirmed(false);
    }
  }, []);

  useEffect(() => {
    const revealProcess = () => {
      const section = processRef.current;
      if (!section) return;
      const bounds = section.getBoundingClientRect();
      const sectionCenter = bounds.top + bounds.height / 2;
      const viewportCenter = window.innerHeight / 2;
      if (Math.abs(sectionCenter - viewportCenter) <= Math.max(window.innerHeight * 0.32, 180)) {
        setProcessVisible(true);
        window.removeEventListener("scroll", revealProcess);
        window.removeEventListener("resize", revealProcess);
      }
    };

    window.addEventListener("scroll", revealProcess, { passive: true });
    window.addEventListener("resize", revealProcess);
    const frame = window.requestAnimationFrame(revealProcess);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", revealProcess);
      window.removeEventListener("resize", revealProcess);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    setCatalogStatus("loading");
    void fetch("/api/catalog", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("catalog_unavailable");
        return await response.json() as { games?: PublicCatalogGame[] };
      })
      .then((data) => {
        if (!Array.isArray(data.games)) throw new Error("catalog_unavailable");
        if (mounted) {
          setCatalogPreview(data.games);
          setCatalogStatus("ready");
        }
      })
      .catch(() => {
        if (mounted) {
          setCatalogPreview([]);
          setCatalogStatus("error");
        }
      });
    return () => { mounted = false; };
  }, [catalogRetryKey]);

  useEffect(() => {
    let mounted = true;
    void fetch("/api/session", { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => response.ok ? await response.json() as { user?: User | null } : null)
      .then((data) => { if (mounted && data?.user) setUser(data.user); })
      .catch(() => undefined);

    const params = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const verificationToken = fragment.get("token") || params.get("token");
    const requestedAuthMode = params.get("auth");
    if (requestedAuthMode === "login" || requestedAuthMode === "register") setFormMode(requestedAuthMode);
    if (fragment.get("action") === "verify-email" && verificationToken) {
      setToken(verificationToken);
      setFormMode("verify");
    } else if (fragment.get("action") === "reset-password" && verificationToken) {
      setToken(verificationToken);
      setFormMode("reset");
    }
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!formMode && !mobileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (formMode) closeForm();
      else setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [formMode, mobileMenuOpen]);

  const openForm = (mode: FormMode) => {
    setFormMode(mode);
    setFormError("");
    setNotice("");
    setPassword("");
    setNewPassword("");
    setToken("");
  };

  const closeForm = () => {
    setFormMode(null);
    setFormBusy(false);
    setFormError("");
    setToken("");
    const url = new URL(window.location.href);
    if (url.pathname !== "/" || url.searchParams.has("auth")) {
      url.searchParams.delete("auth");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  };

  useEffect(() => {
    if (!formMode) {
      returnFocusRef.current?.focus();
      returnFocusRef.current = null;
      return;
    }
    if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
    const dialog = accountDialogRef.current;
    const selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusables = () => [...(dialog?.querySelectorAll<HTMLElement>(selector) ?? [])];
    const frame = window.requestAnimationFrame(() => (focusables()[0] ?? dialog)?.focus());
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trapTab);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", trapTab);
    };
  }, [formMode]);

  useEffect(() => {
    if (!ageDialogGame) return;
    const dialog = ageDialogRef.current;
    const selector = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const focusables = () => [...(dialog?.querySelectorAll<HTMLElement>(selector) ?? [])];
    const frame = window.requestAnimationFrame(() => (focusables()[0] ?? dialog)?.focus());
    const manageDialogKeys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setAgeDialogGame(null);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (!items.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const activeIndex = items.indexOf(document.activeElement as HTMLElement);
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
      ageDialogTriggerRef.current?.focus();
      ageDialogTriggerRef.current = null;
    };
  }, [ageDialogGame]);

  const requestAgeConfirmation = (game: PublicCatalogGame, trigger: HTMLButtonElement) => {
    if (ageConfirmed) return;
    ageDialogTriggerRef.current = trigger;
    setAgeDialogGame(game);
  };

  const confirmAge = () => {
    const confirmedGameId = ageDialogGame?.id;
    try {
      window.localStorage.setItem(ageConfirmationStorageKey, "confirmed");
    } catch {
      // Keep the image unlocked for this visit if persistent storage is unavailable.
    }
    setAgeConfirmed(true);
    setAgeDialogGame(null);
    if (confirmedGameId) {
      window.requestAnimationFrame(() => document.getElementById(`game-title-${confirmedGameId}`)?.focus());
    }
  };

  const submitAccountForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!formMode || formBusy) return;
    setFormBusy(true);
    setFormError("");
    setNotice("");
    try {
      if (formMode === "register") {
        if (!passwordIsStrong(password)) throw new Error("valid_email_and_password_minimum_12_characters_required");
        await api("/api/public/register", "POST", { email: email.trim(), password });
        setNotice("Если адрес доступен, мы отправили письмо со ссылкой подтверждения. Ссылка действует 24 часа.");
      } else if (formMode === "login") {
        if (!password) throw new Error("invalid_credentials");
        const storedFingerprint = window.localStorage.getItem("lumatl.web_device");
        const deviceFingerprint = storedFingerprint || crypto.randomUUID();
        if (!storedFingerprint) window.localStorage.setItem("lumatl.web_device", deviceFingerprint);
        const result = await api<{ user: User }>("/api/session", "POST", {
          email: email.trim(),
          password,
          device_name: browserDeviceName(),
          device_fingerprint: deviceFingerprint,
        });
        setUser(result.user);
        window.location.assign("/cabinet");
        return;
      } else if (formMode === "forgot") {
        await api("/api/public/password-reset-request", "POST", { email: email.trim() });
        setNotice("Если адрес зарегистрирован и подтверждён, мы отправили письмо для сброса пароля.");
      } else if (formMode === "verify") {
        await api("/api/public/verify-email", "POST", { token });
        setFormMode("login");
        setNotice("Почта подтверждена. Теперь войдите в личный кабинет.");
        window.history.replaceState(null, "", "/");
      } else if (formMode === "reset") {
        if (!passwordIsStrong(newPassword)) throw new Error("valid_token_and_password_minimum_12_characters_required");
        await api("/api/public/password-reset-confirm", "POST", { token, password: newPassword });
        setFormMode("login");
        setNotice("Пароль обновлён. Войдите с новым паролем.");
        window.history.replaceState(null, "", "/");
      }
    } catch (error) {
      setFormError(error instanceof Error ? readableError(error.message) : "Не удалось выполнить запрос.");
    } finally {
      setFormBusy(false);
    }
  };

  const logout = async () => {
    await fetch("/api/session", { method: "DELETE", headers: { origin: window.location.origin }, credentials: "same-origin" });
    setUser(null);
    setNotice("Вы вышли из личного кабинета.");
  };

  const visibleCatalog = useMemo(() => {
    const query = catalogQuery.trim().toLowerCase();
    return catalogPreview.filter((game) => {
      const haystack = `${game.title} ${game.author ?? ""} ${game.description ?? ""}`.toLowerCase();
      const matchesQuery = !query || haystack.includes(query);
      const matchesGenre = genreFilter === "Все" || (game.genres ?? []).includes(genreFilter);
      return matchesQuery && matchesGenre;
    });
  }, [catalogPreview, catalogQuery, genreFilter]);

  const catalogGenres = useMemo(() => [...new Set(catalogPreview.flatMap((game) => game.genres ?? []))], [catalogPreview]);
  const catalogPageCount = Math.max(1, Math.ceil(visibleCatalog.length / catalogPageSize));
  const currentCatalogPage = Math.min(catalogPage, catalogPageCount);
  const pageStart = (currentCatalogPage - 1) * catalogPageSize;
  const pageCatalog = visibleCatalog.slice(pageStart, pageStart + catalogPageSize);
  const pageFirstResult = visibleCatalog.length ? pageStart + 1 : 0;
  const pageLastResult = Math.min(pageStart + catalogPageSize, visibleCatalog.length);
  const changeCatalogPage = (page: number) => {
    setCatalogPage(Math.max(1, Math.min(page, catalogPageCount)));
    document.getElementById("catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <main className="product-page">
      <header className="topbar">
        <Brand href="#top" ariaLabel="LumaTL — на главную" />
        <button className="menu" type="button" aria-expanded={mobileMenuOpen} aria-controls="site-nav" aria-label={mobileMenuOpen ? "Закрыть меню" : "Открыть меню"} onClick={() => setMobileMenuOpen((open) => !open)}>{mobileMenuOpen ? "×" : "☰"}</button>
        <nav id="site-nav" className={mobileMenuOpen ? "nav open" : "nav"}>
          <a href="#how" onClick={() => setMobileMenuOpen(false)}>Как это работает</a>
          <a href="#catalog" onClick={() => setMobileMenuOpen(false)}>Каталог</a>
        </nav>
        <div className="actions">
          {user ? (
            <>
              <a className="quiet auth-only" href="/cabinet">Личный кабинет</a>
              <button className="button coral auth-only" type="button" onClick={() => void logout()}>Выйти</button>
            </>
          ) : (
            <>
              <button className="quiet auth-guest" type="button" onClick={() => openForm("login")}>Войти</button>
              <button className="button coral auth-guest" type="button" onClick={() => openForm("register")}>Создать аккаунт <ArrowUpRight size={14} /></button>
            </>
          )}
        </div>
      </header>

      {notice && !formMode && <div className="site-notice" role="status"><Check size={16} />{notice}<button aria-label="Закрыть уведомление" type="button" onClick={() => setNotice("")}><X size={14} /></button></div>}

      <section className="hero" id="top">
        <div className="hero-copy">
          <p className="eyebrow">ПРОГРАММА ДЛЯ ВАШИХ ИГР И ИСТОРИЙ</p>
          <h1>LumaTL — понятный язык для <em>ваших историй.</em></h1>
          <p>Каталог LumaTL собирает игры, для которых готовятся русские локализации. Сейчас здесь — The Fixer. Выберите проект, а Лаунчер поможет подключить перевод к установленной версии.</p>
          <div className="hero-actions"><div className="hero-primary-actions"><a className="button coral" href="#how">Посмотреть как работает <ArrowRight size={15} /></a><a className="button outline" href="#catalog">Открыть каталог</a></div><a className="download-link" href="/downloads/LumaTL-Loader-0.8.0-x64-setup.exe" download><ArrowDownToLine size={15} />Скачать Лаунчер для Windows</a></div>
          <div className="hero-proof"><b>Каталог историй</b><i /><b>Русский перевод</b><i /><b>Один Лаунчер</b></div>
        </div>
        <LauncherPreview game={catalogPreview[0]} catalogStatus={catalogStatus} ageConfirmed={ageConfirmed} />
      </section>

      <section className={`section process-stage ${processVisible ? "process-revealed" : ""}`} id="how" ref={processRef}>
        <div className="section-head"><div><p className="eyebrow">ЧТО ПРОИСХОДИТ ПРИ ЗАПУСКЕ</p><h2>Немагия. <em>Понятный процесс.</em></h2></div><p>Показываем путь пользователя простыми шагами — без лишних технических терминов.</p></div>
        <div className="process-console" aria-label="Этапы подготовки перевода к запуску">
          <div className="console-top"><span /><span /><span /><small>LumaTL / подготовка запуска</small></div>
          <div className="console-lines" aria-live="polite">
            <p><i>$</i> Проверяем файлы игры... <b>ГОТОВО</b></p>
            <p><i>$</i> Подготавливаем русский перевод... <b>ГОТОВО</b></p>
            <p><i>$</i> Открываем Лаунчер... <b>ГОТОВО</b></p>
            <p><i>$</i> Можно начинать... <b>ГОТОВО</b></p>
          </div>
        </div>
        <ol className="flow" aria-label="Подключение перевода по шагам">
          <li className="flow-card"><span className="flow-icon">01</span><div><h3>Выберите игру</h3><p>Откройте карточку игры в каталоге.</p></div></li>
          <li className="flow-card"><span className="flow-icon">02</span><div><h3>Укажите папку</h3><p>Выберите установленную игру или найдите её автоматически.</p></div></li>
          <li className="flow-card"><span className="flow-icon">03</span><div><h3>Проверьте версию</h3><p>Лаунчер сопоставит игру и доступный перевод.</p></div></li>
          <li className="flow-card"><span className="flow-icon">04</span><div><h3>Запустите игру</h3><p>Перевод подключится на время запуска.</p></div></li>
        </ol>
      </section>

      <section className="section" id="catalog">
        <div className="section-head"><div><p className="eyebrow">КАТАЛОГ ИГР</p><h2>Проекты<br />в каталоге LumaTL.</h2></div><div className="catalog-summary"><p>{catalogStatus === "loading" ? "Загружаем опубликованные проекты." : catalogStatus === "error" ? "Сервис каталога временно недоступен." : catalogPreview.length === 1 ? `Сейчас в каталоге — ${catalogPreview[0].title}. Новые проекты добавляются после публикации.` : `В каталоге ${gameCountLabel(catalogPreview.length)}. Список обновляется по мере публикации переводов.`}</p><small>Просмотр доступен без регистрации. Доступ к переводам проверяется отдельно.</small></div></div>
        <div className="catalog-tools">
          <input id="catalog-search" name="q" className="catalog-search" type="search" value={catalogQuery} onChange={(event) => { setCatalogQuery(event.target.value); setCatalogPage(1); }} placeholder="Поиск по названию" aria-label="Поиск по названию" />
          {["Все", ...catalogGenres].map((genre) => <button className={`genre-filter ${genreFilter === genre ? "active" : ""}`} type="button" key={genre} onClick={() => { setGenreFilter(genre); setCatalogPage(1); }}>{genre}</button>)}
        </div>
        <div className="novels" role="region" aria-label="Карточки игр">
          {catalogStatus === "ready" && pageCatalog.map((game) => <article className="novel-card" key={game.id}>
            <div className="novel-art">
              {requiresAgeConfirmation(game) && !ageConfirmed ? (
                <button className="age-cover-trigger" type="button" aria-haspopup="dialog" aria-label={`Подтвердить возраст 18+ и показать обложку ${game.title}`} onClick={(event) => requestAgeConfirmation(game, event.currentTarget)}>
                  <GameCover game={game} blurred />
                  <span className="age-cover-message"><b>18+</b><span>Нажмите, чтобы подтвердить возраст</span></span>
                </button>
              ) : <GameCover game={game} />}
            </div>
            <div className="novel-info">
              <div className="cover-labels">
                <span className="cover-badge">{game.latest_release ? "ДОСТУПЕН В ЛАУНЧЕРЕ" : "ПЕРЕВОД ПОКА НЕДОСТУПЕН"}</span>
                {game.content_label && <span className="maturity-badge">{game.content_label}</span>}
              </div>
              <div className="card-copy">
                <div className="card-kicker"><span>{game.genres?.[0] ?? "Игра"}</span>{game.engine && <span>{game.engine.toUpperCase()}</span>}</div>
                <h3 id={`game-title-${game.id}`} tabIndex={-1}>{game.title}</h3>
                <p className="novel-description">{game.description || "Описание проекта появится после заполнения карточки."}</p>
                {!!game.genres?.length && <ul className="game-tags" aria-label="Жанры игры">{game.genres.map((genre) => <li key={`${game.id}-${genre}`}>{genre}</li>)}</ul>}
              </div>
              <div className="card-data">
                <div className="release-panel">
                  <div><span className="release-caption">Русский перевод</span><strong>{game.latest_release?.translation_version || game.translation_version || "Пока недоступен"}</strong></div>
                  <div className="release-facts">
                    <span>{game.latest_release?.game_version ? `Игра ${game.latest_release.game_version}` : "Версия игры уточняется"}</span>
                    <span>{game.latest_release ? releaseAccessDescription(game.latest_release.tier) : "Перевод пока недоступен"}</span>
                  </div>
                </div>
                <div className="card-bottom">
                  <span>Автор игры: <b>{game.author || "не указан"}</b></span>
                  {game.official_url && <a href={game.official_url} target="_blank" rel="noreferrer">Страница автора <ArrowUpRight size={14} aria-hidden="true" /></a>}
                </div>
              </div>
            </div>
          </article>)}
        </div>
        {catalogStatus === "ready" && catalogPageCount > 1 && <nav className="catalog-pagination" aria-label="Страницы каталога">
          <button className="page-button" type="button" disabled={currentCatalogPage === 1} onClick={() => changeCatalogPage(currentCatalogPage - 1)}><ChevronLeft size={15} aria-hidden="true" />Назад</button>
          <p aria-live="polite">Страница <b>{currentCatalogPage}</b> из <b>{catalogPageCount}</b><small>Показано {pageFirstResult}–{pageLastResult} из {visibleCatalog.length}</small></p>
          <button className="page-button" type="button" disabled={currentCatalogPage === catalogPageCount} onClick={() => changeCatalogPage(currentCatalogPage + 1)}>Вперёд<ChevronRight size={15} aria-hidden="true" /></button>
        </nav>}
        {catalogStatus !== "ready" && <div className="catalog-empty visible" role="status"><p>{catalogStatus === "loading" ? "Загружаем каталог…" : "Не удалось загрузить каталог."}</p>{catalogStatus === "error" && <button className="page-button catalog-retry" type="button" onClick={() => setCatalogRetryKey((key) => key + 1)}>Повторить загрузку</button>}</div>}
        {catalogStatus === "ready" && !visibleCatalog.length && <p className="catalog-empty visible">{catalogPreview.length ? "Ничего не найдено. Попробуйте изменить поиск." : "Каталог пока пуст. Новые проекты появятся здесь после публикации."}</p>}
      </section>

      <section className="section"><div className="cta"><div><p className="eyebrow">ДЛЯ ВАШЕЙ ИГРЫ</p><h2>Играй на понятном языке.</h2></div><p>Найдите историю в каталоге LumaTL и подключите русский перевод к установленной игре через Лаунчер.</p><button className="button coral" type="button" onClick={() => user ? window.location.assign("/cabinet") : openForm("register")}>{user ? "Открыть кабинет" : "Создать аккаунт"} <ArrowRight size={15} /></button></div></section>

      <footer className="footer"><Brand href="#top" ariaLabel="LumaTL — на главную" compact /><span>© 2026 LumaTL</span></footer>

      {ageDialogGame && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAgeDialogGame(null); }}>
          <section className="age-gate-modal" ref={ageDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="age-gate-title" aria-describedby="age-gate-copy">
            <p className="eyebrow">ВОЗРАСТНОЕ ОГРАНИЧЕНИЕ · 18+</p>
            <h2 id="age-gate-title">Изображение для взрослых</h2>
            <p className="age-gate-copy" id="age-gate-copy">В карточке игры «{ageDialogGame.title}» есть изображение 18+. Подтвердите, что вам исполнилось 18 лет, чтобы показать его.</p>
            <div className="age-gate-actions">
              <button className="button coral" type="button" onClick={confirmAge}>Мне исполнилось 18 лет</button>
              <button className="button outline" type="button" onClick={() => setAgeDialogGame(null)}>Мне нет 18 лет</button>
            </div>
          </section>
        </div>
      )}

      {formMode && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeForm(); }}>
          <section className="account-modal" ref={accountDialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="account-modal-title">
            <button className="modal-close" type="button" aria-label="Закрыть" onClick={closeForm}><X size={17} /></button>
            <p className="eyebrow">{formMode === "register" ? "Новая учётная запись" : formMode === "login" ? "Вход в LumaTL" : formMode === "verify" ? "Подтверждение почты" : formMode === "reset" ? "Новый пароль" : "Восстановление доступа"}</p>
            <h2 id="account-modal-title">{formMode === "register" ? "Создать аккаунт" : formMode === "login" ? "Войти в кабинет" : formMode === "forgot" ? "Сбросить пароль" : formMode === "verify" ? "Подтвердите почту" : "Задайте новый пароль"}</h2>
            <p className="modal-copy">{formMode === "register" ? "После регистрации мы пришлём письмо со ссылкой подтверждения." : formMode === "login" ? "Откройте каталог, сохраните активные сессии и управляйте переводами." : formMode === "forgot" ? "Если аккаунт существует, отправим ссылку на подтверждённую почту." : formMode === "verify" ? "Нажмите кнопку ниже, чтобы подтвердить адрес и открыть доступ." : "Пароль должен содержать не менее 12 символов."}</p>
            {formError && <p className="form-error" role="alert">{readableError(formError)}</p>}
            {notice && <p className="form-success" role="status"><Check size={15} />{notice}</p>}
            <form onSubmit={submitAccountForm} className="account-form">
              {["register", "login", "forgot"].includes(formMode) && <label>Электронная почта<span className="input-wrap"><Mail size={15} /><input id="account-email" name="email" autoFocus autoComplete="email" type="email" placeholder="you@example.com" maxLength={320} required value={email} onChange={(event) => setEmail(event.target.value)} /></span></label>}
              {["register", "login"].includes(formMode) && <label>Пароль<span className="input-wrap"><KeyRound size={15} /><input id="account-password" name="password" autoComplete={formMode === "login" ? "current-password" : "new-password"} type="password" placeholder={formMode === "register" ? "Не менее 12 символов" : "Ваш пароль"} minLength={formMode === "register" ? 12 : 1} maxLength={1024} required value={password} onChange={(event) => setPassword(event.target.value)} /></span></label>}
              {formMode === "reset" && <label>Новый пароль<span className="input-wrap"><KeyRound size={15} /><input id="reset-password" name="newPassword" autoFocus autoComplete="new-password" type="password" placeholder="Не менее 12 символов" minLength={12} maxLength={1024} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></span></label>}
              {formMode === "verify" && <div className="verify-mark"><ShieldCheck size={25} /><span>Ссылка защищена и действует 24 часа.</span></div>}
              <button className="button coral modal-submit" type="submit" disabled={formBusy || (formMode === "verify" && !token)}>{formBusy ? <LoaderCircle className="spin" size={16} /> : null}{formBusy ? "Минуту…" : formMode === "register" ? "Создать аккаунт" : formMode === "login" ? "Войти" : formMode === "forgot" ? "Отправить ссылку" : formMode === "verify" ? "Подтвердить почту" : "Обновить пароль"}{!formBusy && <ArrowRight size={15} />}</button>
            </form>
            <div className="modal-links">
              {formMode === "login" && <><button type="button" onClick={() => openForm("forgot")}>Забыли пароль?</button><span>Нет аккаунта? <button type="button" onClick={() => openForm("register")}>Создать</button></span></>}
              {formMode === "register" && <span>Уже зарегистрированы? <button type="button" onClick={() => openForm("login")}>Войти</button></span>}
              {formMode === "forgot" && <span>Вспомнили пароль? <button type="button" onClick={() => openForm("login")}>Войти</button></span>}
              {["verify", "reset"].includes(formMode) && <button type="button" onClick={() => openForm("login")}>Вернуться ко входу</button>}
            </div>
            <p className="privacy-note"><ShieldCheck size={13} /> Мы используем email только для входа и важных уведомлений аккаунта.</p>
          </section>
        </div>
      )}
    </main>
  );
}
