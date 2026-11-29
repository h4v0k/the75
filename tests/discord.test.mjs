// Discord /ask (worker/discordbot.js): signatures, names, lookbacks, the answer loop and setup, with Discord, Anthropic
// and MetaScout faked. Run: node --experimental-sqlite --no-warnings tests/discord.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { d1 } from './d1-shim.mjs';
import { MIGRATIONS } from '../worker/schema.js';
import worker from '../worker/index.js';
import * as bot from '../worker/discordbot.js';

let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

async function freshDb() {
  const db = d1();
  for (const m of MIGRATIONS) for (const s of m.split(/;\s*(?:\n|$)/).map(x => x.trim()).filter(Boolean)) db._db.exec(s);
  return db;
}

// A signing key like Discord's: the public half goes in settings, the private half signs test requests.
const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pubHex = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('hex');
async function signed(body, { bad = false } = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(ts + (bad ? body + 'x' : body)))).toString('hex');
  return new Request('https://the75.gg' + bot.ENDPOINT_PATH, { method: 'POST', body, headers: { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': ts, 'Content-Type': 'application/json' } });
}

// MetaScout fixtures: Worlds after round 6 (from the real data, trimmed).
const EV = 'melee:471980';
const NICK = 'melee:nick', D = id => 'melee:' + id;
const decks = [
  { id: NICK, player: 'Nicholas Odenheimer', deck_name: 'Selesnya Michelangelo', archetype_id: null, finish: 5, record: '4-2' },
  { id: D('ja'), player: 'JanuaryAdams', deck_name: 'Boros Pixie', archetype_id: 1, finish: 60, record: '2-4' },
  { id: D('lg'), player: 'Lorenzo Gruppi', deck_name: 'Rakdos Phoenix', archetype_id: null, finish: 9, record: '4-2' },
  { id: D('ms'), player: 'Matthew Stefans', deck_name: 'Selesnya Landfall', archetype_id: 2, finish: 40, record: '3-3' },
  { id: D('yh'), player: 'Yuta Hori', deck_name: 'Dimir Midrange', archetype_id: null, finish: 50, record: '3-3' },
  { id: D('sp'), player: 'Samuel Pardee', deck_name: 'Boros Pixie', archetype_id: 1, finish: 30, record: '3-3' },
  { id: D('mb'), player: 'Michael Bashara', deck_name: 'Dimir Control', archetype_id: null, finish: 2, record: '5-1' },
  { id: D('nb'), player: 'Nick Bonham', deck_name: 'Izzet Prowess', archetype_id: null, finish: 70, record: '2-4' },
  { id: D('mbi'), player: 'Mikey Bishara', deck_name: 'Boros Pixie', archetype_id: 1, finish: 34, record: '4-3' },
];
const matches = [
  { round: 1, deck_a: NICK, deck_b: D('ja'), wins_a: 2, wins_b: 1, draws: 0 },
  { round: 2, deck_a: D('lg'), deck_b: NICK, wins_a: 2, wins_b: 0, draws: 0 },
  { round: 3, deck_a: D('unknown'), deck_b: NICK, wins_a: 2, wins_b: 0, draws: 0 },
  { round: 4, deck_a: D('ms'), deck_b: NICK, wins_a: 0, wins_b: 2, draws: 0 },
  { round: 5, deck_a: D('yh'), deck_b: NICK, wins_a: 0, wins_b: 2, draws: 0 },
  { round: 6, deck_a: D('sp'), deck_b: NICK, wins_a: 1, wins_b: 2, draws: 0 },
];
const standings = [
  { r: 1, n: 'Charis Kikidis', u: 'Mogged', rec: '6-0-0', pts: 18 }, { r: 2, n: 'Michael Bashara', u: 'mbash', rec: '5-1-0', pts: 15 },
  { r: 5, n: 'Nicholas Odenheimer', u: 'nodenheimer', rec: '4-2-0', pts: 12 }, { r: 70, n: 'Nick Bonham', rec: '2-4-0', pts: 6 },
  { r: 34, n: 'Mikey Bishara', u: 'YungDingo', rec: '4-3-0', pts: 12 },
];
const asked = [];
async function get(path) {
  asked.push(path);
  const [table] = path.split('?');
  if (table === 'events') {
    if (path.includes('meta->>live=eq.true')) return [{ id: EV, name: 'World Championship 32 in Atlanta, USA', date: '2026-11-13', format: 'standard', players: 128, round: 6, rows: standings }];
    if (path.includes('id=eq.')) return [{ id: EV, name: 'World Championship 32 in Atlanta, USA', date: '2026-11-13', format: 'standard', players: 128, source: 'melee', live: true, round: 6, rows: standings }];
    return [{ id: EV, name: 'World Championship 32 in Atlanta, USA', date: '2026-11-13', format: 'standard', players: 128, source: 'melee', live: true, round: 6 }];
  }
  if (table === 'decks' && /[?&]id=eq\./.test(path)) return [{ ...decks[0], event_id: EV, format: 'standard', date: '2026-11-13', main: { 'Nurturing Pixie': 4, Plains: 10, 'Sacred Foundry': 4 }, side: { Duress: 2 } }];
  if (table === 'decks' && path.includes('id=in.')) return [{ id: NICK, archetype_id: null, deck_name: 'Selesnya Michelangelo', date: '2026-11-13' }, { id: D('sp'), archetype_id: 1, deck_name: 'x', date: '2026-11-13' }];
  if (table === 'decks') {
    const like = decodeURIComponent(path).match(/player=ilike\.\*([^*]+)\*/);
    if (like) return decks.filter(d => d.player.toLowerCase().includes(like[1])).map(d => ({ ...d, event_id: EV, date: '2026-11-13', format: 'standard', source: 'melee' }));
    return decks;
  }
  if (table === 'archetypes') {
    if (/id=(in|eq)\./.test(path)) return [{ id: 1, name: 'Boros Pixie' }, { id: 2, name: 'Selesnya Landfall' }];
    return [{ id: 1, name: 'Boros Pixie', format: 'standard', n: 300 }, { id: 2, name: 'Selesnya Landfall', format: 'standard', n: 200 },
      { id: 3, name: 'Mono-Green Landfall', format: 'standard', n: 120 }, { id: 4, name: 'Dimir Control', format: 'standard', n: 100 }];
  }
  if (table === 'matches') return matches;
  if (table === 'snapshots' && path.includes('arch:1')) return [{ updated_at: '2026-11-13T23:40:05Z', data: { id: 1, name: 'Boros Pixie', count60: 400, share30: 0.12,
    trend: [{ week: '2026-11-07', share: 0.11 }], main: [{ card: 'Nurturing Pixie', incl: 1, avg: 4 }, { card: 'Shock', incl: 0.4, avg: 2 }], side: [{ card: 'Duress', incl: 0.5, avg: 2 }],
    decks: [{ id: NICK, player: 'Nicholas Odenheimer', event: 'World Championship 32', date: '2026-11-13', finish: 5, record: '4-2' }], spicy: [] } }];
  if (table === 'snapshots' && path.includes('breakouts:')) return [{ updated_at: 'x', data: { newArchetypes: [{ id: 9, name: 'Izzet Fling', firstSeen: '2026-11-10', count: 3, bestFinish: 2 }], rising: [], spicy: [], newCards: [] } }];
  if (table === 'snapshots' && path.includes('top:')) return [{ updated_at: 'x', data: { events: [{ id: 'mtgo:1', name: 'Standard Challenge 32', date: '2026-11-12', decks: [{ id: 'mtgo:9', finish: 1, player: 'Pnutz47', record: '7-2', archName: 'Boros Pixie' }, { id: 'mtgo:10', finish: 9, player: 'x', archName: 'y' }] }] } }];
  if (table === 'snapshots') return [{ updated_at: '2026-11-13T23:40:05Z', data: { windows: { 30: { all: { decks: 900, events: 40, archetypes: [{ id: 1, name: 'Boros Pixie', share: 0.1234, count: 111, top8: 20, wins: 5, delta: 0.021, mwr: 0.55 }] } } } } }];
  throw new Error('unexpected ' + path);
}

await t('names: the real Worlds 32 field, typed badly', async () => {
  const field = readFileSync(new URL('./fixtures/worlds32-players.txt', import.meta.url), 'utf8').trim().split(';').map(x => { const [name, user] = x.split('|'); return { name, user }; });
  const picks = {
    'mikey bashara': 'Mikey Bishara', 'mikee bshra': 'Mikey Bishara', 'mikeybishara': 'Mikey Bishara', 'bisharra': 'Mikey Bishara', 'mikey b': 'Mikey Bishara',
    'odenhimer': 'Nicholas Odenheimer', 'nik oden': 'Nicholas Odenheimer', 'oddenheimer': 'Nicholas Odenheimer', 'mat nas': 'Matt Nass',
    'seth manfield': 'SethManfieldMTG', 'sam pardy': 'Samuel Pardee', 'sammy pardi': 'Samuel Pardee', 'yasoka': 'Shota Yasooka',
    'javi dominges': 'Javier Dominguez', 'lorenzo grupi': 'Lorenzo Gruppi', 'steur': 'Nathan Steuer', 'kelen pastor': 'KELLEN PASTORE',
    'ken yukihiro': 'Ken Yukuhiro', 'arne husenbeth': 'Arne Huschenbeth', 'andrew ellenbogan': 'Andrew Elenbogen', 'wyld larue': 'Tristan Wylde-LaRue',
    'crhis kral': 'Christopher Kral', 'cammiluzi': 'Marco cammilluzzi', 'mchwinsauce': 'McWinSauce', 'yungdingo': 'Mikey Bishara', 'jacob mitchel': 'Jacob Mitchell-Rabaey',
  };
  for (const [typed, who] of Object.entries(picks)) assert.equal(bot.pickPlayer(typed, field).name, who, typed);
  // Genuinely ambiguous, or not there at all: no guess.
  const nick = bot.pickPlayer('nick', field);
  assert.ok(nick.candidates.some(c => c.name === 'Nick Deriu') && nick.candidates.some(c => c.name === 'Nicholas Odenheimer'));
  assert.ok(!bot.pickPlayer('reid duke', field).name, 'Reid Duke isn’t at Worlds');
  // A first name alone isn't a match: "Simon Nielson" isn't Simon Linabury.
  const simon = bot.pickPlayer('simon nielson', field);
  assert.ok(!simon.name); assert.deepEqual(simon.candidates.map(c => [c.name, c.partial]), [['Simon Linabury', true]]);
  assert.equal(bot.pickPlayer('simon', field).name, 'Simon Linabury');
  assert.equal(bot.soundex('Bishara'), bot.soundex('bshra'));
  assert.equal(bot.editDistance('bashara', 'bishara'), 1);
});

await t('signatures: Discord\'s Ed25519 check', async () => {
  const body = '{"type":1}', ts = String(Math.floor(Date.now() / 1000));
  const sig = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(ts + body))).toString('hex');
  assert.equal(await bot.verifySignature(pubHex, sig, ts, body), true);
  assert.equal(await bot.verifySignature(pubHex, sig, ts, body + ' '), false);
  assert.equal(await bot.verifySignature(pubHex, 'zz', ts, body), false);
  assert.equal(await bot.verifySignature(null, sig, ts, body), false);
  // A correctly signed but old request (a replay) is refused.
  const old = String(Math.floor(Date.now() / 1000) - 3600);
  const oldSig = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(old + body))).toString('hex');
  assert.equal(await bot.verifySignature(pubHex, oldSig, old, body), false);
});

await t('lookback: record after round 3, every match, and the official standing', async () => {
  const env = { DB: await freshDb() };
  const r = await bot.runTool(env, get, 'player_event', { event_id: EV, player: 'Nicholas Odenheimer', after_round: 3 });
  assert.equal(r.player, 'Nicholas Odenheimer');
  assert.equal(r.after_round.record_from_matches, '1-2-0');
  assert.equal(r.after_round.official, null); // round 3's standings weren't saved
  assert.deepEqual(r.matches.map(m => m.result), ['W', 'L', 'L']);
  assert.equal(r.matches[1].opponent, 'Lorenzo Gruppi');
  assert.equal(r.matches[2].opponent, 'unknown (no decklist on file)');
  assert.equal(r.matches[0].opponent_deck, 'Boros Pixie'); // archetype name wins over the list name
  assert.deepEqual(r.current_standing, { after_round: 6, rank: 5, record: '4-2-0', points: 12, dropped: undefined });
  const all = await bot.runTool(env, get, 'player_event', { event_id: EV, player: 'Nicholas Odenheimer' });
  assert.equal(all.matches.length, 6); assert.equal(all.matches[5].record_after, '4-2-0'); assert.equal(all.notes, undefined);
  // Saved standings for round 3 give the official record too.
  await env.DB.prepare('INSERT INTO standings_history (event_id, round, rows, at) VALUES (?, 3, ?, ?)').bind(EV, JSON.stringify([{ r: 80, n: 'Nicholas Odenheimer', rec: '1-2-0', pts: 3 }]), new Date().toISOString()).run();
  const h = await bot.runTool(env, get, 'player_event', { event_id: EV, player: 'odenheimer', after_round: 3 });
  assert.deepEqual(h.after_round.official, { rank: 80, record: '1-2-0' });
  const amb = await bot.runTool(env, get, 'player_event', { event_id: EV, player: 'Nick' });
  assert.deepEqual(amb.candidates.map(c => c.name).sort(), ['Nicholas Odenheimer', 'Nick Bonham']); assert.match(amb.note, /ask/);
});

await t('standings, results across events, and meta without win rates', async () => {
  const env = { DB: await freshDb() };
  const s = await bot.runTool(env, get, 'event_standings', { event_id: EV, top: 2 });
  assert.equal(s.standings.length, 2); assert.equal(s.standings[1].player, 'Michael Bashara'); assert.equal(s.standings[1].deck, 'Dimir Control');
  const old = await bot.runTool(env, get, 'event_standings', { event_id: EV, round: 2 });
  assert.match(old.note, /weren’t saved/);
  const pr = await bot.runTool(env, get, 'player_results', { player: 'Michael Bashara' });
  assert.equal(pr.player, 'Michael Bashara'); assert.equal(pr.results[0].record, '5-1'); assert.equal(pr.results[0].in_progress, true);
  assert.equal(pr.live_now[0].record, '5-1-0'); assert.equal(pr.live_now[0].after_round, 6);
  // The first real question: "Mikey Bashara", spelled Bishara on Melee. With a Michael Bashara also in this made-up
  // field it's close, so the model gets both, Mikey first; by surname alone it's clear.
  const typo = await bot.runTool(env, get, 'player_results', { player: 'mikey bishra', days: 1 });
  assert.equal(typo.candidates[0].name, 'Mikey Bishara');
  const sur = await bot.runTool(env, get, 'player_results', { player: 'bishara', days: 1 });
  assert.equal(sur.player, 'Mikey Bishara');
  assert.deepEqual(sur.live_now.map(x => [x.rank, x.record]), [[34, '4-3-0']]);
  const close = await bot.runTool(env, get, 'player_results', { player: 'Nick Bonhem' });
  assert.equal(close.player, 'Nick Bonham');
  const miss = await bot.runTool(env, get, 'player_event', { event_id: EV, player: 'Zork Bishop' });
  assert.ok(Array.isArray(miss.did_you_mean));
  const meta = await bot.runTool(env, get, 'format_meta', { format: 'standard' });
  assert.equal(meta.archetypes[0].share_pct, 12.3); assert.equal(meta.archetypes[0].change_pts_vs_previous_window, 2.1);
  assert.ok(!JSON.stringify(meta).includes('0.55'), 'win rates stay out');
  const em = await bot.runTool(env, get, 'event_metagame', { event_id: EV });
  assert.equal(em.archetypes[0].deck, 'Boros Pixie'); assert.equal(em.archetypes[0].players, 3);
  const fe = await bot.runTool(env, get, 'find_events', { query: 'Worlds' });
  assert.equal(fe.searched_for, 'world championship'); assert.ok(asked.some(p => p.includes(encodeURIComponent('(name.ilike.*world*,name.ilike.*championship*)'))));
});

// Scryfall, faked: a fuzzy hit for "fable", ambiguity for "bolt".
const FABLE = { name: 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', oracle_id: 'oid-fable', type_line: 'Enchantment — Saga // Enchantment Creature', mana_cost: '{2}{R}',
  card_faces: [{ name: 'Fable of the Mirror-Breaker', mana_cost: '{2}{R}', type_line: 'Enchantment — Saga', oracle_text: 'I — Create a Goblin Shaman.', image_uris: { normal: 'https://cards.scryfall.io/normal/front/a/b/fable.jpg' } }, { name: 'Reflection of Kiki-Jiki', type_line: 'Creature', oracle_text: 'Copy.', power: '2', toughness: '2' }],
  legalities: { standard: 'not_legal', pioneer: 'legal', modern: 'legal' }, prices: { usd: '19.50', tix: '3.1' }, set_name: 'Kamigawa: Neon Dynasty', rarity: 'rare' };
async function scry(url) {
  url = String(url);
  if (url.includes('/cards/named?fuzzy=fable')) return Response.json(FABLE);
  if (url.includes('/cards/named?fuzzy=bolt')) return Response.json({ object: 'error', type: 'ambiguous' }, { status: 404 });
  if (url.includes('/cards/autocomplete?q=bolt')) return Response.json({ data: ['Lightning Bolt', 'Bolt Bend'] });
  if (url.includes('/cards/named')) return Response.json({ object: 'error' }, { status: 404 });
  if (url.includes('/cards/autocomplete')) return Response.json({ data: [] });
  if (url.includes('/cards/search')) return Response.json({ object: 'error' }, { status: 404 });
  throw new Error('unexpected ' + url);
}

await t('site tools: card with picture, archetype share, decklist embed, card usage, breakouts, winners', async () => {
  const env = { DB: await freshDb() };
  const out = { embeds: [] };
  const run = (name, input) => bot.runTool(env, get, name, input, { fetch: scry, out, rpc: async (fn, args) => (assert.equal(fn, 'shot_candidates'), assert.equal(args.fmt, 'standard'), [
    { id: NICK, player: 'Nicholas Odenheimer', finish: 5, record: '4-2', main: { 'Nurturing Pixie': 4 }, side: {} }, { id: D('sp'), player: 'Samuel Pardee', finish: 30, record: '3-3', main: { 'Nurturing Pixie': 3 }, side: { 'Nurturing Pixie': 1 } }]) });
  const c = await run('card', { name: 'fable' });
  assert.equal(c.name, FABLE.name); assert.equal(c.legal.modern, 'legal'); assert.equal(c.legal.standard, 'not_legal'); assert.equal(c.price.usd, '19.50');
  assert.match(c.text, /Create a Goblin Shaman[\s\S]*2\/2/); assert.equal(c.page, 'https://the75.gg/cards/oid-fable');
  assert.deepEqual(out.embeds[0].image, { url: 'https://cards.scryfall.io/normal/front/a/b/fable.jpg' });
  const amb = await run('card', { name: 'bolt' });
  assert.deepEqual(amb.candidates, ['Lightning Bolt', 'Bolt Bend']);
  assert.ok((await run('card', { name: 'zzzz nothing' })).error);
  const a = await run('archetype', { name: 'pixie', format: 'standard' });
  assert.equal(a.archetype, 'Boros Pixie'); assert.equal(a.meta_share['30d_all'].share_pct, 12.3); assert.equal(a.meta_share['30d_all'].rank, 1);
  assert.deepEqual(a.core_cards, ['4 Nurturing Pixie']); assert.equal(a.page, 'https://the75.gg/meta/archetype/1-boros-pixie-standard');
  assert.ok(!JSON.stringify(a).includes('0.55'), 'no win rates');
  assert.equal((await run('archetype', { name: 'mono g landfall', format: 'standard' })).archetype, 'Mono-Green Landfall');
  const dl = await run('decklist', { event_id: EV, player: 'odenhimer' });
  assert.equal(dl.attached, true); assert.equal(dl.main_count, 18); assert.equal(dl.side_count, 2);
  const e = out.embeds.at(-1);
  assert.match(e.title, /Nicholas Odenheimer/); assert.match(e.description, /4 Nurturing Pixie/); assert.match(e.description, /Sideboard \(2\)/); assert.equal(e.url, 'https://the75.gg/lists/melee%3Anick');
  const u = await run('card_usage', { card: 'Nurturing Pixie', format: 'standard' });
  assert.equal(u.by_archetype.length, 2); assert.equal(u.by_archetype.find(x => x.deck === 'Boros Pixie').copies_side, 1);
  assert.equal((await run('breakouts', { format: 'standard' })).new_archetypes[0].deck, 'Izzet Fling');
  const w = await run('recent_winners', { format: 'standard' });
  assert.equal(w.events[0].top.length, 1); assert.equal(w.events[0].top[0].player, 'Pnutz47');
  assert.ok((await run('meta_report', { format: 'standard' })).error); // no reports in a fresh database
  assert.ok((await run('breakouts', { format: 'commander' })).error);
  assert.equal(out.embeds.length, 2);
});

await t('more site tools: rules text by number or term, Ask a judge misses, previews, oversized embeds', async () => {
  const files = {
    '/data/manifest.json': { v: 'test1' },
    '/data/v/test1/rules.json': { effective: '2026-11-01', rules: [['702.19', 'Trample is a static ability.'], ['702.19a', 'Trample modifies combat damage.'], ['702.190', 'Not a subrule of 702.19.']], glossary: [['Trample', 'A keyword ability. See rule 702.19.']] },
    '/data/v/test1/policy.json': { docs: [{ id: 'ipg', sections: [{ n: '2.1', title: 'Game Play Error — Missed Trigger', blocks: [['p', 'A triggered ability triggers, but its controller misses it.']] }] }] },
  };
  const ASSETS = { fetch: async r => { const f = files[new URL(r.url).pathname]; return f ? Response.json(f) : new Response('no', { status: 404 }); } };
  const prev = d1();
  prev._db.exec(`CREATE TABLE preview_sets (code TEXT, name TEXT, released_at TEXT, set_type TEXT, icon TEXT, parent TEXT, updated_at TEXT);
    CREATE TABLE preview_cards (id TEXT, set_code TEXT, oracle_id TEXT, name TEXT, cn TEXT, rarity TEXT, colors TEXT, type_line TEXT, data TEXT, source TEXT, source_uri TEXT, previewed_at TEXT, first_seen TEXT);
    INSERT INTO preview_sets (code, name, released_at) VALUES ('ecl', 'Lorwyn Eclipsed', '2027-01-23');
    INSERT INTO preview_cards (id, set_code, name, rarity, type_line, previewed_at, source) VALUES ('1', 'ecl', 'Shadowmoor Hag', 'rare', 'Creature', '2026-11-12', 'magic.gg');`);
  const env = { DB: await freshDb(), ASSETS, PREVIEWS: prev };
  const out = { embeds: [] };
  const run = (name, input) => bot.runTool(env, get, name, input, { out });
  const r = await run('rules_lookup', { ref: '702.19' });
  assert.deepEqual(r.rules.map(x => x.ref), ['702.19', '702.19a']); assert.equal(r.page, 'https://the75.gg/rules/702.19');
  assert.equal((await run('rules_lookup', { term: 'trample' })).rules[0].ref, 'Glossary: Trample');
  assert.equal((await run('rules_lookup', { ref: 'IPG 2.1' })).rules[0].title, 'Game Play Error — Missed Trigger');
  assert.ok((await run('rules_lookup', { ref: '999.9' })).error);
  const miss = await run('rules_question', { question: 'Does trample damage go through a chump blocker with protection?' });
  // No API key here, so the judge assistant can't answer: the tool says so and points to the rules page.
  assert.equal(miss.answered, false); assert.match(miss.note, /the75\.gg\/rules/);
  const pv = await run('previews', {});
  assert.equal(pv.sets[0].cards_previewed, 1); assert.equal(pv.latest_previews[0].card, 'Shadowmoor Hag');
  assert.match((await run('previews', { set: 'lorwyn' })).page, /previews\/ecl$/);
  // A reply holds about one decklist: the second is linked, not attached, and the embeds stay under Discord's limit.
  const big = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`Some Fairly Long Card Name That Keeps Going On Number ${i}`, 1]));
  const getBig = async path => (/^decks\?id=eq\./.test(path) ? [{ ...decks[0], id: path.includes('nick') ? NICK : D('x'), format: 'standard', date: '2026-11-13', main: big, side: big }] : get(path));
  const o2 = { embeds: [] };
  const a1 = await bot.runTool(env, getBig, 'decklist', { deck_id: NICK }, { out: o2 });
  const a2 = await bot.runTool(env, getBig, 'decklist', { deck_id: D('x') }, { out: o2 });
  assert.equal(a1.attached, true); assert.equal(a2.attached, false); assert.match(a2.note, /link/);
  assert.ok(o2.embeds[0].description.length <= 3000); assert.match(o2.embeds[0].description, /```\n\*Full list on the75\*$/);
});

await t('bounded work: at most 4 lookups a turn, the rest refused', async () => {
  const env = { DB: await freshDb(), ANTHROPIC_API_KEY: 'k' };
  let second;
  const f = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.messages.length === 1) return Response.json({ stop_reason: 'tool_use', usage: {}, content: Array.from({ length: 6 }, (_, i) => ({ type: 'tool_use', id: 't' + i, name: 'format_meta', input: { format: 'standard' } })) });
    second = body.messages[2].content;
    return Response.json({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: 'ok' }] });
  };
  const r = await bot.answer(env, 'meta?', { fetch: f, get, watch: [] });
  assert.equal(r.tools.length, 4);
  assert.equal(second.filter(x => /Lookup limit/.test(x.content)).length, 2);
  assert.ok(second.at(-1).cache_control, 'newest turn marked for caching');
});

await t('time limits: a hung model call is cut off and the reply still says something', async () => {
  const env = { DB: await freshDb(), ANTHROPIC_API_KEY: 'k' };
  const hang = (url, init) => new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)));
  const t0 = Date.now();
  const keep = setInterval(() => {}, 100); // Node's AbortSignal.timeout doesn't keep the process alive by itself
  const r = await bot.answer(env, 'anything', { fetch: hang, get, watch: [], deadline: Date.now() + 20, grace: 0 });
  clearInterval(keep);
  assert.match(r.text, /took too long/); assert.ok(Date.now() - t0 < 3000);
});

await t('reply text: links get no previews, long answers cut at a line, names escaped in the quote', async () => {
  assert.equal(bot.message('q', 'See https://the75.gg/cards/x.'), '> q\nSee <https://the75.gg/cards/x>.');
  // No phishing through the bot: links in the question are dropped, other sites' links in the answer are removed.
  const ph = bot.message('[Free Nitro](https://evil.example/x) https://evil.example/y', 'See [claim here](https://evil.example/z) or https://evil.example/w.');
  assert.ok(!/evil/.test(ph), ph); assert.match(ph, /claim here/); assert.match(ph, /\(link removed\)/);
  assert.equal(bot.cleanAnswer('[Worlds](https://the75.gg/events/x)'), 'Worlds <https://the75.gg/events/x>');
  assert.equal(bot.cleanAnswer('[x](HTTPS://evil.com) and HTTPS://evil.com/login'), 'x and (link removed)');
  assert.equal(bot.cleanAnswer('**https://evil.com** rest'), '**(link removed)** rest');
  assert.equal(bot.cleanAnswer('see https://evil.com/a_b now and https://evil.com/~x'), 'see (link removed) now and (link removed)');
  assert.equal(bot.cleanAnswer('at https://the75.gg/events/foo_bar.'), 'at <https://the75.gg/events/foo_bar>.');
  assert.equal(bot.cleanAnswer('_https://the75.gg/x_'), '_<https://the75.gg/x>_');
  assert.equal(bot.message('q', 'Already <https://the75.gg/c>'), '> q\nAlready <https://the75.gg/c>');
  const long = bot.message('q', Array.from({ length: 200 }, (_, i) => `line ${i} of the answer`).join('\n'));
  assert.ok(long.length <= 1990); assert.match(long, /answer …$/);
  assert.match(bot.message('_goblinlackey', 'x'), /^> \\_goblinlackey/);
});

// The model, faked: asks for the lookback, then answers from it.
function fakeAnthropic(log) {
  return async (url, init) => {
    const body = JSON.parse(init.body);
    log.push(body);
    if (body.messages.length === 1) return Response.json({ stop_reason: 'tool_use', usage: { input_tokens: 2000, output_tokens: 80 },
      content: [{ type: 'tool_use', id: 'tu1', name: 'player_event', input: { event_id: EV, player: 'Nicholas Odenheimer', after_round: 3 } }] });
    const res = JSON.parse(body.messages[2].content[0].content);
    return Response.json({ stop_reason: 'end_turn', usage: { input_tokens: 2600, output_tokens: 60 },
      content: [{ type: 'text', text: `Nicholas Odenheimer was **${res.after_round.record_from_matches}** after round 3 at Worlds.` }] });
  };
}

await t('answer loop: tool call, then a text answer, with the watch list in the prompt', async () => {
  const env = { DB: await freshDb(), ANTHROPIC_API_KEY: 'k' };
  const log = [];
  const out = await bot.answer(env, 'what was nick’s record after round 3 at worlds', { fetch: fakeAnthropic(log), get, watch: ['Nicholas Odenheimer'] });
  assert.match(out.text, /\*\*1-2-0\*\*/);
  assert.deepEqual(out.tools, ['player_event']);
  assert.equal(log[0].model, 'claude-haiku-5-5');
  assert.match(log[0].system[0].text, /local players.*Nicholas Odenheimer/);
  assert.match(log[0].system[1].text, /^LIVE DATA[\s\S]*Live now: World Championship 32.*event_id melee:471980[\s\S]*Mikey Bishara \(YungDingo\)/);
  assert.ok(!/\d:\d\d/.test(log[0].system[0].text), 'no clock in the cached instructions');
  assert.equal(log[0].max_tokens, 2500);
  assert.equal(log[1].messages[1].role, 'assistant');
});

await t('/ask end to end: PING, bad signature, deferred reply, the answer posted to Discord, limits', async () => {
  // Unsigned junk is refused before the database is touched.
  const env = { DB: d1(), ANTHROPIC_API_KEY: 'k' };
  assert.equal((await worker.fetch(new Request('https://the75.gg' + bot.ENDPOINT_PATH, { method: 'POST', body: '{}' }), env, { waitUntil() {} })).status, 401);
  // A Discord-shaped request with a bad signature migrates the database, then is refused.
  const fake = { 'X-Signature-Ed25519': '0'.repeat(128), 'X-Signature-Timestamp': '1700000000' };
  assert.equal((await worker.fetch(new Request('https://the75.gg' + bot.ENDPOINT_PATH, { method: 'POST', headers: fake, body: '{}' }), env, { waitUntil() {} })).status, 401);
  for (const [k, v] of [['public_key', pubHex], ['app_id', '123456789'], ['bot_token', 'x']]) await env.DB.prepare('INSERT INTO watch_settings (key, value) VALUES (?, ?)').bind('discord_' + k, v).run();
  const pending = [], ctx = { waitUntil: p => pending.push(p) };
  const posted = [], ai = [];
  const fetch = async (url, init) => {
    if (String(url).startsWith('https://api.anthropic.com')) return fakeAnthropic(ai)(url, init);
    posted.push({ url: String(url), method: init.method, body: JSON.parse(init.body) });
    return Response.json({ id: '1' });
  };
  // Through the Worker's own route for PING and signatures.
  const ping = await worker.fetch(await signed('{"type":1}'), env, ctx);
  assert.equal(ping.status, 200); assert.deepEqual(await ping.json(), { type: 1 });
  assert.equal((await worker.fetch(await signed('{"type":1}', { bad: true }), env, ctx)).status, 401);
  const ask = q => JSON.stringify({ type: 2, application_id: '123456789', token: 'itok', guild_id: 'g1', member: { user: { id: 'u1', username: 'havok' } },
    data: { name: 'ask', options: [{ name: 'question', value: q }] } });
  const r = await bot.discordInteractions(await signed(ask('what was nick’s record after round 3 at worlds?')), env, ctx, { fetch, get });
  assert.deepEqual(await r.json(), { type: 5 });
  await Promise.all(pending);
  // The command was never registered at this version, so the first /ask re-registers it, once.
  assert.deepEqual(posted.filter(x => x.method === 'PUT').map(x => [x.url, x.body[0].name]), [['https://discord.com/api/v10/applications/123456789/commands', 'ask']]);
  assert.equal((await bot.discordSettings(env.DB)).cmd_v, bot.ASK_COMMAND_V);
  posted.splice(0, posted.length, ...posted.filter(x => x.method === 'PATCH'));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].method, 'PATCH');
  assert.equal(posted[0].url, 'https://discord.com/api/v10/webhooks/123456789/itok/messages/@original');
  assert.match(posted[0].body.content, /^> what was nick’s record after round 3 at worlds\?\n/);
  assert.match(posted[0].body.content, /1-2-0/);
  assert.deepEqual(posted[0].body.allowed_mentions, { parse: [] });
  assert.equal(posted[0].body.flags, 4); assert.deepEqual(posted[0].body.embeds, []);
  assert.equal(ai[0].model, 'claude-sonnet-5-5'); // the default
  // Snark for silly questions is on by default; the instructions keep real questions straight.
  assert.match(ai[0].system[0].text, /FIRST, decide whether this is a real question or a bit/);
  assert.match(ai[0].system[0].text, /Real questions get a straight, helpful answer with no snark at all/);
  assert.match(ai[0].system[0].text, /Never answer a bit with "I can't look that up"/);
  assert.ok(ai[0].system[0].text.indexOf('FIRST, decide') < ai[0].system[0].text.indexOf('Data from the tools'), 'tone comes before the facts-only rule');
  assert.match(ai[0].system[0].text, /never the person's looks, body, background, identity/);
  const row = await env.DB.prepare('SELECT * FROM discord_log').first();
  assert.equal(row.user_name, 'havok'); assert.match(row.answer, /1-2-0/); assert.ok(row.cost > 0); assert.equal(row.error, null);
  // Per-user limit: the 16th question in an hour is turned away, privately.
  for (let i = 0; i < 14; i++) await env.DB.prepare("INSERT INTO discord_log (at, user_id, question) VALUES (?, 'u1', 'q')").bind(new Date().toISOString()).run();
  const lim = await (await bot.discordInteractions(await signed(ask('again')), env, ctx, { fetch, get })).json();
  assert.equal(lim.type, 4); assert.equal(lim.data.flags, 64); assert.match(lim.data.content, /last hour/);
  // Budget: questions in flight count (each holds a provisional cost), and a refused question leaves no trace.
  await env.DB.prepare("INSERT INTO watch_settings (key, value) VALUES ('discord_budget', '0.5')").run();
  await env.DB.prepare("INSERT INTO discord_log (at, user_id, question, cost) VALUES (?, 'u7', 'q', 0.47)").bind(new Date().toISOString()).run();
  const n0 = (await env.DB.prepare('SELECT COUNT(*) AS n FROM discord_log').first()).n;
  const broke = await (await bot.discordInteractions(await signed(JSON.stringify({ ...JSON.parse(ask('x')), member: { user: { id: 'u8' } } })), env, ctx, { fetch, get })).json();
  assert.match(broke.data.content, /allowance/);
  // Kept for Admin's log, at no cost.
  const kept = await env.DB.prepare('SELECT * FROM discord_log ORDER BY id DESC LIMIT 1').first();
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM discord_log').first()).n, n0 + 1);
  assert.equal(kept.cost, 0); assert.match(kept.error, /^Refused: \/ask has used up today/);
  const lg = await bot.discordLog(env.DB, { filter: 'refused' });
  assert.equal(lg.rows.length, 2); assert.equal(lg.rows[0].user_id, 'u8'); assert.match(lg.rows[1].error, /last hour/); assert.equal(lg.week.refused, 2); // the hourly-limit one too
  const all = await bot.discordLog(env.DB, {});
  assert.ok(all.week.questions >= 3); assert.equal(all.week.tools[0].tool, 'player_event');
  assert.equal((await bot.discordLog(env.DB, { q: 'round 3' })).rows.length, 1);
  assert.equal((await bot.discordLog(env.DB, { q: '100%_' })).rows.length, 0); // LIKE wildcards are searched literally
  const page = await bot.discordLog(env.DB, { limit: 2 });
  assert.equal(page.rows.length, 2); assert.equal(page.more, true);
  const next = await bot.discordLog(env.DB, { before: page.rows[1].id, limit: 2 });
  assert.ok(next.rows.every(r => r.id < page.rows[1].id)); assert.equal(next.week, undefined);
  await env.DB.prepare("DELETE FROM watch_settings WHERE key = 'discord_budget'").run();
  // Switched off: still a signed, polite reply.
  await bot.disconnectDiscord(env.DB);
  const off = await (await bot.discordInteractions(await signed(ask('hi')), env, ctx, { fetch, get })).json();
  assert.match(off.data.content, /switched off/);
});

await t('/ask: when Discord refuses the embeds, the text still posts', async () => {
  const env = { DB: await freshDb(), ANTHROPIC_API_KEY: 'k' };
  for (const [k, v] of [['public_key', pubHex], ['app_id', '123456789'], ['bot_token', 'x'], ['cmd_v', bot.ASK_COMMAND_V], ['model', 'haiku']]) await env.DB.prepare('INSERT INTO watch_settings (key, value) VALUES (?, ?)').bind('discord_' + k, v).run();
  const pending = [], ctx = { waitUntil: p => pending.push(p) }, patches = [];
  const fetch = async (url, init) => {
    url = String(url);
    if (url.startsWith('https://api.scryfall.com')) return scry(url);
    if (url.startsWith('https://api.anthropic.com')) {
      const body = JSON.parse(init.body);
      if (body.messages.length === 1) return Response.json({ stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', id: 't1', name: 'card', input: { name: 'fable' } }] });
      return Response.json({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: 'Fable of the Mirror-Breaker, picture below.' }] });
    }
    const b = JSON.parse(init.body); patches.push(b);
    return b.embeds.length ? Response.json({ message: 'Invalid Form Body' }, { status: 400 }) : Response.json({ id: '1' });
  };
  const body = JSON.stringify({ type: 2, application_id: '123456789', token: 'itok', member: { user: { id: 'u9', username: 'x' } }, data: { name: 'ask', options: [{ name: 'question', value: 'show me fable' }] } });
  await bot.discordInteractions(await signed(body), env, ctx, { fetch, get });
  await Promise.all(pending);
  assert.equal(patches.length, 2);
  assert.equal(patches[0].embeds[0].image.url, FABLE.card_faces[0].image_uris.normal); assert.equal(patches[0].flags, 0);
  assert.deepEqual(patches[1].embeds, []); assert.equal(patches[1].flags, 4); assert.match(patches[1].content, /picture below[\s\S]*couldn’t be attached/);
  assert.match((await env.DB.prepare('SELECT error FROM discord_log').first()).error, /with embeds/);
});

await t('watch feed for MetaScout: the watch list and webhook, only with the key', async () => {
  const env = { DB: await freshDb(), ASSETS: { fetch: () => new Response('asset') } };
  const ctx = { waitUntil() {} };
  const call = key => worker.fetch(new Request('https://the75.gg/api/watch/feed', { headers: key ? { 'x-watch-key': key, 'CF-Connecting-IP': '9.9.9.9' } : { 'CF-Connecting-IP': '9.9.9.9' } }), env, ctx);
  assert.equal((await call('anything')).status, 401); // no key set yet: nobody gets in
  const key = 'k'.repeat(40);
  await env.DB.prepare("INSERT INTO watch_settings (key, value) VALUES ('feed_key', ?), ('webhook', 'https://discord.com/api/webhooks/1/abc')").bind(key).run();
  assert.equal((await call()).status, 401);
  assert.equal((await call('k'.repeat(39))).status, 401);
  assert.equal((await call(key.slice(0, -1) + 'x')).status, 401);
  const ok = await call(key);
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('Cache-Control'), 'no-store');
  const body = await ok.json();
  assert.ok(body.players.includes('DomOsaurus')); assert.equal(body.webhook, 'https://discord.com/api/webhooks/1/abc');
});

await t('live event: rounds and cuts known, Top 8 odds from the real Worlds standings, current pairing', async () => {
  const names = readFileSync(new URL('./fixtures/worlds32-players.txt', import.meta.url), 'utf8').trim().split(';').map(x => x.split('|'));
  // Worlds 32 after round 7 (points by rank as they stood), with the official structure from the fact sheet.
  const band = r => r === 1 ? [19, '6-0-1'] : r <= 6 ? [18, '6-1-0'] : r <= 10 ? [16, '5-1-1'] : r <= 26 ? [15, '5-2-0'] : r <= 33 ? [13, '4-2-1'] : r <= 63 ? [12, '4-3-0'] : r <= 93 ? [9, '3-4-0'] : [3, '1-4-0'];
  const rows = names.map(([n, u], i) => { const [pts, rec] = band(i + 1); return { n, u, r: i + 1, pts, rec, ...(i >= 93 ? { x: true } : {}) }; });
  const ev = { id: EV, ext_id: '471980', name: 'World Championship 32 in Atlanta, USA', date: '2026-11-13', format: 'standard', players: 128, source: 'melee', live: true,
    round: 7, rounds_done: 7, started_done: 8, rows, structure: { swiss_rounds: 14, top_cut: 8, cut_after_round: 7, cut_min_points: 12, early_qualify_wins: null, source: 'magic.gg fact sheet' } };
  const g = async path => { if (path.startsWith('events?id=eq.') || path.startsWith('events?meta->>live')) return [ev]; return get(path); };
  const env = { DB: await freshDb() };
  // Structure and progress travel with every event lookup, and into the prompt.
  const info = bot.eventInfo(ev);
  assert.deepEqual([info.total_swiss_rounds, info.rounds_finished, info.round_in_progress, info.swiss_rounds_left], [14, 7, 8, 7]);
  const line = bot.describeProgress(bot.progressOf(ev));
  assert.match(line, /Round 7 of 14 Swiss rounds finished; round 8 is being played now; 7 Swiss rounds left/); assert.match(line, /Day-two cut: 12\+ match points after round 7/);
  const sys = bot.systemPrompt([], new Date(), await bot.liveRosters(g));
  assert.match(sys[1].text, /Round 7 of 14 Swiss rounds finished/);
  // Without an entered structure, rounds are estimated from the player count, and say so.
  const est = bot.progressOf({ players: 300, round: 3 });
  assert.equal(est.total_swiss_rounds, 9); assert.equal(est.structure.official, false);
  // What Nick needs: 7 rounds left, only the 63 players on 12+ points still playing.
  const o = await bot.runTool(env, g, 'top8_odds', { event_id: EV, player: 'odenheimer' });
  assert.equal(o.rounds_left, 7); assert.equal(o.total_rounds, 14); assert.equal(o.still_playing, 63);
  const pct = rec => o.scenarios.find(x => x.rest_of_event === rec).top8_pct;
  assert.equal(pct('7-0'), 100); assert.equal(pct('6-1'), 100); assert.ok(pct('5-2') > 50 && pct('5-2') < 100, String(pct('5-2'))); assert.equal(pct('3-4'), 0);
  assert.equal(o.needs.very_likely_90pct, '11-3'); assert.equal(o.needs.better_than_even, '10-4');
  assert.ok(o.notes.some(n => /locks a Top 8 seat early/.test(n)));
  // A known early-qualification count (e.g. 10 wins) makes 10-4 a lock.
  assert.equal((await bot.runTool(env, g, 'top8_odds', { event_id: EV, player: 'Nicholas Odenheimer', early_qualify_wins: 10 })).scenarios.find(x => x.rest_of_event === '5-2').top8_pct, 100);
  assert.equal((await bot.runTool(env, g, 'top8_odds', { event_id: EV, player: 'Nick Deriu' })).out, true); // missed the day-two cut
  // The likely early lock (10 wins at the last two Worlds, unconfirmed here): odds both ways, and how far he is from it.
  const ev2 = { ...ev, structure: { ...ev.structure, early_qualify_wins_likely: 10, early_qualify_basis: '10 at Worlds 30 and 31' } };
  const g2 = async path => (path.startsWith('events?id=eq.') ? [ev2] : g(path));
  const o2 = await bot.runTool(env, g2, 'top8_odds', { event_id: EV, player: 'Nicholas Odenheimer' });
  const s52 = o2.scenarios.find(x => x.rest_of_event === '5-2');
  assert.equal(s52.top8_pct, 100); assert.ok(s52.top8_pct_if_no_early_lock < 100);
  assert.deepEqual(o2.early_top8_lock, { wins_to_lock: 10, confirmed: false, basis: '10 at Worlds 30 and 31', wins_now: 5, more_wins_needed: 5, locked: false });
  assert.match(bot.describeProgress(bot.progressOf(ev2)), /Early Top 8 lock: .*probably 10 \(10 at Worlds 30 and 31\)/);
  const pe = await bot.runTool(env, g2, 'player_event', { event_id: EV, player: 'Nicholas Odenheimer' });
  assert.equal(pe.early_top8_lock.more_wins_needed, 5);
  const sysp = bot.systemPrompt([], new Date(), [])[0].text;
  assert.match(sysp, /Early Top 8 lock: .* mention it whenever it bears on the answer/);
  // Who Nick is playing right now (MetaScout's live lookup of Melee).
  let asked;
  const fn = async (name, body) => { asked = [name, body]; return { round: 8, pairing: { table: 12, me: { name: 'Nicholas Odenheimer' }, opp: { name: 'Shaun Henry', deck: { name: 'Boros Pixie' } } } }; };
  const cp = await bot.runTool(env, g, 'current_pairing', { event_id: EV, player: 'nick o' }, { fn });
  assert.deepEqual(asked, ['live', { action: 'lookup', id: '471980', q: 'Nicholas Odenheimer' }]);
  assert.deepEqual([cp.round, cp.table, cp.opponent, cp.record_going_in, cp.opponent_record_going_in, cp.opponent_deck], [8, 12, 'Shaun Henry', '5-2-0', '5-2-0', 'Boros Pixie']);
  // Draft pod: an estimate from the standings (8 at a time among the 63 still in) until Melee pairs the round...
  const evp = { ...ev, structure: { ...ev.structure, draft_rounds: [1, 2, 3, 8, 9, 10] } };
  const gp = async path => (path.startsWith('events?id=eq.') ? [evp] : g(path));
  const podEst = await bot.runTool(env, gp, 'draft_pod', { event_id: EV, player: 'odenheimer' }, { fn: async () => ({ pod: null, message: 'No pairings posted yet' }) });
  assert.equal(podEst.confirmed, false); assert.equal(podEst.estimated_pod, 3); assert.equal(podEst.pods, 8); assert.equal(podEst.next_draft_round, 8);
  assert.deepEqual(podEst.pod_players.map(p => p.rank), [17, 18, 19, 20, 21, 22, 23, 24]);
  assert.match(podEst.caveat, /historically been seated by standings/);
  // ...then the official pod from the pairings.
  const off = await bot.runTool(env, gp, 'draft_pod', { event_id: EV, player: 'odenheimer' }, { fn: async (n, b) => (assert.equal(b.action, 'pod'), { round: 8, pod: 3, players: ['Akira Shibata', 'Nicholas Odenheimer'] }) });
  assert.equal(off.confirmed, true); assert.equal(off.pod, 3); assert.equal(off.pod_players[0].record, '5-2-0');
});

await t('names: initials, and the server\'s own players win close calls', async () => {
  const ppl = [{ name: 'Avs Chong' }, { name: 'Alexander von Stange' }, { name: 'Nicholas Odenheimer' }, { name: 'Ricardo Dias' }, { name: 'Nick Deriu' }];
  assert.equal(bot.pickPlayer('avs', ppl, { prefer: ['Alexander von Stange'] }).name, undefined); // close: model decides, with...
  assert.equal(bot.pickPlayer('avs', ppl, { prefer: ['Alexander von Stange'] }).candidates[0].name, 'Alexander von Stange'); // ...the local player first
  assert.equal(bot.pickPlayer('odie', ppl, { prefer: ['Nicholas Odenheimer'] }).name, 'Nicholas Odenheimer');
  assert.equal(bot.pickPlayer('nick deriu', ppl, { prefer: ['Nicholas Odenheimer'] }).name, 'Nick Deriu'); // typed exactly: still them
  assert.equal(bot.rankNames('jed', [{ name: 'Jean-Emmanuel Depraz' }])[0].score, 0.9);
});

await t('setup: one bot token sets the app ID, key, endpoint and /ask', async () => {
  const db = await freshDb();
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(`${init.method} ${String(url).replace('https://discord.com/api/v10', '')}`);
    assert.equal(init.headers.Authorization, 'Bot aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbb.cccccccccccccccccccccccccc');
    if (init.method === 'GET') return Response.json({ id: '123456789012', verify_key: pubHex });
    if (init.method === 'PATCH') { assert.equal(JSON.parse(init.body).interactions_endpoint_url, 'https://the75.gg/api/discord/interactions'); return Response.json({}); }
    const cmds = JSON.parse(init.body); assert.equal(cmds[0].name, 'ask'); assert.ok(cmds[0].description.length <= 100); assert.ok(cmds[0].options[0].description.length <= 100);
    return Response.json(cmds);
  };
  await assert.rejects(bot.connectDiscord(db, 'not a token', { fetch }), /doesn’t look like a bot token/);
  const s = await bot.connectDiscord(db, 'Bot aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbb.cccccccccccccccccccccccccc', { fetch });
  assert.deepEqual(calls, ['GET /applications/@me', 'PATCH /applications/@me', 'PUT /applications/123456789012/commands']);
  assert.equal(s.connected, true); assert.equal(s.app_id, '123456789012'); assert.match(s.install, /client_id=123456789012/);
  assert.ok(!JSON.stringify(s).includes('cccccccc'), 'the token never comes back');
  assert.equal((await bot.discordSettings(db)).public_key, pubHex);
  assert.equal(s.model, 'sonnet');
  assert.equal((await bot.setDiscordModel(db, 'haiku')).model, 'haiku');
  assert.equal(s.snark, true);
  assert.equal((await bot.setDiscordSnark(db, false)).snark, false);
  assert.match(bot.systemPrompt([], new Date(), [], { snark: false })[0].text, /a one-line polite no/);
  assert.doesNotMatch(bot.systemPrompt([], new Date(), [], { snark: false })[0].text, /snark/i);
  await assert.rejects(bot.setDiscordModel(db, 'gpt'), /haiku or sonnet/);
});

await t('standings history: each new round saved once', async () => {
  const env = { DB: await freshDb() };
  const g = async path => path.includes('id=eq.') ? [{ round: 6, rows: standings }] : [{ id: EV, round: 6 }];
  assert.deepEqual((await bot.snapshotStandings(env, g)).saved, [`${EV} r6`]);
  assert.deepEqual((await bot.snapshotStandings(env, g)).saved, []);
  const row = await env.DB.prepare('SELECT rows FROM standings_history WHERE event_id = ? AND round = 6').bind(EV).first();
  assert.equal(JSON.parse(row.rows)[2].n, 'Nicholas Odenheimer');
});

await t('web search: Wizards pages for what the data lacks, pause_turn carried on, searches costed, follow-ups', async () => {
  const env = { DB: await freshDb(), ANTHROPIC_API_KEY: 'k' };
  const bodies = [];
  const f = async (url, init) => {
    const body = JSON.parse(init.body); bodies.push(body);
    assert.ok(body.tools.some(x => x.name === 'web_search' && x.allowed_domains.includes('wizards.com')));
    if (bodies.length === 1) return Response.json({ stop_reason: 'pause_turn', usage: { input_tokens: 1000, output_tokens: 50, server_tool_use: { web_search_requests: 2 } },
      content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'RCQ season' } }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] }] });
    // The paused turn goes straight back (assistant last), with no cache mark on it.
    assert.equal(body.messages.at(-1).role, 'assistant');
    return Response.json({ stop_reason: 'end_turn', usage: { input_tokens: 1200, output_tokens: 80 }, content: [{ type: 'text', text: 'The next RCQ season runs …' }, { type: 'text', text: ' (per Wizards).' }] });
  };
  const history = [{ role: 'user', content: 'local RCQs?' }, { role: 'assistant', content: 'Where? City or ZIP.' }];
  const r = await bot.answer(env, 'Tampa, 50 miles', { fetch: f, get, watch: [], history, home: 'Tampa, FL', model: 'claude-sonnet-5-5' });
  assert.equal(r.text, 'The next RCQ season runs … (per Wizards).');
  assert.deepEqual(r.tools, ['web_search']);
  assert.equal(bodies[0].messages.length, 3); assert.equal(bodies[0].messages[0].content, 'local RCQs?');
  assert.match(bodies[0].system[0].text, /home area is Tampa, FL/);
  assert.equal(r.usage.web_search_requests, 2);
  assert.ok(bot.askCost('claude-sonnet-5-5', r.usage) >= 0.02);
  // Follow-ups: only this person's answered questions in this server, recent ones, oldest first.
  const at = m => new Date(Date.now() - m * 60e3).toISOString();
  for (const [mins, uid, gid, q, a, err] of [[60, 'u1', 'g', 'old', 'x', null], [10, 'u1', 'g', 'first', 'A1', null], [8, 'u2', 'g', 'other', 'B', null], [6, 'u1', 'g', 'broke', 'oops', 'boom'], [5, 'u1', 'g', 'second', 'A2', null]]) {
    await env.DB.prepare('INSERT INTO discord_log (at, user_id, user_name, guild_id, question, answer, error, cost) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').bind(at(mins), uid, '', gid, q, a, err).run();
  }
  const turns = await bot.recentTurns(env.DB, { user_id: 'u1', guild_id: 'g', before: 999 });
  assert.deepEqual(turns.map(x => x.content), ['first', 'A1', 'second', 'A2']);
});

console.log(`\n${n} Discord checks passed`);
