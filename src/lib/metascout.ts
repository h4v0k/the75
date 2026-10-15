// Tournament results from MetaScout's public, read-only database (MTGO and paper events).
// MetaScout keeps its own data; the75 only reads it. Card names are front faces ("Fable of the Mirror-Breaker").
import type { Format } from './types';

const BASE = 'https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/';
// MetaScout's public key: it can only read the published tables.
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhaHJpanBrZnR1eWZia2FydHFzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0Mjk2MzksImV4cCI6MjEwNzAwNTYzOX0.KtuA-Pb-7LAxfyAqi55_7zz0KlZxCWSm9fjmDplCIIM';
export const META_FORMATS: Format[] = ['standard', 'pioneer', 'modern', 'legacy', 'pauper', 'premodern'];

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
async function snapshot<T>(key: string): Promise<{ data: T; updated_at: string } | null> {
  const rows = await rest<{ data: T; updated_at: string }[]>(`snapshots?key=eq.${encodeURIComponent(key)}&select=data,updated_at`);
  return rows[0] || null;
}

export type Source = 'mtgo' | 'melee' | 'topdeck';
export const SOURCE_LABEL: Record<string, string> = { mtgo: 'MTGO', melee: 'Paper', topdeck: 'Paper' };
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
};
export type TEvent = { id: string; source: Source; format: Format; name: string; kind: string; date: string; players: number; url: string };
const enc = (s: string) => encodeURIComponent(s);
export const deck = async (id: string) => (await rest<TDeck[]>(`decks?id=eq.${enc(id)}&select=*`))[0] || null;
export const event = async (id: string) => (await rest<TEvent[]>(`events?id=eq.${enc(id)}&select=*`))[0] || null;
export const eventDecks = (id: string) => rest<TDeck[]>(`decks?event_id=eq.${enc(id)}&select=id,player,finish,record,wins,losses,draws,archetype_id,deck_name,main,side,source,format,date,event_id,url&order=finish.asc.nullslast,wins.desc.nullslast&limit=600`);
export const archetypeNames = async (f: Format) => new Map((await rest<{ id: number; name: string; colors: string }[]>(`archetypes?format=eq.${f}&select=id,name,colors`)).map(a => [a.id, a]));
export const recentEvents = (f: Format, limit = 60) => rest<TEvent[]>(`events?format=eq.${f}&status=eq.done&kind=neq.league&select=id,source,format,name,kind,date,players,url&order=date.desc&limit=${limit}`);
export const playerDecks = (q: string) => rest<TDeck[]>(`decks?player=ilike.*${enc(q.replace(/[*,()]/g, ''))}*&select=id,player,format,date,record,finish,archetype_id,event_id,source,deck_name&order=date.desc&limit=40`);

export const finishLabel = (n: number | null | undefined) => {
  if (!n) return '';
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n <= 4) return 'Top 4';
  if (n <= 8) return 'Top 8';
  if (n <= 16) return 'Top 16';
  if (n <= 32) return 'Top 32';
  return `${n}th`;
};
export const pct = (x: number | null | undefined, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
