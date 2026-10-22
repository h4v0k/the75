import { useEffect, useState } from 'react';
import { DeckGrid } from '../components/DeckTile';
import { Empty, ErrorBox, Icon, Spinner, useDebounced } from '../components/ui';
import { setQuery, useRoute } from '../router';
import * as api from '../lib/api';
import { useAuth } from '../state';
import { TournamentWithCard } from '../components/TournamentWithCard';
import { FORMATS, FORMAT_LABEL, type DeckRow, type Format } from '../lib/types';

const PER = 24;
export function Browse() {
  const { query } = useRoute();
  const format = (query.get('format') || '') as Format | '';
  const sort = (query.get('sort') || 'likes') as api.DeckQuery['sort'];
  const card = query.get('card') || '';
  const page = Math.max(0, parseInt(query.get('page') || '0', 10) || 0);
  const { user } = useAuth();
  const following = !!user && query.get('following') === '1';
  const [q, setQ] = useState(query.get('q') || '');
  const dq = useDebounced(q, 300);
  const [res, setRes] = useState<{ decks: DeckRow[]; more: boolean } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => { if ((query.get('q') || '') !== dq) setQuery({ q: dq || null, page: null }); }, [dq]);
  // The top bar search can change ?q= while this page is open; keep the box in step.
  const urlQ = query.get('q') || '';
  useEffect(() => { if (urlQ !== dq) setQ(urlQ); }, [urlQ]);
  useEffect(() => {
    let alive = true;
    setRes(null); setError(null);
    api.listDecks({ format, sort, q: query.get('q') || '', card, page, per: PER, following }).then(r => alive && setRes(r)).catch(e => alive && setError(e));
    return () => { alive = false; };
  }, [format, sort, query.get('q'), card, page, n, following]);
  return (
    <div className="wrap page">
      <div className="page-head"><h1>Decks</h1><span className="muted">Public 60-card and cEDH decks from the community</span></div>
      <div className="filters">
        <div className="search-field"><Icon name="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Deck or archetype name" aria-label="Search deck names" /></div>
        <select value={format} onChange={e => setQuery({ format: e.target.value || null, page: null })} aria-label="Format">
          <option value="">All formats</option>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
        </select>
        <select value={sort} onChange={e => setQuery({ sort: e.target.value, page: null })} aria-label="Sort">
          <option value="likes">Most liked</option><option value="views">Most viewed</option><option value="updated">Recently updated</option><option value="new">Newest</option>
        </select>
        {user && <div className="segmented" role="group" aria-label="Whose decks">
          <button className={!following ? 'on' : ''} onClick={() => setQuery({ following: null, page: null })}>Everyone</button>
          <button className={following ? 'on' : ''} onClick={() => setQuery({ following: '1', page: null })}>Following</button>
        </div>}
        {card && <button className="chip" onClick={() => setQuery({ card: null, page: null })}>With {card} <Icon name="x" size={12} /></button>}
      </div>
      {card && <TournamentWithCard card={card} format={format} />}
      {card && <h2 className="twc-community">Community decks</h2>}
      {error ? <ErrorBox error={error} onRetry={() => setN(x => x + 1)} /> : !res ? <Spinner /> : res.decks.length ? (
        <>
          <DeckGrid decks={res.decks} />
          {(page > 0 || res.more) && (
            <div className="pager">
              <button className="btn" disabled={page === 0} onClick={() => setQuery({ page: page - 1 || null })}>Previous</button>
              <span className="muted">Page {page + 1}</span>
              <button className="btn" disabled={!res.more} onClick={() => setQuery({ page: page + 1 })}>Next</button>
            </div>
          )}
        </>
      ) : <Empty title={card ? `No community decks with ${card} yet` : 'No decks match'} icon="search"><p>{card ? 'Decks people save on the75 show up here.' : 'Try a different name or filter.'}</p></Empty>}
    </div>
  );
}
