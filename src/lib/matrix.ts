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
/* Cell colour. Red/blue (colour-blind-safe, and red still reads as "bad"); grey only at a displayed 50%; from 51%/49%
   the colour is already bold, then deepens to ±25 points. Colour follows the ROUNDED number people read, so two cells
   showing the same percentage always get the same colour. Shared by the table (CSS vars) and the PNG. */
export const SCALE = {
  light: { up: ['#8ab8ee', '#2e6fc6', '#0b2c60'], dn: ['#f29b92', '#d4382c', '#6a0e0a'] },
  dark: { up: ['#2b64bb', '#5f9ae6', '#c6def9'], dn: ['#c23a2e', '#ea7064', '#fbc2bb'] },
} as const;
const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = (c: number[]) => { const l = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
export type CellColor = { fill: string | null; dir: 'up' | 'dn' | null; t: number; lightText: boolean };
/** The colour for a win rate: fill (null = neutral), direction, 0–1 strength, and whether text on it should be white.
 *  Three stops per side (pale → mid → deep in light mode; mid → bright → pale in dark mode) so the span is wide and
 *  the middle stays saturated. */
export function cellColor(p: number | null, theme: 'light' | 'dark'): CellColor {
  if (p == null) return { fill: null, dir: null, t: 0, lightText: false };
  const d = Math.round(p * 100) - 50;
  if (d === 0) return { fill: null, dir: null, t: 0, lightText: false };
  const dir = d > 0 ? 'up' : 'dn', t = Math.min(1, (Math.abs(d) - 1) / 24);
  const stops = SCALE[theme][dir].map(hex);
  const seg = Math.min(1, Math.floor(t * 2)), f = t * 2 - seg;
  const [a, b] = [stops[seg], stops[seg + 1]];
  const c = a.map((v, k) => Math.round(v * (1 - f) + b[k] * f));
  return { fill: `rgb(${c.join(',')})`, dir, t, lightText: lum(c) < 0.3 };
}
/** "54%" or "–". */
export const pctText = (p: number | null) => (p == null ? '–' : `${Math.round(p * 100)}%`);
