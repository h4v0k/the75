// Decklists read from screenshots. Built around the "Fireshoes format": the MTGO decklist page layout that
// @Fireshoes posts for every Challenge top 8 on X (player and finish, event, date, then two columns of
// "4 Card Name" lines grouped as "Creature (26)", "Land (22)" and so on, a "60 Cards" total and a
// "Sideboard (15)" block). Plain screenshots of any "count name" list work too.
//
// OCR mangles a letter here and there and runs the two columns together on one line, so each line is split
// at every count, the section labels are dropped, and every name is matched to the closest real card.
import { t } from './i18n';

export type ShotEntry = { qty: number; name: string; raw: string; matched: boolean };
export type DeckShot = {
  player?: string;
  finish?: string;      // "1st"
  event?: string;       // "Modern Showcase Challenge"
  date?: string;        // as printed, e.g. "10/17/2026"
  format?: string;      // a format word found in the event name, e.g. "modern"
  name: string;         // a deck name built from the above
  main: ShotEntry[];
  side: ShotEntry[];
  expectedMain?: number; // from "60 Cards" / the section totals
  expectedSide?: number; // from "Sideboard (15)"
  unread: string[];      // lines that looked like cards but had no count
  fireshoes: boolean;    // the header and section layout were recognised
};

/* ---------------- matching names to cards ---------------- */

const squash = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i), cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i; let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

export type NameMatcher = (raw: string) => { name: string; score: number } | null;

/** Closest card name to an OCR'd one: exact (ignoring punctuation and case) first, then by edit distance
 *  among names sharing most letter pairs. Returns null when nothing is close enough to trust. */
export function nameMatcher(names: Iterable<string>): NameMatcher {
  const exact = new Map<string, string>();
  const keys: string[] = [], out: string[] = [];
  const index = new Map<string, number[]>();
  for (const n of names) {
    const k = squash(n);
    if (k.length < 2 || exact.has(k)) continue;
    exact.set(k, n);
    const id = keys.length; keys.push(k); out.push(n);
    for (const g of new Set(grams(k))) { let l = index.get(g); if (!l) index.set(g, l = []); l.push(id); }
  }
  const cache = new Map<string, { name: string; score: number } | null>();
  return (raw: string) => {
    const q = squash(raw);
    if (q.length < 3) return null;
    if (exact.has(q)) return { name: exact.get(q)!, score: 1 };
    if (cache.has(q)) return cache.get(q)!;
    const qg = [...new Set(grams(q))];
    const hits = new Map<number, number>();
    for (const g of qg) for (const id of index.get(g) || []) hits.set(id, (hits.get(id) || 0) + 1);
    const pool = [...hits].filter(([id, h]) => 2 * h / (qg.length + new Set(grams(keys[id])).size) >= 0.45)
      .sort((a, b) => b[1] - a[1]).slice(0, 40);
    let best: { name: string; score: number } | null = null, second = 0;
    const max = Math.max(1, Math.floor(q.length * 0.25));
    for (const [id] of pool) {
      const d = lev(q, keys[id], max);
      if (d > max) continue;
      const score = 1 - d / Math.max(q.length, keys[id].length);
      if (!best || score > best.score) { second = best?.score || 0; best = { name: out[id], score }; }
      else if (score > second) second = score;
    }
    // Two equally close cards means we can't tell which it was.
    const r = best && best.score >= 0.75 && best.score > second ? best : null;
    cache.set(q, r);
    return r;
  };
}
function grams(k: string): string[] { const g: string[] = []; for (let i = 0; i < k.length - 1; i++) g.push(k.slice(i, i + 2)); return g; }

/* ---------------- reading the text ---------------- */

const SECTION = /\b(?:creatures?|lands?|enchantments?|instants?|sorcer(?:y|ies)|artifacts?|planeswalkers?|battles?|kindred|tribal|others?|spells?|companions?|main ?deck|maindeck|commanders?)\s*[({\[]\s*\d{1,3}\s*[)}\]]/gi;
const SIDE = /\bs[il1|]de ?b[o0]ard\b\s*(?:[({\[]\s*(\d{1,3})\s*[)}\]])?/i;
const TOTAL = /\b(\d{2,3})\s*cards?\b/i;
const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'];
const ORD = /\(\s*(\d{1,3})\s*(?:st|nd|rd|th)\s*place\s*\)|\b(\d{1,3})(?:st|nd|rd|th)\s+place\b/i;

const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase()).replace(/\b(Of|The|And|To|A)\b/g, (m, w, i) => (i ? w.toLowerCase() : w));
const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

/** Splits one OCR'd line into "count name" pieces. Two columns read as one line come back as two pieces. */
export function splitEntries(line: string): { qty: number; text: string }[] {
  // Stray marks OCR puts in front of a count ("‘8 Ocelot", "$3 Guide", "{3 Obsidian").
  const s = ' ' + line.replace(/[|‘’'"“”$§{}\[\]«»•·*~]+(?=\d)/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const re = /\s(\d{1,2})\s?x?\.?\s*(?=[A-Za-zÆæ])/g;
  const cuts: { at: number; end: number; qty: number }[] = [];
  for (let m; (m = re.exec(s));) cuts.push({ at: m.index, end: m.index + m[0].length, qty: +m[1] });
  return cuts.map((c, i) => ({ qty: c.qty, text: s.slice(c.end, cuts[i + 1]?.at ?? s.length).trim() }))
    .filter(p => p.qty > 0 && p.qty <= 60 && /[a-z]{2}/i.test(p.text));
}

/** The longest leading run of words that is a real card: drops junk OCR glued on after a name. */
export function matchName(text: string, match: NameMatcher): { name: string; matched: boolean } {
  const words = text.replace(/[^\p{L}\p{N}'’,\-/ ]+/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 9);
  for (let k = words.length; k >= 1; k--) {
    const cand = words.slice(0, k).join(' ').replace(/[,\-/]+$/, '');
    if (squash(cand).length < 3) continue;
    const m = match(cand);
    if (m) return { name: m.name, matched: true };
  }
  return { name: words.join(' ').replace(/[,\-/]+$/, '') || text, matched: false };
}

/** Reads OCR text of a decklist screenshot into a main deck and sideboard. */
export function parseDeckShot(text: string, match: NameMatcher): DeckShot {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const main: ShotEntry[] = [], side: ShotEntry[] = [], unread: string[] = [], head: string[] = [];
  let inSide = false, started = false, sections = 0, sectionSum = 0;
  let expectedMain: number | undefined, expectedSide: number | undefined;
  for (const raw of lines) {
    let line = raw;
    for (const m of line.matchAll(SECTION)) { sections++; sectionSum += +(m[0].match(/(\d{1,3})\s*[)}\]]$/)?.[1] || 0); started = true; }
    line = line.replace(SECTION, ' ');
    const sb = line.match(SIDE);
    if (sb) {
      inSide = true; started = true;
      if (sb[1]) expectedSide = +sb[1];
      line = line.replace(SIDE, ' ');
    }
    const tot = line.match(TOTAL);
    if (tot && started) { expectedMain = +tot[1]; line = line.replace(TOTAL, ' '); }
    const parts = splitEntries(line);
    if (!parts.length) {
      if (!started) head.push(raw);
      else if (/[a-z]{3}/i.test(line)) {
        // A card whose count OCR lost: worth telling the player about, but only if it really is a card.
        const m = matchName(line.trim(), match);
        if (m.matched) unread.push(m.name);
      }
      continue;
    }
    started = true;
    for (const p of parts) {
      const { name, matched } = matchName(p.text, match);
      (inSide ? side : main).push({ qty: p.qty, name, raw: p.text, matched });
    }
  }
  if (expectedMain === undefined && sections) expectedMain = sectionSum;

  // Header: player (finish), event, date.
  let player: string | undefined, finish: string | undefined, event: string | undefined, date: string | undefined;
  for (const h of head) {
    const d = h.match(/\b(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\b/);
    if (d && !date) { date = d[1]; continue; }
    const o = h.match(ORD);
    if (o && !player) {
      finish = ordinal(+(o[1] || o[2]));
      player = h.replace(ORD, '').replace(/[()]/g, '').trim() || undefined;
      continue;
    }
    if (/^(?:decklist|stats|sort by|overview)\b/i.test(h) || !/[a-z]{3}/i.test(h)) continue;
    if (!event && (player || /challenge|league|qualifier|showcase|preliminary|championship|open|super|cup|\bevent\b/i.test(h))) event = h.replace(/[^\p{L}\p{N} '&:-]+/gu, '').trim();
    else if (!player) player = h.replace(/[^\p{L}\p{N}_ .-]+/gu, '').trim();
  }
  const fmt = event && FORMATS.find(f => new RegExp(`\\b${f}\\b`, 'i').test(event!));
  const evName = event ? title(event) : '';
  const name = [player, evName].filter(Boolean).join(' · ') + (finish ? ` (${finish})` : '');
  return {
    player, finish, event: evName || undefined, date, format: fmt || undefined,
    name: name.slice(0, 80), main, side, expectedMain, expectedSide, unread,
    fireshoes: sections >= 2 && !!(player || event),
  };
}

/** The read deck as a plain list the importer understands. */
export function shotToText(d: DeckShot): string {
  const row = (e: ShotEntry) => `${e.qty} ${e.name}`;
  return `Deck\n${d.main.map(row).join('\n')}\n\nSideboard\n${d.side.map(row).join('\n')}\n`;
}

/** A warning when the count we read doesn't add up to what the screenshot says. */
export function shotCheck(d: DeckShot): string | undefined {
  const m = d.main.reduce((n, e) => n + e.qty, 0), s = d.side.reduce((n, e) => n + e.qty, 0);
  const bad: string[] = [];
  if (d.expectedMain && m !== d.expectedMain) bad.push(`${m} of ${d.expectedMain} main deck cards`);
  if (d.expectedSide && s !== d.expectedSide) bad.push(`${s} of ${d.expectedSide} sideboard cards`);
  return bad.length ? `Read ${bad.join(' and ')} from the screenshot; check the list` : undefined;
}

/** A matcher over every card name and front-face name in the card data. Built once per page. */
let dbMatcher: { cards: unknown; m: NameMatcher } | null = null;
export function cardMatcher(db: { cards: { n: string; f?: string[]; k?: string }[] }): NameMatcher {
  if (dbMatcher?.cards === db.cards) return dbMatcher.m;
  const names: string[] = [];
  for (const c of db.cards) { names.push(c.n); if (c.f && c.k !== 'split') names.push(c.f[0]); }
  dbMatcher = { cards: db.cards, m: nameMatcher(names) };
  return dbMatcher.m;
}

export const UNSUPPORTED_SHOT = t('Unsupported screenshot format. the75 reads text decklists: Fireshoes-format posts, MTGO decklist pages, or any screenshot of “4 Card Name” lines. This one couldn’t be read; paste the list or use the deck’s link instead.');

/** Whether what we read is really a decklist. Card-picture layouts give OCR mana costs and art to chew on,
 *  which turns into a handful of junk "cards"; those get one clear error instead of a broken deck. */
export function shotSupported(d: DeckShot): boolean {
  const all = [...d.main, ...d.side];
  if (!all.length) return false;
  const matched = all.filter(e => e.matched);
  const share = matched.length / all.length;
  const qty = matched.reduce((n, e) => n + e.qty, 0);
  if (d.fireshoes) return share >= 0.6 && qty >= 20;
  return share >= 0.7 && qty >= 30 && matched.length >= 8;
}

/* ---------------- card-picture layouts: deck approximation ---------------- */
// Stacks and grids of card pictures carry no counts, so they can't be read as a list. Their header usually
// still says who played it and where ("JUND SACRIFICE by Pafru / 1st at MTGO Pioneer Challenge 32 #12854489
// — 7-2"), and OCR can pick out some names from the cards' title bars. With those we find the actual list
// in MetaScout's tournament results, or failing that the closest archetype's winningest list. Either way
// it's an approximation of the picture, and it's labelled as one.

/** Card names that show up somewhere in the OCR text (title bars of card pictures). */
export function seenCards(text: string, match: NameMatcher): string[] {
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const words = line.split(/[^A-Za-z',\-]+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      for (let k = Math.min(6, words.length - i); k >= 1; k--) {
        const cand = words.slice(i, i + k).join(' ');
        if (squash(cand).length < 5) continue;
        const m = match(cand);
        if (m && m.score >= 0.8) { seen.add(m.name); i += k - 1; break; }
      }
    }
  }
  return [...seen];
}

/** How many times each card name shows up: in a card-picture stack, each copy shows its own title bar. */
export function seenCounts(text: string, match: NameMatcher): Map<string, number> {
  const n = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) for (const name of seenCards(line, match)) n.set(name, (n.get(name) || 0) + 1);
  return n;
}

/** Card-type totals some deck images print (MTGGoldfish: "Land 22  Creature 8  Sorcery 11 …"). */
export function shotTypeTotals(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/\b(lands?|creatures?|sorcer(?:y|ies)|instants?|planeswalkers?|artifacts?|enchantments?|battles?)\s+(\d{1,2})\b/gi)) {
    const k = m[1].toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
    if (!(k in out)) out[k] = +m[2];
  }
  return Object.keys(out).length >= 3 ? out : {};
}

export type ShotHeader = { eventNo?: string; record?: string; finish?: number; player?: string; deckName?: string; format?: string };
/** What a picture layout's header says: MTGO event number, record, finish, player and deck name. */
export function shotHeader(text: string): ShotHeader {
  const all = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  // The header is usually first, but a phone screenshot has the status bar and app above it: start at the line
  // with the MTGO event number ("… #12854489 — 7-2") if there is one, taking the line before it too (deck by player).
  const at = all.findIndex(l => /#\s?\d{6,10}\b/.test(l));
  const top = (at > 0 ? all.slice(at - 1, at + 5) : all.slice(0, 6)).join('\n');
  const h: ShotHeader = {};
  h.eventNo = top.match(/#\s?(\d{6,10})\b/)?.[1];
  h.record = top.match(/(?:^|[\s—–-])(\d{1,2})\s?-\s?(\d{1,2})(?:\s?-\s?(\d))?\s*$/m)?.slice(1).filter(Boolean).join('-');
  const fin = top.match(/\b(\d{1,3})(?:st|nd|rd|th)\b/i)?.[1];
  if (fin) h.finish = +fin;
  const by = top.match(/^(.{3,40}?)\s+(?:by|ty|bv|hy|8y)\s+([A-Za-z0-9_.\-]{2,24})/im);
  if (by) { h.deckName = title(by[1].replace(/[^A-Za-z0-9 '\-]/g, '').trim()); h.player = by[2]; }
  else {
    // MTGGoldfish images: the deck name alone on the first line ("Azorius Chant"), format and price under it.
    // Art behind the title can add junk in front, so take the Title Case words that end the line above the format.
    const t = top.match(/((?:[A-Z][a-z'’]+|[0-9]c)(?: (?:[A-Z][a-z'’]+|of|the)){0,4})[^\S\n]*\n(?:[^\n]{0,15}\n){0,2}[^\n]*\b(?:[Ss]tandard|[Pp]ioneer|[Mm]odern|[Ll]egacy|[Vv]intage|[Pp]auper|[Pp]remodern)\b/);
    if (t) h.deckName = t[1];
  }
  h.format = FORMATS.find(f => new RegExp(`\\b${f}\\b`, 'i').test(top));
  return h;
}

export type ApproxDeps = {
  match: NameMatcher;
  eventByNumber: (num: string) => Promise<{ id: string; name: string; format: string } | null>;
  eventDecks: (eventId: string) => Promise<{ id: string; player: string; finish: number | null; record: string }[]>;
  deck: (id: string) => Promise<{ id: string; player: string; record: string; main: Record<string, number>; side: Record<string, number> } | null>;
  /** Recent lists in a format holding the most of these cards (MetaScout's shot_candidates). */
  searchLists?: (format: string, cards: string[]) => Promise<{ id: string; event_id: string; player: string; finish: number | null; record: string; main: Record<string, number>; side: Record<string, number>; hits: number }[]>;
  /** The main type of a card as deck images group it: land, creature, planeswalker, instant, sorcery… */
  typeOf?: (name: string) => string | undefined;
  eventName?: (eventId: string) => Promise<string | undefined>;
  /** The closest archetype's winningest list for these cards, if there is a close one. */
  archetypeList: (format: string, cards: string[]) => Promise<{ archId: number; archName: string; deckId: string; event: string; finish: string } | null>;
};
export type Approx = {
  kind: 'player' | 'archetype';
  main: Record<string, number>; side: Record<string, number>;
  name: string; format?: string; source: string;
  note: string;   // the label and the detail, for the import list
  detail: string; // what we matched and how, kept as the deck's description
  seen: number;  // card names read from the picture
};
export const APPROX_LABEL = 'Unsupported screenshot format · deck approximation';
const withLabel = (detail: string) => ({ detail, note: `${APPROX_LABEL}. ${detail}` });
/** The tournament list an approximated deck was built from, from its stored source. */
export function approxSource(source: string | undefined): { kind: 'player' | 'archetype'; listId: string } | null {
  const m = (source || '').match(/^approx:(metascout|arch:\d+|list):(.+)$/);
  return m ? { kind: m[1] === 'metascout' ? 'player' : 'archetype', listId: m[2] } : null;
}

const nameSim = (a: string, b: string) => {
  const x = squash(a), y = squash(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const m = Math.max(x.length, y.length);
  return 1 - lev(x, y, m) / m;
};

/** A deck approximation for a card-picture screenshot, or null when there's nothing to go on. */
export type EventList = { id: string; player: string; record: string; event: string; format: string; name: string; main: Record<string, number>; side: Record<string, number> };

/** The published list for the deck in a screenshot, when its header names an MTGO event ("#12854489") and the
 *  player in it can be told apart: by name, by a record no one else in that event has, or by the card names we
 *  could read. This is the tournament's own list, so it's exact; null when we can't be sure which deck it is. */
export async function eventListMatch(text: string, deps: Pick<ApproxDeps, 'match' | 'eventByNumber' | 'eventDecks' | 'deck'>): Promise<EventList | null> {
  const h = shotHeader(text);
  if (!h.eventNo) return null;
  const seen = seenCards(text, deps.match);
  const overlap = (d: { main: Record<string, number>; side: Record<string, number> }) => {
    if (!seen.length) return 0;
    const names = new Set([...Object.keys(d.main), ...Object.keys(d.side)].map(squash));
    return seen.filter(n => names.has(squash(n))).length / seen.length;
  };
  const ev = await deps.eventByNumber(h.eventNo).catch(() => null);
  if (!ev) return null;
  const field = await deps.eventDecks(ev.id).catch(() => []);
  const ranked = field.map(d => ({ d, s: (h.player ? 3 * nameSim(h.player, d.player) : 0) + (h.record && d.record === h.record ? 2 : 0) + (h.finish && d.finish === h.finish ? 0.5 : 0) }))
    .sort((a, b) => b.s - a.s).slice(0, 4);
  let best: { d: NonNullable<Awaited<ReturnType<ApproxDeps['deck']>>>; ov: number; ps: number; score: number } | null = null;
  for (const { d, s } of ranked) {
    const full = await deps.deck(d.id).catch(() => null);
    if (!full) continue;
    const ov = overlap(full), score = s + 4 * ov;
    if (!best || score > best.score) best = { d: full, score, ov, ps: h.player ? nameSim(h.player, full.player) : 0 };
  }
  if (!best || Object.values(best.d.main || {}).reduce((n, q) => n + q, 0) < 40) return null;
  const uniqueRecord = !!h.record && best.d.record === h.record && field.filter(d => d.record === h.record).length === 1;
  const sure = (seen.length >= 3 && best.ov >= 0.5) || uniqueRecord || (best.ps >= 0.8 && (!h.record || best.d.record === h.record));
  if (!sure) return null;
  return {
    id: best.d.id, player: best.d.player, record: best.d.record, event: ev.name, format: ev.format,
    name: [h.deckName, best.d.player].filter(Boolean).join(' · ').slice(0, 80) || `${best.d.player} · ${ev.name}`,
    main: best.d.main, side: best.d.side,
  };
}

export async function approximateShot(text: string, deps: ApproxDeps, fallbackFormat?: string): Promise<Approx | null> {
  const h = shotHeader(text);
  const seen = seenCards(text, deps.match);
  const full60 = (d: { main: Record<string, number> } | null | undefined) => !!d && Object.values(d.main || {}).reduce((n, q) => n + q, 0) >= 40;
  // 1. The player's own list from that event.
  const hit = await eventListMatch(text, deps);
  if (hit) {
    return {
      kind: 'player', main: hit.main, side: hit.side, format: hit.format, name: hit.name,
      source: `approx:metascout:${hit.id}`, seen: seen.length,
      ...withLabel(`Matched to ${hit.player}’s ${hit.record} list from ${hit.event} in MTGO’s results, using the event number${seen.length ? ` and ${seen.length} card names read from the picture` : ''}. Check it against your screenshot.`),
    };
  }
  // 2. The closest real list from recent results: holds the most of the cards we could read, then matches the
  //    image's type totals and copy counts best.
  const format = h.format || fallbackFormat;
  if (format && seen.length >= 5 && deps.searchLists) {
    const cands = (await deps.searchLists(format, seen).catch(() => [])).filter(full60);
    const totals = shotTypeTotals(text), counts = seenCounts(text, deps.match);
    const typeGap = (d: { main: Record<string, number>; side: Record<string, number> }) => {
      if (!deps.typeOf || !Object.keys(totals).length) return 0;
      const have: Record<string, number> = {};
      for (const b of [d.main, d.side]) for (const [n, q] of Object.entries(b)) { const t = deps.typeOf(n); if (t) have[t] = (have[t] || 0) + q; }
      return Object.keys(totals).reduce((g, k) => g + Math.abs((have[k] || 0) - totals[k]), 0);
    };
    const countGap = (d: { main: Record<string, number>; side: Record<string, number> }) => {
      let g = 0;
      for (const [n, c] of counts) { const q = (d.main[n] || 0) + (d.side[n] || 0); if (c > q) g += c - q; }
      return g;
    };
    const scored = cands.map(d => ({ d, s: 10 * d.hits - typeGap(d) - 0.5 * countGap(d) - 0.01 * (d.finish || 64) })).sort((a, b) => b.s - a.s);
    const best = scored[0]?.d;
    if (best && best.hits / seen.length >= 0.7) {
      const ev = (await deps.eventName?.(best.event_id).catch(() => undefined)) || 'a recent event';
      return {
        kind: 'archetype', main: best.main, side: best.side, format,
        name: (h.deckName || `${best.player}'s list`).slice(0, 80),
        source: `approx:list:${best.id}`, seen: seen.length,
        ...withLabel(`We couldn’t find this exact list, so this is the closest one in recent results: ${best.player}’s ${best.record} list from ${ev}. It has ${best.hits} of the ${seen.length} cards we could read from the picture${Object.keys(totals).length ? ' and the closest card-type totals' : ''}. A few counts and flex slots may differ from your screenshot.`),
      };
    }
  }
  // 3. The closest archetype's winningest list.
  if (format && seen.length >= 6) {
    const a = await deps.archetypeList(format, seen).catch(() => null);
    const full = a && await deps.deck(a.deckId).catch(() => null);
    if (a && full && full60(full)) {
      return {
        kind: 'archetype', main: full.main, side: full.side, format,
        name: (h.deckName || a.archName).slice(0, 80),
        source: `approx:arch:${a.archId}:${full.id}`, seen: seen.length,
        ...withLabel(`We couldn’t find this exact list, so this is the winningest ${a.archName} list (${a.finish} at ${a.event}), picked because ${seen.length} card names read from the picture match that archetype. Counts and flex slots will differ from your screenshot.`),
      };
    }
  }
  return null;
}
