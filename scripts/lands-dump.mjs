// Dumps every land and land-backed MDFC from Scryfall's oracle bulk file (for building/validating the mana
// optimizer's land classifier). Run by .github/workflows/lands-dump.yml; not part of the site build.
import { writeFile, mkdir } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
const UA = { 'User-Agent': 'the75/1.0 (deck builder; https://github.com/h4v0k/the75)', Accept: 'application/json' };
const list = await (await fetch('https://api.scryfall.com/bulk-data', { headers: UA })).json();
const meta = list.data.find(d => d.type === 'oracle_cards');
const uri = meta.jsonl_download_uri || meta.download_uri;
const res = await fetch(uri, { headers: UA });
if (!res.ok) { console.log(`::error::download ${res.status} ${uri}`); process.exit(1); }
let stream = Readable.fromWeb(res.body);
if (/\.gz$/.test(new URL(uri).pathname) && res.headers.get('content-encoding') !== 'gzip') stream = stream.pipe(createGunzip());
const all = [];
if (/jsonl/.test(uri)) { for await (const line of createInterface({ input: stream })) if (line.trim()) all.push(JSON.parse(line)); }
else { let t = ''; for await (const ch of stream) t += ch; all.push(...JSON.parse(t)); }
const F = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'];
const out = [];
for (const c of all) {
  const faces = c.card_faces || [];
  const isLand = /\bLand\b/.test(c.type_line || '') || faces.some(f => /\bLand\b/.test(f.type_line || ''));
  if (!isLand || c.layout === 'token' || c.set_type === 'memorabilia') continue;
  const leg = F.map(f => (c.legalities?.[f] === 'legal' ? 'l' : c.legalities?.[f] === 'restricted' ? 'r' : c.legalities?.[f] === 'banned' ? 'b' : 'n')).join('');
  if (leg === 'nnnnnnn') continue;
  out.push({ n: c.name, i: c.oracle_id, k: c.layout, t: c.type_line, m: c.mana_cost ?? '', v: c.cmc, pm: (c.produced_mana || []).join(''), l: leg,
    x: c.oracle_text ?? undefined, f: faces.length ? faces.map(f => ({ n: f.name, t: f.type_line, m: f.mana_cost, x: f.oracle_text })) : undefined });
}
await mkdir('probe-out', { recursive: true });
await writeFile('probe-out/lands.json', JSON.stringify(out));
console.log(`::warning::lands dumped: ${out.length}`);
