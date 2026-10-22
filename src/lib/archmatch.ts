// Which MetaScout archetype a deck is, and how its cards compare with that archetype's winning lists.
import { findCard, type Db } from './data';
import * as ms from './metascout';
import { archetypeSimilarity } from './mana';
import { isCommander, type Format } from './types';

export type ArchMatch = { id: number; name: string; similarity: number; decks: number; main: ms.CardStat[]; side: ms.CardStat[]; cedh?: boolean };
const cache = new Map<string, Promise<ArchMatch | null>>();

/** The archetype whose winning lists look most like this deck (MetaScout formats only), or null. cEDH: the archetype is
 *  the deck's commander (or pair), as `commanders`; similarity still says how close the 99 are to its lists. */
export function closestArchetype(db: Db, format: Format, deck: { name: string; qty: number }[], colors: string, commanders: string[] = []): Promise<ArchMatch | null> {
  if (isCommander(format)) return commanderArchetype(db, deck, commanders);
  if (!ms.META_FORMATS.includes(format) || !deck.length) return Promise.resolve(null);
  const key = `${format}|${deck.map(d => `${d.qty} ${d.name}`).sort().join(';')}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const meta = await ms.meta(format).catch(() => null);
      const list = meta?.data.windows['30']?.all.archetypes || [];
      const sameish = (c: string) => { const a = new Set(c.split('')), b = new Set(colors.split('')); let common = 0; a.forEach(x => b.has(x) && common++); return common >= Math.min(a.size, b.size) && Math.abs(a.size - b.size) <= 1; };
      const cands = list.filter(a => a.id != null && (!a.colors || sameish(a.colors))).slice(0, 14);
      const isLand = (n: string) => { const c = findCard(db, n); return !!c && /\bLand\b/.test(c.t.split('//')[0]); };
      let best: ArchMatch | null = null;
      await Promise.all(cands.map(async a => {
        const snap = await ms.archetype(a.id!).catch(() => null);
        const d = snap?.data; if (!d?.main?.length) return;
        const sim = archetypeSimilarity(deck, d.main, isLand);
        if (!best || sim > best.similarity) best = { id: d.id, name: d.name, similarity: sim, decks: d.count60, main: d.main, side: d.side || [] };
      }));
      return best;
    })().catch(() => null);
    cache.set(key, p);
  }
  return p;
}

function commanderArchetype(db: Db, deck: { name: string; qty: number }[], commanders: string[]): Promise<ArchMatch | null> {
  if (!commanders.length || !deck.length) return Promise.resolve(null);
  const key = [...commanders].map(n => n.split(' // ')[0]).sort().join(' / ');
  const ck = `cedh|${key}|${deck.map(d => d.name).sort().join(';')}`;
  let p = cache.get(ck);
  if (!p) {
    p = (async () => {
      const a = await ms.cedhArchetype(key);
      if (!a) return null;
      const d = (await ms.archetype(a.id))?.data;
      if (!d?.main?.length) return null;
      const isLand = (n: string) => { const c = findCard(db, n); return !!c && /\bLand\b/.test(c.t.split('//')[0]); };
      return { id: d.id, name: d.name, similarity: archetypeSimilarity(deck, d.main, isLand), decks: d.count60, main: d.main, side: [], cedh: true };
    })().catch(() => null);
    cache.set(ck, p);
  }
  return p;
}

/** A deck counts as a version of an archetype (not a brew) when this much of it matches. */
export const SPICY_MIN_MATCH = 0.6;
/** Cards in fewer than this share of the archetype's lists are spicy. cEDH flex slots vary far more, so it's stricter there. */
export const SPICY_MAX_INCL = 0.15;
export const SPICY_MAX_INCL_CEDH = 0.05;

/**
 * Spicy cards: in this deck but rare in the archetype's winning lists. Nothing for brews (decks that don't closely
 * match an archetype). Basic lands never count. Returns name → share of lists that play it.
 */
export function spicyCards(arch: ArchMatch | null, lines: { name: string; board: 'main' | 'side'; basic: boolean }[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!arch || arch.similarity < SPICY_MIN_MATCH) return out;
  const norm = (s: string) => s.toLowerCase().split(' // ')[0];
  const main = new Map(arch.main.map(s => [norm(s.card), s.incl]));
  const side = new Map(arch.side.map(s => [norm(s.card), s.incl]));
  for (const l of lines) {
    if (l.basic) continue;
    const k = norm(l.name);
    const incl = l.board === 'main' ? (main.get(k) ?? 0) : Math.max(side.get(k) ?? 0, main.get(k) ?? 0);
    if (incl < (arch.cedh ? SPICY_MAX_INCL_CEDH : SPICY_MAX_INCL)) out.set(l.name, incl);
  }
  return out;
}
