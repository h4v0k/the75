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
  if (table === 'decks') {
    const like = decodeURIComponent(path).match(/player=ilike\.\*([^*]+)\*/);
    if (like) return decks.filter(d => d.player.toLowerCase().includes(like[1])).map(d => ({ ...d, event_id: EV, date: '2026-11-13', format: 'standard', source: 'melee' }));
    return decks;
  }
  if (table === 'archetypes') return [{ id: 1, name: 'Boros Pixie' }, { id: 2, name: 'Selesnya Landfall' }];
  if (table === 'matches') return matches;
  if (table === 'snapshots') return [{ updated_at: '2026-11-13T23:40:05Z', data: { windows: { 30: { all: { decks: 900, events: 40, archetypes: [{ name: 'Boros Pixie', share: 0.1234, count: 111, top8: 20, wins: 5, delta: 0.021, mwr: 0.55 }] } } } } }];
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
  assert.equal(bot.soundex('Bishara'), bot.soundex('bshra'));
  assert.equal(bot.editDistance('bashara', 'bishara'), 1);
});

await t('signatures: Discord\'s Ed25519 check', async () => {
  const body = '{"type":1}', ts = '1700000000';
  const sig = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, new TextEncoder().encode(ts + body))).toString('hex');
  assert.equal(await bot.verifySignature(pubHex, sig, ts, body), true);
  assert.equal(await bot.verifySignature(pubHex, sig, ts, body + ' '), false);
  assert.equal(await bot.verifySignature(pubHex, 'zz', ts, body), false);
  assert.equal(await bot.verifySignature(null, sig, ts, body), false);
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
  assert.match(log[0].system[0].text, /Live now: World Championship 32.*event_id melee:471980[\s\S]*Mikey Bishara \(YungDingo\)/);
  assert.equal(log[1].messages[1].role, 'assistant');
});

await t('/ask end to end: PING, bad signature, deferred reply, the answer posted to Discord, limits', async () => {
  // The Worker migrates this database itself on the first request (unsigned: refused).
  const env = { DB: d1(), ANTHROPIC_API_KEY: 'k' };
  assert.equal((await worker.fetch(new Request('https://the75.gg' + bot.ENDPOINT_PATH, { method: 'POST', body: '{}' }), env, { waitUntil() {} })).status, 401);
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
  assert.equal(posted.length, 1);
  assert.equal(posted[0].method, 'PATCH');
  assert.equal(posted[0].url, 'https://discord.com/api/v10/webhooks/123456789/itok/messages/@original');
  assert.match(posted[0].body.content, /^> what was nick’s record after round 3 at worlds\?\n/);
  assert.match(posted[0].body.content, /1-2-0/);
  assert.deepEqual(posted[0].body.allowed_mentions, { parse: [] });
  assert.equal(ai[0].model, 'claude-sonnet-5-5'); // the default
  const row = await env.DB.prepare('SELECT * FROM discord_log').first();
  assert.equal(row.user_name, 'havok'); assert.match(row.answer, /1-2-0/); assert.ok(row.cost > 0); assert.equal(row.error, null);
  // Per-user limit: the 16th question in an hour is turned away, privately.
  for (let i = 0; i < 14; i++) await env.DB.prepare("INSERT INTO discord_log (at, user_id, question) VALUES (?, 'u1', 'q')").bind(new Date().toISOString()).run();
  const lim = await (await bot.discordInteractions(await signed(ask('again')), env, ctx, { fetch, get })).json();
  assert.equal(lim.type, 4); assert.equal(lim.data.flags, 64); assert.match(lim.data.content, /last hour/);
  // Switched off: still a signed, polite reply.
  await bot.disconnectDiscord(env.DB);
  const off = await (await bot.discordInteractions(await signed(ask('hi')), env, ctx, { fetch, get })).json();
  assert.match(off.data.content, /switched off/);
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

console.log(`\n${n} Discord checks passed`);
