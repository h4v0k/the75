// The card database: shipped as static JSON with the site (see scripts/cards.mjs), loaded on demand
// and kept in memory. Browsers cache the files for good because each day's data has its own folder.
import type { Card, CardText, Printing, SetInfo } from './types';
import { lang } from './i18n';
import { setKanjiTable } from './search';
import { fold } from './kana';
import { UUID_RE, cardSlugs } from './slug';

declare global { interface Window { __T75_DATA__?: string; __T75_ORIGIN__?: string } }
let VER = (typeof window !== 'undefined' && window.__T75_DATA__ && window.__T75_DATA__ !== '%DATA%' ? window.__T75_DATA__ : 'none');
// The site loads its data from itself; the75 Desktop (desktop/) sets this to https://the75.gg.
const ORIGIN = (typeof window !== 'undefined' && window.__T75_ORIGIN__) || '';

/** The data version the live site is serving now (each deploy ships a new one and drops the old). */
async function currentVersion(): Promise<string | null> {
  try {
    const r = await fetch(`${ORIGIN}/data/manifest.json`, { cache: 'no-store' });
    return r.ok && (r.headers.get('content-type') || '').includes('json') ? ((await r.json()).v || null) : null;
  } catch { return null; }
}

async function getJson<T>(path: string, retry = true): Promise<T> {
  let res: Response;
  try { res = await fetch(`${ORIGIN}/data/v/${VER}/${path}`); }
  catch (e) {
    // From another origin (the75 Desktop), a missing data folder fails as a network error: check the version too.
    const v = retry && ORIGIN ? await currentVersion() : null;
    if (v && v !== VER) { VER = v; return getJson<T>(path, false); }
    throw e;
  }
  const isJson = (res.headers.get('content-type') || '').includes('json');
  if (res.ok && isJson) { try { sessionStorage.removeItem('t75:data-reload'); } catch {} return res.json(); }
  // A page opened before a deploy asks for the old data folder, and the site answers with its own page
  // (or a 404). Switch to the current folder and try once more.
  const gone = res.status === 404 || (res.ok && !isJson);
  if (gone && retry) {
    const v = await currentVersion();
    if (v && v !== VER) { VER = v; return getJson<T>(path, false); }
  }
  if (gone) {
    // Still nothing: this tab is running an old copy of the site. Reload it once, quietly, instead of showing an error.
    try {
      if (!sessionStorage.getItem('t75:data-reload')) { sessionStorage.setItem('t75:data-reload', '1'); location.reload(); return new Promise<T>(() => {}); }
    } catch {}
    throw new Error('the75 was just updated. Reload the page to load the new card data.');
  }
  throw new Error(`Couldn't load card data (${res.status})`);
}

/** Any file from the data folder (the75 Desktop reads ids.json this way). */
export const dataFile = <T>(path: string) => getJson<T>(path);

/** A data file that may not exist (e.g. ja.json before the first Japanese-names fetch): null when missing. Never goes
 *  through getJson's "the site was updated" reload, which would loop forever on a file that simply isn't there. */
async function optionalJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${ORIGIN}/data/v/${VER}/${path}`);
    return res.ok && (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  } catch { return null; }
}

export type Db = {
  cards: Card[];
  byId: Map<string, Card>;
  byName: Map<string, Card>;
  sets: Record<string, SetInfo>;
  meta: { updated: string; built: string; cards: number; printings: number };
};

/** The name to show for a card: Japanese on the Japanese site when there is one, else English. Decklists, exports and
 *  links always use the English name (c.n). */
export const displayName = (c: { n: string; ja?: string }) => c.ja || c.n;
/** The printing to picture a card with: a Japanese printing on the Japanese site when there is one. */
export const displayPid = (c: { d: string; ji?: string }) => c.ji || c.d;

/** Lowercase, no accents, straight quotes, single spaces: how names are compared. */
export const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

/** Every name a decklist might use for a card, normalized: the full name, its slash spellings, and the front
 *  face of a multi-face card. Rooms and other split cards count too: lists from Arena and tournament sites often
 *  give a Room by its first door alone ("Defiled Crypt" for Defiled Crypt // Cadaver Lab). */
export function nameIndex(cards: Card[]): Map<string, Card> {
  const byName = new Map<string, Card>();
  for (const c of cards) {
    const keys = [c.n, c.n.replace(/ \/\/ /g, '/'), c.n.replace(/ \/\/ /g, ' / ')];
    if (c.f) keys.push(c.f[0]);
    if (c.f && c.k === 'split' && c.f.length === 2) keys.push(`${c.f[0]}/${c.f[1]}`);
    // A single card whose name has a slash in it ("Summon: Choco/Mog"): tournament data that keeps only the part before
    // a slash, taking it for a split card, still finds it.
    if (!c.f && /[^/]\/[^/]/.test(c.n)) keys.push(c.n.split('/')[0]);
    for (const k of keys) { const n = norm(k); if (!byName.has(n)) byName.set(n, c); }
  }
  // Other printed names (MTGO lists Spider-Man cards by their Through the Omenpaths names), never shadowing a real name.
  for (const c of cards) if (c.a) for (const k of c.a) { const n = norm(k); if (!byName.has(n)) byName.set(n, c); }
  // Japanese site: Japanese names (whole, and each face) resolve too, never shadowing an English name.
  for (const c of cards) if (c.ja) for (const k of [c.ja, ...c.ja.split(' // ')]) { const n = norm(k); if (!byName.has(n)) byName.set(n, c); }
  // A front face that's also its own card name (rare) keeps the card of that exact name.
  for (const c of cards) byName.set(norm(c.n), c);
  return byName;
}

let dbP: Promise<Db> | null = null;
let dbNow: Db | null = null;
export const dbReady = () => dbNow;
export function loadDb(): Promise<Db> {
  if (!dbP) dbP = (async () => {
    const [cards, sets, meta] = await Promise.all([getJson<Card[]>('core.json'), getJson<Record<string, SetInfo>>('sets.json'), getJson<Db['meta']>('meta.json')]);
    const byId = new Map<string, Card>(cards.map(c => [c.i, c]));
    // Japanese site only: attach each card's Japanese name (ja.json) so search matches and shows it. The English site
    // never downloads the file. If it's missing (older data), everything still works in English.
    if (lang === 'ja') {
      const [ja, jr, ji, kj] = await Promise.all(['ja.json', 'jr.json', 'ji.json', 'kj.json'].map(f => optionalJson<Record<string, any>>(f)));
      for (const [key, map] of [['ja', ja], ['jr', jr], ['ji', ji]] as const) for (const [id, v] of Object.entries(map || {})) { const c = byId.get(id); if (c) c[key] = key === 'jr' ? fold(v) : v; }
      if (kj) setKanjiTable(kj);
    }
    const byName = nameIndex(cards);
    dbNow = { cards, byId, byName, sets, meta };
    return dbNow;
  })().catch(e => { dbP = null; throw e; });
  return dbP;
}

// Card URLs use the card's name (/cards/lightning-bolt; see slug.js). Worked out once per page load from the card list.
let slugs: { db: Db; byId: Map<string, string>; bySlug: Map<string, string> } | null = null;
function slugIndex(db: Db) {
  if (slugs?.db !== db) { const byId = cardSlugs(db.cards); slugs = { db, byId, bySlug: new Map([...byId].map(([id, s]) => [s, id])) }; }
  return slugs;
}
/** A card's page: /cards/<slug>, or /cards/<oracle id> before the card list has loaded (that address still works). */
export const cardPath = (c: { i: string }) => `/cards/${(dbNow && slugIndex(dbNow).byId.get(c.i)) || c.i}`;
/** The card for the last part of a /cards/ address: its slug, or its oracle id (older links). */
export const cardByKey = (db: Db, key: string): Card | undefined => (UUID_RE.test(key) ? db.byId.get(key) : db.byId.get(slugIndex(db).bySlug.get(key) || ''));

export function findCard(db: Db, name: string): Card | undefined {
  const n = norm(name);
  return db.byName.get(n) || db.byName.get(n.replace(/\s*\/\/?\s*/g, ' // ')) || db.byName.get(n.replace(/ \(.*\)$/, ''));
}

let textP: Promise<Record<string, CardText>> | null = null;
export const loadText = () => (textP ||= getJson<Record<string, CardText>>('text.json').catch(e => { textP = null; throw e; }));
export async function cardText(oid: string): Promise<CardText | undefined> { return (await loadText())[oid]; }

const shards = new Map<string, Promise<Record<string, Printing[]>>>();
const shard = (k: string) => {
  if (!shards.has(k)) shards.set(k, getJson<Record<string, Printing[]>>(`p/${k}.json`).catch(e => { shards.delete(k); throw e; }));
  return shards.get(k)!;
};
/** Every printing of a card, newest first. */
export async function printingsOf(oid: string): Promise<Printing[]> { return (await shard(oid.slice(0, 2)))[oid] || []; }
/** Printings for many cards at once (one request per shard). */
export async function printingsFor(oids: string[]): Promise<Map<string, Printing[]>> {
  const keys = [...new Set(oids.map(o => o.slice(0, 2)))];
  const got = await Promise.all(keys.map(k => shard(k)));
  const out = new Map<string, Printing[]>();
  for (const s of got) for (const o of oids) if (s[o]) out.set(o, s[o]);
  return out;
}
export async function findPrinting(oid: string, pid: string): Promise<Printing | undefined> {
  return (await printingsOf(oid)).find(p => p.id === pid);
}

/** One official ruling: [published date, 'w' (Wizards) or 's' (Scryfall), text]. */
export type Ruling = [string, 'w' | 's', string];
const rshards = new Map<string, Promise<Record<string, Ruling[]>>>();
/** A card's rulings, oldest first (empty when there are none). */
export async function rulingsOf(oid: string): Promise<Ruling[]> {
  const k = oid.slice(0, 2);
  if (!rshards.has(k)) rshards.set(k, getJson<Record<string, Ruling[]>>(`r/${k}.json`).catch(e => { rshards.delete(k); throw e; }));
  return (await rshards.get(k)!)[oid] || [];
}

/** The Comprehensive Rules (scripts/rules.mjs): rules are [number, text, examples?]. */
export type RulesDoc = {
  unavailable?: boolean; effective: string; source: string;
  sections: [string, string][]; chapters: [string, string][]; rules: [string, string, string[]?][]; glossary: [string, string][];
};
let rulesP: Promise<RulesDoc> | null = null;
export const loadRules = () => (rulesP ||= getJson<RulesDoc>('rules.json').catch(e => { rulesP = null; throw e; }));
let kwP: Promise<Record<string, string>> | null = null;
/** Keyword (lower case) → its rule number, for linking card keywords to the rules. */
export const loadRuleKeywords = () => (kwP ||= getJson<Record<string, string>>('rules-kw.json').catch(() => { kwP = null; return {}; }));

/** The tournament policy documents (scripts/policy.mjs): JAR, MTR and IPG. A block is [kind, text]. */
export type PolicyBlock = ['p' | 'h' | 'li' | 'pre', string];
export type PolicySection = { n: string; title: string; level: 1 | 2; penalty?: string; blocks: PolicyBlock[] };
export type PolicyDocId = 'jar' | 'mtr' | 'ipg';
export type PolicyDoc = { id: PolicyDocId; short: string; title: string; effective?: string; source: string; unavailable?: boolean; sections: PolicySection[] };
export type PolicyData = { index: string; docs: PolicyDoc[] };
let policyP: Promise<PolicyData> | null = null;
export const loadPolicy = () => (policyP ||= getJson<PolicyData>('policy.json').catch(e => { policyP = null; throw e; }));

/* ---------------- images ---------------- */
export type ImgSize = 'small' | 'normal' | 'large' | 'art_crop' | 'png';
export function imgUrl(pid: string | undefined, size: ImgSize = 'normal', back = false): string {
  if (!pid || !/^[0-9a-f]{8}-/.test(pid)) return '';
  const ext = size === 'png' ? 'png' : 'jpg';
  return `https://cards.scryfall.io/${size}/${back ? 'back' : 'front'}/${pid[0]}/${pid[1]}/${pid}.${ext}`;
}
export const setIcon = (code: string, sets?: Record<string, SetInfo>) => `https://svgs.scryfall.io/sets/${(sets?.[code]?.i || code + '.svg')}`;
