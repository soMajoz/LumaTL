import { useEffect, useMemo, useState } from "react";
import { BookOpen, ChevronDown, Download, Gamepad2, Grid2X2, Library, LogOut, Menu, Search, Settings, ShieldCheck, Sparkles, UserRound, X } from "lucide-react";
import { checkLoaderUpdateNative, createChatThread, createLaunchSession, discoverGameCandidates, getDeviceFingerprint, installLoaderUpdate, loadCatalog, loadChatMessages, loadChatSpaces, loadChatThreads, loadCurrentUser, loadInstallations, loadSources, loadTaxonomy, loadTranslationSelection, login, logout, registerInstallation, sendChatMessage, startProvider, submitBugReport, verifyGameFolder, type NativeCandidate } from "./api";
import type { AuthenticatedUser, ChatMessage, ChatThread, EngineId, GameIdentityRules, GameSource } from "@lumatl/shared-types";

type Tier = "Free" | "VIP" | "Premium";
type Game = { id: string; title: string; subtitle: string; genre: string; genres: string[]; tier: Tier; color: string; mark: string; engine: EngineId; adapterAvailable: boolean; identityRules?: GameIdentityRules; version: string; installedVersions: string[]; progress?: number; installed?: boolean; updated?: boolean };

const games: Game[] = [];

const tierClass = (tier: Tier) => tier.toLowerCase();

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(localStorage.getItem("lumatl.access_token")));
  const [account, setAccount] = useState<AuthenticatedUser | null>(null);
  const [section, setSection] = useState("Library");
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("All genres");
  const [tier, setTier] = useState("All tiers");
  const [selected, setSelected] = useState<Game | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [catalog, setCatalog] = useState<Game[]>(games);
  const [genres, setGenres] = useState<string[]>(["Narrative", "Sci-fi", "Drama", "Romance", "Mystery", "Slice of life"]);
  const [providerOnline, setProviderOnline] = useState(false);
  const [loaderUpdate, setLoaderUpdate] = useState<{ version: string; download_url: string } | null>(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const [hideGameWindow, setHideGameWindow] = useState(() => localStorage.getItem("lumatl.hide_game_window") === "1");

  useEffect(() => {
    if (!signedIn) return;
    void loadCurrentUser().then(setAccount).catch(() => { void logout(); setSignedIn(false); });
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn) return;
    void Promise.all([loadCatalog(), loadTaxonomy(), loadInstallations()]).then(([remoteCatalog, taxonomy, installations]) => {
      const colors = ["#234b63", "#39584d", "#64454a", "#4c4c3e", "#3e4d62", "#4a5a52"];
      const mapped = remoteCatalog.map((game, index) => ({
        id: game.id,
        title: game.title,
        subtitle: game.slug.replaceAll("-", " "),
        genre: game.genres[0] ?? "Uncategorized",
        genres: game.genres,
        tier: (game.subscription_tier[0].toUpperCase() + game.subscription_tier.slice(1)) as Tier,
        color: colors[index % colors.length],
        mark: game.title.split(" ").map((word) => word[0]).join("").slice(0, 2),
        installed: installations.some((installation) => installation.game_id === game.id && installation.status === "active"),
        installedVersions: [...new Set(installations.filter((installation) => installation.game_id === game.id && installation.status === "active").map((installation) => installation.detected_version))],
        updated: game.update_available,
        engine: game.engine,
        adapterAvailable: game.adapter_available !== false,
        identityRules: game.identity_rules,
        version: game.translation_version,
      }));
      setCatalog(mapped);
      setGenres(taxonomy.filters.genres);
      setProviderOnline(true);
    }).catch(() => setProviderOnline(false));
    void checkLoaderUpdateNative()
      .then((update) => setLoaderUpdate(update.update ? { version: update.update.version, download_url: update.update.download_url } : null))
      .catch(() => setLoaderUpdate(null));
  }, [signedIn]);

  const filtered = useMemo(() => catalog.filter((game) => {
    const matchesQuery = `${game.title} ${game.subtitle}`.toLowerCase().includes(query.toLowerCase());
    const matchesGenre = genre === "All genres" || game.genres.includes(genre);
    const matchesTier = tier === "All tiers" || game.tier === tier;
    const matchesSection = section === "Library"
      ? Boolean(game.installed)
      : section === "Updates"
        ? Boolean(game.updated)
        : true;
    return matchesQuery && matchesGenre && matchesTier && matchesSection;
  }), [catalog, query, genre, tier, section]);
  const featured = catalog.find((game) => game.updated) ?? catalog[0];
  const installedCount = catalog.filter((game) => game.installed).length;
  const updateCount = catalog.filter((game) => game.updated).length;

  if (!signedIn) return <LoginView onLogin={(user) => { setAccount(user); setSignedIn(true); }} />;
  const accountName = account?.email.split("@")[0] ?? "LumaTL member";
  const accountTier = account?.subscription_tier ? account.subscription_tier.toUpperCase() : "VIP";

  return <div className="app-shell">
    <aside className={mobileNav ? "sidebar open" : "sidebar"}>
      <div className="brand-lockup"><div className="brand-orbit"><span /></div><div><strong>Luma<span>TL</span></strong><small>translation library</small></div></div>
      <div className="account-chip"><div className="avatar">{accountName.slice(0, 2).toUpperCase()}</div><div><b>{accountName}</b><small>{accountTier} member</small></div><ChevronDown size={15} /></div>
      <nav><p className="nav-label">Workspace</p><NavItem icon={<Library size={17} />} label="Library" active={section === "Library"} onClick={() => { setSection("Library"); setMobileNav(false); }} /><NavItem icon={<Grid2X2 size={17} />} label="Browse catalog" active={section === "Browse catalog"} onClick={() => { setSection("Browse catalog"); setMobileNav(false); }} /><NavItem icon={<Download size={17} />} label="Updates" count={updateCount ? String(updateCount) : undefined} active={section === "Updates"} onClick={() => { setSection("Updates"); setMobileNav(false); }} /><NavItem icon={<BookOpen size={17} />} label="Chats" active={section === "Chats"} onClick={() => { setSection("Chats"); setMobileNav(false); }} /></nav>
      <nav className="nav-bottom"><p className="nav-label">Account</p><NavItem icon={<UserRound size={17} />} label="Profile" active={section === "Profile"} onClick={() => setSection("Profile")} /><NavItem icon={<Settings size={17} />} label="Settings" active={section === "Settings"} onClick={() => setSection("Settings")} /></nav>
      <div className="sidebar-foot"><div className="secure"><ShieldCheck size={15} /><span>Private catalog<br /><small>Device linked</small></span></div><button className="logout" onClick={() => { void logout(); setAccount(null); setSignedIn(false); }}><LogOut size={16} />Sign out</button></div>
    </aside>
    {mobileNav && <button className="scrim" aria-label="Close menu" onClick={() => setMobileNav(false)} />}
    <main className="main-content">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={mobileNav} onClick={() => setMobileNav(true)}><Menu size={20} /></button><div className="breadcrumb"><span>Workspace</span><b>/</b><strong>{section}</strong></div><div className="top-actions"><button className="icon-button" aria-label="Open chats" onClick={() => setSection("Chats")}><BookOpen size={18} /></button>{loaderUpdate && <button className="status-pill" title={updateStatus || "Signed update available"} onClick={() => { if (!window.confirm(`Install LumaTL Loader ${loaderUpdate.version}?`)) return; setUpdateStatus("Verifying signed update…"); void installLoaderUpdate().then((result) => setUpdateStatus(`Installer ${result.version} verified and started.`)).catch((error) => setUpdateStatus(error instanceof Error ? error.message : "Update failed.")); }}><span />{updateStatus || `Loader update ${loaderUpdate.version}`}</button>}<div className="status-pill" role="status"><span style={{ background: providerOnline ? undefined : "#e39d8b" }} />{providerOnline ? "Catalog online" : "Offline preview"}</div><button className="icon-button profile-mini" aria-label="Open profile" onClick={() => setSection("Profile")}>{accountName.slice(0, 2).toUpperCase()}</button></div></header>
      {section === "Profile" ? <Profile account={account} /> : section === "Settings" ? <SettingsView hideGameWindow={hideGameWindow} onHideGameWindowChange={(enabled) => { setHideGameWindow(enabled); localStorage.setItem("lumatl.hide_game_window", enabled ? "1" : "0"); }} /> : section === "Chats" ? <ChatView /> : <>
        <section className="page-heading"><div><p className="eyebrow"><Sparkles size={14} /> Personal library</p><h1>Stories in your light.</h1><p className="heading-copy">Translations are ready when you are. Your games stay on your device.</p></div><div className="heading-stat"><b>{installedCount}</b><span>installed<br />translations</span></div></section>
        {featured && <section className="feature-strip"><div className="feature-art"><div className="art-ring ring-one" /><div className="art-ring ring-two" /><span>{featured.mark}</span></div><div className="feature-copy"><div className="feature-meta"><span className="new-dot" />{featured.updated ? "New translation available" : "Latest catalog release"}</div><h2>{featured.title}</h2><p>{featured.engine} · translation version {featured.version}</p></div><button className="button primary" onClick={() => setSelected(featured)}><Download size={16} />{featured.updated ? "Review update" : "Open title"}</button></section>}
        <section className="catalog-tools"><div className="section-title"><h2>{section === "Updates" ? "Updates" : section === "Browse catalog" ? "Browse catalog" : "Your library"}</h2><span>{filtered.length} titles</span></div><div className="filters"><label className="search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles" /></label><select value={genre} onChange={(event) => setGenre(event.target.value)}><option>All genres</option>{genres.map((item) => <option key={item}>{item}</option>)}</select><select value={tier} onChange={(event) => setTier(event.target.value)}><option>All tiers</option><option>Free</option><option>VIP</option><option>Premium</option></select></div></section>
        <section className="game-grid">{filtered.length ? filtered.map((game) => <GameCard key={game.id} game={game} onOpen={() => setSelected(game)} />) : <div className="empty-state"><h3>{section === "Library" ? "No verified games yet." : section === "Updates" ? "Everything is up to date." : "No titles match these filters."}</h3><p>{section === "Library" ? "Open a catalog title to find and verify its installation." : "Try changing the search or filters."}</p></div>}</section>
      </>}
    </main>
    {selected && <GameModal game={selected} hideGameWindow={hideGameWindow} onClose={() => setSelected(null)} />}
  </div>;
}

function NavItem({ icon, label, active, count, onClick }: { icon: React.ReactNode; label: string; active: boolean; count?: string; onClick: () => void }) { return <button className={active ? "nav-item active" : "nav-item"} onClick={onClick}>{icon}<span>{label}</span>{count && <em>{count}</em>}</button>; }

function GameCard({ game, onOpen }: { game: Game; onOpen: () => void }) { return <article className="game-card" role="button" tabIndex={0} aria-label={`Open ${game.title}`} onClick={onOpen} onKeyDown={(event) => { if (event.target !== event.currentTarget) return; if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }}><div className="cover" style={{ background: `linear-gradient(135deg, ${game.color}, #17222c)` }}><div className="cover-stars">✦　·　✧</div><span className="cover-mark">{game.mark}</span><span className={`tier-badge ${tierClass(game.tier)}`}>{game.tier}</span>{game.updated && <span className="update-badge">Update</span>}{!game.adapterAvailable && <span className="update-badge">Adapter update</span>}</div><div className="card-body"><div className="card-kicker"><span>{game.genre}</span><i />{game.installed ? <span className="installed"><span />Installed</span> : <span>Translation v{game.version}</span>}</div><h3>{game.title}</h3><p>{game.subtitle}</p>{game.installed ? <div className="progress-row"><span>{game.adapterAvailable ? `Installed game${game.installedVersions.length > 1 ? `s · ${game.installedVersions.join(", ")}` : game.installedVersions[0] ? ` · v${game.installedVersions[0]}` : ""}` : "Runtime update required"}</span><b>{game.adapterAvailable ? "Ready" : "—"}</b></div> : <span className="card-action">{game.adapterAvailable ? (game.tier === "Free" ? "Verify game folder" : "View access") : "View compatibility"}<span>↗</span></span>}</div></article>; }

function GameModal({ game, hideGameWindow, onClose }: { game: Game; hideGameWindow: boolean; onClose: () => void }) {
  const [sources, setSources] = useState<GameSource[]>([]);
  const [candidates, setCandidates] = useState<NativeCandidate[]>([]);
  const [candidateToReview, setCandidateToReview] = useState<NativeCandidate | null>(null);
  const [manualPath, setManualPath] = useState("");
  const [verified, setVerified] = useState<{ path: string; version: string; fingerprint?: string; executable?: string; installationId?: string } | null>(null);
  const [translationSelection, setTranslationSelection] = useState<{ release: { id: string; translation_version: string } | null; reason: string } | null>(null);
  const [status, setStatus] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reportTitle, setReportTitle] = useState("Missing translation");
  const [reportDescription, setReportDescription] = useState("");
  const [diagnosticConsent, setDiagnosticConsent] = useState(false);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  useEffect(() => {
    void loadSources(game.id).then(setSources).catch(() => setSources([]));
  }, [game.id]);

  const scan = async () => {
    setStatus("Checking known game libraries…");
    const knownInstallations = await loadInstallations().catch(() => []);
    const found = await discoverGameCandidates(
      knownInstallations
        .filter((installation) => installation.game_id === game.id && installation.status === "active")
        .map((installation) => installation.path),
    );
    setCandidates(found);
    setCandidateToReview(null);
    setStatus(found.length ? "Review the detected folder before using it." : "No verified candidate found. Enter the game folder below.");
  };

  const verify = async (path: string, expectedVersion?: string) => {
    if (!path.trim()) return;
    setCandidateToReview(null);
    setStatus("Verifying engine, version and fingerprint…");
    try {
      const result = await verifyGameFolder(path.trim(), expectedVersion, game.identityRules);
      if (!result.accepted || !result.detected_version) {
        setVerified(null);
        setStatus(result.reasons.join(" · ") || "Folder verification failed.");
        return;
      }
      const executable = result.executables[0];
      let installationId: string | undefined;
      if (executable && result.fingerprint) {
        try {
            installationId = (await registerInstallation({ gameId: game.id, path: result.path, executablePath: executable, version: result.detected_version, fingerprint: result.fingerprint, identityRules: game.identityRules })).id;
        } catch {
          setStatus("Verified locally; installation registration will retry at launch.");
        }
      }
      const selection = await loadTranslationSelection(game.id, result.detected_version, result.fingerprint ?? undefined);
      setVerified({ path: result.path, version: result.detected_version, fingerprint: result.fingerprint ?? undefined, executable, installationId });
      setTranslationSelection(selection.selection);
      setStatus(selection.selection.release
        ? `Verified Ren'Py installation · version ${result.detected_version} · translation ${selection.selection.release.translation_version} selected automatically`
        : `Verified game version ${result.detected_version} · translation unavailable for this exact version`);
    } catch {
      setTranslationSelection(null);
      setStatus("Native verification is available in the desktop build; enter a confirmed folder there.");
    }
  };

  const launch = async () => {
    if (!game.adapterAvailable) {
      setStatus("This title needs a signed launcher adapter update before it can launch.");
      return;
    }
    if (!verified) {
      setStatus("Verify the game folder before launch.");
      return;
    }
    if (!verified.executable) {
      setStatus("The folder is verified, but no Windows game executable was found.");
      return;
    }
    try {
      const fresh = await verifyGameFolder(verified.path, verified.version, game.identityRules);
      if (!fresh.accepted || !fresh.detected_version || (verified.fingerprint && fresh.fingerprint !== verified.fingerprint)) {
        setStatus("The game folder changed since verification; verify it again before launch.");
        setVerified(null);
        return;
      }
      const selection = await loadTranslationSelection(game.id, fresh.detected_version, fresh.fingerprint ?? undefined);
      setTranslationSelection(selection.selection);
      if (!selection.selection.release) {
        setStatus(`Translation unavailable for exact game version ${fresh.detected_version}.`);
        return;
      }
      const result = await createLaunchSession({ gameId: game.id, gameVersion: fresh.detected_version, fingerprint: fresh.fingerprint ?? undefined, installationId: verified.installationId });
      const launched = await startProvider(game.id, result.session.id, verified.path, verified.executable, fresh.detected_version, fresh.fingerprint ?? undefined, result.identity_rules ?? game.identityRules, hideGameWindow);
      setStatus(`Online check passed · release ${result.release.id} selected automatically · game process ${launched.process_id}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Online launch check failed.");
    }
  };

  const report = async () => {
    try {
      await submitBugReport({ gameId: game.id, gameVersion: verified?.version ?? "unknown", releaseId: translationSelection?.release?.id, title: reportTitle, description: reportDescription, diagnosticConsent });
      setStatus("Bug report sent to the title translation team.");
      setReporting(false);
      setReportDescription("");
    } catch (error) {
      setStatus(error instanceof Error && error.message === "authentication_required" ? "Sign in to send a report." : "Could not send the report.");
    }
  };

  return <div className="modal-backdrop" role="presentation" onClick={onClose}><section className="modal" role="dialog" aria-modal="true" aria-labelledby={`game-modal-title-${game.id}`} onClick={(event) => event.stopPropagation()}><button className="modal-close" aria-label="Close title details" onClick={onClose}><X size={18} /></button><div className="modal-cover" style={{ background: `linear-gradient(135deg, ${game.color}, #17222c)` }}><span>{game.mark}</span></div><div className="modal-content"><div className="card-kicker"><span>{game.genre}</span><i /><span className={`tier-text ${tierClass(game.tier)}`}>{game.tier} access</span></div><h2 id={`game-modal-title-${game.id}`}>{game.title}</h2><p>{game.subtitle}</p><div className="install-note"><ShieldCheck size={18} /><span><b>Game files stay yours</b><small>LumaTL adds translation at launch and never downloads the original game.</small></span></div><div className="modal-section"><b>Game installation</b><small>We check known platform/default folders only. The detected game version automatically determines the translation; there is no translation picker.{game.installedVersions.length ? ` Registered versions: ${game.installedVersions.join(", ")}.` : ""}</small><button className="button secondary full" onClick={scan}><Search size={15} />Find game folder</button>{candidates.map((candidate) => <button className="candidate-row" key={candidate.path} onClick={() => setCandidateToReview(candidate)}><span><b>{candidate.label}</b><small>{candidate.path} · version {candidate.detected_version ?? "unknown"}</small></span><span>Review</span></button>)}{candidateToReview && <div className="candidate-review"><p><b>We found this folder</b><small>{candidateToReview.path}</small><small>Detected version: {candidateToReview.detected_version ?? "unknown"} · confidence: {candidateToReview.confidence}</small></p><div><button className="button secondary" onClick={() => setCandidateToReview(null)}>Choose another</button><button className="button primary" onClick={() => void verify(candidateToReview.path, candidateToReview.detected_version ?? undefined)}>Use this folder</button></div></div>}<div className="manual-path"><label className="sr-only" htmlFor="game-folder-path">Game folder path</label><input id="game-folder-path" value={manualPath} onChange={(event) => setManualPath(event.target.value)} placeholder="Or paste the game folder path" /><button className="button secondary" onClick={() => void verify(manualPath)}>Verify</button></div>{verified && <div className="verified-row" role="status"><ShieldCheck size={14} />Verified · game version {verified.version} · {translationSelection?.release ? `translation ${translationSelection.release.translation_version} selected automatically` : "translation unavailable for this exact version"}</div>}</div><div className="source-list"><div className="source-heading"><b>Game sources</b><small>Official links added by the title team</small></div>{sources.length ? sources.map((source) => <a href={source.url} target="_blank" rel="noreferrer" key={source.id}>{source.display_name}<span>↗</span></a>) : <small>No approved sources yet.</small>}</div>{status && <p className="modal-status" role="status">{status}</p>}{reporting ? <div className="report-box"><label htmlFor="report-title">Report title</label><input id="report-title" value={reportTitle} onChange={(event) => setReportTitle(event.target.value)} placeholder="What is wrong?" /><label htmlFor="report-description">Description</label><textarea id="report-description" value={reportDescription} onChange={(event) => setReportDescription(event.target.value)} placeholder="Describe the missing or incorrect translation" /><label><input type="checkbox" checked={diagnosticConsent} onChange={(event) => setDiagnosticConsent(event.target.checked)} />Allow diagnostic details to be attached</label><div><button className="button secondary" onClick={() => setReporting(false)}>Cancel</button><button className="button primary" onClick={() => void report()}>Send report</button></div></div> : <button className="text-button" onClick={() => setReporting(true)}>Report a missing translation</button>}<button className="button primary full" onClick={() => void launch()}><Download size={16} />{verified && translationSelection?.release ? "Launch with translation" : "Verify game and translation availability"}</button></div></section></div>;
}

function ChatView() {
  const [spaces, setSpaces] = useState<{ space: string; permissions: { can_write: boolean } }[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThread, setActiveThread] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => { void Promise.all([loadChatSpaces(), loadChatThreads()]).then(([nextSpaces, nextThreads]) => { setSpaces(nextSpaces); setThreads(nextThreads); }); }, []);
  const openThread = async (thread: ChatThread) => { setActiveThread(thread); setMessages(await loadChatMessages(thread.id)); };
  const createThread = async (space: string) => {
    try {
      const thread = await createChatThread({ space, visibility: "public", gameId: space === "users" ? "game-aurora" : undefined });
      setThreads((current) => [...current, thread]);
      await openThread(thread);
    } catch { setStatus("You do not have permission to create a thread here."); }
  };
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeThread || !draft.trim()) return;
    try { const message = await sendChatMessage(activeThread.id, draft.trim()); setMessages((current) => [...current, message]); setDraft(""); } catch { setStatus("Message could not be sent."); }
  };
  const visible = spaces.length ? spaces : [{ space: "users", permissions: { can_write: true } }];
  return <section className="profile-view"><p className="eyebrow"><BookOpen size={14} /> Communication</p><h1>Talk in the right room.</h1><p className="heading-copy">Spaces are filtered by role. Private account, payment and device data never appears in publisher discussions.</p><div className="chat-grid">{visible.map((item) => { const open = () => { const existing = threads.find((thread) => thread.space === item.space); if (existing) void openThread(existing); else if (item.permissions.can_write) void createThread(item.space); }; return <article className="chat-card" role="button" tabIndex={0} aria-label={`Open ${item.space} chat`} key={item.space} onClick={open} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }}><div className="chat-glyph">{item.space.slice(0, 1).toUpperCase()}</div><div><h2>{item.space[0].toUpperCase() + item.space.slice(1)}</h2><p>{threads.filter((thread) => thread.space === item.space).length ? `${threads.filter((thread) => thread.space === item.space).length} discussion(s)` : item.permissions.can_write ? "Start a discussion." : "Read-only for this account."}</p></div><span>Open ↗</span></article>; })}</div>{activeThread && <article className="chat-room"><div className="chat-room-head"><div><b>{activeThread.space} discussion</b><small>{activeThread.visibility} thread</small></div><button className="text-button" onClick={() => setActiveThread(null)}>Close</button></div><div className="chat-messages">{messages.map((message) => <p key={message.id}><b>{message.author_user_id}</b>{message.body}</p>)}</div><form className="chat-compose" onSubmit={send}><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a message" /><button className="button primary" type="submit">Send</button></form></article>}{status && <p className="modal-status">{status}</p>}</section>;
}

function LoginView({ onLogin }: { onLogin: (user: AuthenticatedUser) => void }) {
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
      const result = await login({ email, password, deviceName: "Windows desktop", deviceFingerprint: fingerprint });
      onLogin(result.user);
    } catch (error) {
      setStatus(error instanceof Error ? (error.message === "Failed to fetch" ? "API is offline. Start LumaTL API and try again." : "Invalid account details.") : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  };

  return <main className="login-shell"><div className="login-orbit"><div className="brand-lockup"><div className="brand-orbit"><span /></div><div><strong>Luma<span>TL</span></strong><small>translation library</small></div></div><div className="login-copy"><p className="eyebrow"><ShieldCheck size={14} /> Private launch access</p><h1>Your stories,<br /><em>closer.</em></h1><p>Sign in to check your entitlement online, link this Windows device, and launch translations for games you already own.</p></div></div><form className="login-card" onSubmit={submit}><p className="eyebrow">Welcome back</p><h2>Enter the library.</h2><label>Email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" /></label><label>Password<input type="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Your password" autoComplete="current-password" /></label>{status && <p className="login-status">{status}</p>}<button className="button primary full" disabled={busy}>{busy ? "Checking device…" : "Sign in securely"}</button><small className="login-note">Every translated launch performs a fresh online entitlement check.</small></form></main>;
}

function Profile({ account }: { account: AuthenticatedUser | null }) { const name = account?.email.split("@")[0] ?? "LumaTL member"; const tier = account?.subscription_tier ?? "vip"; return <section className="profile-view"><p className="eyebrow"><UserRound size={14} /> Account</p><h1>Your profile.</h1><div className="profile-grid"><div className="profile-card"><div className="profile-avatar">{name.slice(0, 2).toUpperCase()}</div><h2>{name}</h2><p>{account?.email ?? "Signed-in LumaTL account"}</p><span className={`tier-badge ${tier}`}>{tier.toUpperCase()} member</span></div><div className="subscription-card"><div className="card-kicker"><Sparkles size={14} /><span>Current plan</span></div><h2>{tier.toUpperCase()}</h2><p>Access is checked online before every translated launch.</p><div className="sub-row"><span>Status</span><b className="active-text">{account?.subscription_status ?? "active"}</b></div><div className="sub-row"><span>Linked device</span><b>Active</b></div></div></div></section>; }
function SettingsView({ hideGameWindow, onHideGameWindowChange }: { hideGameWindow: boolean; onHideGameWindowChange: (enabled: boolean) => void }) { return <section className="profile-view"><p className="eyebrow"><Settings size={14} /> Preferences</p><h1>Loader settings.</h1><div className="settings-list"><div><span><b>Launch provider automatically</b><small>Start the local translation bridge with every selected game.</small></span><button className="toggle on" aria-label="Launch provider automatically"><i /></button></div><div><span><b>Check for updates</b><small>Keep installed translations current when the loader opens.</small></span><button className="toggle on" aria-label="Check for updates"><i /></button></div><div><span><b>Hide game window on launch</b><small>Start the game hidden for private testing. Change this before the next launch.</small></span><button className={hideGameWindow ? "toggle on" : "toggle"} aria-pressed={hideGameWindow} aria-label="Hide game window on launch" onClick={() => onHideGameWindowChange(!hideGameWindow)}><i /></button></div><div><span><b>Language</b><small>Interface language for the loader.</small></span><select><option>English</option><option>Русский</option></select></div></div></section>; }
