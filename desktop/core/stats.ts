// Win rates and breakdowns over tracked matches.
import type { GameRec, MatchRec } from './types.ts';

export type Rate = { w: number; l: number; d?: number; pct: number | null };
const rate = (w: number, l: number, d = 0): Rate => ({ w, l, d, pct: w + l ? w / (w + l) : null });

export type Filter = { platform?: string; format?: string; deck?: string; opp?: string; since?: number; until?: number; event?: string };
export function filterMatches(ms: MatchRec[], f: Filter): MatchRec[] {
  return ms.filter(m => m.result
    && (!f.platform || m.platform === f.platform)
    && (!f.format || m.format === f.format)
    && (!f.deck || (m.deckName || m.myArch || '') === f.deck)
    && (!f.opp || (m.oppArch || '') === f.opp)
    && (!f.event || (m.event || '').toLowerCase().includes(f.event.toLowerCase()))
    && (!f.since || m.startedAt >= f.since)
    && (!f.until || m.startedAt < f.until));
}

export type Breakdown = { key: string; matches: Rate; games: Rate; n: number };
export type Stats = {
  matches: Rate; games: Rate;
  onPlay: Rate; onDraw: Rate;            // games
  preBoard: Rate; postBoard: Rate;       // game 1 vs games 2–3
  byHand: { hand: string; games: Rate }[];
  byDeck: Breakdown[]; byOpp: Breakdown[]; byFormat: Breakdown[];
  streak: { kind: 'W' | 'L' | ''; n: number }; longestWin: number;
  days: { day: string; matches: Rate }[];
  avgTurns: number | null;
};

const games = (ms: MatchRec[]) => ms.flatMap(m => m.games.filter(g => g.won !== null).map(g => ({ m, g })));
const gameRate = (gs: { g: GameRec }[]) => rate(gs.filter(x => x.g.won === true).length, gs.filter(x => x.g.won === false).length);
const matchRate = (ms: MatchRec[]) => rate(ms.filter(m => m.result === 'W').length, ms.filter(m => m.result === 'L').length, ms.filter(m => m.result === 'D').length);

function breakdown(ms: MatchRec[], keyOf: (m: MatchRec) => string): Breakdown[] {
  const by = new Map<string, MatchRec[]>();
  for (const m of ms) { const k = keyOf(m) || 'Unknown'; if (!by.has(k)) by.set(k, []); by.get(k)!.push(m); }
  return [...by].map(([key, list]) => ({ key, n: list.length, matches: matchRate(list), games: gameRate(games(list)) })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
}
const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function stats(all: MatchRec[], days = 30, now = Date.now()): Stats {
  const ms = all.filter(m => m.result).sort((a, b) => a.startedAt - b.startedAt);
  const gs = games(ms);
  let streak: Stats['streak'] = { kind: '', n: 0 }, longestWin = 0, run = 0;
  for (const m of ms) {
    if (m.result === 'W') { run++; longestWin = Math.max(longestWin, run); } else run = 0;
    if (m.result === 'D') { streak = { kind: '', n: 0 }; continue; }
    streak = streak.kind === m.result ? { kind: streak.kind, n: streak.n + 1 } : { kind: m.result as 'W' | 'L', n: 1 };
  }
  const hands = new Map<string, { g: GameRec }[]>();
  for (const x of gs) { if (x.g.myHand == null) continue; const k = x.g.myHand >= 7 ? '7' : x.g.myHand === 6 ? '6' : '5 or fewer'; if (!hands.has(k)) hands.set(k, []); hands.get(k)!.push(x); }
  const since = now - days * 864e5;
  const dayList: Stats['days'] = [];
  for (let t = since; t <= now; t += 864e5) { const k = dayKey(t); if (!dayList.some(d => d.day === k)) dayList.push({ day: k, matches: matchRate(ms.filter(m => dayKey(m.startedAt) === k)) }); }
  const turns = gs.map(x => x.g.turns).filter(n => n > 0);
  return {
    matches: matchRate(ms), games: gameRate(gs),
    onPlay: gameRate(gs.filter(x => x.g.onPlay === true)), onDraw: gameRate(gs.filter(x => x.g.onPlay === false)),
    preBoard: gameRate(gs.filter(x => x.g.n === 1)), postBoard: gameRate(gs.filter(x => x.g.n > 1)),
    byHand: ['7', '6', '5 or fewer'].filter(k => hands.has(k)).map(k => ({ hand: k, games: gameRate(hands.get(k)!) })),
    byDeck: breakdown(ms, m => m.deckName || m.myArch || ''), byOpp: breakdown(ms, m => m.oppArch || ''), byFormat: breakdown(ms, m => m.format || ''),
    streak, longestWin, days: dayList, avgTurns: turns.length ? turns.reduce((a, b) => a + b, 0) / turns.length : null,
  };
}

/** What I brought in and took out against each opponent archetype, how often, and how those games went. */
export type SbLine = { opp: string; games: number; post: Rate; in: { card: string; n: number; avg: number }[]; out: { card: string; n: number; avg: number }[] };
export function sideboardGuide(all: MatchRec[]): SbLine[] {
  const by = new Map<string, { m: MatchRec; g: GameRec }[]>();
  for (const m of all) for (const g of m.games) if (g.n > 1 && (g.sbIn || g.sbOut)) {
    const k = m.oppArch || 'Unknown';
    if (!by.has(k)) by.set(k, []); by.get(k)!.push({ m, g });
  }
  const sum = (xs: (Record<string, number> | undefined)[]) => {
    const n = new Map<string, { n: number; q: number }>();
    for (const x of xs) for (const [c, q] of Object.entries(x || {})) { const e = n.get(c) || { n: 0, q: 0 }; e.n++; e.q += q; n.set(c, e); }
    return [...n].map(([card, e]) => ({ card, n: e.n, avg: e.q / e.n })).sort((a, b) => b.n - a.n || a.card.localeCompare(b.card));
  };
  return [...by].map(([opp, list]) => ({ opp, games: list.length, post: gameRate(list), in: sum(list.map(x => x.g.sbIn)), out: sum(list.map(x => x.g.sbOut)) }))
    .sort((a, b) => b.games - a.games);
}

export const pct = (r: Rate | null | undefined) => (r?.pct == null ? '—' : `${Math.round(r.pct * 100)}%`);
export const record = (r: Rate) => `${r.w}-${r.l}${r.d ? '-' + r.d : ''}`;
