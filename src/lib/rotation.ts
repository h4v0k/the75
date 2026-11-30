// Standard rotation preview: which cards in a deck leave Standard at the next rotation.
//
// Since 2027 Standard rotates once a year, at the Prerelease of the first premier set of the calendar year, and the
// oldest year of sets leaves. A card stays legal if any of its printings is in a set that stays, so a card reprinted in
// a newer set (or in Foundations, legal until at least 2029) doesn't rotate.
//
// Update NEXT_ROTATION each year once Wizards announces the next one. Past its date the toggle hides itself; by then
// Scryfall's daily legality has caught up and rotated cards already show as not legal.
import type { Card, Line, Printing, SetInfo } from './types';
import { fmtDate } from './cards';

export type Rotation = {
  /** First day the old sets are gone (paper: the Prerelease of the first set of the year), YYYY-MM-DD. */
  date: string;
  /** The set whose Prerelease rotates Standard. */
  newSet: string;
  /** Sets released on or after this date stay. */
  keepFrom: string;
  /** Older sets that stay anyway (Foundations is legal until at least 2029). */
  keepSets: string[];
  /** The sets leaving, for the note under the toggle. */
  leaving: string[];
};

export const NEXT_ROTATION: Rotation = {
  date: '2027-01-29',
  newSet: 'Nauctis: The Sunken Realm',
  keepFrom: '2025-01-01',
  keepSets: ['fdn'],
  leaving: ['Wilds of Eldraine', 'The Lost Caverns of Ixalan', 'Murders at Karlov Manor', 'Outlaws of Thunder Junction', 'Bloomburrow', 'Duskmourn'],
};

// Only premier sets and core sets make a card Standard legal; Commander decks, Jumpstart, bonus sheets, promos and
// Special Guests don't.
const STANDARD_SET_TYPES = new Set(['expansion', 'core']);

const today = () => new Date().toISOString().slice(0, 10);

/** Whether the rotation preview applies now (before the rotation date). */
export const rotationUpcoming = (r: Rotation = NEXT_ROTATION, now = today()) => now < r.date;

/** Whether one printing is in a set that stays in Standard after the rotation. */
function stays(p: Printing, sets: Record<string, SetInfo>, r: Rotation): boolean {
  if (r.keepSets.includes(p.s)) return true;
  const s = sets[p.s];
  return !!s && STANDARD_SET_TYPES.has(s.t) && (s.d || p.d) >= r.keepFrom;
}

/** Whether a Standard-legal card leaves Standard at the rotation: none of its printings is in a set that stays. */
export function rotatesOut(card: Card, printings: Printing[], sets: Record<string, SetInfo>, r: Rotation = NEXT_ROTATION): boolean {
  if (card.bl) return false;                 // basic lands are always legal
  if (card.l[0] !== 'l') return false;       // only cards legal in Standard now (standard is the first letter)
  if (!printings.length) return false;       // no data: don't guess
  return !printings.some(p => stays(p, sets, r));
}

/** Names (English) of the cards in these lines that rotate out. */
export function rotatingNames(lines: Line[], printings: Map<string, Printing[]>, sets: Record<string, SetInfo>, r: Rotation = NEXT_ROTATION): Set<string> {
  const out = new Set<string>();
  for (const l of lines) if (l.card && rotatesOut(l.card, printings.get(l.card.i) || [], sets, r)) out.add(l.card.n);
  return out;
}

/** "Jan 29, 2027" in the site's language. */
export const rotationDateLabel = (r: Rotation = NEXT_ROTATION) => fmtDate(r.date);
