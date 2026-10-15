// Links to buy cards on TCGplayer: the exact printing's product page, and Mass Entry for a whole list.
import type { Card, Finish, Line, Printing } from './types';
import { finishOf } from './cards';
import { listName } from './decklist';

const PRINTING_PARAM: Record<Finish, string> = { n: 'Normal', f: 'Foil', e: 'Foil' };

export function productId(p: Printing | undefined, f: Finish): number | null {
  if (!p) return null;
  return (f === 'e' ? p.ge || p.g : p.g) || null;
}

export function buyUrl(p: Printing | undefined, f: Finish, card?: Card, fallbackName = ''): string {
  const id = productId(p, f);
  if (id) return `https://www.tcgplayer.com/product/${id}?Language=English&Printing=${encodeURIComponent(PRINTING_PARAM[f])}`;
  const q = card ? listName(card, fallbackName, 'arena') : fallbackName;
  return `https://www.tcgplayer.com/search/magic/product?productLineName=magic&q=${encodeURIComponent(q)}&view=grid`;
}

/** Mass Entry takes exact products ("4-12345||2-67890") or names, not both in one link. */
export function massEntry(lines: Line[]) {
  const byId = new Map<number, number>(), named = new Map<string, number>();
  for (const l of lines) {
    if (l.b === 'maybe') continue;
    const id = productId(l.print, finishOf(l));
    if (id) byId.set(id, (byId.get(id) || 0) + l.q);
    else { const n = listName(l.card, l.n, 'arena'); named.set(n, (named.get(n) || 0) + l.q); }
  }
  const url = byId.size
    ? `https://www.tcgplayer.com/massentry?productline=Magic&c=${[...byId].map(([id, q]) => `${q}-${id}`).join('||')}`
    : `https://www.tcgplayer.com/massentry?productline=Magic&c=${encodeURIComponent([...named].map(([n, q]) => `${q} ${n}`).join('||'))}`;
  return { url, exact: byId.size, missing: byId.size ? [...named.keys()] : [] };
}
/** Same list by name only, so TCGplayer picks the cheapest copy of each card. */
export function massEntryCheapest(lines: Line[]) {
  const named = new Map<string, number>();
  for (const l of lines) if (l.b !== 'maybe') { const n = listName(l.card, l.n, 'arena'); named.set(n, (named.get(n) || 0) + l.q); }
  return `https://www.tcgplayer.com/massentry?productline=Magic&c=${encodeURIComponent([...named].map(([n, q]) => `${q} ${n}`).join('||'))}`;
}
