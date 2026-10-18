// Decklists read from screenshots. Built around the "Fireshoes format": the MTGO decklist page layout that
// @Fireshoes posts for every Challenge top 8 on X (player and finish, event, date, then two columns of
// "4 Card Name" lines grouped as "Creature (26)", "Land (22)" and so on, a "60 Cards" total and a
// "Sideboard (15)" block). Plain screenshots of any "count name" list work too.
//
// OCR mangles a letter here and there and runs the two columns together on one line, so each line is split
// at every count, the section labels are dropped, and every name is matched to the closest real card.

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

export const UNSUPPORTED_SHOT = 'Unsupported screenshot format. the75 reads text decklists: Fireshoes-format posts, MTGO decklist pages, or any screenshot of “4 Card Name” lines. Card-picture layouts (stacks or grids of card images) can’t be read yet; paste the list or use the deck’s link instead.';

/** Whether what we read is really a decklist. Card-picture layouts give OCR mana costs and art to chew on,
 *  which turns into a handful of junk "cards"; those get one clear error instead of a broken deck. */
export function shotSupported(d: DeckShot): boolean {
  const all = [...d.main, ...d.side];
  if (!all.length) return false;
  const matched = all.filter(e => e.matched);
  const share = matched.length / all.length;
  const qty = matched.reduce((n, e) => n + e.qty, 0);
  if (d.fireshoes) return share >= 0.6;
  return share >= 0.7 && qty >= 30 && matched.length >= 8;
}
