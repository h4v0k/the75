// Checks that every card name in the tournament decklists (MetaScout) resolves to a card in the site's card data
// (data-build/core.json from scripts/cards.mjs), using the same lookup the site uses (findCard in src/lib/data.ts).
// A name that doesn't resolve silently drops out of decklists on the site: a sideboard shows 14 cards, an archetype
// loses its key card. Run after scripts/cards.mjs:
//
//   node scripts/card-coverage.mjs [--days 120]
//
// Fails when a name from an MTGO list (official card names) doesn't resolve; names typed by hand on paper decklists
// (typos, other languages) are reported but don't fail.
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

const days = Number(process.argv[process.argv.indexOf('--days') + 1]) || 120;
const KEY = readFileSync('src/lib/metascout.ts', 'utf8').match(/const KEY = '([^']+)'/)[1];
const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);

// Bundle the site's own lookup so the check can't drift from it.
const dir = mkdtempSync(join(tmpdir(), 'cov-'));
await build({ stdin: { contents: "export { nameIndex, findCard } from './src/lib/data';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'lookup.mjs'), logLevel: 'error' });
const { nameIndex, findCard } = await import(join(dir, 'lookup.mjs'));

const cards = JSON.parse(readFileSync('data-build/core.json', 'utf8'));
const db = { byName: nameIndex(cards) };

// The API returns at most 1,000 rows per request: page through them.
const names = [];
for (let from = 0; ; from += 1000) {
  const res = await fetch(`https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/rpc/deck_card_usage?order=name&offset=${from}&limit=1000`, {
    method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ since }),
  });
  if (!res.ok) { console.log(`::error::card names lookup failed: ${res.status} ${await res.text()}`); process.exit(1); }
  const page = await res.json();
  names.push(...page);
  if (page.length < 1000) break;
}
if (names.length < 2000) { console.log(`::error::only ${names.length} card names came back; the lookup looks broken`); process.exit(1); }

const missing = names.filter(n => !findCard(db, n.name)).sort((a, b) => b.decks - a.decks);
const official = missing.filter(n => n.sources.includes('mtgo'));
console.log(`::notice::card coverage: ${names.length} names in decklists since ${since}, ${missing.length} unresolved (${official.length} from MTGO lists)`);
const row = n => `| ${n.name} | ${n.decks} | ${n.last_seen} | ${n.formats.join(', ')} | ${n.sources.join(', ')} | ${n.sample_url || ''} |`;
const md = [`### Card data coverage`, `${names.length} card names in decklists since ${since}; ${missing.length} don't resolve, ${official.length} of them from MTGO lists.`, '',
  '| Name | Decks | Last seen | Formats | Sources | Example |', '|---|---|---|---|---|---|', ...missing.slice(0, 300).map(row)].join('\n');
writeFileSync('card-coverage.md', md + '\n');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
for (const n of official.slice(0, 40)) console.log(`::error::Card not in card data: "${n.name}" (${n.decks} decks, last ${n.last_seen}, ${n.formats.join('/')})`);
for (const n of missing.filter(n => !n.sources.includes('mtgo')).slice(0, 8)) console.log(`::warning::Unresolved paper decklist name: "${n.name}" (${n.decks} decks, ${n.sources.join('/')})`);
// Default pictures are the original printing (feedback: a Prowess list showed a white-bordered Dragon's Rage Channeler).
for (const [name, set] of [['Monastery Swiftspear', 'ktk'], ["Dragon's Rage Channeler", 'mh2'], ['Lightning Bolt', 'm10'], ['Ragavan, Nimble Pilferer', 'mh2']]) {
  const c = findCard(db, name);
  const shard = c && JSON.parse(readFileSync(`data-build/p/${c.i.slice(0, 2)}.json`, 'utf8'));
  const got = shard?.[c.i]?.find(p => p.id === c.d)?.s;
  console.log(got === set ? `::notice::${name} pictured from ${set}` : `::error::${name} pictured from ${got}, expected its original printing (${set})`);
  if (got !== set) process.exitCode = 1;
}
// Spot checks that once failed, so a regression shows by name.
for (const name of ['Detect Intrusion']) if (!findCard(db, name)) { console.log(`::error::Spot check: "${name}" doesn't resolve`); process.exitCode = 1; }
if (official.length) process.exitCode = 1;
