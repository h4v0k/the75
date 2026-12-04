// Arena games as they're played, from Player.log's game-engine messages (Detailed Logs on). Arena sends this
// computer the game state as a stream of full and partial snapshots ("GameStateMessage"): the objects (cards) in
// each zone, whose turn it is, life totals, and annotations saying what just happened (a land played, a spell cast,
// a card moved, damage dealt). We keep a small model of the game and turn the annotations into replay lines.
//
// What this computer can see is what we record: our own draws by name, the opponent's cards once they are public
// (played, cast, revealed, milled, put onto the battlefield), never their hand or library.
import type { BoardCard, BoardSide, BoardState, EventKind, GameEvent, GameRec, MatchRec } from './types.ts';

type Obj = { grpId: number; owner: number; controller: number; zone: number; root: number; attack?: string; block?: string };
/** A replay line before card names are known: `%A` is the actor, `%1`…`%3` are cards (grpIds) and `%P` a player. */
type Raw = { t: number; turn: number; active?: number; actor?: number; kind: EventKind; tpl: string; ids: number[]; target?: number; b?: number };
/** A board snapshot with card ids (named later). */
type RawCard = Omit<BoardCard, 'n'>;
type RawSide = { life: number; hand: number; handCards: number[]; library: number; gy: number[]; exile: number[]; bf: RawCard[]; mana: number };
type RawBoard = { phase: string; step: string; sides: Record<number, RawSide>; stack: { id: number; by: number; ability?: 1 }[] };
type GameW = {
  n: number; startedAt: number; endedAt?: number; turn: number; active?: number; onPlay: boolean | null;
  mull: Record<number, number>; won: boolean | null; how?: GameRec['how'];
  deck?: number[]; side?: number[];
  seen: Record<number, Map<number, Set<number>>>; // seat → grpId → distinct cards (by first instance id)
  raw: Raw[]; states: Set<number>; boards: RawBoard[];
};
export type ArenaLive = {
  matchId: string; eventId: string; t: number; tLast: number;
  mySeat: number; myTeam: number; myName: string; oppName: string; bestOf: number;
  games: GameW[]; done: boolean; won: boolean | null; pendingDeck?: { deck: number[]; side: number[] };
  objs: Map<number, Obj>; zones: Map<number, { type: string; owner?: number }>; root: Map<number, number>;
  // The full state, for the board view: what's in each zone, every object as Arena last sent it, lasting
  // annotations (counters), life, the phase, and mana paid this turn.
  zoneIds: Map<number, number[]>; full: Map<number, any>; pers: Map<number, any>; life: Record<number, number>;
  phase: string; step: string; manaTurn: Record<number, number>;
};

const det = (a: any, key: string): any => {
  const d = (a.details || []).find((x: any) => x.key === key);
  return d ? (d.valueInt32 ?? d.valueString ?? d.valueUint32 ?? [])[0] : undefined;
};
const PUBLIC = /Battlefield|Stack|Graveyard|Exile|Revealed/;

function newGame(n: number, t: number): GameW {
  return { n, startedAt: t, turn: 0, onPlay: null, mull: {}, won: null, seen: { 1: new Map(), 2: new Map() }, raw: [], states: new Set(), boards: [] };
}

/** A match starting (the room says "Playing"): who sits where. `selfId` is this account's id. */
export function arenaRoom(lives: Map<string, ArenaLive>, room: any, selfId: string | undefined, t: number) {
  const id = room?.gameRoomConfig?.matchId;
  const players: any[] = room?.gameRoomConfig?.reservedPlayers || [];
  if (!id || players.length < 2) return;
  const me = players.find(p => p.userId === selfId);
  const live = lives.get(id) || newLive(id, t);
  if (me) {
    const opp = players.find(p => p !== me);
    live.mySeat = me.systemSeatId; live.myTeam = me.teamId ?? me.systemSeatId; live.myName = me.playerName || '';
    live.oppName = opp?.playerName || ''; live.eventId = me.eventId || live.eventId;
  } else if (!live.oppName && live.mySeat) {
    // Our account id wasn't seen yet: the seat the engine talks to is ours.
    const opp = players.find(p => p.systemSeatId !== live.mySeat), mine = players.find(p => p.systemSeatId === live.mySeat);
    live.oppName = opp?.playerName || ''; live.myName = mine?.playerName || ''; live.eventId = mine?.eventId || '';
    live.myTeam = mine?.teamId ?? live.mySeat;
  }
  lives.set(id, live);
}
function newLive(matchId: string, t: number): ArenaLive {
  return { matchId, eventId: '', t, tLast: t, mySeat: 0, myTeam: 0, myName: '', oppName: '', bestOf: 1, games: [], done: false, won: null, objs: new Map(), zones: new Map(), root: new Map(), zoneIds: new Map(), full: new Map(), pers: new Map(), life: {}, phase: '', step: '', manaTurn: {} };
}

/** The deck sent for the next game (games 2 and 3, after sideboarding). */
export function arenaDeckSubmitted(lives: Map<string, ArenaLive>, deck: any, t: number) {
  const live = [...lives.values()].filter(l => !l.done).sort((a, b) => b.tLast - a.tLast)[0];
  if (!live || !Array.isArray(deck?.deckCards)) return;
  live.pendingDeck = { deck: deck.deckCards.map(Number), side: (deck.sideboardCards || []).map(Number) };
  live.tLast = t;
}

/** One batch of engine → client messages. */
export function arenaGre(lives: Map<string, ArenaLive>, ev: any, fallbackT: number) {
  const t = +ev?.timestamp > 1e12 ? +ev.timestamp : fallbackT;
  const msgs: any[] = ev?.greToClientEvent?.greToClientMessages || [];
  let deck: { deck: number[]; side: number[] } | undefined, seat = 0;
  for (const m of msgs) {
    if (m.type === 'GREMessageType_ConnectResp') {
      const d = m.connectResp?.deckMessage;
      if (d?.deckCards) deck = { deck: d.deckCards.map(Number), side: (d.sideboardCards || []).map(Number) };
      if (m.systemSeatIds?.length === 1) seat = m.systemSeatIds[0];
      continue;
    }
    const g = m.gameStateMessage;
    if (!g) continue;
    const matchId = g.gameInfo?.matchID || [...lives.values()].filter(l => !l.done).sort((a, b) => b.tLast - a.tLast)[0]?.matchId;
    if (!matchId) continue;
    const live = lives.get(matchId) || newLive(matchId, t);
    lives.set(matchId, live);
    if (!live.mySeat) live.mySeat = seat || (m.systemSeatIds?.length === 1 ? m.systemSeatIds[0] : 0);
    if (!live.myTeam) live.myTeam = live.mySeat;
    if (deck) { live.pendingDeck = deck; deck = undefined; }
    onState(live, g, t);
  }
}

function onState(live: ArenaLive, g: any, t: number) {
  const info = g.gameInfo;
  if (info?.matchWinCondition) live.bestOf = /Best2of3/.test(info.matchWinCondition) ? 3 : 1;
  const n = info?.gameNumber;
  if (n && n > live.games.length) {
    // A new game: a fresh set of objects and zones.
    while (live.games.length < n) live.games.push(newGame(live.games.length + 1, t));
    live.objs.clear(); live.zones.clear(); live.root.clear(); live.zoneIds.clear(); live.full.clear(); live.pers.clear(); live.life = {}; live.manaTurn = {}; live.phase = ''; live.step = '';
    const game = live.games[n - 1];
    if (live.pendingDeck) { game.deck = live.pendingDeck.deck; game.side = live.pendingDeck.side; live.pendingDeck = undefined; }
  }
  const game = live.games[live.games.length - 1];
  if (!game) return;
  live.tLast = t;
  if (g.gameStateId) { if (game.states.has(g.gameStateId)) return; game.states.add(g.gameStateId); }
  const push = (r: Omit<Raw, 't' | 'turn' | 'active'>) => game.raw.push({ t, turn: game.turn, active: game.active, ...r });
  const see = (o: Obj | undefined) => {
    if (!o || !o.grpId) return;
    const m = game.seen[o.owner] || (game.seen[o.owner] = new Map());
    if (!m.has(o.grpId)) m.set(o.grpId, new Set());
    m.get(o.grpId)!.add(o.root);
  };
  const rawBefore = game.raw.length;
  for (const z of g.zones || []) { live.zones.set(z.zoneId, { type: String(z.type || '').replace('ZoneType_', ''), owner: z.ownerSeatId }); live.zoneIds.set(z.zoneId, (z.objectInstanceIds || []).map(Number)); }
  for (const o of g.gameObjects || []) live.full.set(o.instanceId, o);
  for (const id of g.diffDeletedInstanceIds || []) live.full.delete(id);
  for (const a of g.persistentAnnotations || []) live.pers.set(a.id, a);
  for (const id of g.diffDeletedPersistentAnnotationIds || []) live.pers.delete(id);
  for (const p of g.players || []) if (typeof p.lifeTotal === 'number') live.life[p.systemSeatNumber] = p.lifeTotal;
  // A phase without steps (main phases) comes without one: don't keep the last phase's.
  if (g.turnInfo?.phase) { live.phase = String(g.turnInfo.phase).replace('Phase_', ''); live.step = String(g.turnInfo.step || '').replace('Step_', ''); }
  else if (g.turnInfo?.step) live.step = String(g.turnInfo.step).replace('Step_', '');
  const anns: any[] = [...(g.annotations || [])].sort((a, b) => (a.id || 0) - (b.id || 0));
  // A card changing zones gets a new id: keep its first id so it counts once.
  for (const a of anns) if ((a.type || []).includes('AnnotationType_ObjectIdChanged')) {
    const o = det(a, 'orig_id'), nw = det(a, 'new_id');
    if (o && nw) live.root.set(nw, live.root.get(o) ?? o);
  }
  for (const p of g.players || []) {
    if (typeof p.mulliganCount === 'number' && p.mulliganCount > (game.mull[p.systemSeatNumber] || 0)) {
      game.mull[p.systemSeatNumber] = p.mulliganCount;
      push({ actor: p.systemSeatNumber, kind: 'mulligan', tpl: `%A mulligans to ${7 - p.mulliganCount}.`, ids: [] });
    }
  }
  const ti = g.turnInfo;
  if (ti?.turnNumber && ti.turnNumber > game.turn) {
    game.turn = ti.turnNumber; game.active = ti.activePlayer; live.manaTurn = {};
    if (game.onPlay === null && ti.activePlayer) game.onPlay = ti.activePlayer === live.mySeat;
    game.raw.push({ t, turn: game.turn, active: game.active, actor: ti.activePlayer, kind: 'turn', tpl: `Turn ${Math.ceil(game.turn / 2)}: %A`, ids: [] });
  } else if (ti?.activePlayer) game.active = ti.activePlayer;
  for (const o of g.gameObjects || []) {
    if (o.type !== 'GameObjectType_Card' && o.type !== 'GameObjectType_Token') continue;
    const prev = live.objs.get(o.instanceId);
    const obj: Obj = { grpId: o.grpId, owner: o.ownerSeatId, controller: o.controllerSeatId ?? o.ownerSeatId, zone: o.zoneId, root: live.root.get(o.instanceId) ?? o.instanceId, attack: o.attackState, block: o.blockState };
    live.objs.set(o.instanceId, obj);
    if (o.attackState === 'AttackState_Attacking' && prev?.attack !== 'AttackState_Attacking') push({ actor: obj.controller, kind: 'attack', tpl: '%A attacks with %1.', ids: [obj.grpId] });
    if (o.blockState === 'BlockState_Blocking' && prev?.block !== 'BlockState_Blocking') push({ actor: obj.controller, kind: 'block', tpl: '%A blocks with %1.', ids: [obj.grpId] });
  }
  for (const a of anns) {
    const types: string[] = a.type || [];
    if (types.includes('AnnotationType_ZoneTransfer')) {
      const id = (a.affectedIds || [])[0], o = live.objs.get(id);
      const cat = String(det(a, 'category') || '');
      const dest = live.zones.get(det(a, 'zone_dest'))?.type || '';
      const actor = o?.controller || (a.affectorId <= 4 ? a.affectorId : undefined);
      const c = o?.grpId ? [o.grpId] : [];
      const one = (kind: EventKind, tpl: string, seen = true) => { if (c.length || !/%1/.test(tpl)) { push({ actor, kind, tpl, ids: c }); if (seen) see(o); } };
      switch (cat) {
        case 'PlayLand': one('play', '%A plays %1.'); break;
        case 'CastSpell': one('cast', '%A casts %1.'); break;
        case 'Warp': one('cast', '%A casts %1 for its warp cost.'); break;
        case 'Draw': if (o?.grpId && o.owner === live.mySeat) push({ actor, kind: 'draw', tpl: '%A draws %1.', ids: c }); else push({ actor: o?.owner || actor, kind: 'draw', tpl: '%A draws a card.', ids: [] }); break;
        case 'Discard': one('discard', '%A discards %1.'); break;
        case 'Mill': one('other', '%A mills %1.'); break;
        case 'Surveil': if (/Graveyard/.test(dest)) one('other', '%A surveils %1 into the graveyard.'); break;
        case 'Put':
          // From hand to library before the first turn: the London mulligan's card on the bottom.
          if (/Library/.test(dest) && !game.turn) { push({ actor: o?.owner, kind: 'mulligan', tpl: o?.owner === live.mySeat && c.length ? '%A puts %1 on the bottom.' : '%A puts a card on the bottom.', ids: o?.owner === live.mySeat ? c : [] }); break; }
          one('other', /Battlefield/.test(dest) ? '%1 enters the battlefield.' : `%1 is put into ${zoneName(dest)}.`, PUBLIC.test(dest)); break;
        case 'Return': one('other', `%1 returns to ${zoneName(dest)}.`, PUBLIC.test(dest)); break;
        case 'Exile': one('other', '%1 is exiled.'); break;
        case 'Destroy': one('other', '%1 is destroyed.'); break;
        case 'Sacrifice': one('other', '%A sacrifices %1.'); break;
        case 'Countered': one('other', '%1 is countered.'); break;
        case 'SBA_Damage': case 'SBA_ZeroToughness': one('other', '%1 dies.'); break;
        case 'SBA_ZeroLoyalty': one('other', '%1 is put into the graveyard (no loyalty).'); break;
        default: break; // Resolve and the rest add nothing a reader needs
      }
    } else if (types.includes('AnnotationType_ManaPaid')) {
      const src = live.full.get(a.affectorId);
      const seat = src?.controllerSeatId ?? src?.ownerSeatId;
      if (seat) live.manaTurn[seat] = (live.manaTurn[seat] || 0) + 1;
    } else if (types.includes('AnnotationType_DamageDealt')) {
      const src = live.objs.get(a.affectorId), dmg = det(a, 'damage'), to = (a.affectedIds || [])[0];
      if (!src?.grpId || !dmg) continue;
      if (to === 1 || to === 2) push({ actor: src.controller, kind: 'other', tpl: `%1 deals ${dmg} damage to %P.`, ids: [src.grpId], target: to });
      else { const tgt = live.objs.get(to); if (tgt?.grpId) push({ actor: src.controller, kind: 'other', tpl: `%1 deals ${dmg} damage to %2.`, ids: [src.grpId, tgt.grpId] }); }
    }
  }
  // Anything happened: keep the board as it now stands, for the lines this state produced.
  if (game.raw.length > rawBefore) {
    const b = game.boards.push(snapshot(live)) - 1;
    for (let i = rawBefore; i < game.raw.length; i++) game.raw[i].b = b;
  }
  if (info?.stage === 'GameStage_GameOver' && Array.isArray(info.results)) {
    const games = info.results.filter((r: any) => r.scope === 'MatchScope_Game');
    games.forEach((r: any, i: number) => {
      const w = live.games[i];
      if (!w || w.endedAt) return;
      w.won = r.winningTeamId == null || /Draw/i.test(r.result || '') ? null : r.winningTeamId === live.myTeam;
      w.how = w.won === null ? 'draw' : /Concede/i.test(r.reason || '') ? (w.won ? 'opp-concede' : 'concede') : /Timeout/i.test(r.reason || '') ? 'timeout' : undefined;
      w.endedAt = t;
      const by = w.how === 'concede' ? live.mySeat : w.how === 'opp-concede' ? 3 - live.mySeat : undefined;
      w.raw.push({ t, turn: w.turn, active: w.active, actor: by ?? (w.won ? live.mySeat : 3 - live.mySeat), kind: 'result', tpl: by ? '%A concedes the game.' : w.won === null ? 'The game is a draw.' : '%A wins the game.', ids: [] });
    });
    const match = info.results.find((r: any) => r.scope === 'MatchScope_Match');
    if (match) { live.done = true; live.won = match.winningTeamId == null ? null : match.winningTeamId === live.myTeam; }
  }
}
/** The board as it stands, by card id. */
function snapshot(live: ArenaLive): RawBoard {
  const side = (seat: number): RawSide => ({ life: live.life[seat] ?? 20, hand: 0, handCards: [], library: 0, gy: [], exile: [], bf: [], mana: live.manaTurn[seat] || 0 });
  const sides: Record<number, RawSide> = { 1: side(1), 2: side(2) };
  const counters = new Map<number, { n: number; type: number }>();
  for (const a of live.pers.values()) if ((a.type || []).includes('AnnotationType_Counter')) for (const id of a.affectedIds || []) {
    const n = det(a, 'count') || 0, type = det(a, 'counter_type') || 0;
    if (n && (type === 1 || !counters.has(id))) counters.set(id, { n, type });
  }
  const stack: RawBoard['stack'] = [];
  for (const [zid, ids] of live.zoneIds) {
    const z = live.zones.get(zid); if (!z) continue;
    for (const id of ids) {
      const o = live.full.get(id);
      const owner = o?.ownerSeatId ?? z.owner, s = sides[o?.controllerSeatId ?? owner] || sides[owner];
      switch (z.type) {
        case 'Hand': if (sides[z.owner!]) { sides[z.owner!].hand++; if (o?.grpId) sides[z.owner!].handCards.push(o.grpId); } break;
        case 'Library': if (sides[z.owner!]) sides[z.owner!].library++; break;
        case 'Graveyard': if (o?.grpId && sides[owner]) sides[owner].gy.push(o.grpId); break;
        case 'Exile': if (o?.grpId && sides[owner]) sides[owner].exile.push(o.grpId); break;
        case 'Stack': if (o) stack.push({ id: o.type === 'GameObjectType_Ability' ? o.objectSourceGrpId || o.grpId : o.grpId, by: o.controllerSeatId ?? owner, ...(o.type === 'GameObjectType_Ability' ? { ability: 1 as const } : {}) }); break;
        case 'Battlefield': {
          if (!o?.grpId || !s || (o.type !== 'GameObjectType_Card' && o.type !== 'GameObjectType_Token')) break;
          const types: string[] = o.cardTypes || [];
          const c: RawCard = { id: o.grpId, row: types.includes('CardType_Creature') ? 'c' : types.includes('CardType_Land') ? 'l' : 'o' };
          if (o.isTapped) c.t = 1;
          if (/Attacking|Declared/.test(o.attackState || '')) c.atk = 1;
          if (/Blocking/.test(o.blockState || '')) c.blk = 1;
          if (o.hasSummoningSickness && c.row === 'c') c.sick = 1;
          if (o.type === 'GameObjectType_Token') c.tok = 1;
          if (o.damage) c.dmg = o.damage;
          if (c.row === 'c' && o.power) c.pt = `${o.power.value ?? 0}/${o.toughness?.value ?? 0}`;
          if (o.loyalty?.value != null) c.loy = o.loyalty.value;
          const k = counters.get(id); if (k) { c.ctr = k.n; c.ctrType = k.type; }
          s.bf.push(c); break;
        }
      }
    }
  }
  return { phase: live.phase, step: live.step, sides, stack };
}

const zoneName = (z: string) => z === 'Hand' ? 'its owner’s hand' : z === 'Library' ? 'its owner’s library' : z ? `the ${z.toLowerCase()}` : 'another zone';

export type NameOf = (grpId: number) => string | undefined;

/** Every card id the live games mention (to look up names first). */
export const arenaLiveIds = (live: ArenaLive): number[] =>
  [...new Set(live.games.flatMap(g => [...g.raw.flatMap(r => r.ids), ...(g.deck || []), ...(g.side || []), ...Object.values(g.seen).flatMap(m => [...m.keys()]),
    ...g.boards.flatMap(b => [...b.stack.map(x => x.id), ...Object.values(b.sides).flatMap(s => [...s.handCards, ...s.gy, ...s.exile, ...s.bf.map(c => c.id)])])]))];

/** The replay lines of each game. */
export function arenaEvents(live: ArenaLive, nameOf: NameOf): GameEvent[][] {
  const who = (s?: number) => s === live.mySeat ? 'me' : s ? 'opp' : undefined;
  const pname = (s?: number) => (s === live.mySeat ? live.myName : live.oppName) || (s === live.mySeat ? 'You' : 'Opponent');
  const card = (id: number) => nameOf(id) || `card #${id}`;
  return live.games.map(g => g.raw.map(r => ({
    t: r.t, turn: r.turn, active: who(r.active), actor: who(r.actor), kind: r.kind,
    text: r.tpl.replace('%A', pname(r.actor)).replace('%P', pname(r.target)).replace(/%(\d)/g, (_, i) => `[${card(r.ids[+i - 1])}]`),
    cards: r.ids.map(id => ({ name: nameOf(id) || '', cat: id })), ...(r.b !== undefined ? { b: r.b } : {}),
  })));
}

/** Each game's boards, named, from this computer's side (`me` is the seat this computer played). */
export function arenaBoards(live: ArenaLive, nameOf: NameOf): BoardState[][] {
  const card = (id: number) => nameOf(id) || `card #${id}`;
  const pile = (ids: number[]) => ids.map(id => ({ n: card(id), id }));
  const side = (s: RawSide | undefined): BoardSide => s
    ? { life: s.life, hand: s.hand, handCards: pile(s.handCards), library: s.library, gy: pile(s.gy), exile: pile(s.exile), bf: s.bf.map(c => ({ ...c, n: card(c.id) })), mana: s.mana }
    : { life: 20, hand: 0, handCards: [], library: 0, gy: [], exile: [], bf: [], mana: 0 };
  const opp = 3 - live.mySeat;
  return live.games.map(g => g.boards.map(b => ({
    phase: b.phase, step: b.step, me: side(b.sides[live.mySeat]), opp: side(b.sides[opp]),
    stack: b.stack.map(x => ({ n: card(x.id), id: x.id, by: x.by === live.mySeat ? 'me' as const : 'opp' as const, ...(x.ability ? { ability: 1 as const } : {}) })),
  })));
}

const counts = (ids: number[], nameOf: NameOf) => {
  const out: Record<string, number> = {};
  for (const id of ids) { const n = nameOf(id); if (n) out[n] = (out[n] || 0) + 1; }
  return out;
};
const diff = (a: Record<string, number>, b: Record<string, number>) => {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(a)) { const d = v - (b[k] || 0); if (d > 0) out[k] = d; }
  return Object.keys(out).length ? out : undefined;
};

/** A live (or finished) Arena match as a tracker match: play/draw, hands, turns, cards seen, decks and sideboarding. */
export function arenaLiveMatch(live: ArenaLive, nameOf: NameOf, eventFormat: (e: string) => string | undefined, now = Date.now()): MatchRec {
  const games: GameRec[] = live.games.map(g => {
    const seen = (seat: number) => { const out: Record<string, number> = {}; for (const [id, s] of g.seen[seat] || []) { const nm = nameOf(id); if (nm) out[nm] = Math.max(out[nm] || 0, s.size); } return out; };
    const mine = seen(live.mySeat), theirs = seen(3 - live.mySeat);
    const myMull = g.mull[live.mySeat] ?? (g.turn ? 0 : undefined), oppMull = g.mull[3 - live.mySeat] ?? (g.turn ? 0 : undefined);
    return {
      n: g.n, onPlay: g.onPlay, myHand: myMull === undefined ? null : 7 - myMull, oppHand: oppMull === undefined ? null : 7 - oppMull,
      turns: Math.ceil(g.turn / 2), won: g.won, how: g.how, startedAt: g.startedAt, endedAt: g.endedAt,
      myCards: Object.keys(mine), oppCards: Object.keys(theirs), mySeen: mine, oppSeen: theirs,
    };
  });
  const first = live.games.find(g => g.deck?.length);
  const myDeck = first?.deck ? counts(first.deck, nameOf) : undefined;
  const mySide = first?.side ? counts(first.side, nameOf) : undefined;
  if (myDeck) live.games.forEach((g, i) => {
    if (i === 0 || !g.deck?.length || !games[i]) return;
    const main = counts(g.deck, nameOf);
    games[i].sbIn = diff(main, myDeck); games[i].sbOut = diff(myDeck, main);
  });
  const wins = games.filter(g => g.won === true).length, losses = games.filter(g => g.won === false).length, draws = games.filter(g => g.won === null && g.endedAt).length;
  const need = live.bestOf === 3 ? 2 : 1;
  // A match nobody has written to for 10 minutes is over (the app was closed, or Arena was, mid-match).
  const quiet = now - live.tLast > 10 * 60e3 && games.some(g => g.won !== null);
  const finished = live.done || wins >= need || losses >= need || quiet;
  const fmt = eventFormat(live.eventId);
  return {
    id: 'arena:' + live.matchId, platform: 'arena', startedAt: live.t, endedAt: finished ? live.tLast : undefined, me: live.myName, opp: live.oppName,
    games, wins, losses, draws,
    result: !finished ? '' : live.done && live.won !== null ? (live.won ? 'W' : 'L') : wins > losses ? 'W' : losses > wins ? 'L' : 'D',
    event: live.eventId || undefined, eventId: live.eventId || undefined, format: fmt, formatSource: fmt ? 'log' : undefined,
    myDeck, mySide, tags: [], notes: '', updatedAt: now,
  } as MatchRec;
}
