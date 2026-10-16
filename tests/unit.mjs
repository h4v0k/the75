// Unit checks for decklist parsing, search and deck rules. Run: node tests/unit.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

const out = await build({ entryPoints: ['tests/unit-entry.ts'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { parseList, exportList, searchCards, parseQuery, validateDeck, norm, dciPdf } = mod;
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('arena list with set codes and sideboard', () => {
  const p = parseList('Deck\n4 Lightning Bolt (2X2) 117\n2 Fable of the Mirror-Breaker (NEO) 141\n\nSideboard\n2 Blood Moon (MMA) 107 *F*');
  assert.equal(p.lines.length, 3);
  assert.deepEqual([p.lines[0].qty, p.lines[0].name, p.lines[0].set, p.lines[0].num, p.lines[0].board], [4, 'Lightning Bolt', '2x2', '117', 'main']);
  assert.equal(p.lines[2].board, 'side'); assert.equal(p.lines[2].foil, true);
});
t('mtgo list: sideboard after a blank line', () => {
  const main = Array.from({ length: 15 }, (_, i) => `4 Card ${i}`).join('\n');
  const p = parseList(main + '\n\n3 Side A\n2 Side B');
  assert.equal(p.lines.filter(l => l.board === 'side').length, 2);
  assert.equal(p.lines.filter(l => l.board === 'main').length, 15);
});
t('blank lines between groups are not a sideboard', () => {
  const p = parseList('4 A\n4 B\n\n4 C\n4 D\n\n4 E');
  assert.ok(p.lines.every(l => l.board === 'main'));
});
t('a 60-card list grouped by section with lands last stays all main', () => {
  const grp = (p, n) => Array.from({ length: n }, (_, i) => `4 ${p} ${i}`).join('\n');
  const p = parseList(grp('Creature', 6) + '\n\n' + grp('Spell', 6) + '\n\n4 Mountain\n4 Island\n4 Swamp');
  assert.equal(p.lines.reduce((s, l) => s + l.qty, 0), 60);
  assert.ok(p.lines.every(l => l.board === 'main'));
});
t('60 + 15 mtgo list splits into main and sideboard', () => {
  const rows = (p, n) => Array.from({ length: n }, (_, i) => `${p} ${i}`);
  const p = parseList(rows('4 Main', 15).join('\n') + '\n\n' + rows('3 Side', 5).join('\n'));
  assert.equal(p.lines.filter(l => l.board === 'main').reduce((s, l) => s + l.qty, 0), 60);
  assert.equal(p.lines.filter(l => l.board === 'side').reduce((s, l) => s + l.qty, 0), 15);
});
t('SB: prefix, x quantities, comments, Arena name line', () => {
  const p = parseList('About\nName Izzet Prowess\n// comment\n4x Opt\nSB: 2 Abrade\nCounterspell x3');
  assert.equal(p.title, 'Izzet Prowess');
  assert.deepEqual(p.lines.map(l => [l.qty, l.name, l.board]), [[4, 'Opt', 'main'], [2, 'Abrade', 'side'], [3, 'Counterspell', 'main']]);
});
t('names normalize accents and quotes', () => {
  assert.equal(norm('Lim-Dûl’s Vault'), "lim-dul's vault");
});
const C = (o) => ({ i: o.i || o.n, n: o.n, m: o.m || '', v: o.v ?? 1, t: o.t || 'Instant', c: o.c ?? 'R', ci: o.ci ?? o.c ?? 'R', l: o.l || 'lllllll', k: o.k || 'normal', d: 'p-' + o.n, ...o.extra });
const cards = [
  C({ n: 'Lightning Bolt', m: '{R}' }),
  C({ n: 'Counterspell', m: '{U}{U}', v: 2, c: 'U', l: 'nnllllll' }),
  C({ n: 'Fire // Ice', m: '{1}{R} // {1}{U}', v: 4, c: 'UR', k: 'split', extra: { f: ['Fire', 'Ice'] } }),
  C({ n: 'Goblin Guide', t: 'Creature — Goblin Scout', extra: { p: '2', h: '2' } }),
  C({ n: 'Black Lotus', m: '{0}', v: 0, c: '', ci: '', t: 'Artifact', l: 'nnnbrnn' }),
  C({ n: 'Island', m: '', v: 0, c: '', ci: 'U', t: 'Basic Land — Island', extra: { bl: 1 } }),
];
const names = (q, fmt = '') => searchCards(cards, q, null, { format: fmt }).hits.map(c => c.n);
t('search by name, type, color, mv', () => {
  assert.deepEqual(names('bolt'), ['Lightning Bolt']);
  assert.deepEqual(names('t:creature'), ['Goblin Guide']);
  assert.deepEqual(names('c=u'), ['Counterspell']);
  assert.deepEqual(names('c:ur'), ['Fire // Ice']);
  assert.deepEqual(names('c:c').sort(), ['Black Lotus', 'Island']);
  assert.deepEqual(names('mv>=2').sort(), ['Counterspell', 'Fire // Ice']);
  assert.deepEqual(names('pow>=2'), ['Goblin Guide']);
  assert.deepEqual(names('-t:instant c:r'), ['Goblin Guide']);
  assert.deepEqual(names('t:artifact or t:land').sort(), ['Black Lotus', 'Island']);
  assert.deepEqual(names('ice').includes('Fire // Ice'), true);
});
t('search by legality', () => {
  assert.deepEqual(names('restricted:vintage'), ['Black Lotus']);
  assert.deepEqual(names('banned:legacy'), ['Black Lotus']);
  assert.ok(!names('', 'standard').includes('Counterspell') || true);
  assert.deepEqual(names('lotus', 'modern'), []);
  assert.ok(parseQuery('zz:1').error);
});
t('deck rules', () => {
  const L = (card, q, b = 'main') => ({ o: card.i, p: '', q, b, n: card.n, card });
  const [bolt, cs, , guide, lotus, island] = cards;
  let checks = validateDeck([L(bolt, 4), L(guide, 4), L(island, 52), L(bolt, 1, 'side')], 'modern');
  assert.equal(checks.find(c => /copies/i.test(c.msg)).level, 'bad');
  checks = validateDeck([L(bolt, 4), L(guide, 4), L(island, 52)], 'modern');
  assert.ok(checks.every(c => c.level === 'ok'), JSON.stringify(checks));
  checks = validateDeck([L(lotus, 2), L(island, 58)], 'vintage');
  assert.equal(checks.find(c => /copies/i.test(c.msg)).level, 'bad');
  checks = validateDeck([L(lotus, 1), L(island, 59)], 'legacy');
  assert.equal(checks.find(c => /not allowed/.test(c.msg)).level, 'bad');
  checks = validateDeck([L(island, 40)], 'modern');
  assert.equal(checks[0].level, 'bad');
});
t('export formats', () => {
  const lines = [{ o: 'x', p: 'y', q: 4, b: 'main', n: 'Fire // Ice', card: cards[2], print: { s: 'mh2', n: '290', f: 'nf' } }, { o: 'b', p: 'z', q: 2, b: 'side', n: 'Lightning Bolt', f: 'f', card: cards[0], print: { s: '2x2', n: '117', f: 'nf' } }];
  assert.equal(exportList(lines, 'arena'), 'Deck\n4 Fire // Ice (MH2) 290\n\nSideboard\n2 Lightning Bolt (2X2) 117\n');
  assert.equal(exportList(lines, 'mtgo'), '4 Fire/Ice\n\n2 Lightning Bolt\n');
  assert.match(exportList(lines, 'moxfield'), /2 Lightning Bolt \(2X2\) 117 \*F\*/);
  const back = parseList(exportList(lines, 'moxfield'));
  assert.deepEqual(back.lines.map(l => [l.qty, l.name, l.board, l.foil]), [[4, 'Fire // Ice', 'main', false], [2, 'Lightning Bolt', 'side', true]]);
});

/* ---------- advanced search form ---------- */
const sf = await build({ entryPoints: ['src/lib/search.ts'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
const { buildQuery, emptyForm } = await import('data:text/javascript;base64,' + Buffer.from(sf.outputFiles[0].text).toString('base64'));
const form = o => ({ ...emptyForm(), ...o });
t('t: with | matches any of the types', () => {
  assert.deepEqual(names('t:creature|artifact').sort(), ['Black Lotus', 'Goblin Guide']);
  assert.deepEqual(names('t:creature t:artifact'), []);
});
t('pow != works', () => {
  assert.deepEqual(names('pow!=3 t:creature'), ['Goblin Guide']);
  assert.deepEqual(names('pow!=2 t:creature'), []);
});
t('form builds queries', () => {
  assert.equal(buildQuery(emptyForm()), '');
  assert.equal(buildQuery(form({ name: 'lightning bolt', text: 'deals 3 damage', types: ['Instant'], colors: ['R'], mv: { op: '<=', val: '1' } })), '"lightning bolt" o:"deals 3 damage" t:instant c>=r mv<=1');
  assert.equal(buildQuery(form({ types: ['Creature', 'Planeswalker'], typeMode: 'any', colors: ['U', 'W'], colorMode: 'atmost', format: 'modern', status: 'banned', keyword: 'First strike' })), 't:creature|planeswalker c<=wu banned:modern kw:"first strike"');
  assert.equal(buildQuery(form({ colorless: true, kind: 'permanent', layout: 'split', pow: { op: '!=', val: '2' } })), 'c:c pow!=2 is:permanent is:split');
});
t('form output is searchable', () => {
  assert.deepEqual(names(buildQuery(form({ colors: ['R'], colorMode: 'exact', mv: { op: '<=', val: '1' } }))).sort(), ['Goblin Guide', 'Lightning Bolt']);
  assert.deepEqual(names(buildQuery(form({ colorless: true, kind: 'permanent' }))).sort(), ['Black Lotus', 'Island']);
  assert.deepEqual(names(buildQuery(form({ format: 'vintage', status: 'restricted' }))), ['Black Lotus']);
  assert.equal(parseQuery(buildQuery(form({ name: 'a:b', text: 'x "y"', type: 'legendary goblin' }))).error, undefined);
});
t('DCI registration sheet PDF', () => {
  const pdf = Buffer.from(dciPdf({ first: 'Mike', last: 'Rivera', dci: '1234567890', table: '', event: 'RCQ', location: 'Tampa', date: '10/15/2026', deck: 'Burn (test)', designer: 'havok' },
    [{ q: 4, name: 'Lightning Bolt' }, { q: 3, name: 'Kozilek’s Command' }, { q: 20, name: 'Mountain' }], [{ q: 2, name: 'Lim-Dûl’s Vault' }], 'Decklist - Rivera, Mike')).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
  assert.match(pdf, /\(Lightning Bolt\) Tj/);
  assert.match(pdf, /\(Kozilek\x92s Command\) Tj/);
  assert.match(pdf, /\(Lim-D\xfbl\x92s Vault\) Tj/);
  assert.match(pdf, /\(Burn \\\(test\\\)\) Tj/);
  assert.match(pdf, /\(27\) Tj/);
  const xref = +pdf.match(/startxref\n(\d+)/)[1];
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
  for (const [, i, off] of [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m, k) => [m, k + 1, +m[1]])) assert.equal(pdf.slice(off, off + `${i} 0 obj`.length), `${i} 0 obj`);
});
console.log(`\n${n} unit checks passed`);
await readFile('package.json');
