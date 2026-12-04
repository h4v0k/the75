// Win rates and breakdowns over tracked matches.
import type { GameRec, MatchRec } from './types.ts';
import { eventKind } from './stream.ts';

export type Rate = { w: number; l: number; d?: number; pct: number | null };
const rate = (w: number, l: number, d = 0): Rate => ({ w, l, d, pct: w + l ? w / (w + l) : null });

export type Filter = { platform?: string; format?: string; deck?: string; opp?: string; since?: number; until?: number; event?: string; kind?: string };
export function filterMatches(ms: MatchRec[], f: Filter): MatchRec[] {
  return ms.filter(m => m.result
    && (!f.platform || m.platform === f.platform)
    && (!f.format || m.format === f.format)
    && (!f.deck || (m.deckName || m.myArch || '') === f.deck)
    && (!f.opp || (m.oppArch || '') === f.opp)
    && (!f.event || (m.event || '').toLowerCase().includes(f.event.toLowerCase()))
    && (!f.kind || eventKind(m.event, m.platform) === f.kind)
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

// Games with a result. An MTGO game conceded before anyone took a turn (a drop, a disconnect at the start) isn't a
// game played, so it's left out of game win rates; the match result still counts.
const games = (ms: MatchRec[]) => ms.flatMap(m => m.games.filter(g => g.won !== null && !(m.platform === 'mtgo' && g.turns === 0)).map(g => ({ m, g })));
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

/* ---------- sessions, events, decks: the records pros track ---------- */

export type Session = { start: number; end: number; matches: MatchRec[]; record: Rate; games: Rate; decks: string[] };
/** Play sessions: finished matches with less than `gapMin` minutes between one ending and the next starting. Newest first. */
export function sessions(all: MatchRec[], gapMin = 90): Session[] {
  const ms = all.filter(m => m.result).sort((a, b) => a.startedAt - b.startedAt);
  const out: Session[] = [];
  let cur: MatchRec[] = [];
  const close = () => {
    if (!cur.length) return;
    out.push({ start: cur[0].startedAt, end: Math.max(...cur.map(m => m.endedAt || m.startedAt)), matches: cur, record: matchRate(cur), games: gameRate(games(cur)), decks: [...new Set(cur.map(m => m.deckName || m.myArch || 'Unknown'))] });
    cur = [];
  };
  for (const m of ms) {
    const last = cur[cur.length - 1];
    if (last && m.startedAt - (last.endedAt || last.startedAt) > gapMin * 60e3) close();
    cur.push(m);
  }
  close();
  return out.reverse();
}

export type EventRun = { key: string; kind: string; event: string; platform: string; format?: string; start: number; matches: MatchRec[]; record: Rate; games: Rate; decks: string[]; live: boolean };
/**
 * Events entered: matches grouped by the client's event id (an MTGO league stays one run across days; a challenge
 * is one day). Matches with no event id are left out. Newest first.
 */
export function eventRuns(all: MatchRec[]): EventRun[] {
  const ms = [...all].filter(m => m.eventId || m.event).sort((a, b) => a.startedAt - b.startedAt);
  const runs: EventRun[] = [];
  for (const m of ms) {
    const key = `${m.platform}:${m.eventId || m.event}`;
    const kind = eventKind(m.event, m.platform);
    const span = kind === 'League' ? 14 * 864e5 : 18 * 3600e3;
    let run = runs.find(r => r.key === key && m.startedAt - r.start < span);
    if (!run) { run = { key, kind, event: m.event || '', platform: m.platform, format: m.format, start: m.startedAt, matches: [], record: rate(0, 0), games: rate(0, 0), decks: [], live: false }; runs.push(run); }
    run.matches.push(m);
  }
  for (const r of runs) {
    const done = r.matches.filter(m => m.result);
    r.record = matchRate(done); r.games = gameRate(games(done)); r.live = r.matches.some(m => !m.result);
    r.decks = [...new Set(r.matches.map(m => m.deckName || m.myArch || 'Unknown'))];
    r.format = r.format || r.matches.find(m => m.format)?.format;
  }
  return runs.reverse();
}

export type Matchup = { opp: string; n: number; matches: Rate; games: Rate; onPlay: Rate; onDraw: Rate; g1: Rate; post: Rate; mull: number };
/** One deck (or all matches given) against each opposing archetype, with the splits pros look at. */
export function matchups(all: MatchRec[]): Matchup[] {
  const by = new Map<string, MatchRec[]>();
  for (const m of all.filter(x => x.result)) { const k = m.oppArch || 'Unknown'; if (!by.has(k)) by.set(k, []); by.get(k)!.push(m); }
  return [...by].map(([opp, list]) => {
    const gs = games(list);
    const kept = gs.filter(x => x.g.myHand != null);
    return { opp, n: list.length, matches: matchRate(list), games: gameRate(gs),
      onPlay: gameRate(gs.filter(x => x.g.onPlay === true)), onDraw: gameRate(gs.filter(x => x.g.onPlay === false)),
      g1: gameRate(gs.filter(x => x.g.n === 1)), post: gameRate(gs.filter(x => x.g.n > 1)),
      mull: kept.length ? kept.filter(x => (x.g.myHand ?? 7) < 7).length / kept.length : 0 };
  }).sort((a, b) => b.n - a.n || a.opp.localeCompare(b.opp));
}

/** Matches as CSV, one row per game, for spreadsheets. */
export function toCsv(all: MatchRec[]): string {
  const q = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['match_id', 'date', 'client', 'format', 'event', 'event_type', 'my_deck', 'opponent', 'opp_deck', 'match_result', 'match_score', 'game', 'on_play', 'my_hand', 'opp_hand', 'turns', 'game_result', 'how', 'sideboard_in', 'sideboard_out', 'notes'];
  const rows = [head.join(',')];
  for (const m of [...all].sort((a, b) => a.startedAt - b.startedAt)) for (const g of m.games.length ? m.games : [null]) {
    rows.push([m.id, new Date(m.startedAt).toISOString(), m.platform, m.format, m.event, eventKind(m.event, m.platform), m.deckName || m.myArch, m.opp, m.oppArch, m.result, `${m.wins}-${m.losses}`,
      g?.n, g?.onPlay == null ? '' : g.onPlay ? 'play' : 'draw', g?.myHand, g?.oppHand, g?.turns, g?.won == null ? '' : g.won ? 'W' : 'L', g?.how,
      g?.sbIn ? Object.entries(g.sbIn).map(([c, n]) => `${n} ${c}`).join('; ') : '', g?.sbOut ? Object.entries(g.sbOut).map(([c, n]) => `${n} ${c}`).join('; ') : '', m.notes].map(q).join(','));
  }
  return rows.join('\n') + '\n';
}
