// MTG Arena's Player.log (Windows: %USERPROFILE%\AppData\LocalLow\Wizards Of The Coast\MTGA\Player.log; macOS:
// ~/Library/Logs/Wizards Of The Coast/MTGA/Player.log). Arena writes it only with Options → Account → "Detailed
// Logs (Plugin Support)" on. Read as it grows: drafts (bot and player drafts) and match results.
//
// Messages are a header ("==> Name {json}", "<== Name(id)" then the JSON on the next lines, "[UnityCrossThreadLogger]…")
// and JSON that may be on one line or pretty-printed over many. Arena card ids (grpIds) are Scryfall's arena_id.
import type { CardRef, DraftRec, GameEvent, GameRec, MatchRec, Pick } from './types.ts';
import { arenaBoards, arenaDeckSubmitted, arenaEvents, arenaGre, arenaLiveIds, arenaLiveMatch, arenaRoom, type ArenaLive, type NameOf } from './arena-game.ts';

type PendingPack = { pack: number; pick: number; cards: number[]; t: number };
type DraftWork = { rec: DraftRec; pending: Map<string, PendingPack> };
export type ArenaMatch = { matchId: string; eventId: string; opp: string; games: { won: boolean | null; reason: string }[]; won: boolean | null; t: number };

export type ArenaState = {
  selfId?: string;
  dateOrder?: 'md' | 'dm';        // how this log writes a/b/yyyy dates (it follows the computer's region)
  selfName?: string;
  lastTime: number;
  lastEvent?: string;            // last EventJoin name (player drafts name their event only there)
  drafts: Map<string, DraftWork>;
  matches: Map<string, ArenaMatch>;
  live: Map<string, ArenaLive>;   // games as they're played (arena-game.ts)
  // line reader state
  rest: string;
  json: { text: string; depth: number; inStr: boolean; esc: boolean; header: string } | null;
  header: string;
};

export const newArenaState = (): ArenaState => ({ lastTime: 0, drafts: new Map(), matches: new Map(), live: new Map(), rest: '', json: null, header: '' });

/** Month first (US) or day first, from this computer's region. Used until a log's own dates settle it. */
export function localeOrder(): 'md' | 'dm' {
  try { const parts = new Intl.DateTimeFormat().formatToParts(new Date(2000, 10, 22)); return parts.findIndex(p => p.type === 'day') < parts.findIndex(p => p.type === 'month') ? 'dm' : 'md'; }
  catch { return 'md'; }
}

/** "9/8/2026 8:01:16 PM", "2026/10/06 14:37:56", "22/10/2026 19:02:01" → ms (local time). `order` says whether a/b/yyyy
 *  is month/day or day/month; a part above 12 decides it anyway. */
export function arenaTime(s: string, order: 'md' | 'dm' = 'md'): number | null {
  let m = s.match(/(\d{1,2})[/.](\d{1,2})[/.](\d{4}) (\d{1,2}):(\d{2}):(\d{2})(?: ?([AP]M))?/i);
  if (m) {
    let h = +m[4]; const pm = m[7]?.toUpperCase() === 'PM';
    if (m[7]) { if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
    const a = +m[1], b = +m[2];
    const dayFirst = a > 12 ? true : b > 12 ? false : order === 'dm';
    return new Date(+m[3], (dayFirst ? b : a) - 1, dayFirst ? a : b, h, +m[5], +m[6]).getTime();
  }
  m = s.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return null;
}

const setOf = (event: string) => event.match(/_([A-Z0-9]{3,5})_\d{8}$/)?.[1] || event.match(/(?:Draft|Sealed)_([A-Z0-9]{3,5})(?:_|$)/)?.[1];
const ids = (xs: unknown): number[] => (Array.isArray(xs) ? xs : typeof xs === 'string' ? xs.split(',') : []).map(x => +x).filter(n => Number.isFinite(n) && n > 0);
const refs = (xs: number[]): CardRef[] => xs.map(cat => ({ name: '', cat }));
const parse = (s: unknown): any => { if (typeof s !== 'string') return s; try { return JSON.parse(s); } catch { return null; } };

function draft(st: ArenaState, id: string, event: string, kind: DraftRec['kind'], t: number): DraftWork {
  let d = st.drafts.get(id);
  if (!d) {
    d = { rec: { id: 'arena:' + id, platform: 'arena', startedAt: t, event, set: setOf(event), kind, picks: [], wins: 0, losses: 0, done: false, notes: '', updatedAt: t }, pending: new Map() };
    st.drafts.set(id, d);
  }
  if (event && !d.rec.event) { d.rec.event = event; d.rec.set = setOf(event); }
  return d;
}
function recordPick(d: DraftWork, pack: number, pick: number, picked: number[], t: number) {
  const key = `${pack}:${pick}`;
  const seen = d.pending.get(key)?.cards || [];
  const p: Pick = { pack, pick, picked: refs(picked), seen: refs(seen.length ? seen : picked), t };
  const i = d.rec.picks.findIndex(x => x.pack === pack && x.pick === pick);
  if (i >= 0) d.rec.picks[i] = p; else d.rec.picks.push(p);
  d.rec.picks.sort((a, b) => a.pack - b.pack || a.pick - b.pick);
  d.rec.updatedAt = t;
}

function onJson(st: ArenaState, header: string, obj: any) {
  const t = st.lastTime || Date.now();
  if (!obj || typeof obj !== 'object') return;
  // The game itself: engine messages, and the deck sent for games 2 and 3.
  if (obj.greToClientEvent) { arenaGre(st.live, obj, t); return; }
  const sub = obj.payload?.submitDeckResp?.deck;
  if (sub) { arenaDeckSubmitted(st.live, sub, t); return; }
  // Bot drafts (Quick Draft): requests carry the pick; responses carry the next pack. Numbers count from 0.
  if (/==> BotDraftDraftPick/.test(header)) {
    const r = parse(obj.request); const pi = r?.PickInfo;
    if (pi) recordPick(draft(st, 'bot:' + pi.EventName, pi.EventName, 'bot', t), (pi.PackNumber ?? 0) + 1, (pi.PickNumber ?? 0) + 1, ids(pi.CardIds), t);
    return;
  }
  if ((obj.CurrentModule === 'BotDraft' || obj.CurrentModule === 'DeckSelect') && obj.Payload) {
    const p = parse(obj.Payload);
    if (!p?.EventName) return;
    const d = draft(st, 'bot:' + p.EventName, p.EventName, 'bot', t);
    if (Array.isArray(p.DraftPack) && p.DraftPack.length) d.pending.set(`${(p.PackNumber ?? 0) + 1}:${(p.PickNumber ?? 0) + 1}`, { pack: p.PackNumber + 1, pick: p.PickNumber + 1, cards: ids(p.DraftPack), t });
    if (p.DraftStatus === 'Completed' || p.DraftStatus === 'Complete') { d.rec.done = true; if (Array.isArray(p.PickedCards)) d.rec.deck = refs(ids(p.PickedCards)); }
    return;
  }
  // Player drafts: Draft.Notify gives the pack; EventPlayerDraftMakePick the pick. Numbers count from 1.
  if (/Draft\.Notify/.test(header) && obj.draftId) {
    const d = draft(st, obj.draftId, st.lastEvent || '', 'human', t);
    d.pending.set(`${obj.SelfPack}:${obj.SelfPick}`, { pack: +obj.SelfPack, pick: +obj.SelfPick, cards: ids(obj.PackCards), t });
    return;
  }
  if (/==> EventPlayerDraftMakePick/.test(header)) {
    const r = parse(obj.request);
    if (r?.DraftId) recordPick(draft(st, r.DraftId, st.lastEvent || '', 'human', t), +r.Pack, +r.Pick, ids(r.GrpIds), t);
    return;
  }
  if (/==> DraftCompleteDraft/.test(header)) {
    const r = parse(obj.request);
    const d = r?.DraftId ? st.drafts.get(r.DraftId) : [...st.drafts.values()].reverse().find(x => x.rec.kind === 'human' && !x.rec.done);
    if (d) d.rec.done = true;
    return;
  }
  if (/==> EventJoin/.test(header)) {
    const r = parse(obj.request);
    if (r?.EventName) st.lastEvent = r.EventName;
    return;
  }
  // The account id, so we know which seat is ours.
  const cid = obj.authenticateResponse?.clientId ?? obj.clientId;
  if (typeof cid === 'string' && cid && !st.selfId) st.selfId = cid;
  const room = obj.matchGameRoomStateChangedEvent?.gameRoomInfo;
  if (room?.gameRoomConfig) {
    arenaRoom(st.live, room, st.selfId, t);
    const me = (room.gameRoomConfig.reservedPlayers || []).find((p: any) => p.userId === st.selfId);
    if (me?.playerName) st.selfName = me.playerName;
  }
  if (room?.finalMatchResult) {
    const players: any[] = room.gameRoomConfig?.reservedPlayers || [];
    const me = players.find(p => p.userId === st.selfId);
    if (!me) return;
    const opp = players.find(p => p !== me);
    if (me.playerName) st.selfName = me.playerName;
    const res: any[] = room.finalMatchResult.resultList || [];
    // No winning team (or a draw result) is a drawn game.
    const games = res.filter(r => r.scope === 'MatchScope_Game').map(r => ({ won: r.winningTeamId == null || /Draw/i.test(r.result || '') ? null : r.winningTeamId === me.teamId, reason: String(r.reason || '').replace('ResultReason_', '') }));
    const m = res.find(r => r.scope === 'MatchScope_Match');
    st.matches.set(room.finalMatchResult.matchId, {
      matchId: room.finalMatchResult.matchId, eventId: me.eventId || '', opp: opp?.playerName || '', games,
      won: m && m.winningTeamId != null && !/Draw/i.test(m.result || '') ? m.winningTeamId === me.teamId : null, t,
    });
  }
}

/** Feeds more of the log. Keeps any unfinished line or JSON block for the next call. */
export function feedArena(st: ArenaState, chunk: string): ArenaState {
  const text = st.rest + chunk;
  const lines = text.split('\n');
  st.rest = lines.pop() ?? '';
  for (const raw of lines) line(st, raw.replace(/\r$/, ''));
  return st;
}

function line(st: ArenaState, s: string) {
  if (st.json) { scan(st, s + '\n'); return; }
  const self = s.match(/Match to ([A-Za-z0-9]{8,}):/) || s.match(/\] ?(?:[\d/: APM]+: )?([A-Za-z0-9]{8,}) to Match:/);
  if (self && !st.selfId) st.selfId = self[1];
  // The first date that can only be read one way settles this log's order.
  if (!st.dateOrder) { const d = s.match(/(\d{1,2})[/.](\d{1,2})[/.]\d{4} \d/); if (d && (+d[1] > 12 || +d[2] > 12)) st.dateOrder = +d[1] > 12 ? 'dm' : 'md'; }
  const time = s.includes('[UnityCrossThreadLogger]') || /^\d/.test(s) ? arenaTime(s, st.dateOrder || localeOrder()) : null;
  if (time) st.lastTime = time;
  const brace = s.indexOf('{');
  if (brace < 0) { if (/^(<==|\[UnityCrossThreadLogger\](==>|<==))/.test(s) || /<== \w+\(/.test(s)) st.header = s; return; }
  const header = brace > 0 && /\S/.test(s.slice(0, brace)) ? s.slice(0, brace) : st.header;
  st.json = { text: '', depth: 0, inStr: false, esc: false, header };
  scan(st, s.slice(brace) + '\n');
}

function scan(st: ArenaState, s: string) {
  const j = st.json!;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    j.text += c;
    if (j.inStr) { if (j.esc) j.esc = false; else if (c === '\\') j.esc = true; else if (c === '"') j.inStr = false; continue; }
    if (c === '"') j.inStr = true;
    else if (c === '{') j.depth++;
    else if (c === '}' && --j.depth === 0) {
      st.json = null;
      let obj: any = null;
      try { obj = JSON.parse(j.text); } catch { /* a block we don't understand */ }
      onJson(st, j.header, obj);
      // Whatever follows on the same line is a new line of its own.
      const after = s.slice(i + 1).replace(/\n$/, '');
      if (after.trim()) line(st, after);
      return;
    }
  }
  // Something that never closes (a cut-off log): give up after 2 MB.
  if (j.text.length > 2e6) st.json = null;
}

/** The drafts read so far, with each draft's record from its event's matches. */
export function arenaDrafts(st: ArenaState): DraftRec[] {
  const matches = [...st.matches.values()];
  return [...st.drafts.values()].map(({ rec }) => {
    const mine = matches.filter(m => m.eventId && m.eventId === rec.event && m.t >= rec.startedAt);
    return { ...rec, wins: mine.filter(m => m.won === true).length, losses: mine.filter(m => m.won === false).length };
  });
}

/** The format from an Arena event name ("Traditional_Ladder", "Historic_Ladder", "PremierDraft_SOS_…"). Arena's own
 *  formats keep their names; "Play" queues can be any format, so they stay unknown. */
export function arenaFormat(event: string): string | undefined {
  const e = event.toLowerCase();
  if (/draft|sealed|cube|jumpstart/.test(e)) return 'limited';
  for (const f of ['explorer', 'historic', 'alchemy', 'timeless', 'brawl', 'pioneer', 'standard']) if (e.includes(f)) return f;
  if (/ladder|constructed_event|traditional_cons/.test(e)) return 'standard';
  return undefined;
}

/** Arena matches as tracker matches: the live model's detail (play/draw, hands, cards seen, decks, sideboarding)
 *  with the room's final result as the last word on who won. */
export function arenaMatches(st: ArenaState, now = Date.now(), nameOf: NameOf = () => undefined): MatchRec[] {
  const out = new Map<string, MatchRec>();
  for (const live of st.live.values()) if (live.games.length) out.set(live.matchId, arenaLiveMatch(live, nameOf, arenaFormat, now));
  for (const m of st.matches.values()) {
    const wins = m.games.filter(g => g.won === true).length, losses = m.games.filter(g => g.won === false).length, draws = m.games.filter(g => g.won === null).length;
    const result: MatchRec['result'] = m.won === null ? (wins > losses ? 'W' : losses > wins ? 'L' : 'D') : m.won ? 'W' : 'L';
    const how = (g: ArenaMatch['games'][number]): GameRec['how'] => g.won === null ? 'draw' : /concede/i.test(g.reason) ? (g.won ? 'opp-concede' : 'concede') : /timeout/i.test(g.reason) ? 'timeout' : undefined;
    const live = out.get(m.matchId);
    if (live) {
      out.set(m.matchId, {
        ...live, opp: live.opp || m.opp, me: live.me || st.selfName || '', wins, losses, draws, result, endedAt: live.endedAt || m.t,
        games: m.games.map((g, i) => ({ ...(live.games[i] || { n: i + 1, onPlay: null, myHand: null, oppHand: null, turns: 0, myCards: [], oppCards: [] }), won: g.won, how: how(g) })),
        event: live.event || m.eventId, eventId: live.eventId || m.eventId, format: live.format || arenaFormat(m.eventId), formatSource: live.format || arenaFormat(m.eventId) ? 'log' : undefined,
      });
      continue;
    }
    out.set(m.matchId, {
      id: 'arena:' + m.matchId, platform: 'arena', startedAt: m.t, endedAt: m.t, me: st.selfName || '', opp: m.opp,
      games: m.games.map((g, i) => ({ n: i + 1, onPlay: null, myHand: null, oppHand: null, turns: 0, won: g.won, how: how(g), myCards: [], oppCards: [] })),
      wins, losses, draws, result,
      event: m.eventId, eventId: m.eventId, format: arenaFormat(m.eventId), formatSource: arenaFormat(m.eventId) ? 'log' : undefined, tags: [], notes: '', updatedAt: now,
    } satisfies MatchRec);
  }
  return [...out.values()];
}

/** The replay of an Arena match (one list of lines per game), when its games were seen as they were played. */
export function arenaReplay(st: ArenaState, matchId: string, nameOf: NameOf): GameEvent[][] | undefined {
  const live = st.live.get(matchId.replace(/^arena:/, ''));
  return live?.games.length ? arenaEvents(live, nameOf) : undefined;
}
/** The board at each step of an Arena match's games, when they were seen as they were played. */
export function arenaBoardStates(st: ArenaState, matchId: string, nameOf: NameOf) {
  const live = st.live.get(matchId.replace(/^arena:/, ''));
  return live?.games.length ? arenaBoards(live, nameOf) : undefined;
}
/** Card ids the live games mention, to look up before naming them. */
export const arenaIds = (st: ArenaState): number[] => [...new Set([...st.live.values()].flatMap(arenaLiveIds))];
