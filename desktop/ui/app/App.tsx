// the75 Desktop's main window: a sidebar and one page at a time.
import { useState } from 'react';
import { useStatus } from './bits';
import { Dashboard } from './Dashboard';
import { Matches } from './Matches';
import { Drafts } from './Drafts';
import { Decks } from './Decks';
import { StatsPage } from './Stats';
import { SettingsPage } from './Settings';
import { toggleOverlay } from '../lib/tracker';

export type Page = 'home' | 'matches' | 'drafts' | 'decks' | 'stats' | 'settings';
const NAV: [Page, string][] = [['home', 'Dashboard'], ['matches', 'Matches'], ['drafts', 'Drafts'], ['decks', 'Decks'], ['stats', 'Stats'], ['settings', 'Settings']];

export function App() {
  const [page, setPage] = useState<Page>('home');
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const st = useStatus();
  const go = (p: Page, match?: string) => { setPage(p); setOpenMatch(match || null); };
  return (
    <div className="app-shell">
      <nav className="side-nav" aria-label="Pages">
        <div className="brand"><span className="mark">[75]</span><span>the75</span></div>
        {NAV.map(([p, label]) => <button key={p} className={page === p ? 'active' : ''} onClick={() => go(p)}>{label}</button>)}
        <div className="grow" />
        <div className="side-status">
          <Dot on={st.mtgo.found} label={st.mtgo.found ? 'MTGO: watching' : 'MTGO: not found'} />
          <Dot on={st.arena.found && st.arena.detailed !== false} warn={st.arena.found && st.arena.detailed === false} label={!st.arena.found ? 'Arena: not found' : st.arena.detailed === false ? 'Arena: turn on Detailed Logs' : 'Arena: watching'} />
          <Dot on={st.sync.linked && !st.sync.error} warn={!!st.sync.error} label={st.sync.linked ? (st.sync.error ? 'Backup: ' + st.sync.error : `Backed up as ${st.sync.user || 'you'}`) : 'Not linked to the75'} />
          {st.live && <button className="btn small" onClick={() => toggleOverlay(true)}>Show overlay</button>}
        </div>
      </nav>
      <main className="app-main">
        {!st.ready && <p className="muted small loading-line">Reading your logs…</p>}
        {page === 'home' && <Dashboard go={go} />}
        {page === 'matches' && <Matches initial={openMatch} />}
        {page === 'drafts' && <Drafts />}
        {page === 'decks' && <Decks />}
        {page === 'stats' && <StatsPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
    </div>
  );
}

function Dot({ on, warn, label }: { on: boolean; warn?: boolean; label: string }) {
  return <div className="status-line"><span className={`dot ${warn ? 'warn' : on ? 'on' : 'off'}`} />{label}</div>;
}
