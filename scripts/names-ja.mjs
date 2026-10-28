// Japanese card data for the Japanese site, from Scryfall's Japanese printings. Scryfall's default_cards bulk file
// (scripts/cards.mjs) holds English for nearly every card, so this comes from its search API instead and is kept in the
// repository (data-src/), refreshed by .github/workflows/daily-cards.yml. The site build never calls Scryfall for it.
//
//   node scripts/names-ja.mjs --refresh    download and replace the files below if the result looks complete
//
// Files (all keyed by oracle id):
//   data-src/names-ja.json     "稲妻"; split/MDFC cards "前面 // 後面". Where the translation changed, the newest printing wins.
//   data-src/images-ja.json    the best Japanese printing's Scryfall id (normal frame, not a promo), for card pictures
//   data-src/readings-ja.json  each name's reading in hiragana ("うずまくちしき"), from kuromoji, so search can match a
//                              name however its kanji/kana are written (渦巻く知識 ↔ 渦まく知識)
//   data-src/kanji-ja.json     kanji → readings, from KANJIDIC2 (EDRDG, CC BY-SA 4.0): lets search read the kanji typed
//                              in a query. Built once; --kanji rebuilds it.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { toHira } from '../src/lib/kana.js';

export const STORED = 'data-src/names-ja.json';
const IMAGES = 'data-src/images-ja.json', READINGS = 'data-src/readings-ja.json', KANJI = 'data-src/kanji-ja.json';
const UA = { 'User-Agent': 'the75/1.0 (deck builder; https://github.com/h4v0k/the75)', Accept: 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const gha = (kind, msg) => { if (process.env.GITHUB_ACTIONS) console.log(`::${kind} title=Japanese card data::${String(msg).replace(/[\r\n]+/g, ' ').slice(0, 500)}`); };

/** The Japanese name of one Scryfall card object, faces joined with " // ", or null when it has none. */
export function jaName(c) {
  if (c.card_faces?.length > 1) {
    const f = c.card_faces.map(x => (x.printed_name || '').trim());
    return f.every(Boolean) ? f.join(' // ') : (c.printed_name || '').trim() || null;
  }
  return (c.printed_name || '').trim() || null;
}

/** How good a Japanese printing is as the card's picture: has an image, normal frame, not a promo. Newest wins ties. */
export function imageScore(c) {
  if (!(c.image_uris || c.card_faces?.some(f => f.image_uris))) return -1;
  let s = 0;
  if (!c.promo) s += 40;
  if (c.border_color === 'black' || c.border_color === 'white') s += 20;
  if (!(c.frame_effects || []).some(f => ['showcase', 'extendedart', 'etched', 'inverted'].includes(f))) s += 20;
  if (!c.full_art) s += 10;
  if (!c.promo_types?.includes('serialized')) s += 5;
  return s;
}

/** Folds a page of Japanese printings (newest first) into the maps: the first name seen per card, and its best picture. */
export function addPage(names, cards, images = {}, best = {}) {
  for (const c of cards) {
    if (!c.oracle_id || c.lang !== 'ja') continue;
    if (!names[c.oracle_id]) { const n = jaName(c); if (n) names[c.oracle_id] = n; }
    const sc = imageScore(c);
    if (sc >= 0 && sc > (best[c.oracle_id] ?? -1)) { best[c.oracle_id] = sc; images[c.oracle_id] = c.id; }
  }
  return names;
}

async function download() {
  const names = {}, images = {}, best = {};
  let url = 'https://api.scryfall.com/cards/search?q=' + encodeURIComponent('lang:ja -is:digital') + '&unique=prints&order=released&dir=desc';
  let pages = 0, seen = 0, total = 0;
  while (url) {
    let res;
    for (let tries = 0; ; tries++) {
      res = await fetch(url, { headers: UA });
      if (res.ok || tries >= 4 || (res.status !== 429 && res.status < 500)) break;
      // Scryfall says to wait 60 s after a 429 (and blocks clients that don't). Honour Retry-After when given.
      const wait = res.status === 429 ? Math.max(61, Number(res.headers.get('retry-after')) || 0) * 1000 : 5000 * (tries + 1);
      console.log(`names-ja: HTTP ${res.status} on page ${pages + 1}, waiting ${wait / 1000}s`);
      await sleep(wait);
    }
    if (!res.ok) throw new Error(`Scryfall search failed on page ${pages + 1} (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const j = await res.json();
    total = j.total_cards || total;
    addPage(names, j.data || [], images, best);
    seen += (j.data || []).length; pages++;
    url = j.has_more ? j.next_page : null;
    await sleep(600); // /cards/search is rate limited much tighter than Scryfall's general 10/s: stay well under it
  }
  console.log(`names-ja: ${pages} pages, ${seen}/${total} Japanese printings, ${Object.keys(names).length} cards`);
  if (seen < total * 0.98) throw new Error(`only got ${seen} of ${total} printings`);
  return { names, images };
}

/** Hiragana readings for the names, from kuromoji's IPADIC. Words it doesn't know keep their own spelling (katakana
 *  names become hiragana; unknown kanji stay as they are and still match when typed the same way). */
export async function readingsFor(names) {
  const require = createRequire(import.meta.url);
  const kuromoji = require('kuromoji');
  const dicPath = join(dirname(require.resolve('kuromoji')), '..', 'dict');
  const tk = await new Promise((ok, no) => kuromoji.builder({ dicPath }).build((e, t) => (e ? no(e) : ok(t))));
  const out = {};
  for (const [id, name] of Object.entries(names)) {
    out[id] = name.split(' // ').map(face => toHira(tk.tokenize(face).map(t => (t.reading && t.reading !== '*' ? t.reading : t.surface_form)).join(''))).join(' // ');
  }
  return out;
}

/** kanji → readings in hiragana (on'yomi and kun'yomi, kun'yomi both as the stem and with its okurigana). Joyo and
 *  jinmeiyo kanji, plus any kanji that appears in a card name. */
export function parseKanjidic(xml, extra = new Set()) {
  const out = {};
  for (const m of xml.matchAll(/<character>([\s\S]*?)<\/character>/g)) {
    const body = m[1];
    const lit = body.match(/<literal>([^<]+)<\/literal>/)?.[1];
    if (!lit) continue;
    if (!/<grade>\d+<\/grade>/.test(body) && !extra.has(lit)) continue;
    const r = new Set();
    for (const x of body.matchAll(/<reading r_type="ja_on">([^<]+)<\/reading>/g)) r.add(toHira(x[1].replace(/-/g, '')));
    for (const x of body.matchAll(/<reading r_type="ja_kun">([^<]+)<\/reading>/g)) {
      const k = x[1].replace(/-/g, '');
      const [stem, oku = ''] = k.split('.');
      if (stem) r.add(stem);
      if (oku) r.add(stem + oku);
    }
    if (r.size) out[lit] = [...r].sort();
  }
  return out;
}

async function buildKanji(names) {
  const res = await fetch('http://www.edrdg.org/kanjidic/kanjidic2.xml.gz', { headers: { 'User-Agent': UA['User-Agent'] } });
  if (!res.ok) throw new Error(`KANJIDIC2 download failed (${res.status})`);
  const xml = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
  const used = new Set([...Object.values(names).join('')].filter(ch => /\p{Script=Han}/u.test(ch)));
  const table = parseKanjidic(xml, used);
  if (Object.keys(table).length < 2500) throw new Error(`KANJIDIC2 gave only ${Object.keys(table).length} kanji`);
  return table;
}

const save = (path, obj) => writeFile(path, JSON.stringify(Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)))) + '\n');

async function refresh() {
  const { names, images } = await download();
  const n = Object.keys(names).length;
  const prev = existsSync(STORED) ? Object.keys(JSON.parse(await readFile(STORED, 'utf8'))).length : 0;
  // A short or failed download must never replace a good copy.
  if (n < 10000 || n < prev * 0.95) throw new Error(`names-ja: ${n} names looks incomplete (stored copy has ${prev}); keeping the stored copy`);
  await save(STORED, names);
  await save(IMAGES, images);
  const notes = [`wrote ${n} names, ${Object.keys(images).length} images`];
  // Readings and the kanji table are extras: if either fails, the names above still ship.
  try { const r = await readingsFor(names); await save(READINGS, r); notes.push(`${Object.keys(r).length} readings (渦まく知識 → ${r[Object.keys(names).find(k => names[k] === '渦まく知識')] || '?'})`); }
  catch (e) { gha('warning', `readings skipped: ${e.message}`); }
  if (!existsSync(KANJI) || process.argv.includes('--kanji')) {
    try { const k = await buildKanji(names); await save(KANJI, k); notes.push(`${Object.keys(k).length} kanji`); }
    catch (e) { gha('warning', `kanji table skipped: ${e.message}`); }
  }
  console.log('names-ja: ' + notes.join(', '));
  gha('notice', notes.join(', '));
}

// In GitHub Actions, results and errors also go out as annotations so they show on the run without opening the log.
if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--refresh')) refresh().catch(e => {
  console.error(e.message);
  gha('error', e.message);
  process.exit(1);
});
