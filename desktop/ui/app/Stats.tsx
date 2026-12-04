// Win rates over tracked matches, with breakdowns and a sideboard guide built from the player's own games.
import { useMemo, useState } from 'react';
import { all } from '../lib/store';
import { eventRuns, filterMatches, matchups, sessions, sideboardGuide, stats, toCsv, type Rate } from '../../core/stats.ts';
import { eventKind } from '../../core/stream.ts';
import type { MatchRec } from '../../core/types.ts';
import { copy } from '../lib/platform';
import { Empty, RateCell, Result, fmtDate, fmtName, fmtTime, pctText, toast, useLoad } from './bits';

const PERIODS: [string, number][] = [['Last 7 days', 7], ['Last 30 days', 30], ['Last 90 days', 90], ['All time', 0]];

export function StatsPage() {
  const matches = useLoad(() => all('matches'));
  const [platform, setPlatform] = useState('');
  const [format, setFormat] = useState('');
  const [deck, setDeck] = useState('');
  const [days, setDays] = useState(30);
  const [kind, setKind] = useState('');
  const [tab, setTab] = useState<'overview' | 'decks' | 'events' | 'sessions'>('overview');
  const formats = useMemo(() => [...new Set((matches || []).map(m => m.format).filter(Boolean))] as string[], [matches]);
  const myDecks = useMemo(() => [...new Set((matches || []).filter(m => !format || m.format === format).map(m => m.deckName || m.myArch || '').filter(Boolean))].sort(), [matches, format]);
  const kinds = useMemo(() => [...new Set((matches || []).map(m => eventKind(m.event, m.platform)))].sort(), [matches]);
  const since = days ? Date.now() - days * 864e5 : undefined;
  const list = useMemo(() => filterMatches(matches || [], { platform, format, deck, kind, since }), [matches, platform, format, deck, kind, days]);
  // Events and sessions are built from all matches, then picked by when they started, so a league that began before
  // the period still shows its whole record.
  const unclipped = useMemo(() => filterMatches(matches || [], { platform, format, deck, kind, unfinished: true }), [matches, platform, format, deck, kind]);
  const s = useMemo(() => stats(list, Math.min(days || 30, 60)), [list, days]);
  const sb = useMemo(() => sideboardGuide(list), [list]);
  return (
    <div className="page">
      <h1>Stats</h1>
      <div className="filters">
        <select value={platform} onChange={e => setPlatform(e.target.value)} aria-label="Client"><option value="">MTGO and Arena</option><option value="mtgo">MTGO</option><option value="arena">MTG Arena</option></select>
        <select value={format} onChange={e => { setFormat(e.target.value); setDeck(''); }} aria-label="Format"><option value="">All formats</option>{formats.map(f => <option key={f} value={f}>{fmtName(f)}</option>)}</select>
        <select value={deck} onChange={e => setDeck(e.target.value)} aria-label="Deck"><option value="">All my decks</option>{myDecks.map(d => <option key={d} value={d}>{d}</option>)}</select>
        <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Event type"><option value="">All event types</option>{kinds.map(k => <option key={k} value={k}>{k}</option>)}</select>
        <select value={days} onChange={e => setDays(+e.target.value)} aria-label="Period">{PERIODS.map(([l, d]) => <option key={d} value={d}>{l}</option>)}</select>
        <button className="btn small" onClick={async () => toast((await copy(toCsv(list))) ? `Copied ${list.length} matches as CSV (one row per game). Paste into a spreadsheet.` : 'Couldn’t copy')}>Copy as CSV</button>
      </div>
      <div className="tabs" role="tablist">{([['overview', 'Overview'], ['decks', 'Decks & matchups'], ['events', 'Leagues & events'], ['sessions', 'Sessions']] as const).map(([k, l]) =>
        <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {!(tab === 'events' || tab === 'sessions' ? unclipped : list).length ? <Empty title="No finished matches here">Change the filters, or play a few matches.</Empty> : tab === 'decks' ? <DecksTab list={list} /> : tab === 'events' ? <EventsTab list={unclipped} since={since} /> : tab === 'sessions' ? <SessionsTab list={unclipped} since={since} /> : <>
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

/** Each of my decks: its record, then every matchup with play/draw, game 1 vs games 2–3 and mulligan rate. */
function DecksTab({ list }: { list: MatchRec[] }) {
  const decks = useMemo(() => stats(list).byDeck, [list]);
  const [pick, setPick] = useState<string>('');
  const deck = pick && decks.some(d => d.key === pick) ? pick : decks[0]?.key || '';
  const mine = useMemo(() => list.filter(m => (m.deckName || m.myArch || 'Unknown') === deck), [list, deck]);
  const mu = useMemo(() => matchups(mine), [mine]);
  const st = useMemo(() => stats(mine), [mine]);
  return <>
    <table className="t-table"><thead><tr><th>My deck</th><th>Matches</th><th>Games</th><th /></tr></thead>
      <tbody>{decks.map(d => <tr key={d.key} className={`clickable ${d.key === deck ? 'sel' : ''}`} onClick={() => setPick(d.key)}><td>{d.key}</td><td><RateCell r={d.matches} /></td><td><RateCell r={d.games} /></td><td className="muted small">{d.key === deck ? 'shown below' : ''}</td></tr>)}</tbody></table>
    {deck && <section>
      <h2>{deck}</h2>
      <div className="tiles">
        <div className="tile"><span className="tile-label">Matches</span><RateCell r={st.matches} /></div>
        <div className="tile"><span className="tile-label">On the play</span><RateCell r={st.onPlay} /></div>
        <div className="tile"><span className="tile-label">On the draw</span><RateCell r={st.onDraw} /></div>
        <div className="tile"><span className="tile-label">Game 1</span><RateCell r={st.preBoard} /></div>
        <div className="tile"><span className="tile-label">Games 2 and 3</span><RateCell r={st.postBoard} /></div>
      </div>
      <table className="t-table matchups">
        <thead><tr><th>Against</th><th>Matches</th><th>Games</th><th>On the play</th><th>On the draw</th><th>Game 1</th><th>Games 2–3</th><th>Mulligan rate</th></tr></thead>
        <tbody>{mu.map(r => <tr key={r.opp}><td>{r.opp}</td><Td r={r.matches} /><Td r={r.games} /><Td r={r.onPlay} /><Td r={r.onDraw} /><Td r={r.g1} /><Td r={r.post} /><td>{r.mull == null ? '—' : `${Math.round(r.mull * 100)}%`}</td></tr>)}</tbody>
      </table>
      <p className="muted small">Win rates are coloured from 5 games up; fewer than that is noise.</p>
    </section>}
  </>;
}
const Td = ({ r }: { r: Rate }) => <td><RateCell r={r} /></td>;

/** Leagues, challenges and other events: one row per run with its record and every match in order. */
function EventsTab({ list, since }: { list: MatchRec[]; since?: number }) {
  const runs = useMemo(() => eventRuns(list).filter(r => !since || r.start >= since || r.matches.some(m => m.startedAt >= since)), [list, since]);
  const [open, setOpen] = useState<string | null>(null);
  if (!runs.length) return <Empty title="No events yet">Matches are grouped by event once MTGO’s mtgo.log names it (leagues, challenges, prelims) or Arena does.</Empty>;
  return (
    <table className="t-table">
      <thead><tr><th>Started</th><th>Event</th><th>Format</th><th>Deck</th><th>Matches</th><th>Games</th><th>Record</th></tr></thead>
      <tbody>{runs.map(r => {
        const id = r.key + r.start;
        return [
          <tr key={id} className="clickable" onClick={() => setOpen(open === id ? null : id)}>
            <td>{fmtDate(r.start)}</td><td><b>{r.kind}</b> <span className="muted small">{r.event !== r.kind ? r.event : ''}</span>{r.live ? <span className="res live"> Live</span> : null}</td>
            <td>{fmtName(r.format)}</td><td>{r.decks.join(', ')}</td><td>{r.matches.length}</td><td><RateCell r={r.games} /></td><td><b className="big-rec">{r.record.w}–{r.record.l}{r.record.d ? `–${r.record.d}` : ''}</b></td>
          </tr>,
          open === id && <tr key={id + 'x'}><td colSpan={7}><ol className="round-list">{r.matches.map((m, i) => <li key={m.id}><span className="muted">Round {i + 1}</span> <Result r={m.result} /> {m.wins}–{m.losses} vs {m.oppArch || 'Unknown'} <span className="muted small">({m.opp}, {fmtTime(m.startedAt)})</span></li>)}</ol></td></tr>,
        ];
      })}</tbody>
    </table>
  );
}

/** Play sessions: matches with under 90 minutes between them. */
function SessionsTab({ list, since }: { list: MatchRec[]; since?: number }) {
  const ss = useMemo(() => sessions(list.filter(m => m.result)).filter(x => !since || x.end >= since), [list, since]);
  const [open, setOpen] = useState<number | null>(null);
  const live = list.some(m => !m.result && Date.now() - m.startedAt < 3 * 3600e3);
  return (
    <table className="t-table">
      <thead><tr><th>Date</th><th>Time</th><th>Decks</th><th>Matches</th><th>Games</th></tr></thead>
      <tbody>{ss.map((x, i) => {
        const current = i === 0 && (live || Date.now() - x.end < 90 * 60e3);
        return [
          <tr key={x.start} className="clickable" onClick={() => setOpen(open === x.start ? null : x.start)}>
            <td>{fmtDate(x.start)}{current ? <span className="res live"> Current</span> : null}</td><td>{fmtTime(x.start)} – {fmtTime(x.end)}</td><td>{x.decks.join(', ')}</td><td><RateCell r={x.record} min={1} /></td><td><RateCell r={x.games} /></td>
          </tr>,
          open === x.start && <tr key={x.start + 'x'}><td colSpan={5}><ol className="round-list">{x.matches.map(m => <li key={m.id}><Result r={m.result} /> {m.wins}–{m.losses} · {m.deckName || m.myArch || 'My deck'} vs {m.oppArch || 'Unknown'} <span className="muted small">({m.event || m.platform}, {fmtTime(m.startedAt)})</span></li>)}</ol></td></tr>,
        ];
      })}</tbody>
    </table>
  );
}
