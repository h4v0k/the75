// MTGO's per-match game logs: Match_GameLog_<match token>.dat, written next to mtgo.log under
// %LOCALAPPDATA%\Apps\2.0\Data\… while a match is played.
//
// File layout (read from real logs, little-endian): two header entries, each a 2-byte kind and a string (the match
// token twice), then one record per game message: an 8-byte .NET DateTime (ticks), one flag byte, and a string.
// Strings are .NET BinaryWriter strings: a 7-bit varint byte length, then UTF-8. Message text marks player names with
// "@P" and cards as "@[Name@:catId,objectId:@]". The text describes only public information.
import type { CardRef, EventKind, GameEvent, GameRec, MatchRec } from './types.ts';

export type RawRecord = { t: number; text: string };
export type RawGameLog = { token: string; records: RawRecord[]; players: string[]; truncated: boolean };

const TICKS_AT_EPOCH = 621355968000000000n;
const TICK_MASK = 0x3fffffffffffffffn; // the top two bits of a .NET DateTime hold its Kind

function readString(view: DataView, bytes: Uint8Array, p: number, dec: TextDecoder): [string, number] {
  let n = 0, shift = 0, b: number;
  do {
    if (p >= bytes.length) throw new RangeError('eof');
    b = view.getUint8(p++); n |= (b & 0x7f) << shift; shift += 7;
    if (shift > 28) throw new RangeError('bad length');
  } while (b & 0x80);
  if (p + n > bytes.length) throw new RangeError('eof');
  return [dec.decode(bytes.subarray(p, p + n)), p + n];
}

/** .NET ticks are wall-clock time on the player's computer; read them as local time. */
function ticksToMs(ticks: bigint): number {
  const asUtc = Number(((ticks & TICK_MASK) - TICKS_AT_EPOCH) / 10000n);
  return asUtc + new Date(asUtc).getTimezoneOffset() * 60000;
}

/** Reads a .dat file. A file still being written may end mid-record: what was read is kept and `truncated` is set. */
export function readGameLog(bytes: Uint8Array, fileName = ''): RawGameLog {
  const dec = new TextDecoder('utf-8');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0, token = '', truncated = false;
  const records: RawRecord[] = [];
  try {
    for (let i = 0; i < 2; i++) { p += 2; const [s, q] = readString(view, bytes, p, dec); p = q; if (!token) token = s; }
    while (p < bytes.length) {
      if (p + 9 > bytes.length) { truncated = true; break; }
      const ticks = view.getBigInt64(p, true); p += 9;
      const [text, q] = readString(view, bytes, p, dec); p = q;
      records.push({ t: ticksToMs(ticks), text });
    }
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    truncated = true;
  }
  if (!token) token = fileName.match(/Match_GameLog_(.+?)\.dat$/i)?.[1] || fileName;
  return { token, records, players: playersOf(records), truncated };
}

const strip = (s: string) => s.replace(/@P/g, '');
function playersOf(records: RawRecord[]): string[] {
  const names = new Set<string>();
  for (const r of records) {
    const s = strip(r.text);
    const m = s.match(/^(.+?) (?:joined the game|rolled a \d+)\.?$/);
    if (m) names.add(m[1]);
  }
  // Longest first, so "Bob Smith" wins over "Bob" when matching the start of a line.
  return [...names].sort((a, b) => b.length - a.length);
}

const CARD = /@\[(.+?)@:(\d+),(\d+):@\]/g;
/** Card markup → "[Name]", and the cards in order with their catalog and object ids. */
function cardsIn(text: string): { clean: string; cards: (CardRef & { obj: number })[] } {
  const cards: (CardRef & { obj: number })[] = [];
  const clean = strip(text).replace(CARD, (_, name: string, cat: string, obj: string) => { cards.push({ name, cat: +cat, obj: +obj }); return `[${name}]`; });
  return { clean, cards };
}

const HAND: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const handSize = (w: string) => (w in HAND ? HAND[w] : Number.isFinite(+w) ? +w : null);

function kindOf(rest: string): EventKind {
  if (/^plays \[/.test(rest)) return 'play';
  if (/^casts /.test(rest)) return 'cast';
  if (/^activates an ability/.test(rest)) return 'ability';
  if (/triggered ability/.test(rest)) return 'trigger';
  if (/^is being attacked/.test(rest)) return 'attack';
  if (/ blocks /.test(rest)) return 'block';
  if (/^draws /.test(rest)) return 'draw';
  if (/^discards /.test(rest)) return 'discard';
  if (/^reveals /.test(rest)) return 'reveal';
  if (/^mulligans /.test(rest)) return 'mulligan';
  if (/begins the game with/.test(rest)) return 'keep';
  if (/^chooses /.test(rest)) return 'choose';
  if (/(wins the game|has lost the game|has conceded|wins the match|leads the match)/.test(rest)) return 'result';
  return 'other';
}

/** Lines between games (sideboarding, leaving, the match score) that don't start a new game. */
const BETWEEN = /^(draws their next card|has left the game|leads the match|wins the match|has lost connection|has reconnected)/;

// Cards seen per side, as name → the game objects (so two Lightning Bolts count twice, one Bolt cast twice once).
type Work = GameRec & { mine: Map<string, Set<number>>; theirs: Map<string, Set<number>>; ended: boolean };
const newGame = (n: number): Work => ({ n, onPlay: null, myHand: null, oppHand: null, turns: 0, won: null, myCards: [], oppCards: [], mine: new Map(), theirs: new Map(), ended: false });
// A card that changes zones gets a new object id (a land cycled and returned with Life from the Loam is "new" each
// time), so copies are capped at four except for basic lands.
const BASIC = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest|Wastes)$/;
const counts = (m: Map<string, Set<number>>) => Object.fromEntries([...m].map(([k, v]) => [k, BASIC.test(k) ? v.size : Math.min(4, v.size)]));

/**
 * Turns a read game log into a match from `me`'s side. `me` is the player's MTGO name; when it isn't one of the two
 * players, the first player to join is assumed. Returns the replay events too, per game. `closed` (default true) says
 * the file is no longer being written: a match that stops at 1-0 then ended there (a drop or a match concession).
 */
export function toMatch(log: RawGameLog, me: string, opts: { fileName?: string; now?: number; closed?: boolean } = {}): { match: MatchRec; events: GameEvent[][] } {
  const players = log.players;
  const meName = players.find(p => p.toLowerCase() === me.trim().toLowerCase())
    || players.find(p => p.toLowerCase() === me.trim().toLowerCase().replace(/ /g, '+')) // old logs wrote spaces as +
    || joinOrder(log)[0] || players[0] || me;
  const oppName = players.find(p => p !== meName) || '';
  const who = (s: string): { side?: 'me' | 'opp'; rest: string } => {
    for (const p of players) if (s.startsWith(p + ' ') || s === p) return { side: p === meName ? 'me' : 'opp', rest: s.slice(p.length).trim() };
    return { rest: s };
  };
  const games: Work[] = [];
  const events: GameEvent[][] = [];
  let g: Work | null = null, turn = 0, active: 'me' | 'opp' | undefined;
  let matchScore: { me: number; opp: number } | null = null, sawMatchEnd = false;
  let matchConceder: 'me' | 'opp' | undefined;
  const owner = new Map<number, 'me' | 'opp'>(); // object id → controller, from who played or cast it
  const open = (t: number) => { g = newGame(games.length + 1); g.startedAt = t; games.push(g); events.push([]); turn = 0; active = undefined; owner.clear(); return g; };
  for (const r of log.records) {
    const { clean, cards } = cardsIn(r.text);
    const turnM = clean.match(/^Turn (\d+): (.+)$/);
    const { side, rest } = turnM ? { side: undefined, rest: clean } : who(clean);
    if (!turnM && !side && /^Match Tied \d+-\d+/.test(clean)) continue; // between games, no player at the start
    // A second result line for a game that already ended ("X has lost the game." then "Y wins the game.") isn't a new
    // game. A concession is never such a line (it comes before the result): after a finished game it belongs to the
    // next one, conceded before anything else was logged in it (conceding the match while sideboarding).
    if (!turnM && side && g && (g as Work).ended && /^(wins the game|has lost the game)/.test(rest)) continue;
    if (!turnM && side && BETWEEN.test(rest)) {
      const s = rest.match(/^(wins|leads) the match (\d+)-(\d+)/);
      if (s) { matchScore = side === 'me' ? { me: +s[2], opp: +s[3] } : { me: +s[3], opp: +s[2] }; if (s[1] === 'wins') sawMatchEnd = true; }
      continue;
    }
    if (!g || (g as Work).ended) { if (/^rolled a /.test(rest)) continue; open(r.t); }
    const game = g as unknown as Work;
    let kind: EventKind = 'other';
    if (turnM) {
      // Each player's turns are numbered from 1; the game turn is the count of turn markers.
      turn++; active = turnM[2] === meName ? 'me' : 'opp';
      game.turns = Math.max(game.turns, +turnM[1]);
      kind = 'turn';
    } else if (side) {
      kind = kindOf(rest);
      let m: RegExpMatchArray | null;
      if ((m = rest.match(/^chooses to (not )?play first/))) {
        const firstIsChooser = !m[1];
        game.onPlay = side === 'me' ? firstIsChooser : !firstIsChooser;
      } else if ((m = rest.match(/begins the game with (\w+) cards? in hand/))) {
        const n = handSize(m[1]);
        if (side === 'me') game.myHand = n; else game.oppHand = n;
      } else if (/^wins the game/.test(rest)) {
        game.won = side === 'me'; game.ended = true; game.endedAt = r.t;
      } else if (/^has conceded/.test(rest)) {
        // A concession ends the game by itself: conceding the match (or closing the window) writes no "wins the game"
        // or "has lost the game" after it. When one does follow, the duplicate check above skips it.
        game.how = side === 'me' ? 'concede' : 'opp-concede';
        game.won = side !== 'me'; game.ended = true; game.endedAt = r.t;
        if (/match/.test(rest)) { sawMatchEnd = true; matchConceder = side; }
      } else if (/^has lost the game/.test(rest)) {
        game.won = side !== 'me'; game.ended = true; game.endedAt = r.t;
        if (/disconnect/.test(rest)) game.how = 'disconnect'; else if (/time/.test(rest)) game.how = 'timeout';
      } else if (/^skips their draw step/.test(rest) && turn <= 1 && game.onPlay === null) {
        game.onPlay = side === 'me';
      }
      // Whose cards: the first card of a play, cast, discard or "onto the battlefield" line is the actor's; cards
      // revealed from a hand belong to whoever's hand it is.
      const seen = (s: 'me' | 'opp', c: { name: string; obj: number }) => {
        const m = s === 'me' ? game.mine : game.theirs;
        if (!m.has(c.name)) m.set(c.name, new Set());
        m.get(c.name)!.add(c.obj);
      };
      if (cards.length && /^(plays|casts|discards|cycles|puts @?\[|puts .*onto the battlefield|exiles .* with foretell|activates an ability of)/.test(rest)) {
        const c = cards[0];
        const o = owner.get(c.obj) || side;
        owner.set(c.obj, o);
        // An ability of someone else's permanent (rare) is not proof of owning the card.
        if (!(kind === 'ability' && o !== side)) seen(o, c);
      }
      if ((m = rest.match(/^reveals .*?(?:from their opening hand|:|containing)/))) {
        const after = /containing|:/.test(rest) ? rest.slice(rest.search(/containing|:/)) : rest;
        for (const c of cards) if (after.includes(`[${c.name}]`) || /opening hand/.test(rest)) { seen(side, c); owner.set(c.obj, side); }
      }
    }
    events[events.length - 1].push({ t: r.t, turn, active, actor: side, kind, text: clean, cards: cards.map(({ name, cat }) => ({ name, cat })) });
  }
  const out: GameRec[] = games.map(w => {
    const { mine, theirs, ended, ...rest } = w;
    return { ...rest, myCards: [...mine.keys()], oppCards: [...theirs.keys()], mySeen: counts(mine), oppSeen: counts(theirs) };
  });
  const wins = out.filter(x => x.won === true).length, losses = out.filter(x => x.won === false).length;
  // The log's own match line is the final word when it has one (it counts games the log may have missed).
  const final = matchScore as { me: number; opp: number } | null;
  const w = final ? Math.max(final.me, wins) : wins, l = final ? Math.max(final.opp, losses) : losses;
  const closed = opts.closed !== false;
  // A log nobody has written to for a while (`closed`: 10 minutes, longer than any sideboarding or between-game
  // timer) is a match that's over, even short of two wins: someone conceded the match or left. Conceding a game
  // alone never ends the match; only two wins, MTGO saying so, or the match going quiet does.
  const finished = w >= 2 || l >= 2 || sawMatchEnd || (closed && out.length > 0 && out.every(x => x.won !== null) && !log.truncated);
  // Left level (1-1 after a game concession, or 0-0 after a game nobody started): whoever lost the last game is the
  // one who didn't come back for the next. Three or more games level is a real draw.
  const lastLoser = [...out].reverse().find(x => x.won !== null)?.won === false ? 'me' : 'opp';
  const tieBreak = w === l && out.some(x => x.won !== null) && out.length < 3 ? (lastLoser === 'me' ? 'L' : 'W') : 'D';
  const first = log.records[0]?.t || opts.now || Date.now(), last = log.records[log.records.length - 1]?.t || first;
  const match: MatchRec = {
    id: 'mtgo:' + log.token, platform: 'mtgo', startedAt: first, endedAt: finished ? last : undefined,
    me: meName, opp: oppName, games: out, wins: w, losses: l, draws: 0,
    // Conceding the match loses it whatever the game score was.
    result: !finished ? '' : matchConceder ? (matchConceder === 'me' ? 'L' : 'W') : w > l ? 'W' : l > w ? 'L' : tieBreak,
    tags: [], notes: '', source: opts.fileName, updatedAt: opts.now || Date.now(),
  };
  return { match, events };
}

function joinOrder(log: RawGameLog): string[] {
  const out: string[] = [];
  for (const r of log.records) {
    const m = strip(r.text).match(/^(.+?) joined the game/);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/** The player name that appears in the most logs: on one computer, almost always its owner. */
export function likelyOwner(logs: RawGameLog[]): string | null {
  const n = new Map<string, number>();
  for (const l of logs) for (const p of l.players) n.set(p, (n.get(p) || 0) + 1);
  let best: string | null = null, bestN = 1;
  for (const [p, c] of n) if (c > bestN) { best = p; bestN = c; }
  return best;
}
