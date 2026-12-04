// Checks for the desktop tracker's log readers and stats. Run: node --experimental-strip-types desktop/tests/core.test.ts
// The logs here are written by the tests themselves, in the clients' formats, with made-up players.
import assert from 'node:assert/strict';
import { readGameLog, toMatch, likelyOwner } from '../core/mtgo-gamelog.ts';
import { newMtgoLogState, feedMtgoLog, formatOf, mtgoTime } from '../core/mtgo-log.ts';
import { arenaBoardStates, arenaReplay, newArenaState, feedArena, arenaDrafts, arenaMatches, arenaTime, arenaFormat } from '../core/arena-log.ts';
import { enrichFromMtgoLog, mtgoDraftRec } from '../core/enrich.ts';
import { guessArchetype, colorName } from '../core/archetype.ts';
import { stats, sideboardGuide, filterMatches, sessions, eventRuns, matchups, toCsv } from '../core/stats.ts';
import { overlayView } from '../core/overlay.ts';
import { streamView, eventKind } from '../core/stream.ts';
import type { MatchRec } from '../core/types.ts';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log('ok', name); };

/** A Match_GameLog .dat: header, then [8-byte ticks, flag, 7-bit-length UTF-8 string] per line. */
function dat(token: string, lines: string[], start = new Date(2026, 0, 13, 15, 35, 0)): Uint8Array {
  const out: number[] = [];
  const str = (s: string) => { const b = new TextEncoder().encode(s); let len = b.length; do { let x = len & 0x7f; len >>= 7; if (len) x |= 0x80; out.push(x); } while (len); out.push(...b); };
  out.push(1, 0); str(token); out.push(4, 0); str(token);
  const localMs = start.getTime() - start.getTimezoneOffset() * 60000;
  lines.forEach((l, i) => {
    const ticks = BigInt(localMs + i * 1000) * 10000n + 621355968000000000n;
    const v = new DataView(new ArrayBuffer(8)); v.setBigInt64(0, ticks, true);
    out.push(...new Uint8Array(v.buffer), 0); str(l);
  });
  return new Uint8Array(out);
}
const card = (name: string, cat: number, obj: number) => `@[${name}@:${cat},${obj}:@]`;

const G = 'aaaa1111-2222-3333-4444-555566667777';
const lines = [
  '@PJohn Smith rolled a 6.', '@PRivalPlayer rolled a 2.', '@P@PJohn Smith joined the game.', '@P@PRivalPlayer joined the game.',
  '@PJohn Smith chooses to play first.', '@PJohn Smith begins the game with seven cards in hand.',
  '@PRivalPlayer mulligans to six cards.', '@PRivalPlayer puts a card on the bottom of their library and begins the game with six cards in hand.',
  '@PTurn 1: John Smith', '@PJohn Smith skips their draw step.', `@PJohn Smith plays ${card('Mountain', 1, 100)}.`, `@PJohn Smith casts ${card('Monastery Swiftspear', 2, 101)}.`,
  '@PTurn 1: RivalPlayer', '@PRivalPlayer draws a card.', `@PRivalPlayer plays ${card('Island', 3, 200)}.`, `@PRivalPlayer casts ${card('Consider', 4, 201)}.`,
  '@PTurn 2: John Smith', `@PJohn Smith casts ${card('Lightning Bolt', 5, 102)} targeting @PRivalPlayer.`, `@PJohn Smith casts ${card('Lightning Bolt', 5, 103)} targeting @PRivalPlayer.`,
  `@PRivalPlayer reveals 2 cards with ${card('Thoughtseize', 6, 104)}'s ability: ${card('Counterspell', 7, 202)}, ${card('Murktide Regent', 8, 203)}.`,
  '@PRivalPlayer has conceded from the game.', '@PJohn Smith wins the game.', '@PJohn Smith leads the match 1-0',
  '@PJohn Smith draws their next card.', '@PRivalPlayer has left the game.',
  '@P@PJohn Smith joined the game.', '@P@PRivalPlayer joined the game.', '@PRivalPlayer chooses to play first.',
  '@PRivalPlayer begins the game with seven cards in hand.', '@PJohn Smith begins the game with seven cards in hand.',
  '@PTurn 1: RivalPlayer', `@PRivalPlayer plays ${card('Island', 3, 300)}.`, '@PTurn 1: John Smith', `@PJohn Smith plays ${card('Mountain', 1, 400)}.`,
  '@PTurn 2: RivalPlayer', `@PRivalPlayer casts ${card('Murktide Regent', 8, 301)}.`, '@PJohn Smith has conceded from the game.', '@PRivalPlayer wins the game.',
  'Match Tied 1-1', '@PJohn Smith has left the game.',
  '@P@PJohn Smith joined the game.', '@P@PRivalPlayer joined the game.', '@PJohn Smith chooses to play first.',
  '@PJohn Smith begins the game with seven cards in hand.', '@PRivalPlayer begins the game with seven cards in hand.',
  '@PTurn 1: John Smith', `@PJohn Smith plays ${card('Mountain', 1, 500)}.`, '@PRivalPlayer has conceded from the game.', '@PJohn Smith wins the game.',
  '@PJohn Smith wins the match 2-1',
];

t('MTGO game log: binary records, players with spaces, three games', () => {
  const raw = readGameLog(dat(G, lines), `Match_GameLog_${G}.dat`);
  assert.equal(raw.token, G); assert.equal(raw.truncated, false);
  assert.deepEqual(raw.players.sort(), ['John Smith', 'RivalPlayer']);
  assert.equal(raw.records[0].t, new Date(2026, 0, 13, 15, 35, 0).getTime(), 'ticks read as local time');
  const { match, events } = toMatch(raw, 'john smith');
  assert.equal(match.id, 'mtgo:' + G); assert.equal(match.me, 'John Smith'); assert.equal(match.opp, 'RivalPlayer');
  assert.equal(match.result, 'W'); assert.equal(match.wins, 2); assert.equal(match.losses, 1);
  assert.equal(match.games.length, 3); assert.equal(events.length, 3);
  const [g1, g2, g3] = match.games;
  assert.equal(g1.onPlay, true); assert.equal(g1.myHand, 7); assert.equal(g1.oppHand, 6); assert.equal(g1.won, true); assert.equal(g1.how, 'opp-concede');
  assert.equal(g1.turns, 2);
  assert.deepEqual(g1.mySeen, { Mountain: 1, 'Monastery Swiftspear': 1, 'Lightning Bolt': 2 });
  assert.deepEqual(Object.keys(g1.oppSeen!).sort(), ['Consider', 'Counterspell', 'Island', 'Murktide Regent'], 'revealed cards go to the hand they came from');
  assert.equal(g2.onPlay, false); assert.equal(g2.won, false); assert.equal(g2.how, 'concede');
  assert.equal(g3.won, true);
  assert.equal(events[0].find(e => e.kind === 'turn')!.text, 'Turn 1: John Smith');
  assert.equal(events[0].filter(e => e.kind === 'turn').length, 3);
  assert.ok(events[0].some(e => e.text === 'John Smith casts [Monastery Swiftspear].' && e.cards[0].cat === 2));
});

t('MTGO game log: a file still being written', () => {
  const full = dat(G, lines.slice(0, 12));
  const raw = readGameLog(full.subarray(0, full.length - 5));
  assert.equal(raw.truncated, true);
  const { match } = toMatch(raw, 'RivalPlayer', { closed: false });
  assert.equal(match.result, ''); assert.equal(match.me, 'RivalPlayer'); assert.equal(match.games[0].onPlay, false);
});

t('MTGO game log: concede before the first turn, and who owns the computer', () => {
  const raw = readGameLog(dat('x', ['@PA rolled a 1.', '@PBee rolled a 3.', '@P@PA joined the game.', '@P@PBee joined the game.', '@PA has conceded from the game.', '@PBee wins the game.', '@PBee leads the match 1-0']));
  const live = toMatch(raw, 'Bee', { closed: false }).match;
  assert.equal(live.games.length, 1); assert.equal(live.games[0].won, true); assert.equal(live.result, '', 'one game into a live match is not a result');
  assert.equal(toMatch(raw, 'Bee').match.result, 'W', 'an old log that stops at 1-0 is a match the opponent left');
  const other = readGameLog(dat('y', ['@PBee rolled a 1.', '@PCee rolled a 2.', '@P@PBee joined the game.', '@P@PCee joined the game.']));
  assert.equal(likelyOwner([raw, other]), 'Bee');
});

const LOG = [
  '12:23:24 [INF] (SESSION|Start Session) Starting MtGO logging session.',
  '12:23:40 [INF] (Login|MtGO Login Success) Username: John Smith (6031972)',
  '12:25:47 [INF] (Leagues|HandleFlsLeagueMatchStarted) LeagueId=10397, MatchId=285746550, MatchToken="f5e3"',
  `12:25:49 [INF] (Twitch Info|Username: John Smith Deck Used in Game ID: 945500844) [{"CatalogId":1,"Quantity":20,"Annotation":"NotSet","InSideboard":false},{"CatalogId":5,"Quantity":4,"Annotation":"NotSet","InSideboard":false},{"CatalogId":9,"Quantity":2,"Annotation":"NotSet","InSideboard":true}]`,
  '12:25:49 [INF] (UI|CreateAndFlipToDuelScene) Details: League', 'EventToken=d205', 'EventId=10397', 'Description=Play up to 5 rounds with your Modern deck [a:url=https://x]Info[/a]',
  'PlayFormatCd=Modern', 'GameStructureCd= Modern', 'JoinedToGame=True', '', 'Thread: MainUI', 'Stack:    at Shiny.Play',
  `12:25:50 [INF] (Twitch Info|Game Play Status Update for Game ID: 945500844, Match ID: 285746550, Event ID: 285746550) {"Players":[{"Id":0,"Name":"John Smith","LibraryCount":53,"HandCount":7,"Life":20},{"Id":1,"Name":"RivalPlayer","LibraryCount":53,"HandCount":6,"Life":20}],"Cards":[{"Id":424,"CatalogID":3,"Zone":"Battlefield","ActualZone":"Battlefield","Owner":1,"Controller":1}]}`,
  `12:27:33 [INF] (Twitch Info|Username: John Smith Deck Used in Game ID: 945500946) [{"CatalogId":1,"Quantity":20,"InSideboard":false},{"CatalogId":5,"Quantity":2,"InSideboard":false},{"CatalogId":9,"Quantity":2,"InSideboard":false},{"CatalogId":5,"Quantity":2,"InSideboard":true}]`,
  `12:27:35 [INF] (Twitch Info|Game Play Status Update for Game ID: 945500946, Match ID: 285746550, Event ID: 285746550) {"Players":[{"Id":0,"Name":"John Smith","LibraryCount":60,"HandCount":0,"Life":20},{"Id":1,"Name":"RivalPlayer","LibraryCount":60,"HandCount":0,"Life":20}],"Cards":[]}`,
].join('\r\n') + '\r\n';
const NAMES: Record<number, string> = { 1: 'Mountain', 5: 'Lightning Bolt', 9: 'Smash to Smithereens', 3: 'Island', 70: 'Card A', 71: 'Card B', 72: 'Card C' };
const nameOf = (c: number) => NAMES[c];

t('mtgo.log: who, which event, my deck per game, the live game', () => {
  const st = newMtgoLogState(new Date(2026, 0, 13).getTime());
  for (let i = 0; i < LOG.length; i += 97) feedMtgoLog(st, LOG.slice(i, i + 97));
  assert.deepEqual(st.user, { name: 'John Smith', id: 6031972 });
  const ev = st.events.get('10397')!;
  assert.equal(ev.description, 'Play up to 5 rounds with your Modern deck Info'); assert.equal(formatOf(ev), 'modern');
  assert.equal(st.games.size, 2);
  assert.equal(st.live?.players[1].name, 'RivalPlayer');
  const { match } = toMatch(readGameLog(dat(G, lines)), 'John Smith');
  const rich = enrichFromMtgoLog(match, st, nameOf);
  assert.equal(rich.format, 'modern'); assert.equal(rich.eventId, '10397');
  assert.deepEqual(rich.myDeck, { Mountain: 20, 'Lightning Bolt': 4 }); assert.deepEqual(rich.mySide, { 'Smash to Smithereens': 2 });
  assert.deepEqual(rich.games[1].sbIn, { 'Smash to Smithereens': 2 }); assert.deepEqual(rich.games[1].sbOut, { 'Lightning Bolt': 2 });
  assert.equal(rich.games[0].sbIn, undefined);
});

t('mtgo.log: a draft, with messages missing their last brace', () => {
  const st = newMtgoLogState(Date.now());
  const pend = (pack: number, cats: number[]) => `12:12:00 [INF] (Game Management|Processing Registered Handler for FlsBoosterDraftPendingPickMessage in DraftWaitingState) Processor: DraftWaitingState Message: {"DraftToken":"dt","DraftID":1,"PendingPick":{"PackID":${pack},"CardsAvailable":[${cats}],"SelectionsPerPick":1} Receiver: X`;
  const done = (pack: number, cat: number, sec: number) => `12:12:0${sec} [INF] (Game Management|Processing Registered Handler for FlsBoosterDraftPickSucceededMessage in DraftPickingState) Processor: DraftPickingState Message: {"DraftToken":"dt","DraftID":1,"Selections":[{"CatalogID":${cat},"IsReservation":false}],"PicksMade":[{"LoginID":7,"PackID":${pack},"Selections":[{"CatalogID":${cat}}],"Time":"2026-08-22T12:12:0${sec}.0000000+01:00"}],"IsPickComplete":true} Receiver: X`;
  feedMtgoLog(st, ['12:11:00 [INF] (Login|MtGO Login Success) Username: Me (7)', pend(1, [70, 71]), done(1, 71, 1), pend(2, [72]), done(2, 72, 2), ''].join('\n'));
  const d = mtgoDraftRec(st.drafts.get('dt')!, st, nameOf);
  assert.equal(d.picks.length, 2);
  assert.deepEqual(d.picks[0].seen.map(c => c.name), ['Card A', 'Card B']); assert.equal(d.picks[0].picked[0].name, 'Card B');
  assert.equal(d.picks[1].pick, 2); assert.equal(d.picks[1].picked[0].name, 'Card C');
});

t('Arena: bot draft, player draft, match results, multi-line JSON', () => {
  const st = newArenaState();
  const log = [
    '[UnityCrossThreadLogger]9/5/2026 2:56:12 PM',
    '<== BotDraftDraftStatus(1)',
    '{"CurrentModule":"BotDraft","Payload":"{\\"Result\\":\\"Success\\",\\"EventName\\":\\"QuickDraft_SOS_20260831\\",\\"DraftStatus\\":\\"PickNext\\",\\"PackNumber\\":0,\\"PickNumber\\":0,\\"DraftPack\\":[\\"101\\",\\"102\\",\\"103\\"],\\"PickedCards\\":[]}"}',
    '[UnityCrossThreadLogger]==> BotDraftDraftPick {"id":"3","request":"{\\"EventName\\":\\"QuickDraft_SOS_20260831\\",\\"PickInfo\\":{\\"EventName\\":\\"QuickDraft_SOS_20260831\\",\\"CardIds\\":[\\"102\\"],\\"PackNumber\\":0,\\"PickNumber\\":0}}"}',
    '<== BotDraftDraftPick(4)',
    '{"CurrentModule":"DeckSelect","Payload":"{\\"EventName\\":\\"QuickDraft_SOS_20260831\\",\\"DraftStatus\\":\\"Completed\\",\\"PickedCards\\":[\\"102\\"]}"}',
    '[UnityCrossThreadLogger]==> EventJoin {"id":"5","request":"{\\"EventName\\":\\"PremierDraft_SOS_20260901\\"}"}',
    '[UnityCrossThreadLogger]Draft.Notify {"draftId":"d-1","SelfPick":1,"SelfPack":1,"PackCards":"201,202,203"}',
    '[UnityCrossThreadLogger]==> EventPlayerDraftMakePick {"id":"6","request":"{\\"DraftId\\":\\"d-1\\",\\"GrpIds\\":[203],\\"Pack\\":1,\\"Pick\\":1}"}',
    '[UnityCrossThreadLogger]9/6/2026 9:00:00 AM: Match to ABCDEFGHIJKLMNOP: AuthenticateResponse',
    '{', '  "authenticateResponse": {', '    "clientId": "ABCDEFGHIJKLMNOP"', '  }', '}',
    '{ "matchGameRoomStateChangedEvent": { "gameRoomInfo": { "gameRoomConfig": { "reservedPlayers": [',
    '  { "userId": "ABCDEFGHIJKLMNOP", "playerName": "Me#123", "teamId": 1, "eventId": "PremierDraft_SOS_20260901" },',
    '  { "userId": "OTHER", "playerName": "Them#9", "teamId": 2, "eventId": "PremierDraft_SOS_20260901" } ], "matchId": "m1" },',
    '  "stateType": "MatchGameRoomStateType_MatchCompleted", "finalMatchResult": { "matchId": "m1", "resultList": [',
    '  { "scope": "MatchScope_Game", "winningTeamId": 1, "reason": "ResultReason_Game" }, { "scope": "MatchScope_Match", "winningTeamId": 1 } ] } } } }',
    '',
  ].join('\n');
  for (let i = 0; i < log.length; i += 50) feedArena(st, log.slice(i, i + 50));
  const drafts = arenaDrafts(st);
  const bot = drafts.find(d => d.kind === 'bot')!;
  assert.equal(bot.set, 'SOS'); assert.equal(bot.done, true); assert.equal(bot.picks.length, 1);
  assert.deepEqual(bot.picks[0].seen.map(c => c.cat), [101, 102, 103]); assert.equal(bot.picks[0].picked[0].cat, 102); assert.equal(bot.picks[0].pack, 1);
  const human = drafts.find(d => d.kind === 'human')!;
  assert.equal(human.event, 'PremierDraft_SOS_20260901'); assert.equal(human.picks[0].picked[0].cat, 203);
  assert.equal(human.wins, 1, 'the draft gets its event’s match wins');
  assert.equal(st.selfId, 'ABCDEFGHIJKLMNOP');
  const [m] = arenaMatches(st);
  assert.equal(m.opp, 'Them#9'); assert.equal(m.result, 'W'); assert.equal(m.format, 'limited');
  assert.equal(arenaTime('9/8/2026 12:01:16 AM'), new Date(2026, 8, 8, 0, 1, 16).getTime());
  assert.equal(arenaTime('2026/10/06 14:37:56'), new Date(2026, 9, 6, 14, 37, 56).getTime());
});

t('opponent archetype from cards seen', () => {
  const cands = [
    { name: 'Izzet Murktide', main: [{ card: 'Murktide Regent', incl: 1 }, { card: 'Counterspell', incl: 0.9 }, { card: 'Consider', incl: 0.8 }, { card: 'Lightning Bolt', incl: 0.9 }] },
    { name: 'Mono-Blue Tron', main: [{ card: 'Counterspell', incl: 0.5 }, { card: 'Mystic Sanctuary', incl: 1 }] },
  ];
  const g = guessArchetype(['Island', 'Consider', 'Counterspell', 'Murktide Regent'], cands)!;
  assert.equal(g.name, 'Izzet Murktide'); assert.ok(g.sure > 0.5);
  assert.equal(guessArchetype(['Island', 'Counterspell'], cands), null, 'one nonbasic card is not enough');
  assert.equal(colorName('RU'), 'Izzet'); assert.equal(colorName('G'), 'Mono-Green'); assert.equal(colorName('GBR'), 'Jund'); assert.equal(colorName('WUBR'), '4-Color');
});

t('stats, sideboard guide and the overlay', () => {
  const { match: m1, events } = toMatch(readGameLog(dat(G, lines)), 'John Smith');
  const mk = (r: 'W' | 'L', i: number): MatchRec => ({ ...m1, games: m1.games.map(g => ({ ...g })), id: 'x' + i, result: r, oppArch: i % 2 ? 'Murktide' : 'Tron', startedAt: Date.now() - i * 3600e3 });
  const ms = [mk('W', 1), mk('L', 2), mk('W', 3)];
  ms[0].games[1] = { ...ms[0].games[1], sbIn: { Smash: 2 }, sbOut: { Bolt: 2 } };
  const s = stats(ms);
  assert.deepEqual([s.matches.w, s.matches.l], [2, 1]); assert.equal(s.games.w + s.games.l, 9);
  assert.equal(s.byOpp[0].key, 'Murktide'); assert.equal(s.byOpp[0].n, 2);
  assert.equal(s.streak.kind, 'W'); assert.equal(s.streak.n, 1, 'newest match last');
  assert.equal(filterMatches(ms, { opp: 'Tron' }).length, 1);
  const sb = sideboardGuide(ms);
  assert.equal(sb[0].opp, 'Murktide'); assert.deepEqual(sb[0].in[0], { card: 'Smash', n: 1, avg: 2 });
  const v = overlayView({ game: m1.games[0], events: events[0], me: 'John Smith', opp: 'RivalPlayer', deck: { 'Lightning Bolt': 4, Mountain: 20 } });
  assert.equal(v.turn, 3); assert.deepEqual(v.unseen.find(u => u.name === 'Lightning Bolt'), { name: 'Lightning Bolt', left: 2, total: 4 });
  assert.equal(v.unseenTotal, 21); assert.ok(v.oppCards.some(c => c.name === 'Murktide Regent'));
});

t('stream overlay: event, round, game score and event record', () => {
  const now = new Date(2026, 11, 3, 20, 0).getTime();
  const g = (won: boolean | null) => ({ n: 1, onPlay: true, myHand: 7, oppHand: 7, turns: 5, won, myCards: [], oppCards: [] });
  const m = (id: string, hoursAgo: number, result: MatchRec['result'], games: ReturnType<typeof g>[], extra: Partial<MatchRec> = {}): MatchRec => ({
    id, platform: 'mtgo', startedAt: now - hoursAgo * 3600e3, endedAt: result ? now - hoursAgo * 3600e3 + 1800e3 : undefined, me: 'havok', opp: 'Rival' + id,
    games, wins: games.filter(x => x.won === true).length, losses: games.filter(x => x.won === false).length, draws: 0, result,
    event: 'Modern Challenge 32', eventId: '555', format: 'modern', tags: [], notes: '', updatedAt: now, ...extra });
  const ms = [m('a', 3, 'W', [g(true), g(true)]), m('b', 2, 'L', [g(false), g(false)]), m('c', 1, 'W', [g(true), g(false), g(true)]),
    m('old', 400, 'W', [g(true)]), m('d', 0.2, '', [g(true), g(null)], { oppArch: 'Boros Energy', deckName: 'Eldrazi Ramp' })];
  const v = streamView(ms, now);
  assert.equal(v.state, 'live'); assert.equal(v.kind, 'Challenge'); assert.equal(v.round, 4); assert.equal(v.game, 2);
  assert.deepEqual(v.score, { w: 1, l: 0 }); assert.deepEqual(v.record, { w: 2, l: 1, d: 0 }); assert.equal(v.oppDeck, 'Boros Energy');
  ms[4].games[1].won = true;
  assert.equal(streamView(ms, now).game, 3, 'between games: the next one');
  const done = streamView(ms.map(x => x.id === 'd' ? { ...x, result: 'W' as const, endedAt: now - 60e3 } : x), now);
  assert.equal(done.state, 'between'); assert.equal(done.round, 4); assert.deepEqual(done.record, { w: 3, l: 1, d: 0 });
  assert.equal(streamView(ms, now + 9 * 3600e3).state, 'idle');
  assert.equal(eventKind('Play up to 5 rounds with your Modern deck'), 'League');
  assert.equal(eventKind('QuickDraft_SOS_20260831', 'arena'), 'Quick Draft');
});

t('sessions, event runs (league across days), matchups, CSV', () => {
  const H = 3600e3, d0 = new Date(2026, 11, 1, 18).getTime();
  const g = (n: number, won: boolean, onPlay: boolean, myHand = 7) => ({ n, onPlay, myHand, oppHand: 7, turns: 6, won, myCards: [], oppCards: [] });
  const m = (id: string, t: number, result: 'W' | 'L', extra: Partial<MatchRec> = {}): MatchRec => ({ id, platform: 'mtgo', startedAt: t, endedAt: t + 0.5 * H, me: 'me', opp: 'o' + id,
    games: result === 'W' ? [g(1, true, true), g(2, true, false, 6)] : [g(1, false, false), g(2, false, true)], wins: result === 'W' ? 2 : 0, losses: result === 'W' ? 0 : 2, draws: 0, result,
    event: 'Modern League', eventId: '10397', format: 'modern', deckName: 'Eldrazi Ramp', oppArch: 'Boros Energy', tags: [], notes: '', updatedAt: 0, ...extra });
  const ms = [m('a', d0, 'W'), m('b', d0 + 0.7 * H, 'L'), m('c', d0 + 1.4 * H, 'W', { oppArch: 'Izzet Murktide' }),
    m('d', d0 + 26 * H, 'W'), m('e', d0 + 26.7 * H, 'W'),
    m('f', d0 + 30 * H, 'L', { event: 'Modern Challenge 32', eventId: '555', notes: 'punted, "g2"' })];
  const ss = sessions(ms);
  assert.equal(ss.length, 3); assert.equal(ss[2].matches.length, 3); assert.deepEqual([ss[2].record.w, ss[2].record.l], [2, 1]);
  const runs = eventRuns(ms);
  assert.equal(runs.length, 2); const league = runs.find(r => r.kind === 'League')!;
  assert.equal(league.matches.length, 5, 'a league stays one run across days'); assert.deepEqual([league.record.w, league.record.l], [4, 1]);
  assert.equal(runs.find(r => r.kind === 'Challenge')!.record.l, 1);
  assert.equal(filterMatches(ms, { kind: 'Challenge' }).length, 1);
  const mu = matchups(ms.filter(x => x.deckName === 'Eldrazi Ramp'));
  const boros = mu.find(x => x.opp === 'Boros Energy')!;
  assert.equal(boros.n, 5); assert.deepEqual([boros.matches.w, boros.matches.l], [3, 2]);
  assert.deepEqual([boros.g1.w, boros.g1.l], [3, 2]); assert.deepEqual([boros.onPlay.w, boros.onPlay.l], [3, 2]); assert.equal(boros.mull, 0.3);
  const csv = toCsv(ms);
  assert.equal(csv.trim().split('\n').length, 1 + 12); assert.ok(csv.includes('"punted, ""g2"""')); assert.ok(csv.includes(',League,'));
});

t('review fixes: Match Tied, double result lines, pre-game concedes, Arena day-first dates and draws', () => {
  const tied = readGameLog(dat('t', ['@PA rolled a 1.', '@PB rolled a 3.', '@P@PA joined the game.', '@P@PB joined the game.', '@PA chooses to play first.', '@PTurn 1: A',
    '@PB has conceded from the game.', '@PA wins the game.', '@PA leads the match 1-0', '@P@PA joined the game.', '@P@PB joined the game.', '@PB chooses to play first.', '@PTurn 1: B',
    '@PA has lost the game.', '@PB wins the game.', 'Match Tied 1-1', '@PA has left the game.']));
  const tm = toMatch(tied, 'A', { closed: false }).match;
  assert.equal(tm.games.length, 2, 'no phantom game 3 from "Match Tied" or the second result line');
  assert.deepEqual(tm.games.map(g => g.won), [true, false]); assert.equal(tm.result, '');
  const pre = toMatch(readGameLog(dat('p', ['@PA rolled a 1.', '@PB rolled a 3.', '@P@PA joined the game.', '@P@PB joined the game.', '@PB has conceded from the game.', '@PA wins the game.', '@PA wins the match 1-0'])), 'A').match;
  assert.equal(pre.result, 'W');
  const s = stats([pre]); assert.equal(s.matches.w, 1); assert.equal(s.games.w + s.games.l, 0, 'a game nobody played is not a game win');
  const st = newArenaState();
  feedArena(st, '[UnityCrossThreadLogger]06/11/2026 14:00:00: Match to ABCDEFGHIJKLMNOP: x\n[UnityCrossThreadLogger]22/11/2026 14:00:00: y\n');
  assert.equal(st.dateOrder, 'dm'); assert.equal(st.lastTime, new Date(2026, 10, 22, 14).getTime());
  assert.equal(arenaTime('06/11/2026 14:00:00', 'dm'), new Date(2026, 10, 6, 14).getTime());
  assert.equal(arenaFormat('Traditional_Ladder'), 'standard'); assert.equal(arenaFormat('Historic_Ladder'), 'historic'); assert.equal(arenaFormat('Play'), undefined);
  const st2 = newArenaState(); st2.selfId = 'ME';
  feedArena(st2, '{ "matchGameRoomStateChangedEvent": { "gameRoomInfo": { "gameRoomConfig": { "reservedPlayers": [ { "userId": "ME", "playerName": "me", "teamId": 1, "eventId": "Play" }, { "userId": "X", "playerName": "x", "teamId": 2, "eventId": "Play" } ], "matchId": "d1" }, "finalMatchResult": { "matchId": "d1", "resultList": [ { "scope": "MatchScope_Game", "result": "ResultType_Draw" }, { "scope": "MatchScope_Match", "result": "ResultType_Draw" } ] } } } }\n');
  const [dm] = arenaMatches(st2); assert.equal(dm.result, 'D'); assert.equal(dm.draws, 1);
});

t('conceding mid-game ends the game and, at 0-1, the match (no result line follows)', () => {
  const head = ['@PA rolled a 1.', '@PB rolled a 3.', '@P@PA joined the game.', '@P@PB joined the game.', '@PA chooses to play first.', '@PTurn 1: A',
    '@PA has lost the game.', '@PB wins the game.', '@PB leads the match 1-0', '@P@PA joined the game.', '@P@PB joined the game.', '@PA chooses to play first.', '@PTurn 1: A', '@PTurn 1: B'];
  const m = toMatch(readGameLog(dat('c', [...head, '@PA has conceded from the game.'])), 'A', { closed: false }).match;
  assert.deepEqual(m.games.map(g => g.won), [false, false]); assert.equal(m.games[1].how, 'concede');
  assert.equal(m.result, 'L', 'a 0-2 concession is a finished match even while the file is open');
  const up = toMatch(readGameLog(dat('d', [...head.slice(0, 6), '@PB has lost the game.', '@PA wins the game.', '@PA leads the match 1-0', '@P@PA joined the game.', '@P@PB joined the game.', '@PTurn 1: A', '@PA has conceded from the match.'])), 'A', { closed: false }).match;
  assert.equal(up.result, 'L', 'conceding the match at 1-0 up still loses it');
  // Conceding during sideboarding: nothing of game 2 logged but the concession.
  const sb = toMatch(readGameLog(dat('s', [...head.slice(0, 9), '@PA has conceded from the game.'])), 'A', { closed: false }).match;
  assert.deepEqual([sb.games.length, sb.wins, sb.losses, sb.result], [2, 0, 2, 'L']);
  // Conceding a game is not conceding the match: 1-0 up, concede game 2 → 1-1 and the match goes on.
  const g2 = [...head.slice(0, 6), '@PB has lost the game.', '@PA wins the game.', '@PA leads the match 1-0', '@P@PA joined the game.', '@P@PB joined the game.', '@PTurn 1: A', '@PA has conceded from the game.'];
  const level = toMatch(readGameLog(dat('e', g2)), 'A', { closed: false }).match;
  assert.deepEqual([level.wins, level.losses, level.result], [1, 1, ''], 'still live at 1-1');
  // …and if nobody comes back for game 3 (the log goes quiet), the one who conceded last left: a loss.
  assert.equal(toMatch(readGameLog(dat('e', g2)), 'A').match.result, 'L');
  assert.equal(toMatch(readGameLog(dat('f', [...g2.slice(0, -1), '@PB has conceded from the game.'])), 'A').match.result, 'W', '1-0 up and the opponent concedes game 2: 2-0');
});

t('Arena live: play-by-play, play/draw, mulligans, cards seen, sideboarding, result', () => {
  const st = newArenaState(); st.selfId = 'ME';
  const j = (o: unknown) => JSON.stringify(o) + '\n';
  const ann = (id: number, type: string, affected: number[], details: Record<string, number | string>, affector = 0) => ({ id, type: [type], affectorId: affector, affectedIds: affected, details: Object.entries(details).map(([key, v]) => typeof v === 'number' ? { key, valueInt32: [v] } : { key, valueString: [v] }) });
  const gre = (ts: number, msgs: unknown[]) => j({ timestamp: String(ts), greToClientEvent: { greToClientMessages: msgs } });
  const gsm = (id: number, g: Record<string, unknown>) => ({ type: 'GREMessageType_GameStateMessage', systemSeatIds: [2], gameStateMessage: { gameStateId: id, ...g } });
  const zones = [{ zoneId: 28, type: 'ZoneType_Battlefield' }, { zoneId: 27, type: 'ZoneType_Stack' }, { zoneId: 31, type: 'ZoneType_Hand', ownerSeatId: 2 }, { zoneId: 32, type: 'ZoneType_Library', ownerSeatId: 2 }, { zoneId: 35, type: 'ZoneType_Hand', ownerSeatId: 1 }];
  const card = (instanceId: number, grpId: number, owner: number, zoneId: number, extra = {}) => ({ instanceId, grpId, type: 'GameObjectType_Card', ownerSeatId: owner, controllerSeatId: owner, zoneId, ...extra });
  const T0 = 1793709133068;
  let log = j({ matchGameRoomStateChangedEvent: { gameRoomInfo: { stateType: 'MatchGameRoomStateType_Playing', gameRoomConfig: { matchId: 'm1', reservedPlayers: [
    { userId: 'OPP', playerName: 'Rival', systemSeatId: 1, teamId: 1, eventId: 'Traditional_Explorer_Ladder' }, { userId: 'ME', playerName: 'Me', systemSeatId: 2, teamId: 2, eventId: 'Traditional_Explorer_Ladder' }] } } } });
  log += gre(T0, [{ type: 'GREMessageType_ConnectResp', systemSeatIds: [2], connectResp: { deckMessage: { deckCards: [10, 10, 11, 12], sideboardCards: [13] } } },
    gsm(1, { gameInfo: { matchID: 'm1', gameNumber: 1, stage: 'GameStage_Start', matchWinCondition: 'MatchWinCondition_Best2of3' }, zones, players: [{ systemSeatNumber: 2, mulliganCount: 1 }] })]);
  log += gre(T0 + 1000, [gsm(2, { turnInfo: { turnNumber: 1, activePlayer: 1 }, zones: [{ zoneId: 28, type: 'ZoneType_Battlefield', objectInstanceIds: [300] }], gameObjects: [card(300, 20, 1, 28)], annotations: [ann(5, 'AnnotationType_ZoneTransfer', [300], { zone_dest: 28, category: 'PlayLand' })] })]);
  log += gre(T0 + 2000, [gsm(3, { turnInfo: { turnNumber: 2, activePlayer: 2 }, zones: [{ zoneId: 31, type: 'ZoneType_Hand', ownerSeatId: 2, objectInstanceIds: [201] }, { zoneId: 27, type: 'ZoneType_Stack', objectInstanceIds: [202] }], gameObjects: [card(201, 10, 2, 31), card(202, 11, 2, 27)],
    annotations: [ann(6, 'AnnotationType_ZoneTransfer', [201], { zone_dest: 31, category: 'Draw' }), ann(7, 'AnnotationType_ZoneTransfer', [202], { zone_dest: 27, category: 'CastSpell' })] })]);
  log += gre(T0 + 3000, [gsm(4, { zones: [{ zoneId: 27, type: 'ZoneType_Stack' }, { zoneId: 28, type: 'ZoneType_Battlefield', objectInstanceIds: [300, 203] }], gameObjects: [card(203, 11, 2, 28, { attackState: 'AttackState_Attacking' })], annotations: [ann(8, 'AnnotationType_ObjectIdChanged', [202], { orig_id: 202, new_id: 203 }), ann(9, 'AnnotationType_DamageDealt', [1], { damage: 3 }, 203)] })]);
  // The opponent's draw stays hidden; then they cast a second copy of their land's card and win.
  log += gre(T0 + 4000, [gsm(5, { turnInfo: { turnNumber: 3, activePlayer: 1 }, zones: [{ zoneId: 27, type: 'ZoneType_Stack', objectInstanceIds: [301] }], gameObjects: [card(301, 21, 1, 27)], annotations: [ann(10, 'AnnotationType_ZoneTransfer', [400], { zone_dest: 35, category: 'Draw' }), ann(11, 'AnnotationType_ZoneTransfer', [301], { zone_dest: 27, category: 'CastSpell' })] })]);
  log += gre(T0 + 5000, [gsm(6, { gameInfo: { matchID: 'm1', gameNumber: 1, stage: 'GameStage_GameOver', results: [{ scope: 'MatchScope_Game', result: 'ResultType_WinLoss', winningTeamId: 1, reason: 'ResultReason_Game' }] } })]);
  log += gre(T0 + 5000, [gsm(6, { turnInfo: { turnNumber: 9, activePlayer: 1 } })]); // a repeat of a state already seen: ignored
  log += j({ payload: { type: 'ClientMessageType_SubmitDeckResp', submitDeckResp: { deck: { deckCards: [10, 10, 11, 13], sideboardCards: [12] } } } });
  log += gre(T0 + 9000, [gsm(7, { gameInfo: { matchID: 'm1', gameNumber: 2, stage: 'GameStage_Start' }, zones }), gsm(8, { turnInfo: { turnNumber: 1, activePlayer: 2 } })]);
  feedArena(st, log);
  const NAMES: Record<number, string> = { 10: 'Island', 11: 'Brazen Borrower', 12: 'Consider', 13: 'Fatal Push', 20: 'Forest', 21: 'Llanowar Elves' };
  const nameOf = (id: number) => NAMES[id];
  const [m] = arenaMatches(st, T0 + 9500, nameOf);
  assert.equal(m.id, 'arena:m1'); assert.equal(m.opp, 'Rival'); assert.equal(m.me, 'Me'); assert.equal(m.format, 'explorer');
  assert.equal(m.result, '', 'game 2 under way'); assert.deepEqual([m.wins, m.losses], [0, 1]);
  const [g1, g2] = m.games;
  assert.equal(g1.onPlay, false); assert.equal(g1.myHand, 6); assert.equal(g1.turns, 2); assert.equal(g1.won, false);
  assert.deepEqual(g1.mySeen, { 'Brazen Borrower': 1 }, 'a card counts once through its id change');
  assert.deepEqual(g1.oppSeen, { Forest: 1, 'Llanowar Elves': 1 });
  assert.equal(g2.onPlay, true); assert.deepEqual(g2.sbIn, { 'Fatal Push': 1 }); assert.deepEqual(g2.sbOut, { Consider: 1 });
  assert.deepEqual(m.myDeck, { Island: 2, 'Brazen Borrower': 1, Consider: 1 });
  const r = arenaReplay(st, m.id, nameOf)!;
  assert.deepEqual(r[0].map(e => e.text), ['Me mulligans to 6.', 'Turn 1: Rival', 'Rival plays [Forest].', 'Turn 1: Me', 'Me draws [Island].', 'Me casts [Brazen Borrower].',
    'Me attacks with [Brazen Borrower].', '[Brazen Borrower] deals 3 damage to Rival.', 'Turn 2: Rival', 'Rival draws a card.', 'Rival casts [Llanowar Elves].', 'Rival wins the game.']);
  assert.equal(r[0][5].actor, 'me'); assert.equal(r[0][5].active, 'me'); assert.equal(r[0][10].kind, 'cast');
  // The board at each step, tournament rows: lands, other permanents, creatures.
  const boards = arenaBoardStates(st, m.id, nameOf)!;
  const at = (k: number) => boards[0][r[0][k].b!];
  assert.deepEqual(at(5).stack.map(x => [x.n, x.by]), [['Brazen Borrower', 'me']], 'a spell on the stack, by its caster');
  assert.deepEqual(at(6).me.bf.map(c => [c.n, c.row, c.atk]), [['Brazen Borrower', 'o', 1]], 'attacking'); assert.deepEqual(at(6).me.handCards.map(c => c.n), ['Island']);
  assert.deepEqual(at(2).opp.bf.map(c => [c.n, c.row]), [['Forest', 'o']]);
  // Quiet for 10 minutes mid-match: over, on the score so far.
  assert.equal(arenaMatches(st, T0 + 9000 + 11 * 60e3, nameOf)[0].result, 'L');
  // The room's final result is the last word.
  feedArena(st, j({ matchGameRoomStateChangedEvent: { gameRoomInfo: { gameRoomConfig: { matchId: 'm1', reservedPlayers: [{ userId: 'OPP', playerName: 'Rival', systemSeatId: 1, teamId: 1 }, { userId: 'ME', playerName: 'Me', systemSeatId: 2, teamId: 2, eventId: 'Traditional_Explorer_Ladder' }] },
    finalMatchResult: { matchId: 'm1', resultList: [{ scope: 'MatchScope_Game', winningTeamId: 1, reason: 'ResultReason_Game' }, { scope: 'MatchScope_Game', winningTeamId: 2, reason: 'ResultReason_Concede' }, { scope: 'MatchScope_Game', winningTeamId: 2, reason: 'ResultReason_Game' }, { scope: 'MatchScope_Match', winningTeamId: 2 }] } } } }));
  const [f] = arenaMatches(st, T0 + 10000, nameOf);
  assert.equal(f.result, 'W'); assert.deepEqual([f.wins, f.losses], [2, 1]); assert.equal(f.games[1].how, 'opp-concede'); assert.equal(f.games[0].onPlay, false, 'detail kept under the final result');
});

t('enrich: an event named by any game of the match', () => {
  const st = newMtgoLogState(new Date(2026, 0, 13).getTime());
  feedMtgoLog(st, [
    `12:25:49 [INF] (Twitch Info|Username: John Smith Deck Used in Game ID: 1) [{"CatalogId":1,"Quantity":20,"InSideboard":false}]`,
    `12:25:50 [INF] (Twitch Info|Game Play Status Update for Game ID: 1, Match ID: 77, Event ID: 77) {"Players":[{"Id":0,"Name":"John Smith"},{"Id":1,"Name":"RivalPlayer"}],"Cards":[]}`,
    `12:30:00 [INF] (Twitch Info|Username: John Smith Deck Used in Game ID: 2) [{"CatalogId":1,"Quantity":20,"InSideboard":false}]`,
    '12:30:00 [INF] (UI|CreateAndFlipToDuelScene) Details: League', 'EventId=11039', 'Description=Play up to three matches with your Draft deck', 'PlayFormatCd=HOBx3', 'GameStructureCd= HOBx3', '',
    `12:30:01 [INF] (Twitch Info|Game Play Status Update for Game ID: 2, Match ID: 77, Event ID: 77) {"Players":[{"Id":0,"Name":"John Smith"},{"Id":1,"Name":"RivalPlayer"}],"Cards":[]}`, ''].join('\n'));
  assert.equal(st.games.get('1')!.eventId, '', 'a match id is not taken as the event');
  const { match } = toMatch(readGameLog(dat(G, lines)), 'John Smith');
  const rich = enrichFromMtgoLog({ ...match, startedAt: new Date(2026, 0, 13, 12, 25).getTime() }, st, nameOf);
  assert.equal(rich.eventId, '11039'); assert.equal(rich.format, 'limited');
});

t('event runs end when complete; ladders are not events; CSV is spreadsheet-safe', () => {
  const H = 3600e3, d0 = new Date(2026, 11, 1, 18).getTime();
  const g = (won: boolean) => ({ n: 1, onPlay: true, myHand: 7, oppHand: 7, turns: 5, won, myCards: [], oppCards: [] });
  const m = (id: string, i: number, extra: Partial<MatchRec> = {}): MatchRec => ({ id, platform: 'mtgo', startedAt: d0 + i * H, endedAt: d0 + i * H + 1800e3, me: 'me', opp: '=HYPERLINK("x")',
    games: [g(true), g(true)], wins: 2, losses: 0, draws: 0, result: 'W', event: 'Play up to 5 rounds with your Modern deck', eventId: '10397', format: 'modern', tags: [], notes: '', updatedAt: 0, ...extra });
  const ms = Array.from({ length: 7 }, (_, i) => m('l' + i, i));
  const runs = eventRuns(ms);
  assert.equal(runs.length, 2, 'a sixth match is a new league'); assert.equal(runs[1].matches.length, 5); assert.equal(runs[0].matches.length, 2);
  const ladder = [m('a1', 0, { platform: 'arena', event: 'Traditional_Ladder', eventId: 'Traditional_Ladder' }), m('a2', 1, { platform: 'arena', event: 'Traditional_Ladder', eventId: 'Traditional_Ladder', result: '' })];
  assert.equal(eventRuns(ladder).length, 0);
  const sv = streamView(ladder, d0 + 1.2 * H);
  assert.equal(sv.round, null); assert.equal(sv.kind, 'Ranked'); assert.equal(sv.record.w, 1);
  const lv = streamView([...ms.slice(0, 5), m('l5', 5, { result: '', games: [g(true)], wins: 1 })], d0 + 5.2 * H);
  assert.equal(lv.round, 1, 'round 1 of the second league'); assert.deepEqual(lv.record, { w: 0, l: 0, d: 0 });
  assert.ok(toCsv([ms[0]]).includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(toCsv([{ ...ms[0], opp: "-2+3+cmd|'/C calc'!A0", notes: '-5' }]).includes(",'-2+3+cmd"), 'a formula starting with a digit is escaped too');
  assert.ok(toCsv([{ ...ms[0], notes: '-5' }]).trim().endsWith(',-5'), 'plain negative numbers are left alone');
  assert.equal(matchups([{ ...ms[0], games: ms[0].games.map(x => ({ ...x, myHand: null })) }])[0].mull, null);
});

t('mtgo.log past midnight: earlier lines keep their own day', () => {
  // Last written at 00:30 on Dec 4: a 22:00 line is Dec 3, not Dec 4.
  const st = newMtgoLogState(new Date(2026, 11, 4, 0, 30).getTime());
  feedMtgoLog(st, `22:00:00 [INF] (Twitch Info|Username: Me Deck Used in Game ID: 1) [{"CatalogId":1,"Quantity":20,"InSideboard":false}]\n00:30:00 [INF] (Twitch Info|Username: Me Deck Used in Game ID: 2) [{"CatalogId":1,"Quantity":20,"InSideboard":false}]\n`);
  assert.equal(mtgoTime(st, st.games.get('1')!.t), new Date(2026, 11, 3, 22).getTime());
  assert.equal(mtgoTime(st, st.games.get('2')!.t), new Date(2026, 11, 4, 0, 30).getTime());
});

console.log(`\n${n} desktop checks passed`);
