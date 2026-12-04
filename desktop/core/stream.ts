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
    [/quick ?draft|quickdraft/, 'Quick Draft'], [/traditional|trad_/, 'Traditional'], [/ladder|ranked/, 'Ranked'], [/draft/, 'Draft'],
    [/sealed/, 'Sealed'], [/2-man|8-man|queue/, 'Queue'], [/play$|^play\b|casual|tournament practice/, 'Casual'],
  ];
  for (const [re, k] of kinds) if (re.test(e)) return k;
  return platform === 'arena' ? 'Arena' : 'Match';
}

const key = (m: MatchRec) => m.eventId || m.event || '';
/** Matches in the same event: same event id (or name), on MTGO leagues within two weeks, otherwise the same day. */
function sameEvent(a: MatchRec, b: MatchRec): boolean {
  if (!key(a) || key(a) !== key(b) || a.platform !== b.platform) return false;
  const span = eventKind(a.event, a.platform) === 'League' ? 14 * 864e5 : 18 * 3600e3;
  return Math.abs(a.startedAt - b.startedAt) < span;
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
  const inEvent = key(cur) ? sorted.filter(m => sameEvent(m, cur)) : [cur];
  const finished = inEvent.filter(m => m.result);
  const round = live ? finished.length + 1 : finished.length;
  // Between games (sideboarding), the next game is the one coming up.
  const last = cur.games[cur.games.length - 1];
  const game = live ? (last && last.won !== null ? cur.games.length + 1 : Math.max(1, cur.games.length)) : null;
  return {
    state: live ? 'live' : 'between', kind: eventKind(cur.event, cur.platform), event: cur.event || '', format: cur.format, platform: cur.platform,
    round: key(cur) ? round : null, game, score: { w: cur.wins, l: cur.losses }, record: recordOf(finished),
    myDeck: cur.deckName || cur.myArch, oppDeck: cur.oppArch, opp: cur.opp,
  };
}
