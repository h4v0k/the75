// Drafts from MTG Arena and MTGO: every pack seen and every pick, and the record in the event.
import { useState } from 'react';
import { all, get } from '../lib/store';
import { editDraft } from '../lib/tracker';
import { card, cardImage, idImage, type Client } from '../lib/cards';
import type { CardRef } from '../../core/types.ts';
import { Empty, ago, fmtDate, useLoad } from './bits';

export function Drafts() {
  const [open, setOpen] = useState<string | null>(null);
  const drafts = useLoad(async () => (await all('drafts')).sort((a, b) => b.startedAt - a.startedAt));
  if (open) return <DraftDetail id={open} onBack={() => setOpen(null)} />;
  return (
    <div className="page">
      <h1>Drafts</h1>
      {drafts && !drafts.length && <Empty title="No drafts yet">Draft on MTG Arena (with Detailed Logs on) or MTGO and every pick is kept here.</Empty>}
      {drafts && drafts.length > 0 && (
        <table className="t-table">
          <thead><tr><th>Date</th><th>Client</th><th>Set</th><th>Event</th><th>Picks</th><th>Record</th></tr></thead>
          <tbody>{drafts.map(d => (
            <tr key={d.id} className="clickable" onClick={() => setOpen(d.id)}>
              <td>{ago(d.startedAt)}</td><td>{d.platform === 'arena' ? 'Arena' : 'MTGO'}</td><td>{d.set || '—'}</td><td className="ellipsis">{prettyEvent(d.event)}</td>
              <td>{d.picks.length}{d.done ? '' : ' (in progress)'}</td><td>{d.wins}–{d.losses}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

/** "QuickDraft_SOS_20260831" → "Quick Draft · SOS". */
export const prettyEvent = (e: string) => {
  const m = e.match(/^([A-Za-z]+?)(Draft|Sealed)?_([A-Z0-9]{3,5})_\d{8}$/);
  if (!m) return e.replace(/_/g, ' ');
  const kind = m[1].replace(/([a-z])([A-Z])/g, '$1 $2');
  return `${kind}${m[2] ? ' ' + m[2] : ''} · ${m[3]}`;
};

function DraftDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const d = useLoad(() => get('drafts', id), [id]);
  const [notes, setNotes] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  if (!d) return <div className="page"><button className="btn small" onClick={onBack}>← Drafts</button></div>;
  const client: Client = d.platform === 'arena' ? 'a' : 'm';
  const p = d.picks[Math.min(pick, d.picks.length - 1)];
  const pool = d.picks.flatMap(x => x.picked);
  return (
    <div className="page">
      <button className="btn small" onClick={onBack}>← Drafts</button>
      <h1>{prettyEvent(d.event)}</h1>
      <p className="muted">{d.platform === 'arena' ? 'MTG Arena' : 'MTGO'} · {fmtDate(d.startedAt)} · {d.picks.length} picks · record {d.wins}–{d.losses}{d.done ? '' : ' · in progress'}</p>
      {p && <>
        <div className="replay-bar">
          <button className="btn small" disabled={pick <= 0} onClick={() => setPick(pick - 1)}>←</button>
          <input type="range" min={0} max={d.picks.length - 1} value={pick} onChange={e => setPick(+e.target.value)} aria-label="Pick" />
          <button className="btn small" disabled={pick >= d.picks.length - 1} onClick={() => setPick(pick + 1)}>→</button>
          <b>Pack {p.pack}, pick {p.pick}</b>
        </div>
        <div className="pack-grid">{p.seen.map((c, i) => {
          // The card taken: the first copy in the pack of each picked card.
          const picked = p.picked.some(x => x.cat === c.cat && p.seen.findIndex(y => y.cat === x.cat) === i);
          return <CardTile key={i} c={c} client={client} picked={picked} />;
        })}</div>
      </>}
      <h2>Your picks</h2>
      <Pool cards={pool} client={client} />
      <label className="field"><span>Notes</span>
        <textarea rows={3} value={notes ?? d.notes} onChange={e => setNotes(e.target.value)} onBlur={() => { if (notes !== null && notes !== d.notes) editDraft(d.id, { notes }); setNotes(null); }} />
      </label>
    </div>
  );
}

function CardTile({ c, client, picked }: { c: CardRef; client: Client; picked?: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = (c.name && cardImage(c.name, 'normal')) || (c.cat ? idImage(client, c.cat) : '');
  return (
    <figure className={`tile-card ${picked ? 'picked' : ''}`}>
      {src && !broken ? <img src={src} alt={c.name || `Card ${c.cat}`} loading="lazy" onError={() => setBroken(true)} /> : <div className="no-img">{c.name || `#${c.cat}`}</div>}
      {picked && <figcaption>Picked</figcaption>}
    </figure>
  );
}

/** Picks grouped by colour, with mana values, so the deck's shape is easy to see. */
function Pool({ cards, client }: { cards: CardRef[]; client: Client }) {
  const groups = new Map<string, CardRef[]>();
  for (const c of cards) {
    const k = card(c.name)?.c || (c.name ? 'C' : '?');
    const key = k.length > 1 ? 'Multicolor' : ({ W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colorless / lands', '?': 'Unknown' } as Record<string, string>)[k] || k;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }
  if (!cards.length) return <p className="muted">No picks yet.</p>;
  return (
    <div className="pool">{[...groups].map(([k, list]) => (
      <section key={k}><h3>{k} <span className="muted small">{list.length}</span></h3>
        <ul className="card-list">{list.sort((a, b) => (card(a.name)?.v ?? 99) - (card(b.name)?.v ?? 99)).map((c, i) => <li key={i}>{c.name ? <span className="card-name" title={c.name}>{c.name}</span> : <a href={idImage(client, c.cat || 0)} target="_blank" rel="noreferrer">#{c.cat}</a>}</li>)}</ul>
      </section>
    ))}</div>
  );
}

