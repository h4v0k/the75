// Live data for deck approximations of card-picture screenshots (see approximateShot in deckshot.ts):
// MetaScout's tournament results, and its archetypes when the exact list can't be found.
import { findCard, type Db } from './data';
import * as ms from './metascout';
import { approximateShot, cardMatcher, eventListMatch, type Approx, type EventList } from './deckshot';
import type { Format } from './types';

/** The archetype most of the readable card names belong to, and its winningest recent list. */
async function archetypeList(db: Db, format: string, cards: string[]) {
  if (!ms.META_FORMATS.includes(format as Format)) return null;
  const spells = cards.filter(n => { const c = findCard(db, n); return c && !/\bLand\b/.test(c.t.split('//')[0]); });
  if (spells.length < 4) return null;
  const meta = await ms.meta(format as Format);
  const cands = (meta?.data.windows['30']?.all.archetypes || []).filter(a => a.id != null).slice(0, 20);
  let best: { id: number; name: string; hits: number; share: number } | null = null;
  await Promise.all(cands.map(async a => {
    const d = (await ms.archetype(a.id!).catch(() => null))?.data;
    if (!d) return;
    const plays = new Set([...d.main, ...(d.side || [])].filter(s => s.incl >= 0.25).map(s => s.card.toLowerCase()));
    const hits = spells.filter(n => plays.has(n.split(' // ')[0].toLowerCase())).length;
    if (!best || hits > best.hits || (hits === best.hits && a.share > best.share)) best = { id: d.id, name: d.name, hits, share: a.share };
  }));
  const b = best as { id: number; name: string; hits: number } | null;
  // Most of what we could read has to be cards that archetype actually plays.
  if (!b || b.hits < 4 || b.hits / spells.length < 0.6) return null;
  const top = (await ms.winningLists(b.id, 60))[0];
  return top ? { archId: b.id, archName: b.name, deckId: top.id, event: top.event.name, finish: ms.finishLabel(top.finish) } : null;
}

/** Deck approximation for a card-picture screenshot's OCR text, or null. */
export function approximate(db: Db, text: string, fallback?: Format): Promise<Approx | null> {
  return approximateShot(text, {
    match: cardMatcher(db),
    eventByNumber: ms.eventByNumber,
    eventDecks: ms.eventDecks,
    deck: ms.deck,
    archetypeList: (f, cards) => archetypeList(db, f, cards),
    searchLists: ms.shotCandidates,
    eventName: async id => (await ms.event(id))?.name,
    typeOf: name => {
      const t = findCard(db, name)?.t.split('//')[0] || '';
      return ['Land', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment'].find(k => new RegExp(`\\b${k}\\b`).test(t))?.toLowerCase();
    },
  }, fallback);
}

/** Plain list text for an approximation, in the importer's format. */
export const approxText = (a: Approx) =>
  `Deck\n${Object.entries(a.main).map(([n, q]) => `${q} ${n}`).join('\n')}\n\nSideboard\n${Object.entries(a.side).map(([n, q]) => `${q} ${n}`).join('\n')}\n`;

/** The tournament's own published list for a screenshot whose header names an MTGO event, or null. */
export function exactFromShot(db: Db, text: string): Promise<EventList | null> {
  return eventListMatch(text, { match: cardMatcher(db), eventByNumber: ms.eventByNumber, eventDecks: ms.eventDecks, deck: ms.deck }).catch(() => null);
}

/** Plain list text from main/side counts. */
export const countsText = (main: Record<string, number>, side: Record<string, number>) =>
  `Deck\n${Object.entries(main).map(([n, q]) => `${q} ${n}`).join('\n')}\n\nSideboard\n${Object.entries(side).map(([n, q]) => `${q} ${n}`).join('\n')}\n`;
