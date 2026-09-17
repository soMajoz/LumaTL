"use client";

import { Archive, BookOpen, Check, ChevronRight, CircleUserRound, FileCheck2, LayoutDashboard, Package, Plus, Search, Settings, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type Release = { id: string; game_id: string; translation_version: string; tier: string; status: string; published_at: string | null; created_by: string; compatibility?: { kind: string; game_version?: string; value?: string } };
type ApprovalRequest = { id: string; release_id: string; game_id: string; kind: string; requested_by: string; status: string };
type BugReport = { id: string; game_id: string; game_version: string; title: string; status: string; created_at: string; resolution_release_id?: string };
type Notification = { user_id: string; kind: string; game_id: string; report_id: string };
type CatalogGame = { id: string; title: string; slug: string; engine?: string; identity_rules?: { executable_names?: string[]; required_files?: string[] } };
type ReleaseArchive = { id: string; release_id: string; archived_by: string; archived_at: string; reason?: string };
type AdminUser = { roles: string[] };
type PartnerScope = { game_id: string; role: "translator" | "publisher" | "reviewer" };
type PartnerUser = { id: string; email: string; roles: string[]; assigned_game_ids: string[]; title_scopes: PartnerScope[]; subscription_tier: string; subscription_status: string };
type GameSource = { id: string; game_id: string; type: string; display_name: string; url: string; description?: string; added_by: string; status: string; verified_at?: string };
type BugReportStatus = "new" | "triaged" | "in_progress" | "needs_info" | "fixed" | "released" | "duplicate" | "wont_fix";
const bugStatusOptions: BugReportStatus[] = ["new", "triaged", "in_progress", "needs_info", "fixed", "released", "duplicate", "wont_fix"];

const apiBase = process.env.NEXT_PUBLIC_LUMATL_API_URL ?? "http://127.0.0.1:4317";

async function request<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const requestOptions = {
    ...options,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(options.headers ?? {}) },
  };
  let response = await fetch(`${apiBase}${path}`, requestOptions);
  if (response.status === 401 && path !== "/auth/refresh") {
    const refreshToken = localStorage.getItem("lumatl.admin_refresh_token");
    if (refreshToken) {
      const refreshed = await fetch(`${apiBase}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh_token: refreshToken }) });
      if (refreshed.ok) {
        const next = await refreshed.json() as { access_token: string };
        localStorage.setItem("lumatl.admin_access_token", next.access_token);
        const headers = new Headers(requestOptions.headers);
        headers.set("authorization", `Bearer ${next.access_token}`);
        response = await fetch(`${apiBase}${path}`, { ...requestOptions, headers });
      }
    }
  }
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `API ${response.status}`);
  return response.json() as Promise<T>;
}

export default function Admin() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AdminUser>({ roles: [] });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [releases, setReleases] = useState<Release[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [bugReports, setBugReports] = useState<BugReport[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [games, setGames] = useState<CatalogGame[]>([]);
  const [archives, setArchives] = useState<ReleaseArchive[]>([]);
  const [partners, setPartners] = useState<PartnerUser[]>([]);
  const [sources, setSources] = useState<GameSource[]>([]);
  const [identityDrafts, setIdentityDrafts] = useState<Record<string, { executables: string; files: string }>>({});
  const [partnerFormOpen, setPartnerFormOpen] = useState(false);
  const [partnerForm, setPartnerForm] = useState({ email: "", password: "", role: "publisher", tier: "vip" });
  const [packageFormOpen, setPackageFormOpen] = useState(false);
  const [packageForm, setPackageForm] = useState({ game_id: "", game_version: "", translation_version: "", package_id: "", tier: "vip", manifest: "", ciphertext_base64: "", data_key_base64: "" });
  const [sourceFormOpen, setSourceFormOpen] = useState(false);
  const [sourceForm, setSourceForm] = useState({ game_id: "", type: "project", display_name: "", url: "", description: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { setToken(localStorage.getItem("lumatl.admin_access_token")); }, []);

  const load = async (accessToken: string) => {
    setLoading(true);
    setError("");
    try {
      const me = await request<AdminUser>("/me", accessToken);
      const elevated = me.roles.includes("admin") || me.roles.includes("super_admin");
      const [releaseData, approvalData, reportData, notificationData, catalogData, archiveData, userData, sourceData] = await Promise.all([
        request<{ releases: Release[] }>("/releases", accessToken),
        request<{ approval_requests: ApprovalRequest[] }>("/approval-requests", accessToken),
        request<{ bug_reports: BugReport[] }>("/admin/bug-reports", accessToken),
        request<{ notifications: Notification[] }>("/admin/notifications", accessToken),
        request<{ games: CatalogGame[] }>(elevated ? "/admin/catalog" : "/staff/catalog", accessToken),
        elevated ? request<{ archives: ReleaseArchive[] }>("/release-archives", accessToken) : Promise.resolve({ archives: [] as ReleaseArchive[] }),
        elevated ? request<{ users: PartnerUser[] }>("/admin/users", accessToken) : Promise.resolve({ users: [] as PartnerUser[] }),
        request<{ sources: GameSource[] }>(elevated ? "/admin/sources" : "/staff/sources", accessToken),
      ]);
      setUser(me);
      setReleases(releaseData.releases);
      setApprovals(approvalData.approval_requests);
      setBugReports(reportData.bug_reports);
      setNotifications(notificationData.notifications);
      setGames(catalogData.games);
      setIdentityDrafts(Object.fromEntries(catalogData.games.map((game) => [
        game.id,
        {
          executables: (game.identity_rules?.executable_names ?? []).join("\n"),
          files: (game.identity_rules?.required_files ?? []).join("\n"),
        },
      ])));
      setArchives(archiveData.archives);
      setPartners(userData.users);
      setSources(sourceData.sources);
      setSourceForm((current) => ({ ...current, game_id: current.game_id || catalogData.games[0]?.id || "" }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load control room.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (token) void load(token); }, [token]);

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginError("");
    try {
      const response = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, device_name: "LumaTL control room", device_fingerprint: `admin-panel-${email}` }),
      });
      if (!response.ok) throw new Error("invalid_credentials");
      const data = await response.json() as { access_token: string; refresh_token: string };
      localStorage.setItem("lumatl.admin_access_token", data.access_token);
      localStorage.setItem("lumatl.admin_refresh_token", data.refresh_token);
      setToken(data.access_token);
    } catch {
      setLoginError("Sign in with an admin, publisher, translator or reviewer account.");
    }
  };

  const reload = async () => { if (token) await load(token); };
  const decide = async (approval: ApprovalRequest, decision: "approve" | "reject") => {
    if (!token || (!user.roles.includes("admin") && !user.roles.includes("super_admin"))) return;
    await request(`/approval-requests/${approval.id}/decide`, token, { method: "POST", body: JSON.stringify({ decision }) });
    await reload();
  };
  const directApprove = async (release: Release) => {
    if (!token || (!user.roles.includes("admin") && !user.roles.includes("super_admin"))) return;
    await request(`/releases/${release.id}/actions`, token, { method: "POST", body: JSON.stringify({ action: "approve" }) });
    await reload();
  };
  const purgeArchive = async (archive: ReleaseArchive) => {
    if (!token || !user.roles.includes("super_admin")) return;
    const reason = window.prompt("Reason for permanent purge (required):");
    if (!reason?.trim()) return;
    if (!window.confirm("Permanently remove this archived snapshot? The audit event remains.")) return;
    await request(`/release-archives/${archive.id}/purge`, token, { method: "POST", body: JSON.stringify({ reason: reason.trim() }) });
    await reload();
  };
  const toggleRole = async (partner: PartnerUser, role: string) => {
    if (!token || !user.roles.includes("super_admin")) return;
    await request(`/admin/users/${partner.id}/roles/${role}`, token, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !partner.roles.includes(role) }),
    });
    await reload();
  };
  const toggleScope = async (partner: PartnerUser, gameId: string, role: string) => {
    if (!token || (!user.roles.includes("admin") && !user.roles.includes("super_admin"))) return;
    const active = partner.title_scopes.some((scope) => scope.game_id === gameId && scope.role === role);
    await request(`/admin/users/${partner.id}/title-scopes/${gameId}`, token, {
      method: "PATCH",
      body: JSON.stringify({ role, enabled: !active }),
    });
    await reload();
  };
  const createPartner = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    try {
      await request("/admin/users", token, {
        method: "POST",
        body: JSON.stringify({ email: partnerForm.email, password: partnerForm.password, role: partnerForm.role, subscription_tier: partnerForm.tier }),
      });
      setPartnerForm({ email: "", password: "", role: "publisher", tier: "vip" });
      setPartnerFormOpen(false);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Partner creation failed.");
    }
  };
  const uploadPackage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    try {
      const release = await request<{ release: Release }>(`/games/${packageForm.game_id}/releases`, token, {
        method: "POST",
        body: JSON.stringify({
          compatibility: { kind: "exact", game_version: packageForm.game_version },
          translation_version: packageForm.translation_version,
          package_id: packageForm.package_id,
          tier: packageForm.tier,
        }),
      });
      const manifest = JSON.parse(packageForm.manifest);
      await request(`/releases/${release.release.id}/artifact`, token, {
        method: "POST",
        body: JSON.stringify({ manifest, ciphertext_base64: packageForm.ciphertext_base64, data_key_base64: packageForm.data_key_base64 }),
      });
      setPackageFormOpen(false);
      setPackageForm({ game_id: "", game_version: "", translation_version: "", package_id: "", tier: "vip", manifest: "", ciphertext_base64: "", data_key_base64: "" });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Package upload failed.");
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
      setError(reason instanceof Error ? reason.message : "Identity rules could not be saved.");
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
      setError(reason instanceof Error ? reason.message : "Source proposal failed.");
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
      setError(reason instanceof Error ? reason.message : "Source status could not be changed.");
    }
  };
  const changeBugStatus = async (report: BugReport, status: BugReportStatus) => {
    if (!token || report.status === status) return;
    const resolutionReleaseId = report.resolution_release_id ?? releases.find((release) => release.game_id === report.game_id && release.status === "published" && release.compatibility?.kind === "exact" && release.compatibility.game_version?.trim() === report.game_version.trim())?.id;
    if (status === "released" && !resolutionReleaseId) {
      setError("Select or publish an exact-version release before marking this report released.");
      return;
    }
    try {
      await request(`/admin/bug-reports/${encodeURIComponent(report.id)}/status`, token, {
        method: "PATCH",
        body: JSON.stringify({ status, resolution_release_id: resolutionReleaseId }),
      });
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Bug report status could not be changed.");
    }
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
  const elevated = user.roles.includes("admin") || user.roles.includes("super_admin");
  if (!token) return <LoginView email={email} password={password} error={loginError} onEmail={setEmail} onPassword={setPassword} onSubmit={signIn} />;

  return (
    <div className="admin-shell">
      <aside>
        <div className="admin-brand"><span>◌</span><b>Luma<span>TL</span></b><small>control room</small></div>
        <p className="admin-label">Overview</p>
        <AdminNav icon={<LayoutDashboard size={16} />} text="Dashboard" active />
        <AdminNav icon={<BookOpen size={16} />} text="Games" />
        <AdminNav icon={<Package size={16} />} text="Translation packages" />
        <AdminNav icon={<Users size={16} />} text="Users & subscriptions" />
        <p className="admin-label second">System</p>
        <AdminNav icon={<Archive size={16} />} text="Release archive" />
        <AdminNav icon={<Settings size={16} />} text="Settings" />
        <div className="admin-user"><CircleUserRound size={20} /><span><b>Authenticated staff</b><small>{user.roles.join(", ") || "title workspace"}</small></span><ChevronRight size={14} /></div>
      </aside>
      <main>
        <header><div><span className="crumb">LumaTL / Control room</span><h1>Release control room.</h1></div><div className="admin-header-right"><button className="search-button"><Search size={16} />Search</button><div className="admin-avatar">AA</div></div></header>
        <div className="admin-content">
          <div className="dashboard-heading"><div><p className="eyebrow">Approval overview</p><h2>Translation packages</h2></div>{(elevated || user.roles.includes("publisher")) && <button className="create-button" onClick={() => setPackageFormOpen((open) => !open)}><Plus size={16} />New package</button>}</div>
          {packageFormOpen && <form className="package-form" onSubmit={uploadPackage}><div className="table-heading"><div><h3>Upload encrypted release</h3><span>Only manifest, ciphertext and the per-release DEK are accepted.</span></div><button type="button" className="text-button" onClick={() => setPackageFormOpen(false)}>Close</button></div><div className="package-form-grid"><label>Game<select required value={packageForm.game_id} onChange={(event) => setPackageForm({ ...packageForm, game_id: event.target.value })}><option value="">Select title</option>{games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}</select></label><label>Game version<input required value={packageForm.game_version} onChange={(event) => setPackageForm({ ...packageForm, game_version: event.target.value })} placeholder="3" /></label><label>Translation version<input required value={packageForm.translation_version} onChange={(event) => setPackageForm({ ...packageForm, translation_version: event.target.value })} placeholder="1.0.0" /></label><label>Package ID<input required value={packageForm.package_id} onChange={(event) => setPackageForm({ ...packageForm, package_id: event.target.value })} placeholder="aurora-v3-1" /></label><label>Tier<select value={packageForm.tier} onChange={(event) => setPackageForm({ ...packageForm, tier: event.target.value })}><option value="free">Free</option><option value="vip">VIP</option><option value="premium">Premium</option></select></label></div><label>Manifest JSON<textarea required value={packageForm.manifest} onChange={(event) => setPackageForm({ ...packageForm, manifest: event.target.value })} placeholder='{"package_id":"...","game_id":"..."}' /></label><label>Ciphertext base64url<textarea required value={packageForm.ciphertext_base64} onChange={(event) => setPackageForm({ ...packageForm, ciphertext_base64: event.target.value })} /></label><label>Data key base64url<textarea required value={packageForm.data_key_base64} onChange={(event) => setPackageForm({ ...packageForm, data_key_base64: event.target.value })} /></label><div className="package-form-actions"><button className="create-button" type="submit">Validate and upload</button></div></form>}
          <div className="stats">
            <Stat label="Visible releases" value={String(releases.length)} change={loading ? "Refreshing" : "Live from API"} />
            <Stat label="Pending approvals" value={String(pendingApprovals.length).padStart(2, "0")} change={pendingApprovals.length ? "Needs attention" : "All clear"} warn={pendingApprovals.length > 0} />
            <Stat label="Operational events" value={String(notifications.length).padStart(2, "0")} change={`${bugReports.length} bug report(s)`} warn={bugReports.some((report) => report.status === "new")} />
          </div>
          {error && <p className="control-error">{error}</p>}
          <section className="table-section">
            <div className="table-heading"><div><h3>Recent releases</h3><span>Immutable artifacts and auditable statuses</span></div><button className="filter-button">All statuses⌄</button></div>
            <table><thead><tr><th>Package</th><th>Tier</th><th>Status</th><th>Published</th><th>Action</th></tr></thead><tbody>
              {releases.map((release) => <tr key={release.id}><td><div className="package-name"><div className="package-icon">{gameName(release.game_id).slice(0, 2).toUpperCase()}</div><span><b>{gameName(release.game_id)}</b><small>{release.translation_version}</small></span></div></td><td><span className={`admin-tier ${release.tier}`}>{release.tier}</span></td><td><span className={`status ${release.status}`}><i />{release.status.replaceAll("_", " ")}</span></td><td className="date">{release.published_at ? new Date(release.published_at).toLocaleDateString() : "—"}</td><td>{release.status === "pending_review" && elevated ? <button className="approve-button" onClick={() => void directApprove(release)}><Check size={13} />Approve</button> : <span className="date">Audited</span>}</td></tr>)}
            </tbody></table>
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Title identity rules</h3><span>Required evidence prevents registering or launching the wrong Ren&apos;Py folder.</span></div><Settings size={18} /></div>
            {games.length ? games.map((game) => {
              const draft = identityDrafts[game.id] ?? { executables: "", files: "" };
              return <div className="identity-row" key={game.id}><div><b>{game.title}</b><small>{game.engine ?? "engine"} · one executable and one marker are required before publication</small></div><label>Executable names<textarea readOnly={!elevated} value={draft.executables} onChange={(event) => setIdentityDrafts((current) => ({ ...current, [game.id]: { ...draft, executables: event.target.value } }))} placeholder={"Aurora.exe"} /></label><label>Required files<textarea readOnly={!elevated} value={draft.files} onChange={(event) => setIdentityDrafts((current) => ({ ...current, [game.id]: { ...draft, files: event.target.value } }))} placeholder={"game/identity.marker"} /></label>{elevated && <button className="filter-button" onClick={() => void saveIdentityRules(game)}>Save rules</button>}</div>;
            }) : <p className="empty-state">No catalog titles loaded.</p>}
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Pending approval requests</h3><span>Publisher actions require an independent admin decision</span></div><FileCheck2 size={18} /></div>
            {pendingApprovals.length ? pendingApprovals.map((approval) => <div className="approval-row" key={approval.id}><span><b>{approval.kind.replaceAll("_", " ")}</b><small>{gameName(approval.game_id)} · requested by {approval.requested_by}</small></span><div>{elevated ? <><button className="approve-button" onClick={() => void decide(approval, "approve")}><Check size={13} />Approve</button><button className="reject-button" onClick={() => void decide(approval, "reject")}><X size={13} />Reject</button></> : <span className="date">Waiting for independent admin</span>}</div></div>) : <p className="empty-state">No pending requests. Every destructive action remains recoverable in the archive.</p>}
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Game sources</h3><span>Legitimate store, developer, publisher and project links require approval before launcher visibility</span></div><div><BookOpen size={18} />{(elevated || user.roles.includes("publisher") || user.roles.includes("translator")) && <button className="filter-button" onClick={() => setSourceFormOpen((open) => !open)}><Plus size={12} />Source</button>}</div></div>
            {sourceFormOpen && <form className="source-form" onSubmit={createSourceProposal}><select required value={sourceForm.game_id} onChange={(event) => setSourceForm({ ...sourceForm, game_id: event.target.value })}><option value="">Select title</option>{games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}</select><select value={sourceForm.type} onChange={(event) => setSourceForm({ ...sourceForm, type: event.target.value })}><option value="official_store">Official store</option><option value="developer">Developer</option><option value="publisher">Publisher</option><option value="project">Translation project</option><option value="other">Other</option></select><input required value={sourceForm.display_name} onChange={(event) => setSourceForm({ ...sourceForm, display_name: event.target.value })} placeholder="Display name" /><input required type="url" value={sourceForm.url} onChange={(event) => setSourceForm({ ...sourceForm, url: event.target.value })} placeholder="https://..." /><input value={sourceForm.description} onChange={(event) => setSourceForm({ ...sourceForm, description: event.target.value })} placeholder="Short description (optional)" /><button className="create-button" type="submit">Propose source</button></form>}
            {sources.length ? sources.map((source) => <div className="approval-row" key={source.id}><span><b>{source.display_name}</b><small>{gameName(source.game_id)} · {source.type.replaceAll("_", " ")} · {source.status} · by {source.added_by}</small><a className="source-url" href={source.url} target="_blank" rel="noreferrer">{source.url}</a></span><div>{source.status === "pending" && <span className="date">Awaiting review</span>}{elevated && source.status !== "approved" && <button className="approve-button" onClick={() => void changeSourceStatus(source, "approved")}><Check size={13} />Approve</button>}{elevated && source.status === "approved" && <button className="reject-button" onClick={() => void changeSourceStatus(source, "archived")}><Archive size={13} />Archive</button>}{elevated && source.status === "pending" && <button className="reject-button" onClick={() => void changeSourceStatus(source, "rejected")}><X size={13} />Reject</button>}</div></div>) : <p className="empty-state">No source proposals for visible titles.</p>}
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Title operations</h3><span>Bug reports and routed translator notifications</span></div><Users size={18} /></div>
            {bugReports.slice(0, 8).map((report) => <div className="approval-row" key={report.id}><span><b>{report.title}</b><small>{gameName(report.game_id)} · game version {report.game_version} · {report.status}</small></span><div className="bug-actions"><span className="date">{new Date(report.created_at).toLocaleDateString()}</span><select className="bug-status-select" value={report.status} onChange={(event) => void changeBugStatus(report, event.target.value as BugReportStatus)}>{bugStatusOptions.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></div></div>)}
            {!bugReports.length && <p className="empty-state">No bug reports for visible titles.</p>}
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Notification inbox</h3><span>Title-routed bug notifications grouped by game</span></div><FileCheck2 size={18} /></div>
            {notificationGroups.length ? notificationGroups.map(([gameId, items]) => <div className="approval-row" key={gameId}><span><b>{gameName(gameId)}</b><small>{items.length} notification(s) · {items.map((item) => item.report_id).join(", ")}</small></span><span className="date">{items[0]?.kind.replaceAll("_", " ")}</span></div>) : <p className="empty-state">No routed notifications.</p>}
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Release archive</h3><span>Archived variants stay recoverable until super-admin purge</span></div><Archive size={18} /></div>
            {archives.length ? archives.slice(0, 12).map((archive) => <div className="approval-row" key={archive.id}><span><b>{gameName(releases.find((release) => release.id === archive.release_id)?.game_id ?? archive.release_id)}</b><small>{new Date(archive.archived_at).toLocaleDateString()} · by {archive.archived_by}{archive.reason ? ` · ${archive.reason}` : ""}</small></span>{user.roles.includes("super_admin") ? <button className="reject-button" onClick={() => void purgeArchive(archive)}><X size={13} />Purge</button> : <span className="date">Soft archive</span>}</div>) : <p className="empty-state">No archived release snapshots.</p>}
          </section>
          <section className="approval-section"><div className="table-heading"><div><h3>Partner access</h3><span>Roles and title scopes are auditable and reversible</span></div><div><Users size={18} />{(user.roles.includes("admin") || user.roles.includes("super_admin")) && <button className="filter-button" onClick={() => setPartnerFormOpen((open) => !open)}><Plus size={12} />Partner</button>}</div></div>
            {partnerFormOpen && <form className="partner-form" onSubmit={createPartner}><input required type="email" value={partnerForm.email} onChange={(event) => setPartnerForm({ ...partnerForm, email: event.target.value })} placeholder="partner@example.com" /><input required minLength={8} type="password" value={partnerForm.password} onChange={(event) => setPartnerForm({ ...partnerForm, password: event.target.value })} placeholder="Temporary password" /><select value={partnerForm.role} onChange={(event) => setPartnerForm({ ...partnerForm, role: event.target.value })}><option value="publisher">Publisher</option><option value="translator">Translator</option><option value="reviewer">Reviewer</option></select><select value={partnerForm.tier} onChange={(event) => setPartnerForm({ ...partnerForm, tier: event.target.value })}><option value="free">Free</option><option value="vip">VIP</option><option value="premium">Premium</option></select><button className="create-button" type="submit">Create partner</button></form>}
            {partners.filter((partner) => partner.roles.some((role) => ["translator", "publisher", "reviewer"].includes(role))).map((partner) => <div className="approval-row" key={partner.id}><span><b>{partner.email}</b><small>{partner.roles.join(", ")} · {partner.title_scopes.length} role-specific scope(s)</small></span><div className="partner-actions">{user.roles.includes("super_admin") && <button className="filter-button" onClick={() => void toggleRole(partner, "reviewer")}>{partner.roles.includes("reviewer") ? "Revoke reviewer" : "Grant reviewer"}</button>}{games.map((game) => <span className="scope-group" key={game.id}><small>{game.title}</small>{(["publisher", "translator", "reviewer"] as const).map((role) => { const active = partner.title_scopes.some((scope) => scope.game_id === game.id && scope.role === role); return <button className="filter-button" key={`${game.id}-${role}`} onClick={() => void toggleScope(partner, game.id, role)}>{active ? `Revoke ${role}` : `Assign ${role}`}</button>; })}</span>)}</div></div>)}
            {!partners.some((partner) => partner.roles.some((role) => ["translator", "publisher", "reviewer"].includes(role))) && <p className="empty-state">No assigned partner accounts.</p>}
          </section>
        </div>
      </main>
    </div>
  );
}

function LoginView({ email, password, error, onEmail, onPassword, onSubmit }: { email: string; password: string; error: string; onEmail: (value: string) => void; onPassword: (value: string) => void; onSubmit: (event: React.FormEvent) => void }) {
  return <main className="admin-login"><form onSubmit={onSubmit}><div className="admin-brand"><span>◌</span><b>Luma<span>TL</span></b><small>control room</small></div><p className="eyebrow">Restricted workspace</p><h1>Sign in to approvals.</h1><label>Email<input type="email" required value={email} onChange={(event) => onEmail(event.target.value)} placeholder="admin@example.com" /></label><label>Password<input type="password" required value={password} onChange={(event) => onPassword(event.target.value)} /></label>{error && <p className="control-error">{error}</p>}<button className="create-button">Enter control room</button></form></main>;
}

function AdminNav({ icon, text, active }: { icon: React.ReactNode; text: string; active?: boolean }) { return <button className={active ? "admin-nav active" : "admin-nav"}>{icon}<span>{text}</span>{active && <i />}</button>; }
function Stat({ label, value, change, warn }: { label: string; value: string; change: string; warn?: boolean }) { return <div className="stat"><span>{label}</span><b>{value}</b><small className={warn ? "warn" : ""}>{warn ? "● " : "↗ "}{change}</small></div>; }
