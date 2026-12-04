// Builds the card database the site ships with, from Scryfall's daily bulk file.
//
//   node scripts/cards.mjs                 download from Scryfall and write data-build/
//   node scripts/cards.mjs --file x.json   use a local copy of the bulk file instead
//                          --rulings r.json  and of the rulings file (otherwise rulings are left empty)
//
// Output (data-build/, copied into dist/data/<version>/ by build.mjs):
//   core.json        one row per card (oracle): name, cost, type, colors, legality, default printing
//   text.json        rules text, power/toughness, loyalty and faces, loaded only when needed
//   sets.json        set code -> name, type, date, icon
//   p/<xx>.json      every printing, grouped by the first two hex digits of the card's oracle id
//   r/<xx>.json      official rulings (Wizards and Scryfall), grouped the same way; every shard exists, even if empty
//   jn.json, j/<xx>.json  the rules assistant's card lookup (worker/judgecards.js): name → oracle id, and each card's
//                    rules text with Wizards' own rulings
//   ja.json, jr.json, ji.json, kj.json  Japanese names, their readings, Japanese pictures and the kanji table
//                    (from data-src/, see scripts/names-ja.mjs), loaded only by the Japanese site
//   ids.json         MTGO catalog ids and Arena card ids → the card's row in core.json, for the75 Desktop's log reader
//   meta.json        when the data was made and how big it is
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { judgeName } from '../worker/judgecards.js';

const OUT = 'data-build';
const UA = { 'User-Agent': 'the75/1.0 (deck builder; https://github.com/h4v0k/the75)', Accept: 'application/json' };

// The formats the site covers, in the order of the legality string: the 75-card formats, then cEDH (competitive
// Commander, Scryfall's "commander" legality). New formats go on the end so existing positions never move.
export const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern', 'cedh'];
const SCRYFALL_KEY = { cedh: 'commander' };
const legal = (c, f) => OVERRIDES_FOR(c)?.[SCRYFALL_KEY[f] || f] || c.legalities?.[SCRYFALL_KEY[f] || f];
const OVERRIDES_FOR = c => OVERRIDES.get((c.name || '').toLowerCase());
const LEGAL_CODE = { legal: 'l', banned: 'b', restricted: 'r', not_legal: 'n' };

// Banned & Restricted changes announced since Scryfall's last file (data-src/legality-overrides.json), applied on top of
// Scryfall's legality so a ban is on the site the day it's announced. name (lower case) -> { format: Scryfall status }.
export function loadOverrides(path = new URL('../data-src/legality-overrides.json', import.meta.url)) {
  const m = new Map();
  if (!existsSync(path)) return m;
  for (const x of JSON.parse(readFileSync(path, 'utf8')).changes || []) {
    if (!FORMATS.includes(x.format) || !LEGAL_CODE[x.status === 'legal' ? 'legal' : x.status]) throw new Error(`legality override: bad entry ${JSON.stringify(x)}`);
    const k = x.card.toLowerCase();
    m.set(k, { ...m.get(k), [SCRYFALL_KEY[x.format] || x.format]: x.status });
  }
  return m;
}
const OVERRIDES = loadOverrides();

const SKIP_LAYOUT = new Set(['token', 'double_faced_token', 'emblem', 'art_series', 'vanguard', 'planar', 'scheme', 'augment', 'host', 'reversible_card_token']);
const SKIP_SET_TYPE = new Set(['token', 'memorabilia', 'minigame', 'alchemy', 'treasure_chest', 'vanguard']);
// Sets where the "usual" printing of a card lives, used to pick each card's default art.
const MAIN_SET_TYPE = new Set(['core', 'expansion', 'masters', 'draft_innovation', 'starter', 'commander', 'eternal']);
const RARITY = { common: 'c', uncommon: 'u', rare: 'r', mythic: 'm', special: 's', bonus: 'b' };

const num = v => (v == null || v === '' ? null : Number(v));
const hasImage = c => !!(c.image_uris || c.card_faces?.some(f => f.image_uris));

/** One printing, as stored in p/<xx>.json. Keys are short because there are ~100k of these. */
export function printing(c) {
  const flags = [];
  if (c.promo) flags.push('promo');
  if (c.full_art) flags.push('fullart');
  if (c.border_color === 'borderless') flags.push('borderless');
  for (const fx of c.frame_effects || []) if (['showcase', 'extendedart', 'etched', 'inverted', 'textless'].includes(fx)) flags.push(fx);
  if (c.textless && !flags.includes('textless')) flags.push('textless');
  if (c.frame === '1993' || c.frame === '1997') flags.push('oldframe');
  if (c.promo_types?.includes('serialized')) flags.push('serialized');
  const p = {
    id: c.id,
    s: c.set,
    n: c.collector_number,
    r: RARITY[c.rarity] || 's',
    d: c.released_at,
    a: c.artist || c.card_faces?.[0]?.artist || '',
    // Nonfoil first, so a printing that comes both ways defaults to nonfoil.
    f: ['nonfoil', 'foil', 'etched'].filter(f => (c.finishes || []).includes(f)).map(f => (f === 'nonfoil' ? 'n' : f === 'foil' ? 'f' : 'e')).join(''),
  };
  // The front image lives at cards.scryfall.io/<size>/front/<id[0]>/<id[1]>/<id>.jpg. Double-faced
  // printings have a back image too; split and adventure cards don't.
  if (!c.image_uris && c.card_faces?.[1]?.image_uris) p.b = 1;
  if (flags.length) p.x = flags.join(' ');
  if (c.prices?.usd) p.u = num(c.prices.usd);
  if (c.prices?.usd_foil) p.uf = num(c.prices.usd_foil);
  if (c.prices?.usd_etched) p.ue = num(c.prices.usd_etched);
  if (c.prices?.tix) p.t = num(c.prices.tix);
  if (c.tcgplayer_id) p.g = c.tcgplayer_id;
  if (c.tcgplayer_etched_id) p.ge = c.tcgplayer_etched_id;
  if (!hasImage(c)) p.ni = 1;
  return p;
}

// Sets a card can debut in: never Secret Lair / boxed sets (box), promos, reprint-only masters sets, Alchemy or
// collector products, so a card's original printing is the one from the set it was released in.
const ORIGINAL_SET_TYPE = new Set(['core', 'expansion', 'draft_innovation', 'commander', 'starter', 'funny']);

/** Whether a printing can be a card's default picture: the plain, black-bordered English printing from the set the card
 *  was released in, without showcase / borderless / extended-art / full-art treatments or a promo stamp. */
export function isOriginalCandidate(c) {
  return c.lang === 'en' && !c.digital && !c.promo && hasImage(c) && ORIGINAL_SET_TYPE.has(c.set_type)
    && c.border_color === 'black' && !c.full_art && !c.textless
    && !(c.frame_effects || []).some(f => ['showcase', 'extendedart', 'etched', 'inverted', 'fullart'].includes(f))
    && !(c.promo_types || []).length
    // A foil-only printing (collector boosters, Jumpstart foils) is never the default: decks default to nonfoil.
    && (!c.finishes || c.finishes.includes('nonfoil'));
}

/** Default-picture choice between two printings (each { q, sc, d, n }): the earliest plain printing in the modern frame
 *  (2003 on), so Lightning Bolt shows from Magic 2010 rather than Alpha, then the earliest old-frame one for cards never
 *  printed in the modern frame (first release, then the lowest collector number, the regular version within a set); cards with no such printing
 *  (promo-only, digital-only) fall back to the best-looking printing by score. True when `a` should replace `b`. */
export function betterDefault(a, b) {
  if (!b) return true;
  if (a.q !== b.q) return a.q > b.q;
  if (a.q) {
    if (a.d !== b.d) return a.d < b.d;
    return (parseInt(a.n, 10) || 1e9) < (parseInt(b.n, 10) || 1e9);
  }
  return a.sc > b.sc || (a.sc === b.sc && a.d > b.d);
}

/** How good a printing is as the card's default picture when it has no original printing: a normal-frame printing from
 *  a main set, newest first. */
export function defaultScore(c) {
  let s = 0;
  if (MAIN_SET_TYPE.has(c.set_type)) s += 100;
  if (!c.promo) s += 40;
  if (c.border_color === 'black' || c.border_color === 'white') s += 20;
  if (!(c.frame_effects || []).some(f => ['showcase', 'extendedart', 'etched', 'inverted'].includes(f))) s += 20;
  if (!c.full_art) s += 10;
  if (c.frame === '2015' || c.frame === 'future') s += 10;
  if (c.prices?.usd) s += 5;
  if (!c.finishes || c.finishes.includes('nonfoil')) s += 30; // prefer printings that come nonfoil
  if (hasImage(c)) s += 200;
  if (c.lang === 'en') s += 300;
  return s;
}

const faceNames = c => (c.card_faces?.length ? c.card_faces.map(f => f.name) : [c.name]);

/** The card-level (oracle) row. Uses the first printing seen; rules text is the same on every printing. */
export function oracleRows(c) {
  const faces = c.card_faces || [];
  const front = faces[0] || c;
  const colors = c.colors ?? [...new Set(faces.flatMap(f => f.colors || []))];
  const core = {
    i: c.oracle_id,
    n: c.name,
    m: c.mana_cost ?? faces.map(f => f.mana_cost).filter(Boolean).join(' // '),
    v: c.cmc ?? 0,
    t: c.type_line ?? faces.map(f => f.type_line).join(' // '),
    c: (colors || []).join(''),
    ci: (c.color_identity || []).join(''),
    l: FORMATS.map(f => LEGAL_CODE[legal(c, f)] || 'n').join(''),
    k: c.layout,
  };
  if (faces.length > 1) core.f = faceNames(c);
  // An "any number of copies" card (Relentless Rats, Seven Dwarves' "up to seven").
  const text = (c.oracle_text ?? faces.map(f => f.oracle_text).join('\n')) || '';
  const many = text.match(/A deck can have (any number|up to (\w+)) cards named/i);
  if (many) core.q = many[1].toLowerCase() === 'any number' ? 999 : ({ seven: 7, nine: 9 }[many[2].toLowerCase()] || 4);
  if (/^Basic\b/.test(front.type_line || c.type_line || '')) core.bl = 1;
  if (c.reserved) core.rl = 1;
  // Colors a land (or a spell//land MDFC's land face) can make, for the mana optimizer. Lands only, to keep core.json small.
  if ((/\bLand\b/.test(c.type_line || '') || faces.some(f => /\bLand\b/.test(f.type_line || ''))) && c.produced_mana?.length) core.pm = c.produced_mana.join('');
  if (c.game_changer) core.gc = 1;
  // Popularity (EDHREC rank, lower = more played): the Japanese site's search uses it to put well-known cards first.
  if (c.edhrec_rank) core.pr = c.edhrec_rank;
  const cm = commanderTags(c, front, faces, text);
  if (cm) core.cm = cm;
  const tx = {};
  if (faces.length > 1) {
    tx.faces = faces.map(f => {
      const o = { n: f.name, m: f.mana_cost || '', t: f.type_line || '', x: f.oracle_text || '' };
      if (f.power != null) { o.p = f.power; o.h = f.toughness; }
      if (f.loyalty != null) o.y = f.loyalty;
      if (f.defense != null) o.df = f.defense;
      return o;
    });
  } else {
    tx.x = c.oracle_text || '';
    if (c.power != null) { tx.p = c.power; tx.h = c.toughness; }
    if (c.loyalty != null) tx.y = c.loyalty;
    if (c.defense != null) tx.df = c.defense;
  }
  if (c.keywords?.length) tx.kw = c.keywords;
  // Power and toughness also go in core so searches like pow>=4 don't need text.json.
  const pt = faces.length > 1 ? faces[0] : c;
  if (pt.power != null) { core.p = pt.power; core.h = pt.toughness; }
  if (pt.loyalty != null) core.y = pt.loyalty;
  return { core, text: tx };
}

/**
 * Commander roles, for the cEDH deck rules: "c" can be a commander, then how it pairs with a second one:
 * "p" Partner, "w:<name>" Partner with <name>, "g:<group>" Partner—<group>, "f" Friends forever, "b" Choose a Background, "B" a Background,
 * "d" Doctor's companion, "D" a Doctor. Joined with "|"; absent for cards with no commander role.
 */
export function commanderTags(c, front, faces, text) {
  const type = front.type_line || c.type_line || '';
  const kw = (c.keywords || []).map(k => k.toLowerCase());
  const tags = [];
  if ((/\bLegendary\b/.test(type) && /\bCreature\b/.test(type)) || /can be your commander/i.test(text)) tags.push('c');
  const pw = text.match(/\bPartner with ([^\n(]+?)(?:\s*\(|\n|$)/);
  const pg = text.match(/^Partner\s*[—–-]\s*([^\n(]+?)(?:\s*\(|\n|$)/m); // "Partner—Survivors": pairs only within the group
  if (pw) tags.push('w:' + pw[1].trim());
  else if (pg) tags.push(/^friends forever$/i.test(pg[1].trim()) ? 'f' : 'g:' + pg[1].trim());
  else if (kw.includes('partner') || /^Partner(?:\s*\(|$)/m.test(text)) tags.push('p');
  if (!tags.includes('f') && (kw.includes('friends forever') || /^Friends forever\b/im.test(text))) tags.push('f');
  if (kw.includes('choose a background') || /\bChoose a Background\b/.test(text)) tags.push('b');
  if (/\bBackground\b/.test(type) && /\bEnchantment\b/.test(type)) tags.push('B');
  if (kw.includes("doctor's companion") || /\bDoctor['’]s companion\b/i.test(text)) tags.push('d');
  if (/\bTime Lord Doctor\b/.test(type)) tags.push('D');
  return tags.length ? tags.join('|') : undefined;
}

/** Names a printing shows other than the card's own: a Universes Within name (Through the Omenpaths' "Detect Intrusion" for
 *  Spider-Sense, which is what MTGO lists it as), a printed name, or a flavor name (Godzilla series). English only. */
export function printedAliases(c) {
  if (c.lang && c.lang !== 'en') return [];
  const out = new Set();
  for (const x of [c, ...(c.card_faces || [])]) for (const k of ['printed_name', 'flavor_name']) if (x[k] && x[k] !== x.name) out.add(x[k]);
  if (c.card_faces?.length > 1) for (const k of ['printed_name', 'flavor_name']) {
    const names = c.card_faces.map(f => f[k]);
    if (names.every(Boolean)) out.add(names.join(' // '));
  }
  out.delete(c.name);
  return [...out];
}

export function keep(c) {
  if (!c.oracle_id && !c.card_faces?.[0]?.oracle_id) return false;
  if (c.digital) return false;
  if (c.oversized) return false;
  if (SKIP_LAYOUT.has(c.layout)) return false;
  if (SKIP_SET_TYPE.has(c.set_type)) return false;
  if (c.set_type === 'funny' && !FORMATS.some(f => legal(c, f) && legal(c, f) !== 'not_legal')) return false;
  if (!FORMATS.some(f => legal(c, f) && legal(c, f) !== 'not_legal')) return false;
  return true;
}

async function* lines(src) {
  const rl = createInterface({ input: src, crlfDelay: Infinity });
  for await (const line of rl) yield line;
}

/** One card per line: JSON Lines, or Scryfall's older one-card-per-line JSON array. */
async function* cardsFrom(src) {
  let buf = '';
  for await (let line of lines(src)) {
    line = line.trim();
    if (!line || line === '[' || line === ']') continue;
    if (line.endsWith(',')) line = line.slice(0, -1);
    try { yield JSON.parse(buf + line); buf = ''; }
    catch { buf += line; if (buf.length > 5e6) throw new Error('bulk file is not one card per line'); }
  }
}

async function openBulk() {
  const i = process.argv.indexOf('--file');
  if (i > 0) { const f = process.argv[i + 1]; const s = createReadStream(f); return { stream: f.endsWith('.gz') ? s.pipe(createGunzip()) : s, updated: new Date().toISOString() }; }
  const list = await fetch('https://api.scryfall.com/bulk-data', { headers: UA });
  const body = await list.text();
  if (!list.ok) throw new Error(`Scryfall bulk-data lookup failed (${list.status}): ${body.slice(0, 300)}`);
  const meta = JSON.parse(body).data?.find(d => d.type === 'default_cards');
  // Scryfall now serves the bulk file as gzipped JSON Lines; older entries had a plain JSON array.
  const uri = meta?.jsonl_download_uri || meta?.download_uri;
  if (!uri) throw new Error('Scryfall default_cards entry has no download link: ' + JSON.stringify(meta).slice(0, 400));
  console.log(`downloading ${uri} (${(((meta.compressed_size || meta.size) || 0) / 1e6).toFixed(0)} MB, updated ${meta.updated_at})`);
  const res = await fetch(uri, { headers: UA });
  if (!res.ok) throw new Error(`bulk download failed: ${res.status}`);
  let stream = Readable.fromWeb(res.body);
  if (/\.gz$/.test(new URL(uri).pathname) && res.headers.get('content-encoding') !== 'gzip') stream = stream.pipe(createGunzip());
  return { stream, updated: meta.updated_at };
}

/** Scryfall's rulings bulk file as a stream, or null with --file and no --rulings. */
async function openRulings() {
  const i = process.argv.indexOf('--rulings');
  if (i > 0) { const f = process.argv[i + 1]; const st = createReadStream(f); return f.endsWith('.gz') ? st.pipe(createGunzip()) : st; }
  if (process.argv.includes('--file')) return null;
  const list = await fetch('https://api.scryfall.com/bulk-data', { headers: UA });
  if (!list.ok) throw new Error(`Scryfall bulk-data lookup failed (${list.status})`);
  const meta = (await list.json()).data?.find(d => d.type === 'rulings');
  const uri = meta?.jsonl_download_uri || meta?.download_uri;
  if (!uri) throw new Error('Scryfall has no rulings bulk file');
  const res = await fetch(uri, { headers: UA });
  if (!res.ok) throw new Error(`rulings download failed: ${res.status}`);
  let stream = Readable.fromWeb(res.body);
  if (/\.gz$/.test(new URL(uri).pathname) && res.headers.get('content-encoding') !== 'gzip') stream = stream.pipe(createGunzip());
  return stream;
}

/** Rulings for the cards we keep: oracle id → [published date, 'w' (Wizards) or 's' (Scryfall), text], oldest first. */
async function loadRulings(keepIds) {
  const src = await openRulings();
  const out = new Map();
  if (!src) return out;
  for await (const r of cardsFrom(src)) {
    if (!r?.oracle_id || !keepIds.has(r.oracle_id) || !r.comment) continue;
    if (!out.has(r.oracle_id)) out.set(r.oracle_id, []);
    out.get(r.oracle_id).push([r.published_at || '', r.source === 'wotc' ? 'w' : 's', r.comment]);
  }
  for (const list of out.values()) list.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

/** The rules assistant's card lookup: simplified names (and face names) → oracle id, and per-card text + Wizards' rulings. */
export async function writeJudgeCards(rows, text, rulings, out = OUT) {
  const jn = {};
  for (const row of rows) {
    if (row.bl) continue; // basic lands: never worth looking up, and "Island" is a word in many questions
    for (const name of [row.n, ...(row.f || [])]) { const k = judgeName(name); if (k && !(k in jn)) jn[k] = row.i; }
  }
  await writeFile(`${out}/jn.json`, JSON.stringify(jn));
  await mkdir(`${out}/j`, { recursive: true });
  const shards = new Map(Array.from({ length: 256 }, (_, i) => [i.toString(16).padStart(2, '0'), {}]));
  for (const row of rows) {
    const { kw, ...tx } = text[row.i] || {};
    const w = (rulings.get(row.i) || []).filter(r => r[1] === 'w').map(r => [r[0], r[2]]);
    shards.get(row.i.slice(0, 2))[row.i] = { n: row.n, m: row.m, t: row.t, ...tx, ...(w.length ? { r: w } : {}) };
  }
  for (const [k, v] of shards) await writeFile(`${out}/j/${k}.json`, JSON.stringify(v));
}

async function loadSets() {
  if (process.argv.includes('--file')) return null;
  const res = await fetch('https://api.scryfall.com/sets', { headers: UA });
  if (!res.ok) throw new Error(`sets lookup failed: ${res.status}`);
  return (await res.json()).data;
}

export async function run() {
  const t0 = Date.now();
  // Cloudflare's build may run the build twice (its build step, then wrangler's); don't download twice.
  if (!process.argv.includes('--file') && !process.argv.includes('--force') && existsSync(`${OUT}/meta.json`)) {
    const { readFile } = await import('node:fs/promises');
    const built = JSON.parse(await readFile(`${OUT}/meta.json`, 'utf8')).built;
    if (Date.now() - new Date(built).getTime() < 30 * 60e3 && (process.env.CI || process.env.WORKERS_CI)) { console.log(`cards: reusing ${OUT}/ from ${built}`); return; }
  }
  const { stream, updated } = await openBulk();
  const core = new Map(), text = {}, best = new Map(), prints = new Map(), usedSets = new Map();
  let seen = 0, kept = 0;
  // Other names a decklist may use for a card (see printedAliases), and cards that exist only on MTGO/Arena.
  const aliases = new Map(), digitalOnly = new Map();
  // Client card ids (every printing, digital ones included) → oracle id, for the desktop tracker's log reading.
  const mtgoIds = new Map(), arenaIds = new Map();
  const add = (c, oid) => {
    if (!core.has(oid)) { const r = oracleRows({ ...c, oracle_id: oid }); core.set(oid, r.core); text[oid] = r.text; }
    // 2: original-style printing in the modern frame (2003+); 1: one in the old frame; 0: neither.
    const cand = { q: isOriginalCandidate(c) ? (c.frame === '1993' || c.frame === '1997' ? 1 : 2) : 0, sc: defaultScore(c), d: c.released_at || '', n: c.collector_number || '', id: c.id };
    if (betterDefault(cand, best.get(oid))) best.set(oid, cand);
    if (!prints.has(oid)) prints.set(oid, []);
    prints.get(oid).push(printing(c));
    if (!usedSets.has(c.set)) usedSets.set(c.set, { n: c.set_name, t: c.set_type, d: c.released_at });
  };
  for await (const c of cardsFrom(stream)) {
    seen++;
    const oid = c.oracle_id || c.card_faces?.[0]?.oracle_id;
    if (oid && !SKIP_LAYOUT.has(c.layout)) for (const a of printedAliases(c)) { if (!aliases.has(oid)) aliases.set(oid, new Set()); aliases.get(oid).add(a); }
    if (oid) { for (const k of ['mtgo_id', 'mtgo_foil_id']) if (c[k]) mtgoIds.set(c[k], oid); if (c.arena_id) arenaIds.set(c.arena_id, oid); }
    if (!keep(c)) {
      // A digital-only card (Through the Omenpaths, MTGO/Arena-only designs) is still a real tournament card: keep it
      // when no paper printing of it turns up.
      if (c.digital && keep({ ...c, digital: false })) { if (!digitalOnly.has(oid)) digitalOnly.set(oid, []); digitalOnly.get(oid).push(c); }
      continue;
    }
    kept++;
    add(c, oid);
  }
  let digital = 0;
  for (const [oid, list] of digitalOnly) if (!core.has(oid)) { digital++; for (const c of list) add(c, oid); }
  for (const [oid, set] of aliases) {
    const row = core.get(oid);
    if (!row) continue;
    const own = new Set([row.n, ...(row.f || [])]);
    const a = [...set].filter(x => !own.has(x));
    if (a.length) row.a = a;
  }
  console.log(`cards: ${digital} digital-only cards, ${[...core.values()].filter(r => r.a).length} cards with other printed names`);
  if (kept < (process.argv.includes("--file") ? 1 : 1000)) throw new Error(`only ${kept} cards kept out of ${seen}; refusing to ship a broken card database`);
  for (const [oid, row] of core) row.d = best.get(oid).id;

  await rm(OUT, { recursive: true, force: true });
  await mkdir(`${OUT}/p`, { recursive: true });
  const rows = [...core.values()].sort((a, b) => a.n.localeCompare(b.n));
  await writeFile(`${OUT}/core.json`, JSON.stringify(rows));
  const rowOf = new Map(rows.map((r, i) => [r.i, i]));
  const idMap = m => { const o = {}; for (const [id, oid] of m) if (rowOf.has(oid)) o[id] = rowOf.get(oid); return o; };
  await writeFile(`${OUT}/ids.json`, JSON.stringify({ m: idMap(mtgoIds), a: idMap(arenaIds) }));
  // Japanese names (data-src/names-ja.json, kept fresh by scripts/names-ja.mjs) for the cards the site has. The site only
  // downloads this file when it is in Japanese.
  // Also its readings (jr.json), Japanese pictures (ji.json) and the kanji table search reads queries with (kj.json).
  for (const [src, out] of [['names-ja', 'ja'], ['readings-ja', 'jr'], ['images-ja', 'ji']]) {
    if (!existsSync(`data-src/${src}.json`)) continue;
    const all = JSON.parse(await readFile(`data-src/${src}.json`, 'utf8'));
    const keep = {};
    for (const r of rows) if (all[r.i]) keep[r.i] = all[r.i];
    await writeFile(`${OUT}/${out}.json`, JSON.stringify(keep));
    console.log(`${out}.json: ${Object.keys(keep).length} cards`);
  }
  if (existsSync('data-src/kanji-ja.json')) await writeFile(`${OUT}/kj.json`, await readFile('data-src/kanji-ja.json', 'utf8'));
  await writeFile(`${OUT}/text.json`, JSON.stringify(text));

  const shards = new Map();
  for (const [oid, list] of prints) {
    list.sort((a, b) => (b.d || '').localeCompare(a.d || '') || a.s.localeCompare(b.s) || a.n.localeCompare(b.n, undefined, { numeric: true }));
    const k = oid.slice(0, 2);
    if (!shards.has(k)) shards.set(k, {});
    shards.get(k)[oid] = list;
  }
  for (const [k, v] of shards) await writeFile(`${OUT}/p/${k}.json`, JSON.stringify(v));

  // Rulings are a nice-to-have: if Scryfall's file can't be read, ship empty shards rather than fail the build.
  const rulings = await loadRulings(new Set(core.keys())).catch(e => { console.warn('rulings: ' + e.message); return new Map(); });
  await mkdir(`${OUT}/r`, { recursive: true });
  const rshards = new Map(Array.from({ length: 256 }, (_, i) => [i.toString(16).padStart(2, '0'), {}]));
  for (const [oid, list] of rulings) rshards.get(oid.slice(0, 2))[oid] = list;
  for (const [k, v] of rshards) await writeFile(`${OUT}/r/${k}.json`, JSON.stringify(v));
  await writeJudgeCards(rows, text, rulings);

  const all = await loadSets().catch(e => { console.warn('sets: ' + e.message); return null; });
  const sets = {};
  for (const [code, s] of usedSets) {
    const full = all?.find(x => x.code === code);
    sets[code] = { n: full?.name || s.n, t: full?.set_type || s.t, d: full?.released_at || s.d, ...(full?.icon_svg_uri ? { i: full.icon_svg_uri.replace(/^https:\/\/svgs\.scryfall\.io\/sets\//, '').replace(/\?.*$/, '') } : {}) };
  }
  await writeFile(`${OUT}/sets.json`, JSON.stringify(sets));
  const printCount = [...prints.values()].reduce((n, l) => n + l.length, 0);
  const meta = { updated, built: new Date().toISOString(), cards: rows.length, printings: printCount, sets: usedSets.size, rulings: [...rulings.values()].reduce((n, l) => n + l.length, 0), formats: FORMATS };
  await writeFile(`${OUT}/meta.json`, JSON.stringify(meta));
  console.log(`cards: ${rows.length} cards, ${printCount} printings, ${usedSets.size} sets from ${seen} rows in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // Local builds without network keep the last data-build/ instead of failing.
  run().catch(async e => {
    if (existsSync(`${OUT}/core.json`) && !process.env.CI && !process.env.WORKERS_CI) { console.warn(`cards: ${e.message}; keeping the existing ${OUT}/`); return; }
    console.error(e); process.exit(1);
  });
}
