import { useEffect, useState } from 'react';
import { DeckGrid } from '../components/DeckTile';
import { NewDeckModal } from '../components/NewDeck';
import { Empty, ErrorBox, Icon, Spinner, useDebounced } from '../components/ui';
import { Link } from '../router';
import { useAuth, useDb } from '../state';
import { findCard } from '../lib/data';
import { legality } from '../lib/cards';
import * as api from '../lib/api';
import { FORMATS, FORMAT_LABEL, type DeckRow, type Format } from '../lib/types';
import { t } from '../lib/i18n';

export function MyDecks() {
  const { user } = useAuth();
  const [decks, setDecks] = useState<DeckRow[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [format, setFormat] = useState<Format | ''>('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const [open, setOpen] = useState(false);
  const [n, setN] = useState(0);
  const { db } = useDb();
  // Cards that are banned or no longer legal in the deck's format (after a ban or a rotation).
  const notLegal = (d: DeckRow) => !db || !d.names ? [] : d.names.split('|').filter(Boolean).map(nm => findCard(db, nm)).filter(c => c && ['b', 'n'].includes(legality(c, d.format))).map(c => c!.n);
  useEffect(() => {
    if (!user) return;
    let alive = true; setError(null);
    api.listDecks({ mine: true, per: 60, format, q: dq }).then(r => alive && setDecks(r.decks)).catch(e => alive && setError(e));
    return () => { alive = false; };
  }, [user?.id, format, dq, n]);
  if (!user) return <div className="wrap page"><Empty title={t('Sign in to see your decks')} icon="folder"><Link to="/login?next=/my/decks" className="btn primary">{t('Sign in')}</Link></Empty></div>;
  return (
    <div className="wrap page">
      <div className="page-head"><h1>{t('My decks')}</h1><div className="row-gap"><Link to="/import" className="btn"><Icon name="upload" />{t('Bulk import')}</Link><button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" />{t('New deck')}</button></div></div>
      <div className="filters">
        <div className="search-field"><Icon name="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Find a deck')} aria-label={t('Search your decks')} /></div>
        <select value={format} onChange={e => setFormat(e.target.value as Format | '')} aria-label={t('Format')}>
          <option value="">{t('All formats')}</option>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
        </select>
      </div>
      {error ? <ErrorBox error={error} onRetry={() => setN(x => x + 1)} /> : !decks ? <Spinner /> : decks.length ? <DeckGrid decks={decks} showAuthor={false} illegal={notLegal} /> : (
        <Empty title={q || format ? t('No decks match') : t('No decks yet')} icon="folder">
          {!q && !format && <><p>{t('Start one with New deck (empty, a pasted list, a link or a screenshot), bulk import your decks from Moxfield, Archidekt or MTGGoldfish, or copy one from a tournament.')}</p><div className="row-gap"><button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" />{t('New deck')}</button><Link to="/import" className="btn"><Icon name="upload" />{t('Bulk import')}</Link><Link to="/events" className="btn">{t('Tournament lists')}</Link></div></>}
        </Empty>
      )}
      {open && <NewDeckModal onClose={() => setOpen(false)} />}
    </div>
  );
}
