// MTGO's client log, mtgo.log (next to the game logs, under %LOCALAPPDATA%\Apps\2.0\Data\…), read as it grows.
// It adds what the game logs don't have: who is signed in, which event and format each match is in, the deck used in
// each game (by MTGO catalog id, sideboard included), draft packs and picks, and — when MTGO writes them — snapshots of
// the game in progress for the overlay.
//
// Lines look like "12:25:49 [INF] (Category|Subject) message"; some are followed by "Key=Value" lines or a stack
// trace. Lines carry the time but not the date. Times are kept relative to the log's first day (each midnight the
// session crosses adds a day); the caller sets `anchor` from the file's last-write time, and mtgoTime() turns a
// relative time into a real one by counting back from there.

export type CatCount = { cat: number; qty: number; side: boolean };
export type EventInfo = { eventId: string; kind: string; description: string; format: string; structure: string };
export type LiveCard = { id: number; cat: number; zone: string; owner: number };
export type LiveState = { gameId: string; matchId: string; eventId: string; players: { id: number; name: string; library: number; hand: number; life: number }[]; cards: LiveCard[]; t: number };
// eventId: the event's id from the Details block MTGO writes when the game opens (the status lines' "Event ID" is
// the match id for leagues).
export type MtgoGame = { gameId: string; matchId: string; eventId: string; players: string[]; deck?: CatCount[]; t: number };
export type MtgoDraft = { token: string; draftId: string; eventId?: string; description?: string; packs: { packId: string; cats: number[]; t: number }[]; picks: { packId: string; cat: number; t: number }[]; ended: boolean; startedAt: number };

export type MtgoLogState = {
  user?: { name: string; id: number };
  dayIdx: number;              // midnights crossed since the first line
  anchor: number;              // local midnight of the day the last line was written (from the file's write time)
  lastSecs: number;            // seconds into the day of the last line, to notice midnight
  lastTime: number;            // relative time of the last line
  events: Map<string, EventInfo>;
  lastEvent?: EventInfo;
  games: Map<string, MtgoGame>;
  joinDecks: Map<string, CatCount[]>;   // deck used to join an event, by event id
  drafts: Map<string, MtgoDraft>;
  live?: LiveState;
  // line reader
  rest: string;
  details: { kind: string; fields: Record<string, string>; subject: string } | null;
};

const midnight = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** `lastWrite`: when the file was last written (its mtime), which dates its last line. */
export function newMtgoLogState(lastWrite: number): MtgoLogState {
  return { dayIdx: 0, anchor: midnight(lastWrite), lastSecs: -1, lastTime: 0, events: new Map(), games: new Map(), joinDecks: new Map(), drafts: new Map(), rest: '', details: null };
}
/** Call as the file grows, with its new write time. */
export function setLastWrite(st: MtgoLogState, lastWrite: number) { st.anchor = midnight(lastWrite); }
/** A relative time from this log as a real time (ms since epoch, local). */
export const mtgoTime = (st: MtgoLogState, rel: number) => st.anchor + rel - st.dayIdx * 864e5;

const LINE = /^(\d{2}):(\d{2}):(\d{2}) \[(\w+)\] \(([^|)]*)\|([^)]*)\) ?(.*)$/;
const jsonAfter = (s: string): any => {
  const i = s.search(/[[{]/);
  if (i < 0) return null;
  // Messages end with " Receiver: …" after the JSON on some lines.
  let text = s.slice(i);
  const r = text.lastIndexOf(text[0] === '{' ? '}' : ']');
  if (r >= 0) text = text.slice(0, r + 1);
  // Some messages are logged without their last closing brace(s).
  for (let extra = 0; extra < 4; extra++) { try { return JSON.parse(text + '}'.repeat(extra)); } catch { /* try one more */ } }
  return null;
};
const deckOf = (xs: any): CatCount[] => (Array.isArray(xs) ? xs : []).map(x => ({ cat: +x.CatalogId || +x.CatalogID, qty: +x.Quantity || 0, side: !!x.InSideboard })).filter(x => x.cat && x.qty);

/** Feeds more of the log. */
export function feedMtgoLog(st: MtgoLogState, chunk: string): MtgoLogState {
  const lines = (st.rest + chunk).split('\n');
  st.rest = lines.pop() ?? '';
  for (const raw of lines) line(st, raw.replace(/\r$/, ''));
  return st;
}

function closeDetails(st: MtgoLogState) {
  const d = st.details; st.details = null;
  if (!d) return;
  const f = d.fields;
  if (!f.EventId) return;
  const info: EventInfo = { eventId: f.EventId, kind: d.kind, description: (f.Description || '').replace(/\[a:url=[^\]]*\]|\[\/a\]/g, '').trim(), format: (f.PlayFormatCd || '').trim(), structure: (f.GameStructureCd || '').trim() };
  st.events.set(info.eventId, info);
  st.lastEvent = info;
  // The game MTGO just opened belongs to this event.
  const last = [...st.games.values()].pop();
  if (last && st.lastTime - last.t < 60e3) last.eventId = info.eventId;
}

function line(st: MtgoLogState, s: string) {
  const m = s.match(LINE);
  if (!m) {
    // "Key=Value" lines after a Details: entry, until a blank line or the stack trace.
    if (st.details) {
      const kv = s.match(/^([A-Za-z]+)=(.*)$/);
      if (kv) st.details.fields[kv[1]] = kv[2];
      else if (!s.trim() || /^(Thread|Class|Method|Stack):/.test(s)) closeDetails(st);
    }
    return;
  }
  if (st.details) closeDetails(st);
  const secs = +m[1] * 3600 + +m[2] * 60 + +m[3];
  // A big step back in time means the log went past midnight.
  if (st.lastSecs >= 0 && secs + 3600 < st.lastSecs) st.dayIdx++;
  st.lastSecs = secs;
  const t = st.dayIdx * 864e5 + secs * 1000;
  st.lastTime = t;
  const [cat, subject, msg] = [m[5], m[6], m[7]];
  let x: RegExpMatchArray | null;

  if (cat === 'Login' && (x = (subject + ') ' + msg).match(/Username: (.+?) \((\d+)\)/))) { st.user = { name: x[1].trim(), id: +x[2] }; return; }
  const det = cat === 'UI' ? msg.match(/^Details: ?(.*)$/) : null;
  if (det || (cat === 'UI' && /^Initialize .*Draft$/.test(subject))) {
    const head = (det ? det[1] : msg).trim();
    st.details = { kind: head, fields: {}, subject };
    const kv = head.match(/^([A-Za-z]+)=(.*)$/);
    if (kv) { st.details.fields[kv[1]] = kv[2]; st.details.kind = ''; }
    return;
  }
  if (cat === 'Twitch Info') {
    if ((x = subject.match(/Username: ?(.+?) Deck Used in Game ID: ?(\d+)/))) {
      const g = game(st, x[2], t); g.deck = deckOf(jsonAfter(msg));
      return;
    }
    if ((x = subject.match(/Deck Used to Join Event ID: ?(\d+)/))) { st.joinDecks.set(x[1], deckOf(jsonAfter(msg))); return; }
    if ((x = subject.match(/Game Play Status Update for Game ID: (\d+), Match ID: (\d+), Event ID: (\d+)/))) {
      const j = jsonAfter(msg);
      if (!j) return;
      const g = game(st, x[1], t); g.matchId = x[2];
      // Leagues put the match id in this "Event ID"; take it only when it names an event we know.
      if (!g.eventId && st.events.has(x[3])) g.eventId = x[3];
      const players = (j.Players || []).map((p: any) => ({ id: +p.Id, name: String(p.Name || ''), library: +p.LibraryCount || 0, hand: +p.HandCount || 0, life: +p.Life || 0 }));
      if (players.length) g.players = players.map((p: any) => p.name);
      st.live = { gameId: x[1], matchId: x[2], eventId: x[3], players, cards: (j.Cards || []).map((c: any) => ({ id: +c.Id, cat: +c.CatalogID, zone: String(c.Zone || c.ActualZone || ''), owner: +c.Owner })), t };
      return;
    }
    return;
  }
  if (cat === 'Game Management') {
    if (/FlsBoosterDraftStateMessage/.test(subject)) { const j = jsonAfter(msg); if (j?.DraftToken) draftOf(st, j.DraftToken, j.DraftID, t); return; }
    if (/FlsBoosterDraftPendingPickMessage/.test(subject)) {
      const j = jsonAfter(msg); const pp = j?.PendingPick;
      if (!j?.DraftToken || !pp) return;
      // One per pick we make. A pack comes round more than once, so these are kept in order, not by pack id.
      const d = draftOf(st, j.DraftToken, j.DraftID, t);
      d.packs.push({ packId: String(pp.PackID), cats: (pp.CardsAvailable || []).map(Number), t });
      return;
    }
    if (/FlsBoosterDraftPickSucceededMessage/.test(subject)) {
      const j = jsonAfter(msg);
      if (!j?.DraftToken || !j.IsPickComplete) return;
      const d = draftOf(st, j.DraftToken, j.DraftID, t);
      for (const pm of j.PicksMade || []) if (!st.user || pm.LoginID === st.user.id) for (const sel of pm.Selections || []) addPick(d, String(pm.PackID), +sel.CatalogID, Date.parse(pm.Time) || mtgoTime(st, t));
      return;
    }
    if (/FlsBoosterDraftEndedMessage/.test(subject)) {
      const j = jsonAfter(msg);
      if (!j?.DraftToken) return;
      const d = draftOf(st, j.DraftToken, j.DraftID, t);
      for (const pm of j.Picks || []) if (!st.user || pm.LoginID === st.user.id) for (const sel of pm.Selections || []) addPick(d, String(pm.PackID), +sel.CatalogID, Date.parse(pm.Time) || mtgoTime(st, t));
      d.ended = true;
      return;
    }
  }
}

function game(st: MtgoLogState, gameId: string, t: number): MtgoGame {
  let g = st.games.get(gameId);
  if (!g) { g = { gameId, matchId: '', eventId: st.lastEvent?.eventId || '', players: [], t }; st.games.set(gameId, g); }
  return g;
}
function draftOf(st: MtgoLogState, token: string, draftId: unknown, t: number): MtgoDraft {
  let d = st.drafts.get(token);
  if (!d) {
    d = { token, draftId: String(draftId ?? ''), eventId: st.lastEvent?.eventId, description: st.lastEvent?.description, packs: [], picks: [], ended: false, startedAt: t };
    st.drafts.set(token, d);
  }
  return d;
}
function addPick(d: MtgoDraft, packId: string, cat: number, t: number) {
  if (d.picks.some(p => p.packId === packId && p.cat === cat && p.t === t)) return;
  d.picks.push({ packId, cat, t });
}

/** MTGO's format code → the75's format, or 'limited' for drafts and sealed. */
export function formatOf(info?: Pick<EventInfo, 'format' | 'description' | 'structure'>): string | undefined {
  if (!info) return undefined;
  const f = info.format.toLowerCase();
  if (['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'].includes(f)) return f;
  if (/draft|sealed|limited|cube/i.test(info.description) || /^S\d|^D\d/.test(info.structure)) return 'limited';
  for (const k of ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern']) if (info.description.toLowerCase().includes(k) || info.structure.toLowerCase().includes(k)) return k;
  return f || undefined;
}
