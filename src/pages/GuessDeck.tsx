// Toolbox → Guess the deck: type the cards your opponent has shown and see which archetypes fit, with what else to
// expect. Archetypes and their card stats come from MetaScout; the ranking is in lib/guessdeck.ts.
import { archetypePath } from '../lib/slug';
import { useEffect, useMemo, useState } from 'react';
import { Link } from '../router';
import { ErrorBox, Icon, Segmented, Spinner } from '../components/ui';
import { CardPicker } from '../components/CardPicker';
import { ColorPips } from '../components/DeckTile';
import { openCardPreview } from '../components/CardPreview';
import { pref, setPref, useDb } from '../state';
import { findCard } from '../lib/data';
import * as ms from '../lib/metascout';
import { guessDeck, type GuessArch, type GuessStat } from '../lib/guessdeck';
import { FORMAT_LABEL, type Format } from '../lib/types';
import { t, tn } from '../lib/i18n';

const MAX_ARCHS = 40;
const archCache = new Map<Format, Promise<GuessArch[]>>();
/** The format's archetypes with at least a sliver of the 30-day meta, with their card stats. */
function loadArchetypes(f: Format): Promise<GuessArch[]> {
  let p = archCache.get(f);
  if (!p) {
    p = (async () => {
      const meta = await ms.meta(f);
      const list = (meta?.data.windows['30']?.all.archetypes || []).filter(a => a.id != null && a.share >= 0.003).slice(0, MAX_ARCHS);
      const snaps = await Promise.all(list.map(a => ms.archetype(a.id!).catch(() => null)));
      return list.flatMap((a, i) => {
        const d = snaps[i]?.data;
        return d?.main?.length ? [{ id: d.id, name: d.name, colors: d.colors || a.colors, share: a.share, main: d.main, side: d.side || [] }] : [];
      });
    })();
    p.catch(() => archCache.delete(f));
    archCache.set(f, p);
  }
  return p;
}

const pctText = (x: number) => x >= 0.995 ? '>99%' : x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`;

export function GuessDeckPage() {
  const { db } = useDb();
  const [format, setFormat] = useState<Format>(() => (ms.META_FORMATS.includes(pref('guess.format', 'modern') as Format) ? pref('guess.format', 'modern') as Format : 'modern'));
  const [seen, setSeen] = useState<string[]>([]);
  const [postboard, setPostboard] = useState<'g1' | 'post'>('g1');
  const [archs, setArchs] = useState<GuessArch[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { document.title = t('Guess the deck') + ' · the75'; }, []);
  useEffect(() => {
    setArchs(null); setError(null);
    let live = true;
    loadArchetypes(format).then(a => live && setArchs(a), e => live && setError(e));
    return () => { live = false; };
  }, [format, tick]);

  const result = useMemo(() => archs && seen.length ? guessDeck(archs, seen, { postboard: postboard === 'post' }) : null, [archs, seen, postboard]);
  const pick = (f: Format) => { setFormat(f); setPref('guess.format', f); };
  const add = (name: string) => setSeen(s => s.some(x => x.toLowerCase() === name.toLowerCase()) ? s : [...s, name]);
  const peek = (name: string) => openCardPreview({ name, card: (db && findCard(db, name)) || undefined });
  const cardList = (cards: GuessStat[]) => (
    <ul className="tl-cards">{cards.map(c => (
      <li key={c.card}><button type="button" className="link-btn" onClick={() => peek(c.card)}>{c.card}</button> <span className="muted">{c.avg ? t('{pct} of lists, {avg} avg', { pct: pctText(c.incl), avg: c.avg.toFixed(1) }) : t('{pct} of lists', { pct: pctText(c.incl) })}</span></li>
    ))}</ul>
  );

  return (
    <div className="wrap page t8 tl">
      <div className="page-head"><h1>{t('Guess the deck')}</h1></div>
      <p className="muted t8-lede">{t('Add the cards your opponent has played or revealed. You’ll see which archetypes fit best, based on the last 30 days of tournament results, and what else they’re likely to have.')}</p>

      <section className="t8-card">
        <h2>{t('Format')}</h2>
        <div className="tl-formats">
          <Segmented label={t('Format')} value={format} onChange={pick} options={ms.META_FORMATS.map(f => ({ value: f, label: FORMAT_LABEL[f] }))} />
        </div>
        <h2 className="tl-h2-gap">{t('Cards you’ve seen')}</h2>
        <CardPicker format={format} placeholder={t('Type a card name…')} label={t("Add a card you've seen")} onPick={c => add(c.n)} showLegalToggle={false} />
        {seen.length > 0 && (
          <ul className="tl-chips tl-seen">
            {seen.map(n => <li key={n}><span>{n}</span><button type="button" className="icon-btn" aria-label={t('Remove {name}', { name: n })} onClick={() => setSeen(s => s.filter(x => x !== n))}><Icon name="x" size={12} /></button></li>)}
            <li><button type="button" className="link-btn" onClick={() => setSeen([])}>{t('Clear')}</button></li>
          </ul>
        )}
        <div className="tl-row">
          <Segmented label={t('Game')} value={postboard} onChange={setPostboard} options={[{ value: 'g1', label: t('Game 1') }, { value: 'post', label: t('After sideboarding') }]} />
        </div>
      </section>

      {error && <ErrorBox error={error} onRetry={() => setTick(n => n + 1)} />}
      {!error && !archs && <Spinner label={t('Loading the meta…')} />}
      {archs && !seen.length && <p className="muted">{t('Add a card to start. Basic lands count too, since they show the colors.')}</p>}
      {result && (
        <div aria-live="polite">
          {result.guesses.map((g, i) => (
            <section key={g.id} className={`t8-card tl-guess ${i === 0 ? 'tl-best' : ''}`}>
              <div className="tl-guess-head">
                <div>
                  <h2><Link to={archetypePath(g.id, g.name)}>{g.name}</Link> <ColorPips colors={g.colors} /></h2>
                  <p className="muted t8-small tl-top0">{tn(seen.length, '{pct} of the meta · plays {matched} of the {n} card you’ve seen', '{pct} of the meta · plays {matched} of the {n} cards you’ve seen', { pct: pctText(g.share), matched: g.matched })}{g.missing.length ? t(' (not {cards})', { cards: g.missing.join(', ') }) : ''}</p>
                </div>
                <b className="tl-prob">{pctText(g.p)}</b>
              </div>
              {i < 3 && g.p >= 0.05 && (
                <details className="tl-expect" open={i === 0}>
                  <summary>{t('What else to expect')}</summary>
                  <div className="tl-expect-cols">
                    <div><h3 className="tl-h3">{t('Main deck')}</h3>{g.expectMain.length ? cardList(g.expectMain) : <p className="muted t8-small">{t('Nothing else shows up in most lists.')}</p>}</div>
                    <div><h3 className="tl-h3">{t('Sideboard')}</h3>{g.expectSide.length ? cardList(g.expectSide) : <p className="muted t8-small">{t('No common sideboard cards.')}</p>}</div>
                  </div>
                </details>
              )}
            </section>
          ))}
          {result.other >= 0.05 && <p className="t8-note"><Icon name="info" /><span>{t('{pct} chance it’s something else: a brew or an archetype too rare to show up in the results.', { pct: pctText(result.other) })}</span></p>}
        </div>
      )}

      <details className="t8-card t8-how">
        <summary>{t('How this works')}</summary>
        <ul>
          <li>{t('Each archetype starts with its share of the {format} meta over the last 30 days ({count}).', { format: FORMAT_LABEL[format], count: archs ? tn(archs.length, '{n} archetype', '{n} archetypes') : t('loading') })}</li>
          <li>{t('Every card you add is weighed by how often that archetype’s recent lists play it. After sideboarding, its sideboard counts too.')}</li>
          <li>{t('Cards an archetype never plays make it much less likely, but don’t rule it out, since players run spicy cards.')}</li>
          <li>{t('“What else to expect” lists cards in at least half of the archetype’s main decks, or a quarter of its sideboards, that you haven’t seen yet.')}</li>
        </ul>
      </details>
    </div>
  );
}
