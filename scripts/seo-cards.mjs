// Search-engine data for card pages (worker/seo.js renders /cards/<slug> from it). Run by build.mjs after the
// card data is in data-build/. Writes, under dist/:
//   data/seo/<xx>.json   per oracle-id prefix: name, cost, type, rules text, legality, default printing, cheapest
//                        price, and the tournament archetypes that play the card (from MetaScout, read once per build)
//                        (plus the card's URL slug and Japanese name)
//   data/seo/s/<xx>.json per slug prefix: slug -> oracle id, so /cards/lightning-bolt finds its card
//   data/seo/links.json  card name -> slug for the played cards, so deck and archetype pages can link to them
//   sitemap-cards.xml    the cards tournament decks play right now (a page only gets in if it has that to show),
//                        each with its Japanese page as an alternate
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { cardSlugs } from '../src/lib/slug.js';

const MS = 'https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/';
// MetaScout's public key (the same one the app ships): it can only read the published tables.
const MS_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhaHJpanBrZnR1eWZia2FydHFzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0Mjk2MzksImV4cCI6MjEwNzAwNTYzOX0.KtuA-Pb-7LAxfyAqi55_7zz0KlZxCWSm9fjmDplCIIM';

/** Every archetype snapshot's name, format, share and card lists, paged past PostgREST's 1000-row cap. */
export async function fetchArchetypes(fetchFn = fetch) {
  const out = [];
  for (let page = 0; page < 5; page++) {
    const res = await fetchFn(`${MS}snapshots?key=like.arch:*&select=key,name:data->>name,format:data->>format,share:data->share30,count:data->count60,main:data->main,side:data->side&order=key&limit=1000&offset=${page * 1000}`,
      { headers: { apikey: MS_KEY, Authorization: `Bearer ${MS_KEY}` }, signal: AbortSignal.timeout(60e3) });
    if (!res.ok) throw new Error(`MetaScout ${res.status}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out.map(r => ({ id: +r.key.slice(5), name: r.name, format: r.format, share: +r.share || 0, count: +r.count || 0, main: r.main || [], side: r.side || [] }));
}

/**
 * The per-card records, grouped by shard. `cards` is core.json, `text` is text.json, `prints` maps oracle id to its
 * printings, and `archetypes` is fetchArchetypes()'s output (or [] when MetaScout couldn't be reached).
 */
export function buildCardSeo(cards, text, prints, archetypes, ja = {}) {
  const slugs = cardSlugs(cards);
  const bySlug = {};
  const byName = new Map();
  for (const c of cards) { byName.set(c.n, c); if (c.f && c.k !== 'split') byName.set(c.f[0], c); }
  const use = new Map();
  for (const a of archetypes) {
    if (!a.name || a.count < 2) continue;
    for (const [board, list] of [['main', a.main], ['side', a.side]]) for (const s of list) {
      const c = byName.get(s.card);
      if (!c) continue;
      const k = `${c.i}|${a.id}`;
      const prev = use.get(k);
      // A card in both boards counts once, by the board more lists put it in.
      if (!prev || s.incl > prev.incl) use.set(k, { o: c.i, a: a.id, n: a.name, f: a.format, s: a.share, incl: s.incl, avg: s.avg, b: board });
    }
  }
  const usage = new Map();
  for (const u of use.values()) { if (!usage.has(u.o)) usage.set(u.o, []); usage.get(u.o).push(u); }
  const shards = {};
  const played = [];
  const links = {};
  for (const c of cards) {
    const t = text[c.i] || {};
    const x = t.faces ? t.faces.map(f => `${f.n}: ${f.x}`).join('\n') : t.x || '';
    let price = null;
    for (const p of prints[c.i] || []) for (const v of [p.u, p.uf, p.ue]) if (v != null && (price == null || v < price)) price = v;
    const u = (usage.get(c.i) || []).sort((a, b) => b.s - a.s).slice(0, 12)
      .map(({ a, n, f, s, incl, avg, b }) => ({ a, n, f, s: +s.toFixed(4), i: +incl.toFixed(2), v: +avg.toFixed(1), b }));
    if (u.length) {
      played.push(c.i);
      links[c.n] = slugs.get(c.i);
      if (c.f && c.k !== 'split') links[c.f[0]] ??= slugs.get(c.i); // lists name double-faced cards by their front face
    }
    const slug = slugs.get(c.i);
    (bySlug[slug.slice(0, 2)] ||= {})[slug] = c.i;
    const k = c.i.slice(0, 2);
    (shards[k] ||= {})[c.i] = { n: c.n, s: slug, ...(ja[c.i] ? { j: ja[c.i] } : {}), m: c.m, t: c.t, x, l: c.l, d: c.d, ...(price != null ? { u: price } : {}), ...(u.length ? { use: u } : {}) };
  }
  return { shards, played: played.map(id => slugs.get(id)), links, bySlug };
}

/** Reads data-build/, asks MetaScout who plays what, and writes the shards and the card sitemap into `out`. */
export async function writeCardSeo(out, { site = 'https://the75.gg', fetchFn = fetch } = {}) {
  if (!existsSync('data-build/core.json')) return;
  const [cards, text] = await Promise.all([readFile('data-build/core.json', 'utf8').then(JSON.parse), readFile('data-build/text.json', 'utf8').then(JSON.parse)]);
  const prints = {};
  for (const f of (await readdir('data-build/p')).filter(f => f.endsWith('.json'))) Object.assign(prints, JSON.parse(await readFile(path.join('data-build/p', f), 'utf8')));
  let archetypes = [];
  try { archetypes = await fetchArchetypes(fetchFn); }
  catch (e) { console.warn(`card pages: no tournament data (${e.message}); building without it`); }
  const ja = existsSync('data-build/ja.json') ? JSON.parse(await readFile('data-build/ja.json', 'utf8')) : {};
  const { shards, played, links, bySlug } = buildCardSeo(cards, text, prints, archetypes, ja);
  await mkdir(`${out}/data/seo/s`, { recursive: true });
  await writeFile(`${out}/data/seo/links.json`, JSON.stringify(links));
  await Promise.all(Object.entries(shards).map(([k, v]) => writeFile(`${out}/data/seo/${k}.json`, JSON.stringify(v))));
  await Promise.all(Object.entries(bySlug).map(([k, v]) => writeFile(`${out}/data/seo/s/${k}.json`, JSON.stringify(v))));
  // Banned and restricted names per format, for the crawlable /formats page (same order as src/lib/types.ts FORMATS).
  const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern', 'cedh'];
  const pick = (i, v) => cards.filter(c => c.l?.[i] === v).map(c => c.n).sort((a, b) => a.localeCompare(b));
  await writeFile(`${out}/data/seo/formats.json`, JSON.stringify(Object.fromEntries(FORMATS.map((f, i) => [f, { banned: pick(i, 'b'), restricted: pick(i, 'r') }]))));
  const today = new Date().toISOString().slice(0, 10);
  const alt = p => `<xhtml:link rel="alternate" hreflang="en" href="${site}${p}"/><xhtml:link rel="alternate" hreflang="ja" href="${site}/ja${p}"/><xhtml:link rel="alternate" hreflang="x-default" href="${site}${p}"/>`;
  await writeFile(`${out}/sitemap-cards.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${played.flatMap(s => ['', '/ja'].map(l => `<url><loc>${site}${l}/cards/${s}</loc><lastmod>${today}</lastmod>${alt(`/cards/${s}`)}</url>`)).join('\n')}\n</urlset>\n`);
  console.log(`card pages: ${cards.length} cards in ${Object.keys(shards).length} files, ${played.length} played in tournaments`);
}
