import { Component, Suspense, lazy, useEffect, useState, type ErrorInfo, type ReactElement, type ReactNode } from 'react';
import { LANGS, lang, setLang, t } from './lib/i18n';
import { AuthProvider, Toasts, toast, useAuth, useTheme } from './state';
import { Link, match, navigate, useRoute } from './router';
import { Avatar, HoverPreview, Icon, Menu, MenuItem, Modal, Slogan, Spinner, Wordmark } from './components/ui';
import { NewDeckButton } from './components/NewDeck';
import { GlobalSearch } from './components/GlobalSearch';
import { CardPreviewHost } from './components/CardPreview';
import { ReportIssueButton, SupportButton } from './components/ReportIssue';
import * as api from './lib/api';
import { Home } from './pages/Home';
import { Browse } from './pages/Browse';

// Pages most visitors never open are split into their own chunks.
const DeckPage = lazy(() => import('./pages/Deck').then(m => ({ default: m.DeckPage })));
const PrivacyPage = lazy(() => import('./pages/Legal').then(m => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('./pages/Legal').then(m => ({ default: m.TermsPage })));
const CopyrightPage = lazy(() => import('./pages/Legal').then(m => ({ default: m.CopyrightPage })));
const AccessibilityPage = lazy(() => import('./pages/Legal').then(m => ({ default: m.AccessibilityPage })));
const CreditsPage = lazy(() => import('./pages/Legal').then(m => ({ default: m.CreditsPage })));
const MyDecks = lazy(() => import('./pages/MyDecks').then(m => ({ default: m.MyDecks })));
const CardsPage = lazy(() => import('./pages/Cards').then(m => ({ default: m.CardsPage })));
const CardPage = lazy(() => import('./pages/Cards').then(m => ({ default: m.CardPage })));
const FormatsPage = lazy(() => import('./pages/Formats').then(m => ({ default: m.FormatsPage })));
const MetaPage = lazy(() => import('./pages/Tournaments').then(m => ({ default: m.MetaPage })));
const ArchetypePage = lazy(() => import('./pages/Tournaments').then(m => ({ default: m.ArchetypePage })));
const EventsPage = lazy(() => import('./pages/Tournaments').then(m => ({ default: m.EventsPage })));
const EventPage = lazy(() => import('./pages/Tournaments').then(m => ({ default: m.EventPage })));
const PlayerPage = lazy(() => import('./pages/Tournaments').then(m => ({ default: m.PlayerPage })));
const TournamentDeckPage = lazy(() => import('./pages/Tournaments').then(m => ({ default: m.TournamentDeckPage })));
const ProfilePage = lazy(() => import('./pages/Profile').then(m => ({ default: m.ProfilePage })));
const LoginPage = lazy(() => import('./pages/Login').then(m => ({ default: m.LoginPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then(m => ({ default: m.SettingsPage })));
const ImportPage = lazy(() => import('./pages/Import').then(m => ({ default: m.ImportPage })));
const AdminPage = lazy(() => import('./pages/Admin').then(m => ({ default: m.AdminPage })));
const ForgotPage = lazy(() => import('./pages/Account').then(m => ({ default: m.ForgotPage })));
const ResetPage = lazy(() => import('./pages/Account').then(m => ({ default: m.ResetPage })));
const Top8Page = lazy(() => import('./pages/Top8').then(m => ({ default: m.Top8Page })));
const OcelotPage = lazy(() => import('./pages/Ocelot').then(m => ({ default: m.OcelotPage })));
const GuessDeckPage = lazy(() => import('./pages/GuessDeck').then(m => ({ default: m.GuessDeckPage })));
const CutTablePage = lazy(() => import('./pages/CutTable').then(m => ({ default: m.CutTablePage })));
const LifeCounterPage = lazy(() => import('./pages/LifeCounter').then(m => ({ default: m.LifeCounterPage })));
const RulesPage = lazy(() => import('./pages/Rules').then(m => ({ default: m.RulesPage })));
const RulePage = lazy(() => import('./pages/Rules').then(m => ({ default: m.RulePage })));
const AskJudgePage = lazy(() => import('./pages/AskJudge').then(m => ({ default: m.AskJudgePage })));
const RulesFullPage = lazy(() => import('./pages/RulesFull').then(m => ({ default: m.RulesFullPage })));
const GlossaryPage = lazy(() => import('./pages/Rules').then(m => ({ default: m.GlossaryPage })));
const PolicyDocPage = lazy(() => import('./pages/Policy').then(m => ({ default: m.PolicyDocPage })));
const JudgePage = lazy(() => import('./pages/Judge').then(m => ({ default: m.JudgePage })));
const CalendarPage = lazy(() => import('./pages/Calendar').then(m => ({ default: m.CalendarPage })));
const EventLocatorPage = lazy(() => import('./pages/EventLocator').then(m => ({ default: m.EventLocatorPage })));
const ReportsPage = lazy(() => import('./pages/Reports').then(m => ({ default: m.ReportsPage })));
const ReportPage = lazy(() => import('./pages/Reports').then(m => ({ default: m.ReportPage })));
const PreviewsPage = lazy(() => import('./pages/Previews').then(m => ({ default: m.PreviewsPage })));
const PreviewSetPage = lazy(() => import('./pages/Previews').then(m => ({ default: m.PreviewSetPage })));
const VerifyEmailPage = lazy(() => import('./pages/Account').then(m => ({ default: m.VerifyEmailPage })));
const DesktopPage = lazy(() => import('./pages/Desktop').then(m => ({ default: m.DesktopPage })));
const DesktopLinkPage = lazy(() => import('./pages/Desktop').then(m => ({ default: m.DesktopLinkPage })));

// A stale tab after a deploy can't fetch old chunk files; show a reload prompt instead of a blank page.
class PageBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    const stale = /dynamically imported module|Importing a module script|ChunkLoadError|Loading chunk/i.test(String(this.state.error.message || this.state.error));
    return (
      <div className="wrap page"><div className="empty" role="alert">
        <h2>{stale ? 'The site was updated' : 'Something went wrong'}</h2>
        <p>{stale ? 'A newer version of the75 is available. Reload to continue.' : 'This page failed to load. Reloading may fix it.'}</p>
        <button className="btn primary" onClick={() => location.reload()}>Reload</button>
      </div></div>
    );
  }
}

export function App() {
  return <AuthProvider><Shell /></AuthProvider>;
}

const ROUTES: [string, (p: Record<string, string>) => ReactElement][] = [
  ['/', () => <Home />],
  ['/decks', () => <Browse />],
  ['/decks/:id', p => <DeckPage key={p.id} id={p.id} />],
  ['/my/decks', () => <MyDecks />],
  ['/import', () => <ImportPage />],
  ['/cards', () => <CardsPage />],
  ['/cards/:id', p => <CardPage id={p.id} />],
  ['/formats', () => <FormatsPage />],
  ['/previews', () => <PreviewsPage />],
  ['/previews/:code', p => /^[a-z0-9]{2,8}$/.test(p.code) ? <PreviewSetPage key={p.code} code={p.code} /> : <NotFound />],
  ['/meta', () => <MetaPage />],
  ['/meta/archetype/:id', p => /^\d{1,9}(-[a-z0-9-]+)?$/.test(p.id) ? <ArchetypePage id={parseInt(p.id, 10)} /> : <NotFound />],
  ['/reports', () => <ReportsPage />],
  ['/reports/:format', p => <ReportsPage key={p.format} format={p.format} />],
  ['/reports/:format/:week', p => <ReportPage key={p.format + p.week} format={p.format} week={p.week} />],
  ['/events', () => <EventsPage />],
  ['/events/:id', p => <EventPage id={p.id} />],
  ['/calendar', () => <CalendarPage />],
  ['/lists/:id', p => <TournamentDeckPage id={p.id} />],
  ['/players/:name', p => <PlayerPage key={p.name} name={p.name} />],
  ['/users/:name', p => <ProfilePage username={p.name} />],
  ['/login', () => <LoginPage mode="signin" />],
  ['/signup', () => <LoginPage mode="signup" />],
  ['/settings', () => <SettingsPage />],
  ['/privacy', () => <PrivacyPage />],
  ['/terms', () => <TermsPage />],
  ['/copyright', () => <CopyrightPage />],
  ['/accessibility', () => <AccessibilityPage />],
  ['/credits', () => <CreditsPage />],
  ['/forgot', () => <ForgotPage />],
  ['/reset', () => <ResetPage />],
  ['/verify-email', () => <VerifyEmailPage />],
  ['/admin', () => <AdminPage />],
  ['/desktop', () => <DesktopPage />],
  ['/desktop/link', () => <DesktopLinkPage />],
  ['/tools/top8', () => <Top8Page />],
  ['/tools/events', () => <EventLocatorPage />],
  ['/tools/ocelot', () => <OcelotPage />],
  ['/tools/guess', () => <GuessDeckPage />],
  ['/tools/rounds', () => <CutTablePage />],
  ['/tools/life', () => <LifeCounterPage />],
  ['/tools/judge', () => <AskJudgePage />],
  ['/judge/:id', p => <JudgePage id={p.id} />],
  ['/rules', () => <RulesPage />],
  ['/rules/full', () => <RulesFullPage />],
  ['/rules/glossary', () => <GlossaryPage />],
  ['/rules/:ref', p => <RulePage key={p.ref.slice(0, 3)} rule={p.ref} />],
  ['/policy', () => <RulesPage />],
  ['/policy/:doc', p => <PolicyDocPage key={p.doc} doc={p.doc} />],
  ['/policy/:doc/:sec', p => <PolicyDocPage key={p.doc} doc={p.doc} section={p.sec} />],
];

function Shell() {
  const { path } = useRoute();
  const { ready, needsUsername } = useAuth();
  let page: ReactElement | null = null;
  for (const [pattern, render] of ROUTES) { const m = match(pattern, path); if (m) { page = render(m); break; } }
  return (
    <>
      <a className="skip" href="#main">{t('Skip to content')}</a>
      <TopBar />
      <main id="main" tabIndex={-1}>
        {!ready ? <Spinner /> : <PageBoundary key={path}><Suspense fallback={<Spinner />}>{page || <NotFound />}</Suspense></PageBoundary>}
      </main>
      <Footer />
      {needsUsername && <UsernameModal />}
      <HoverPreview />
      <CardPreviewHost />
      <ToTop />
      <Toasts />
    </>
  );
}

function TopBar() {
  const { user, signOut } = useAuth();
  const { path } = useRoute();
  const [theme, setTheme] = useTheme();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const nav = [
    ['/decks', t('Decks')],
    ['/cards', t('Cards')],
    ['/previews', t('Previews')],
    ['/meta', t('Meta')],
    ['/reports', t('Reports')],
    ['/events', t('Tournaments')],
    ['/calendar', t('Calendar')],
    ['/formats', t('Formats & bans')],
    ...(user ? [['/my/decks', t('My decks')]] : []),
  ];
  return (
    <header className="topbar">
      <div className="topbar-inner wrap">
        <Link to="/" className="brand" aria-label={t('the75 home')}><Wordmark /></Link>
        <button className="icon-btn nav-toggle" aria-label={open ? t('Close menu') : t('Open menu')} aria-expanded={open} onClick={() => setOpen(o => !o)}><Icon name="list" /></button>
        <nav className={`nav ${open ? 'open' : ''}`} aria-label={t('Main')}>
          {nav.map(([to, label]) => <Link key={to} to={to} className={path === to || (to !== '/' && path.startsWith(to + '/')) ? 'active' : ''}>{label}</Link>)}
        </nav>
        <GlobalSearch />
        <div className="topbar-actions">
          <NewDeckButton />
          <button className="icon-btn theme-btn" aria-label={theme === 'dark' ? t('Use light theme') : t('Use dark theme')} title={t('Theme')} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
          <Menu className="icon-btn toolbox-btn" title={t('Toolbox')} label={<Icon name="toolbox" size={18} />}>
            <MenuItem icon="trophy" onClick={() => navigate('/tools/top8')}>{t('Top 8 draw calculator')}</MenuItem>
            <MenuItem icon="pin" onClick={() => navigate('/tools/events')}>{t('Event locator')}</MenuItem>
            <MenuItem icon="table" onClick={() => navigate('/tools/rounds')}>{t('Rounds and cut table')}</MenuItem>
            <MenuItem icon="target" onClick={() => navigate('/tools/guess')}>{t('Guess the deck')}</MenuItem>
            <MenuItem icon="heart" onClick={() => navigate('/tools/life')}>{t('Life counter')}</MenuItem>
            <MenuItem icon="paw" onClick={() => navigate('/tools/ocelot')}>{t('Ocelot Pride calculator')}</MenuItem>
            <MenuItem icon="search" onClick={() => navigate('/rules')}>{t('Rules lookup')}</MenuItem>
            <MenuItem icon="list" onClick={() => navigate('/rules/full')}>{t('Hyperlinked rules')}</MenuItem>
            <MenuItem icon="shield" onClick={() => navigate('/tools/judge')}>{t('Ask a judge')}</MenuItem>
          </Menu>
          {user ? (
            <Menu className="account-btn" label={<><Avatar pid={user.avatar} name={user.username || user.email || '?'} /><span className="hide-sm">{user.username || t('Account')}</span><Icon name="chevron" size={14} /></>}>
              {user.username && <MenuItem icon="user" onClick={() => navigate(`/users/${user.username}`)}>{t('Profile')}</MenuItem>}
              <MenuItem icon="folder" onClick={() => navigate('/my/decks')}>{t('My decks')}</MenuItem>
              <MenuItem icon="upload" onClick={() => navigate('/import')}>{t('Bulk import')}</MenuItem>
              <MenuItem icon="edit" onClick={() => navigate('/settings')}>{t('Settings')}</MenuItem>
              <MenuItem icon="globe" onClick={() => setLang(otherLang.code)}><span lang={otherLang.code}>{otherLang.label}</span></MenuItem>
              {user.is_admin && <MenuItem icon="shield" onClick={() => navigate('/admin')}>{t('Admin')}</MenuItem>}
              <MenuItem icon="back" onClick={async () => { await signOut(); navigate('/'); toast(t('Signed out')); }}>{t('Sign out')}</MenuItem>
            </Menu>
          ) : (
            <><Link to={/^\/(login|signup|forgot|reset|verify-email)(?=[/?#]|$)/.test(path) ? '/login' : `/login?next=${encodeURIComponent(path)}`} className="btn ghost">{t('Sign in')}</Link><Link to="/signup" className="btn primary">{t('Sign up')}</Link></>
          )}
        </div>
      </div>
    </header>
  );
}

/** The language the switch offers: the other one, named in its own language so anyone can find their way back. */
const otherLang = LANGS.find(l => l.code !== lang)!;

function Footer() {
  return (
    <footer className="foot">
      <div className="wrap foot-inner">
        <div className="foot-top"><div className="foot-brand"><Wordmark /><Slogan /></div><div className="foot-links"><a className="link-btn foot-report" href="https://x.com/the75gg" target="_blank" rel="noopener noreferrer"><Icon name="xlogo" size={14} />{t('Follow on X')}</a><SupportButton /><ReportIssueButton /></div></div>
        <nav className="foot-legal" aria-label={t('Legal')}><Link to="/privacy">{t('Privacy')}</Link><Link to="/terms">{t('Terms')}</Link><Link to="/copyright">{t('Copyright')}</Link><Link to="/accessibility">{t('Accessibility')}</Link><Link to="/credits">{t('Data credits')}</Link><a href="mailto:legal@the75.gg">{t('Contact')}</a><button type="button" className="link-btn" lang={otherLang.code} onClick={() => setLang(otherLang.code)}>{otherLang.label}</button></nav>
        <p className="muted foot-credit">{t('Card data and images from Scryfall; prices from TCGplayer via Scryfall. Tournament results from Magic Online, Melee and TopDeck.gg.')} <Link to="/credits">{t('All data credits')}</Link></p>
        <p className="muted foot-credit">the75 is unofficial Fan Content permitted under the <a href="https://company.wizards.com/en/legal/fancontentpolicy" target="_blank" rel="noopener noreferrer">Fan Content Policy</a>. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.</p>
      </div>
    </footer>
  );
}

function NotFound() {
  return <div className="wrap page"><div className="empty"><h1>{t('Page not found')}</h1><p>{t("That link doesn't go anywhere.")}</p><Link to="/" className="btn primary">{t('Go home')}</Link></div></div>;
}

function UsernameModal() {
  const { user, setUser, signOut } = useAuth();
  // Suggest a username from their email so most people just press Continue.
  const [name, setName] = useState(() => {
    const s = (user?.email || '').split('@')[0].normalize('NFKD').replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
    return s.length >= 3 ? s : '';
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) { setErr(t('3 to 20 letters, numbers or underscores.')); return; }
    setBusy(true); setErr('');
    try { setUser(await api.updateMe({ username: name })); toast(t('Welcome, {name}!', { name }), 'ok'); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={t('Pick a username')} onClose={() => signOut()}>
      <p className="muted">{t('This is how other players see you and the address of your profile.')}</p>
      <form onSubmit={e => { e.preventDefault(); save(); }}>
        <label className="field"><span>{t('Username')}</span><input value={name} onChange={e => setName(e.target.value.trim())} autoComplete="username" maxLength={20} placeholder="e.g. havok" /></label>
        {err && <p className="form-error">{err}</p>}
        <div className="row-end"><button className="btn primary" disabled={busy}>{busy ? t('Saving…') : t('Continue')}</button></div>
      </form>
    </Modal>
  );
}

// Phones: a button back to the top once you've scrolled down a long page.
function ToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(window.scrollY > 700);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  if (!show) return null;
  return <button className="to-top" aria-label={t('Back to top')} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><Icon name="chevron" /></span></button>;
}
