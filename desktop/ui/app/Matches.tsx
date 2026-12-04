// Every tracked match: a filterable list, and one match in detail with its games, sideboarding and replay.
import { useMemo, useState } from 'react';
import { all, get, put } from '../lib/store';
import { decksNow, deleteMatch, editMatch } from '../lib/tracker';
import { filterMatches } from '../../core/stats.ts';
import type { GameEvent, MatchRec } from '../../core/types.ts';
import { BoardReplay } from './BoardReplay';
import { CardName, Empty, Modal, Result, noResult, fmtDate, fmtName, fmtTime, toast, useLoad } from './bits';

export function Matches({ initial }: { initial: string | null }) {
  const [open, setOpen] = useState<string | null>(initial);
  const [platform, setPlatform] = useState('');
  const [format, setFormat] = useState('');
  const [q, setQ] = useState('');
  const matches = useLoad(async () => (await all('matches')).sort((a, b) => b.startedAt - a.startedAt));
  const shown = useMemo(() => {
    if (!matches) return [];
    const s = q.trim().toLowerCase();
    return matches.filter(m => (!platform || m.platform === platform) && (!format || m.format === format)
      && (!s || [m.opp, m.oppArch, m.deckName, m.myArch, m.event, m.notes].some(x => (x || '').toLowerCase().includes(s))));
  }, [matches, platform, format, q]);
  const formats = useMemo(() => [...new Set((matches || []).map(m => m.format).filter(Boolean))] as string[], [matches]);
  if (open) return <MatchDetail id={open} onBack={() => setOpen(null)} />;
  return (
    <div className="page">
      <h1>Matches</h1>
      <div className="filters">
        <select value={platform} onChange={e => setPlatform(e.target.value)} aria-label="Client"><option value="">MTGO and Arena</option><option value="mtgo">MTGO</option><option value="arena">MTG Arena</option></select>
        <select value={format} onChange={e => setFormat(e.target.value)} aria-label="Format"><option value="">All formats</option>{formats.map(f => <option key={f} value={f}>{fmtName(f)}</option>)}</select>
        <input type="search" placeholder="Search opponent, deck, event, notes" value={q} onChange={e => setQ(e.target.value)} />
        <span className="muted small">{shown.length} matches · {filterMatches(shown, {}).filter(m => m.result === 'W').length}–{filterMatches(shown, {}).filter(m => m.result === 'L').length}</span>
      </div>
      {matches && !matches.length && <Empty title="No matches yet">They show up here as you play. MTGO’s older game logs are read in the background.</Empty>}
      {shown.length > 0 && (
        <table className="t-table">
          <thead><tr><th>Date</th><th>Client</th><th>Format</th><th>Event</th><th>My deck</th><th>Opponent</th><th>Their deck</th><th>Games</th><th>Result</th></tr></thead>
          <tbody>{shown.slice(0, 500).map(m => (
            <tr key={m.id} className="clickable" onClick={() => setOpen(m.id)}>
              <td>{fmtDate(m.startedAt)} <span className="muted small">{fmtTime(m.startedAt)}</span></td>
              <td>{m.platform === 'arena' ? 'Arena' : 'MTGO'}</td><td>{fmtName(m.format)}</td><td className="ellipsis">{m.event || '—'}</td>
              <td>{m.deckName || m.myArch || '—'}</td><td>{m.opp}</td><td>{m.oppArch || '—'}{m.oppArch && !m.oppArchUser && (m.oppArchSure ?? 1) < 0.5 ? '?' : ''}</td>
              <td>{m.games.map(g => <span key={g.n} className={`pip ${g.won === true ? 'w' : g.won === false ? 'l' : ''}`} title={`Game ${g.n}${g.onPlay === true ? ' on the play' : g.onPlay === false ? ' on the draw' : ''}`} />)}</td>
              <td><Result r={m.result} m={m} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

function MatchDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const m = useLoad(() => get('matches', id), [id]);
  const replay = useLoad(() => get('replays', id), [id]);
  const [game, setGame] = useState<number | null>(null);
  const [arch, setArch] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  if (!m) return <div className="page"><button className="btn small" onClick={onBack}>← Matches</button></div>;
  const decks = decksNow();
  const ownDeck = (deckId: string) => {
    const d = decks.find(x => x.id === deckId);
    editMatch(m.id, d ? { deckId: d.id, deckName: d.name } : { deckId: undefined, deckName: undefined });
  };
  return (
    <div className="page">
      <button className="btn small" onClick={onBack}>← Matches</button>
      <div className="match-head">
        <h1>{m.deckName || m.myArch || 'My deck'} <span className="muted">vs</span> {m.oppArch || 'Unknown deck'}</h1>
        <p className="muted">{m.platform === 'arena' ? 'MTG Arena' : 'MTGO'} · {fmtName(m.format)}{m.event ? ` · ${m.event}` : ''} · {fmtDate(m.startedAt)} {fmtTime(m.startedAt)} · {m.me || 'me'} vs <b>{m.opp}</b></p>
        <p className="big-result"><Result r={m.result} m={m} /> {m.wins}–{m.losses}{m.draws ? `–${m.draws}` : ''}</p>
        {(noResult(m) || m.resultUser) && <label className="field inline"><span>{m.resultUser ? 'Result (set by you)' : 'The log ended without a result. Set it:'}</span>
          <select value={m.result} onChange={e => editMatch(m.id, { result: e.target.value as MatchRec['result'] })}><option value="">No result</option><option value="W">Win</option><option value="L">Loss</option><option value="D">Draw</option></select></label>}
      </div>
      <div className="edit-row">
        <label className="field"><span>My deck</span>
          <select value={m.deckId || ''} onChange={e => ownDeck(e.target.value)}>
            <option value="">{m.myArch ? `Not one of my decks (${m.myArch})` : 'Not one of my decks'}</option>
            {decks.filter(d => !m.format || m.format === 'limited' || d.format === m.format).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Their deck</span>
          <input value={arch ?? m.oppArch ?? ''} onChange={e => setArch(e.target.value)} onBlur={() => { if (arch !== null && arch !== (m.oppArch || '')) editMatch(m.id, { oppArch: arch.trim() || undefined }); setArch(null); }} placeholder="Archetype" />
        </label>
        <label className="field"><span>Format</span>
          <select value={m.format || ''} onChange={e => editMatch(m.id, { format: e.target.value || undefined })}>
            <option value="">Unknown</option>{(m.platform === 'arena' ? ['standard', 'explorer', 'pioneer', 'historic', 'timeless', 'alchemy', 'brawl', 'limited'] : ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern', 'limited']).map(f => <option key={f} value={f}>{fmtName(f)}</option>)}
          </select>
        </label>
      </div>
      {m.platform === 'arena' && m.games.every(g => !g.turns) && <p className="notice info">Only this match’s result was in Arena’s log (it was played before the app was watching, or with Detailed Logs off), so there’s no play-by-play. Pick your deck above to include it in its record.</p>}
      {m.deckId && m.result && <p className="muted small">Finished matches with one of your decks also go in that deck’s match log on the75.</p>}
      <table className="t-table games">
        <thead><tr><th>Game</th><th>Start</th><th>Hands</th><th>Turns</th><th>Result</th><th>Sideboarding</th><th /></tr></thead>
        <tbody>{m.games.map(g => (
          <tr key={g.n}>
            <td>Game {g.n}</td>
            <td>{g.onPlay === true ? 'On the play' : g.onPlay === false ? 'On the draw' : '—'}</td>
            <td>{g.myHand ?? '—'} <span className="muted">vs</span> {g.oppHand ?? '—'}</td>
            <td>{g.turns || '—'}</td>
            <td>{g.won === true ? 'Won' : g.won === false ? 'Lost' : '—'}{g.how ? <span className="muted small"> ({{ concede: 'conceded', 'opp-concede': 'they conceded', timeout: 'time', disconnect: 'disconnect', draw: 'draw' }[g.how]})</span> : null}</td>
            <td className="sb">{g.sbIn && Object.keys(g.sbIn).length ? <><span className="in">+ {Object.entries(g.sbIn).map(([c, n]) => `${n} ${c}`).join(', ')}</span><br /><span className="out">− {Object.entries(g.sbOut || {}).map(([c, n]) => `${n} ${c}`).join(', ')}</span></> : <span className="muted">{g.n > 1 ? '—' : ''}</span>}</td>
            <td>{replay?.games[g.n - 1]?.length ? <button className="btn small" onClick={() => setGame(g.n)}>Replay</button> : null}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="two-col">
        <section><h3>Cards I showed</h3><CardList counts={sum(m.games.map(g => g.mySeen))} /></section>
        <section><h3>Cards they showed</h3><CardList counts={sum(m.games.map(g => g.oppSeen))} /></section>
      </div>
      <label className="field"><span>Notes</span>
        <textarea rows={3} value={notes ?? m.notes} onChange={e => setNotes(e.target.value)} onBlur={() => { if (notes !== null && notes !== m.notes) editMatch(m.id, { notes }); setNotes(null); }} placeholder="Mistakes, key moments, what to change" />
      </label>
      <div className="row-gap">
        <button className="btn small danger" onClick={async () => { if (confirm('Delete this match from your history? It comes back if its log is read again.')) { await deleteMatch(m.id); toast('Deleted'); onBack(); } }}>Delete match</button>
      </div>
      {game && replay?.boards?.[game - 1]?.length ? <BoardReplay m={m} games={replay.games} boards={replay.boards} marks={replay.marks || {}} start={game - 1} onMark={async (k, note) => {
        const r = await get('replays', id); if (!r) return;
        const marks = { ...(r.marks || {}) }; if (note === null) delete marks[k]; else marks[k] = note;
        await put('replays', { ...r, marks });
      }} onClose={() => setGame(null)} /> : null}
      {game && replay && !replay.boards?.[game - 1]?.length && <Replay arena={m.platform === 'arena'} title={`Game ${game} vs ${m.opp}`} events={replay.games[game - 1] || []} marks={replay.marks || {}} onMark={async (k, note) => {
        const r = await get('replays', id); if (!r) return;
        const marks = { ...(r.marks || {}) }; if (note === null) delete marks[k]; else marks[k] = note;
        await put('replays', { ...r, marks });
      }} gameKey={String(game)} onClose={() => setGame(null)} />}
    </div>
  );
}

const sum = (xs: (Record<string, number> | undefined)[]) => {
  const out: Record<string, number> = {};
  // The most copies seen in any one game.
  for (const x of xs) for (const [k, v] of Object.entries(x || {})) out[k] = Math.max(out[k] || 0, v);
  return out;
};
function CardList({ counts }: { counts: Record<string, number> }) {
  const rows = Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  if (!rows.length) return <p className="muted small">None.</p>;
  return <ul className="card-list">{rows.map(([n, q]) => <li key={n}><CardName name={n} count={q} /></li>)}</ul>;
}

/** Turn by turn through one game, with key moments the player can mark. */
function Replay({ arena, title, events, marks, onMark, gameKey, onClose }: { arena?: boolean; title: string; events: GameEvent[]; marks: Record<string, string>; onMark: (k: string, note: string | null) => void; gameKey: string; onClose: () => void }) {
  const turns = Math.max(0, ...events.map(e => e.turn));
  const [turn, setTurn] = useState(0);
  const [local, setLocal] = useState(marks);
  const lines = events.map((e, i) => ({ e, i })).filter(x => x.e.turn === turn);
  const mark = (i: number) => {
    const k = `${gameKey}:${i}`;
    const note = local[k] !== undefined ? null : (prompt('Note for this moment (optional)') ?? null);
    if (note === null && local[k] === undefined) return;
    const next = { ...local }; if (note === null) delete next[k]; else next[k] = note;
    setLocal(next); onMark(k, note);
  };
  const keyTurns = new Set(Object.keys(local).filter(k => k.startsWith(gameKey + ':')).map(k => events[+k.split(':')[1]]?.turn));
  return (
    <Modal title={title} onClose={onClose}>
      <div className="replay-bar">
        <button className="btn small" disabled={turn <= 0} onClick={() => setTurn(turn - 1)}>←</button>
        <input type="range" min={0} max={turns} value={turn} onChange={e => setTurn(+e.target.value)} aria-label="Turn" />
        <button className="btn small" disabled={turn >= turns} onClick={() => setTurn(turn + 1)}>→</button>
        <span className="muted small">{turn === 0 ? 'Before the game' : `Turn ${Math.ceil(turn / 2)} (${lines.find(x => x.e.active)?.e.active === 'me' ? 'yours' : 'theirs'}) · step ${turn} of ${turns}`}</span>
      </div>
      <div className="turn-pips">{Array.from({ length: turns + 1 }, (_, i) => <button key={i} className={`pip-btn ${i === turn ? 'on' : ''} ${keyTurns.has(i) ? 'key' : ''}`} onClick={() => setTurn(i)} aria-label={`Turn ${i}`} />)}</div>
      <ol className="replay-lines">{lines.map(({ e, i }) => (
        <li key={i} className={`${e.actor || 'sys'} ${e.kind}`}>
          <button className={`star ${local[`${gameKey}:${i}`] !== undefined ? 'on' : ''}`} title="Mark as a key moment" onClick={() => mark(i)}>★</button>
          <span>{renderLine(e)}</span>
          {local[`${gameKey}:${i}`] ? <em className="muted small"> — {local[`${gameKey}:${i}`]}</em> : null}
        </li>
      ))}</ol>
      <p className="muted small">{arena ? 'Arena shows this computer your own draws; your opponent’s hand and draws stay hidden.' : 'MTGO doesn’t log draws or hidden choices; only what both players could see is here.'}</p>
    </Modal>
  );
}
function renderLine(e: GameEvent) {
  const parts = e.text.split(/(\[[^\]]+\])/g);
  return parts.map((p, i) => /^\[.+\]$/.test(p) ? <CardName key={i} name={p.slice(1, -1)} /> : <span key={i}>{p}</span>);
}

