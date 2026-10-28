// Deck construction rules: 60-card constructed formats, and cEDH (Commander rules) in its own branch. Plus each card's legality.
import { t, tn } from './i18n';
import { FORMAT_LABEL, isCommander, type Format, type Line } from './types';
import { legality, sum } from './cards';

export type Check = { level: 'ok' | 'bad' | 'warn'; msg: string; detail?: string; cards?: string[] };

export function cardProblem(l: Line, format: Format): { level: 'bad' | 'warn'; label: string; why: string } | null {
  const c = l.card;
  if (!c) return { level: 'warn', label: t('Unknown'), why: t('This card isn’t in the card database.') };
  const s = legality(c, format);
  if (s === 'b') return { level: 'bad', label: t('Banned'), why: t('Banned in {format}.', { format: FORMAT_LABEL[format] }) };
  if (s === 'n') return { level: 'bad', label: t('Not legal'), why: t('Not legal in {format}.', { format: FORMAT_LABEL[format] }) };
  if (s === 'r') return { level: 'warn', label: t('Restricted'), why: t('Restricted in {format}: 1 copy across your main deck and sideboard.', { format: FORMAT_LABEL[format] }) };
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
  out.push(n >= 60 ? { level: 'ok', msg: tn(n, '{n} card in the main deck', '{n} cards in the main deck') } : { level: 'bad', msg: tn(n, '{n} card in the main deck', '{n} cards in the main deck'), detail: t('Add {k} more. A main deck needs at least 60 cards.', { k: 60 - n }) });
  out.push(s <= 15 ? { level: 'ok', msg: s ? t('{n}-card sideboard', { n: s }) : t('No sideboard') } : { level: 'bad', msg: t('{n}-card sideboard', { n: s }), detail: t('Remove {k}. A sideboard has at most 15 cards.', { k: s - 15 }) });

  const counts = new Map<string, { q: number; max: number; name: string }>();
  for (const l of [...main, ...side]) {
    const k = l.card?.i || l.n.toLowerCase();
    const e = counts.get(k) || { q: 0, max: copyLimit(l, format), name: l.card?.n || l.n };
    e.q += l.q; counts.set(k, e);
  }
  const over = [...counts.values()].filter(e => e.q > e.max);
  out.push(over.length
    ? { level: 'bad', msg: t('Too many copies'), detail: over.map(e => t('{name} ({q}, max {max})', { name: e.name, q: e.q, max: e.max })).join(', ') + t('. Main deck and sideboard count together.'), cards: over.map(e => e.name) }
    : { level: 'ok', msg: format === 'vintage' ? t('Up to 4 copies (1 of restricted cards)') : t('Up to 4 copies of each card') });

  const bad = [...main, ...side].filter(l => { const p = cardProblem(l, format); return p && p.level === 'bad'; });
  out.push(bad.length
    ? { level: 'bad', msg: tn(bad.length, '{n} card not allowed in {format}', '{n} cards not allowed in {format}', { format: FORMAT_LABEL[format] }), detail: [...new Set(bad.map(l => `${l.card?.n || l.n} (${cardProblem(l, format)!.label.toLowerCase()})`))].join(', '), cards: bad.map(l => l.card?.n || l.n) }
    : { level: 'ok', msg: t('Every card is {format} legal', { format: FORMAT_LABEL[format] }) });

  const unknown = lines.filter(l => !l.card && l.b !== 'maybe');
  if (unknown.length) out.push({ level: 'warn', msg: t('Cards we couldn’t find'), detail: unknown.map(l => l.n).join(', '), cards: unknown.map(l => l.n) });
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
  if (!nc) out.push({ level: 'bad', msg: t('No commander'), detail: t('Pick your commander: open a legendary creature and choose Commander.') });
  else if (nc > 2) out.push({ level: 'bad', msg: t('{n} commanders', { n: nc }), detail: t('A deck has one commander, or two that can pair (Partner, Background and the like).'), cards: cmdr.map(l => l.card?.n || l.n) });
  else {
    const notOk = cmdr.filter(l => l.card && !tagsOf(l).includes('c') && !(nc === 2 && tagsOf(l).includes('B')));
    const pair = nc === 2 && cmdr.length === 2 ? pairProblem(cmdr[0], cmdr[1]) : nc === 2 ? `${cmdr[0].card?.n || cmdr[0].n} is in the commander zone twice.` : null;
    if (notOk.length) out.push({ level: 'bad', msg: t('Not a valid commander'), detail: notOk.map(l => l.card?.n || l.n).join(', ') + t(': a commander must be a legendary creature (or say it can be your commander).'), cards: notOk.map(l => l.card?.n || l.n) });
    else if (pair) out.push({ level: 'bad', msg: t('These commanders can’t pair'), detail: pair, cards: cmdr.map(l => l.card?.n || l.n) });
    else out.push({ level: 'ok', msg: nc === 2 ? t('Commanders: {a} and {b}', { a: cmdr[0].card?.n || cmdr[0].n, b: cmdr[1].card?.n || cmdr[1].n }) : t('Commander: {name}', { name: cmdr[0].card?.n || cmdr[0].n }) });
  }

  out.push(n === 100 ? { level: 'ok', msg: t('100 cards, commander included') }
    : { level: 'bad', msg: t('{n} cards, commander included', { n }), detail: n < 100 ? t('Add {k} more. A Commander deck is exactly 100 cards, counting the commander.', { k: 100 - n }) : t('Remove {k}. A Commander deck is exactly 100 cards, counting the commander.', { k: n - 100 }) });
  if (side.length) out.push({ level: 'bad', msg: t('cEDH has no sideboard'), detail: tn(sum(side, l => l.q), 'Move {n} card to the deck or to Considering.', 'Move {n} cards to the deck or to Considering.'), cards: side.map(l => l.card?.n || l.n) });

  // Singleton: one of each card across the deck and the commander zone, except basics and "any number" cards.
  const counts = new Map<string, { q: number; max: number; name: string }>();
  for (const l of [...cmdr, ...main]) {
    const k = l.card?.i || l.n.toLowerCase();
    const e = counts.get(k) || { q: 0, max: copyLimit(l, format), name: l.card?.n || l.n };
    e.q += l.q; counts.set(k, e);
  }
  const over = [...counts.values()].filter(e => e.q > e.max);
  out.push(over.length
    ? { level: 'bad', msg: t('Singleton: too many copies'), detail: over.map(e => e.max > 1 ? t('{name} ({q}, max {max})', { name: e.name, q: e.q, max: e.max }) : `${e.name} (${e.q})`).join(', ') + t('. Only one of each card, except basic lands.'), cards: over.map(e => e.name) }
    : { level: 'ok', msg: t('One of each card (singleton)') });

  // Color identity: nothing outside the commanders' combined identity.
  if (nc) {
    const id = commanderIdentity(lines);
    const off = main.filter(l => l.card && [...l.card.ci].some(c => !id.includes(c)));
    out.push(off.length
      ? { level: 'bad', msg: tn(off.length, '{n} card outside your color identity', '{n} cards outside your color identity'), detail: [...new Set(off.map(l => l.card!.n))].join(', ') + '. ' + (id ? (nc > 1 ? t('Your commanders allow {colors}.', { colors: id }) : t('Your commander allows {colors}.', { colors: id })) : (nc > 1 ? t('Your commanders allow only colorless cards.') : t('Your commander allows only colorless cards.'))), cards: off.map(l => l.card!.n) }
      : { level: 'ok', msg: id ? t('Every card fits your color identity ({colors})', { colors: id }) : t('Every card fits your color identity (colorless)') });
  }

  const bad = [...cmdr, ...main].filter(l => { const p = cardProblem(l, format); return p && p.level === 'bad'; });
  out.push(bad.length
    ? { level: 'bad', msg: tn(bad.length, '{n} card not allowed in {format}', '{n} cards not allowed in {format}', { format: FORMAT_LABEL[format] }), detail: [...new Set(bad.map(l => `${l.card?.n || l.n} (${cardProblem(l, format)!.label.toLowerCase()})`))].join(', '), cards: bad.map(l => l.card?.n || l.n) }
    : { level: 'ok', msg: t('Every card is Commander legal') });

  const unknown = lines.filter(l => !l.card && l.b !== 'maybe');
  if (unknown.length) out.push({ level: 'warn', msg: t('Cards we couldn’t find'), detail: unknown.map(l => l.n).join(', '), cards: unknown.map(l => l.n) });
  return out;
}
