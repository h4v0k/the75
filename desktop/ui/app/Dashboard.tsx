// Home: what the tracker sees right now, today's results and the latest matches and drafts.
import { all } from '../lib/store';
import { sessions, stats } from '../../core/stats.ts';
import { Empty, RateCell, Result, ago, fmtName, useLoad, useStatus } from './bits';
import type { Page } from './App';

export function Dashboard({ go }: { go: (p: Page, match?: string) => void }) {
  const st = useStatus();
  const data = useLoad(async () => {
    const [matches, drafts] = await Promise.all([all('matches'), all('drafts')]);
    matches.sort((a, b) => b.startedAt - a.startedAt);
    drafts.sort((a, b) => b.startedAt - a.startedAt);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const ss = sessions(matches);
    const cur = ss[0] && Date.now() - ss[0].end < 90 * 60e3 ? ss[0] : null;
    return { session: cur, recent: matches.slice(0, 8), drafts: drafts.slice(0, 4), today: stats(matches.filter(m => m.startedAt >= today.getTime())), week: stats(matches.filter(m => m.startedAt >= Date.now() - 7 * 864e5)), total: matches.length };
  });
  return (
    <div className="page">
      <h1>Dashboard</h1>
      {st.live && <div className="live-card"><b>Playing now:</b> game {st.live.game} vs {st.live.opp}, turn {st.live.turn}</div>}
      <div className="tiles">
        <div className="tile"><span className="tile-label">This session</span>{data?.session ? <RateCell r={data.session.record} min={1} /> : <span className="muted small">No session going</span>}</div>
        <div className="tile"><span className="tile-label">Today</span>{data ? <RateCell r={data.today.matches} min={1} /> : '…'}</div>
        <div className="tile"><span className="tile-label">Last 7 days</span>{data ? <RateCell r={data.week.matches} /> : '…'}</div>
        <div className="tile"><span className="tile-label">Games, last 7 days</span>{data ? <RateCell r={data.week.games} /> : '…'}</div>
        <div className="tile"><span className="tile-label">MTGO</span><span>{st.mtgo.found ? `${st.mtgo.imported} game logs read${st.mtgo.user ? ` · ${st.mtgo.user}` : ''}` : 'MTGO’s folder wasn’t found. Set it in Settings.'}</span></div>
      </div>
      {st.mtgo.error && <p className="notice warn">{st.mtgo.error}</p>}
      {st.mtgo.found && st.mtgo.logs > 0 && st.mtgo.clientLog === false && <p className="notice warn">MTGO’s game logs were found but its mtgo.log wasn’t, so matches won’t show their event, format, registered deck or sideboarding. Check Settings → MTGO shows the folder MTGO is installed in, and let us know if it’s somewhere unusual.</p>}
      {st.arena.found && st.arena.detailed === false && <p className="notice warn">MTG Arena is writing short logs. In Arena, open Options → Account, turn on <b>Detailed Logs (Plugin Support)</b>, then restart Arena.</p>}
      <section>
        <div className="section-head"><h2>Latest matches</h2><button className="btn small" onClick={() => go('matches')}>All matches</button></div>
        {data && !data.recent.length && <Empty title="No matches yet">Play a match on MTGO or MTG Arena and it shows up here. Old MTGO matches are read from MTGO’s game logs automatically.</Empty>}
        {data && data.recent.length > 0 && (
          <table className="t-table">
            <thead><tr><th>When</th><th>Format</th><th>My deck</th><th>Opponent</th><th>Their deck</th><th>Result</th></tr></thead>
            <tbody>{data.recent.map(m => (
              <tr key={m.id} className="clickable" onClick={() => go('matches', m.id)}>
                <td>{ago(m.startedAt)}</td><td>{fmtName(m.format)}</td><td>{m.deckName || m.myArch || '—'}</td><td>{m.opp}</td><td>{m.oppArch || '—'}</td>
                <td><Result r={m.result} m={m} /> <span className="muted small">{m.wins}–{m.losses}</span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      {data && data.drafts.length > 0 && (
        <section>
          <div className="section-head"><h2>Latest drafts</h2><button className="btn small" onClick={() => go('drafts')}>All drafts</button></div>
          <ul className="plain-list">{data.drafts.map(d => <li key={d.id}><b>{d.set || d.event}</b> <span className="muted">{d.platform === 'arena' ? 'Arena' : 'MTGO'} · {ago(d.startedAt)} · {d.picks.length} picks · {d.wins}–{d.losses}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}
