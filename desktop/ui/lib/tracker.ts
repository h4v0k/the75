// The tracker: watches the game clients' log files and turns them into matches, drafts and the overlay.
// Everything here only reads files. It runs every two seconds while the app is open.
import { readGameLog, toMatch, type RawGameLog } from '../../core/mtgo-gamelog.ts';
import { feedMtgoLog, newMtgoLogState, setLastWrite, type MtgoLogState } from '../../core/mtgo-log.ts';
import { arenaBoardStates, arenaDrafts, arenaIds, arenaMatches, arenaReplay, feedArena, newArenaState, type ArenaState } from '../../core/arena-log.ts';
import { countsOf, draftRecord, enrichFromMtgoLog, mtgoDraftRec } from '../../core/enrich.ts';
import { guessArchetype } from '../../core/archetype.ts';
import { overlayView, type OverlayView } from '../../core/overlay.ts';
import { streamView, type StreamView } from '../../core/stream.ts';
import type { DraftRec, GameEvent, MatchRec, BoardState } from '../../core/types.ts';
import * as fsx from './platform';
import * as store from './store';
import { arenaName, card, cardDb, isLand, loadCards, mtgoName, resolveUnknown } from './cards';
import { candidates } from './meta';
import { decks, markDeleted, markDirty, sync, account, currentAcct, goneIds, type SiteDeck } from './account';

export type Status = {
  mtgo: { root?: string; found: boolean; logs: number; imported: number; user?: string; watching?: string; error?: string; clientLog?: boolean };
  arena: { path?: string; found: boolean; detailed: boolean | null; error?: string };
  sync: { linked: boolean; user?: string; last?: number; pending: number; error?: string };
  live?: { matchId: string; opp: string; game: number; turn: number };
  ready: boolean;
};
let status: Status = { mtgo: { found: false, logs: 0, imported: 0 }, arena: { found: false, detailed: null }, sync: { linked: false, pending: 0 }, ready: false };
const listeners = new Set<() => void>();
let version = 0;
// Change notices are batched (a first import saves dozens of matches a second; pages reload their data on each).
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
const changed = () => { version++; if (!notifyTimer) notifyTimer = setTimeout(() => { notifyTimer = null; listeners.forEach(f => f()); }, 250); };
export const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const getStatus = () => status;
export const getVersion = () => version;
const setStatus = (patch: Partial<Status>) => { status = { ...status, ...patch }; changed(); };

/* ---------------- saving, keeping the player's own edits ---------------- */
const KEEP: (keyof MatchRec)[] = ['notes', 'tags'];
function sameRecord(a: unknown, b: unknown) { return JSON.stringify({ ...(a as object), updatedAt: 0 }) === JSON.stringify({ ...(b as object), updatedAt: 0 }); }

/** What a fresh read of a log can't know, kept from the stored copy: things learned earlier from mtgo.log (event,
 *  format, decks), and a format read from a log is never replaced by a guess. */
function carryOver(m: MatchRec, old: MatchRec | undefined): MatchRec {
  if (!old) return m;
  const out = { ...m };
  for (const k of ['event', 'eventId', 'myDeck', 'mySide', 'mtgoMatchId'] as const) if (out[k] === undefined && old[k] !== undefined) (out as any)[k] = old[k];
  // A format the client's log gave (or the player set) is kept; an old guess never comes back.
  if (old.format && old.formatSource !== 'guess' && (out.format === undefined || (old.formatSource === 'log' && out.formatSource !== 'log'))) { out.format = old.format; out.formatSource = old.formatSource; }
  return out;
}

export function saveMatch(next: MatchRec, events?: GameEvent[][], boards?: BoardState[][]): Promise<boolean> {
  return store.locked(async () => {
    const old = await store.get('matches', next.id);
    // Deleted by the player (here or on another computer): reading the log again doesn't bring it back.
    if (!old && (await goneIds()).includes(next.id)) return false;
    const m: MatchRec = carryOver({ ...next }, old);
    m.acct = old ? old.acct : (await currentAcct()) || undefined;
    if (old) {
      for (const k of KEEP) (m as any)[k] = old[k];
      if (old.deckUser) { m.deckId = old.deckId; m.deckName = old.deckName; m.deckUser = true; }
      if (old.oppArchUser) { m.oppArch = old.oppArch; m.oppArchUser = true; m.oppArchSure = 1; }
      if (old.formatUser) { m.format = old.format; m.formatUser = true; }
      if (old.resultUser && !m.result) { m.result = old.result; m.endedAt = old.endedAt ?? m.endedAt; m.resultUser = true; }
      m.games = m.games.map((g, i) => ({ ...g, sbIn: g.sbIn ?? old.games[i]?.sbIn, sbOut: g.sbOut ?? old.games[i]?.sbOut }));
    }
    // Replays (and Arena's boards) stay on this computer: they're never synced.
    if (events) await store.put('replays', { ...(await store.get('replays', m.id) || {}), id: m.id, games: events, ...(boards ? { boards } : {}) });
    if (old && sameRecord(old, m)) return false;
    m.updatedAt = Date.now();
    await store.put('matches', m);
    await markDirty('matches', m.id);
    changed(); scheduleStream();
    return true;
  });
}
/** A change the player made by hand (deck, archetype, notes…). */
export function editMatch(id: string, patch: Partial<MatchRec>) {
  return store.locked(async () => {
    const old = await store.get('matches', id);
    if (!old) return;
    const m = { ...old, ...patch, updatedAt: Date.now() };
    if ('oppArch' in patch) m.oppArchUser = true;
    if ('format' in patch) m.formatUser = true;
    if ('result' in patch) { m.resultUser = !!patch.result; m.endedAt = patch.result ? (m.endedAt || Date.now()) : undefined; }
    if ('deckId' in patch || 'deckName' in patch) m.deckUser = true;
    await store.put('matches', m); await markDirty('matches', id); changed(); scheduleStream();
  });
}
export function saveDraft(next: DraftRec) {
  return store.locked(async () => {
    const old = await store.get('drafts', next.id);
    if (!old && (await goneIds()).includes(next.id)) return;
    const d = { ...next, notes: old?.notes ?? next.notes, acct: old ? old.acct : (await currentAcct()) || undefined };
    if (old && sameRecord(old, d)) return;
    d.updatedAt = Date.now();
    await store.put('drafts', d); await markDirty('drafts', d.id); changed();
  });
}
export function editDraft(id: string, patch: Partial<DraftRec>) {
  return store.locked(async () => {
    const old = await store.get('drafts', id);
    if (!old) return;
    await store.put('drafts', { ...old, ...patch, updatedAt: Date.now() }); await markDirty('drafts', id); changed();
  });
}
/** Deletes here, and from the account on the next sync (and so from the player's other computers). */
export function deleteMatch(id: string) {
  return store.locked(async () => {
    const rec = await store.get('matches', id);
    await store.del('matches', id); await store.del('replays', id); await markDeleted('matches', id, rec); changed(); scheduleStream();
  });
}

/* ---------------- the stream overlay ---------------- */
let lastStream: StreamView | null = null, streamTimer: ReturnType<typeof setTimeout> | null = null;
/** Sends the stream overlay a fresh view, half a second after the last change (a live log saves every few seconds). */
function scheduleStream() {
  if (streamTimer) clearTimeout(streamTimer);
  streamTimer = setTimeout(async () => { lastStream = streamView(await store.all('matches')); await fsx.sendStream(lastStream); }, 500);
}
export const currentStream = () => lastStream;
export const toggleStream = async (on: boolean) => { await fsx.showStream(on); scheduleStream(); };

/* ---------------- naming decks ---------------- */
const nonLands = (names: string[]) => names.filter(n => !isLand(n));
/** Which of my the75 decks this was: the deck that contains the most of the cards I showed (and at least 80%). */
function matchDeck(m: MatchRec, list: SiteDeck[]): SiteDeck | null {
  const shown = nonLands([...new Set([...Object.keys(m.myDeck || {}), ...m.games.flatMap(g => g.myCards)])]);
  if (shown.length < 3) return null;
  let best: SiteDeck | null = null, bestScore = 0;
  for (const d of list) {
    if (m.format && m.format !== 'limited' && d.format !== m.format) continue;
    const names = new Set(d.cards.filter(c => c.b === 'main' || c.b === 'side').map(c => c.n.toLowerCase()));
    const hit = shown.filter(n => names.has(n.toLowerCase())).length / shown.length;
    if (hit > bestScore) { best = d; bestScore = hit; }
  }
  return bestScore >= 0.8 ? best : null;
}
/** How sure an archetype match must be before it's shown. Below this the deck stays unnamed: no name beats a wrong one. */
const ARCH_SURE = 0.6, ARCH_HITS = 3;
/**
 * Formats and deck names from facts only. The format comes from the client's own log (MTGO's event, Arena's event
 * name), the player's pick, or the the75 deck the match was played with; never from which cards happen to be legal
 * where (one banned card in a Modern game made that guess Vintage). Archetypes are named only within a known format
 * and only on a strong match with real tournament lists; otherwise left blank for the player to fill in.
 */
async function nameDecks(m: MatchRec, myDecks: SiteDeck[]): Promise<MatchRec> {
  const out = { ...m };
  const seen = (side: 'my' | 'opp') => [...new Set(m.games.flatMap(g => side === 'my' ? g.myCards : g.oppCards))];
  if (!out.formatUser && out.formatSource === 'guess') { out.format = undefined; out.formatSource = undefined; }
  if (!out.deckUser && !out.deckId) { const d = matchDeck(out, myDecks); if (d) { out.deckId = d.id; out.deckName = d.name; } }
  if (!out.format && out.deckId) { const d = myDecks.find(x => x.id === out.deckId); if (d?.format) { out.format = d.format; out.formatSource = 'deck'; } }
  const cands = out.format && out.format !== 'limited' ? await candidates(out.format) : [];
  const pick = (cards: string[]) => { const g = cands.length ? guessArchetype(cards, cands) : null; return g && g.sure >= ARCH_SURE && g.hits >= ARCH_HITS ? g : null; };
  if (!out.oppArchUser) { const g = pick(seen('opp')); out.oppArch = g?.name; out.oppArchSure = g?.sure; }
  const g = pick(Object.keys(out.myDeck || {}).length ? Object.keys(out.myDeck!) : seen('my'));
  out.myArch = g?.name;
  return out;
}

/* ---------------- MTGO ---------------- */
type MtgoFile = { path: string; size: number; mtime: number };
const mtgo = {
  root: '' as string,
  logs: new Map<string, MtgoFile>(),    // game logs we know, by path
  dirs: new Set<string>(),
  lastScan: 0, lastDirScan: 0,
  clientLog: '' as string, clientPos: 0, clientState: null as MtgoLogState | null, clientDec: new TextDecoder(),
  me: '' as string,
  pending: new Map<string, MtgoFile>(), // game logs to (re)read
  counted: new Set<string>(), names: new Map<string, number>(), waitUntil: 0, caughtUp: false, startedWaiting: Date.now(),
};

async function findMtgo(): Promise<string> {
  const s = await store.settings();
  const roots = s.mtgoDir ? [s.mtgoDir] : await fsx.mtgoRoots();
  for (const r of roots) if (await fsx.isDir(r)) return r;
  return '';
}

async function scanMtgo(full: boolean) {
  if (!mtgo.root) return;
  const now = Date.now();
  let paths: string[];
  if (full || !mtgo.dirs.size) {
    const found = await fsx.findFiles(mtgo.root, n => /^Match_GameLog_.+\.dat$/i.test(n) || n.toLowerCase() === 'mtgo.log', 9);
    paths = found;
    mtgo.dirs = new Set(found.filter(p => /\.dat$/i.test(p)).map(fsx.dirName));
    // The newest mtgo.log is this session's. It's normally in MTGO's program folder (beside the data folder searched
    // above); one found in the chosen folder itself counts too.
    const candidates = [...new Set([...found.filter(p => /mtgo\.log$/i.test(p)), ...await fsx.mtgoClientLogs(mtgo.root), ...(paths.length ? await fsx.mtgoClientLogs(paths[0]) : [])])];
    const clientLogs = (await Promise.all(candidates.map(fsx.info))).filter((x): x is fsx.FileInfo => !!x).sort((a, b) => b.mtime - a.mtime);
    if (clientLogs[0] && clientLogs[0].path !== mtgo.clientLog) {
      // The first-run wait for it counts from when it's found, not from launch.
      if (!mtgo.clientLog && !mtgo.caughtUp) mtgo.startedWaiting = Date.now();
      mtgo.clientLog = clientLogs[0].path; mtgo.clientPos = 0; mtgo.clientState = null;
    }
    mtgo.lastScan = now;
  } else {
    // Between full scans, only the folders game logs were already in (new matches land there).
    paths = (await Promise.all([...mtgo.dirs].map(fsx.listDir))).flat().filter(p => /Match_GameLog_.+\.dat$/i.test(p));
  }
  mtgo.lastDirScan = now;
  const fresh = paths.filter(p => /\.dat$/i.test(p) && !mtgo.logs.has(p));
  const infos = (await Promise.all(fresh.map(fsx.info))).filter((x): x is fsx.FileInfo => !!x);
  for (const f of infos) mtgo.logs.set(f.path, { path: f.path, size: -1, mtime: 0 });
  setStatus({ mtgo: { ...status.mtgo, root: mtgo.root, found: true, logs: mtgo.logs.size, clientLog: !!mtgo.clientLog } });
}

async function readClientLog() {
  if (!mtgo.clientLog) return;
  const f = await fsx.info(mtgo.clientLog);
  if (!f) return;
  if (!mtgo.clientState || f.size < mtgo.clientPos) { mtgo.clientState = newMtgoLogState(f.mtime || Date.now()); mtgo.clientPos = 0; mtgo.clientDec = new TextDecoder(); }
  setLastWrite(mtgo.clientState, f.mtime || Date.now());
  if (f.size === mtgo.clientPos) return;
  // A big first read goes in 8 MB steps (one per tick, so the window stays responsive).
  const to = Math.min(f.size, mtgo.clientPos + 8 * 1024 * 1024);
  const bytes = await fsx.readRange(mtgo.clientLog, mtgo.clientPos, to);
  mtgo.clientPos += bytes.length;
  // One decoder per file, streaming, so a character split between two reads isn't garbled.
  feedMtgoLog(mtgo.clientState, mtgo.clientDec.decode(bytes, { stream: true }));
  if (mtgo.clientState.user?.name && status.mtgo.user !== mtgo.clientState.user.name) setStatus({ mtgo: { ...status.mtgo, user: mtgo.clientState.user.name } });
  // Draft packs name their cards by MTGO id.
  const cats = [...mtgo.clientState.drafts.values()].flatMap(d => [...d.packs.flatMap(p => p.cats), ...d.picks.map(p => p.cat)]);
  const games = [...mtgo.clientState.games.values()].flatMap(g => (g.deck || []).map(c => c.cat));
  // Names for brand-new cards from Scryfall: a failure here is a network hiccup, not a problem with mtgo.log.
  await resolveUnknown('m', [...cats, ...games].filter(c => !mtgoName(c)), 30).catch(() => 0);
  // Drafts are saved once mtgo.log is read to the end: until then its times aren't placed yet.
  if (mtgo.clientPos < f.size) return;
  for (const d of mtgo.clientState.drafts.values()) {
    if (!d.picks.length) continue;
    const rec = mtgoDraftRec(d, mtgo.clientState, c => mtgoName(c));
    const matches = await store.all('matches');
    await saveDraft({ ...rec, ...draftRecord(rec, matches, d.eventId) });
  }
}

const CLIENT_LOG = 'Couldn’t read MTGO’s mtgo.log';
const NEED_NAME = 'Waiting to learn your MTGO name: enter it in Settings → MTGO (or open MTGO once so mtgo.log has it).';
async function myMtgoName(raws: { path: string; raw: RawGameLog }[]): Promise<string> {
  const s = await store.settings();
  if (s.mtgoName) return s.mtgoName;
  if (mtgo.clientState?.user?.name) return mtgo.clientState.user.name;
  // Otherwise whoever is in the most logs (each log counted once): on one computer, that's its owner. Only with a
  // clear majority; otherwise the player is asked.
  for (const { path, raw } of raws) {
    if (mtgo.counted.has(path)) continue;
    mtgo.counted.add(path);
    for (const p of raw.players) mtgo.names.set(p, (mtgo.names.get(p) || 0) + 1);
  }
  const [[best, n] = ['', 0], [, second] = ['', 0]] = [...mtgo.names].sort((a, b) => b[1] - a[1]);
  return n >= 3 && n >= 2 * second ? best : '';
}

async function readGameLogs(myDecks: SiteDeck[]) {
  const now = Date.now();
  // Which logs to look at: anything never read, and logs written in the last few minutes (a match in progress).
  // On the first pass, wait (up to a minute) for mtgo.log to be read through: it says who is signed in (which player
  // is "me"), and its times can only be placed once it's read to the end, so matches are matched to its events,
  // formats and decks only then — even when the name is set in Settings. Never again once caught up or given up on.
  if (!mtgo.caughtUp) {
    const cf = mtgo.clientLog ? await fsx.info(mtgo.clientLog) : null;
    const behind = !!cf && (!mtgo.clientState || mtgo.clientPos < cf.size);
    if (behind && now - mtgo.startedWaiting < 60e3) return;
    mtgo.caughtUp = true;
  }
  const known = await store.kv<Record<string, number>>('mtgo-read', {});
  const live = await store.kv<Record<string, number>>('mtgo-live', {});
  // Logs read while their match was going: once quiet for 10 minutes, read them again so a match that stopped at
  // 1-0 (a drop or a concession) is finished.
  for (const [path, mtime] of Object.entries(live)) {
    const f = mtgo.logs.get(path);
    if (!f) { if (mtgo.logs.size) delete live[path]; continue; }
    if (now - mtime > 10 * 60e3) mtgo.pending.set(path, { path, size: f.size, mtime });
  }
  const list = [...mtgo.logs.values()];
  const recent = await Promise.all(list.filter(f => f.size < 0 || now - f.mtime < 15 * 60e3).map(async f => ({ f, i: await fsx.info(f.path) })));
  for (const { f, i } of recent) {
    if (!i) { mtgo.logs.delete(f.path); mtgo.pending.delete(f.path); continue; }
    if (i.size !== f.size || i.mtime !== f.mtime) {
      mtgo.logs.set(f.path, { path: f.path, size: i.size, mtime: i.mtime });
      if (known[f.path] !== i.mtime) mtgo.pending.set(f.path, { path: f.path, size: i.size, mtime: i.mtime });
    }
  }
  if (!mtgo.pending.size || now < mtgo.waitUntil) return;
  // Newest first, 40 at a time, so a first import of years of logs doesn't freeze the app.
  const batch = [...mtgo.pending.values()].sort((a, b) => b.mtime - a.mtime).slice(0, 40);
  for (const f of batch) mtgo.pending.delete(f.path);
  const raws = await Promise.all(batch.map(async f => ({ f, raw: readGameLog(await fsx.readBytes(f.path), fsx.baseName(f.path)) })));
  // Each log counts once towards guessing who owns the computer (a live log is read again and again).
  mtgo.me = await myMtgoName(raws.map(r => ({ path: r.f.path, raw: r.raw })));
  if (!mtgo.me) {
    // Nobody to call "me" yet: don't save matches the wrong way round. They're read again once the name is known
    // (checked again in a minute, not every tick).
    for (const { f } of raws) mtgo.pending.set(f.path, f);
    mtgo.waitUntil = now + 60e3;
    if (status.mtgo.error !== NEED_NAME) setStatus({ mtgo: { ...status.mtgo, error: NEED_NAME } });
    return;
  }
  // A different "me" than last time (the name was set, or mtgo.log turned up): read everything again.
  const prevMe = await store.kv<string>('mtgo-me', '');
  if (prevMe && prevMe.toLowerCase() !== mtgo.me.toLowerCase()) { await store.setKv('mtgo-me', mtgo.me); reimportWanted = true; return; }
  if (!prevMe) await store.setKv('mtgo-me', mtgo.me);
  if (status.mtgo.error === NEED_NAME) setStatus({ mtgo: { ...status.mtgo, error: undefined } });
  for (const { f, raw } of raws) {
    if (!raw.records.length) { known[f.path] = f.mtime; continue; }
    const closed = now - f.mtime > 10 * 60e3;
    let { match, events } = toMatch(raw, mtgo.me, { fileName: fsx.baseName(f.path), closed });
    if (mtgo.clientState) match = enrichFromMtgoLog(match, mtgo.clientState, c => mtgoName(c));
    // What an earlier read learned (mtgo.log details, a format from the log) before naming decks against the format.
    match = carryOver(match, await store.get('matches', match.id));
    match = await nameDecks(match, myDecks);
    await saveMatch(match, events);
    known[f.path] = f.mtime;
    if (closed) delete live[f.path]; else live[f.path] = f.mtime;
    if (!closed) await liveOverlay(match, events, myDecks);
    else if (status.live?.matchId === match.id) {
      // Finished while nobody was writing to it (a drop at 1-0): the overlay and "Playing now" move on.
      setStatus({ live: undefined });
      if (lastView) await fsx.sendToOverlay({ ...lastView, done: true });
    }
  }
  await store.setKv('mtgo-read', known);
  await store.setKv('mtgo-live', live);
  setStatus({ mtgo: { ...status.mtgo, imported: Object.keys(known).length, watching: mtgo.root } });
}

/* ---------------- overlay ---------------- */
let lastView: OverlayView | null = null;
export const currentOverlay = () => lastView;
async function liveOverlay(m: MatchRec, events: GameEvent[][], myDecks: SiteDeck[], arenaDeck?: Record<string, number>) {
  const s = await store.settings();
  const game = m.games[m.games.length - 1];
  // My list for this game: what MTGO says I registered (with this game's sideboarding), else my the75 deck.
  let deck: Record<string, number> | undefined;
  // This match's games in mtgo.log (by MTGO's match id when known, so a rematch with the same opponent isn't mixed in).
  const g = mtgo.clientState && [...mtgo.clientState.games.values()].filter(x => m.mtgoMatchId ? x.matchId === m.mtgoMatchId : x.players.includes(m.opp)).sort((a, b) => +a.gameId - +b.gameId)[m.games.length - 1];
  if (arenaDeck) deck = arenaDeck;
  else if (g?.deck?.length) deck = countsOf(g.deck, c => mtgoName(c), false);
  else if (m.myDeck) deck = m.myDeck;
  else if (m.deckId) { const d = myDecks.find(x => x.id === m.deckId); if (d) { deck = {}; for (const c of d.cards) if (c.b === 'main') deck[c.n] = (deck[c.n] || 0) + c.q; } }
  lastView = overlayView({ game, events: events[events.length - 1] || [], me: m.me, opp: m.opp, deck, oppArch: m.oppArch });
  setStatus({ live: m.result ? undefined : { matchId: m.id, opp: m.opp, game: game?.n || 1, turn: Math.ceil(lastView.turn / 2) } });
  if (s.overlay && !m.result) { await fsx.sendToOverlay(lastView); if (!overlayShown) { overlayShown = true; await fsx.showOverlay(true); } }
  if (m.result && overlayShown) { overlayShown = false; await fsx.sendToOverlay({ ...lastView, done: true }); }
}
let overlayShown = false;
export async function toggleOverlay(on: boolean) { overlayShown = on; await fsx.showOverlay(on); if (on && lastView) await fsx.sendToOverlay(lastView); }

/* ---------------- MTG Arena ---------------- */
const arena = { path: '', pos: 0, state: newArenaState() as ArenaState, sawRequests: false, read: 0, prevDone: '', dec: new TextDecoder(), saved: new Map<string, string>() };
async function readArena() {
  const s = await store.settings();
  const dir = s.arenaDir || await fsx.arenaLogDir();
  const path = await fsx.joinPath(dir, 'Player.log');
  const f = await fsx.info(path);
  if (!f) { if (status.arena.found) setStatus({ arena: { ...status.arena, found: false } }); return; }
  // The log from Arena's previous session, once, for drafts played before the app was installed.
  const prev = await fsx.info(await fsx.joinPath(dir, 'Player-prev.log'));
  const prevKey = prev ? `${prev.size}:${prev.mtime}` : '';
  if (prev && arena.prevDone !== prevKey && (await store.kv<string>('arena-prev', '')) !== prevKey) {
    const st = newArenaState();
    feedArena(st, new TextDecoder().decode(await fsx.readBytes(prev.path)) + '\n');
    await saveArena(st);
    await store.setKv('arena-prev', prevKey);
  }
  arena.prevDone = prevKey;
  if (path !== arena.path || f.size < arena.pos) { arena.path = path; arena.pos = 0; arena.state = newArenaState(); arena.read = 0; arena.dec = new TextDecoder(); }
  if (f.size > arena.pos) {
    const to = Math.min(f.size, arena.pos + 4 * 1024 * 1024);
    const bytes = await fsx.readRange(path, arena.pos, to);
    arena.pos += bytes.length; arena.read += bytes.length;
    const text = arena.dec.decode(bytes, { stream: true });
    if (/==> |<== |greToClientEvent/.test(text)) arena.sawRequests = true;
    feedArena(arena.state, text);
    await saveArena(arena.state, true);
  }
  // Without Detailed Logs, Arena writes almost nothing we can use. With them on, request lines start as soon as it
  // signs in, so 150 KB without one means they're off (a 275 KB log with a whole match had none). If the warning
  // shows early, it clears itself the moment a request line turns up.
  const detailed = arena.sawRequests ? true : arena.read > 150_000 ? false : null;
  if (!status.arena.found || status.arena.detailed !== detailed || status.arena.path !== path) setStatus({ arena: { path, found: true, detailed } });
}
async function saveArena(st: ArenaState, live = false) {
  const drafts = arenaDrafts(st);
  const ids = drafts.flatMap(d => d.picks.flatMap(p => [...p.picked, ...p.seen].map(c => c.cat || 0)));
  await resolveUnknown('a', ids.filter(id => !arenaName(id)), 30);
  for (const d of drafts) {
    if (!d.picks.length) continue;
    const named = { ...d, picks: d.picks.map(p => ({ ...p, picked: p.picked.map(c => ({ ...c, name: arenaName(c.cat || 0) || '' })), seen: p.seen.map(c => ({ ...c, name: arenaName(c.cat || 0) || '' })) })), deck: d.deck?.map(c => ({ ...c, name: arenaName(c.cat || 0) || '' })) };
    await saveDraft(named);
  }
  // Matches, with their play-by-play when the games were seen as they were played. Names first.
  const missing = arenaIds(st).filter(id => !arenaName(id));
  if (missing.length) await resolveUnknown('a', missing, 40);
  const nameOf = (id: number) => arenaName(id) || undefined;
  for (const found of arenaMatches(st, Date.now(), nameOf)) {
    const events = arenaReplay(st, found.id, nameOf);
    const sig = `${found.result}:${found.games.map(g => g.won).join()}:${events?.reduce((n, g) => n + g.length, 0) ?? 0}:${missing.length}`;
    if (arena.saved.get(found.id) === sig) continue;
    arena.saved.set(found.id, sig);
    let m = carryOver(found, await store.get('matches', found.id));
    m = await nameDecks(m, myDecksCache);
    await saveMatch(m, events, arenaBoardStates(st, found.id, nameOf));
    if (live && !m.result && events) {
      // This game's list: game 1's, with this game's sideboarding.
      const g = m.games[m.games.length - 1];
      let deck = m.myDeck ? { ...m.myDeck } : undefined;
      if (deck && g) { for (const [k, v] of Object.entries(g.sbOut || {})) deck[k] = (deck[k] || 0) - v; for (const [k, v] of Object.entries(g.sbIn || {})) deck[k] = (deck[k] || 0) + v; for (const k of Object.keys(deck)) if (deck[k] <= 0) delete deck[k]; }
      await liveOverlay(m, events, myDecksCache, deck);
    } else if (live && m.result && status.live?.matchId === m.id) await liveOverlay(m, events || [], myDecksCache);
  }
}

/* ---------------- the loop ---------------- */
let running = false, timer: ReturnType<typeof setTimeout> | null = null, lastSync = 0, lastPull = 0, lastDecks = 0, lastCards = 0;
let myDecksCache: SiteDeck[] = [];
let renamed = false;
async function renameSaved() {
  if (await store.kv<boolean>('naming-v2', false)) return;
  for (const m of await store.all('matches')) {
    const n = await nameDecks(m, myDecksCache);
    if (n.format !== m.format || n.oppArch !== m.oppArch || n.myArch !== m.myArch || n.deckId !== m.deckId) await saveMatch(n);
  }
  await store.setKv('naming-v2', true);
}
async function tick() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    // Card data comes from the75.gg; offline, tracking goes on without it and it's tried again each minute.
    if (!cardDb() && now - lastCards > 60e3) { lastCards = now; await loadCards().catch(e => console.warn('card data', e)); }
    if (now - lastDecks > 30 * 60e3) { lastDecks = now; myDecksCache = await decks(true).catch(() => myDecksCache); }
    // Once: matches saved before formats and deck names came from facts only lose their old guesses.
    if (!renamed && cardDb()) { renamed = true; await renameSaved().catch(e => console.warn('rename', e)); }
    // MTGO
    try {
      if (reimportWanted) await doReimport();
      if (!mtgo.root || now - mtgo.lastScan > 15 * 60e3) {
        const root = await findMtgo();
        if (root !== mtgo.root) { mtgo.root = root; mtgo.logs.clear(); mtgo.dirs.clear(); }
        if (!root) setStatus({ mtgo: { ...status.mtgo, found: false } });
        else await scanMtgo(true);
      } else if (now - mtgo.lastDirScan > 5000) await scanMtgo(false);
      if (mtgo.root) {
        // mtgo.log only adds detail: if it can't be read, matches are still tracked from the game logs.
        try { await readClientLog(); if (status.mtgo.error?.startsWith(CLIENT_LOG)) setStatus({ mtgo: { ...status.mtgo, error: undefined } }); }
        catch (e) { mtgo.caughtUp = true; setStatus({ mtgo: { ...status.mtgo, error: `${CLIENT_LOG} (${(e as Error).message}). Matches are still tracked, without event, format or deck details.` } }); }
        await readGameLogs(myDecksCache);
      }
    } catch (e) { setStatus({ mtgo: { ...status.mtgo, error: (e as Error).message } }); }
    // Arena
    try { await readArena(); } catch (e) { setStatus({ arena: { ...status.arena, error: (e as Error).message } }); }
    // Backup
    const s = await store.settings();
    const a = await account();
    if (a && s.sync && now - lastSync > 60e3) {
      lastSync = now;
      const pull = now - lastPull > 30 * 60e3;
      if (pull) lastPull = now;
      try { await sync({ pull }); setStatus({ sync: { linked: true, user: a.user.username || '', last: Date.now(), pending: 0 } }); }
      catch (e) { setStatus({ sync: { ...status.sync, linked: !!(await account()), error: (e as Error).message } }); }
    } else if (!!a !== status.sync.linked) setStatus({ sync: { ...status.sync, linked: !!a, user: a?.user.username || undefined } });
  } finally {
    running = false;
    if (!status.ready) setStatus({ ready: true });
  }
}

export async function start() {
  fsx.onOverlayReady(() => { if (lastView) fsx.sendToOverlay(lastView); });
  fsx.onStreamReady(() => scheduleStream());
  // Time alone moves the stream overlay on (live → between rounds → idle).
  setInterval(scheduleStream, 60e3);
  const loop = async () => { await tick().catch(e => console.error(e)); timer = setTimeout(loop, 2000); };
  loop();
}
export async function syncNow() { lastSync = 0; lastPull = 0; lastDecks = 0; await tick(); }
/** Reads every MTGO game log again (after changing the MTGO name or folder). */
/** Reads every MTGO game log again (after changing the MTGO name or folder). Done by the next tick, so a batch being
 *  read right now can't write its old bookkeeping over the reset. */
let reimportWanted = false;
export async function reimport() { reimportWanted = true; await tick(); }
async function doReimport() {
  reimportWanted = false;
  await store.setKv('mtgo-read', {}); await store.setKv('mtgo-live', {});
  mtgo.root = ''; mtgo.logs.clear(); mtgo.dirs.clear(); mtgo.pending.clear(); mtgo.waitUntil = 0;
  mtgo.counted.clear(); mtgo.names.clear(); mtgo.caughtUp = false; mtgo.startedWaiting = Date.now();
}
export const stop = () => { if (timer) clearTimeout(timer); };
export const decksNow = () => myDecksCache;
export const cardKnown = (n: string) => !!card(n);
