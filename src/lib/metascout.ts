// Tournament results from MetaScout's public, read-only database (MTGO and paper events).
// MetaScout keeps its own data; the75 only reads it. Card names are front faces ("Fable of the Mirror-Breaker").
import type { Format } from './types';
import { lang, t } from './i18n';

const BASE = 'https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/';
// MetaScout's public key: it can only read the published tables.
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhaHJpanBrZnR1eWZia2FydHFzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0Mjk2MzksImV4cCI6MjEwNzAwNTYzOX0.KtuA-Pb-7LAxfyAqi55_7zz0KlZxCWSm9fjmDplCIIM';
export const META_FORMATS: Format[] = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'];
/** Formats with tournament pages: the 60-card META_FORMATS plus cEDH (TopDeck.gg events, archetype = the commander).
 *  META_FORMATS stays 60-card only: sideboard guides, the mana tool, reports and the deck-guessing game key on it. */
export const TOURNAMENT_FORMATS: Format[] = [...META_FORMATS, 'cedh'];

const cache = new Map<string, { at: number; p: Promise<any> }>();
async function rest<T>(path: string): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.p;
  const p = (async () => {
    let res: Response;
    try { res = await fetch(BASE + path, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } }); }
    catch { throw new Error('Can’t reach tournament data right now. Try again in a moment.'); }
    if (!res.ok) throw new Error(`Tournament data isn’t available right now (${res.status}).`);
    return res.json();
  })();
  cache.set(path, { at: Date.now(), p });
  p.catch(() => cache.delete(path));
  return p;
}
/** Calls one of MetaScout's read-only SQL functions (POST /rpc/fn), cached like rest(). */
export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const key = `rpc:${fn}:${JSON.stringify(args)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.p;
  const p = (async () => {
    let res: Response;
    try { res = await fetch(BASE + 'rpc/' + fn, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) }); }
    catch { throw new Error('Can’t reach tournament data right now. Try again in a moment.'); }
    if (!res.ok) throw new Error(`Tournament data isn’t available right now (${res.status}).`);
    return res.json();
  })();
  cache.set(key, { at: Date.now(), p });
  p.catch(() => cache.delete(key));
  return p;
}
async function snapshot<T>(key: string): Promise<{ data: T; updated_at: string } | null> {
  const rows = await rest<{ data: T; updated_at: string }[]>(`snapshots?key=eq.${encodeURIComponent(key)}&select=data,updated_at`);
  return rows[0] || null;
}

export type Source = 'mtgo' | 'melee' | 'topdeck';
export const SOURCE_LABEL: Record<string, string> = { mtgo: 'MTGO', melee: t('Paper'), topdeck: t('Paper') };
export type ArchShare = { id: number | null; name: string; colors: string; count: number; share: number; prevShare: number; delta: number; top8: number; wins: number };
export type MetaWindow = { decks: number; events: number; archetypes: ArchShare[] };
export type Meta = { format: string; windows: Record<'7' | '30', Record<'all' | 'paper' | 'online', MetaWindow>> };
export const meta = (f: Format) => snapshot<Meta>(`meta:${f}`);

export type TopDeck = { id: string; player: string; finish: number; record: string; archId: number | null; archName: string };
export type TopEvent = { id: string; name: string; date: string; source: Source; players: number; url: string; decks: TopDeck[] };
export type Top = { events: TopEvent[]; leagues: { id: string; player: string; date: string; archId: number | null; archName: string }[] };
export const top = (f: Format) => snapshot<Top>(`top:${f}`);

export type CardStat = { card: string; incl: number; avg: number };
export type ArchDeck = { id: string; player: string; event: string; eventId: string; date: string; finish: number | null; record: string; source: Source; url: string };
export type Archetype = {
  id: number; format: Format; name: string; colors: string; count60: number; share30: number;
  trend: { week: string; share: number }[]; main: CardStat[]; side: CardStat[]; decks: ArchDeck[];
  spicy: { card: string; deckId: string; player: string; finish: number; event: string; date: string; incl: number }[];
};
export const archetype = (id: number) => snapshot<Archetype>(`arch:${id}`);

export type Breakouts = {
  newArchetypes: { id: number; name: string; colors: string; firstSeen: string; count: number; bestFinish: number; deckId: string }[];
  rising: { id: number; name: string; share7: number; sharePrev: number; delta: number; count7: number }[];
  spicy: { card: string; archId: number; archName: string; deckId: string; player: string; finish: number; event: string; date: string; incl: number }[];
  newCards: { card: string; firstSeen: string; decks: number; top8: number; archetypes: string[] }[];
};
export const breakouts = (f: Format) => snapshot<Breakouts>(`breakouts:${f}`);

export type TDeck = {
  id: string; event_id: string; source: Source; format: Format; date: string; player: string; deck_name: string;
  main: Record<string, number>; side: Record<string, number>; finish: number | null; wins: number | null; losses: number | null; draws: number | null;
  record: string; archetype_id: number | null; url: string;
  commanders?: string[] | null; // cEDH only
};
/** Standings MetaScout keeps for an event whose decklists aren't public yet (e.g. a live SCG Spotlight). */
export type LiveStanding = { r: number; n: string; u?: string; rec: string; pts: number | null; x?: boolean };
/** A metagame breakdown published before the lists (e.g. magic.gg's for a Pro Tour or Worlds), kept on the event in
 *  MetaScout (meta.declared_meta) and shown until the event's own decklists are in. */
export type DeclaredMeta = { source: string; url?: string; total: number; rows: { name: string; n: number; id?: number; colors?: string }[] };
export type TEvent = {
  id: string; source: Source; format: Format; name: string; kind: string; date: string; players: number; url: string;
  status?: string; standings_round?: number | null; lists_loading?: boolean | null;
  meta?: { top_cut?: number; live?: boolean; main?: boolean; live_standings?: LiveStanding[]; standings_round?: number; standings_at?: string; checked_at?: string; awaiting_lists?: boolean; lists_loading?: boolean; declared_meta?: DeclaredMeta;
    structure?: { swiss_rounds?: number; top_cut?: number; early_qualify_wins?: number | null } | null; rounds_done?: number } | null;
};
const enc = (s: string) => encodeURIComponent(s);
/** Recent lists in a format that contain the most of these cards (an RPC on MetaScout, for screenshot import). */
export async function shotCandidates(format: string, cards: string[]) {
  let res: Response;
  try { res = await fetch(BASE + 'rpc/shot_candidates', { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fmt: format, cards: cards.slice(0, 30), days: 60 }) }); }
  catch { throw new Error('Can’t reach tournament data right now.'); }
  if (!res.ok) throw new Error(`Tournament data isn’t available right now (${res.status}).`);
  return res.json() as Promise<(Pick<TDeck, 'id' | 'event_id' | 'player' | 'finish' | 'record' | 'main' | 'side'> & { hits: number })[]>;
}
/** Tournament lists from the last 60 days in a format that play a card (main or sideboard), best finishes first (at most 25). */
export async function decksWithCard(format: Format, card: string) {
  const rows = await shotCandidates(format, [card]).catch(() => []);
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const extra = new Map((await rest<Pick<TDeck, 'id' | 'archetype_id' | 'deck_name' | 'source' | 'date'>[]>(`decks?id=in.(${ids.map(i => enc(`"${i.replace(/"/g, '')}"`)).join(',')})&select=id,archetype_id,deck_name,source,date`).catch(() => [])).map(d => [d.id, d]));
  const archs = await archetypesById(rows.map(r => extra.get(r.id)?.archetype_id).filter((x): x is number => x != null)).catch(() => new Map());
  return rows.map(r => {
    const x = extra.get(r.id);
    const a = x?.archetype_id != null ? archs.get(x.archetype_id) : undefined;
    return { id: r.id, player: r.player, finish: r.finish, record: r.record, date: x?.date || '', source: x?.source, archId: x?.archetype_id ?? null, archName: a?.name || x?.deck_name || '', colors: a?.colors || '', main: r.main?.[card] || 0, side: r.side?.[card] || 0 };
  });
}
/** An MTGO event by the number MTGO gives it (the "#12854489" in a decklist image's header). */
// MTGO lists one event under several dated links; only the copy with the lists is 'done' (MetaScout migration 007).
export const eventByNumber = async (num: string) => /^\d{6,10}$/.test(num) ? (await rest<TEvent[]>(`events?source=eq.mtgo&id=like.*${num}&status=eq.done&select=id,source,format,name,kind,date,players,url&limit=2`))[0] || null : null;
export const deck = async (id: string) => (await rest<TDeck[]>(`decks?id=eq.${enc(id)}&select=*`))[0] || null;
/** An event by id. MTGO re-dates some links, which left empty 'duplicate' rows sharing a real event's number: those
 *  resolve to the real event, so callers should use the returned id. */
export const event = async (id: string): Promise<TEvent | null> => {
  const ev = (await rest<(TEvent & { ext_id?: string | null })[]>(`events?id=eq.${enc(id)}&select=*`))[0] || null;
  if (ev?.status !== 'duplicate' || !ev.ext_id) return ev;
  return (await rest<TEvent[]>(`events?source=eq.${enc(ev.source)}&ext_id=eq.${enc(ev.ext_id)}&status=eq.done&select=*&limit=1`))[0] || null;
};
/** Standings for one event (no card lists, so big events stay light). Pages past PostgREST's 1000-row cap. */
export async function eventDecks(id: string): Promise<TDeck[]> {
  const out: TDeck[] = [];
  for (let page = 0; page < 5; page++) {
    const rows = await rest<TDeck[]>(`decks?event_id=eq.${enc(id)}&select=id,player,finish,record,wins,losses,draws,archetype_id,deck_name,source,format,date,event_id,url&order=finish.asc.nullslast,wins.desc.nullslast,id.asc&limit=1000&offset=${page * 1000}`);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
export const archetypeNames = async (f: Format) => new Map((await rest<{ id: number; name: string; colors: string }[]>(`archetypes?format=eq.${f}&select=id,name,colors`)).map(a => [a.id, a]));
export async function archetypesById(ids: number[]) {
  const uniq = [...new Set(ids)].filter(n => Number.isInteger(n));
  if (!uniq.length) return new Map<number, { id: number; name: string; colors: string }>();
  return new Map((await rest<{ id: number; name: string; colors: string }[]>(`archetypes?id=in.(${uniq.slice(0, 300).join(',')})&select=id,name,colors`)).map(a => [a.id, a]));
}
/** Finished events (not MTGO leagues) from the last `days` days, newest first, plus events with standings but no public
 *  decklists yet (standings_round set; their lists replace the standings once published). */
/** Big events since a date (Pro Tours, RCs, Spotlights, opens, MTGO Showcase and Super Qualifiers, live ones too), for
 *  linking the competitive calendar to results. One request; no leagues or Challenges. */
export async function calendarResults(since: string): Promise<Pick<TEvent, 'id' | 'source' | 'format' | 'name' | 'date' | 'players' | 'status'>[]> {
  return rest(`events?date=gte.${since}&kind=neq.league&or=(players.gte.64,name.ilike.*showcase*,name.ilike.*qualifier*,name.ilike.*championship*,name.ilike.*pro%20tour*,name.ilike.*spotlight*)&select=id,source,format,name,date,players,status&order=date.desc,players.desc.nullslast&limit=1000`);
}
export async function recentEvents(f: Format | 'all', days = 60): Promise<TEvent[]> {
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const fmt = f === 'all' ? `format=in.(${TOURNAMENT_FORMATS.join(',')})` : `format=eq.${f}`;
  const out: TEvent[] = [];
  // MetaScout returns at most 1000 rows per request, so page until a short page comes back.
  for (let page = 0; page < 10; page++) {
    const rows = await rest<TEvent[]>(`events?${fmt}&or=(status.eq.done,meta->>standings_round.not.is.null)&kind=neq.league&date=gte.${since}&select=id,source,format,name,kind,date,players,url,status,standings_round:meta->standings_round,lists_loading:meta->lists_loading&order=date.desc,players.desc.nullslast,id.asc&limit=1000&offset=${page * 1000}`);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
/** The top finishers of each event, for showing winners in lists. */
export const topFinishers = (eventIds: string[], maxFinish = 1) =>
  eventIds.length ? rest<Pick<TDeck, 'id' | 'event_id' | 'player' | 'finish' | 'archetype_id' | 'deck_name'>[]>(`decks?event_id=in.(${eventIds.map(i => `"${i.replace(/"/g, '')}"`).map(enc).join(',')})&finish=lte.${maxFinish}&select=id,event_id,player,finish,archetype_id,deck_name&order=finish.asc`) : Promise.resolve([]);

/* ---------------- event categories ---------------- */
export type EventCategory = 'pro' | 'rc' | 'large' | 'online' | 'local';
export const CATEGORY_LABEL: Record<EventCategory, string> = { pro: t('Pro events'), rc: t('Regionals & Spotlights'), large: t('Large paper'), online: t('Online (MTGO)'), local: t('Local paper') };
export const CATEGORY_SHORT: Record<EventCategory, string> = { pro: t('Pro'), rc: t('Regional'), large: t('Large paper'), online: 'MTGO', local: t('Local') };
export const CATEGORY_ABOUT: Record<EventCategory, string> = {
  pro: t('Pro Tours, the World Championship and other top-level events.'),
  rc: t('Regional Championships and their equivalents (like Champions Cup and the European Magic Series RCs), plus Magic Spotlight events.'),
  large: t('Paper events with 64 or more players: RCQs, Opens, cash events and big side events.'),
  online: t('MTGO Challenges, Showcases and qualifiers. 5-0 league lists are at the bottom.'),
  local: t('Smaller paper events and store leagues.'),
};
const QUALIFIER = /\b(rcq|lcq|recq|ptq|qualifier|trial|side ?event|last chance|prueba|super sunday|grinder|warm[- ]?up|dreadnought|ihr)\b|\$|\bq\b/i;
export function categorize(e: Pick<TEvent, 'name' | 'source' | 'kind' | 'players'>): EventCategory {
  const n = e.name || '';
  if (e.source === 'mtgo') return 'online';
  if (/\b(pro tour|world championship|worlds|players tour|mythic championship|world magic cup)\b/i.test(n) && !QUALIFIER.test(n)) return 'pro';
  if (/\b(regional championships?|champions cup|north american (magic )?invitational|naic|eternal weekend|magic series - regional|magic spotlight)\b/i.test(n) && !QUALIFIER.test(n) && (e.players || 0) >= 48) return 'rc';
  if ((e.players || 0) >= 64) return 'large';
  return 'local';
}

/** Lists by players whose name contains `q`, newest first; deck_name falls back to the archetype's name. */
export async function playerDecks(q: string): Promise<TDeck[]> {
  const rows = await rest<TDeck[]>(`decks?player=ilike.*${enc(q.replace(/[*,()]/g, ''))}*&select=id,player,format,date,record,finish,archetype_id,event_id,source,deck_name&order=date.desc&limit=40`);
  const archs = await archetypesById(rows.map(r => r.archetype_id).filter((x): x is number => x != null)).catch(() => new Map<number, { id: number; name: string; colors: string }>());
  return rows.map(r => ({ ...r, deck_name: r.deck_name || (r.archetype_id != null ? archs.get(r.archetype_id)?.name || '' : '') }));
}

/** "33rd", "41st", "112th" (Japanese: "33 位"). */
export const ordinal = (n: number) =>
  lang === 'ja' ? t('{n}th', { n }) : n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/** A finish as players say it. `cut` is the event's playoff size when known (a cEDH Top 16, a Top 4): places inside the
 *  cut keep their bracket label, places just outside it get their number rather than a "Top 8" they didn't make. */
export const finishLabel = (n: number | null | undefined, cut?: number | null) => {
  if (!n) return '';
  if (n === 1) return t('1st');
  if (n === 2) return t('2nd');
  if (cut && n > cut && n <= 32) return ordinal(n);
  if (n <= 4) return t('Top 4');
  if (n <= 8) return t('Top 8');
  if (n <= 16) return t('Top 16');
  if (n <= 32) return t('Top 32');
  return ordinal(n);
};
/** The event's playoff size: TopDeck reports it (meta.top_cut); everything else is a Top 8. */
export const eventCut = (ev: { meta?: { top_cut?: number } | null } | null | undefined) => {
  const c = Number(ev?.meta?.top_cut);
  return c >= 2 && c <= 64 ? c : 8;
};
/**
 * Who's locked into the Top 8 (or the event's cut) while the Swiss is still being played. Only for live events whose
 * structure was entered from the official fact sheet (meta.structure.swiss_rounds), never guessed. A player is locked
 * when they've reached the event's early-qualification win count, or when, even losing every round left, fewer players
 * than the cut could reach their points (a tie counts against them: tiebreakers can go either way) once everyone who
 * has already locked early is counted in. Returns a map of player name → 'wins' | 'math'.
 */
/** A player's name for matching across sources (deck pages vs Melee standings differ in case and accents). */
export const lockKey = (name: string) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Still being played (Swiss or playoff): live, or within a few days and not marked finished. */
export const inProgress = (ev: TEvent & { status?: string }) =>
  !!ev.meta?.live || (Date.now() - new Date(ev.date + 'T00:00:00Z').getTime() < 4 * 864e5 && ev.status !== 'done');

export function topCutLocks(ev: TEvent & { status?: string }, players: { name: string; record?: string | null; pts?: number | null; rank?: number | null }[]) {
  const out = new Map<string, 'wins' | 'math' | 'cut'>();
  const st = ev.meta?.structure;
  // The World Championship runs 14 Swiss rounds and sends anyone who reaches the win threshold before the last round
  // straight to the Top 8 (fact sheet; 10 wins at Worlds 30 and since). Used when MetaScout's structure lacks them.
  const worlds = /world championship/i.test(ev.name || '');
  const swiss = Number(st?.swiss_rounds) || (worlds ? 14 : 0);
  // Live, or within a few days and not marked finished (MetaScout's live flag can lag).
  if (!swiss || !inProgress(ev)) return out;
  const cut = Number(st?.top_cut) || eventCut(ev);
  const early = Number(st?.early_qualify_wins) || Number((st as { early_qualify_wins_likely?: number } | null | undefined)?.early_qualify_wins_likely) || (worlds ? 10 : 0);
  const field = players.map(p => {
    const [w = 0, l = 0, d = 0] = String(p.record || '').split('-').map(n => parseInt(n, 10) || 0);
    return { key: lockKey(p.name), wins: w, played: w + l + d, pts: p.pts ?? w * 3 + d, rank: p.rank ?? null };
  });
  // Rounds finished: what MetaScout says, or the most matches anyone has played (whichever is more).
  const done = Math.max(Number(ev.meta?.standings_round) || 0, Number(ev.meta?.rounds_done) || 0, ...field.map(p => p.played));
  if (!done) return out;
  if (done >= swiss) {
    // Swiss over, playoff not played yet: the Top 8 by standing is in.
    const ranked = field.some(p => p.rank) ? field.filter(p => p.rank && p.rank <= cut) : [...field].sort((a, b) => b.pts - a.pts).slice(0, cut);
    for (const p of ranked) out.set(p.key, 'cut');
    return out;
  }
  const left = swiss - done;
  const earlyIn = new Set(early ? field.filter(p => p.wins >= early).map(p => p.key) : []);
  for (const p of field) {
    if (earlyIn.has(p.key)) { out.set(p.key, 'wins'); continue; }
    let threats = 0;
    for (const o of field) if (o !== p && (earlyIn.has(o.key) || o.pts + 3 * left >= p.pts)) if (++threats >= cut) break;
    if (threats < cut) out.set(p.key, 'math');
  }
  return out;
}
export const pct = (x: number | null | undefined, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);

/* ---------------- winningest lists ---------------- */
// Score = event weight × log2(players ÷ finish), so winning a big event beats
// winning a small one and a Top 8 at an RC beats most small-event wins.
export const CATEGORY_WEIGHT: Record<EventCategory, number> = { pro: 1.5, rc: 1.25, large: 1.0, local: 0.6, online: 0.5 };
export function listScore(cat: EventCategory, players: number | null | undefined, finish: number | null | undefined) {
  if (!finish || finish < 1) return 0;
  const n = Math.max(players || (cat === 'online' ? 32 : 16), finish, 2);
  return CATEGORY_WEIGHT[cat] * Math.log2(n / finish);
}
/** Lists lose half their weight every RECENCY_HALF_LIFE_DAYS, so a fresh Challenge win outranks an older result
 *  of similar size; only a much bigger finish (an RC or Pro event) from a couple of weeks back can still beat it. */
export const RECENCY_HALF_LIFE_DAYS = 10;
export function recencyFactor(date: string, now = Date.now()) {
  const age = Math.max(0, (now - Date.parse(date + 'T00:00:00Z')) / 864e5);
  return Number.isFinite(age) ? Math.pow(0.5, age / RECENCY_HALF_LIFE_DAYS) : 0;
}
export async function eventsByIds(ids: string[]): Promise<Map<string, TEvent>> {
  const uniq = [...new Set(ids)];
  const out = new Map<string, TEvent>();
  for (let i = 0; i < uniq.length; i += 80) {
    const chunk = uniq.slice(i, i + 80).map(x => enc(`"${x.replace(/"/g, '')}"`)).join(',');
    for (const e of await rest<TEvent[]>(`events?id=in.(${chunk})&select=id,source,format,name,kind,date,players,url`)) out.set(e.id, e);
  }
  return out;
}
export type RankedList = { id: string; player: string; finish: number; record: string; date: string; source: Source; event: TEvent; category: EventCategory; score: number };
/** An archetype's lists from the last `days` days, best first: finish, field size and event level, weighted toward recent lists. */
export async function winningLists(archId: number, days = 60): Promise<RankedList[]> {
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const rows = await rest<Pick<TDeck, 'id' | 'player' | 'finish' | 'record' | 'wins' | 'date' | 'source' | 'event_id'>[]>(
    `decks?archetype_id=eq.${archId}&date=gte.${since}&finish=lte.32&select=id,player,finish,record,wins,date,source,event_id&order=finish.asc,date.desc&limit=1000`);
  const events = await eventsByIds(rows.map(r => r.event_id));
  const out: RankedList[] = [];
  for (const r of rows) {
    const ev = events.get(r.event_id);
    if (!ev || ev.kind === 'league' || !r.finish) continue;
    const category = categorize(ev);
    out.push({ id: r.id, player: r.player, finish: r.finish, record: r.record, date: r.date, source: r.source, event: ev, category, score: listScore(category, ev.players, r.finish) * recencyFactor(r.date) });
  }
  return rankLists(out);
}
export const isTop8 = (finish: number | null | undefined) => !!finish && finish <= 8;
/** A Top 8 from the last FRESH_TOP8_DAYS always leads the archetype page: a deep finish at a big Swiss-only event
 *  (31st of 393) used to outscore this week's Challenge Top 8s. Within each group the score decides. */
export const FRESH_TOP8_DAYS = 14;
export function rankLists<T extends { finish: number; date: string; score: number }>(lists: T[], now = Date.now()): T[] {
  const fresh = (l: T) => isTop8(l.finish) && now - Date.parse(l.date + 'T00:00:00Z') <= FRESH_TOP8_DAYS * 864e5;
  return [...lists].sort((a, b) => Number(fresh(b)) - Number(fresh(a)) || b.score - a.score || (b.date > a.date ? 1 : -1));
}
/** Newest first (a list from this week reflects the current metagame better than an older win);
 *  same-day lists by finish, then by score. */
export const byRecent = (lists: RankedList[]) =>
  [...lists].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.finish - b.finish || b.score - a.score);

/* ---------------- top bar search on tournament pages ---------------- */
const like = (q: string) => enc(`*${q.replace(/[*,()"\\]/g, ' ').trim()}*`);
/** Finished events (not leagues) whose name matches, newest first. */
export const searchEvents = (q: string, limit = 6) =>
  rest<TEvent[]>(`events?name=ilike.${like(q)}&status=eq.done&kind=neq.league&format=in.(${TOURNAMENT_FORMATS.join(',')})&select=id,source,format,name,kind,date,players,url&order=date.desc,players.desc.nullslast&limit=${limit}`);
/** Archetypes whose name matches, in the formats the75 tracks. */
export const searchArchetypes = (q: string, limit = 8) =>
  rest<{ id: number; name: string; colors: string; format: Format }[]>(`archetypes?name=ilike.${like(q)}&format=in.(${TOURNAMENT_FORMATS.join(',')})&select=id,name,colors,format&order=name.asc&limit=${limit}`);
/** A cEDH archetype by its commanders ("Kraum, Ludevic's Opus / Tymna the Weaver"), or null. */
export const cedhArchetype = async (key: string) => {
  // Commander names have commas and apostrophes: quote the value, as PostgREST asks for reserved characters.
  const quoted = '"' + key.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  return (await rest<{ id: number; name: string }[]>(`archetypes?format=eq.cedh&active=eq.true&name=eq.${enc(quoted)}&select=id,name&limit=1`))[0] || null;
};
/** Distinct players whose name matches, each with their latest list. */
export async function searchPlayers(q: string, limit = 6) {
  const rows = await playerDecks(q);
  const seen = new Map<string, TDeck & { lists: number }>();
  for (const d of rows) {
    const k = d.player.toLowerCase();
    const s = seen.get(k);
    if (s) s.lists++; else seen.set(k, { ...d, lists: 1 });
  }
  const ql = q.toLowerCase();
  return [...seen.values()].sort((a, b) => +b.player.toLowerCase().startsWith(ql) - +a.player.toLowerCase().startsWith(ql)).slice(0, limit);
}

/* ---------------- /players/:name ---------------- */
export type PlayerResult = TDeck & { event: TEvent | null; category: EventCategory | null; archName: string; colors: string };
/** Every list a player has in the tournament data (name matched without regard to case), newest first, with events and archetypes. */
export async function playerResults(name: string): Promise<PlayerResult[]> {
  const exact = name.replace(/[*,()"\\]/g, '');
  const rows = await rest<TDeck[]>(`decks?player=ilike.${enc(exact)}&select=id,player,format,date,record,wins,losses,draws,finish,archetype_id,event_id,source,deck_name,url&order=date.desc,id.asc&limit=500`);
  const [events, archs] = await Promise.all([eventsByIds(rows.map(r => r.event_id)), archetypesById(rows.map(r => r.archetype_id).filter((x): x is number => x != null))]);
  return rows.map(r => {
    const ev = events.get(r.event_id) || null;
    const a = r.archetype_id != null ? archs.get(r.archetype_id) : undefined;
    return { ...r, event: ev, category: ev ? categorize(ev) : null, archName: a?.name || r.deck_name || 'Unclassified', colors: a?.colors || '' };
  });
}
