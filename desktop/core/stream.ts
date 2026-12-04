// What the stream overlay shows: the event the player is in (league, challenge…), the round, the game score of the
// match in progress, and their record in the event. Built from tracked matches only, so it shows nothing hidden.
import type { MatchRec } from './types.ts';

export type StreamView = {
  state: 'live' | 'between' | 'idle';
  kind: string;            // "League", "Challenge", "Preliminary"…
  event: string;           // the event's name as MTGO/Arena gives it
  format?: string;
  platform?: 'mtgo' | 'arena';
  round: number | null;    // this match's round in the event
  game: number | null;     // game in progress (live only)
  score: { w: number; l: number } | null;   // games in this match
  record: { w: number; l: number; d: number };   // matches in this event (today when there's no event)
  myDeck?: string;
  oppDeck?: string;
  opp?: string;
};

/** "League", "Challenge"… from an event's description. */
export function eventKind(event = '', platform?: string): string {
  const e = event.toLowerCase();
  const kinds: [RegExp, string][] = [
    [/showcase challenge|showcase/, 'Showcase'], [/super qualifier/, 'Super Qualifier'], [/challenge/, 'Challenge'], [/prelim/, 'Preliminary'],
    [/qualifier|rcq|last chance/, 'Qualifier'], [/league|play up to/, 'League'], [/premier draft|premierdraft/, 'Premier Draft'],
    [/quick ?draft|quickdraft/, 'Quick Draft'], [/ladder|ranked/, 'Ranked'], [/traditional|trad_/, 'Traditional'], [/draft/, 'Draft'],
    [/sealed/, 'Sealed'], [/2-man|8-man|queue/, 'Queue'], [/play$|^play\b|casual|tournament practice/, 'Casual'],
  ];
  for (const [re, k] of kinds) if (re.test(e)) return k;
  return platform === 'arena' ? 'Arena' : 'Match';
}


/**
 * The overlay's view now. `matches` is the tracked history; the newest match decides: in progress → live; finished
 * under two hours ago → between rounds; otherwise idle (today's record).
 */
export function streamView(matches: MatchRec[], now = Date.now()): StreamView {
  const sorted = [...matches].sort((a, b) => b.startedAt - a.startedAt);
  const cur = sorted[0];
  const recordOf = (ms: MatchRec[]) => ({ w: ms.filter(m => m.result === 'W').length, l: ms.filter(m => m.result === 'L').length, d: ms.filter(m => m.result === 'D').length });
  const live = !!cur && !cur.result && now - (cur.endedAt || cur.startedAt) < 3 * 3600e3;
  const recent = !!cur && !!cur.result && now - (cur.endedAt || cur.startedAt) < 2 * 3600e3;
  if (!cur || (!live && !recent)) {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    return { state: 'idle', kind: 'Today', event: '', round: null, game: null, score: null, record: recordOf(sorted.filter(m => m.startedAt >= today.getTime())) };
  }
  // The event run this match belongs to (none for ladders, casual queues, or matches with no event).
  const run = groupRuns(sorted).find(r => r.matches.includes(cur));
  const finished = (run ? run.matches : []).filter(m => m.result);
  const round = live ? finished.length + 1 : finished.length;
  // Between games (sideboarding), the next game is the one coming up.
  const last = cur.games[cur.games.length - 1];
  const game = live ? (last && last.won !== null ? cur.games.length + 1 : Math.max(1, cur.games.length)) : null;
  return {
    state: live ? 'live' : 'between', kind: eventKind(cur.event, cur.platform), event: cur.event || '', format: cur.format, platform: cur.platform,
    round: run ? round : null, game, score: { w: cur.wins, l: cur.losses },
    // Outside an event, the record is today's.
    record: run ? recordOf(finished) : recordOf(sorted.filter(m => m.result && new Date(m.startedAt).toDateString() === new Date(now).toDateString())),
    myDeck: cur.deckName || cur.myArch, oppDeck: cur.oppArch, opp: cur.opp,
  };
}

/* ---------- event runs: one entry into a league, challenge, draft… ---------- */
export type Run = { key: string; kind: string; event: string; platform: string; start: number; matches: MatchRec[] };
/** Arena's ladders and casual queues aren't events: no rounds, no record to finish. */
export const isEvent = (m: MatchRec) => !(m.platform === 'arena' && /ladder|^play$|^play_|direct_game/i.test(m.eventId || m.event || ''));
/** A run is over once it has all its matches: an MTGO league's "up to N" (5, or 3 for Limited, unless the event says),
 *  an Arena event at 3 losses or 7 wins (3 matches for best-of-three). */
function runOver(r: Run): boolean {
  const done = r.matches.filter(m => m.result);
  const w = done.filter(m => m.result === 'W').length, l = done.filter(m => m.result === 'L').length;
  if (r.platform === 'arena') return l >= 3 || w >= 7 || (/traditional|bo3/i.test(r.event) && done.length >= 3);
  if (r.kind === 'League') return r.matches.length >= +(r.event.match(/up to (\d+)/i)?.[1] || (/limited|draft|sealed/i.test(r.event) ? 3 : 5));
  return false;
}
/**
 * Matches grouped into event runs by the client's event id: an MTGO league stays one run across days (up to two
 * weeks), anything else within 18 hours; a finished run makes the next match with that event a new run. Oldest first.
 */
export function groupRuns(all: MatchRec[]): Run[] {
  const runs: Run[] = [];
  for (const m of [...all].filter(m => (m.eventId || m.event) && isEvent(m)).sort((a, b) => a.startedAt - b.startedAt)) {
    const key = `${m.platform}:${m.eventId || m.event}`;
    const kind = eventKind(m.event, m.platform);
    const span = kind === 'League' ? 14 * 864e5 : 18 * 3600e3;
    let run = runs.find(r => r.key === key && m.startedAt - r.start < span && !runOver(r));
    if (!run) { run = { key, kind, event: m.event || '', platform: m.platform, start: m.startedAt, matches: [] }; runs.push(run); }
    // A first match logged without the event's name takes it from a later one.
    if (!run.event && m.event) { run.event = m.event; run.kind = kind; }
    run.matches.push(m);
  }
  return runs;
}
