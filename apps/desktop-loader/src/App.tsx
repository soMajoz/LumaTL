import { useMemo, useState } from "react";
import { BookOpen, ChevronDown, Download, Gamepad2, Grid2X2, Library, LogOut, Menu, Search, Settings, ShieldCheck, Sparkles, UserRound, X } from "lucide-react";

type Tier = "Free" | "VIP" | "Premium";
type Game = { id: string; title: string; subtitle: string; genre: string; tier: Tier; color: string; mark: string; progress?: number; installed?: boolean; updated?: boolean };

const games: Game[] = [
  { id: "aurora", title: "Aurora Letters", subtitle: "The city remembers what you forgot.", genre: "Narrative", tier: "Free", color: "#234b63", mark: "AL", installed: true, progress: 100 },
  { id: "afterlight", title: "Afterlight Protocol", subtitle: "A quiet signal from a vanished orbit.", genre: "Sci-fi", tier: "VIP", color: "#39584d", mark: "AP", updated: true },
  { id: "velvet", title: "Velvet Season", subtitle: "Every summer has a second act.", genre: "Drama", tier: "Premium", color: "#64454a", mark: "VS" },
  { id: "northbound", title: "Northbound", subtitle: "A train, three promises, no return ticket.", genre: "Romance", tier: "VIP", color: "#4c4c3e", mark: "NB" },
  { id: "paper-moon", title: "Paper Moon Motel", subtitle: "Leave a light on for the night shift.", genre: "Mystery", tier: "Premium", color: "#3e4d62", mark: "PM" },
  { id: "small-hours", title: "Small Hours", subtitle: "The conversations after everyone leaves.", genre: "Slice of life", tier: "Free", color: "#4a5a52", mark: "SH" },
];

const tierClass = (tier: Tier) => tier.toLowerCase();

export function App() {
  const [section, setSection] = useState("Library");
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("All genres");
  const [tier, setTier] = useState("All tiers");
  const [selected, setSelected] = useState<Game | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const filtered = useMemo(() => games.filter((game) => {
    const matchesQuery = `${game.title} ${game.subtitle}`.toLowerCase().includes(query.toLowerCase());
    const matchesGenre = genre === "All genres" || game.genre === genre;
    const matchesTier = tier === "All tiers" || game.tier === tier;
    return matchesQuery && matchesGenre && matchesTier;
  }), [query, genre, tier]);

  return <div className="app-shell">
    <aside className={mobileNav ? "sidebar open" : "sidebar"}>
      <div className="brand-lockup"><div className="brand-orbit"><span /></div><div><strong>Luma<span>TL</span></strong><small>translation library</small></div></div>
      <div className="account-chip"><div className="avatar">AG</div><div><b>Alex Green</b><small>VIP member</small></div><ChevronDown size={15} /></div>
      <nav><p className="nav-label">Workspace</p><NavItem icon={<Library size={17} />} label="Library" active={section === "Library"} onClick={() => { setSection("Library"); setMobileNav(false); }} /><NavItem icon={<Grid2X2 size={17} />} label="Browse catalog" active={section === "Browse catalog"} onClick={() => { setSection("Browse catalog"); setMobileNav(false); }} /><NavItem icon={<Download size={17} />} label="Updates" count="2" active={section === "Updates"} onClick={() => { setSection("Updates"); setMobileNav(false); }} /></nav>
      <nav className="nav-bottom"><p className="nav-label">Account</p><NavItem icon={<UserRound size={17} />} label="Profile" active={section === "Profile"} onClick={() => setSection("Profile")} /><NavItem icon={<Settings size={17} />} label="Settings" active={section === "Settings"} onClick={() => setSection("Settings")} /></nav>
      <div className="sidebar-foot"><div className="secure"><ShieldCheck size={15} /><span>Private catalog<br /><small>Device linked</small></span></div><button className="logout"><LogOut size={16} />Sign out</button></div>
    </aside>
    {mobileNav && <button className="scrim" aria-label="Close menu" onClick={() => setMobileNav(false)} />}
    <main className="main-content">
      <header className="topbar"><button className="icon-button mobile-menu" onClick={() => setMobileNav(true)}><Menu size={20} /></button><div className="breadcrumb"><span>Workspace</span><b>/</b><strong>{section}</strong></div><div className="top-actions"><button className="icon-button"><BookOpen size={18} /></button><button className="status-pill"><span />Provider online</button><button className="icon-button profile-mini">AG</button></div></header>
      {section === "Profile" ? <Profile /> : section === "Settings" ? <SettingsView /> : <>
        <section className="page-heading"><div><p className="eyebrow"><Sparkles size={14} /> Personal library</p><h1>Stories in your light.</h1><p className="heading-copy">Translations are ready when you are. Your games stay on your device.</p></div><div className="heading-stat"><b>3</b><span>installed<br />translations</span></div></section>
        <section className="feature-strip"><div className="feature-art"><div className="art-ring ring-one" /><div className="art-ring ring-two" /><span>AP</span></div><div className="feature-copy"><div className="feature-meta"><span className="new-dot" />New translation available</div><h2>Afterlight Protocol</h2><p>Russian translation · version 0.9.4</p></div><button className="button primary" onClick={() => setSelected(games[1])}><Download size={16} />Review update</button></section>
        <section className="catalog-tools"><div className="section-title"><h2>{section === "Updates" ? "Updates" : section === "Browse catalog" ? "Browse catalog" : "Your library"}</h2><span>{filtered.length} titles</span></div><div className="filters"><label className="search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles" /></label><select value={genre} onChange={(event) => setGenre(event.target.value)}><option>All genres</option><option>Narrative</option><option>Sci-fi</option><option>Drama</option><option>Romance</option><option>Mystery</option><option>Slice of life</option></select><select value={tier} onChange={(event) => setTier(event.target.value)}><option>All tiers</option><option>Free</option><option>VIP</option><option>Premium</option></select></div></section>
        <section className="game-grid">{filtered.map((game) => <GameCard key={game.id} game={game} onOpen={() => setSelected(game)} />)}</section>
      </>}
    </main>
    {selected && <GameModal game={selected} onClose={() => setSelected(null)} />}
  </div>;
}

function NavItem({ icon, label, active, count, onClick }: { icon: React.ReactNode; label: string; active: boolean; count?: string; onClick: () => void }) { return <button className={active ? "nav-item active" : "nav-item"} onClick={onClick}>{icon}<span>{label}</span>{count && <em>{count}</em>}</button>; }

function GameCard({ game, onOpen }: { game: Game; onOpen: () => void }) { return <article className="game-card" onClick={onOpen}><div className="cover" style={{ background: `linear-gradient(135deg, ${game.color}, #17222c)` }}><div className="cover-stars">✦　·　✧</div><span className="cover-mark">{game.mark}</span><span className={`tier-badge ${tierClass(game.tier)}`}>{game.tier}</span>{game.updated && <span className="update-badge">Update</span>}</div><div className="card-body"><div className="card-kicker"><span>{game.genre}</span><i />{game.installed ? <span className="installed"><span />Installed</span> : <span>v1.0.0</span>}</div><h3>{game.title}</h3><p>{game.subtitle}</p>{game.installed ? <div className="progress-row"><span>Ready to play</span><b>100%</b></div> : <button className="card-action" onClick={(event) => { event.stopPropagation(); onOpen(); }}>{game.tier === "Free" ? "Install translation" : "View access"}<span>↗</span></button>}</div></article>; }

function GameModal({ game, onClose }: { game: Game; onClose: () => void }) { return <div className="modal-backdrop" onClick={onClose}><section className="modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={onClose}><X size={18} /></button><div className="modal-cover" style={{ background: `linear-gradient(135deg, ${game.color}, #17222c)` }}><span>{game.mark}</span></div><div className="modal-content"><div className="card-kicker"><span>{game.genre}</span><i /><span className={`tier-text ${tierClass(game.tier)}`}>{game.tier} access</span></div><h2>{game.title}</h2><p>{game.subtitle}</p><div className="install-note"><ShieldCheck size={18} /><span><b>Game files stay yours</b><small>LumaTL adds translation at launch and never downloads the original game.</small></span></div><button className="button primary full" onClick={onClose}><Download size={16} />{game.installed ? "Launch with translation" : "Install translation"}</button></div></section></div>; }

function Profile() { return <section className="profile-view"><p className="eyebrow"><UserRound size={14} /> Account</p><h1>Your profile.</h1><div className="profile-grid"><div className="profile-card"><div className="profile-avatar">AG</div><h2>Alex Green</h2><p>alex.green@example.com</p><span className="tier-badge vip">VIP member</span></div><div className="subscription-card"><div className="card-kicker"><Sparkles size={14} /><span>Current plan</span></div><h2>VIP</h2><p>Access to the private VIP catalog and launch-time translation provider.</p><div className="sub-row"><span>Status</span><b className="active-text">Active</b></div><div className="sub-row"><span>Renews</span><b>14 October 2026</b></div></div></div></section>; }
function SettingsView() { return <section className="profile-view"><p className="eyebrow"><Settings size={14} /> Preferences</p><h1>Loader settings.</h1><div className="settings-list"><div><span><b>Launch provider automatically</b><small>Start the local translation bridge with every selected game.</small></span><button className="toggle on"><i /></button></div><div><span><b>Check for updates</b><small>Keep installed translations current when the loader opens.</small></span><button className="toggle on"><i /></button></div><div><span><b>Language</b><small>Interface language for the loader.</small></span><select><option>English</option><option>Русский</option></select></div></div></section>; }
