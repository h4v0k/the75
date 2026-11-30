// Helpers for showing cards and deck lines: groups, sorting, prices, dates.
import { FORMATS, type Card, type Finish, type Format, type Legality, type Line, type Printing } from './types';
import { lang, t } from './i18n';

export const sum = <T,>(a: T[], f: (x: T) => number | null | undefined) => a.reduce((s, x) => s + (f(x) || 0), 0);
export const money = (n: number | null | undefined) => (n == null || isNaN(n as number) ? '—' : '$' + Number(n).toFixed(2));
export const fmtDate = (iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString(lang === 'ja' ? 'ja-JP' : undefined, opts) : '';
export function ago(iso: string | null | undefined) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return t('just now');
  if (s < 3600) return t('{n}m ago', { n: Math.floor(s / 60) });
  if (s < 86400) return t('{n}h ago', { n: Math.floor(s / 3600) });
  if (s < 86400 * 30) return t('{n}d ago', { n: Math.floor(s / 86400) });
  return fmtDate(iso);
}

export const legality = (c: Card | undefined, f: Format): Legality => (c ? (c.l[FORMATS.indexOf(f)] as Legality) || 'n' : 'n');
export const LEGAL_LABEL: Record<Legality, string> = { l: t('Legal'), b: t('Banned'), r: t('Restricted'), n: t('Not legal') };

/** Main card type, for grouping a list. A creature land counts as a creature, an artifact creature as a creature, and so on. */
export const TYPE_ORDER = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land', 'Other'] as const;
export function mainType(typeLine: string | undefined): typeof TYPE_ORDER[number] {
  const front = (typeLine || '').split(' // ')[0];
  for (const t of TYPE_ORDER) if (t !== 'Other' && new RegExp(`\\b${t}\\b`).test(front)) return t;
  return 'Other';
}
export const COLOR_NAME: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colorless' };
export const colorGroup = (c?: Card) => !c ? 'Unknown' : mainType(c.t) === 'Land' ? 'Lands' : !c.c ? 'Colorless' : c.c.length > 1 ? 'Multicolor' : COLOR_NAME[c.c];
export const RARITY_LABEL: Record<string, string> = { c: t('Common'), u: t('Uncommon'), r: t('Rare'), m: t('Mythic'), s: t('Special'), b: t('Bonus') };

/** The finish a line is priced and bought as: what the owner picked, or the first one the printing comes in. */
export function finishOf(l: { f?: 'f' | 'e'; print?: Printing }): Finish {
  const avail = l.print?.f || 'n';
  if (l.f && avail.includes(l.f)) return l.f;
  // No finish chosen: nonfoil when the printing comes nonfoil, else whatever it comes in (foil-only promos).
  return avail.includes('n') ? 'n' : (avail[0] as Finish) || 'n';
}
export function printPrice(p: Printing | undefined, f: Finish): number | null {
  if (!p) return null;
  const v = f === 'f' ? p.uf : f === 'e' ? p.ue : p.u;
  return v ?? null;
}
export const linePrice = (l: Line) => printPrice(l.print, finishOf(l));
/** Cheapest price across a card's printings, ignoring finish. */
export function cheapest(list: Printing[]): Printing | undefined {
  let best: Printing | undefined, bp = Infinity;
  for (const p of list) { const v = Math.min(p.u ?? Infinity, p.uf ?? Infinity, p.ue ?? Infinity); if (v < bp) { bp = v; best = p; } }
  return best;
}
export const printLabel = (p?: Printing) => (p ? `${p.s.toUpperCase()} ${p.n}` : '');

export type SortKey = 'mv' | 'name' | 'qty' | 'price';
export function sortLines(list: Line[], key: SortKey = 'mv'): Line[] {
  const byName = (a: Line, b: Line) => a.n.localeCompare(b.n);
  const out = [...list];
  if (key === 'name') return out.sort(byName);
  if (key === 'qty') return out.sort((a, b) => b.q - a.q || byName(a, b));
  if (key === 'price') return out.sort((a, b) => (linePrice(b) || 0) - (linePrice(a) || 0) || byName(a, b));
  return out.sort((a, b) => (a.card?.v ?? 99) - (b.card?.v ?? 99) || byName(a, b));
}

export type GroupMode = 'type' | 'color' | 'mv' | 'rarity' | 'none';
export function groupLines(lines: Line[], mode: GroupMode, sort: SortKey): { name: string; lines: Line[] }[] {
  const keyOf = (l: Line) => {
    if (mode === 'type') return mainType(l.card?.t);
    if (mode === 'color') return colorGroup(l.card);
    if (mode === 'mv') return mainType(l.card?.t) === 'Land' ? 'Lands' : `${Math.min(7, l.card?.v ?? 0)}${(l.card?.v ?? 0) >= 7 ? '+' : ''} mana`;
    if (mode === 'rarity') return RARITY_LABEL[l.print?.r || ''] || 'Unknown';
    return 'Cards';
  };
  const by = new Map<string, Line[]>();
  for (const l of lines) { const k = keyOf(l); if (!by.has(k)) by.set(k, []); by.get(k)!.push(l); }
  const typeIdx = (k: string) => TYPE_ORDER.indexOf(k as any);
  const colorOrder = ['White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Colorless', 'Lands', 'Unknown'];
  const rarOrder = ['Mythic', 'Rare', 'Uncommon', 'Common', 'Special', 'Bonus', 'Unknown'];
  const order = (a: string, b: string) =>
    mode === 'type' ? typeIdx(a) - typeIdx(b)
      : mode === 'color' ? colorOrder.indexOf(a) - colorOrder.indexOf(b)
        : mode === 'rarity' ? rarOrder.indexOf(a) - rarOrder.indexOf(b)
          : mode === 'mv' ? (a === 'Lands' ? 1 : b === 'Lands' ? -1 : parseInt(a) - parseInt(b))
            : 0;
  return [...by.keys()].sort(order).map(name => ({ name, lines: sortLines(by.get(name)!, sort) }));
}

/** Deck colors from its nonland cards' costs, in WUBRG order. */
export function deckColors(lines: Line[]): string {
  const seen = new Set<string>();
  for (const l of lines) if (l.b !== 'maybe' && l.card && mainType(l.card.t) !== 'Land') for (const ch of l.card.c) seen.add(ch);
  return 'WUBRG'.split('').filter(c => seen.has(c)).join('');
}

/** The picture a deck uses when its owner hasn't chosen one: its priciest-looking nonland card. */
export function autoCover(lines: Line[]): string {
  const main = lines.filter(l => l.b === 'main' && l.card && mainType(l.card.t) !== 'Land');
  const best = [...main].sort((a, b) => (linePrice(b) || 0) - (linePrice(a) || 0) || b.q - a.q)[0];
  return best?.p || best?.card?.d || '';
}

export const choose = (n: number, k: number) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
/** Chance of drawing at least `need` of `hits` copies in `draw` cards from a `deck`-card library. */
export function atLeast(deck: number, hits: number, draw: number, need = 1) {
  if (deck <= 0) return 0;
  let p = 0;
  for (let k = need; k <= Math.min(hits, draw); k++) p += (choose(hits, k) * choose(deck - hits, draw - k)) / choose(deck, draw);
  return Math.min(1, p);
}

/** A deck group's heading in the current language. Group names are sort keys (groupLines), so they stay English and are
 *  translated only when shown. */
export function groupTitle(name: string): string {
  const mv = name.match(/^(\d+\+?) mana$/);
  if (mv) return t('{n} mana', { n: mv[1] });
  const L: Record<string, string> = {
    Creature: t('Creature'), Planeswalker: t('Planeswalker'), Battle: t('Battle'), Instant: t('Instant'), Sorcery: t('Sorcery'),
    Artifact: t('Artifact'), Enchantment: t('Enchantment'), Land: t('Land'), Other: t('Other'), Lands: t('Lands'), Cards: t('Cards'),
    White: t('White'), Blue: t('Blue'), Black: t('Black'), Red: t('Red'), Green: t('Green'), Multicolor: t('Multicolor'), Colorless: t('Colorless'),
    Mythic: t('Mythic'), Rare: t('Rare'), Uncommon: t('Uncommon'), Common: t('Common'), Special: t('Special'), Bonus: t('Bonus'), Unknown: t('Unknown'),
  };
  return L[name] ?? name;
}
