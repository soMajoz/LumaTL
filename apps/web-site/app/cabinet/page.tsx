"use client";

import {
  AppWindow,
  Apple,
  ArrowRight,
  Check,
  ChevronDown,
  CircleUserRound,
  History,
  House,
  LoaderCircle,
  Menu,
  MonitorSmartphone,
  MessageSquare,
  Paperclip,
  Settings,
  ShieldCheck,
  Sparkles,
  Smartphone,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Brand } from "../../components/Brand";
import { getDeviceThumbnailPresentation, type DevicePlatform } from "../../lib/device-thumbnail";

type ViewName = "overview" | "launches" | "sessions" | "support" | "settings" | "publisher" | "moderator" | "admin";
type SupportAttachment = { id: string; file_name: string; mime_type: string; size_bytes: number; message_id?: string };
type SupportMessage = { id: string; author_user_id: string; visibility: "public" | "internal"; body: string; created_at: string; attachments?: SupportAttachment[] };
type SupportReport = { id: string; game_id: string; game_version: string; category?: string; title: string; description: string; status: string; created_at: string; archived_at?: string; attachments?: SupportAttachment[]; messages?: SupportMessage[] };
type Cabinet = {
  profile: { id: string; email: string; email_verified: boolean; device_id: string; roles?: string[] };
  subscription: { tier: string; status: string; ends_at: string | null };
  devices: Array<{ id: string; name: string; status: string; first_seen_at: string; last_seen_at: string }>;
  installations: Array<{ id: string; game: string; version: string; status: string; device: string; last_verified_at: string }>;
  catalog: Array<{ id: string; title: string; author: string; description: string; tier: string }>;
};

const viewCopy: Record<ViewName, [string, string, string]> = {
  overview: ["ЛИЧНЫЙ КАБИНЕТ", "Обзор аккаунта", "Недавняя активность, текущие входы и настройки аккаунта."],
  launches: ["ИСТОРИЯ", "Недавно запущенные", "Результаты запусков и проверок ваших игр."],
  sessions: ["БЕЗОПАСНОСТЬ", "Активные сессии", "Устройства и время активности. Геолокацию входов мы не собираем."],
  settings: ["АККАУНТ", "Настройки", "Почта, уровень доступа и предпочтения."],
  support: ["ПОДДЕРЖКА", "Мои обращения", "Статус запросов и переписка с командой LumaTL."],
  publisher: ["РАБОЧИЕ РАЗДЕЛЫ", "Публикации переводов", "Подготовка игровых переводов к публикации."],
  moderator: ["РАБОЧИЕ РАЗДЕЛЫ", "Проверка публикаций", "Очередь переводов, ожидающих проверки."],
  admin: ["РАБОЧИЕ РАЗДЕЛЫ", "Управление платформой", "Аккаунты, каталог и события платформы."],
};

async function api<T>(url: string, method: "GET" | "POST", body?: unknown): Promise<T> {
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
  if (code === "authentication_required") return "Сессия завершилась. Войдите снова.";
  if (code === "account_service_unavailable") return "Сервис временно недоступен. Попробуйте позже.";
  return "Не удалось выполнить действие. Обновите страницу и повторите попытку.";
}

export default function CabinetPage() {
  const [cabinet, setCabinet] = useState<Cabinet | null>(null);
  const [activeView, setActiveView] = useState<ViewName>("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [supportReports, setSupportReports] = useState<SupportReport[]>([]);
  const [selectedSupportReport, setSelectedSupportReport] = useState<SupportReport | null>(null);
  const [supportReply, setSupportReply] = useState("");
  const [supportFiles, setSupportFiles] = useState<File[]>([]);
  const [supportBusy, setSupportBusy] = useState(false);
  const [highlightStyle, setHighlightStyle] = useState({ transform: "translateY(0px)", height: 41 });
  const sidebarRef = useRef<HTMLElement>(null);

  const loadCabinet = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const session = await api<{ user?: unknown }>("/api/session", "GET");
      if (!session.user) {
        setCabinet(null);
        setSupportReports([]);
        setSelectedSupportReport(null);
        return;
      }
      const [account, support] = await Promise.all([
        api<Cabinet>("/api/account", "GET"),
        api<{ bug_reports: SupportReport[] }>("/api/account/bug-reports", "GET"),
      ]);
      setCabinet(account);
      setSupportReports(support.bug_reports);
    } catch (loadError) {
      if (!(loadError instanceof Error && loadError.message === "authentication_required")) {
        setError(loadError instanceof Error ? readableError(loadError.message) : "Не удалось загрузить личный кабинет.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadCabinet(); }, [loadCabinet]);

  useEffect(() => {
    const hash = window.location.hash.slice(1) as ViewName;
    if (hash in viewCopy) setActiveView(hash);
  }, []);

  useEffect(() => {
    const update = () => {
      const sidebar = sidebarRef.current;
      const activeLink = sidebar?.querySelector<HTMLElement>(`[data-view="${activeView}"]`);
      if (!sidebar || !activeLink) return;
      const sidebarRect = sidebar.getBoundingClientRect();
      const linkRect = activeLink.getBoundingClientRect();
      setHighlightStyle({
        transform: `translateY(${linkRect.top - sidebarRect.top - sidebar.clientTop}px)`,
        height: activeLink.getBoundingClientRect().height,
      });
    };
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("resize", update, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
    };
  }, [activeView, cabinet, menuOpen]);

  const showView = (name: ViewName) => {
    setActiveView(name);
    window.history.replaceState(null, "", `#${name}`);
    setMenuOpen(false);
  };

  const logout = async () => {
    await fetch("/api/session", { method: "DELETE", headers: { origin: window.location.origin }, credentials: "same-origin" });
    window.location.assign("/");
  };

  const revokeDevice = async (deviceId: string) => {
    try {
      await api("/api/account/devices", "POST", { device_id: deviceId });
      setNotice("Сессия завершена.");
      await loadCabinet();
    } catch (revokeError) {
      setError(revokeError instanceof Error ? readableError(revokeError.message) : "Не удалось завершить сессию.");
    }
  };

  const openSupportReport = async (report: SupportReport) => {
    setSelectedSupportReport(report);
    try {
      setSelectedSupportReport(await api<SupportReport>(`/api/account/bug-reports/${encodeURIComponent(report.id)}`, "GET"));
    } catch (loadError) {
      setError(loadError instanceof Error ? readableError(loadError.message) : "Не удалось открыть обращение.");
    }
  };

  const sendSupportReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedSupportReport || !supportReply.trim() || supportBusy) return;
    setSupportBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.set("description", supportReply.trim());
      supportFiles.forEach((file) => data.append("attachments", file, file.name));
      const response = await fetch(`/api/account/bug-reports/${encodeURIComponent(selectedSupportReport.id)}/messages`, { method: "POST", body: data, credentials: "same-origin", cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((payload as { error?: string }).error ?? "account_service_unavailable");
      const updated = await api<SupportReport>(`/api/account/bug-reports/${encodeURIComponent(selectedSupportReport.id)}`, "GET");
      setSelectedSupportReport(updated);
      setSupportReports((current) => current.map((item) => item.id === updated.id ? updated : item));
      setSupportReply("");
      setSupportFiles([]);
    } catch (sendError) {
      const code = sendError instanceof Error ? sendError.message : "account_service_unavailable";
      setError(code === "bug_report_attachment_total_limit" ? "К обращению можно добавить не больше 3 изображений и 8 МБ суммарно." : readableError(code));
    } finally {
      setSupportBusy(false);
    }
  };

  const activeSessions = cabinet?.devices.filter((device) => device.status === "active") ?? [];
  const roleItems: Array<[ViewName, string, typeof Upload]> = [];
  const roles = cabinet?.profile.roles ?? [];
  if (roles.includes("publisher") || roles.includes("translator")) roleItems.push(["publisher", "Публикации", Upload]);
  if (roles.includes("moderator") || roles.includes("reviewer")) roleItems.push(["moderator", "Проверка", ShieldCheck]);
  if (roles.includes("admin") || roles.includes("super_admin")) roleItems.push(["admin", "Администрирование", Settings]);
  const [kicker, title, description] = cabinet
    ? viewCopy[activeView]
    : ["Личный кабинет", "Ваш аккаунт LumaTL", "Войдите, чтобы посмотреть историю запусков, активные сессии и доступные переводы."];
  const accountLabel = loading ? "Загрузка…" : cabinet?.profile.email ?? "Войти";

  return (
    <div className="cabinet-shell">
      <header className="cabinet-topbar">
        <Brand href="/" ariaLabel="LumaTL — главная страница" />
        <button className="cabinet-home" type="button" onClick={() => window.location.assign("/")}>← Главная страница</button>
          {cabinet && <button className="cabinet-menu" type="button" aria-expanded={menuOpen} aria-controls="cabinet-navigation" aria-label={menuOpen ? "Закрыть навигацию" : "Открыть навигацию"} onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X size={17} /> : <Menu size={17} />}</button>}
        <div className="account-menu-wrap">
          <button className="account-button" type="button" aria-expanded={cabinet ? accountOpen : undefined} aria-haspopup={cabinet ? "menu" : undefined} onClick={() => cabinet ? setAccountOpen((open) => !open) : window.location.assign("/?auth=login")}>
            <span className="account-avatar">{cabinet ? cabinet.profile.email.slice(0, 2).toUpperCase() : loading ? "…" : <CircleUserRound size={14} />}</span>
            <span className="account-email">{accountLabel}</span>
            <ChevronDown className="account-caret" size={13} />
          </button>
          {accountOpen && <div className="account-dropdown" role="menu"><span className="dropdown-heading">Аккаунт</span><button className="dropdown-item" type="button" onClick={() => { setAccountOpen(false); showView("settings"); }}><Settings size={15} />Настройки</button><button className="dropdown-item signout" type="button" onClick={() => void logout()}><X size={15} />Выйти</button></div>}
        </div>
      </header>

      <main className="cabinet-main">
        <section className="cabinet-intro">
          <div className="cabinet-intro-copy" key={cabinet ? activeView : "guest"}><p className="eyebrow">{kicker}</p><h1>{title}</h1></div>
          <p className="cabinet-intro-description" key={cabinet ? `description-${activeView}` : "guest-description"}>{description}</p>
        </section>

        <div className={`cabinet-workspace ${cabinet ? "" : "cabinet-workspace-guest"}`}>
          {cabinet && <aside className={`cabinet-sidebar ${menuOpen ? "sidebar-open" : ""}`} id="cabinet-navigation" aria-label="Разделы личного кабинета" ref={sidebarRef}>
            <span className="nav-highlight" aria-hidden="true" style={highlightStyle} />
            <div className="sidebar-title">Аккаунт</div>
            <button className={`side-link ${activeView === "overview" ? "active" : ""}`} type="button" data-view="overview" onClick={() => showView("overview")}><span className="side-icon"><House size={16} /></span>Обзор</button>
            <button className={`side-link ${activeView === "launches" ? "active" : ""}`} type="button" data-view="launches" onClick={() => showView("launches")}><span className="side-icon"><History size={16} /></span>Недавно запущенные</button>
            <button className={`side-link ${activeView === "sessions" ? "active" : ""}`} type="button" data-view="sessions" onClick={() => showView("sessions")}><span className="side-icon"><MonitorSmartphone size={16} /></span>Активные сессии</button>
            <button className={`side-link ${activeView === "support" ? "active" : ""}`} type="button" data-view="support" onClick={() => showView("support")}><span className="side-icon"><MessageSquare size={16} /></span>Мои обращения{supportReports.some((report) => report.status === "needs_info") && <span className="support-nav-dot" aria-label="Нужен ответ" />}</button>
            <button className={`side-link ${activeView === "settings" ? "active" : ""}`} type="button" data-view="settings" onClick={() => showView("settings")}><span className="side-icon"><Settings size={16} /></span>Настройки</button>
            {roleItems.length > 0 && <><div className="side-divider" /><div className="sidebar-title">Рабочие разделы</div>{roleItems.map(([view, label, Icon]) => <button className={`side-link ${activeView === view ? "active" : ""}`} type="button" data-view={view} key={view} onClick={() => showView(view)}><span className="side-icon"><Icon size={16} /></span>{label}</button>)}</>}
          </aside>}

          <section className="cabinet-content">
            {notice && <div className="cabinet-notice" role="status"><Check size={15} />{notice}<button type="button" aria-label="Закрыть уведомление" onClick={() => setNotice("")}><X size={14} /></button></div>}
            {error && <p className="form-error" role="alert">{error}</p>}
            {loading && <div className="loading-state"><LoaderCircle className="spin" size={18} />Загружаем личный кабинет…</div>}
            {!loading && !cabinet && <div className="empty-panel"><CircleUserRound size={22} /><h2>Войдите в личный кабинет</h2><p>Так вы увидите активные сессии, последние запуски и доступные переводы.</p><div className="guest-actions"><a className="button coral" href="/?auth=login">Войти</a><a className="guest-register" href="/?auth=register">Создать аккаунт</a></div></div>}
            {!loading && cabinet && activeView === "overview" && <Overview cabinet={cabinet} activeSessions={activeSessions} onView={showView} onRevoke={revokeDevice} />}
            {!loading && cabinet && activeView === "launches" && <Launches cabinet={cabinet} />}
            {!loading && cabinet && activeView === "sessions" && <Sessions devices={activeSessions} currentDeviceId={cabinet.profile.device_id} onRevoke={revokeDevice} />}
            {!loading && cabinet && activeView === "support" && <SupportCenter userId={cabinet.profile.id} reports={supportReports} selected={selectedSupportReport} onSelect={openSupportReport} onBack={() => setSelectedSupportReport(null)} reply={supportReply} onReplyChange={setSupportReply} files={supportFiles} onFilesChange={setSupportFiles} onSubmit={sendSupportReply} busy={supportBusy} />}
            {!loading && cabinet && activeView === "settings" && <SettingsPanel cabinet={cabinet} />}
            {!loading && cabinet && activeView === "publisher" && <RolePanel icon="publisher" title="Публикации переводов" copy="Здесь будут проекты и версии, которые вы готовите к публикации." />}
            {!loading && cabinet && activeView === "moderator" && <RolePanel icon="moderator" title="Проверка публикаций" copy="Здесь появится очередь переводов, ожидающих проверки." />}
            {!loading && cabinet && activeView === "admin" && <RolePanel icon="admin" title="Управление платформой" copy="Здесь будут каталог, аккаунты и события, доступные администраторам." />}
          </section>
        </div>
      </main>

      <footer className="cabinet-footer"><Brand href="/" ariaLabel="LumaTL — на главную" compact /><span>© 2026 LumaTL</span></footer>
    </div>
  );
}

const supportStatusLabels: Record<string, string> = {
  new: "Новое", triaged: "В очереди", in_progress: "В работе", needs_info: "Нужен ваш ответ",
  fixed: "Исправлено", released: "Выпущено", duplicate: "Повтор", wont_fix: "Не планируется",
};
const supportCategoryLabels: Record<string, string> = {
  missing_translation: "Не найден перевод", translation_error: "Ошибка перевода", translation_not_applied: "Перевод не применяется",
  game_wont_launch: "Игра не запускается", folder_selection: "Проблема с папкой игры", after_update: "После обновления", other: "Другая проблема",
};

function supportFileSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
}

function SupportCenter({ userId, reports, selected, onSelect, onBack, reply, onReplyChange, files, onFilesChange, onSubmit, busy }: {
  userId: string;
  reports: SupportReport[];
  selected: SupportReport | null;
  onSelect: (report: SupportReport) => void;
  onBack: () => void;
  reply: string;
  onReplyChange: (value: string) => void;
  files: File[];
  onFilesChange: (value: File[]) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
}) {
  if (!selected) return <div className="cabinet-view support-center"><article className="cabinet-panel support-list-panel"><div className="panel-head"><div><span className="panel-label">Поддержка</span><h2>История обращений</h2></div><span className="support-count">{reports.length}</span></div>{reports.length ? <div className="support-ticket-list">{reports.map((report) => <button className="support-ticket-row" key={report.id} type="button" onClick={() => onSelect(report)}><span className="support-ticket-copy"><b>{report.title}</b><small>{report.game_id} · {supportCategoryLabels[report.category ?? "other"] ?? "Другая проблема"} · {new Date(report.created_at).toLocaleDateString("ru-RU")}</small></span><span className={`support-status status-${report.status}`}>{supportStatusLabels[report.status] ?? report.status}</span><ChevronDown size={15} /></button>)}</div> : <p className="empty-state">Обращений пока нет. Отправить сообщение можно из карточки игры в Лаунчере.</p>}</article></div>;

  const attachments = selected.attachments ?? [];
  const usedBytes = attachments.reduce((sum, item) => sum + item.size_bytes, 0);
  const canReply = !selected.archived_at && !["fixed", "released", "duplicate", "wont_fix"].includes(selected.status);
  const attachmentLink = (attachment: SupportAttachment) => `/api/account/bug-reports/${encodeURIComponent(selected.id)}/attachments/${encodeURIComponent(attachment.id)}`;
  return <div className="cabinet-view support-center"><article className="cabinet-panel support-detail-panel"><button className="support-back" type="button" onClick={onBack}>← Все обращения</button><div className="support-detail-heading"><div><span className="panel-label">{selected.game_id} · ВЕРСИЯ {selected.game_version}</span><h2>{selected.title}</h2><p>{supportCategoryLabels[selected.category ?? "other"] ?? "Другая проблема"}</p></div><span className={`support-status status-${selected.status}`}>{supportStatusLabels[selected.status] ?? selected.status}</span></div><div className="support-conversation"><article className="support-message support-message-own"><header><b>Вы · обращение</b><time>{new Date(selected.created_at).toLocaleString("ru-RU")}</time></header><p>{selected.description}</p>{attachments.filter((attachment) => !attachment.message_id).map((attachment) => <a className="support-attachment" href={attachmentLink(attachment)} download={attachment.file_name} key={attachment.id}><Paperclip size={14} />{attachment.file_name}<small>{supportFileSize(attachment.size_bytes)}</small></a>)}</article>{(selected.messages ?? []).map((message) => <article className={`support-message ${message.author_user_id === userId ? "support-message-own" : ""}`} key={message.id}><header><b>{message.author_user_id === userId ? "Вы" : "Команда LumaTL"}</b><time>{new Date(message.created_at).toLocaleString("ru-RU")}</time></header><p>{message.body}</p>{(message.attachments ?? []).map((attachment) => <a className="support-attachment" href={attachmentLink(attachment)} download={attachment.file_name} key={attachment.id}><Paperclip size={14} />{attachment.file_name}<small>{supportFileSize(attachment.size_bytes)}</small></a>)}</article>)}</div>{canReply ? <form className="support-reply-form" onSubmit={onSubmit}><label htmlFor="support-reply">Ответ команде</label><textarea id="support-reply" required maxLength={20000} value={reply} onChange={(event) => onReplyChange(event.target.value)} placeholder="Напишите сообщение…" /><div className="support-reply-tools"><label className="support-file-picker"><Paperclip size={14} />Прикрепить изображения<input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={attachments.length >= 3 || usedBytes >= 8 * 1024 * 1024} onChange={(event) => onFilesChange(Array.from(event.currentTarget.files ?? []).slice(0, Math.max(0, 3 - attachments.length)))} /></label><small>{attachments.length}/3 файлов · {supportFileSize(usedBytes)} из 8 МБ · PNG, JPG, WebP · до 3 МБ каждый</small><button className="button coral" type="submit" disabled={busy || !reply.trim()}>{busy ? "Отправляем…" : "Отправить"}</button></div>{files.length > 0 && <p className="support-selected-files">{files.map((file) => file.name).join(" · ")}<button type="button" onClick={() => onFilesChange([])}>Убрать</button></p>}</form> : <p className="support-closed-note">Переписка закрыта. Если проблема повторится, отправьте новое обращение из карточки игры.</p>}</article></div>;
}

function Overview({ cabinet, activeSessions, onView, onRevoke }: { cabinet: Cabinet; activeSessions: Cabinet["devices"]; onView: (view: ViewName) => void; onRevoke: (id: string) => void }) {
  return (
    <div className="cabinet-view overview-view">
      <div className="stat-grid"><article className="stat"><span>Переводы</span><strong>{cabinet.catalog.length}</strong><small>доступно аккаунту</small></article><article className="stat"><span>Сессии</span><strong>{activeSessions.length}</strong><small>активных входа</small></article><article className="stat"><span>Доступ</span><strong>{cabinet.subscription.tier}</strong><small>уровень аккаунта</small></article></div>
      <article className="cabinet-panel recent-launches" id="recent-launches"><div className="panel-head"><div><span className="panel-label">История</span><h2>Недавно запущенные</h2></div></div>{cabinet.installations.length ? cabinet.installations.slice(0, 3).map((installation) => <LaunchRow installation={installation} key={installation.id} />) : <p className="empty-state">Запуски появятся после подключения Лаунчера.</p>}</article>
      <article className="cabinet-panel active-sessions-preview" id="active-sessions-preview"><div className="panel-head"><div><span className="panel-label">Безопасность</span><h2>Активные сессии</h2></div><button className="text-action" type="button" onClick={() => onView("sessions")}>Открыть раздел <ArrowRight size={15} aria-hidden="true" /></button></div><div className="platform-list">{activeSessions.slice(0, 3).map((device) => <SessionCard device={device} currentDeviceId={cabinet.profile.device_id} onRevoke={onRevoke} key={device.id} />)}</div>{!activeSessions.length && <p className="empty-state">Активных сессий нет.</p>}</article>
    </div>
  );
}

function Launches({ cabinet }: { cabinet: Cabinet }) {
  return <div className="cabinet-view"><article className="cabinet-panel"><div className="panel-head"><div><span className="panel-label">История</span><h2>Недавно запущенные</h2></div></div>{cabinet.installations.length ? cabinet.installations.map((installation) => <LaunchRow installation={installation} key={installation.id} />) : <p className="empty-state">История запусков появится после подключения Лаунчера.</p>}</article></div>;
}

function LaunchRow({ installation }: { installation: Cabinet["installations"][number] }) {
  return <div className="launch-row"><span className="launch-number">01</span><div className="launch-copy"><b>{installation.game}</b><span>Версия {installation.version} · {installation.device}</span></div><span className="launch-time">{new Date(installation.last_verified_at).toLocaleDateString("ru-RU")}</span><span className="result">{installation.status === "active" ? "Готово к запуску" : "Нужна проверка"}</span></div>;
}

function Sessions({ devices, currentDeviceId, onRevoke }: { devices: Cabinet["devices"]; currentDeviceId: string; onRevoke: (id: string) => void }) {
  return <div className="cabinet-view"><article className="cabinet-panel"><div className="panel-head"><div><span className="panel-label">Безопасность</span><h2>Активные сессии</h2></div></div><div className="platform-list">{devices.map((device) => <SessionCard device={device} currentDeviceId={currentDeviceId} onRevoke={onRevoke} key={device.id} />)}</div>{!devices.length && <p className="empty-state">Активных сессий нет.</p>}</article></div>;
}

const deviceThumbnailIcons: Record<DevicePlatform, typeof MonitorSmartphone> = {
  windows: AppWindow,
  linux: Terminal,
  macos: Apple,
  android: Smartphone,
  ios: Smartphone,
  unknown: MonitorSmartphone,
};

function SessionCard({ device, currentDeviceId, onRevoke }: { device: Cabinet["devices"][number]; currentDeviceId: string; onRevoke: (id: string) => void }) {
  const presentation = getDeviceThumbnailPresentation(device.name);
  const PlatformIcon = deviceThumbnailIcons[presentation.platform];
  return <article className="session-card"><div className={`platform-thumb os-${presentation.platform}`} role="img" aria-label={presentation.accessibleLabel}><PlatformIcon size={28} strokeWidth={1.8} aria-hidden="true" /><small aria-hidden="true">{presentation.tileLabel}</small></div><div className="session-card-copy" title={presentation.accessibleLabel}><b>{presentation.title}</b><p>{device.id === currentDeviceId ? "Текущее устройство" : "Активный вход"}</p><small>Последняя активность: {new Date(device.last_seen_at).toLocaleDateString("ru-RU")}</small></div><button className="revoke-button" type="button" onClick={() => onRevoke(device.id)} aria-label={`Завершить сессию: ${presentation.accessibleLabel}`}><X size={15} /></button></article>;
}

function SettingsPanel({ cabinet }: { cabinet: Cabinet }) {
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState<{ text: string; kind: "error" | "success" } | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (passwordBusy) return;
    setMessage(null);
    if (newPassword.length < 12) {
      setMessage({ kind: "error", text: "Новый пароль должен содержать не менее 12 символов." });
      return;
    }
    setPasswordBusy(true);
    try {
      const response = await fetch("/api/account/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) {
        const text = payload?.error === "current_password_invalid"
          ? "Текущий пароль неверен. Проверьте его и повторите попытку."
          : payload?.error === "current_password_and_new_password_minimum_12_characters_required"
            ? "Проверьте текущий пароль и задайте новый пароль длиной не менее 12 символов."
            : payload?.error === "authentication_required"
              ? "Сессия завершилась. Войдите снова и повторите попытку."
              : "Не удалось обновить пароль. Попробуйте ещё раз.";
        setMessage({ kind: "error", text });
        return;
      }
      setMessage({ kind: "success", text: "Пароль обновлён. Войдите снова на всех устройствах." });
      setCurrentPassword("");
      setNewPassword("");
      setPasswordOpen(false);
    } catch {
      setMessage({ kind: "error", text: "Не удалось связаться с сервисом. Проверьте соединение и повторите попытку." });
    } finally {
      setPasswordBusy(false);
    }
  };
  return <div className="cabinet-view"><article className="cabinet-panel settings-panel"><div className="setting-row"><div><b>Электронная почта</b><p>{cabinet.profile.email}</p>{!cabinet.profile.email_verified && <small className="email-unverified">Не подтверждена</small>}</div><button className="text-action" type="button" onClick={() => setPasswordOpen((open) => !open)}><ShieldCheck size={14} />Безопасность</button></div><div className="setting-row"><div><b>Уровень доступа</b><p>{cabinet.subscription.tier.toUpperCase()} · {cabinet.subscription.status === "active" ? "активен" : cabinet.subscription.status}</p></div><span className="setting-badge">{cabinet.subscription.tier.toUpperCase()}</span></div>{message && <p className={message.kind === "error" ? "form-error" : "form-success"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>}{passwordOpen && <form className="password-form" onSubmit={submit}><label>Текущий пароль<input id="cabinet-current-password" name="currentPassword" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label><label>Новый пароль<input id="cabinet-new-password" name="newPassword" type="password" autoComplete="new-password" minLength={12} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required /></label><button className="button coral" type="submit" disabled={passwordBusy}>{passwordBusy ? "Обновляем…" : "Обновить пароль"}</button></form>}</article></div>;
}

function RolePanel({ icon, title, copy }: { icon: "publisher" | "moderator" | "admin"; title: string; copy: string }) {
  const Icon = icon === "publisher" ? Upload : icon === "moderator" ? ShieldCheck : Sparkles;
  return <div className="cabinet-view"><article className="cabinet-panel role-panel"><span className="role-icon"><Icon size={20} /></span><span className="panel-label">Рабочий раздел</span><h2>{title}</h2><p>{copy}</p><div className="role-placeholder"><Check size={16} /> Доступен для вашей роли</div></article></div>;
}
