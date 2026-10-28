// Japanese card names, from Scryfall's Japanese printings. Scryfall's default_cards bulk file (scripts/cards.mjs) holds
// English for nearly every card, so the Japanese names come from its search API instead and are kept in the repository
// (data-src/names-ja.json), refreshed by .github/workflows/daily-cards.yml. The site build never calls Scryfall for them.
//
//   node scripts/names-ja.mjs --refresh    download and replace data-src/names-ja.json if the result looks complete
//
// Output: { "<oracle id>": "稲妻", "<oracle id of a split/MDFC card>": "前面 // 後面", ... }. Where a card was printed
// in Japanese more than once and the translation changed, the newest printing's name wins.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

export const STORED = 'data-src/names-ja.json';
const UA = { 'User-Agent': 'the75/1.0 (deck builder; https://github.com/h4v0k/the75)', Accept: 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The Japanese name of one Scryfall card object, faces joined with " // ", or null when it has none. */
export function jaName(c) {
  if (c.card_faces?.length > 1) {
    const f = c.card_faces.map(x => (x.printed_name || '').trim());
    return f.every(Boolean) ? f.join(' // ') : (c.printed_name || '').trim() || null;
  }
  return (c.printed_name || '').trim() || null;
}

/** Folds a page of Japanese printings (newest first) into the name map, keeping the first name seen per card. */
export function addPage(names, cards) {
  for (const c of cards) {
    if (!c.oracle_id || c.lang !== 'ja' || names[c.oracle_id]) continue;
    const n = jaName(c);
    if (n) names[c.oracle_id] = n;
  }
  return names;
}

async function download() {
  const names = {};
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
    addPage(names, j.data || []);
    seen += (j.data || []).length; pages++;
    url = j.has_more ? j.next_page : null;
    await sleep(600); // /cards/search is rate limited much tighter than Scryfall's general 10/s: stay well under it
  }
  console.log(`names-ja: ${pages} pages, ${seen}/${total} Japanese printings, ${Object.keys(names).length} cards`);
  if (seen < total * 0.98) throw new Error(`only got ${seen} of ${total} printings`);
  return names;
}

async function refresh() {
  const names = await download();
  const n = Object.keys(names).length;
  const prev = existsSync(STORED) ? Object.keys(JSON.parse(await readFile(STORED, 'utf8'))).length : 0;
  // A short or failed download must never replace a good copy.
  if (n < 10000 || n < prev * 0.95) throw new Error(`names-ja: ${n} names looks incomplete (stored copy has ${prev}); keeping the stored copy`);
  const sorted = Object.fromEntries(Object.entries(names).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(STORED, JSON.stringify(sorted, null, 0) + '\n');
  console.log(`names-ja: wrote ${n} names to ${STORED}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Japanese card names::wrote ${n} names`);
}

// In GitHub Actions, results and errors also go out as annotations so they show on the run without opening the log.
if (import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--refresh')) refresh().catch(e => {
  console.error(e.message);
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Japanese card names::${String(e.message).replace(/[\r\n]+/g, ' ').slice(0, 500)}`);
  process.exit(1);
});
