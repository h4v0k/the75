// Deck construction rules for 60-card constructed formats, plus each card's legality.
import { FORMAT_LABEL, type Format, type Line } from './types';
import { legality, sum } from './cards';

export type Check = { level: 'ok' | 'bad' | 'warn'; msg: string; detail?: string; cards?: string[] };

export function cardProblem(l: Line, format: Format): { level: 'bad' | 'warn'; label: string; why: string } | null {
  const c = l.card;
  if (!c) return { level: 'warn', label: 'Unknown', why: 'This card isn’t in the card database.' };
  const s = legality(c, format);
  if (s === 'b') return { level: 'bad', label: 'Banned', why: `Banned in ${FORMAT_LABEL[format]}.` };
  if (s === 'n') return { level: 'bad', label: 'Not legal', why: `Not legal in ${FORMAT_LABEL[format]}.` };
  if (s === 'r') return { level: 'warn', label: 'Restricted', why: `Restricted in ${FORMAT_LABEL[format]}: 1 copy across your main deck and sideboard.` };
  return null;
}

/** How many copies of this card a deck may have in total (main + sideboard). */
export function copyLimit(l: Line, format: Format): number {
  const c = l.card;
  if (!c) return 4;
  if (c.bl) return Infinity;
  if (c.q) return c.q >= 999 ? Infinity : c.q;
  return legality(c, format) === 'r' ? 1 : 4;
}

export function validateDeck(lines: Line[], format: Format): Check[] {
  const out: Check[] = [];
  const main = lines.filter(l => l.b === 'main'), side = lines.filter(l => l.b === 'side');
  const n = sum(main, l => l.q), s = sum(side, l => l.q);
  out.push(n >= 60 ? { level: 'ok', msg: `${n} cards in the main deck` } : { level: 'bad', msg: `${n} cards in the main deck`, detail: `Add ${60 - n} more. A main deck needs at least 60 cards.` });
  out.push(s <= 15 ? { level: 'ok', msg: s ? `${s}-card sideboard` : 'No sideboard' } : { level: 'bad', msg: `${s}-card sideboard`, detail: `Remove ${s - 15}. A sideboard has at most 15 cards.` });

  const counts = new Map<string, { q: number; max: number; name: string }>();
  for (const l of [...main, ...side]) {
    const k = l.card?.i || l.n.toLowerCase();
    const e = counts.get(k) || { q: 0, max: copyLimit(l, format), name: l.card?.n || l.n };
    e.q += l.q; counts.set(k, e);
  }
  const over = [...counts.values()].filter(e => e.q > e.max);
  out.push(over.length
    ? { level: 'bad', msg: 'Too many copies', detail: over.map(e => `${e.name} (${e.q}, max ${e.max})`).join(', ') + '. Main deck and sideboard count together.', cards: over.map(e => e.name) }
    : { level: 'ok', msg: format === 'vintage' ? 'Up to 4 copies (1 of restricted cards)' : 'Up to 4 copies of each card' });

  const bad = [...main, ...side].filter(l => { const p = cardProblem(l, format); return p && p.level === 'bad'; });
  out.push(bad.length
    ? { level: 'bad', msg: `${bad.length} card${bad.length === 1 ? '' : 's'} not allowed in ${FORMAT_LABEL[format]}`, detail: [...new Set(bad.map(l => `${l.card?.n || l.n} (${cardProblem(l, format)!.label.toLowerCase()})`))].join(', '), cards: bad.map(l => l.card?.n || l.n) }
    : { level: 'ok', msg: `Every card is ${FORMAT_LABEL[format]} legal` });

  const unknown = lines.filter(l => !l.card && l.b !== 'maybe');
  if (unknown.length) out.push({ level: 'warn', msg: 'Cards we couldn’t find', detail: unknown.map(l => l.n).join(', '), cards: unknown.map(l => l.n) });
  return out;
}
export const isLegal = (lines: Line[], format: Format) => !validateDeck(lines, format).some(c => c.level === 'bad');
