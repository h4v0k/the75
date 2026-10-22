// "Decks with this card": the tournament lists (MetaScout, last 60 days) that play it, by format.
import { useEffect, useState } from 'react';
import { Link } from '../router';
import { Spinner } from './ui';
import { ColorPips } from './DeckTile';
import { useDb } from '../state';
import { findCard } from '../lib/data';
import { fmtDate, legality } from '../lib/cards';
import * as ms from '../lib/metascout';
import { FORMAT_LABEL, type Format } from '../lib/types';

type Row = Awaited<ReturnType<typeof ms.decksWithCard>>[number];
const SHOW = 8;

export function TournamentWithCard({ card, format }: { card: string; format: Format | '' }) {
  const { db } = useDb();
  const [res, setRes] = useState<{ f: Format; rows: Row[] }[] | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!db) return;
    let alive = true;
    setRes(null);
    const c = findCard(db, card);
    // MetaScout names cards by their front face.
    const name = c?.f && c.k !== 'split' ? c.f[0] : c?.n || card;
    const formats = ms.TOURNAMENT_FORMATS.filter(f => (!format || f === format) && (!c || legality(c, f) !== 'n'));
    Promise.all(formats.map(async f => ({ f, rows: await ms.decksWithCard(f, name).catch(() => []) })))
      .then(r => alive && setRes(r.filter(x => x.rows.length)));
    return () => { alive = false; };
  }, [db, card, format]);
  if (!res) return <section className="twc"><h2>Tournament decks</h2><Spinner label="Checking tournament results…" /></section>;
  if (!res.length) return <section className="twc"><h2>Tournament decks</h2><p className="muted">No tournament lists from the last 60 days play {card}.</p></section>;
  return (
    <section className="twc">
      <h2>Tournament decks <span className="muted twc-sub">last 60 days, best finishes first</span></h2>
      {res.map(({ f, rows }) => (
        <div key={f} className="twc-fmt">
          <h3>{FORMAT_LABEL[f]} <span className="muted">{rows.length >= 25 ? '25+' : rows.length} list{rows.length === 1 ? '' : 's'}</span></h3>
          <ul>
            {(open[f] ? rows : rows.slice(0, SHOW)).map(r => (
              <li key={r.id}>
                <Link to={`/lists/${encodeURIComponent(r.id)}`}>{r.archName || 'Unknown deck'}</Link> <ColorPips colors={r.colors} />
                <span className="muted"> · {r.player}{r.finish ? ` · ${ms.finishLabel(r.finish)}` : r.record ? ` · ${r.record}` : ''}{r.date ? ` · ${fmtDate(r.date, { month: 'short', day: 'numeric' })}` : ''}</span>
                <span className="twc-q">{[r.main ? `${r.main} main` : '', r.side ? `${r.side} side` : ''].filter(Boolean).join(', ')}</span>
              </li>
            ))}
          </ul>
          {rows.length > SHOW && !open[f] && <button type="button" className="link-btn" onClick={() => setOpen(o => ({ ...o, [f]: true }))}>Show all {rows.length}</button>}
        </div>
      ))}
    </section>
  );
}
