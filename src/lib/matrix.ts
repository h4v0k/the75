// Matchup matrices: how each of the most-played archetypes did against the others at events where every round's
// pairings and decklists are known (MetaScout's matrix_events / event_matrix SQL functions). Descriptive only: it shows
// what happened at those events, never a claim about the matchup in general. Shared by the event page, the weekly
// report's full breakdown, the image renderer (src/lib/matriximage.ts) and the X auto-post.
import { archetypesById, rpc } from './metascout';
import type { Format } from './types';

/** Cells with fewer matches than this are shown greyed out. */
export const MIN_N = 10;
/** Events smaller than this get no matrix and aren't pooled into the weekly one (the site's "large paper" bar). */
export const MIN_PLAYERS = 64;

export type MxEvent = { id: string; name: string; date: string; players: number; source: string; matches: number };
type Raw = { pairs: [number, number, number, number, number][]; field: [number, number][]; lists: number; matches: number; unknown: number };
export type MxDeck = { id: number | null; name: string; colors: string; share: number; other?: boolean };
export type MxCell = { w: number; l: number; d: number; n: number; p: number | null };
export type Matrix = {
  decks: MxDeck[];           // rows and columns, most-played first; the last is "Other" when it is shown
  overall: MxCell[];         // per row: every non-mirror match, Other opponents included
  grid: (MxCell | null)[][]; // grid[row][col]; null on the diagonal (mirrors are left out)
  decided: number;           // decided matches between known decks (draws not counted)
  events: MxEvent[];
};

const cell = (): MxCell => ({ w: 0, l: 0, d: 0, n: 0, p: null });
const add = (c: MxCell, w: number, l: number, d: number) => { c.w += w; c.l += l; c.d += d; c.n = c.w + c.l; c.p = c.n ? c.w / c.n : null; };

/** Builds the matrix from raw records. `top` decks get their own row; the rest fold into Other (shown when `other`). */
export function buildMatrix(raw: Raw, names: Map<number, { name: string; colors: string }>, events: MxEvent[], top = 12, other = true): Matrix {
  const field = [...raw.field].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const total = field.reduce((s, f) => s + f[1], 0) || 1;
  const ids = field.slice(0, top).map(f => f[0]);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const decks: MxDeck[] = field.slice(0, top).map(([id, n]) => ({ id, name: names.get(id)?.name || 'Unnamed deck', colors: names.get(id)?.colors || '', share: n / total }));
  const O = decks.length; // index of Other
  const otherShare = 1 - decks.reduce((s, d) => s + d.share, 0);
  const all = [...decks, { id: null, name: 'Other', colors: '', share: Math.max(0, otherShare), other: true }];
  const overall = all.map(cell);
  const grid = all.map((_, i) => all.map((__, j) => (i === j ? null : cell())));
  let decided = 0;
  for (const [a, b, w, l, d] of raw.pairs) {
    decided += w;
    if (a === b) continue; // true mirror
    const ga = idx.get(a) ?? O, gb = idx.get(b) ?? O;
    add(overall[ga], w, l, d);
    if (ga !== gb) add(grid[ga][gb]!, w, l, d);
  }
  const keep = other && otherShare > 0 ? all.length : O;
  return { decks: all.slice(0, keep), overall: overall.slice(0, keep), grid: grid.slice(0, keep).map(r => r.slice(0, keep)), decided, events };
}

/** Events of `format` between `from` and `to` (inclusive) whose every round is known, oldest first. */
export const qualifyingEvents = async (format: Format | string, from: string, to: string) =>
  (await rpc<MxEvent[]>('matrix_events', { p_format: format, p_from: from, p_to: to })).filter(e => (e.players || 0) >= MIN_PLAYERS);

async function load(events: MxEvent[], top: number, other: boolean): Promise<Matrix | null> {
  if (!events.length) return null;
  const raw = await rpc<Raw>('event_matrix', { p_events: events.map(e => e.id) });
  if (!raw.pairs.length) return null;
  const names = await archetypesById(raw.field.map(f => f[0]));
  return buildMatrix(raw, names, events, top, other);
}

/** One event's matrix, or null when it doesn't qualify (incomplete rounds or a small field). */
export async function eventMatrix(ev: { id: string; format: string; date: string; players?: number | null }, top = 12): Promise<Matrix | null> {
  if ((ev.players || 0) < MIN_PLAYERS) return null;
  const evs = (await qualifyingEvents(ev.format, ev.date, ev.date)).filter(e => e.id === ev.id);
  return load(evs, top, true);
}

/** Every qualifying event in a report's window pooled into one matrix, or null when there are none. */
export async function windowMatrix(format: Format | string, from: string, to: string, top = 12, other = true): Promise<Matrix | null> {
  return load(await qualifyingEvents(format, from, to), top, other);
}

const SOURCE: Record<string, string> = { melee: 'melee.gg', topdeck: 'TopDeck.gg', mtgo: 'MTGO' };
/** "Results: melee.gg, TopDeck.gg" for the events in a matrix. */
export const sourceLine = (m: Matrix) => `Results: ${[...new Set(m.events.map(e => SOURCE[e.source] || e.source))].join(', ')}`;
/* Cell colour: seven flat bands keyed to the displayed percentage (the MTGDecks-style traffic light players already
   know, plus a lighter red and green either side of the neutral band, since 54% is already a real edge): deep red ≤39,
   red 40–45, light red 46–47, amber 48–52 (roughly even, no arrow), light green 53–54, dark olive 55–60, olive green 61+.
   Same colours in both themes (all dark enough for white text). Every other cell carries ▲/▼, so direction never
   depends on colour. */
export const BANDS: { max: number; fill: string; name: string }[] = [
  { max: 39, fill: '#5c0a0a', name: 'deep red' }, { max: 45, fill: '#8b1a1a', name: 'red' }, { max: 47, fill: '#b8402f', name: 'light red' },
  { max: 52, fill: '#b47419', name: 'amber' },
  { max: 54, fill: '#8a962c', name: 'light green' }, { max: 60, fill: '#4d4d12', name: 'dark olive' }, { max: 100, fill: '#696a19', name: 'olive green' },
];
export const NEUTRAL = 3; // index of the amber band
export type CellColor = { fill: string | null; dir: 'up' | 'dn' | null; band: number; lightText: boolean };
/** The colour for a win rate: band fill (null only when there is no rate), direction (null inside the neutral band), band index 0–6. */
export function cellColor(p: number | null, _theme: 'light' | 'dark' = 'dark'): CellColor {
  if (p == null) return { fill: null, dir: null, band: NEUTRAL, lightText: false };
  const shown = Math.round(p * 100), band = BANDS.findIndex(b => shown <= b.max);
  return { fill: BANDS[band].fill, dir: band > NEUTRAL ? 'up' : band < NEUTRAL ? 'dn' : null, band, lightText: true };
}
/** "54%" or "–". */
export const pctText = (p: number | null) => (p == null ? '–' : `${Math.round(p * 100)}%`);
