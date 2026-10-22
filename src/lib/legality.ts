// Deck construction rules: 60-card constructed formats, and cEDH (Commander rules) in its own branch. Plus each card's legality.
import { FORMAT_LABEL, isCommander, type Format, type Line } from './types';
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
  if (isCommander(format)) return 1;
  return legality(c, format) === 'r' ? 1 : 4;
}

export function validateDeck(lines: Line[], format: Format): Check[] {
  if (isCommander(format)) return validateCommander(lines, format);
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

/* ---------------- cEDH: Commander deck rules (CR 903) ---------------- */

const tagsOf = (l: Line) => (l.card?.cm || '').split('|').filter(Boolean);
const front = (l: Line) => (l.card?.f?.[0] || l.card?.n || l.n).toLowerCase();
/** Why two commanders can't be together, or null if they can (partner, partner with, partner groups, friends forever, backgrounds, Doctor's companion). */
export function pairProblem(a: Line, b: Line): string | null {
  const ta = tagsOf(a), tb = tagsOf(b);
  const has = (t: string[], x: string) => t.includes(x);
  const withName = (t: string[]) => t.find(x => x.startsWith('w:'))?.slice(2).toLowerCase();
  const group = (t: string[]) => t.find(x => x.startsWith('g:'))?.slice(2).toLowerCase();
  if (has(ta, 'p') && has(tb, 'p')) return null;
  if (withName(ta) && withName(ta) === front(b) && withName(tb) === front(a)) return null;
  if (group(ta) && group(ta) === group(tb)) return null;
  if (has(ta, 'f') && has(tb, 'f')) return null;
  if ((has(ta, 'b') && has(tb, 'B')) || (has(ta, 'B') && has(tb, 'b'))) return null;
  if ((has(ta, 'd') && has(tb, 'D')) || (has(ta, 'D') && has(tb, 'd'))) return null;
  return `${a.card?.n || a.n} and ${b.card?.n || b.n} can't be commanders together (they need Partner, Partner with each other, the same Partner group, Friends forever, a Background, or a Doctor and Doctor's companion).`;
}
/** The deck's color identity: its commanders' combined identity ("" when there's no commander yet). */
export const commanderIdentity = (lines: Line[]) => [...new Set(lines.filter(l => l.b === 'cmdr').flatMap(l => [...(l.card?.ci || '')]))].join('');

function validateCommander(lines: Line[], format: Format): Check[] {
  const out: Check[] = [];
  const cmdr = lines.filter(l => l.b === 'cmdr'), main = lines.filter(l => l.b === 'main'), side = lines.filter(l => l.b === 'side');
  const nc = sum(cmdr, l => l.q), n = sum(main, l => l.q) + nc;

  // The commander zone: one commander, or two that are allowed to pair.
  if (!nc) out.push({ level: 'bad', msg: 'No commander', detail: 'Pick your commander: open a legendary creature and choose Commander.' });
  else if (nc > 2) out.push({ level: 'bad', msg: `${nc} commanders`, detail: 'A deck has one commander, or two that can pair (Partner, Background and the like).', cards: cmdr.map(l => l.card?.n || l.n) });
  else {
    const notOk = cmdr.filter(l => l.card && !tagsOf(l).includes('c') && !(nc === 2 && tagsOf(l).includes('B')));
    const pair = nc === 2 && cmdr.length === 2 ? pairProblem(cmdr[0], cmdr[1]) : nc === 2 ? `${cmdr[0].card?.n || cmdr[0].n} is in the commander zone twice.` : null;
    if (notOk.length) out.push({ level: 'bad', msg: 'Not a valid commander', detail: notOk.map(l => l.card?.n || l.n).join(', ') + ': a commander must be a legendary creature (or say it can be your commander).', cards: notOk.map(l => l.card?.n || l.n) });
    else if (pair) out.push({ level: 'bad', msg: 'These commanders can’t pair', detail: pair, cards: cmdr.map(l => l.card?.n || l.n) });
    else out.push({ level: 'ok', msg: nc === 2 ? `Commanders: ${cmdr.map(l => l.card?.n || l.n).join(' and ')}` : `Commander: ${cmdr[0].card?.n || cmdr[0].n}` });
  }

  out.push(n === 100 ? { level: 'ok', msg: '100 cards, commander included' }
    : { level: 'bad', msg: `${n} cards, commander included`, detail: n < 100 ? `Add ${100 - n} more. A Commander deck is exactly 100 cards, counting the commander.` : `Remove ${n - 100}. A Commander deck is exactly 100 cards, counting the commander.` });
  if (side.length) out.push({ level: 'bad', msg: 'cEDH has no sideboard', detail: `Move ${sum(side, l => l.q)} card${sum(side, l => l.q) === 1 ? '' : 's'} to the deck or to Considering.`, cards: side.map(l => l.card?.n || l.n) });

  // Singleton: one of each card across the deck and the commander zone, except basics and "any number" cards.
  const counts = new Map<string, { q: number; max: number; name: string }>();
  for (const l of [...cmdr, ...main]) {
    const k = l.card?.i || l.n.toLowerCase();
    const e = counts.get(k) || { q: 0, max: copyLimit(l, format), name: l.card?.n || l.n };
    e.q += l.q; counts.set(k, e);
  }
  const over = [...counts.values()].filter(e => e.q > e.max);
  out.push(over.length
    ? { level: 'bad', msg: 'Singleton: too many copies', detail: over.map(e => `${e.name} (${e.q}${e.max > 1 ? `, max ${e.max}` : ''})`).join(', ') + '. Only one of each card, except basic lands.', cards: over.map(e => e.name) }
    : { level: 'ok', msg: 'One of each card (singleton)' });

  // Color identity: nothing outside the commanders' combined identity.
  if (nc) {
    const id = commanderIdentity(lines);
    const off = main.filter(l => l.card && [...l.card.ci].some(c => !id.includes(c)));
    out.push(off.length
      ? { level: 'bad', msg: `${off.length} card${off.length === 1 ? '' : 's'} outside your color identity`, detail: `${[...new Set(off.map(l => l.card!.n))].join(', ')}. Your commander${nc > 1 ? 's allow' : ' allows'} ${id ? id.split('').join('') : 'only colorless cards'}.`, cards: off.map(l => l.card!.n) }
      : { level: 'ok', msg: `Every card fits your color identity${id ? ` (${id})` : ' (colorless)'}` });
  }

  const bad = [...cmdr, ...main].filter(l => { const p = cardProblem(l, format); return p && p.level === 'bad'; });
  out.push(bad.length
    ? { level: 'bad', msg: `${bad.length} card${bad.length === 1 ? '' : 's'} not allowed in ${FORMAT_LABEL[format]}`, detail: [...new Set(bad.map(l => `${l.card?.n || l.n} (${cardProblem(l, format)!.label.toLowerCase()})`))].join(', '), cards: bad.map(l => l.card?.n || l.n) }
    : { level: 'ok', msg: 'Every card is Commander legal' });

  const unknown = lines.filter(l => !l.card && l.b !== 'maybe');
  if (unknown.length) out.push({ level: 'warn', msg: 'Cards we couldn’t find', detail: unknown.map(l => l.n).join(', '), cards: unknown.map(l => l.n) });
  return out;
}
