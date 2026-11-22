// Formats & bans: the formats the site covers (the 75-card formats and cEDH), with their banned and restricted lists from the card data.
import { useMemo } from 'react';
import { CardImg, ErrorBox, Spinner } from '../components/ui';
import { Link, setQuery, useRoute } from '../router';
import { useDb } from '../state';
import { fmtDate } from '../lib/cards';
import { cardPath, displayPid } from '../lib/data';
import { FORMATS, FORMAT_LABEL, isCommander, type Format } from '../lib/types';
import { t } from '../lib/i18n';

const ABOUT: Record<Format, string> = {
  standard: t('The most recent Standard-legal sets, rotating once a year. The format on MTG Arena and at most store events.'),
  pioneer: t('Every set from Return to Ravnica (2012) on, with no rotation.'),
  modern: t('Every set from Eighth Edition (2003) on, plus Modern Horizons sets. No rotation.'),
  legacy: t('Every card ever printed, minus a banned list.'),
  vintage: t('Every card ever printed. The most powerful cards are restricted to one copy instead of banned.'),
  pauper: t('Only cards printed at common rarity (on paper or MTGO).'),
  premodern: t('Fourth Edition through Scourge (1995–2003), with a community banned list.'),
  cedh: t('Competitive Commander: the Commander format played to win, with the official Commander banned list. Results come from TopDeck.gg cEDH events.'),
};
const LINKS: Partial<Record<Format, string>> = {
  premodern: 'https://premodernmagic.com/banned-list',
  cedh: 'https://mtgcommander.net/index.php/banned-list/',
};

export function FormatsPage() {
  const { query } = useRoute();
  const { db, error } = useDb();
  const f = (FORMATS.includes(query.get('format') as Format) ? query.get('format') : 'modern') as Format;
  const lists = useMemo(() => {
    if (!db) return null;
    const i = FORMATS.indexOf(f);
    const banned = db.cards.filter(c => c.l[i] === 'b').sort((a, b) => a.n.localeCompare(b.n));
    const restricted = db.cards.filter(c => c.l[i] === 'r').sort((a, b) => a.n.localeCompare(b.n));
    return { banned, restricted };
  }, [db, f]);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  return (
    <div className="wrap page">
      <div className="page-head"><h1>{t('Formats & bans')}</h1>{db && <span className="muted">{t('From Scryfall, updated {date}', { date: fmtDate(db.meta.updated) })}</span>}</div>
      <nav className="tabs" aria-label={t('Formats')}>
        {FORMATS.map(x => <button key={x} className={x === f ? 'on' : ''} onClick={() => setQuery({ format: x === 'modern' ? null : x })}>{FORMAT_LABEL[x]}</button>)}
      </nav>
      <div className="format-about">
        <p>{ABOUT[f]}</p>
        <p className="muted small">{isCommander(f)
          ? t('Decks: exactly 100 cards including the commander, one copy of each card except basic lands, every card within the commander’s color identity, and no sideboard. Two commanders only if they can pair (Partner, Background and the like).')
          : t('Decks: at least 60 cards, a sideboard of up to 15, and up to 4 copies of any card except basic lands (main deck and sideboard count together).')}{LINKS[f] && <> {t('Official list:')} <a href={LINKS[f]} target="_blank" rel="noopener noreferrer">{new URL(LINKS[f]!).hostname}</a>.</>}</p>
        <p><Link to={`/cards?q=${encodeURIComponent(`f:${f}`)}`}>{t('Browse every {format}-legal card', { format: FORMAT_LABEL[f] })}</Link></p>
      </div>
      {!lists ? <Spinner /> : (
        <>
          {lists.restricted.length > 0 && <BanList title={t('Restricted (1 copy)')} cards={lists.restricted} />}
          <BanList title={t('Banned')} cards={lists.banned} />
        </>
      )}
    </div>
  );
}

function BanList({ title, cards }: { title: string; cards: { i: string; n: string; d: string }[] }) {
  return (
    <section className="home-section">
      <div className="section-head"><h2>{title} <span className="count">{cards.length}</span></h2></div>
      {cards.length ? (
        <div className="card-grid small">
          {cards.map(c => <Link key={c.i} to={cardPath(c)} className="card-cell" data-preview={displayPid(c)} title={c.n}><CardImg pid={displayPid(c)} alt={c.n} size="small" /></Link>)}
        </div>
      ) : <p className="muted">{t('Nothing banned.')}</p>}
    </section>
  );
}
