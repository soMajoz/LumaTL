"use client";

import { Activity, Archive, BookOpen, Check, ChevronRight, CircleUserRound, ClipboardList, FileCheck2, LayoutDashboard, MessageSquare, Package, Paperclip, Plus, RefreshCw, Search, Settings, Tag, Users, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { GameArtwork, GameArtworkAssetKind, GameArtworkPlacementKind, GameArtworkPosition } from "@lumatl/shared-types";
import { getUserLoginState, getUserLoginStateLabel } from "../lib/user-access";

type Release = { id: string; package_id?: string; game_id: string; translation_version: string; tier: string; status: string; published_at: string | null; created_by: string; compatibility?: { kind: string; game_version?: string; value?: string } };
type ApprovalRequest = { id: string; release_id: string; game_id: string; kind: string; requested_by: string; status: string };
type BugReportAttachment = { id: string; file_name: string; mime_type: string; size_bytes: number; sha256: string; created_at: string };
type BugReportCategory = "missing_translation" | "translation_error" | "translation_not_applied" | "game_wont_launch" | "folder_selection" | "after_update" | "other";
type BugReportMessage = { id: string; author_user_id: string; visibility: "public" | "internal"; body: string; created_at: string; attachments?: BugReportAttachment[] };
type BugReport = { id: string; game_id: string; game_version: string; title: string; description?: string; original_text?: string; translated_text?: string; translation_key?: string; diagnostic_consent?: boolean; category?: BugReportCategory; assigned_user_id?: string; archived_at?: string; status: BugReportStatus; created_at: string; resolution_release_id?: string; attachments?: BugReportAttachment[]; messages?: BugReportMessage[]; eligible_assignees?: Array<{ id: string; email: string; roles: string[] }> };
type Notification = { user_id: string; kind: string; game_id: string; report_id: string };
type CatalogGame = { id: string; title: string; author?: string; description?: string; cover_url?: string; artwork?: GameArtwork; slug: string; engine?: string; status: string; category_ids?: string[]; genres?: string[]; subscription_tier?: string; identity_rules?: { executable_names?: string[]; required_files?: string[] } };
type CatalogCategory = { id: string; slug: string; name: string; sort_order: number; active: boolean };
type ReleaseArchive = { id: string; release_id: string; archived_by: string; archived_at: string; reason?: string; snapshot?: Release };
type AdminUser = { id?: string; email?: string; roles: string[] };
type PartnerScope = { game_id: string; role: "translator" | "publisher" | "reviewer" };
type PartnerUser = { id: string; email: string; account_active: boolean; email_verified?: boolean; roles: string[]; assigned_game_ids: string[]; title_scopes: PartnerScope[]; subscription_tier: string; subscription_status: string };
type GameSource = { id: string; game_id: string; type: string; display_name: string; url: string; description?: string; added_by: string; status: string; verified_at?: string };
type BugReportStatus = "new" | "triaged" | "in_progress" | "needs_info" | "fixed" | "released" | "duplicate" | "wont_fix";
type ChatSpace = "administration" | "publishers" | "users" | "moderation";
type ChatSpaceAccess = { space: ChatSpace; permissions: { can_read: boolean; can_write: boolean; can_moderate: boolean } };
type ChatThread = { id: string; space: ChatSpace; visibility: "public" | "private"; owner_user_id?: string; game_id?: string };
type ChatMessage = { id: string; thread_id: string; author_user_id: string; body: string; created_at: string };
type AuditEvent = { id: string; actor_id?: string | null; event_type: string; target_type: string; target_id: string; details: Record<string, unknown>; created_at: string };
type AdminSection = "dashboard" | "games" | "releases" | "people" | "support" | "archives" | "operations" | "audit" | "settings";
type ReleaseAction = "submit_for_review" | "approve" | "reject" | "publish" | "withdraw" | "archive" | "restore";
const sectionPaths: Record<AdminSection, string> = {
  dashboard: "/",
  games: "/games",
  releases: "/releases",
  people: "/users",
  support: "/support",
  archives: "/archives",
  operations: "/operations",
  audit: "/audit",
  settings: "/settings",
};
const bugStatusOptions: BugReportStatus[] = ["new", "triaged", "in_progress", "needs_info", "fixed", "released", "duplicate", "wont_fix"];
const bugCategoryLabels: Record<BugReportCategory, string> = { missing_translation: "Не найден перевод", translation_error: "Ошибка перевода", translation_not_applied: "Перевод не применяется", game_wont_launch: "Игра не запускается", folder_selection: "Проблема с папкой", after_update: "После обновления", other: "Другое" };
const roleLabels: Record<string, string> = {
  customer: "пользователь",
  translator: "переводчик",
  publisher: "издатель",
  reviewer: "редактор",
  moderator: "модератор",
  admin: "администратор",
  super_admin: "главный администратор",
};
const statusLabels: Record<string, string> = {
  draft: "черновик",
  uploaded: "загружен",
  validating: "проверка",
  pending_review: "ожидает проверки",
  approved: "одобрен",
  published: "опубликован",
  rejected: "отклонён",
  withdrawn: "отозван",
  archived: "в архиве",
  quarantined: "карантин",
  pending: "ожидает",
  new: "новый",
  triaged: "разобран",
  in_progress: "в работе",
  needs_info: "нужны сведения",
  fixed: "исправлен",
  released: "выпущен",
  duplicate: "дубликат",
  wont_fix: "не будет исправлен",
  publish: "публикация",
  withdraw: "отзыв",
  archive: "архивирование",
  restore: "восстановление",
  submit_for_review: "отправка на проверку",
  approve: "одобрение",
  reject: "отклонение",
  active: "активна",
  cancelled: "отменена",
  expired: "истекла",
  customer: "пользователь",
  project: "проект перевода",
  download: "файлы игры",
  official_store: "официальный магазин",
  developer: "разработчик",
  publisher: "издатель",
  other: "другое",
  administration: "администрация",
  publishers: "издатели",
  users: "пользователи",
  moderation: "модерация",
  inactive: "выключена",
};

const changeableStaffRoles = ["translator", "publisher", "reviewer", "moderator", "admin", "super_admin"];
const chatSpaceLabels: Record<ChatSpace, string> = {
  administration: "Администрация",
  publishers: "Издатели",
  users: "Пользователи",
  moderation: "Модерация",
};

function statusLabel(value: string): string {
  return statusLabels[value] ?? value.replaceAll("_", " ");
}

function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / (1024 * 1024)).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`;
}

function roleLabel(value: string): string {
  return roleLabels[value] ?? value;
}

function releaseActionsFor(release: Release, elevated: boolean, roles: string[], actorId: string): ReleaseAction[] {
  if (elevated) {
    if (release.status === "pending_review") return [
      ...(release.created_by === actorId ? [] : ["approve" as const]),
      "reject",
    ];
    if (release.status === "approved") return release.created_by === actorId ? [] : ["publish"];
    if (release.status === "published") return ["withdraw"];
    if (release.status === "withdrawn") return ["archive"];
    if (release.status === "archived") return ["restore"];
    return [];
  }
  if (!roles.includes("publisher")) return [];
  if (["draft", "uploaded", "validating"].includes(release.status)) return ["submit_for_review"];
  if (release.status === "published") return ["withdraw"];
  if (release.status === "withdrawn") return ["archive"];
  if (release.status === "archived") return ["restore"];
  return [];
}

function apiErrorMessage(code: string): string {
  const messages: Record<string, string> = {
    invalid_credentials: "Проверьте почту и пароль. Для входа нужна учётная запись сотрудника.",
    authentication_required: "Сессия завершилась. Войдите снова.",
    admin_role_required: "Для этого действия нужны права администратора.",
    super_admin_role_required: "Для этого действия нужны права главного администратора.",
    cannot_revoke_last_super_admin: "Нельзя снять роль последнего активного главного администратора.",
    staff_role_required: "Доступ только для сотрудников LumaTL.",
    current_password_invalid: "Текущий пароль указан неверно.",
    account_service_unavailable: "Сервис временно недоступен. Попробуйте позже.",
    staff_account_setup_unavailable: "Приглашение сотрудников временно недоступно: не настроена отправка писем или активация аккаунта.",
    email_already_exists: "Аккаунт с этой почтой уже существует.",
    "valid email, staff role, and free tier are required": "Укажите корректную почту и роль сотрудника. Новые аккаунты создаются с уровнем Free.",
  };
  return messages[code] ?? "Операция не выполнена. Обновите данные и попробуйте снова.";
}

const apiBase = "/api";
const publicApiBase = process.env.NEXT_PUBLIC_LUMATL_API_URL ?? "http://127.0.0.1:4317";
const artworkKinds: readonly GameArtworkAssetKind[] = ["shared", "spotlight", "website", "card", "portrait"];
const artworkKindLabels: Record<GameArtworkAssetKind, string> = { shared: "Общее изображение", spotlight: "Баннер библиотеки", website: "Карточка сайта", card: "Карточка Лаунчера", portrait: "Окно игры" };
const artworkTargetDetails: Record<GameArtworkPlacementKind, { label: string; ratio: string; resolution: string; shape: string }> = {
  spotlight: { label: "Баннер последней игры", ratio: "2,4:1", resolution: "2400 × 1000 px", shape: "spotlight" },
  website: { label: "Каталог сайта", ratio: "16:9", resolution: "1600 × 900 px", shape: "website" },
  card: { label: "Каталог Лаунчера", ratio: "1,24:1", resolution: "800 × 640 px", shape: "card" },
  portrait: { label: "Окно игры", ratio: "0,7:1", resolution: "900 × 1300 px", shape: "portrait" },
};

async function request<T>(path: string, _token: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !(options.body instanceof FormData) && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`${apiBase}/admin${path}`, {
    ...options,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) {
    const error = new Error(apiErrorMessage((await response.json().catch(() => null))?.error ?? "")) as Error & { status: number };
    error.status = response.status;
    throw error;
  }
  return response.json() as Promise<T>;
}

function formatArtworkBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`;
}

function artworkErrorLabel(code: string | undefined, fallback: string): string {
  const messages: Record<string, string> = {
    game_artwork_file_too_large: "Файл больше 2 МБ. Уменьшите изображение и попробуйте снова.",
    game_artwork_total_size_exceeded: "Общий размер изображений игры не должен превышать 8 МБ.",
    invalid_game_artwork_upload: "Файл не прошёл проверку. Используйте PNG, JPG или WebP размером до 8192 × 8192 px.",
    invalid_game_artwork_placements: "Проверьте положение кадра и выберите загруженное изображение.",
    game_artwork_asset_not_found: "Сначала загрузите выбранный файл изображения.",
    game_artwork_not_found: "Изображение уже удалено или недоступно. Обновите страницу.",
  };
  return code ? messages[code] ?? fallback : fallback;
}

function ArtworkEditor({ game, onClose, onSaved }: { game: CatalogGame; onClose: () => void; onSaved: (game: CatalogGame) => void }) {
  const defaultPlacements: GameArtwork["placements"] = {
    spotlight: { asset: "shared", x: 55, y: 50 },
    website: { asset: "shared", x: 50, y: 50 },
    card: { asset: "shared", x: 50, y: 50 },
    portrait: { asset: "shared", x: 50, y: 50 },
  };
  const [artwork, setArtwork] = useState<GameArtwork>(game.artwork ?? {
    assets: {},
    placements: defaultPlacements,
  });
  const [target, setTarget] = useState<GameArtworkPlacementKind>("spotlight");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const totalBytes = Object.values(artwork.assets).reduce((sum, asset) => sum + (asset?.size_bytes ?? 0), 0);
  const targetDetails = artworkTargetDetails[target];
  const position = artwork.placements[target];
  const selectedAsset = artwork.assets[position.asset];
  const previewUrl = selectedAsset ? `/api/admin/admin/games/${encodeURIComponent(game.id)}/artwork/${position.asset}?v=${selectedAsset.sha256}` : "";

  const save = async (next: GameArtwork, successMessage: string) => {
    const response = await fetch(`/api/admin/admin/games/${encodeURIComponent(game.id)}/artwork`, {
      method: "PATCH", credentials: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ placements: next.placements }),
    });
    const payload = await response.json().catch(() => ({})) as { error?: string; game?: CatalogGame };
    if (!response.ok || !payload.game?.artwork) throw new Error(artworkErrorLabel(payload.error, "Не удалось сохранить расположение изображений."));
    setArtwork(payload.game.artwork);
    onSaved(payload.game);
    setNotice(successMessage);
    setError("");
  };

  const upload = async (file: File, kind: GameArtworkAssetKind) => {
    const previousBytes = artwork.assets[kind]?.size_bytes ?? 0;
    if (file.size > 2 * 1024 * 1024) { setError("Файл больше 2 МБ. Уменьшите изображение и попробуйте снова."); return; }
    if (totalBytes - previousBytes + file.size > 8 * 1024 * 1024) { setError("Общий размер изображений игры не должен превышать 8 МБ."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(`/api/admin/admin/games/${encodeURIComponent(game.id)}/artwork/${kind}`, { method: "POST", credentials: "same-origin", cache: "no-store", body });
      const payload = await response.json().catch(() => ({})) as { error?: string; game?: CatalogGame };
      if (!response.ok || !payload.game?.artwork) throw new Error(artworkErrorLabel(payload.error, "Не удалось загрузить изображение."));
      let next = payload.game.artwork;
      if (kind === target) {
        next = { ...next, placements: { ...next.placements, [target]: { ...next.placements[target], asset: target } } };
      }
      setArtwork(next);
      onSaved(payload.game);
      if (kind === target) await save(next, "Изображение загружено и назначено этому формату.");
      else setNotice("Общее изображение загружено.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить изображение.");
    } finally { setBusy(false); }
  };

  const remove = async (kind: GameArtworkAssetKind) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/admin/games/${encodeURIComponent(game.id)}/artwork/${kind}`, { method: "DELETE", credentials: "same-origin", cache: "no-store" });
      const payload = await response.json().catch(() => ({})) as { error?: string; game?: CatalogGame };
      if (!response.ok || !payload.game?.artwork) throw new Error(artworkErrorLabel(payload.error, "Не удалось удалить изображение."));
      setArtwork(payload.game.artwork); onSaved(payload.game); setNotice("Изображение удалено.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось удалить изображение."); }
    finally { setBusy(false); }
  };

  const updatePosition = (key: "asset" | "x" | "y", value: string | number) => {
    setArtwork((current) => ({ ...current, placements: { ...current.placements, [target]: { ...current.placements[target], [key]: value } as GameArtworkPosition } }));
    setNotice("");
  };

  return <section className="artwork-editor" aria-label={`Изображения игры ${game.title}`}>
    <header className="artwork-editor-heading"><div><span>ОФОРМЛЕНИЕ ИГРЫ</span><h4>Изображения для сайта и Лаунчера</h4><p>Загрузите общий исходник и настройте кадр для каждого места показа — или выберите отдельное изображение для конкретного формата.</p></div><button type="button" className="filter-button artwork-close" onClick={onClose}>Закрыть</button></header>
    <nav className="artwork-targets" aria-label="Формат изображения">{(Object.keys(artworkTargetDetails) as GameArtworkPlacementKind[]).map((kind) => <button key={kind} type="button" className={target === kind ? "active" : ""} onClick={() => { setTarget(kind); setNotice(""); }}><b>{artworkTargetDetails[kind].label}</b><small>{artworkTargetDetails[kind].ratio}</small></button>)}</nav>
    <div className="artwork-editor-grid">
      <div className="artwork-preview-column">
        <div className={`artwork-preview ${targetDetails.shape}`}>
          {previewUrl ? <img src={previewUrl} alt={`Предпросмотр: ${targetDetails.label}`} style={{ objectPosition: `${position.x}% ${position.y}%` }} /> : <div className="artwork-preview-empty"><b>Добавьте изображение</b><span>Здесь будет показан итоговый кадр выбранного формата.</span></div>}
          <span className="artwork-preview-label">{targetDetails.label}</span>
        </div>
        <div className="artwork-size-summary"><span>Использовано на игру</span><b>{formatArtworkBytes(totalBytes)} / 8 МБ</b></div>
      </div>
      <div className="artwork-controls">
        <label>Источник для формата<select value={position.asset} onChange={(event) => updatePosition("asset", event.target.value)}>{artworkKinds.map((kind) => <option key={kind} value={kind} disabled={!artwork.assets[kind]}>{artworkKindLabels[kind]}{artwork.assets[kind] ? "" : " · не загружено"}</option>)}</select></label>
        <div className="artwork-crop-controls"><b>Положение кадра</b><label><span>По горизонтали <output>{position.x}%</output></span><input type="range" min="0" max="100" value={position.x} onChange={(event) => updatePosition("x", Number(event.target.value))} /></label><label><span>По вертикали <output>{position.y}%</output></span><input type="range" min="0" max="100" value={position.y} onChange={(event) => updatePosition("y", Number(event.target.value))} /></label></div>
        <div className="artwork-upload-row"><label className="artwork-upload-control"><span>Изображение только для этого места</span><small>{targetDetails.resolution} рекомендуется · до 2 МБ</small><input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file, target); }} /></label>{artwork.assets[target] && <button type="button" className="filter-button artwork-delete" disabled={busy} onClick={() => void remove(target)}>Удалить отдельный файл</button>}</div>
        <div className="artwork-upload-row artwork-shared-row"><label className="artwork-upload-control"><span>Один исходник для всех мест</span><small>Кадрирование можно сохранить отдельно для каждого · до 2 МБ</small><input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file, "shared"); }} /></label>{artwork.assets.shared && <button type="button" className="filter-button artwork-delete" disabled={busy} onClick={() => void remove("shared")}>Удалить общий файл</button>}</div>
        <p className="artwork-limit-note">Форматы: PNG, JPG, WebP. До 2 МБ на файл, до 8 МБ на игру; максимум 8192 × 8192 px и 40 Мп. Рекомендации помогают начать — пропорции можно подогнать кадрированием.</p>
      </div>
    </div>
    <footer className="artwork-editor-footer">{error ? <p role="alert">{error}</p> : <p role="status">{notice || "Смещение кадра сохраняется отдельно для каждого формата."}</p>}<button type="button" className="create-button" disabled={busy || !selectedAsset} onClick={() => void save(artwork, "Кадрирование сохранено.")}>{busy ? "Сохраняем…" : "Сохранить расположение"}</button></footer>
  </section>;
}

export default function Admin({ initialSection = "dashboard" }: { initialSection?: AdminSection }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AdminUser>({ roles: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [releases, setReleases] = useState<Release[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [bugReports, setBugReports] = useState<BugReport[]>([]);
  const [supportTotal, setSupportTotal] = useState(0);
  const [supportPage, setSupportPage] = useState(1);
  const [supportFilters, setSupportFilters] = useState({ game_id: "", category: "", status: "", assigned_user_id: "", include_archived: false });
  const [selectedSupportReport, setSelectedSupportReport] = useState<BugReport | null>(null);
  const [supportReplyDraft, setSupportReplyDraft] = useState("");
  const [supportMessageVisibility, setSupportMessageVisibility] = useState<"public" | "internal">("public");
  const [supportAssigneeDraft, setSupportAssigneeDraft] = useState("");
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [games, setGames] = useState<CatalogGame[]>([]);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [archives, setArchives] = useState<ReleaseArchive[]>([]);
  const [partners, setPartners] = useState<PartnerUser[]>([]);
  const [sources, setSources] = useState<GameSource[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [chatSpaces, setChatSpaces] = useState<ChatSpaceAccess[]>([]);
  const [chatSpace, setChatSpace] = useState<ChatSpace>("administration");
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [selectedThread, setSelectedThread] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatMessageDraft, setChatMessageDraft] = useState("");
  const [chatThreadFormOpen, setChatThreadFormOpen] = useState(false);
  const [chatThreadForm, setChatThreadForm] = useState({ visibility: "private", game_id: "" });
  const [identityDrafts, setIdentityDrafts] = useState<Record<string, { executables: string; files: string }>>({});
  const [metadataDrafts, setMetadataDrafts] = useState<Record<string, { title: string; author: string; description: string; cover_url: string }>>({});
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, { name: string; sort_order: number; active: boolean }>>({});
  const [gameCategoryDrafts, setGameCategoryDrafts] = useState<Record<string, string[]>>({});
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});
  const [userSearch, setUserSearch] = useState("");
  const [releaseFilter, setReleaseFilter] = useState("all");
  const [gameFormOpen, setGameFormOpen] = useState(false);
  const [artworkEditorGameId, setArtworkEditorGameId] = useState<string | null>(null);
  const [gameForm, setGameForm] = useState({ id: "", slug: "", title: "", author: "", description: "", executables: "", files: "", download_url: "", download_source_name: "", download_description: "", tier: "free", category_ids: [] as string[] });
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [categoryForm, setCategoryForm] = useState({ slug: "", name: "", sort_order: "100" });
  const [partnerFormOpen, setPartnerFormOpen] = useState(false);
  const [partnerForm, setPartnerForm] = useState({ email: "", role: "translator" });
  const [packageFormOpen, setPackageFormOpen] = useState(false);
  const [packageForm, setPackageForm] = useState({ game_id: "", game_version: "", translation_version: "", package_id: "", tier: "vip", manifest: "", ciphertext_base64: "", data_key_base64: "" });
  const [packageFilesLabel, setPackageFilesLabel] = useState("");
  const [packageReleaseId, setPackageReleaseId] = useState("");
  const [sourceFormOpen, setSourceFormOpen] = useState(false);
  const [sourceForm, setSourceForm] = useState({ game_id: "", type: "project", display_name: "", url: "", description: "" });
  const [activeSection, setActiveSection] = useState<AdminSection>(initialSection);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [resendingUserId, setResendingUserId] = useState("");
  const [operationBusy, setOperationBusy] = useState(false);
  const [operationResult, setOperationResult] = useState("");

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    void fetch("/api/session", { credentials: "same-origin", cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<AdminUser> : null)
      .then((staff) => setToken(staff ? "cookie-session" : null))
      .catch(() => setToken(null));
  }, []);

  const load = async (accessToken: string, queuePage = 1, queueFilters = supportFilters) => {
    setLoading(true);
    setError("");
    try {
      const me = await request<AdminUser>("/me", accessToken);
      const elevated = me.roles.includes("admin") || me.roles.includes("super_admin");
      const auditRequest = elevated
        ? request<{ events: AuditEvent[] }>("/admin/audit-events?limit=100", accessToken).catch((reason: unknown) => {
          if (reason instanceof Error && "status" in reason && reason.status === 404) return { events: [] as AuditEvent[] };
          throw reason;
        })
        : Promise.resolve({ events: [] as AuditEvent[] });
      const query = new URLSearchParams({ page: String(queuePage), limit: "25" });
      if (queueFilters.game_id) query.set("game_id", queueFilters.game_id);
      if (queueFilters.category) query.set("category", queueFilters.category);
      if (queueFilters.status) query.set("status", queueFilters.status);
      if (queueFilters.assigned_user_id) query.set("assigned_user_id", queueFilters.assigned_user_id);
      if (queueFilters.include_archived) query.set("include_archived", "true");
      const [releaseData, approvalData, reportData, notificationData, catalogData, archiveData, userData, sourceData, auditData, chatSpaceData] = await Promise.all([
        request<{ releases: Release[] }>("/releases", accessToken),
        request<{ approval_requests: ApprovalRequest[] }>("/approval-requests", accessToken),
        request<{ bug_reports: BugReport[]; page: number; total: number }>(`/admin/bug-reports?${query}`, accessToken),
        request<{ notifications: Notification[] }>("/admin/notifications", accessToken),
        request<{ games: CatalogGame[]; categories: CatalogCategory[] }>(elevated ? "/admin/catalog" : "/staff/catalog", accessToken),
        elevated ? request<{ archives: ReleaseArchive[] }>("/release-archives", accessToken) : Promise.resolve({ archives: [] as ReleaseArchive[] }),
        elevated ? request<{ users: PartnerUser[] }>("/admin/users", accessToken) : Promise.resolve({ users: [] as PartnerUser[] }),
        request<{ sources: GameSource[] }>("/admin/sources", accessToken),
        auditRequest,
        request<{ spaces: ChatSpaceAccess[] }>("/chat/spaces", accessToken),
      ]);
      setUser(me);
      setReleases(releaseData.releases);
      setApprovals(approvalData.approval_requests);
      setBugReports(reportData.bug_reports);
      setSupportPage(reportData.page);
      setSupportTotal(reportData.total);
      setNotifications(notificationData.notifications);
      setGames(catalogData.games);
      setCategories(catalogData.categories);
      setCategoryDrafts(Object.fromEntries(catalogData.categories.map((category) => [category.id, {
        name: category.name,
        sort_order: category.sort_order,
        active: category.active,
      }])));
      setGameCategoryDrafts(Object.fromEntries(catalogData.games.map((game) => [game.id, [...(game.category_ids ?? [])]])));
      setIdentityDrafts(Object.fromEntries(catalogData.games.map((game) => [
        game.id,
        {
          executables: (game.identity_rules?.executable_names ?? []).join("\n"),
          files: (game.identity_rules?.required_files ?? []).join("\n"),
        },
      ])));
      setMetadataDrafts(Object.fromEntries(catalogData.games.map((game) => [
        game.id,
        { title: game.title, author: game.author ?? "", description: game.description ?? "", cover_url: game.cover_url ?? "" },
      ])));
      setArchives(archiveData.archives);
      setPartners(userData.users);
      setSources(sourceData.sources);
      setAuditEvents(auditData.events);
      setChatSpaces(chatSpaceData.spaces);
      if (!chatSpaceData.spaces.some((item) => item.space === chatSpace)) {
        setChatSpace(chatSpaceData.spaces[0]?.space ?? "users");
      }
      setSourceForm((current) => ({ ...current, game_id: current.game_id || catalogData.games[0]?.id || "" }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить панель управления.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (token) void load(token); }, [token]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void request<{ threads: ChatThread[] }>(`/chat/threads?space=${encodeURIComponent(chatSpace)}`, token)
      .then(({ threads: nextThreads }) => {
        if (cancelled) return;
        setChatThreads(nextThreads);
        setSelectedThread((current) => nextThreads.some((thread) => thread.id === current) ? current : nextThreads[0]?.id ?? "");
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Не удалось загрузить переписки.");
      });
    return () => { cancelled = true; };
  }, [token, chatSpace]);

  useEffect(() => {
    if (!token || !selectedThread) {
      setChatMessages([]);
      return;
    }
    let cancelled = false;
    void request<{ messages: ChatMessage[] }>(`/chat/threads/${encodeURIComponent(selectedThread)}/messages`, token)
      .then(({ messages }) => { if (!cancelled) setChatMessages(messages); })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "Не удалось загрузить сообщения."); });
    return () => { cancelled = true; };
  }, [token, selectedThread]);

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginError("");
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password, device_name: "LumaTL control room", device_fingerprint: `admin-panel-${email}` }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(error?.error ?? "invalid_credentials");
      }
      await response.json();
      setToken("cookie-session");
    } catch (reason) {
      setLoginError(reason instanceof Error ? apiErrorMessage(reason.message) : apiErrorMessage("invalid_credentials"));
    }
  };

  const signOut = async () => {
    await fetch("/api/session", { method: "DELETE", credentials: "same-origin" }).catch(() => undefined);
    setToken(null);
    setUser({ roles: [] });
  };

  const reload = async () => { if (token) await load(token, supportPage, supportFilters); };
  const decide = async (approval: ApprovalRequest, decision: "approve" | "reject") => {
    if (!token || (!user.roles.includes("admin") && !user.roles.includes("super_admin"))) return;
    const reason = decision === "reject" ? window.prompt("Причина отклонения запроса (необязательно):") : undefined;
    if (decision === "reject" && reason === null) return;
    try {
      await request(`/approval-requests/${approval.id}/decide`, token, { method: "POST", body: JSON.stringify({ decision, ...(reason?.trim() ? { reason: reason.trim() } : {}) }) });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось обработать запрос на проверку.");
    }
  };
  const performReleaseAction = async (release: Release, action: ReleaseAction) => {
    if (!token) return;
    const needsReason = action === "archive" || action === "reject";
    const reason = needsReason ? window.prompt(action === "archive" ? "Причина архивирования (необязательно):" : "Причина отклонения (необязательно):") : undefined;
    if (needsReason && reason === null) return;
    if (["publish", "withdraw", "restore"].includes(action) && !window.confirm(`Подтвердить действие «${statusLabel(action)}» для релиза ${release.translation_version}?`)) return;
    try {
      await request(`/releases/${encodeURIComponent(release.id)}/actions`, token, {
        method: "POST",
        body: JSON.stringify({ action, ...(reason?.trim() ? { reason: reason.trim() } : {}) }),
      });
      setError("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить состояние релиза.");
    }
  };
  const purgeArchive = async (archive: ReleaseArchive) => {
    if (!token || !user.roles.includes("super_admin")) return;
    const reason = window.prompt("Укажите причину окончательной очистки архива:");
    if (!reason?.trim()) return;
    if (!window.confirm("Удалить архивный снимок и зашифрованный файл? Запись аудита останется.")) return;
    try {
      await request(`/release-archives/${archive.id}/purge`, token, { method: "POST", body: JSON.stringify({ reason: reason.trim() }) });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось очистить архив.");
    }
  };
  const toggleRole = async (partner: PartnerUser, role: string) => {
    if (!token || !user.roles.includes("super_admin")) return;
    const enabled = !partner.roles.includes(role);
    if (["publisher", "reviewer", "admin", "super_admin"].includes(role) && !window.confirm(`${enabled ? "Назначить" : "Снять"} роль «${roleLabel(role)}» для ${partner.email}?`)) return;
    try {
      await request(`/admin/users/${partner.id}/roles/${role}`, token, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      setRoleDrafts((current) => {
        const next = { ...current };
        delete next[partner.id];
        return next;
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить роль пользователя.");
    }
  };
  const toggleScope = async (partner: PartnerUser, gameId: string, role: string) => {
    if (!token || (!user.roles.includes("admin") && !user.roles.includes("super_admin"))) return;
    const active = partner.title_scopes.some((scope) => scope.game_id === gameId && scope.role === role);
    try {
      await request(`/admin/users/${partner.id}/title-scopes/${gameId}`, token, {
        method: "PATCH",
        body: JSON.stringify({ role, enabled: !active }),
      });
      setSuccessMessage(`${active ? "Снят" : "Назначен"} доступ «${roleLabel(role)}» к игре «${gameName(gameId)}» для ${partner.email}.`);
      setError("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить доступ к игре.");
    }
  };
  const createPartner = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    try {
      const result = await request<{ setup_email_sent: boolean }>("/admin/users", token, {
        method: "POST",
        body: JSON.stringify({ email: partnerForm.email, role: partnerForm.role }),
      });
      setPartnerForm({ email: "", role: "translator" });
      setPartnerFormOpen(false);
      setSuccessMessage(result.setup_email_sent
        ? "Приглашение отправлено. Сотрудник подтвердит почту и запросит ссылку для установки пароля."
        : "Учётная запись создана без доступа к входу. Письмо не отправлено; повторите отправку после восстановления почты.");
      setError("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось создать учётную запись партнёра.");
    }
  };
  const resendStaffInvitation = async (partner: PartnerUser) => {
    if (!token || resendingUserId) return;
    setResendingUserId(partner.id);
    try {
      await request(`/admin/users/${encodeURIComponent(partner.id)}/resend-verification`, token, { method: "POST", body: JSON.stringify({}) });
      setSuccessMessage(`Приглашение повторно отправлено на ${partner.email}.`);
      setError("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось повторно отправить приглашение.");
    } finally {
      setResendingUserId("");
    }
  };
  const toggleAccountActive = async (partner: PartnerUser) => {
    if (!token || partner.id === user.id) return;
    const active = !partner.account_active;
    const action = active ? "возобновить доступ" : "приостановить вход и завершить все сессии";
    if (!window.confirm(`Вы действительно хотите ${action} для ${partner.email}?`)) return;
    try {
      await request(`/admin/users/${encodeURIComponent(partner.id)}/active`, token, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      });
      setSuccessMessage(active ? `Доступ для ${partner.email} возобновлён.` : `Доступ для ${partner.email} приостановлен; сессии отозваны.`);
      setError("");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить состояние учётной записи.");
    }
  };
  const loadPackageFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    const expectedNames = ["manifest.json", "ciphertext.base64url", "data-key.base64url"];
    const filesByName = new Map<string, File>();
    for (const file of files) filesByName.set(file.name, file);
    if (files.length !== expectedNames.length || expectedNames.some((name) => !filesByName.has(name))) {
      setError("Выберите ровно три файла пакета: manifest.json, ciphertext.base64url и data-key.base64url.");
      setPackageFilesLabel("");
      return;
    }
    try {
      const manifestText = (await filesByName.get("manifest.json")!.text()).trim();
      const manifest = JSON.parse(manifestText) as { package_id?: string; game_id?: string; required_game_version?: string; package_version?: string; tier?: string; signature?: unknown };
      const ciphertextBase64 = (await filesByName.get("ciphertext.base64url")!.text()).trim();
      const dataKeyBase64 = (await filesByName.get("data-key.base64url")!.text()).trim();
      if (!manifest.package_id || !manifest.game_id || !manifest.required_game_version || !manifest.package_version || !manifest.tier || !manifest.signature) {
        throw new Error("В манифесте отсутствуют обязательные поля или подпись.");
      }
      if (!/^[A-Za-z0-9_-]+$/.test(ciphertextBase64) || !/^[A-Za-z0-9_-]{43}$/.test(dataKeyBase64)) {
        throw new Error("Кодировка шифротекста или ключа пакета неверна.");
      }
      setPackageForm({
        game_id: manifest.game_id,
        game_version: manifest.required_game_version,
        translation_version: manifest.package_version,
        package_id: manifest.package_id,
        tier: manifest.tier,
        manifest: manifestText,
        ciphertext_base64: ciphertextBase64,
        data_key_base64: dataKeyBase64,
      });
      setPackageFilesLabel("Загружены manifest.json, ciphertext.base64url и data-key.base64url.");
      setError("");
    } catch (reason) {
      setPackageFilesLabel("");
      setError(reason instanceof Error ? reason.message : "Не удалось прочитать файлы пакета.");
    }
  };
  const uploadPackage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    try {
      const manifest = JSON.parse(packageForm.manifest);
      let releaseId = packageReleaseId;
      if (!releaseId) {
        const existing = releases.find((candidate) => candidate.package_id === packageForm.package_id
          && candidate.game_id === packageForm.game_id
          && candidate.translation_version === packageForm.translation_version
          && candidate.tier === packageForm.tier
          && candidate.status === "uploaded"
          && candidate.compatibility?.kind === "exact"
          && candidate.compatibility.game_version === packageForm.game_version);
        if (existing) {
          releaseId = existing.id;
        } else {
          const created = await request<{ release: Release }>(`/games/${packageForm.game_id}/releases`, token, {
            method: "POST",
            body: JSON.stringify({
              compatibility: { kind: "exact", game_version: packageForm.game_version },
              translation_version: packageForm.translation_version,
              package_id: packageForm.package_id,
              tier: packageForm.tier,
            }),
          });
          releaseId = created.release.id;
        }
        setPackageReleaseId(releaseId);
      }
      await request(`/releases/${encodeURIComponent(releaseId)}/artifact`, token, {
        method: "POST",
        body: JSON.stringify({ manifest, ciphertext_base64: packageForm.ciphertext_base64, data_key_base64: packageForm.data_key_base64 }),
      });
      setPackageFormOpen(false);
      setPackageReleaseId("");
      setPackageFilesLabel("");
      setPackageForm({ game_id: "", game_version: "", translation_version: "", package_id: "", tier: "vip", manifest: "", ciphertext_base64: "", data_key_base64: "" });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить пакет перевода.");
    }
  };

  const saveIdentityRules = async (game: CatalogGame) => {
    if (!token || !elevated) return;
    const draft = identityDrafts[game.id] ?? { executables: "", files: "" };
    try {
      await request(`/admin/games/${game.id}/identity`, token, {
        method: "PATCH",
        body: JSON.stringify({
          identity_rules: {
            executable_names: draft.executables.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
            required_files: draft.files.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
          },
        }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить правила проверки игры.");
    }
  };
  const saveMetadata = async (game: CatalogGame) => {
    if (!token || !elevated) return;
    const draft = metadataDrafts[game.id] ?? { title: game.title, author: game.author ?? "", description: game.description ?? "", cover_url: game.cover_url ?? "" };
    try {
      await request(`/admin/games/${game.id}/metadata`, token, {
        method: "PATCH",
        body: JSON.stringify(draft),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить карточку игры.");
    }
  };
  const createCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !elevated) return;
    try {
      await request("/admin/categories", token, {
        method: "POST",
        body: JSON.stringify({ slug: categoryForm.slug, name: categoryForm.name, sort_order: Number(categoryForm.sort_order) }),
      });
      setCategoryForm({ slug: "", name: "", sort_order: "100" });
      setCategoryFormOpen(false);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось создать категорию.");
    }
  };
  const saveCategory = async (category: CatalogCategory) => {
    if (!token || !elevated) return;
    const draft = categoryDrafts[category.id];
    if (!draft) return;
    try {
      await request(`/admin/categories/${encodeURIComponent(category.id)}`, token, {
        method: "PATCH",
        body: JSON.stringify(draft),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось обновить категорию.");
    }
  };
  const saveGameCategories = async (game: CatalogGame) => {
    if (!token || !elevated) return;
    try {
      await request(`/admin/games/${encodeURIComponent(game.id)}/categories`, token, {
        method: "PATCH",
        body: JSON.stringify({ category_ids: gameCategoryDrafts[game.id] ?? [] }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить категории игры.");
    }
  };
  const changeGameStatus = async (game: CatalogGame, status: string) => {
    if (!token || !elevated || status === game.status) return;
    if (status === "archived" && !window.confirm(`Снять игру «${game.title}» с каталога?`)) return;
    try {
      await request(`/admin/games/${encodeURIComponent(game.id)}/status`, token, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить состояние игры.");
    }
  };
  const reconcileSubscriptions = async () => {
    if (!token || !elevated || !window.confirm("Проверить и завершить подписки с истёкшим сроком?")) return;
    setOperationBusy(true);
    setOperationResult("");
    try {
      const result = await request<{ expired_user_ids: string[] }>("/admin/subscriptions/reconcile", token, { method: "POST", body: JSON.stringify({}) });
      setOperationResult(result.expired_user_ids.length
        ? `Обновлено подписок: ${result.expired_user_ids.length}.`
        : "Истёкших подписок нет.");
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось проверить сроки подписок.");
    } finally {
      setOperationBusy(false);
    }
  };
  const createChatThread = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    try {
      const result = await request<{ thread: ChatThread }>("/chat/threads", token, {
        method: "POST",
        body: JSON.stringify({
          space: chatSpace,
          visibility: chatThreadForm.visibility,
          ...(chatThreadForm.game_id ? { game_id: chatThreadForm.game_id } : {}),
        }),
      });
      setChatThreadFormOpen(false);
      setChatThreadForm({ visibility: "private", game_id: "" });
      setChatThreads((current) => [result.thread, ...current]);
      setSelectedThread(result.thread.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось создать переписку.");
    }
  };
  const sendChatMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !selectedThread || !chatMessageDraft.trim()) return;
    try {
      const result = await request<{ message: ChatMessage }>(`/chat/threads/${encodeURIComponent(selectedThread)}/messages`, token, {
        method: "POST",
        body: JSON.stringify({ body: chatMessageDraft.trim() }),
      });
      setChatMessages((current) => [...current, result.message]);
      setChatMessageDraft("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось отправить сообщение.");
    }
  };
  const createGameCard = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !elevated) return;
    try {
      const created = await request<{ game: CatalogGame }>("/admin/games", token, {
        method: "POST",
        body: JSON.stringify({
          id: gameForm.id || undefined,
          slug: gameForm.slug,
          title: gameForm.title,
          author: gameForm.author,
          description: gameForm.description,
          engine: "renpy",
          adapter_id: "renpy-memory-provider",
          identity_rules: {
            executable_names: gameForm.executables.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
            required_files: gameForm.files.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
          },
          download_source: gameForm.download_url.trim() ? {
            url: gameForm.download_url.trim(),
            display_name: gameForm.download_source_name.trim() || "Файлы игры",
            description: gameForm.download_description.trim() || undefined,
          } : undefined,
          category_ids: gameForm.category_ids,
          subscription_tier: gameForm.tier,
        }),
      });
      setGameForm({ id: "", slug: "", title: "", author: "", description: "", executables: "", files: "", download_url: "", download_source_name: "", download_description: "", tier: "free", category_ids: [] });
      setGameFormOpen(false);
      await reload();
      setArtworkEditorGameId(created.game.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось создать карточку игры.");
    }
  };
  const createSourceProposal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !sourceForm.game_id) return;
    try {
      await request(`/games/${encodeURIComponent(sourceForm.game_id)}/sources`, token, {
        method: "POST",
        body: JSON.stringify({
          type: sourceForm.type,
          display_name: sourceForm.display_name,
          url: sourceForm.url,
          description: sourceForm.description || undefined,
        }),
      });
      setSourceForm((current) => ({ ...current, display_name: "", url: "", description: "" }));
      setSourceFormOpen(false);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось предложить источник.");
    }
  };
  const changeSourceStatus = async (source: GameSource, status: "approved" | "rejected" | "archived") => {
    if (!token || !elevated) return;
    try {
      await request(`/sources/${encodeURIComponent(source.id)}/status`, token, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить статус источника.");
    }
  };
  const changeBugStatus = async (report: BugReport, status: BugReportStatus) => {
    if (!token || report.status === status) return;
    const resolutionReleaseId = resolutionDrafts[report.id] || report.resolution_release_id || releases.find((release) => release.game_id === report.game_id && release.status === "published" && release.compatibility?.kind === "exact" && release.compatibility.game_version?.trim() === report.game_version.trim())?.id;
    if (status === "released" && !resolutionReleaseId) {
      setError("Сначала выберите или опубликуйте перевод для точной версии игры.");
      return;
    }
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(report.id)}/status`, token, {
        method: "PATCH",
        body: JSON.stringify({ status, resolution_release_id: resolutionReleaseId }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось изменить статус обращения.");
    }
  };
  const openSupportReport = async (report: BugReport) => {
    if (!token) return;
    try {
      const detail = await request<BugReport>(`/admin/bug-reports/${encodeURIComponent(report.id)}`, token);
      setSelectedSupportReport(detail);
      setSupportAssigneeDraft(detail.assigned_user_id ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось открыть обращение.");
    }
  };
  const claimSupportReport = async (report: BugReport) => {
    if (!token) return;
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(report.id)}/claim`, token, { method: "POST", body: JSON.stringify({}) });
      await reload();
      await openSupportReport(report);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось взять обращение в работу."); }
  };
  const assignSupportReport = async () => {
    if (!token || !selectedSupportReport) return;
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(selectedSupportReport.id)}/assignment`, token, { method: "PATCH", body: JSON.stringify({ user_id: supportAssigneeDraft || null }) });
      await reload();
      await openSupportReport(selectedSupportReport);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось назначить обращение."); }
  };
  const sendSupportMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !selectedSupportReport || !supportReplyDraft.trim()) return;
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(selectedSupportReport.id)}/messages`, token, { method: "POST", body: JSON.stringify({ visibility: supportMessageVisibility, description: supportReplyDraft.trim() }) });
      setSupportReplyDraft("");
      setSupportMessageVisibility("public");
      await reload();
      await openSupportReport(selectedSupportReport);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось отправить сообщение."); }
  };
  const archiveSupportReport = async (report: BugReport, archived: boolean) => {
    if (!token) return;
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(report.id)}/archive`, token, { method: "PATCH", body: JSON.stringify({ archived }) });
      setSelectedSupportReport(null);
      await reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось изменить архив обращения."); }
  };
  const purgeSupportReport = async (report: BugReport) => {
    if (!token || !user.roles.includes("super_admin")) return;
    const reason = window.prompt("Укажите причину окончательного удаления обращения:");
    if (!reason || reason.trim().length < 10) return;
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(report.id)}/purge`, token, { method: "DELETE", body: JSON.stringify({ reason: reason.trim() }) });
      setSelectedSupportReport(null);
      await reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось удалить обращение."); }
  };

  const pendingApprovals = useMemo(() => approvals.filter((approval) => approval.status === "pending"), [approvals]);
  const gameName = (gameId: string) => games.find((game) => game.id === gameId)?.title ?? gameId;
  const notificationGroups = useMemo(() => {
    const grouped = new Map<string, Notification[]>();
    for (const notification of notifications) {
      grouped.set(notification.game_id, [...(grouped.get(notification.game_id) ?? []), notification]);
    }
    return [...grouped.entries()];
  }, [notifications]);
  const filteredUsers = useMemo(() => {
    const query = userSearch.trim().toLowerCase();
    if (!query) return partners;
    return partners.filter((partner) => partner.email.toLowerCase().includes(query)
      || partner.id.toLowerCase().includes(query)
      || partner.roles.some((role) => roleLabel(role).toLowerCase().includes(query)));
  }, [partners, userSearch]);
  const selectedChatAccess = chatSpaces.find((item) => item.space === chatSpace);
  const selectedChatThread = chatThreads.find((thread) => thread.id === selectedThread);
  const filteredReleases = releaseFilter === "all" ? releases : releases.filter((release) => release.status === releaseFilter);
  const elevated = user.roles.includes("admin") || user.roles.includes("super_admin");
  if (!token) return <LoginView email={email} password={password} error={loginError} onEmail={setEmail} onPassword={setPassword} onSubmit={signIn} />;

  return (
    <div className="admin-shell">
      <aside>
        <div className="admin-brand"><span>◌</span><b>Luma<span>TL</span></b><small>control room</small></div>
        <p className="admin-label">Обзор</p>
        <AdminNav icon={<LayoutDashboard size={16} />} text="Панель" section="dashboard" activeSection={activeSection} />
        <AdminNav icon={<BookOpen size={16} />} text="Игры" section="games" activeSection={activeSection} />
        <AdminNav icon={<Package size={16} />} text="Переводы" section="releases" activeSection={activeSection} />
        <AdminNav icon={<Users size={16} />} text="Пользователи и доступ" section="people" activeSection={activeSection} />
        <AdminNav icon={<MessageSquare size={16} />} text="Поддержка и чат" section="support" activeSection={activeSection} />
        <p className="admin-label second">Система</p>
        <AdminNav icon={<Archive size={16} />} text="Архив релизов" section="archives" activeSection={activeSection} />
        {elevated && <AdminNav icon={<RefreshCw size={16} />} text="Операции" section="operations" activeSection={activeSection} />}
        {elevated && <AdminNav icon={<ClipboardList size={16} />} text="Журнал аудита" section="audit" activeSection={activeSection} />}
        <AdminNav icon={<Settings size={16} />} text="Настройки" section="settings" activeSection={activeSection} />
        <div className="admin-user"><CircleUserRound size={20} /><span><b>Сотрудник авторизован</b><small>{user.roles.map(roleLabel).join(", ") || "рабочее пространство"}</small></span><ChevronRight size={14} /></div>
      </aside>
      <main>
        <header><div><span className="crumb">LumaTL / Панель управления</span><h1>{({ dashboard: "Обзор рабочей области", games: "Каталог игр", releases: "Переводы и релизы", people: "Пользователи и доступ", support: "Поддержка и чат", archives: "Архив релизов", operations: "Операции API", audit: "Журнал аудита", settings: "Настройки панели" } satisfies Record<AdminSection, string>)[activeSection]}</h1></div><div className="admin-header-right"><a className="search-button" href={`${publicApiBase}/ready`} target="_blank" rel="noreferrer"><Search size={16} />Состояние API</a><button className="filter-button" onClick={() => void signOut()}>Выйти</button><div className="admin-avatar">LT</div></div></header>
        <div className="admin-content" data-active-section={activeSection}>
          {error && <div className="global-error" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")}>Закрыть</button></div>}
          {successMessage && <div className="global-success" role="status"><span>{successMessage}</span><button type="button" onClick={() => setSuccessMessage("")}>Закрыть</button></div>}
          <section id="admin-section-dashboard" data-admin-screen="dashboard" hidden={activeSection !== "dashboard"} className="admin-section dashboard-section">
            <div className="dashboard-heading"><div><p className="eyebrow">Обзор проверок</p><h2>Пакеты переводов</h2></div>{(elevated || user.roles.includes("publisher")) && <button className="create-button" onClick={() => setPackageFormOpen((open) => !open)}><Plus size={16} />Новый пакет</button>}</div>
            {packageFormOpen && <form className="package-form" onSubmit={uploadPackage}><div className="table-heading"><div><h3>Загрузить зашифрованный релиз</h3><span>Принимаются только манифест, шифротекст и ключ релиза.</span></div><button type="button" className="text-button" onClick={() => setPackageFormOpen(false)}>Закрыть</button></div><div className="package-form-grid"><label>Игра<select required value={packageForm.game_id} onChange={(event) => setPackageForm({ ...packageForm, game_id: event.target.value })}><option value="">Выберите игру</option>{games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}</select></label><label>Версия игры<input required value={packageForm.game_version} onChange={(event) => setPackageForm({ ...packageForm, game_version: event.target.value })} placeholder="3" /></label><label>Версия перевода<input required value={packageForm.translation_version} onChange={(event) => setPackageForm({ ...packageForm, translation_version: event.target.value })} placeholder="1.0.0" /></label><label>ID пакета<input required value={packageForm.package_id} onChange={(event) => setPackageForm({ ...packageForm, package_id: event.target.value })} placeholder="aurora-v3-1" /></label><label>Уровень<select value={packageForm.tier} onChange={(event) => setPackageForm({ ...packageForm, tier: event.target.value })}><option value="free">Free</option><option value="vip">VIP</option><option value="premium">Premium</option></select></label></div><label>Файлы пакета<input aria-label="Файлы пакета" type="file" multiple accept=".json,.base64url" onChange={(event) => void loadPackageFiles(event)} /></label>{packageFilesLabel && <p className="package-files-ready">{packageFilesLabel}</p>}<div className="package-form-actions"><button className="create-button" type="submit" disabled={!packageForm.manifest || !packageForm.ciphertext_base64 || !packageForm.data_key_base64}>Проверить и загрузить</button></div></form>}
            <div className="stats">
              <Stat label="Релизов" value={String(releases.length)} change={loading ? "Обновление" : "Данные API"} />
              <Stat label="Ожидают решения" value={String(pendingApprovals.length).padStart(2, "0")} change={pendingApprovals.length ? "Нужно проверить" : "Ожиданий нет"} warn={pendingApprovals.length > 0} />
              <Stat label="События" value={String(notifications.length).padStart(2, "0")} change={`Обращений: ${bugReports.length}`} warn={bugReports.some((report) => report.status === "new")} />
              {elevated && <Stat label="Игр в каталоге" value={String(games.length)} change={`${games.filter((game) => game.status === "published").length} опубликовано`} />}
              {elevated && <Stat label="Учётных записей" value={String(partners.length)} change="Пользователи и команда" />}
            </div>
          </section>
          <section id="admin-section-releases" data-admin-screen="releases" hidden={activeSection !== "releases"} className="table-section admin-section">
            <div className="table-heading"><div><h3>Релизы переводов</h3><span>Точный номер версии игры и журналируемые переходы состояния</span></div><label className="inline-filter">Статус<select className="filter-button" value={releaseFilter} onChange={(event) => setReleaseFilter(event.target.value)}><option value="all">Все</option>{["draft", "uploaded", "validating", "pending_review", "approved", "published", "rejected", "withdrawn", "archived", "quarantined"].map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</select></label></div>
            <table><thead><tr><th>Пакет</th><th>Уровень</th><th>Статус</th><th>Публикация</th><th>Действия</th></tr></thead><tbody>
            {filteredReleases.map((release) => <tr key={release.id}><td><div className="package-name"><div className="package-icon">{gameName(release.game_id).slice(0, 2).toUpperCase()}</div><span><b>{gameName(release.game_id)}</b><small>{release.translation_version} · {release.compatibility?.kind === "exact" ? `игра ${release.compatibility.game_version}` : "отпечаток"}</small></span></div></td><td><span className={`admin-tier ${release.tier}`}>{release.tier}</span></td><td><span className={`status ${release.status}`}><i />{statusLabel(release.status)}</span></td><td className="date">{release.published_at ? new Date(release.published_at).toLocaleDateString("ru-RU") : "—"}</td><td><div className="release-actions">{releaseActionsFor(release, elevated, user.roles, user.id ?? "").map((action) => <button key={action} className={action === "approve" || action === "publish" || action === "submit_for_review" ? "approve-button" : "filter-button"} onClick={() => void performReleaseAction(release, action)}>{action === "approve" && <Check size={13} />}{statusLabel(action)}</button>)}{!releaseActionsFor(release, elevated, user.roles, user.id ?? "").length && <span className="date">Нет действий</span>}</div></td></tr>)}
              {!filteredReleases.length && <tr><td colSpan={5} className="empty-cell">Релизы с таким статусом не найдены.</td></tr>}
            </tbody></table>
          </section>
          <section id="admin-section-games" data-admin-screen="games" hidden={activeSection !== "games"} className="approval-section admin-section"><div className="table-heading"><div><h3>Каталог и карточки игр</h3><span>Управляйте категориями, публикацией, описанием и проверкой установки игры.</span></div>{elevated && <div className="section-actions"><button className="filter-button" onClick={() => setCategoryFormOpen((open) => !open)}><Tag size={12} />Категория</button><button className="filter-button" onClick={() => setGameFormOpen((open) => !open)}><Plus size={12} />Игра</button></div>}</div>
            {categoryFormOpen && elevated && <form className="category-form" onSubmit={createCategory}><label>Slug<input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={categoryForm.slug} onChange={(event) => setCategoryForm({ ...categoryForm, slug: event.target.value })} placeholder="interactive-fiction" /></label><label>Название<input required value={categoryForm.name} onChange={(event) => setCategoryForm({ ...categoryForm, name: event.target.value })} placeholder="Интерактивная проза" /></label><label>Порядок<input required type="number" min="0" max="100000" value={categoryForm.sort_order} onChange={(event) => setCategoryForm({ ...categoryForm, sort_order: event.target.value })} /></label><button className="create-button" type="submit">Создать категорию</button></form>}
            {categories.length > 0 && <div className="category-list"><div className="subsection-heading"><b>Категории каталога</b><small>Выключенная категория скрывается в публичном каталоге, но остаётся у назначенных игр.</small></div>{categories.map((category) => { const draft = categoryDrafts[category.id] ?? { name: category.name, sort_order: category.sort_order, active: category.active }; return <div className="category-admin-row" key={category.id}><span className="category-slug">{category.slug}</span><input aria-label={`Название категории ${category.slug}`} value={draft.name} onChange={(event) => setCategoryDrafts((current) => ({ ...current, [category.id]: { ...draft, name: event.target.value } }))} /><input aria-label={`Порядок категории ${category.slug}`} type="number" min="0" max="100000" value={draft.sort_order} onChange={(event) => setCategoryDrafts((current) => ({ ...current, [category.id]: { ...draft, sort_order: Number(event.target.value) } }))} /><label className="toggle-label"><input type="checkbox" checked={draft.active} onChange={(event) => setCategoryDrafts((current) => ({ ...current, [category.id]: { ...draft, active: event.target.checked } }))} />В каталоге</label><button className="filter-button" onClick={() => void saveCategory(category)}>Сохранить</button></div>; })}</div>}
            {gameFormOpen && <form className="game-card-form" onSubmit={createGameCard}><input value={gameForm.id} onChange={(event) => setGameForm({ ...gameForm, id: event.target.value })} placeholder="ID (необязательно)" /><input required value={gameForm.slug} onChange={(event) => setGameForm({ ...gameForm, slug: event.target.value })} placeholder="the-fixer" /><input required value={gameForm.title} onChange={(event) => setGameForm({ ...gameForm, title: event.target.value })} placeholder="The Fixer" /><input value={gameForm.author} onChange={(event) => setGameForm({ ...gameForm, author: event.target.value })} placeholder="Автор / студия" /><textarea value={gameForm.description} onChange={(event) => setGameForm({ ...gameForm, description: event.target.value })} placeholder="Описание игры" /><textarea required value={gameForm.executables} onChange={(event) => setGameForm({ ...gameForm, executables: event.target.value })} placeholder={"TheFixer.exe\nTheFixer-32.exe"} /><textarea required value={gameForm.files} onChange={(event) => setGameForm({ ...gameForm, files: event.target.value })} placeholder={"game/script_version.txt"} /><select value={gameForm.tier} onChange={(event) => setGameForm({ ...gameForm, tier: event.target.value })}><option value="free">Free</option><option value="vip">VIP</option><option value="premium">Premium</option></select><fieldset className="category-checks game-download-source"><legend>Источник файлов игры · необязательно</legend><label>Ссылка (HTTPS)<input type="url" value={gameForm.download_url} onChange={(event) => setGameForm({ ...gameForm, download_url: event.target.value })} placeholder="itch.io, Google Drive, сайт команды…" /></label><label>Название источника<input value={gameForm.download_source_name} onChange={(event) => setGameForm({ ...gameForm, download_source_name: event.target.value })} placeholder="Google Drive, itch.io…" /></label><label>Описание для игрока<input value={gameForm.download_description} onChange={(event) => setGameForm({ ...gameForm, download_description: event.target.value })} placeholder="Windows · версия 1.2" /></label><small className="form-note">Лаунчер откроет указанную ссылку. Файлы могут храниться у любой внешней площадки.</small></fieldset><fieldset className="category-checks"><legend>Категории</legend>{categories.filter((category) => category.active).map((category) => <label key={category.id}><input type="checkbox" checked={gameForm.category_ids.includes(category.id)} onChange={(event) => setGameForm((current) => ({ ...current, category_ids: event.target.checked ? [...current.category_ids, category.id] : current.category_ids.filter((id) => id !== category.id) }))} />{category.name}</label>)}</fieldset><div className="game-create-actions"><small>После создания черновика откроется настройка четырёх мест показа: баннер библиотеки, каталог сайта, каталог Лаунчера и окно игры.</small><button className="create-button" type="submit">Создать черновик и перейти к изображениям</button></div></form>}
            {games.length ? games.map((game) => {
              const draft = identityDrafts[game.id] ?? { executables: "", files: "" };
              const metadata = metadataDrafts[game.id] ?? { title: game.title, author: game.author ?? "", description: game.description ?? "", cover_url: game.cover_url ?? "" };
              const categoryIds = gameCategoryDrafts[game.id] ?? game.category_ids ?? [];
              return <div className="game-admin-card" key={game.id}>
                <div className="game-admin-heading"><div><b>{game.title}</b><small>{game.slug} · {game.id} · {game.engine ?? "движок"} · {game.subscription_tier?.toUpperCase() ?? "FREE"}</small></div><div className="game-admin-header-actions"><label>Статус<select value={game.status} disabled={!elevated} onChange={(event) => void changeGameStatus(game, event.target.value)}><option value="draft">Черновик</option><option value="published">Опубликована</option><option value="archived">В архиве</option></select></label>{elevated && <button type="button" className="filter-button" onClick={() => setArtworkEditorGameId((current) => current === game.id ? null : game.id)}>{artworkEditorGameId === game.id ? "Закрыть изображения" : "Изображения"}</button>}</div></div>
                <div className="game-category-editor"><b>Категории</b><div className="category-check-list">{categories.map((category) => <label key={category.id}><input type="checkbox" disabled={!elevated} checked={categoryIds.includes(category.id)} onChange={(event) => setGameCategoryDrafts((current) => ({ ...current, [game.id]: event.target.checked ? [...categoryIds, category.id] : categoryIds.filter((id) => id !== category.id) }))} />{category.name}{!category.active && <small> · выключена</small>}</label>)}</div>{elevated && <button className="filter-button" onClick={() => void saveGameCategories(game)}>Сохранить категории</button>}</div>
                <div className="identity-row"><label>Название игры<input readOnly={!elevated} value={metadata.title} onChange={(event) => setMetadataDrafts((current) => ({ ...current, [game.id]: { ...metadata, title: event.target.value } }))} /></label><label>Автор<input readOnly={!elevated} value={metadata.author} onChange={(event) => setMetadataDrafts((current) => ({ ...current, [game.id]: { ...metadata, author: event.target.value } }))} placeholder="Студия или автор" /></label><label>Описание<textarea readOnly={!elevated} value={metadata.description} onChange={(event) => setMetadataDrafts((current) => ({ ...current, [game.id]: { ...metadata, description: event.target.value } }))} placeholder="Краткое описание игры" /></label><label>Имя исполняемого файла<textarea readOnly={!elevated} value={draft.executables} onChange={(event) => setIdentityDrafts((current) => ({ ...current, [game.id]: { ...draft, executables: event.target.value } }))} placeholder={"Aurora.exe"} /></label><label>Обязательные файлы<textarea readOnly={!elevated} value={draft.files} onChange={(event) => setIdentityDrafts((current) => ({ ...current, [game.id]: { ...draft, files: event.target.value } }))} placeholder={"Aurora/game/script_version.txt"} /></label>{elevated && <div className="game-save-actions"><button className="filter-button" onClick={() => void saveMetadata(game)}>Сохранить карточку</button><button className="filter-button" onClick={() => void saveIdentityRules(game)}>Сохранить правила</button></div>}</div>
                {artworkEditorGameId === game.id && <ArtworkEditor game={game} onClose={() => setArtworkEditorGameId(null)} onSaved={(updated) => setGames((current) => current.map((item) => item.id === updated.id ? { ...item, artwork: updated.artwork } : item))} />}
              </div>;
            }) : <p className="empty-state">Игры в каталоге пока не добавлены.</p>}
          </section>
          <section data-admin-screen="games" hidden={activeSection !== "games"} className="approval-section"><div className="table-heading"><div><h3>Запросы на проверку</h3><span>Действия издателей подтверждает отдельный администратор.</span></div><FileCheck2 size={18} /></div>
            {pendingApprovals.length ? pendingApprovals.map((approval) => <div className="approval-row" key={approval.id}><span><b>{statusLabel(approval.kind)}</b><small>{gameName(approval.game_id)} · запросил: {approval.requested_by}</small></span><div>{elevated ? <><button className="approve-button" onClick={() => void decide(approval, "approve")}><Check size={13} />Одобрить</button><button className="reject-button" onClick={() => void decide(approval, "reject")}><X size={13} />Отклонить</button></> : <span className="date">Ожидает решения администратора</span>}</div></div>) : <p className="empty-state">Нет ожидающих запросов. Архив сохраняет историю изменений.</p>}
          </section>
          <section data-admin-screen="games" hidden={activeSection !== "games"} className="approval-section"><div className="table-heading"><div><h3>Источники игр</h3><span>Ссылки на файлы, магазины, разработчиков и проекты проверяются перед публикацией.</span></div><div><BookOpen size={18} />{(elevated || user.roles.includes("publisher") || user.roles.includes("translator")) && <button className="filter-button" onClick={() => setSourceFormOpen((open) => !open)}><Plus size={12} />Источник</button>}</div></div>
            {sourceFormOpen && <form className="source-form" onSubmit={createSourceProposal}><select required value={sourceForm.game_id} onChange={(event) => setSourceForm({ ...sourceForm, game_id: event.target.value })}><option value="">Выберите игру</option>{games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}</select><select value={sourceForm.type} onChange={(event) => setSourceForm({ ...sourceForm, type: event.target.value })}><option value="download">Файлы игры</option><option value="official_store">Официальный магазин</option><option value="developer">Разработчик</option><option value="publisher">Издатель</option><option value="project">Проект перевода</option><option value="other">Другое</option></select><input required value={sourceForm.display_name} onChange={(event) => setSourceForm({ ...sourceForm, display_name: event.target.value })} placeholder="Название источника" /><input required type="url" value={sourceForm.url} onChange={(event) => setSourceForm({ ...sourceForm, url: event.target.value })} placeholder="https://..." /><input value={sourceForm.description} onChange={(event) => setSourceForm({ ...sourceForm, description: event.target.value })} placeholder="Краткое описание (необязательно)" /><button className="create-button" type="submit">Предложить источник</button></form>}
            {sources.length ? sources.map((source) => <div className="approval-row" key={source.id}><span><b>{source.display_name}</b><small>{gameName(source.game_id)} · {statusLabel(source.type)} · {statusLabel(source.status)} · добавил: {source.added_by}</small><a className="source-url" href={source.url} target="_blank" rel="noreferrer">{source.url}</a></span><div>{source.status === "pending" && <span className="date">Ожидает проверки</span>}{elevated && source.status !== "approved" && <button className="approve-button" onClick={() => void changeSourceStatus(source, "approved")}><Check size={13} />Одобрить</button>}{elevated && source.status === "approved" && <button className="reject-button" onClick={() => void changeSourceStatus(source, "archived")}><Archive size={13} />В архив</button>}{elevated && source.status === "pending" && <button className="reject-button" onClick={() => void changeSourceStatus(source, "rejected")}><X size={13} />Отклонить</button>}</div></div>) : <p className="empty-state">Нет предложенных источников.</p>}
          </section>
          <section id="admin-section-support" data-admin-screen="support" hidden={activeSection !== "support"} className="approval-section admin-section">
            <div className="table-heading"><div><h3>Очередь обращений</h3><span>Заявки показаны только в пределах ваших прав на категорию и игру.</span></div><Users size={18} /></div>
            <div className="support-queue-filters"><select aria-label="Фильтр по игре" value={supportFilters.game_id} onChange={(event) => setSupportFilters({ ...supportFilters, game_id: event.target.value })}><option value="">Все игры</option>{games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}</select><select aria-label="Фильтр по категории" value={supportFilters.category} onChange={(event) => setSupportFilters({ ...supportFilters, category: event.target.value })}><option value="">Все категории</option><option value="missing_translation">Не найден перевод</option><option value="translation_error">Ошибка перевода</option><option value="translation_not_applied">Перевод не применяется</option><option value="game_wont_launch">Игра не запускается</option><option value="folder_selection">Проблема с папкой</option><option value="after_update">После обновления</option><option value="other">Другое</option></select><select aria-label="Фильтр по статусу" value={supportFilters.status} onChange={(event) => setSupportFilters({ ...supportFilters, status: event.target.value })}><option value="">Все статусы</option>{bugStatusOptions.map((status) => <option value={status} key={status}>{statusLabel(status)}</option>)}</select><select aria-label="Фильтр по ответственному" value={supportFilters.assigned_user_id} onChange={(event) => setSupportFilters({ ...supportFilters, assigned_user_id: event.target.value })}><option value="">Любой ответственный</option><option value="unassigned">Без ответственного</option>{partners.map((partner) => <option key={partner.id} value={partner.id}>{partner.email}</option>)}</select><label className="support-archived-filter"><input type="checkbox" checked={supportFilters.include_archived} onChange={(event) => setSupportFilters({ ...supportFilters, include_archived: event.target.checked })} />Архив</label><button className="filter-button" onClick={() => token && void load(token, 1, supportFilters)}>Применить</button></div>
            {bugReports.map((report) => {
              const canWrite = user.roles.some((role) => ["translator", "publisher", "moderator", "admin", "super_admin"].includes(role));
              const compatibleReleases = releases.filter((release) => release.game_id === report.game_id && release.status === "published" && release.compatibility?.kind === "exact" && release.compatibility.game_version?.trim() === report.game_version.trim());
              const resolutionId = resolutionDrafts[report.id] ?? report.resolution_release_id ?? compatibleReleases[0]?.id ?? "";
              const diagnosticFields = report.diagnostic_consent === true && Boolean(report.original_text || report.translated_text || report.translation_key);
              const selected = selectedSupportReport?.id === report.id;
              return <article className="approval-row bug-report-row" key={report.id}>
                <div className="bug-report-summary"><b>{report.title}</b><small>{gameName(report.game_id)} · {bugCategoryLabels[report.category ?? "other"]} · версия {report.game_version} · {statusLabel(report.status)}{report.assigned_user_id ? ` · ответственный ${report.assigned_user_id}` : " · не назначено"} · {new Date(report.created_at).toLocaleDateString("ru-RU")}</small>
                  {report.description && <p>{report.description}</p>}
                  {report.attachments?.length ? <ul className="bug-attachments" aria-label="Вложения обращения">{report.attachments.map((attachment) => <li key={attachment.id}><a href={`/api/admin/bug-reports/${encodeURIComponent(report.id)}/attachments/${encodeURIComponent(attachment.id)}`} download={attachment.file_name}><Paperclip size={14} /><span>{attachment.file_name}</span><small>{formatAttachmentSize(attachment.size_bytes)}</small></a></li>)}</ul> : null}
                  {report.messages?.length ? <small>Сообщений: {report.messages.length} · внутренних заметок: {report.messages.filter((message) => message.visibility === "internal").length}</small> : null}
                  {diagnosticFields && <details className="bug-diagnostics"><summary>Диагностические данные, разрешённые пользователем</summary>{report.original_text && <div><b>Исходный текст</b><pre>{report.original_text}</pre></div>}{report.translated_text && <div><b>Переведённый текст</b><pre>{report.translated_text}</pre></div>}{report.translation_key && <div><b>Ключ перевода</b><code>{report.translation_key}</code></div>}</details>}
                  {report.diagnostic_consent !== true && <small className="diagnostics-omitted">Пользователь не разрешил передачу диагностических данных.</small>}
                </div>
                <div className="bug-actions">{!report.assigned_user_id && canWrite && <button className="approve-button" onClick={() => void claimSupportReport(report)}>Взять</button>}<button className="filter-button" onClick={() => selected ? setSelectedSupportReport(null) : void openSupportReport(report)}>{selected ? "Свернуть" : "Открыть"}</button>{compatibleReleases.length > 0 && <select aria-label={`Релиз для обращения ${report.title}`} className="bug-status-select" value={resolutionId} onChange={(event) => setResolutionDrafts((current) => ({ ...current, [report.id]: event.target.value }))}><option value="">Релиз решения</option>{compatibleReleases.map((release) => <option key={release.id} value={release.id}>{release.translation_version}</option>)}</select>}{canWrite && !report.archived_at && <select aria-label={`Статус обращения ${report.title}`} className="bug-status-select" value={report.status} onChange={(event) => void changeBugStatus(report, event.target.value as BugReportStatus)}>{bugStatusOptions.map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}</select>}</div>
                {selected && selectedSupportReport && <div className="support-admin-detail"><div className="support-admin-toolbar"><b>Переписка · {selectedSupportReport.id}</b>{selectedSupportReport.eligible_assignees && (user.roles.includes("admin") || user.roles.includes("super_admin") || user.roles.includes("moderator")) && <div className="support-assign-controls"><select aria-label="Ответственный за обращение" value={supportAssigneeDraft} onChange={(event) => setSupportAssigneeDraft(event.target.value)}><option value="">Без ответственного</option>{selectedSupportReport.eligible_assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.email}</option>)}</select><button className="filter-button" onClick={() => void assignSupportReport()}>Назначить</button></div>}</div><div className="support-admin-messages"><article className="support-admin-message"><small>Обращение пользователя · {new Date(selectedSupportReport.created_at).toLocaleString("ru-RU")}</small><p>{selectedSupportReport.description}</p></article>{(selectedSupportReport.messages ?? []).map((message) => <article className={`support-admin-message ${message.visibility === "internal" ? "internal" : ""}`} key={message.id}><small>{message.visibility === "internal" ? "Внутренняя заметка" : "Публичный ответ"} · {message.author_user_id} · {new Date(message.created_at).toLocaleString("ru-RU")}</small><p>{message.body}</p></article>)}</div>{canWrite && !selectedSupportReport.archived_at && <form className="support-admin-compose" onSubmit={sendSupportMessage}><select aria-label="Вид сообщения" value={supportMessageVisibility} onChange={(event) => setSupportMessageVisibility(event.target.value as "public" | "internal")}><option value="public">Ответ пользователю</option><option value="internal">Внутренняя заметка</option></select><textarea required maxLength={20000} value={supportReplyDraft} onChange={(event) => setSupportReplyDraft(event.target.value)} placeholder="Сообщение по обращению…" /><button className="create-button" type="submit">Отправить</button></form>}<div className="support-admin-footer">{!selectedSupportReport.archived_at && ["fixed", "released", "duplicate", "wont_fix"].includes(selectedSupportReport.status) && <button className="filter-button" onClick={() => void archiveSupportReport(selectedSupportReport, true)}><Archive size={13} />В архив</button>}{selectedSupportReport.archived_at && selectedSupportReport.status === "fixed" && <button className="filter-button" onClick={() => void archiveSupportReport(selectedSupportReport, false)}>Вернуть в очередь</button>}{user.roles.includes("super_admin") && selectedSupportReport.archived_at && <button className="reject-button" onClick={() => void purgeSupportReport(selectedSupportReport)}><X size={13} />Удалить окончательно</button>}</div></div>}
              </article>;
            })}
            {!bugReports.length && <p className="empty-state">В этой очереди сейчас нет обращений.</p>}
            <div className="support-pagination"><span>{supportTotal} обращений · страница {supportPage} из {Math.max(1, Math.ceil(supportTotal / 25))}</span><div><button className="filter-button" disabled={supportPage <= 1} onClick={() => token && void load(token, supportPage - 1, supportFilters)}>Назад</button><button className="filter-button" disabled={supportPage >= Math.ceil(supportTotal / 25)} onClick={() => token && void load(token, supportPage + 1, supportFilters)}>Дальше</button></div></div>
          </section>
          <section data-admin-screen="support" hidden={activeSection !== "support"} className="approval-section"><div className="table-heading"><div><h3>Уведомления</h3><span>Обращения сгруппированы по игре и назначенной команде.</span></div><FileCheck2 size={18} /></div>
            {notificationGroups.length ? notificationGroups.map(([gameId, items]) => <div className="approval-row" key={gameId}><span><b>{gameName(gameId)}</b><small>Уведомлений: {items.length} · обращения: {items.map((item) => item.report_id).join(", ")}</small></span><span className="date">{statusLabel(items[0]?.kind ?? "")}</span></div>) : <p className="empty-state">Нет уведомлений для назначенных игр.</p>}
          </section>
          <section data-admin-screen="support" hidden={activeSection !== "support"} className="approval-section chat-section"><div className="table-heading"><div><h3>Командные переписки</h3><span>Доступные пространства и переписки по ролям текущего сотрудника.</span></div><div className="section-actions"><select className="filter-button" aria-label="Пространство чата" value={chatSpace} onChange={(event) => setChatSpace(event.target.value as ChatSpace)}>{chatSpaces.map((item) => <option key={item.space} value={item.space}>{chatSpaceLabels[item.space]}</option>)}</select>{selectedChatAccess?.permissions.can_write && <button className="filter-button" onClick={() => setChatThreadFormOpen((open) => !open)}><Plus size={12} />Новая переписка</button>}</div></div>
            {chatThreadFormOpen && selectedChatAccess?.permissions.can_write && <form className="chat-thread-form" onSubmit={createChatThread}><label>Видимость<select value={chatThreadForm.visibility} onChange={(event) => setChatThreadForm({ ...chatThreadForm, visibility: event.target.value })}><option value="private">Только участники</option><option value="public">Общая</option></select></label><label>Игра (необязательно)<select value={chatThreadForm.game_id} onChange={(event) => setChatThreadForm({ ...chatThreadForm, game_id: event.target.value })}><option value="">Без игры</option>{games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}</select></label><button className="create-button" type="submit">Создать переписку</button></form>}
            <div className="chat-workspace"><div className="chat-thread-list">{chatThreads.map((thread) => <button type="button" key={thread.id} className={thread.id === selectedThread ? "chat-thread active" : "chat-thread"} onClick={() => setSelectedThread(thread.id)}><b>{thread.game_id ? gameName(thread.game_id) : `Переписка ${thread.id.slice(-8)}`}</b><small>{thread.visibility === "public" ? "Общая" : "Закрытая"} · {thread.id.slice(0, 20)}</small></button>)}{!chatThreads.length && <p className="empty-state">В этом пространстве пока нет переписок.</p>}</div><div className="chat-conversation">{selectedChatThread ? <><div className="chat-message-list">{chatMessages.map((message) => <article className="chat-message" key={message.id}><div><b>{message.author_user_id === user.id ? "Вы" : message.author_user_id}</b><time>{new Date(message.created_at).toLocaleString("ru-RU")}</time></div><p>{message.body}</p></article>)}{!chatMessages.length && <p className="empty-state">Сообщений пока нет.</p>}</div>{selectedChatAccess?.permissions.can_write && <form className="chat-compose" onSubmit={sendChatMessage}><textarea required maxLength={4000} value={chatMessageDraft} onChange={(event) => setChatMessageDraft(event.target.value)} placeholder="Сообщение для команды" /><button className="create-button" type="submit">Отправить</button></form>}</> : <p className="empty-state">Выберите переписку слева.</p>}</div></div>
          </section>
          <section id="admin-section-archives" data-admin-screen="archives" hidden={activeSection !== "archives"} className="approval-section admin-section"><div className="table-heading"><div><h3>Архив релизов</h3><span>Восстановление возвращает релиз на проверку; окончательная очистка доступна главному администратору.</span></div><Archive size={18} /></div>
            {archives.length ? archives.map((archive) => { const release = releases.find((item) => item.id === archive.release_id) ?? archive.snapshot; return <div className="approval-row" key={archive.id}><span><b>{gameName(release?.game_id ?? archive.release_id)} · {release?.translation_version ?? "версия недоступна"}</b><small>{new Date(archive.archived_at).toLocaleDateString("ru-RU")} · выполнил: {archive.archived_by}{archive.reason ? ` · ${archive.reason}` : ""}</small></span><div className="archive-actions">{release?.status === "archived" && <button className="approve-button" onClick={() => void performReleaseAction(release, "restore")}><RefreshCw size={13} />Восстановить</button>}{user.roles.includes("super_admin") && <button className="reject-button" onClick={() => void purgeArchive(archive)}><X size={13} />Очистить</button>}</div></div>; }) : <p className="empty-state">Архивных версий пока нет.</p>}
          </section>
          <section id="admin-section-people" data-admin-screen="people" hidden={activeSection !== "people"} className="approval-section admin-section"><div className="table-heading"><div><h3>Пользователи и доступ</h3><span>Все учётные записи, проверка почты, уровни доступа и назначения по играм.</span></div><div className="section-actions"><Users size={18} />{elevated && <button className="filter-button" onClick={() => setPartnerFormOpen((open) => !open)}><Plus size={12} />Учётная запись</button>}</div></div>
            {partnerFormOpen && elevated && <form className="partner-form" onSubmit={createPartner}><label>Почта<input required type="email" value={partnerForm.email} onChange={(event) => setPartnerForm({ ...partnerForm, email: event.target.value })} placeholder="staff@example.com" /></label><label>Основная роль<select value={partnerForm.role} onChange={(event) => setPartnerForm({ ...partnerForm, role: event.target.value })}><option value="translator">Переводчик</option><option value="publisher">Издатель</option><option value="reviewer">Редактор</option><option value="moderator">Модератор</option></select></label><button className="create-button" type="submit">Пригласить сотрудника</button><small className="form-note">Сотрудник подтверждает почту, затем сам запрашивает ссылку для установки пароля. Приглашение создаётся с Free; VIP/Premium назначаются только платёжным контуром. Клиентские аккаунты регистрируются через сайт.</small></form>}
            <div className="user-directory-toolbar"><label>Поиск по почте, ID или роли<input type="search" value={userSearch} onChange={(event) => setUserSearch(event.target.value)} placeholder="Например, translator или user@example.com" /></label><span>{filteredUsers.length} из {partners.length}</span></div>
            {filteredUsers.map((partner) => {
              const selectedRole = roleDrafts[partner.id] ?? "";
              const hasStaffRole = partner.roles.some((role) => ["translator", "publisher", "reviewer"].includes(role));
              return <article className="user-admin-card" key={partner.id}>
                <div className="user-admin-heading"><div><b>{partner.email}</b><small>ID: {partner.id} · почта: {partner.email_verified ? "подтверждена" : "не подтверждена"}</small></div><div><span className={`admin-tier ${partner.subscription_tier}`}>{partner.subscription_tier.toUpperCase()}</span><small>подписка: {statusLabel(partner.subscription_status)}</small></div></div>
                {!partner.email_verified && <div className="invitation-status"><span>Ожидает подтверждения почты</span>{elevated && <button className="filter-button" type="button" disabled={Boolean(resendingUserId)} onClick={() => void resendStaffInvitation(partner)}>{resendingUserId === partner.id ? "Отправка…" : "Повторить приглашение"}</button>}</div>}
                <div className="user-role-list">{partner.roles.map((role) => <span className="role-pill" key={role}>{roleLabel(role)}</span>)}</div>
                <p className="user-access-summary">Назначений на игры: {partner.title_scopes.length} · тариф: {partner.subscription_tier.toUpperCase()} · статус подписки: {statusLabel(partner.subscription_status)}</p>
                {elevated && partner.id !== user.id && <div className="account-state-controls"><span className={`account-state-${getUserLoginState(partner.account_active, Boolean(partner.email_verified))}`}>Вход: {getUserLoginStateLabel(getUserLoginState(partner.account_active, Boolean(partner.email_verified)))}</span><button className={partner.account_active ? "reject-button" : "approve-button"} type="button" onClick={() => void toggleAccountActive(partner)}>{partner.account_active ? "Приостановить доступ" : "Возобновить доступ"}</button></div>}
                {user.roles.includes("super_admin") && partner.id !== user.id && <div className="role-manager"><label>Роль<select value={selectedRole} onChange={(event) => setRoleDrafts((current) => ({ ...current, [partner.id]: event.target.value }))}><option value="">Выберите роль</option>{changeableStaffRoles.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}</select></label><button className="filter-button" type="button" disabled={!selectedRole} onClick={() => void toggleRole(partner, selectedRole)}>{selectedRole ? (partner.roles.includes(selectedRole) ? "Снять роль" : "Назначить роль") : "Выберите роль"}</button></div>}
                {elevated && hasStaffRole && <div className="user-scopes"><b>Доступ к играм</b><div className="scope-grid">{games.map((game) => <span className="scope-group" key={game.id}><small>{game.title}</small>{(["publisher", "translator", "reviewer"] as const).map((role) => { const active = partner.title_scopes.some((scope) => scope.game_id === game.id && scope.role === role); return <button className="filter-button" key={`${game.id}-${role}`} onClick={() => void toggleScope(partner, game.id, role)}>{active ? `Снять: ${roleLabel(role)}` : `Назначить: ${roleLabel(role)}`}</button>; })}</span>)}</div></div>}
              </article>;
            })}
            {!filteredUsers.length && <p className="empty-state">Совпадений нет.</p>}
          </section>
          {elevated && <section id="admin-section-operations" data-admin-screen="operations" hidden={activeSection !== "operations"} className="approval-section admin-section"><div className="table-heading"><div><h3>Регламентные операции</h3><span>Запускайте только задачи, которые предусмотрены текущим API.</span></div><RefreshCw size={18} /></div><div className="operation-card"><div><b>Сверка сроков подписок</b><small>Завершает доступ, если срок активной подписки уже истёк. Изменения записываются в аудит.</small></div><button className="filter-button" disabled={operationBusy} onClick={() => void reconcileSubscriptions()}>{operationBusy ? "Выполняется…" : "Проверить подписки"}</button></div>{operationResult && <p className="operation-result" role="status">{operationResult}</p>}<p className="operation-note">Настройки оплаты, цены и ключи хранилища здесь не меняются.</p></section>}
          {elevated && <section id="admin-section-audit" data-admin-screen="audit" hidden={activeSection !== "audit"} className="approval-section admin-section"><div className="table-heading"><div><h3>Журнал аудита</h3><span>Последние изменения ролей, каталога, релизов и поддержки.</span></div><Activity size={18} /></div>{auditEvents.length ? auditEvents.map((event) => <div className="audit-row" key={event.id}><time>{new Date(event.created_at).toLocaleString("ru-RU")}</time><b>{statusLabel(event.event_type)}</b><span>{event.target_type}: {event.target_id}</span><small>Сотрудник: {event.actor_id ?? "система"}{Object.keys(event.details).length ? ` · ${JSON.stringify(event.details)}` : ""}</small></div>) : <p className="empty-state">Записей нет. В локальном режиме без PostgreSQL журнал не сохраняется.</p>}</section>}
          <section id="admin-section-settings" data-admin-screen="settings" hidden={activeSection !== "settings"} className="approval-section admin-section settings-section">
            <div className="table-heading"><div><h3>Настройки панели</h3><span>Сейчас здесь только безопасные справочные настройки без изменения инфраструктуры.</span></div><Settings size={18} /></div>
            <div className="settings-grid">
              <article className="settings-card"><span>Состояние API</span><b>Проверка доступности</b><small>Открывает служебный endpoint без передачи сессии панели.</small><a className="filter-button" href={`${publicApiBase}/ready`} target="_blank" rel="noreferrer">Открыть /ready</a></article>
              <article className="settings-card"><span>Сессия</span><b>{user.roles.map(roleLabel).join(", ") || "рабочее пространство"}</b><small>Сессия защищена same-origin HttpOnly cookie. Для выхода используйте кнопку в шапке.</small></article>
              <article className="settings-card"><span>Контур</span><b>Панель операторов</b><small>Изменения ролей, релизов и игр проходят через API и журналируются.</small></article>
            </div>
          </section>
         </div>
      </main>
    </div>
  );
}

function LoginView({ email, password, error, onEmail, onPassword, onSubmit }: { email: string; password: string; error: string; onEmail: (value: string) => void; onPassword: (value: string) => void; onSubmit: (event: React.FormEvent) => void }) {
  return <main className="admin-login"><form onSubmit={onSubmit}><div className="admin-brand"><span>◌</span><b>Luma<span>TL</span></b><small>панель управления</small></div><p className="eyebrow">Закрытая рабочая область</p><h1>Вход для команды.</h1><label>Электронная почта<input type="email" required value={email} onChange={(event) => onEmail(event.target.value)} placeholder="admin@example.com" /></label><label>Пароль<input type="password" required value={password} onChange={(event) => onPassword(event.target.value)} /></label>{error && <p className="control-error">{apiErrorMessage(error)}</p>}<button className="create-button">Войти в панель</button></form></main>;
}

function AdminNav({ icon, text, section, activeSection }: { icon: React.ReactNode; text: string; section: AdminSection; activeSection: AdminSection }) {
  const active = section === activeSection;
  return <Link href={sectionPaths[section]} className={active ? "admin-nav active" : "admin-nav"} aria-current={active ? "page" : undefined} data-section={section}>{icon}<span>{text}</span>{active && <i aria-hidden="true" />}</Link>;
}
function Stat({ label, value, change, warn }: { label: string; value: string; change: string; warn?: boolean }) { return <div className="stat"><span>{label}</span><b>{value}</b><small className={warn ? "warn" : ""}>{warn ? "● " : "↗ "}{change}</small></div>; }
