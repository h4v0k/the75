// Win rates over tracked matches, with breakdowns and a sideboard guide built from the player's own games.
import { useMemo, useState } from 'react';
import { all } from '../lib/store';
import { filterMatches, sideboardGuide, stats } from '../../core/stats.ts';
import { Empty, RateCell, fmtName, pctText, useLoad } from './bits';

const PERIODS: [string, number][] = [['Last 7 days', 7], ['Last 30 days', 30], ['Last 90 days', 90], ['All time', 0]];

export function StatsPage() {
  const matches = useLoad(() => all('matches'));
  const [platform, setPlatform] = useState('');
  const [format, setFormat] = useState('');
  const [deck, setDeck] = useState('');
  const [days, setDays] = useState(30);
  const formats = useMemo(() => [...new Set((matches || []).map(m => m.format).filter(Boolean))] as string[], [matches]);
  const myDecks = useMemo(() => [...new Set((matches || []).filter(m => !format || m.format === format).map(m => m.deckName || m.myArch || '').filter(Boolean))].sort(), [matches, format]);
  const list = useMemo(() => filterMatches(matches || [], { platform, format, deck, since: days ? Date.now() - days * 864e5 : undefined }), [matches, platform, format, deck, days]);
  const s = useMemo(() => stats(list, Math.min(days || 30, 60)), [list, days]);
  const sb = useMemo(() => sideboardGuide(list), [list]);
  return (
    <div className="page">
      <h1>Stats</h1>
      <div className="filters">
        <select value={platform} onChange={e => setPlatform(e.target.value)} aria-label="Client"><option value="">MTGO and Arena</option><option value="mtgo">MTGO</option><option value="arena">MTG Arena</option></select>
        <select value={format} onChange={e => { setFormat(e.target.value); setDeck(''); }} aria-label="Format"><option value="">All formats</option>{formats.map(f => <option key={f} value={f}>{fmtName(f)}</option>)}</select>
        <select value={deck} onChange={e => setDeck(e.target.value)} aria-label="Deck"><option value="">All my decks</option>{myDecks.map(d => <option key={d} value={d}>{d}</option>)}</select>
        <select value={days} onChange={e => setDays(+e.target.value)} aria-label="Period">{PERIODS.map(([l, d]) => <option key={d} value={d}>{l}</option>)}</select>
      </div>
      {!list.length ? <Empty title="No finished matches here">Change the filters, or play a few matches.</Empty> : <>
        <div className="tiles">
          <div className="tile"><span className="tile-label">Matches</span><RateCell r={s.matches} /></div>
          <div className="tile"><span className="tile-label">Games</span><RateCell r={s.games} /></div>
          <div className="tile"><span className="tile-label">On the play</span><RateCell r={s.onPlay} /></div>
          <div className="tile"><span className="tile-label">On the draw</span><RateCell r={s.onDraw} /></div>
          <div className="tile"><span className="tile-label">Game 1</span><RateCell r={s.preBoard} /></div>
          <div className="tile"><span className="tile-label">Games 2 and 3</span><RateCell r={s.postBoard} /></div>
          <div className="tile"><span className="tile-label">Streak</span><span>{s.streak.n ? `${s.streak.n} ${s.streak.kind === 'W' ? 'win' : 'loss'}${s.streak.n > 1 ? (s.streak.kind === 'W' ? 's' : 'es') : ''}` : '—'} <span className="muted small">best {s.longestWin}</span></span></div>
          <div className="tile"><span className="tile-label">Average game</span><span>{s.avgTurns ? `${s.avgTurns.toFixed(1)} turns` : '—'}</span></div>
        </div>
        {s.days.some(d => d.matches.w + d.matches.l > 0) && <section>
          <h2>Match results by day</h2>
          <div className="day-bars" role="img" aria-label="Wins and losses by day">{s.days.map(d => {
            const n = d.matches.w + d.matches.l, max = Math.max(1, ...s.days.map(x => x.matches.w + x.matches.l));
            return <div key={d.day} className="day" title={`${d.day}: ${d.matches.w}–${d.matches.l}`}><span className="w" style={{ height: `${(d.matches.w / max) * 100}%` }} /><span className="l" style={{ height: `${(d.matches.l / max) * 100}%` }} />{n ? null : <span className="none" />}</div>;
          })}</div>
          <p className="muted small"><span className="key w" /> wins <span className="key l" /> losses</p>
        </section>}
        <div className="two-col">
          <section><h2>Against</h2><Breakdown rows={s.byOpp} /></section>
          <section><h2>With</h2><Breakdown rows={s.byDeck} /></section>
        </div>
        <section>
          <h2>Mulligans</h2>
          <table className="t-table narrow"><thead><tr><th>Kept</th><th>Games</th></tr></thead>
            <tbody>{s.byHand.map(h => <tr key={h.hand}><td>{h.hand} cards</td><td><RateCell r={h.games} /></td></tr>)}</tbody></table>
        </section>
        <section>
          <h2>Sideboard guide from your games</h2>
          {!sb.length ? <p className="muted">Shows up once MTGO has logged the decks you used in games 2 and 3 (MTGO writes this to mtgo.log).</p> : (
            <table className="t-table"><thead><tr><th>Against</th><th>Post-board games</th><th>Brought in</th><th>Took out</th></tr></thead>
              <tbody>{sb.map(r => (
                <tr key={r.opp}><td>{r.opp}</td><td><RateCell r={r.post} min={3} /></td>
                  <td className="sb in">{r.in.slice(0, 8).map(c => `${Math.round(c.avg)} ${c.card}${r.games > 1 ? ` (${Math.round((c.n / r.games) * 100)}%)` : ''}`).join(', ')}</td>
                  <td className="sb out">{r.out.slice(0, 8).map(c => `${Math.round(c.avg)} ${c.card}${r.games > 1 ? ` (${Math.round((c.n / r.games) * 100)}%)` : ''}`).join(', ')}</td></tr>
              ))}</tbody></table>
          )}
        </section>
      </>}
    </div>
  );
}

function Breakdown({ rows }: { rows: { key: string; n: number; matches: { w: number; l: number; pct: number | null }; games: { w: number; l: number; pct: number | null } }[] }) {
  return (
    <table className="t-table">
      <thead><tr><th>Deck</th><th>Matches</th><th>Games</th></tr></thead>
      <tbody>{rows.slice(0, 25).map(r => <tr key={r.key}><td>{r.key}</td><td><RateCell r={r.matches} /></td><td title={pctText(r.games)}><RateCell r={r.games} /></td></tr>)}</tbody>
    </table>
  );
}
