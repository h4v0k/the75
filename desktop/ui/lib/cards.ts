// Card names and pictures for the tracker: the75's own card data (loaded from the75.gg), plus its map of MTGO and
// Arena card ids. Ids the map doesn't know yet (a brand-new set) are looked up once on Scryfall and remembered.
import { dataFile, findCard, imgUrl, loadDb, type Db } from '../../../src/lib/data';
import type { Card } from '../../../src/lib/types';
import { kv, setKv } from './store';

let db: Db | null = null;
let ids: { m: Record<string, number>; a: Record<string, number> } = { m: {}, a: {} };
let extra: Record<string, string> = {};   // 'm:123' / 'a:456' → name, from Scryfall

export async function loadCards(): Promise<Db> {
  if (db) return db;
  const loaded = await loadDb();
  ids = await dataFile<typeof ids>('ids.json').catch(() => ({ m: {}, a: {} }));
  extra = await kv<Record<string, string>>('card-ids', {});
  db = loaded;
  return db;
}
export const cardDb = () => db;

export type Client = 'm' | 'a';
export function nameOf(client: Client, id: number): string | undefined {
  const i = ids[client][String(id)];
  return (i !== undefined ? db?.cards[i]?.n : undefined) || extra[`${client}:${id}`];
}
export const mtgoName = (id: number) => nameOf('m', id);
export const arenaName = (id: number) => nameOf('a', id);

/** Looks up ids the card data doesn't have, a few at a time (Scryfall asks for no more than ~10 requests a second). */
export async function resolveUnknown(client: Client, list: number[], max = 40): Promise<number> {
  const todo = [...new Set(list)].filter(id => id > 0 && !nameOf(client, id) && extra[`${client}:${id}`] !== '').slice(0, max);
  let found = 0;
  for (const id of todo) {
    try {
      const r = await fetch(`https://api.scryfall.com/cards/${client === 'm' ? 'mtgo' : 'arena'}/${id}`, { headers: { Accept: 'application/json' } });
      const j = r.ok ? await r.json() : null;
      extra[`${client}:${id}`] = j?.name || '';
      if (j?.name) found++;
    } catch { /* offline: try again later */ }
    await new Promise(res => setTimeout(res, 120));
  }
  if (todo.length) await setKv('card-ids', extra);
  return found;
}

export const card = (name: string): Card | undefined => (db ? findCard(db, name) : undefined);
export const cardImage = (name: string, size: 'small' | 'normal' = 'normal') => { const c = card(name); return c ? imgUrl(c.d, size) : ''; };
/** A picture by client id, for cards the data can't name yet. */
export const idImage = (client: Client, id: number) => `https://api.scryfall.com/cards/${client === 'm' ? 'mtgo' : 'arena'}/${id}?format=image&version=normal`;
export const isLand = (name: string) => /\bLand\b/.test(card(name)?.t.split('//')[0] || '');
export const colorsOf = (names: string[]) => [...new Set(names.flatMap(n => (card(n)?.c || '').split('')))].join('');

const FORMAT_ORDER = ['standard', 'pioneer', 'modern', 'legacy', 'vintage'];
const FORMAT_INDEX: Record<string, number> = { standard: 0, pioneer: 1, modern: 2, legacy: 3, vintage: 4, pauper: 5, premodern: 6 };
/**
 * The format a game was most likely in, from the cards both players showed: the smallest format they're all legal
 * in. Pauper is checked first (a deck of only commons is almost always Pauper). Null when cards are unknown.
 */
export function guessFormat(names: string[]): string | null {
  const cs = names.map(card).filter((c): c is Card => !!c && !c.bl);
  if (cs.length < 4) return null;
  const legal = (f: string) => cs.every(c => { const l = c.l[FORMAT_INDEX[f]]; return l === 'l' || l === 'r'; });
  if (legal('pauper')) return 'pauper';
  return FORMAT_ORDER.find(legal) || null;
}
