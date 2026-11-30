// The rest of the site for Discord /ask (worker/discordbot.js runs the conversation): cards with their pictures,
// archetypes (meta share, trend, core cards, recent top lists), decklists, which decks play a card, breakouts, recent
// winners, the weekly meta report, RCQs and Store Championships near a place, and rules questions Ask a judge has
// already answered. Card pictures and decklists don't go through the model: the tools add them to the reply as
// Discord embeds (`out.embeds`), and the model only says what it found.
import { archetypePath } from '../src/lib/slug.js';
import { SITE, msFn, msGet, msRpc } from './seo.js';
import { listReports } from './reports.js';
import { geocode, nearbyEvents, KINDS } from './locator.js';
import * as judge from './rulesbot.js';
import { EVENT_COLS, FORMATS, earlyLock, eventDecks, eventInfo, eventRow, normName, pickPlayer, progressOf, rankNames, structureOf } from './discordshared.js';
import { cutOdds, fieldFrom } from './discordcut.js';

const enc = encodeURIComponent;
const pct = x => (x == null ? null : Math.round(x * 1000) / 10);
const pts = x => (x == null ? null : Math.round(x * 1000) / 10);
const fmtOf = f => (FORMATS.includes(String(f || '').toLowerCase()) ? String(f).toLowerCase() : null);
const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern' };
const COLOR = 0x2f9e8f; // the75's teal
const MAX_EMBEDS = 4;
const EMBED_CHARS = 5500; // Discord allows 6,000 across a message's embeds
const embedSize = e => [e.title, e.description, e.footer?.text].reduce((n, x) => n + String(x || '').length, 0);
/** Adds an embed if it fits (count and total size); returns whether it was attached. */
const addEmbed = (out, e) => {
  if (!out) return false;
  if (out.embeds.some(x => x.url && x.url === e.url)) return true;
  if (out.embeds.length >= MAX_EMBEDS || out.embeds.reduce((n, x) => n + embedSize(x), 0) + embedSize(e) > EMBED_CHARS) return false;
  out.embeds.push(e);
  return true;
};
const md = s => String(s || '').replace(/([\\*_~|`])/g, '\\$1');

/* ---------------- cards (Scryfall) ---------------- */

const SCRYFALL = 'https://api.scryfall.com';
const SF_HEADERS = { 'User-Agent': 'the75/1.0 (Discord /ask; https://the75.gg)', Accept: 'application/json' };
async function scryfall(f, path) {
  const res = await f(SCRYFALL + path, { headers: SF_HEADERS, cf: { cacheEverything: true, cacheTtl: 21600 }, signal: AbortSignal.timeout(6000) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, j };
}
// Tournament decklists (MetaScout) name a multi-face card by its front face: "Fable of the Mirror-Breaker".
const frontName = c => (c.card_faces?.length ? c.card_faces[0].name : String(c.name || '').split(' // ')[0]);
const faceImage = c => c.image_uris?.normal || c.card_faces?.[0]?.image_uris?.normal || null;
const oracle = c => (c.card_faces?.length ? c.card_faces.map(x => `${x.name} ${x.mana_cost || ''}\n${x.type_line || ''}\n${x.oracle_text || ''}${x.power != null ? `\n${x.power}/${x.toughness}` : ''}${x.loyalty != null ? `\nLoyalty ${x.loyalty}` : ''}`).join('\n//\n')
  : `${c.oracle_text || ''}${c.power != null ? `\n${c.power}/${c.toughness}` : ''}${c.loyalty != null ? `\nLoyalty ${c.loyalty}` : ''}`);

/** A card by name, typos and partial names allowed (Scryfall's fuzzy search). Shows its picture. */
async function card(f, { name, show_image = true }, out) {
  const q = String(name || '').trim().slice(0, 120);
  if (!q) return { error: 'Which card?' };
  let { ok, j } = await scryfall(f, `/cards/named?fuzzy=${enc(q)}`);
  if (!ok) {
    const auto = (await scryfall(f, `/cards/autocomplete?q=${enc(q)}`)).j?.data || [];
    if (j?.type === 'ambiguous' && auto.length) return { candidates: auto.slice(0, 8), note: 'Several cards fit. Pick the one they clearly mean and call card again with its exact name, or ask.' };
    // Scryfall's fuzzy match wants most of the name; a full-text search catches the rest ("bolt" style fragments).
    const s = (await scryfall(f, `/cards/search?q=${enc(q)}&order=edhrec`)).j?.data || [];
    if (!s.length) return { error: `No card called "${q}".`, did_you_mean: auto.slice(0, 5) };
    if (s.length > 1 && normName(s[0].name) !== normName(q)) return { candidates: s.slice(0, 8).map(c => c.name), note: 'Several cards fit. Pick the one they clearly mean and call card again with its exact name, or ask.' };
    j = s[0];
  }
  const c = j;
  const page = c.oracle_id ? `${SITE}/cards/${c.oracle_id}` : c.scryfall_uri;
  const legal = {};
  for (const fm of FORMATS) legal[fm] = c.legalities?.[fm] || 'not_legal';
  const img = faceImage(c);
  const shown = show_image !== false && !!img && addEmbed(out, { title: md(c.name), url: page, color: COLOR, image: { url: img } });
  return { name: c.name, mana_cost: c.mana_cost || c.card_faces?.map(x => x.mana_cost).filter(Boolean).join(' // ') || '', type: c.type_line,
    text: oracle(c).slice(0, 1500), legal, set: c.set_name, rarity: c.rarity,
    price: { usd: c.prices?.usd ?? null, usd_foil: c.prices?.usd_foil ?? null, mtgo_tix: c.prices?.tix ?? null, note: 'Cheapest-looking printing isn’t guaranteed; this is the printing Scryfall returned.' },
    page, picture_attached: shown, deck_name: frontName(c) };
}

/** Which recent tournament lists play a card (last 60 days, best finishes first), by archetype. */
async function cardUsage(get, rpc, f, { card: raw, format }) {
  const fmt = fmtOf(format);
  if (!fmt) return { error: `Pick a format: ${FORMATS.join(', ')}.` };
  // The exact name decklists use: Scryfall's spelling, front face only ("fable" → "Fable of the Mirror-Breaker").
  let name = String(raw || '').trim().split(/\s*\/\/\s*/)[0];
  try { const { ok, j } = await scryfall(f, `/cards/named?fuzzy=${enc(name)}`); if (ok && j?.name) name = frontName(j); } catch { /* keep what was given */ }
  const rows = await rpc('shot_candidates', { fmt, cards: [name], days: 60 }).catch(() => []);
  if (!rows.length) return { card: name, format: fmt, lists: 0, note: 'No lists found under that exact name in the last 60 days. If unsure of the name, check it with the card tool (use its deck_name) before saying nobody plays it.' };
  const copies = (cards, n) => { const k = Object.keys(cards || {}).find(x => x.toLowerCase() === n.toLowerCase()); return k ? cards[k] : 0; };
  const ids = rows.map(r => r.id);
  const extra = await get(`decks?id=${enc(`in.(${ids.map(i => `"${i.replace(/"/g, '')}"`).join(',')})`)}&select=id,archetype_id,deck_name,date,event_id`, 300).catch(() => []);
  const ex = new Map(extra.map(d => [d.id, d]));
  const archIds = [...new Set(extra.map(d => d.archetype_id).filter(Number.isInteger))];
  const archs = archIds.length ? new Map((await get(`archetypes?id=in.(${archIds.join(',')})&select=id,name`, 3600)).map(a => [a.id, a.name])) : new Map();
  const by = new Map();
  for (const r of rows) {
    const x = ex.get(r.id); const k = (x && archs.get(x.archetype_id)) || x?.deck_name || 'Unknown';
    const a = by.get(k) || { deck: k, lists: 0, best_finish: null, copies_main: 0, copies_side: 0 };
    a.lists++; a.copies_main += copies(r.main, name); a.copies_side += copies(r.side, name);
    if (r.finish != null && (a.best_finish == null || r.finish < a.best_finish)) a.best_finish = r.finish;
    by.set(k, a);
  }
  return { card: name, format: fmt, window_days: 60, note: 'From the best-placing lists that play it (MetaScout returns at most about 25), not every list.',
    by_archetype: [...by.values()].sort((a, b) => b.lists - a.lists).slice(0, 10),
    examples: rows.slice(0, 5).map(r => ({ player: r.player, finish: r.finish, record: r.record, deck: (ex.get(r.id) && archs.get(ex.get(r.id).archetype_id)) || ex.get(r.id)?.deck_name || null, date: ex.get(r.id)?.date || null, list: `${SITE}/lists/${enc(r.id)}` })) };
}

/* ---------------- archetypes ---------------- */

const GUILD = { wu: 'azorius', uw: 'azorius', ub: 'dimir', bu: 'dimir', br: 'rakdos', rb: 'rakdos', rg: 'gruul', gr: 'gruul', gw: 'selesnya', wg: 'selesnya',
  wb: 'orzhov', bw: 'orzhov', ur: 'izzet', ru: 'izzet', bg: 'golgari', gb: 'golgari', rw: 'boros', wr: 'boros', ug: 'simic', gu: 'simic' };
const MONO = { w: 'white', u: 'blue', b: 'black', r: 'red', g: 'green' };
/** "mono g landfall" → "mono green landfall", "ub control" → "dimir control", "rdw" → "red deck wins". */
export function archQuery(q) {
  let s = normName(q).replace(/\brdw\b/g, 'red deck wins').replace(/\bmono ([wubrg])\b/g, (_, c) => `mono ${MONO[c]}`);
  s = s.replace(/\b([wubrg]{2})\b/g, (m) => GUILD[m] || m);
  return s;
}

/** Finds an archetype by a loose name, in one format or across all of them. */
async function findArchetype(get, name, format) {
  const fmt = fmtOf(format);
  const q = archQuery(name);
  if (!q) return { error: 'Which deck?' };
  let rows;
  if (fmt) rows = await get(`archetypes?format=eq.${fmt}&active=eq.true&select=id,name,format,n&limit=1000`, 600);
  else {
    const words = q.split(' ').filter(w => w.length >= 3).sort((a, b) => b.length - a.length).slice(0, 2);
    rows = (await Promise.all(words.map(w => get(`archetypes?name=ilike.${enc(`*${w}*`)}&active=eq.true&format=in.(${FORMATS.join(',')})&select=id,name,format,n&limit=200`, 600)))).flat();
  }
  const ranked = rankNames(q, rows.map(r => ({ name: r.name }))).filter(r => r.score >= 0.6);
  if (!ranked.length) return { error: `No ${fmt ? LABEL[fmt] + ' ' : ''}archetype like "${name}".`, did_you_mean: rankNames(q, rows.map(r => ({ name: r.name }))).slice(0, 5).map(r => r.name) };
  const best = ranked[0].score;
  const top = rows.filter(r => ranked.some(x => x.name === r.name && x.score >= best - 0.05)).sort((a, b) => (b.n || 0) - (a.n || 0));
  if (!fmt && new Set(top.map(r => r.format)).size > 1) return { candidates: top.slice(0, 6).map(r => `${r.name} (${r.format})`), note: 'That deck name is in several formats. Ask which format, or use the one the conversation is about.' };
  if (new Set(top.map(r => r.name)).size > 1 && best < 0.9) return { candidates: [...new Set(top.map(r => r.name))].slice(0, 6), note: 'Several archetypes fit. Pick the one they clearly mean, or ask.' };
  return { arch: top[0] };
}

/** One archetype: meta share (7 and 30 days, all/paper/online), trend, top 8s and wins, core cards, recent top lists. */
async function archetype(get, { name, format }) {
  const found = await findArchetype(get, name, format);
  if (!found.arch) return found;
  const a = found.arch;
  const [snap, meta] = await Promise.all([
    get(`snapshots?key=eq.arch:${a.id}&select=data,updated_at`, 600).then(r => r[0]),
    get(`snapshots?key=eq.meta:${a.format}&select=data`, 600).then(r => r[0]?.data),
  ]);
  const d = snap?.data || {};
  const share = {};
  for (const w of ['7', '30']) for (const src of ['all', 'paper', 'online']) {
    const row = meta?.windows?.[w]?.[src]?.archetypes?.find(x => x.id === a.id);
    if (row) share[`${w}d_${src}`] = { share_pct: pct(row.share), decks: row.count, top8s: row.top8, event_wins: row.wins, change_pts: pts(row.delta),
      rank: meta.windows[w][src].archetypes.indexOf(row) + 1 };
  }
  const core = (d.main || []).filter(c => c.incl >= 0.6).slice(0, 14).map(c => `${c.avg} ${c.card}`);
  const flex = (d.main || []).filter(c => c.incl < 0.6 && c.incl >= 0.25).slice(0, 8).map(c => `${c.card} (${pct(c.incl)}% of lists)`);
  const side = (d.side || []).slice(0, 8).map(c => `${c.avg} ${c.card} (${pct(c.incl)}%)`);
  return { archetype: a.name, format: a.format, page: SITE + archetypePath(a.id, a.name, a.format), updated_at: snap?.updated_at,
    meta_share: share, note: Object.keys(share).length ? undefined : 'Not in the current meta windows (too few recent lists).',
    lists_last_60_days: d.count60 ?? null,
    trend_weekly_share_pct: (d.trend || []).slice(-8).map(t => ({ week: t.week, share_pct: pct(t.share) })),
    core_cards: core, flex_cards: flex, sideboard: side,
    recent_top_lists: (d.decks || []).slice(0, 6).map(x => ({ player: x.player, event: x.event, date: x.date, finish: x.finish, record: x.record, list: `${SITE}/lists/${enc(x.id)}`, deck_id: x.id })),
    spicy: (d.spicy || []).slice(0, 3).map(x => `${x.card} (${x.player}, ${x.finish ? '#' + x.finish : ''} ${x.event})`) };
}

/* ---------------- decklists ---------------- */

const cardLines = cards => Object.entries(cards || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n, q]) => `${q} ${n}`);
const total = cards => Object.values(cards || {}).reduce((a, b) => a + b, 0);

/**
 * A decklist, attached to the reply as an embed: a player's list at an event (event_id + player), a list by its id
 * (deck_id, from other tools), or the most recent top list of an archetype (archetype + format).
 */
async function decklist(get, { event_id, player, deck_id, archetype: arch, format }, out, prefer = []) {
  let id = deck_id ? String(deck_id) : null, ctx = {};
  if (!id && event_id && player) {
    const ev = await eventRow(get, event_id);
    if (!ev) return { error: 'No event with that id. Use find_events to get one.' };
    const decks = await eventDecks(get, ev.id);
    if (!decks.list.length) return { event: eventInfo(ev), error: 'Decklists for this event aren’t public (or in the data) yet.' };
    const pick = pickPlayer(player, decks.list.filter(x => x.player).map(x => ({ name: x.player })), { prefer });
    if (pick.none) return { event: eventInfo(ev), error: `No decklist for anyone close to "${player}" in this event.`, did_you_mean: pick.did_you_mean };
    if (pick.candidates) return { candidates: pick.candidates, note: 'Several players fit; pick the clear one or ask.' };
    id = decks.byPlayer.get(pick.name.toLowerCase())?.id;
    ctx.event = ev.name;
  } else if (!id && arch) {
    const a = await archetype(get, { name: arch, format });
    if (!a.recent_top_lists?.length) return a.archetype ? { archetype: a.archetype, error: 'No recent top lists for that archetype.' } : a;
    id = a.recent_top_lists[0].deck_id; ctx.archetype = a.archetype;
  }
  if (!id) return { error: 'Give an event and player, a deck id, or an archetype.' };
  const [d] = await get(`decks?id=eq.${enc(id)}&select=id,event_id,player,deck_name,archetype_id,format,date,finish,record,main,side`, 300);
  if (!d) return { error: 'That list isn’t in the data.' };
  const [ev] = d.event_id ? await get(`events?id=eq.${enc(d.event_id)}&select=name,players`, 600) : [];
  const [an] = Number.isInteger(d.archetype_id) ? await get(`archetypes?id=eq.${d.archetype_id}&select=name`, 3600) : [];
  const label = an?.name || d.deck_name || 'Decklist';
  const url = `${SITE}/lists/${enc(d.id)}`;
  const main = cardLines(d.main), side = cardLines(d.side);
  const block = (title, lines, n) => `**${title} (${n})**\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
  // At most ~3,000 characters, so a reply can carry a list and a card picture: drop the sideboard first, then trim.
  let desc = `${block('Main', main, total(d.main))}${side.length ? '\n' + block('Sideboard', side, total(d.side)) : ''}`;
  if (desc.length > 3000) desc = `${block('Main', main, total(d.main))}\n*Sideboard on the75*`;
  while (desc.length > 3000 && main.length > 1) { main.pop(); desc = `${block('Main', [...main, '…'], total(d.main))}\n*Full list on the75*`; }
  const where = [ev?.name, d.finish ? `#${d.finish}` : null, d.record || null, d.date].filter(Boolean).join(' · ');
  const attached = addEmbed(out, { title: `${md(d.player)} — ${md(label)}`.slice(0, 250), url, color: COLOR, description: desc, footer: { text: where.slice(0, 200) } });
  return { player: d.player, deck: label, format: d.format, event: ev?.name || null, date: d.date, finish: d.finish, record: d.record,
    main_count: total(d.main), side_count: total(d.side), list: url, attached,
    note: attached ? 'The full list is attached under your reply; don’t paste it.' : 'No room to attach this list (one reply holds about one decklist); give the link instead.', ...ctx };
}

/* ---------------- format overviews ---------------- */

async function breakouts(get, { format }) {
  const fmt = fmtOf(format);
  if (!fmt) return { error: `Pick a format: ${FORMATS.join(', ')}.` };
  const [s] = await get(`snapshots?key=eq.breakouts:${fmt}&select=data,updated_at`, 600);
  const b = s?.data;
  if (!b) return { error: 'No breakout data for that format right now.' };
  return { format: fmt, updated_at: s.updated_at, page: `${SITE}/meta?format=${fmt}`,
    new_archetypes: (b.newArchetypes || []).slice(0, 5).map(a => ({ deck: a.name, first_seen: a.firstSeen, lists: a.count, best_finish: a.bestFinish, page: SITE + archetypePath(a.id, a.name, format) })),
    rising_this_week: (b.rising || []).slice(0, 5).map(a => ({ deck: a.name, share_7d_pct: pct(a.share7), previous_pct: pct(a.sharePrev), change_pts: pts(a.delta) })),
    spicy_cards_in_top_finishes: (b.spicy || []).slice(0, 5).map(x => ({ card: x.card, deck: x.archName, player: x.player, finish: x.finish, event: x.event, date: x.date })),
    new_cards_in_the_meta: (b.newCards || []).slice(0, 5).map(c => ({ card: c.card, first_seen: c.firstSeen, decks: c.decks, top8s: c.top8, in: (c.archetypes || []).slice(0, 3) })) };
}

async function recentWinners(get, { format }) {
  const fmt = fmtOf(format);
  if (!fmt) return { error: `Pick a format: ${FORMATS.join(', ')}.` };
  const [s] = await get(`snapshots?key=eq.top:${fmt}&select=data,updated_at`, 600);
  const evs = s?.data?.events || [];
  return { format: fmt, updated_at: s?.updated_at,
    events: evs.slice(0, 8).map(e => ({ event: e.name, event_id: e.id, date: e.date, page: `${SITE}/events/${enc(e.id)}`,
      top: (e.decks || []).filter(x => x.finish && x.finish <= 4).slice(0, 4).map(x => ({ finish: x.finish, player: x.player, deck: x.archName, record: x.record, deck_id: x.id })) })) };
}

async function metaReport(env, { format }) {
  const fmt = fmtOf(format);
  if (!fmt) return { error: `Pick a format: ${FORMATS.join(', ')}.` };
  const [r] = await listReports(env, fmt, 1);
  if (!r) return { error: 'No weekly report for that format yet.' };
  return { title: r.title, week: r.week, from: r.from, to: r.to, summary: r.summary, page: `${SITE}/reports/${fmt}/${r.week}` };
}

/* ---------------- local events (Wizards' store locator) ---------------- */

async function localEvents({ place, kinds, miles, days }) {
  const q = String(place || '').trim().slice(0, 100);
  if (!q) return { error: 'Where? A city, ZIP code or address.' };
  const ks = (Array.isArray(kinds) && kinds.length ? kinds : ['rcq', 'sc']).filter(k => k in KINDS);
  const mi = [25, 50, 100, 150, 250].includes(Number(miles)) ? Number(miles) : 50;
  const dd = Math.min(180, Math.max(7, Number(days) || 60));
  let where;
  try { where = await geocode(q); } catch (e) { return { error: e.message || 'Couldn’t find that place.' }; }
  let evs;
  try { evs = await nearbyEvents(where, mi, ks.length ? ks : ['rcq', 'sc'], dd); } catch { return { error: 'Wizards’ event search isn’t answering right now.' }; }
  return { place: where.label || where.name || q, miles: mi, days: dd, found: evs.length, page: `${SITE}/tools/events`,
    events: evs.slice(0, 10).map(e => ({ kind: KINDS[e.kind]?.label || e.kind, name: e.name, start: e.start, tz: e.tz, store: e.store, address: e.address, miles: e.miles != null ? Math.round(e.miles) : null, format: e.format || null, fee: e.fee || null })) };
}

/* ---------------- rules (Ask a judge's stored answers) ---------------- */

/** A game-rules question, answered by the75's judge assistant (worker/rulesbot.js): its stored answer when it has one,
 *  otherwise asked now (and stored if its citations check out). Its model cost is added to the question's. */
async function rulesQuestion(env, { question }, out = {}) {
  const q = String(question || '').trim();
  if (q.length < 12) return { error: 'Ask the full rules question.' };
  try {
    const c = await judge.loadCorpus(env);
    const r = await judge.askRules(env, c, q);
    if (!r.cached) out.extra = (out.extra || 0) + (r.cost || 0);
    if (r.refused || !r.answer) return { answered: false, note: `The judge assistant couldn't answer that one. Send them to ${SITE}/rules or a judge. Don't rule from memory.` };
    return { answered: true, answer: r.answer, citations: (r.citations || []).slice(0, 4), confidence: r.confidence, verified: !!r.verified, page: `${SITE}/rules`,
      note: 'AI answer from the Comprehensive Rules; a judge at the event has the final call.' };
  } catch (e) {
    console.error('discord rules', e);
    return { answered: false, note: `The judge assistant isn't answering right now. Send them to ${SITE}/rules. Don't rule from memory.` };
  }
}

/** Comprehensive Rules / MTR / IPG text by number or glossary term ("702.19", "trample", "IPG 2.1"), from the75's copy. */
async function rulesLookup(env, { ref, term }) {
  let c;
  try { c = await judge.loadCorpus(env); } catch (e) { console.error('discord rules corpus', e); return { error: 'The rules aren’t loaded right now.' }; }
  const out = [];
  const r = String(ref || '').trim().replace(/^(?:cr|rule)\s*/i, '');
  const pol = r.match(/^(ipg|mtr)\s*(\d{1,2}(?:\.\d{1,2})?)$/i);
  if (pol) { const p = c.byRef.get(`${pol[1].toLowerCase()}/${pol[2]}`); if (p) out.push(p); }
  else if (/^\d{3}(\.\d{1,3}[a-z]?)?$/i.test(r)) {
    const key = r.toLowerCase();
    // "702.19" brings 702.19a, 702.19b… (not 702.190); "702" brings 702.1, 702.2…
    const under = x => (key.includes('.') ? x.length === key.length + 1 && x.startsWith(key) && /[a-z]$/.test(x) : x.startsWith(key + '.'));
    for (const p of c.passages) if (p.doc === 'cr' && (p.ref.toLowerCase() === key || under(p.ref.toLowerCase()))) { out.push(p); if (out.length >= 12) break; }
  }
  const t = String(term || (!out.length ? ref : '') || '').trim();
  if (t && !out.length) {
    const g = c.byRef.get(`cr/glossary: ${t.toLowerCase()}`);
    if (g) out.push(g);
    else out.push(...c.passages.filter(p => p.doc === 'cr' && p.ref.startsWith('Glossary: ') && p.ref.slice(10).toLowerCase().includes(t.toLowerCase())).slice(0, 3));
  }
  if (!out.length) return { error: `Nothing under "${ref || term}". Rule numbers look like 702.19 or 702.19b.` };
  const first = out[0];
  const page = first.doc === 'cr' && !first.ref.startsWith('Glossary') ? `${SITE}/rules/${enc(first.ref)}` : first.doc === 'cr' ? `${SITE}/rules/glossary` : `${SITE}/policy/${first.doc}`;
  return { rules: out.map(p => ({ doc: p.doc.toUpperCase(), ref: p.ref, title: p.title, text: p.text.slice(0, 900) })), page,
    note: 'Quote or paraphrase only this text. It is the rule itself, not a ruling on a situation.' };
}

/** Upcoming sets and their latest official previews (the /previews gallery). */
async function previews(env, { set }) {
  const db = env.PREVIEWS;
  if (!db) return { error: 'Previews aren’t available right now.' };
  const sets = (await db.prepare('SELECT code, name, released_at FROM preview_sets ORDER BY released_at').all()).results;
  if (!sets.length) return { note: 'No upcoming sets are being previewed right now.', page: `${SITE}/previews` };
  const want = set ? sets.find(x => x.code.toLowerCase() === String(set).toLowerCase()) || sets.find(x => normName(x.name).includes(normName(set))) : null;
  const code = want?.code;
  const cards = (await (code
    ? db.prepare('SELECT name, set_code, rarity, type_line, previewed_at, source FROM preview_cards WHERE set_code = ? ORDER BY previewed_at DESC LIMIT 15').bind(code)
    : db.prepare('SELECT name, set_code, rarity, type_line, previewed_at, source FROM preview_cards ORDER BY previewed_at DESC LIMIT 15')).all()).results;
  const counts = new Map((await db.prepare('SELECT set_code, COUNT(DISTINCT COALESCE(oracle_id, id)) AS n FROM preview_cards GROUP BY set_code').all()).results.map(r => [r.set_code, r.n]));
  return { sets: sets.map(x => ({ code: x.code, name: x.name, releases: x.released_at, cards_previewed: counts.get(x.code) || 0 })),
    latest_previews: cards.map(x => ({ card: x.name, set: x.set_code, rarity: x.rarity, type: x.type_line, previewed: x.previewed_at, by: x.source })),
    page: `${SITE}/previews${code ? '/' + enc(code.toLowerCase()) : ''}`, note: 'Show a previewed card’s picture with the card tool.' };
}

/* ---------------- live: who's playing whom right now ---------------- */

/** A player's pairing in the round being played (Melee, through MetaScout's live lookup): opponent, table, decks. */
async function currentPairing(get, fn, { event_id, player }, prefer = []) {
  const ev = await eventRow(get, event_id);
  if (!ev) return { error: 'No event with that id. Use find_events to get one.' };
  if (ev.source !== 'melee' || !ev.ext_id) return { event: eventInfo(ev), error: 'Live pairings are only available for Melee events.' };
  const people = (ev.rows || []).map(r => ({ name: r.n, user: r.u }));
  let name = String(player || '').trim();
  if (people.length) {
    const pick = pickPlayer(name, people, { prefer });
    if (pick.none) return { event: eventInfo(ev), error: `Nobody close to "${player}" in this event.`, did_you_mean: pick.did_you_mean };
    if (pick.candidates) return { event: eventInfo(ev), candidates: pick.candidates, note: 'Several players fit; pick the clear one or ask.' };
    name = pick.name;
  }
  let r;
  try { r = await fn('live', { action: 'lookup', id: String(ev.ext_id), q: name }); }
  catch (e) { return { event: eventInfo(ev), error: `Melee's pairings couldn't be read right now (${String(e.message).slice(0, 80)}).` }; }
  if (r?.error) return { event: eventInfo(ev), error: r.error };
  if (!r?.pairing) return { event: eventInfo(ev), player: name, note: r?.message || 'No pairing for that player in the current round (between rounds, a bye, or dropped).', candidates: r?.candidates };
  const p = r.pairing, standing = (ev.rows || []).find(x => x.n === name), oppSt = (ev.rows || []).find(x => x.n === p.opp?.name);
  return { event: eventInfo(ev), round: r.round, table: p.table, player: name, record_going_in: standing?.rec ?? null,
    opponent: p.opp?.name || 'a bye', opponent_record_going_in: oppSt?.rec ?? null,
    opponent_deck: p.opp?.deck ? (p.opp.deck.name || 'decklist available') : null, opponent_deck_note: p.opp?.deckError || null,
    note: 'Records going in are from the standings after the last finished round.' };
}

/* ---------------- draft pods ---------------- */

const POD_SIZE = 8;

/**
 * Who's in a player's draft pod. Once Melee pairs the draft round, the real pod (everyone sharing the player's pod
 * number). Before that, an estimate: Pro Tour and World Championship day-two pods have been built from the standings,
 * eight at a time from the top, among the players still in the event.
 */
async function draftPod(get, fn, { event_id, player }, prefer = []) {
  const ev = await eventRow(get, event_id);
  if (!ev) return { error: 'No event with that id. Use find_events to get one.' };
  const rows = ev.rows || [];
  if (!rows.length) return { event: eventInfo(ev), error: 'No standings for this event yet.' };
  const pick = pickPlayer(player, rows.map(r => ({ name: r.n, user: r.u })), { prefer });
  if (pick.none) return { event: eventInfo(ev), error: `Nobody close to "${player}" in this event.`, did_you_mean: pick.did_you_mean };
  if (pick.candidates) return { event: eventInfo(ev), candidates: pick.candidates, note: 'Several players fit; pick the clear one or ask.' };
  const name = pick.name;
  const rec = n => rows.find(r => r.n === n);
  const withRec = n => ({ player: n, record: rec(n)?.rec ?? null, rank: rec(n)?.r ?? null });
  // The real pod, once the draft round is paired on Melee.
  if (ev.source === 'melee' && ev.ext_id) {
    try {
      const r = await fn('live', { action: 'pod', id: String(ev.ext_id), q: name });
      if (r?.pod != null && r.players?.length) return { event: eventInfo(ev), player: name, round: r.round, pod: r.pod, confirmed: true,
        pod_players: r.players.map(withRec), note: 'From the round\'s official pairings on Melee.' };
    } catch { /* fall back to the estimate */ }
  }
  const st = structureOf(ev) || {};
  const done = Number(ev.round) || 0;
  const field = fieldFrom(rows, { roundsDone: done, cutAfterRound: st.cut_after_round, cutMinPoints: st.cut_min_points }).sort((a, b) => a.rank - b.rank);
  const at = field.findIndex(f => f.name === name);
  if (at < 0) return { event: eventInfo(ev), player: name, out: true, note: 'Not in the event any more (dropped or missed the cut), so no pod.' };
  const pod = Math.floor(at / POD_SIZE) + 1;
  const members = field.slice((pod - 1) * POD_SIZE, pod * POD_SIZE).map(f => f.name);
  const nextDraft = (st.draft_rounds || []).find(r => r > done) ?? null;
  return { event: eventInfo(ev), player: name, confirmed: false, estimated_pod: pod, pods: Math.ceil(field.length / POD_SIZE),
    next_draft_round: nextDraft, pod_players: members.map(withRec),
    caveat: `Estimate, not official: Pro Tour and World Championship day-two draft pods have historically been seated by standings, ${POD_SIZE} at a time from the top. Based on the standings after round ${done} among the ${field.length} players still in. Drops, a different pod size (e.g. pods of 7) or a different seating method would change it; the real pod shows once Melee pairs the draft round.` };
}

/* ---------------- what a player needs for the Top 8 ---------------- */

const verdict = p => (p >= 0.995 ? 'lock' : p >= 0.9 ? 'very likely' : p >= 0.65 ? 'likely' : p >= 0.35 ? 'coin flip' : p >= 0.05 ? 'unlikely' : 'out');

/** Odds of making the cut for each record a player could go in the rounds left, from the real standings. */
async function top8Odds(get, { event_id, player, total_rounds, cut, early_qualify_wins }, prefer = []) {
  const ev = await eventRow(get, event_id);
  if (!ev) return { error: 'No event with that id. Use find_events to get one.' };
  const st = structureOf(ev) || {};
  const done = Number(ev.round) || 0;
  const total = (st.official ? st.swiss_rounds : Number(total_rounds) || st.swiss_rounds) || 0;
  if (!total) return { event: eventInfo(ev), error: 'This event’s structure isn’t in the data.' };
  if (!ev.rows?.length) return { event: eventInfo(ev), error: 'No standings for this event yet.' };
  const cutSize = Number(cut) || Number(st.top_cut) || 8;
  const remaining = Math.max(0, total - done);
  const notes0 = [];
  const field = fieldFrom(ev.rows, { roundsDone: done, cutAfterRound: st.cut_after_round, cutMinPoints: st.cut_min_points });
  const all = ev.rows.map(r => ({ name: r.n, user: r.u }));
  const pick = pickPlayer(player, all, { prefer });
  if (pick.none) return { event: eventInfo(ev), error: `Nobody close to "${player}" in this event.`, did_you_mean: pick.did_you_mean };
  if (pick.candidates) return { event: eventInfo(ev), candidates: pick.candidates, note: 'Several players fit; pick the clear one or ask.' };
  const me = field.findIndex(f => f.name === pick.name);
  const row = ev.rows.find(r => r.n === pick.name);
  const now = { record: row?.rec, points: Number(row?.pts), rank: Number(row?.r), after_round: done };
  if (me < 0) return { event: eventInfo(ev), player: pick.name, now, out: true, note: row?.x ? 'Dropped from the event.' : `Didn’t make the day-two cut (${st.cut_min_points} points after round ${st.cut_after_round}).` };
  if (!remaining) return { event: eventInfo(ev), player: pick.name, now, note: 'The Swiss is over; the standings decide the cut.' };
  const early = st.early_qualify_wins != null ? Number(st.early_qualify_wins) : early_qualify_wins != null ? Number(early_qualify_wins) : null;
  const likely = early ? null : Number(st.early_qualify_wins_likely) || null;
  if (!st.official) notes0.push(`${total} Swiss rounds is ${total_rounds ? 'what was given' : 'estimated from the player count'}; big events often run more.`);
  const sims = Math.max(150, Math.min(1000, Math.round((likely ? 200000 : 300000) / (field.length * remaining))));
  // With a likely-but-unconfirmed early lock, both ways: with that lock, and with no early lock at all.
  const odds = cutOdds({ field, me, remaining, cut: cutSize, earlyWins: early || likely, sims, seed: 7 });
  const noLock = likely ? cutOdds({ field, me, remaining, cut: cutSize, earlyWins: null, sims, seed: 7 }) : null;
  const base = { w: Number(row.rec?.split('-')[0]) || 0, l: Number(row.rec?.split('-')[1]) || 0, d: Number(row.rec?.split('-')[2]) || 0 };
  const scen = odds.map((o, i) => ({
    rest_of_event: `${o.wins}-${o.losses}${o.draws ? '-' + o.draws : ''}${o.idLast ? ' (draw in the last round)' : ''}`,
    final_record: `${base.w + o.wins}-${base.l + o.losses}${base.d + o.draws ? '-' + (base.d + o.draws) : ''}`,
    final_points: now.points + 3 * o.wins + o.draws, top8_pct: Math.round(o.top * 100), verdict: verdict(o.top),
    ...(noLock ? { top8_pct_if_no_early_lock: Math.round(noLock[i].top * 100) } : {}) }));
  const firstAt = p => scen.filter(x => !/draw/.test(x.rest_of_event)).filter(x => x.top8_pct >= p).sort((a, b) => a.final_points - b.final_points)[0]?.final_record || null;
  const notes = [...notes0, `Simulated ${sims} times per record: Swiss pairings by points, every other match a coin flip with ~3% draws. Ties on points are split by current standing with some chance, since tiebreakers can't be known ahead of time.`];
  if (st.cut_min_points) notes.push(`Only the ${field.length} players who made the day-two cut (${st.cut_min_points}+ points after round ${st.cut_after_round}) are still playing.`);
  if (early) notes.push(`Anyone reaching ${early} match wins locks a Top 8 seat early and stops playing (confirmed).`);
  else if (likely) notes.push(`top8_pct assumes the early lock is ${likely} match wins (${st.early_qualify_basis || 'not confirmed'}); top8_pct_if_no_early_lock is the same without it.`);
  else if (st.official && !likely) notes.push('The event also locks a Top 8 seat early at a set number of match wins, but that number isn’t in the data, so it isn’t modelled (it only makes things easier near the top).');
  return { event: eventInfo(ev), player: pick.name, now, rounds_left: remaining, total_rounds: total, cut: cutSize, still_playing: field.length,
    early_top8_lock: earlyLock(st, base.w),
    needs: { very_likely_90pct: firstAt(90), better_than_even: firstAt(50) }, scenarios: scen, notes };
}

/* ---------------- tool list ---------------- */

const F = { type: 'string', enum: FORMATS };
export const SITE_TOOLS = [
  { name: 'card', description: 'Look up a Magic card by name (typos and partial names are fine): Oracle text, type, legality in each format, price (USD and MTGO tix), and its picture, which is attached to your reply automatically. Use for any question about a specific card.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, show_image: { type: 'boolean', description: 'Default true. Set false when several cards are looked up just to compare text.' } }, required: ['name'] } },
  { name: 'card_usage', description: 'Which recent tournament lists in a format play a card (last 60 days, best finishes first), grouped by archetype with copies played.',
    input_schema: { type: 'object', properties: { card: { type: 'string', description: 'Exact card name (check with the card tool if unsure)' }, format: F }, required: ['card', 'format'] } },
  { name: 'archetype', description: 'One deck archetype (loose names fine: "pixie", "ub control", "mono g landfall"): meta share and rank over 7 and 30 days (all, paper, online), change, top 8s, wins, weekly trend, core and flex cards, sideboard, recent top lists with deck_ids, spicy cards.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, format: F }, required: ['name'] } },
  { name: 'decklist', description: 'Show a decklist (attached to your reply as an embed): a player\'s list at an event (event_id + player), a list by deck_id from other tools, or the latest top list of an archetype (archetype + format).',
    input_schema: { type: 'object', properties: { event_id: { type: 'string' }, player: { type: 'string' }, deck_id: { type: 'string' }, archetype: { type: 'string' }, format: F } } },
  { name: 'breakouts', description: 'What\'s new in a format: new archetypes, decks rising this week, unusual cards in top finishes, new cards entering the meta.',
    input_schema: { type: 'object', properties: { format: F }, required: ['format'] } },
  { name: 'recent_winners', description: 'Recent events in a format with their top 4 (player, deck, record, deck_id): who won what lately.',
    input_schema: { type: 'object', properties: { format: F }, required: ['format'] } },
  { name: 'meta_report', description: 'the75\'s latest weekly meta report for a format: its summary and link.',
    input_schema: { type: 'object', properties: { format: F }, required: ['format'] } },
  { name: 'local_events', description: 'Upcoming RCQs and Store Championships near a place (Wizards\' store locator): name, store, date, distance, format, fee.',
    input_schema: { type: 'object', properties: { place: { type: 'string', description: 'City, ZIP or address' }, kinds: { type: 'array', items: { type: 'string', enum: Object.keys(KINDS) } }, miles: { type: 'integer', enum: [25, 50, 100, 150, 250] }, days: { type: 'integer' } }, required: ['place'] } },
  { name: 'current_pairing', description: 'Who a player is playing right now at a live Melee event: round, table, opponent, both records going in, and the opponent\'s deck when lists are public.',
    input_schema: { type: 'object', properties: { event_id: { type: 'string' }, player: { type: 'string' } }, required: ['event_id', 'player'] } },
  { name: 'draft_pod', description: 'Who is in a player\'s draft pod at a live event: the official pod once the draft round is paired on Melee, otherwise an estimate from the standings (day-two pods have historically been seated by standings). Always relay the caveat for estimates.',
    input_schema: { type: 'object', properties: { event_id: { type: 'string' }, player: { type: 'string' } }, required: ['event_id', 'player'] } },
  { name: 'top8_odds', description: 'What a player needs to make the Top 8 (or another cut) of an event in progress: for every record they could go in the remaining Swiss rounds, the chance it gets in, simulated from the real standings; plus the record that is very likely enough and the one that is better than even. Use for "what does X need", "is X locked", "can X still make it".',
    input_schema: { type: 'object', properties: { event_id: { type: 'string' }, player: { type: 'string' }, total_rounds: { type: 'integer', description: 'Only if the tool says the event structure is unknown' }, cut: { type: 'integer', description: 'Default 8' }, early_qualify_wins: { type: 'integer' } }, required: ['event_id', 'player'] } },
  { name: 'rules_lookup', description: 'The text of a Comprehensive Rules rule or glossary entry, or an MTR/IPG section: "702.19" (with its subrules), "trample", "IPG 2.1". For "what does rule X say" / "what is Y" questions.',
    input_schema: { type: 'object', properties: { ref: { type: 'string', description: 'Rule or section number' }, term: { type: 'string', description: 'Glossary term or keyword' } } } },
  { name: 'previews', description: 'Upcoming sets being previewed and the latest officially previewed cards (optionally for one set by code or name).',
    input_schema: { type: 'object', properties: { set: { type: 'string' } } } },
  { name: 'rules_question', description: 'A Magic game-rules question or interaction ("does Blood Moon turn off fetchlands?"): the75\'s judge assistant answers it from the Comprehensive Rules with rule citations. Pass the full situation, with card names. Never answer rules from memory.',
    input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } },
];

/** Runs a site tool, or returns undefined if `name` isn't one. `out.embeds` collects pictures and lists for the reply. */
export async function runSiteTool(env, name, input, { get = msGet, rpc = msRpc, fn = msFn, fetch: f = fetch, out, prefer = [] } = {}) {
  if (name === 'card') return card(f, input, out);
  if (name === 'card_usage') return cardUsage(get, rpc, f, input);
  if (name === 'archetype') return archetype(get, input);
  if (name === 'decklist') return decklist(get, input, out, prefer);
  if (name === 'breakouts') return breakouts(get, input);
  if (name === 'recent_winners') return recentWinners(get, input);
  if (name === 'meta_report') return metaReport(env, input);
  if (name === 'local_events') return localEvents(input);
  if (name === 'rules_question') return rulesQuestion(env, input, out);
  if (name === 'rules_lookup') return rulesLookup(env, input);
  if (name === 'top8_odds') return top8Odds(get, input, prefer);
  if (name === 'current_pairing') return currentPairing(get, fn, input, prefer);
  if (name === 'draft_pod') return draftPod(get, fn, input, prefer);
  if (name === 'previews') return previews(env, input);
  return undefined;
}
