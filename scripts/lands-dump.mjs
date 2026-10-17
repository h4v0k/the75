// Dumps every land and land-backed MDFC from Scryfall's oracle bulk file (for building/validating the mana
// optimizer's land classifier). Run by .github/workflows/lands-dump.yml; not part of the site build.
import { writeFile, mkdir } from 'node:fs/promises';
const UA = { 'User-Agent': 'the75.gg lands dump', Accept: 'application/json' };
const meta = await (await fetch('https://api.scryfall.com/bulk-data/oracle-cards', { headers: UA })).json();
const all = await (await fetch(meta.download_uri, { headers: UA })).json();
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
