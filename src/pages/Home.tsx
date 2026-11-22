import { archetypePath } from '../lib/slug';
import { useEffect, useState } from 'react';
import { DeckGrid } from '../components/DeckTile';
import { NewDeckModal } from '../components/NewDeck';
import { ColorPips } from '../components/DeckTile';
import { Icon, Slogan, Spinner, Wordmark } from '../components/ui';
import { Link, navigate } from '../router';
import { pref, useAuth } from '../state';
import * as api from '../lib/api';
import * as ms from '../lib/metascout';
import { ago } from '../lib/cards';
import { FORMATS, FORMAT_LABEL, type DeckRow, type Format } from '../lib/types';
import { t } from '../lib/i18n';

export function Home() {
  const { user } = useAuth();
  const [featured, setFeatured] = useState<DeckRow[] | null>(null);
  const [popular, setPopular] = useState<DeckRow[] | null>(null);
  const [recent, setRecent] = useState<DeckRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const fmt = (ms.META_FORMATS.includes(pref('metaFormat', 'modern') as Format) ? pref('metaFormat', 'modern') : 'modern') as Format;
  const [meta, setMeta] = useState<{ data: ms.Meta; updated_at: string } | null | undefined>(undefined);
  useEffect(() => {
    api.listDecks({ featured: true, per: 6 }).then(r => setFeatured(r.decks)).catch(() => setFeatured([]));
    api.listDecks({ sort: 'likes', per: 8 }).then(r => setPopular(r.decks)).catch(() => setPopular([]));
    api.listDecks({ sort: 'updated', per: 8 }).then(r => setRecent(r.decks)).catch(() => setRecent([]));
    ms.meta(fmt).then(setMeta).catch(() => setMeta(null));
  }, []);
  const start = () => (user ? setOpen(true) : navigate('/signup'));
  const top = meta?.data.windows['30']?.all;
  return (
    <div className="home">
      <section className="hero">
        <div className="wrap hero-inner">
          <div>
            <h1 className="hero-title"><Wordmark /><span className="sr-only">the75</span></h1>
            <Slogan className="hero-slogan" />
            <p className="hero-sub">{t('The Magic deck builder for 60 cards and a sideboard.')}</p>
            <p className="lead">{t('Paste a list from Arena, MTGO or Moxfield and get a priced, legality-checked deck in seconds. Pick the exact printing you want with its real art, see what’s winning on MTGO and in paper, and buy the whole 75 on TCGplayer in one click.')}</p>
            <div className="row-gap">
              <button className="btn primary big" onClick={start}><Icon name="upload" />{user ? t('Build or import a deck') : t('Sign up to build a deck')}</button>
              <Link to="/meta" className="btn big">{t('See the meta')}</Link>
            </div>
            <p className="muted small hero-formats">{FORMATS.map((f, i) => <span key={f}>{i > 0 && ' · '}<Link to={`/decks?format=${f}`}>{FORMAT_LABEL[f]}</Link></span>)}</p>
          </div>
          {top && top.archetypes.length > 0 && (
            <div className="hero-card">
              <h3><Icon name="bolt" />{t('Top {format} decks, last 30 days', { format: FORMAT_LABEL[fmt] })}</h3>
              <ol className="mini-meta">
                {top.archetypes.filter(a => a.id != null).slice(0, 8).map(a => (
                  <li key={a.id}><Link to={archetypePath(a.id, a.name)}><span className="mm-name">{a.name}</span><ColorPips colors={a.colors} /><span className="mm-share">{ms.pct(a.share)}</span></Link></li>
                ))}
              </ol>
              <p className="muted small">{t('{decks} decks from {events} events · updated {when}', { decks: top.decks, events: top.events, when: ago(meta!.updated_at) })} · <Link to={`/meta?format=${fmt}`}>{t('Full meta')}</Link></p>
            </div>
          )}
        </div>
      </section>

      <div className="wrap page">
        {featured && featured.length > 0 && (
          <section className="home-section">
            <div className="section-head"><h2><Icon name="star" />{t('Featured')}</h2></div>
            <DeckGrid decks={featured} />
          </section>
        )}
        <section className="home-section">
          <div className="section-head"><h2>{t('Popular decks')}</h2><Link to="/decks?sort=likes">{t('See all')}</Link></div>
          {!popular ? <Spinner /> : popular.length ? <DeckGrid decks={popular} /> : <p className="muted">{t('No public decks yet.')} <button className="link-btn" onClick={start}>{t('Build the first one.')}</button></p>}
        </section>
        {recent && recent.length > 0 && (
          <section className="home-section">
            <div className="section-head"><h2>{t('Recently updated')}</h2><Link to="/decks?sort=updated">{t('See all')}</Link></div>
            <DeckGrid decks={recent} />
          </section>
        )}
      </div>
      {open && <NewDeckModal onClose={() => setOpen(false)} />}
    </div>
  );
}
