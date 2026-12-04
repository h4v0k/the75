// Your the75 decks, ready to paste into MTGO, Arena or a rental service. Building and editing happen in the75's deck
// builder, which opens in your browser.
import { useMemo, useState } from 'react';
import { decks as loadDecks, account, SITE, type SiteDeck } from '../lib/account';
import { copy, openLink } from '../lib/platform';
import { cardDb } from '../lib/cards';
import { exportList } from '../../../src/lib/decklist';
import { RENTALS } from '../../../src/lib/rentals';
import type { Line } from '../../../src/lib/types';
import { Empty, fmtName, toast, useLoad } from './bits';

const lines = (d: SiteDeck): Line[] => {
  const db = cardDb();
  return d.cards.filter(c => c.b !== 'maybe').map(c => ({ ...c, f: c.f as Line['f'], card: db?.byId.get(c.o) }));
};
const text = (d: SiteDeck, style: 'mtgo' | 'arena') => exportList(lines(d), style, { name: d.name });

export function Decks() {
  const [refresh, setRefresh] = useState(0);
  const [q, setQ] = useState('');
  const [format, setFormat] = useState('');
  const data = useLoad(async () => ({ acct: await account(), decks: await loadDecks(refresh > 0).catch(() => [] as SiteDeck[]) }), [refresh]);
  const shown = useMemo(() => (data?.decks || []).filter(d => (!format || d.format === format) && (!q || `${d.name} ${d.archetype}`.toLowerCase().includes(q.toLowerCase()))), [data, q, format]);
  const doCopy = async (d: SiteDeck, style: 'mtgo' | 'arena', site?: string) => {
    const ok = await copy(text(d, style));
    toast(ok ? (site ? `Copied for ${site}. Paste it into their deck import.` : `Copied ${d.name} for ${style === 'arena' ? 'MTG Arena' : 'MTGO'}.`) : 'Couldn’t copy');
  };
  if (data && !data.acct) return (
    <div className="page">
      <h1>Decks</h1>
      <Empty title="Link your the75 account">Your decks from the75 show up here, ready to copy into MTGO, MTG Arena, ManaTraders, Cardhoarder or GoatBots. Link the app in Settings.</Empty>
    </div>
  );
  return (
    <div className="page">
      <div className="section-head">
        <h1>Decks</h1>
        <div className="row-gap">
          <button className="btn" onClick={() => setRefresh(refresh + 1)}>Refresh</button>
          <button className="btn primary" onClick={() => openLink(`${SITE}/my/decks`)}>Open deck builder</button>
        </div>
      </div>
      <p className="muted small">Build and edit decks in the75’s deck builder (it opens in your browser); they appear here when you refresh. Rental services read MTGO’s text format, which is what these buttons copy.</p>
      <div className="filters">
        <select value={format} onChange={e => setFormat(e.target.value)} aria-label="Format"><option value="">All formats</option>{[...new Set((data?.decks || []).map(d => d.format))].map(f => <option key={f} value={f}>{fmtName(f)}</option>)}</select>
        <input type="search" placeholder="Search decks" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {data && !data.decks.length && <Empty title="No decks yet">Make one in the deck builder, then press Refresh.</Empty>}
      <ul className="deck-rows">{shown.map(d => (
        <li key={d.id}>
          <div className="grow">
            <b>{d.name}</b>
            <span className="muted small"> {fmtName(d.format)}{d.archetype ? ` · ${d.archetype}` : ''} · {d.card_count} main{d.side_count ? ` + ${d.side_count} side` : ''}</span>
          </div>
          <div className="row-gap">
            {d.format !== 'cedh' && RENTALS.map(r => <button key={r.id} className="btn small" onClick={() => doCopy(d, 'mtgo', r.name)}>{r.name}</button>)}
            <button className="btn small" onClick={() => doCopy(d, 'mtgo')}>MTGO</button>
            <button className="btn small" onClick={() => doCopy(d, 'arena')}>Arena</button>
            <button className="btn small ghost" onClick={() => openLink(`${SITE}/decks/${d.id}`)}>Edit</button>
          </div>
        </li>
      ))}</ul>
      <p className="muted small">Rental sites: {RENTALS.map((r, i) => <span key={r.id}>{i ? ' · ' : ''}<a href={r.url} onClick={e => { e.preventDefault(); openLink(r.url); }}>{r.name}</a></span>)}</p>
    </div>
  );
}
