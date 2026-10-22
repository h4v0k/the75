// Checks for moving decks in from other sites: file formats, format guessing, each site's conversion,
// and the Worker's /api/import routes with the other sites' APIs faked. Run: node --experimental-sqlite tests/import.test.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { d1 } from './d1-shim.mjs';
import worker from '../worker/index.js';
import { parseLink, listFromDescription, goldfishArchetypeDeck, goldfishSearchResults, moxfieldToText, archidektToText, scryfallCsvToText, tcgplayerToText, fetchDeck, listUserDecks } from '../worker/importers.js';

const out = await build({ entryPoints: ['tests/import-entry.ts'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
const lib = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const { readGoldfishMessage, bookmarklet, dekToText, csvToText, fileToText, mapFormat, guessFormat, buildItem, listHash, sourceLink, parseList, norm } = lib;

let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

/* ---------- a tiny card database ---------- */
// legality letters follow FORMATS: standard, pioneer, modern, legacy, vintage, pauper, premodern
const C = (n, l, extra = {}) => ({ i: 'oid-' + n.toLowerCase().replace(/\W+/g, '-'), n, m: '', v: 1, t: 'Instant', c: 'R', ci: 'R', l, k: 'normal', d: 'pid-' + n, ...extra });
const cards = [
  C('Lightning Bolt', 'nnlllll'),          // modern, legacy, vintage, pauper, premodern
  C('Fatal Push', 'nllllnn'),              // pioneer and up, not pauper
  C('Opt', 'lllllln'),                     // standard..pauper
  C('Brainstorm', 'nnnllln'),              // legacy, vintage, pauper
  C('Force of Will', 'nnnllnl'),           // legacy, vintage, premodern
  C('Sol Ring', 'nnnnnnn'),
  C('Mountain', 'lllllll', { t: 'Basic Land — Mountain', bl: 1 }),
];
const byId = new Map(cards.map(c => [c.i, c])), byName = new Map(cards.map(c => [norm(c.n), c]));
const db = { cards, byId, byName, sets: {}, meta: {} };

/* ---------- files ---------- */
await t('MTGO .dek files', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?><Deck xmlns:xsd="x"><NetDeckID>0</NetDeckID>
    <Cards CatID="1" Quantity="4" Sideboard="false" Name="Lightning Bolt" Annotation="0" />
    <Cards CatID="2" Quantity="56" Sideboard="false" Name="Mountain" />
    <Cards CatID="3" Quantity="2" Sideboard="true" Name="Kozilek&apos;s Return" /></Deck>`;
  const p = parseList(dekToText(xml));
  assert.deepEqual(p.lines.map(l => [l.qty, l.name, l.board]), [[4, 'Lightning Bolt', 'main'], [56, 'Mountain', 'main'], [2, "Kozilek's Return", 'side']]);
});
await t('deck CSVs find their columns', () => {
  const csv = 'Count,Name,Edition,Collector Number,Foil,Board\n4,Lightning Bolt,2x2,117,foil,mainboard\n"2","Fire // Ice",Modern Horizons 2,290,,sideboard\n1,"Opt",dom,60,,maybeboard\n';
  const p = parseList(csvToText(csv));
  assert.deepEqual(p.lines.map(l => [l.qty, l.name, l.set, l.num, l.foil, l.board]), [
    [4, 'Lightning Bolt', '2x2', '117', true, 'main'], [2, 'Fire // Ice', undefined, undefined, false, 'side'], [1, 'Opt', 'dom', '60', false, 'maybe'],
  ]);
  assert.equal(csvToText('foo,bar\n1,2'), '');
});
await t('file names become deck names', () => {
  assert.equal(fileToText('Mono_Red_Burn (1).txt', '4 Lightning Bolt').name, 'Mono Red Burn');
  assert.match(fileToText('x.dek', '<Deck><Cards Quantity="1" Name="Opt" /></Deck>').text, /^Deck\n1 Opt/);
});

/* ---------- formats ---------- */
await t('format names from other sites', () => {
  assert.equal(mapFormat('Modern'), 'modern');
  // Commander comes in as cEDH; the variants are still formats we don't host.
  assert.equal(mapFormat('commander'), 'cedh'); assert.equal(mapFormat('EDH'), 'cedh'); assert.equal(mapFormat('cEDH'), 'cedh');
  assert.equal(mapFormat('historicBrawl'), 'other'); assert.equal(mapFormat('pauper edh'), 'other'); assert.equal(mapFormat('duel commander'), 'other'); assert.equal(mapFormat('oathbreaker'), 'other');
  assert.equal(mapFormat('Pre-Modern'), 'premodern');
  assert.equal(mapFormat('explorer'), undefined);
  assert.equal(mapFormat(''), undefined);
});
await t('guesses the narrowest legal format', () => {
  const E = (name, q = 4, b = 'main') => ({ o: byName.get(norm(name)).i, p: '', q, b, n: name });
  assert.equal(guessFormat(db, [E('Opt'), E('Mountain', 56)]), 'standard');
  assert.equal(guessFormat(db, [E('Fatal Push'), E('Mountain', 56)]), 'pioneer');
  assert.equal(guessFormat(db, [E('Lightning Bolt'), E('Brainstorm'), E('Mountain', 52)]), 'pauper');
  assert.equal(guessFormat(db, [E('Lightning Bolt'), E('Fatal Push'), E('Mountain', 52)]), 'modern');
  assert.equal(guessFormat(db, [E('Force of Will'), E('Fatal Push'), E('Mountain', 52)]), 'legacy');
  assert.equal(guessFormat(db, [E('Sol Ring', 1), E('Mountain', 59)]), undefined);
  // The maybeboard doesn't count.
  assert.equal(guessFormat(db, [E('Opt'), E('Mountain', 56), E('Sol Ring', 1, 'maybe')]), 'standard');
});
await t('buildItem: a 75 ready to save', async () => {
  const it = await buildItem(db, { key: 'k', origin: 'link', site: 'archidekt', label: 'x', source: 'archidekt:1', name: 'Burn', format: 'modern', text: 'Deck\n4 Lightning Bolt\n56 Mountain\n2 Not A Card\n\nSideboard\n3 Fatal Push' }, 'pioneer');
  assert.equal(it.status, 'ready'); assert.equal(it.format, 'modern'); assert.equal(it.main, 60); assert.equal(it.side, 3);
  assert.deepEqual(it.missing, ['Not A Card']); assert.equal(it.source, 'archidekt:1'); assert.ok(it.selected);
  assert.ok(it.entries.every(e => !('named' in e)));
});
await t('buildItem: guesses, brings Commander decks in as cEDH, sets other 100-card lists aside', async () => {
  const g = await buildItem(db, { key: 'k', origin: 'file', site: 'file', label: 'a.txt', format: 'explorer', text: '4 Fatal Push\n56 Mountain' }, 'modern');
  assert.equal(g.format, 'pioneer'); assert.match(g.formatNote, /explorer/);
  assert.match(g.source, /^file:/); assert.equal(g.source, `file:${listHash(g.entries)}`);
  const cmd = await buildItem(db, { key: 'k', origin: 'link', site: 'moxfield', label: 'x', text: 'Commander\n1 Sol Ring\n\nDeck\n4 Opt' }, 'modern');
  assert.equal(cmd.status, 'ready'); assert.equal(cmd.format, 'cedh'); assert.equal(cmd.main, 5);
  assert.deepEqual(cmd.entries.map(e => [e.n, e.b]), [['Sol Ring', 'cmdr'], ['Opt', 'main']]);
  const named = await buildItem(db, { key: 'k', origin: 'link', site: 'archidekt', label: 'x', format: 'Commander', text: '4 Opt\n56 Mountain' }, 'modern');
  assert.equal(named.format, 'cedh');
  const brawl = await buildItem(db, { key: 'k', origin: 'link', site: 'archidekt', label: 'x', format: 'Brawl', text: '1 Opt' }, 'modern');
  assert.equal(brawl.status, 'skip'); assert.equal(brawl.selected, false);
  const big = await buildItem(db, { key: 'k', origin: 'link', site: 'x', label: 'x', text: '99 Mountain\n1 Opt' }, 'modern');
  assert.equal(big.status, 'skip');
  const none = await buildItem(db, { key: 'k', origin: 'link', site: 'x', label: 'x', text: '4 Nothing Here' }, 'modern');
  assert.equal(none.status, 'error');
});
await t('links back to the original deck', () => {
  assert.equal(sourceLink('archidekt:123').url, 'https://archidekt.com/decks/123');
  assert.equal(sourceLink('moxfield:AbC_d-1').site, 'Moxfield');
  assert.equal(sourceLink('file:abc'), null);
  assert.equal(sourceLink('metascout:9'), null);
  assert.equal(sourceLink('archidekt:../x'), null);
});

await t('MTGGoldfish bookmark: only accepts decklists from mtggoldfish.com', () => {
  const data = { type: 't75-goldfish', decks: [{ id: '101', name: 'Burn', text: '4 Lightning Bolt' }, { id: 'x', text: 'bad id' }, { id: '102', text: 5 }] };
  assert.deepEqual(readGoldfishMessage({ origin: 'https://www.mtggoldfish.com', data }), [{ id: '101', name: 'Burn', text: '4 Lightning Bolt' }]);
  assert.equal(readGoldfishMessage({ origin: 'https://evil.example', data }), null);
  assert.equal(readGoldfishMessage({ origin: 'https://mtggoldfish.com.evil.example', data }), null);
  assert.equal(readGoldfishMessage({ origin: 'https://www.mtggoldfish.com', data: { type: 'other' } }), null);
  const code = bookmarklet('https://the75.example');
  assert.match(code, /^javascript:/); assert.match(code, /"https:\/\/the75\.example"/);
});
/* ---------- each site's shape ---------- */
await t('deck links to site and id', () => {
  assert.deepEqual(parseLink('https://www.moxfield.com/decks/Ab-c_12345'), { site: 'moxfield', id: 'Ab-c_12345' });
  assert.deepEqual(parseLink('archidekt.com/decks/123456/my_deck'), { site: 'archidekt', id: '123456' });
  assert.deepEqual(parseLink('https://www.mtggoldfish.com/deck/6543210#paper'), { site: 'mtggoldfish', id: '6543210' });
  assert.deepEqual(parseLink('https://www.mtggoldfish.com/archetype/standard-izzet-spellementals-woe#paper'), { site: 'mtggoldfish', archetype: 'standard-izzet-spellementals-woe' });
  assert.deepEqual(parseLink('https://tappedout.net/mtg-decks/my-burn-deck/'), { site: 'tappedout', id: 'my-burn-deck' });
  assert.deepEqual(parseLink('https://scryfall.com/@havok/decks/0c1d2e3f-0000-4000-8000-000000000001'), { site: 'scryfall', id: '0c1d2e3f-0000-4000-8000-000000000001' });
  assert.deepEqual(parseLink('https://infinite.tcgplayer.com/magic-the-gathering/deck/burn/512345'), { site: 'tcgplayer', id: '512345' });
  for (const bad of ['https://evil.example/decks/1', 'https://moxfield.com.evil.example/decks/abcd', 'javascript:alert(1)', 'https://archidekt.com/decks/abc', 'ftp://archidekt.com/decks/1', '']) assert.equal(parseLink(bad), null, bad);
});
await t('Moxfield v3 and v2 decks', () => {
  const v3 = { boards: {
    mainboard: { cards: { a: { quantity: 4, finish: 'foil', card: { name: 'Lightning Bolt', set: '2x2', cn: '117' } } } },
    sideboard: { cards: { b: { quantity: 2, finish: 'nonFoil', card: { name: 'Fatal Push', set: 'aer', cn: '57' } } } },
    companions: { cards: { c: { quantity: 1, card: { name: 'Lurrus of the Dream-Den', set: 'iko', cn: '226' } } } },
    maybeboard: { cards: {} }, commanders: { cards: {} } } };
  const p = parseList(moxfieldToText(v3));
  assert.deepEqual(p.lines.map(l => [l.qty, l.name, l.set, l.num, l.foil, l.board]), [
    [1, 'Lurrus of the Dream-Den', 'iko', '226', false, 'side'], [4, 'Lightning Bolt', '2x2', '117', true, 'main'], [2, 'Fatal Push', 'aer', '57', false, 'side'],
  ]);
  const v2 = { mainboard: { 'Opt': { quantity: 4, card: { set: 'dom', cn: '60' } } }, sideboard: {}, maybeboard: { 'Brainstorm': { quantity: 1, isFoil: true, card: { set: 'ice' } } }, commanders: {}, companions: {} };
  assert.deepEqual(parseList(moxfieldToText(v2)).lines.map(l => [l.qty, l.name, l.board, l.foil]), [[4, 'Opt', 'main', false], [1, 'Brainstorm', 'maybe', true]]);
});
await t('Archidekt decks by category', () => {
  const d = { categories: [{ name: 'Burn', includedInDeck: true }, { name: 'Sideboard', includedInDeck: false }, { name: 'Ideas', includedInDeck: false }],
    cards: [
      { quantity: 4, categories: ['Burn'], modifier: 'Foil', card: { collectorNumber: '117', edition: { editioncode: '2x2' }, oracleCard: { name: 'Lightning Bolt' } } },
      { quantity: 20, categories: [], modifier: 'Normal', card: { edition: { editioncode: 'mh3' }, oracleCard: { name: 'Mountain' } } },
      { quantity: 2, categories: ['Sideboard'], card: { oracleCard: { name: 'Fatal Push' } } },
      { quantity: 1, categories: ['Ideas'], card: { oracleCard: { name: 'Opt' } } },
    ] };
  assert.deepEqual(parseList(archidektToText(d)).lines.map(l => [l.qty, l.name, l.board, l.foil, l.set]), [
    [4, 'Lightning Bolt', 'main', true, '2x2'], [20, 'Mountain', 'main', false, 'mh3'], [2, 'Fatal Push', 'side', false, undefined], [1, 'Opt', 'maybe', false, undefined],
  ]);
});
await t('Scryfall CSV and TCGplayer decks', () => {
  const csv = 'section,count,name,mana_cost,type,set,set_code,collector_number,lang,rarity\nmainboard,4,"Fire // Ice",,,MH2,mh2,290,en,uncommon\nsideboard,2,Fatal Push,,,AER,aer,57,en,uncommon\noutside,1,Lurrus of the Dream-Den,,,,iko,226,en,rare\n';
  assert.deepEqual(parseList(scryfallCsvToText(csv)).lines.map(l => [l.qty, l.name, l.board, l.set]), [[1, 'Lurrus of the Dream-Den', 'side', 'iko'], [4, 'Fire // Ice', 'main', 'mh2'], [2, 'Fatal Push', 'side', 'aer']]);
  const tcg = { result: { deck: { name: 'Burn', format: 'Modern', subDecks: { maindeck: [{ cardID: 1, quantity: 4 }], sideboard: [{ cardID: 2, quantity: 2 }] } }, cards: { 1: { name: 'Lightning Bolt', set: 'Masters 25' }, 2: { name: 'Fatal Push' } } } };
  assert.deepEqual(parseList(tcgplayerToText(tcg)).lines.map(l => [l.qty, l.name, l.board, l.set]), [[4, 'Lightning Bolt', 'main', undefined], [2, 'Fatal Push', 'side', undefined]]);
});

/* ---------- the Worker, with the other sites faked ---------- */
const realFetch = globalThis.fetch;
const calls = [];
const routes = new Map();
const reply = (body, status = 200, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': type } });
globalThis.fetch = async (url, init) => {
  const u = String(url); calls.push({ url: u, headers: init?.headers || {} });
  for (const [k, f] of routes) if (u.startsWith(k)) return f(u);
  return reply('not found', 404, 'text/plain');
};

await t('fetchDeck reads each site through fixed hosts', async () => {
  routes.set('https://archidekt.com/api/decks/42/', () => reply({ name: 'Boros Energy', deckFormat: 2, description: '', categories: [], cards: [{ quantity: 4, categories: [], card: { oracleCard: { name: 'Lightning Bolt' }, edition: { editioncode: '2x2' }, collectorNumber: '117' } }] }));
  const d = await fetchDeck('https://archidekt.com/decks/42/boros', {});
  assert.deepEqual([d.site, d.id, d.source, d.name, d.format], ['archidekt', '42', 'archidekt:42', 'Boros Energy', 'modern']);
  assert.match(d.text, /^Deck\n4 Lightning Bolt \(2X2\) 117/);
  assert.equal(calls.at(-1).url, 'https://archidekt.com/api/decks/42/');

  routes.set('https://www.mtggoldfish.com/deck/download/77', () => reply('4 Lightning Bolt\n56 Mountain\n\n2 Fatal Push\n', 200, 'text/plain'));
  routes.set('https://www.mtggoldfish.com/deck/77', () => reply('<html><h1 class="title">Mono Red Burn <span class="author">by someone</span></h1><p>Format: Modern\n</p></html>', 200, 'text/html'));
  const g = await fetchDeck('https://www.mtggoldfish.com/deck/77', {});
  assert.deepEqual([g.name, g.format, g.source], ['Mono Red Burn', 'modern', 'mtggoldfish:77']);
  assert.match(g.text, /2 Fatal Push/);

  // Archetype pages resolve to their featured deck and keep the archetype's name.
  routes.set('https://www.mtggoldfish.com/archetype/standard-izzet-spellementals-woe', () => reply('<html><title>Izzet Spellementals Deck for Magic: the Gathering</title><h1 class="title">Izzet Spellementals <span>by x</span></h1><a href="/deck/arena_download/77">Arena</a><a href="/deck/download/77">Download</a></html>', 200, 'text/html'));
  const arch = await fetchDeck('https://www.mtggoldfish.com/archetype/standard-izzet-spellementals-woe#paper', {});
  assert.deepEqual([arch.name, arch.source, arch.format], ['Izzet Spellementals', 'mtggoldfish:77', 'modern']);
  assert.deepEqual(goldfishArchetypeDeck('<a href="/deck/6900001#paper">x</a>'), { id: '6900001', name: '' });
  routes.set('https://www.mtggoldfish.com/archetype/empty', () => reply('<html><h1 class="title">Nothing</h1></html>', 200, 'text/html'));
  await assert.rejects(fetchDeck('https://www.mtggoldfish.com/archetype/empty', {}), e => e.code === 'not_found');
  // A bot wall in place of the download.
  routes.set('https://www.mtggoldfish.com/deck/78', () => reply('<html></html>', 200, 'text/html'));
  routes.set('https://www.mtggoldfish.com/deck/download/78', () => reply('<!DOCTYPE html><title>Just a moment...</title>', 200, 'text/html'));
  await assert.rejects(fetchDeck('https://www.mtggoldfish.com/deck/78', {}), e => e.code === 'blocked');
  routes.set('https://archidekt.com/api/decks/43/', () => reply('', 403));
  await assert.rejects(fetchDeck('https://archidekt.com/decks/43', {}), e => e.code === 'blocked');
  await assert.rejects(fetchDeck('https://archidekt.com/decks/44', {}), e => e.code === 'not_found');
});
await t('Moxfield only with an approved user agent', async () => {
  await assert.rejects(fetchDeck('https://moxfield.com/decks/abcd1234', {}), e => e.code === 'needs_export');
  assert.ok(!calls.some(c => c.url.includes('moxfield')));
  routes.set('https://api2.moxfield.com/v3/decks/all/abcd1234', () => reply({ name: 'Izzet', format: 'modern', boards: { mainboard: { cards: { x: { quantity: 4, card: { name: 'Opt', set: 'dom', cn: '60' } } } } } }));
  const d = await fetchDeck('https://moxfield.com/decks/abcd1234', { MOXFIELD_USER_AGENT: 'the75/1.0 approved' });
  assert.equal(d.name, 'Izzet');
  assert.equal(calls.at(-1).headers['User-Agent'], 'the75/1.0 approved');
});
await t('profiles: MTGGoldfish by username through its deck search', async () => {
  const row = (id, name, fmt, who, date) => `<tr><td>${date}</td><td><a href="/deck/${id}#paper">${name}</a></td><td>User Submitted</td><td>${fmt}</td><td>${who}</td></tr>`;
  const page1 = `<table class="table-striped"><thead><tr><th>Date</th><th>Deck</th></tr></thead><tbody>${row(8002261, 'Jace', 'Standard', 'deadbabyunicorn', '2026-10-15')}${row(7798104, 'grixis &amp; casey', 'Modern', 'deadbabyunicorn', '2026-05-23')}${row(5, 'Other', 'Modern', 'deadbabyunicorn2', '2026-01-01')}</tbody></table><div>Displaying <b>1&nbsp;-&nbsp;3</b> of <b>4</b> in total</div><a href="/deck_searches/create?page=2">2</a>`;
  const page2 = `<table>${row(3770126, 'My turn', 'Commander', 'DeadBabyUnicorn', '2021-02-18')}</table><div>Displaying <b>4 - 4</b> of <b>4</b> in total</div>`;
  const r = goldfishSearchResults(page1, 'deadbabyunicorn');
  assert.equal(r.rows, 3); assert.equal(r.total, 4);
  assert.deepEqual(r.decks.map(d => [d.id, d.name, d.format, d.date]), [['8002261', 'Jace', 'standard', '2026-10-15'], ['7798104', 'grixis & casey', 'modern', '2026-05-23']]);
  routes.set('https://www.mtggoldfish.com/deck_searches/create?', u => {
    const q = new URL(u).searchParams;
    assert.equal(q.get('deck_search[types][]'), 'user'); assert.equal(q.get('deck_search[player]'), 'deadbabyunicorn'); assert.match(q.get('deck_search[date_range]'), /^01\/01\/2010 - \d\d\/\d\d\/\d{4}$/);
    return reply(q.get('page') === '2' ? page2 : page1, 200, 'text/html');
  });
  const decks = await listUserDecks('mtggoldfish', 'deadbabyunicorn', {});
  assert.deepEqual(decks.map(d => [d.id, d.format]), [['8002261', 'standard'], ['7798104', 'modern'], ['3770126', 'commander']]);
  assert.equal(decks[0].url, 'https://www.mtggoldfish.com/deck/8002261');
  routes.set('https://www.mtggoldfish.com/deck_searches/create?', () => reply('<p>Displaying <b>0</b> in total</p>', 200, 'text/html'));
  await assert.rejects(listUserDecks('mtggoldfish', 'nobody', {}), e => e.code === 'not_found');
});
await t('profiles: Archidekt pages, owner filter, next links stay on Archidekt', async () => {
  routes.set('https://archidekt.com/api/decks/v3/?ownerUsername=havok&orderBy=-updatedAt&pageSize=50', () => reply({
    results: [{ id: 1, name: 'Burn', deckFormat: 2, owner: { username: 'Havok' } }, { id: 2, name: 'Not mine', owner: { username: 'havok2' } }, { id: 3, name: 'Cmdr', deckFormat: 3 }],
    next: 'https://archidekt.com/api/decks/v3/?ownerUsername=havok&page=2' }));
  routes.set('https://archidekt.com/api/decks/v3/?ownerUsername=havok&page=2', () => reply({ results: [{ id: 4, name: 'Pauper Elves', deckFormat: 6 }], next: 'https://evil.example/steal' }));
  const decks = await listUserDecks('archidekt', 'havok', {});
  assert.deepEqual(decks.map(d => [d.id, d.format]), [['1', 'modern'], ['3', 'commander'], ['4', 'pauper']]);
  assert.ok(!calls.some(c => c.url.includes('evil')));
  await assert.rejects(listUserDecks('archidekt', 'bad name!', {}), e => e.code === 'bad_link');
  await assert.rejects(listUserDecks('tappedout', 'havok', {}), e => e.code === 'bad_link');
  await assert.rejects(listUserDecks('moxfield', 'havok', {}), e => e.code === 'needs_export');
});

const env = { DB: d1(), ASSETS: { fetch: () => new Response('asset') } };
const ORIGIN = 'https://the75mtg.us';
let jar = '';
const api = async (method, path, body) => {
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers: { 'CF-Connecting-IP': '9.9.9.9', ...(jar ? { Cookie: jar } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: ORIGIN } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), env, { waitUntil: p => p });
  for (const c of res.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); if (kv.startsWith('t75s=')) jar = kv; }
  return { status: res.status, data: await res.json() };
};
const O = '4457ed35-7c10-48c8-9776-456485fdf070';

await t('import routes need a signed-in user', async () => {
  assert.equal((await api('GET', '/api/import/sources')).status, 401);
  assert.equal((await api('POST', '/api/import/deck', { url: 'https://archidekt.com/decks/42' })).status, 401);
});
await t('import routes', async () => {
  assert.equal((await api('POST', '/api/auth/signup', { email: 'i@x.com', username: 'importer', password: 'longenough' })).status, 200);
  assert.equal((await api('GET', '/api/import/config')).data.moxfield, false);
  let r = await api('POST', '/api/import/deck', { url: 'https://archidekt.com/decks/42' });
  assert.equal(r.status, 200); assert.equal(r.data.deck.source, 'archidekt:42');
  r = await api('POST', '/api/import/deck', { url: 'https://evil.example/decks/1' });
  assert.equal(r.status, 400);
  r = await api('POST', '/api/import/deck', { url: 'https://moxfield.com/decks/abcd1234' });
  assert.equal(r.status, 400); assert.equal(r.data.code, 'needs_export');
  r = await api('GET', '/api/import/profile?site=archidekt&user=havok');
  assert.equal(r.status, 200); assert.equal(r.data.decks.length, 3);

  const deck = (name, source) => ({ name, format: 'modern', source, cards: [{ o: O, p: '', q: 4, b: 'main', n: 'Lightning Bolt' }], colors: 'R', price: 3.5 });
  r = await api('POST', '/api/import/save', { decks: [deck('Burn', 'archidekt:42'), deck('Burn 2', 'file:abc')] });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.ids.length, 2);
  const saved = await api('GET', `/api/decks/${r.data.ids[0]}`);
  assert.equal(saved.data.name, 'Burn'); assert.equal(saved.data.is_public, false); assert.equal(saved.data.source, 'archidekt:42'); assert.equal(saved.data.card_count, 4);
  const src = (await api('GET', '/api/import/sources')).data.sources;
  assert.deepEqual(Object.keys(src).sort(), ['archidekt:42', 'file:abc']);
  assert.equal(src['archidekt:42'], r.data.ids[0]);

  assert.equal((await api('POST', '/api/import/save', { decks: Array.from({ length: 11 }, (_, i) => deck('D' + i, '')) })).status, 400);
  assert.equal((await api('POST', '/api/import/save', { decks: [{ ...deck('Bad', ''), format: 'commander' }] })).status, 400);
  assert.equal((await api('POST', '/api/import/save', { decks: [] })).status, 400);
});

await t('YouTube videos: the deck link or the list in the description', async () => {
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ', 'youtube.com/live/dQw4w9WgXcQ'])
    assert.deepEqual(parseLink(u), { site: 'youtube', id: 'dQw4w9WgXcQ' }, u);
  assert.equal(parseLink('https://www.youtube.com/@aspiringspike'), null);
  // A list written out in the description, with timestamps and links around it left out.
  const desc = 'Today we play Burn!\n0:00 Intro\n12:34 Game 1\n\nDecklist:\n4 Lightning Bolt\n4x Fatal Push\n• 52 Mountain\n\nSideboard:\n2 Opt\n\nhttps://twitch.tv/x\n';
  assert.equal(listFromDescription(desc), '4 Lightning Bolt\n4 Fatal Push\n52 Mountain\n\nSideboard\n2 Opt');
  assert.equal(listFromDescription('4 Lightning Bolt\n2 games today'), '');
  // Player endpoint gives the description; the list comes from it.
  routes.set('https://www.youtube.com/youtubei/v1/player', () => reply({ videoDetails: { title: 'Burn to Mythic', author: 'Some Streamer', shortDescription: desc } }));
  const v = await fetchDeck('https://youtu.be/aaaaaaaaaaa', {});
  assert.deepEqual([v.site, v.source, v.name], ['youtube', 'youtube:aaaaaaaaaaa', 'Burn to Mythic']);
  assert.match(v.text, /^4 Lightning Bolt\n4 Fatal Push\n52 Mountain\n\nSideboard\n2 Opt$/);
  assert.match(v.description, /Some Streamer · Burn to Mythic/);
  // A deck link in the description wins: that deck is imported, credited to the video.
  routes.set('https://www.youtube.com/youtubei/v1/player', () => reply({ videoDetails: { title: 'Boros Energy guide', author: 'Pro', shortDescription: 'List: https://archidekt.com/decks/42/boros.\nSub!' } }));
  const l = await fetchDeck('https://www.youtube.com/watch?v=bbbbbbbbbbb', {});
  assert.deepEqual([l.site, l.source, l.name], ['archidekt', 'archidekt:42', 'Boros Energy']);
  assert.match(l.description, /From Pro · Boros Energy guide \(https:\/\/www\.youtube\.com\/watch\?v=bbbbbbbbbbb\)/);
  // Player endpoint refused: the watch page is read instead.
  routes.set('https://www.youtube.com/youtubei/v1/player', () => reply('', 403));
  routes.set('https://www.youtube.com/watch?v=ccccccccccc', () => reply(`<html><script>var x = {"videoDetails":{"title":"Watch page","author":"Ch","shortDescription":${JSON.stringify(desc)}}}</script></html>`, 200, 'text/html'));
  assert.match((await fetchDeck('https://www.youtube.com/watch?v=ccccccccccc', {})).text, /52 Mountain/);
  // Nothing to import.
  routes.set('https://www.youtube.com/youtubei/v1/player', () => reply({ videoDetails: { title: 'Vlog', author: 'Ch', shortDescription: 'No list today' } }));
  await assert.rejects(fetchDeck('https://youtu.be/ddddddddddd', {}), e => e.code === 'not_found');
  // A bot check on the player endpoint (what YouTube gives servers) isn't "private": the description comes from
  // the "next" endpoint instead. Modelled on a real video whose description links an MTGGoldfish deck.
  routes.set('https://www.youtube.com/youtubei/v1/player', () => reply({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } }));
  routes.set('https://www.youtube.com/youtubei/v1/next', () => reply({ contents: { twoColumnWatchNextResults: { results: { results: { contents: [
    { videoPrimaryInfoRenderer: { title: { runs: [{ text: 'Vengeance is BEST Served Cold?! | Goryo’s Cryo | Modern Challenge' }] } } },
    { videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: { title: { runs: [{ text: 'YungDingo' }] } } }, attributedDescription: { content: '00:00 Round 1\nDecklist: https://www.mtggoldfish.com/deck/77\nSleeves: code DINGO' } } },
  ] } } } } }));
  const bot = await fetchDeck('https://youtu.be/MjULx-gXjKU?is=54QYw9GzeXembn_L', {});
  assert.deepEqual([bot.site, bot.source], ['mtggoldfish', 'mtggoldfish:77']);
  assert.match(bot.description, /YungDingo · Vengeance is BEST Served Cold/);
  // Every route blocked: say so, and how to get round it, rather than calling the video private.
  routes.set('https://www.youtube.com/youtubei/v1/next', () => reply('', 403));
  routes.set('https://www.youtube.com/watch?v=eeeeeeeeeee', () => reply('<html>bot check</html>', 200, 'text/html'));
  await assert.rejects(fetchDeck('https://youtu.be/eeeeeeeeeee', {}), e => e.code === 'blocked' && /copy the deck link/.test(e.message));
  // Watch page with the data embedded (ytInitialData) still works when the APIs are blocked.
  routes.set('https://www.youtube.com/watch?v=fffffffffff', () => reply(`<html><script>var ytInitialData = ${JSON.stringify({ x: { videoSecondaryInfoRenderer: { attributedDescription: { content: 'List https://archidekt.com/decks/42/a' } } } })};</script></html>`, 200, 'text/html'));
  assert.equal((await fetchDeck('https://youtu.be/fffffffffff', {})).source, 'archidekt:42');
  routes.delete('https://www.youtube.com/youtubei/v1/next');
});

globalThis.fetch = realFetch;
console.log(`\n${n} import checks passed`);
