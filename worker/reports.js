// Weekly meta reports: every Monday (and on the first visit of a week, if the cron hasn't run) the Worker writes one
// report per format from MetaScout's snapshots into D1, so each week gets a permanent, dated page. The reports are
// served three ways: crawlable pages (/reports, /reports/<format>, /reports/<format>/<week>), JSON for the app
// (/api/reports...) and RSS (/reports/feed.xml, /reports/<format>/feed.xml) for feed readers, Discord and social tools.
import { META_FORMATS, SITE, esc, finishLabel, msGet, shellPage } from './seo.js';
import { archetypePath } from '../src/lib/slug.js';

const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern' };
const enc = encodeURIComponent;
const pct = x => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);
const pts = x => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)}`;
const ymd = t => new Date(t).toISOString().slice(0, 10);
const nice = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const niceYear = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The Monday (UTC) of the week `t` falls in: a report's id within its format. */
export function weekOf(t = Date.now()) {
  const d = new Date(t);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return ymd(d);
}
export const reportTitle = r => `${LABEL[r.format] || r.format} meta report: ${nice(r.from)} to ${niceYear(r.to)}`;

/** Every MTGO Challenge in the window with its winner, oldest first, straight from MetaScout's events and decks. */
export async function challengeWinners(format, from, to) {
  const evs = await msGet(`events?source=eq.mtgo&status=eq.done&format=eq.${enc(format)}&date=gte.${from}&date=lte.${to}&name=ilike.*challenge*&select=id,name,date,players&order=date.asc,id.asc&limit=100`, 600);
  if (!evs.length) return [];
  const wins = await msGet(`decks?event_id=in.(${evs.map(e => enc(e.id)).join(',')})&finish=eq.1&select=id,event_id,player,archetype_id,deck_name&order=event_id.asc,id.asc&limit=1000`, 600);
  const ids = [...new Set(wins.map(d => d.archetype_id).filter(x => x != null))];
  const names = new Map(ids.length ? (await msGet(`archetypes?id=in.(${ids.join(',')})&select=id,name`, 600)).map(a => [a.id, a.name]) : []);
  const byEvent = new Map();
  for (const d of wins) if (!byEvent.has(d.event_id)) byEvent.set(d.event_id, d);
  return evs.map(e => {
    const d = byEvent.get(e.id);
    return { id: e.id, name: e.name, date: e.date, players: e.players,
      winner: d ? { id: d.id, player: d.player, archId: d.archetype_id, archName: names.get(d.archetype_id) || d.deck_name || 'Unclassified' } : null };
  });
}

/** "Lifegain and Jeskai Control (2 each), Jund Midrange": the challenge-winning archetypes, most wins first. */
export function challengeTally(ch) {
  const n = new Map();
  for (const c of ch || []) if (c.winner) n.set(c.winner.archName, (n.get(c.winner.archName) || 0) + 1);
  const list = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!list.length) return '';
  const multi = list.filter(([, k]) => k > 1), single = list.filter(([, k]) => k === 1).map(([a]) => a);
  const and = xs => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
  const groups = [...new Set(multi.map(([, k]) => k))].map(k => { const as = multi.filter(([, x]) => x === k).map(([a]) => a); return `${and(as)} (${k}${as.length > 1 ? ' each' : ''})`; });
  return single.length && groups.length ? `${and(groups)}, plus ${and(single)}` : and([...groups, ...single]);
}

/** One format's report from MetaScout's current snapshots: the last seven days of play. */
export async function buildReport(format, t = Date.now()) {
  const snap = async key => (await msGet(`snapshots?key=eq.${enc(key)}&select=data,updated_at`, 300))[0]?.data || null;
  const [meta, brk, top] = await Promise.all([snap(`meta:${format}`), snap(`breakouts:${format}`), snap(`top:${format}`)]);
  const w = meta?.windows?.['7']?.all;
  if (!w || !w.archetypes?.length) return null;
  const from = ymd(t - 7 * 864e5), to = ymd(t - 864e5);
  const arch = w.archetypes;
  const named = arch.filter(a => a.id != null);
  const events = (top?.events || []).filter(e => e.date >= from && e.date <= to)
    .sort((a, b) => (b.players || 0) - (a.players || 0)).slice(0, 8)
    .map(e => {
      const win = (e.decks || []).find(d => d.finish === 1);
      return { id: e.id, name: e.name, date: e.date, source: e.source, players: e.players, winner: win ? { id: win.id, player: win.player, archId: win.archId, archName: win.archName } : null };
    });
  const challenges = await challengeWinners(format, from, to).catch(e => { console.error('challenges', format, e); return undefined; }); // undefined: backfilled on first read
  const r = {
    format, week: weekOf(t), from, to, generated_at: new Date(t).toISOString(), decks: w.decks, events_count: w.events,
    top: arch.slice(0, 15).map(a => ({ id: a.id, name: a.name, colors: a.colors, share: a.share, delta: a.delta, count: a.count, top8: a.top8, wins: a.wins })),
    risers: named.filter(a => a.delta > 0 && a.count >= 3).sort((a, b) => b.delta - a.delta).slice(0, 5).map(a => ({ id: a.id, name: a.name, share: a.share, delta: a.delta })),
    fallers: named.filter(a => a.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 3).map(a => ({ id: a.id, name: a.name, share: a.share, delta: a.delta })),
    newArchetypes: (brk?.newArchetypes || []).slice(0, 5).map(a => ({ id: a.id, name: a.name, count: a.count, bestFinish: a.bestFinish, deckId: a.deckId })),
    newCards: (brk?.newCards || []).slice(0, 8).map(c => ({ card: c.card, decks: c.decks, top8: c.top8, archetypes: (c.archetypes || []).slice(0, 3) })),
    spicy: (brk?.spicy || []).slice(0, 6).map(s => ({ card: s.card, archId: s.archId, archName: s.archName, deckId: s.deckId, player: s.player, finish: s.finish, event: s.event })),
    events, challenges,
  };
  r.summary = summarize(r);
  return r;
}

/** Two or three plain sentences on the week, for the page lead, the RSS item and social post drafts. */
/** The template summary: used when Haiku is unavailable. Plain statements of what changed, nothing more. */
const absPts = d => (Math.abs(d) * 100).toFixed(1);
const times = n => `${n} MTGO Challenge${n > 1 ? 's' : ''}`;
export function summarize(r) {
  const F = LABEL[r.format] || r.format;
  const lead = r.top[0], up = r.risers[0], down = r.fallers[0];
  const won = (r.challenges || []).filter(c => c.winner);
  const wins = new Map(); for (const c of won) wins.set(c.winner.archName, (wins.get(c.winner.archName) || 0) + 1);
  const w = n => wins.get(n) || 0;
  const out = [];
  if (up && up.delta >= 0.02) out.push(`${up.name} gained the most ${F} share this week, up ${absPts(up.delta)} points to ${pct(up.share)}${w(up.name) ? `, and won ${times(w(up.name))}` : ''}.`);
  if (lead) out.push(lead === up ? `It is now the most-played deck.` : `${lead.name} remains the most-played deck at ${pct(lead.share)}.`);
  if (down && down.delta <= -0.02) out.push(`${down.name} dropped ${absPts(down.delta)} points to ${pct(down.share)}${w(down.name) ? ` but still won ${times(w(down.name))}` : ''}.`);
  if (won.length) out.push(`${won.length} MTGO Challenge${won.length > 1 ? 's' : ''} went to ${challengeTally(won)}.`);
  if (r.newArchetypes.length) out.push(`New archetypes this week: ${r.newArchetypes.slice(0, 2).map(a => a.name).join(' and ')}.`);
  return out.join(' ');
}

/* Haiku-written summary: a short column with an angle, from the report's facts only. Falls back to the template. */
const SUMMARY_MODEL = 'claude-haiku-5-5';
function summaryFacts(r) {
  const won = (r.challenges || []).filter(c => c.winner);
  const wins = {}; for (const c of won) wins[c.winner.archName] = (wins[c.winner.archName] || 0) + 1;
  const big = r.events.filter(e => e.winner && (e.players || 0) >= 64).slice(0, 3);
  return {
    format: LABEL[r.format], week: `${r.from} to ${r.to}`, decks: r.decks, events: r.events_count,
    top: r.top.slice(0, 8).map(a => ({ deck: a.name, share: pct(a.share), change: `${pts(a.delta)} pts` })),
    risers: r.risers.slice(0, 3).map(a => `${a.name} ${pts(a.delta)} pts to ${pct(a.share)}`),
    fallers: r.fallers.slice(0, 3).map(a => `${a.name} ${pts(a.delta)} pts to ${pct(a.share)}`),
    mtgoChallenges: won.length, challengeWinsByDeck: wins,
    newArchetypes: r.newArchetypes.slice(0, 3).map(a => a.name),
    unusualCardsInTopFinishes: r.spicy.filter(s => s.finish && s.finish <= 8).slice(0, 4).map(s => `${s.card} (in a ${s.finish === 1 ? 'first-place' : 'top 8'} ${s.archName} list at ${s.event})`),
    newCardsInTheMeta: r.newCards.slice(0, 4).map(c => `${c.card}: ${c.decks} decks, ${c.top8} top 8s`),
    bigPaperEvents: big.map(e => `${e.winner.archName} won ${e.name} (${e.players} players)`),
  };
}
/** Accepts a model summary only if it's the right length and every percentage in it comes from the facts. */
export function checkSummary(text, facts) {
  const t = String(text || '').trim().replace(/^["“]|["”]$/g, '');
  if (t.length < 120 || t.length > 700 || /https?:|@\w|#\w/.test(t)) return null;
  const src = JSON.stringify(facts);
  const known = new Set([...(src.match(/\d+(?:\.\d+)?%?/g) || []), '1', '4', '8']); // 'top 8', 'top 4', 'first'
  for (const p of t.match(/\d+(?:\.\d+)?%?/g) || []) if (!known.has(p) && !known.has(p.replace('%', ''))) return null;
  if (/\b(dominan|dominat|explosive|crush|massive|insane|broken|must[- ]play|best deck|safe pick|unstoppable|take over|takes over|taking over|the deck to play)/i.test(t)) return null;
  return t;
}
export async function writeSummary(env, r) {
  r.summary_v = SUMMARY_V;
  const fb = summarize(r);
  const fallback = why => { r.summary_source = `template: ${why}`; return fb; };
  if (!env?.ANTHROPIC_API_KEY) return fallback('no ANTHROPIC_API_KEY');
  const facts = summaryFacts(r);
  const prompt = `Write the lead paragraph for the75's weekly ${facts.format} meta report. Readers are competitive players.

Facts (the ONLY source; never invent or round numbers, decks, cards or events; never name players):
${JSON.stringify(facts, null, 1)}

Accuracy rules (these matter more than style):
- State what the data shows and nothing more. No predictions, no advice on what to play, no claims about why something happened.
- Use the exact numbers given. Share changes are one week of data; call them changes this week, not trends or breakouts.
- Light, readable phrasing for what the numbers show is fine ("on the rise", "picked up ground", "you may see more of it at RCQs this weekend" for a deck whose share went up). Never call a deck the best, broken, dominant or the one to play, and no intensifiers the facts don't establish ("explosive", "crushing", "massive").
- Only call a card "new" if it is in newCardsInTheMeta; describe unusualCardsInTopFinishes as appearing in that list, with its finish.

What to cover, most notable first: the biggest share changes, the MTGO Challenge winners if any, and cards from winning or top 8 lists worth knowing about.
- 3 or 4 sentences, 60 to 110 words. Plain, precise, readable; vary the sentence openings. No emojis, hashtags, headings or lists.
- Output only the paragraph.`;
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: SUMMARY_MODEL, max_tokens: 4000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: prompt }] }),
    });
    if (!res.ok) return fallback(`HTTP ${res.status} ${(await res.text()).replace(/sk-ant-[\w-]+/g, '[key]').slice(0, 200)}`);
    const j = await res.json();
    const raw = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const ok = checkSummary(raw, facts);
    if (!ok) return fallback(`rejected (${raw.length} chars, stop ${j.stop_reason}): ${raw.slice(0, 300)}`);
    r.summary_source = 'haiku';
    return ok;
  } catch (e) { return fallback(`error ${String(e?.message || e).slice(0, 200)}`); }
}

/** Writes this week's report for every format that doesn't have one yet. Returns how many were written. */
export async function publishReports(env, t = Date.now(), onWritten = null) {
  const week = weekOf(t);
  const have = new Set((await env.DB.prepare('SELECT format FROM meta_reports WHERE week = ?').bind(week).all()).results.map(r => r.format));
  let n = 0;
  const written = [];
  for (const f of META_FORMATS) {
    if (have.has(f)) continue;
    try {
      const r = await buildReport(f, t);
      if (!r) continue;
      r.summary = await writeSummary(env, r);
      await env.DB.prepare('INSERT OR IGNORE INTO meta_reports (format, week, data, created_at) VALUES (?, ?, ?, ?)').bind(f, week, JSON.stringify(r), r.generated_at).run();
      n++;
      written.push(reportPath({ format: f, week }), `/reports/${f}`, `/meta?format=${f}`, ...(r.newArchetypes || []).filter(a => a.id != null).map(a => archetypePath(a.id, a.name, f)));
    } catch (e) { console.error(`report ${f} ${week}`, e); }
  }
  if (written.length && onWritten) await onWritten(['/reports', ...written]);
  return n;
}

// Reports are written by the Monday cron; the first visit of a week also writes any that are missing (a cron that
// failed, or the first deploy). At most one attempt per Worker instance per hour, so a MetaScout outage can't make
// every page view wait on it.
let lastEnsure = 0;
async function ensureReports(env) {
  if (Date.now() - lastEnsure < 3600e3) return;
  lastEnsure = Date.now();
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM meta_reports WHERE week = ?').bind(weekOf()).first();
  if (!row?.n) await publishReports(env);
}

const SUMMARY_V = 3; // bump to regenerate recent summaries once
const backfillTried = new Map(); // one challenge backfill attempt per report per Worker instance per hour
const parse = row => row && { ...JSON.parse(row.data), week: row.week };
export async function getReport(env, format, week) {
  if (!LABEL[format]) return null;
  const row = week === 'latest'
    ? await env.DB.prepare('SELECT week, data FROM meta_reports WHERE format = ? ORDER BY week DESC LIMIT 1').bind(format).first()
    : /^\d{4}-\d{2}-\d{2}$/.test(week) ? await env.DB.prepare('SELECT week, data FROM meta_reports WHERE format = ? AND week = ?').bind(format, week).first() : null;
  const r = parse(row);
  // Reports written before challenge winners were added get them once, on first read, while MetaScout still has the
  // data; the summary is rewritten to include them.
  const bk = r && `${r.format}/${r.week}`;
  if (r && (!r.challenges || (r.summary_v || 0) < SUMMARY_V) && Date.now() - Date.parse(r.to) < 60 * 864e5 && Date.now() - (backfillTried.get(bk) || 0) > 3600e3) {
    backfillTried.set(bk, Date.now());
    try {
      if (!r.challenges) r.challenges = await challengeWinners(r.format, r.from, r.to);
      r.summary = await writeSummary(env, r);
      const { week, ...data } = r;
      await env.DB.prepare("UPDATE meta_reports SET data = ? WHERE format = ? AND week = ? AND (json_extract(data, '$.challenges') IS NULL OR IFNULL(json_extract(data, '$.summary_v'), 0) < ?)").bind(JSON.stringify(data), r.format, r.week, SUMMARY_V).run();
    } catch (e) { console.error('challenge backfill', r.format, r.week, e); }
  }
  return r;
}
/** Newest first: every format's reports, or one format's. Summaries only. */
export async function listReports(env, format, max = 60) {
  const rows = format
    ? await env.DB.prepare('SELECT format, week, data FROM meta_reports WHERE format = ? ORDER BY week DESC LIMIT ?').bind(format, max).all()
    : await env.DB.prepare('SELECT format, week, data FROM meta_reports ORDER BY week DESC, format LIMIT ?').bind(max).all();
  return rows.results.map(row => { const r = parse(row); return { format: r.format, week: r.week, from: r.from, to: r.to, title: reportTitle(r), summary: r.summary, generated_at: r.generated_at }; });
}

/* ---------------- pages and feeds ---------------- */

const reportPath = r => `/reports/${r.format}/${r.week}`;
const archLinkIn = format => (id, name) => id != null ? `<a href="${archetypePath(id, name, format)}">${esc(name)}</a>` : esc(name);

function reportBody(r) {
  const F = LABEL[r.format];
  const archLink = archLinkIn(r.format);
  return `<div class="wrap page seo">
<p><a href="/reports">&larr; All meta reports</a></p>
<h1>${esc(reportTitle(r))}</h1>
<p>${esc(r.summary)}</p>
${(r.challenges || []).some(c => c.winner) ? `<h2>MTGO Challenge winners</h2><ul>${r.challenges.filter(c => c.winner).map(c => `<li>${esc(nice(c.date))}, <a href="/events/${enc(c.id)}">${esc(c.name)}</a>${c.players ? ` (${esc(c.players)})` : ''}: ${archLink(c.winner.archId, c.winner.archName)}, <a href="/lists/${enc(c.winner.id)}">${esc(c.winner.player)}</a></li>`).join('')}</ul>` : ''}
<h2>Top decks</h2>
<table><thead><tr><th>#</th><th>Archetype</th><th>Share</th><th>Change</th><th>Top 8s</th><th>Wins</th></tr></thead><tbody>
${r.top.map((a, i) => `<tr><td>${i + 1}</td><td>${archLink(a.id, a.name)}</td><td>${pct(a.share)}</td><td>${pts(a.delta)}</td><td>${esc(a.top8)}</td><td>${esc(a.wins)}</td></tr>`).join('\n')}
</tbody></table>
${r.risers.length ? `<h2>Rising</h2><ul>${r.risers.map(a => `<li>${archLink(a.id, a.name)}: ${pct(a.share)} (${pts(a.delta)})</li>`).join('')}</ul>` : ''}
${r.fallers.length ? `<h2>Falling</h2><ul>${r.fallers.map(a => `<li>${archLink(a.id, a.name)}: ${pct(a.share)} (${pts(a.delta)})</li>`).join('')}</ul>` : ''}
${r.events.length ? `<h2>Biggest events</h2><ul>${r.events.map(e => `<li><a href="/events/${enc(e.id)}">${esc(e.name)}</a>, ${esc(e.date)}${e.players ? `, ${esc(e.players)} players` : ''}${e.winner ? `: won by <a href="/lists/${enc(e.winner.id)}">${esc(e.winner.player)}</a> with ${archLink(e.winner.archId, e.winner.archName)}` : ''}</li>`).join('')}</ul>` : ''}
${r.newArchetypes.length ? `<h2>New archetypes</h2><ul>${r.newArchetypes.map(a => `<li>${archLink(a.id, a.name)}: ${esc(a.count)} decks, best finish ${esc(finishLabel(a.bestFinish) || '—')}</li>`).join('')}</ul>` : ''}
${r.newCards.length ? `<h2>New cards in the meta</h2><ul>${r.newCards.map(c => `<li>${esc(c.card)}: ${esc(c.decks)} decks${c.archetypes.length ? ` (${esc(c.archetypes.join(', '))})` : ''}</li>`).join('')}</ul>` : ''}
${r.spicy.length ? `<h2>Spicy tech</h2><ul>${r.spicy.map(s => `<li>${esc(s.card)} in ${archLink(s.archId, s.archName)}, <a href="/lists/${enc(s.deckId)}">${esc(s.player)}</a> (${esc(finishLabel(s.finish) || 'finished')} at ${esc(s.event)})</li>`).join('')}</ul>` : ''}
<p class="seo-cta"><a href="/signup">Bring your ${esc(F)} deck to the75: price it, tune the mana and track your matches</a></p>
</div>`;
}

const rssDate = s => new Date(s).toUTCString();
function rss(title, path, items) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${esc(title)}</title><link>${SITE}${esc(path)}</link><description>Weekly Magic: The Gathering metagame reports from MTGO and paper results.</description><language>en</language>
<atom:link href="${SITE}${esc(path)}feed.xml" rel="self" type="application/rss+xml"/>
${items.map(r => `<item><title>${esc(r.title)}</title><link>${SITE}${esc(reportPath(r))}</link><guid isPermaLink="true">${SITE}${esc(reportPath(r))}</guid><pubDate>${rssDate(r.generated_at)}</pubDate><category>${esc(LABEL[r.format])}</category><description>${esc(r.summary)}</description></item>`).join('\n')}
</channel></rss>
`, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=1800' } });
}

/** /reports pages and feeds; null for any other path under /reports (the app shows its not-found page). */
export async function reportsRoute(req, env, url, lang = 'en') {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  let m;
  try { await ensureReports(env); } catch (e) { console.error(e); }
  if (p === '/reports/feed.xml') return rss('the75 meta reports', '/reports/', await listReports(env, null, 30));
  if ((m = p.match(/^\/reports\/([a-z]+)\/feed\.xml$/)) && LABEL[m[1]]) return rss(`the75 ${LABEL[m[1]]} meta reports`, `/reports/${m[1]}/`, await listReports(env, m[1], 20));
  const crumbs = items => ({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + path })) });
  const feeds = format => `<link rel="alternate" type="application/rss+xml" title="the75 meta reports" href="/reports/${format ? format + '/' : ''}feed.xml">`;
  const list = (rows, h1) => `<div class="wrap page seo"><h1>${esc(h1)}</h1>
<p>Every Monday, a report per format on the last week of MTGO and paper results: the top decks, what's rising and falling, new archetypes, new cards and the biggest events.</p>
<p>${META_FORMATS.map(f => `<a href="/reports/${f}">${LABEL[f]}</a>`).join(' · ')}</p>
<ul>${rows.map(r => `<li><a href="${esc(reportPath(r))}">${esc(r.title)}</a>: ${esc(r.summary)}</li>`).join('')}</ul></div>`;
  if (p === '/reports') {
    const rows = await listReports(env, null, 60);
    return shellPage(req, env, { lang, title: 'Weekly Magic meta reports · the75', desc: 'Weekly metagame reports for Standard, Pioneer, Modern, Legacy, Pauper and Premodern: top decks, risers, new archetypes, new cards and event winners.', path: '/reports', body: list(rows, 'Weekly meta reports'), head: feeds(), jsonld: crumbs([['the75', '/'], ['Meta reports', '/reports']]) });
  }
  if ((m = p.match(/^\/reports\/([a-z]+)$/)) && LABEL[m[1]]) {
    const F = LABEL[m[1]];
    const rows = await listReports(env, m[1], 60);
    return shellPage(req, env, { lang, title: `${F} meta reports, week by week · the75`, desc: `Every weekly ${F} metagame report: top decks, risers and fallers, new archetypes, new cards and event winners.`, path: `/reports/${m[1]}`, body: list(rows, `${F} meta reports`), head: feeds(m[1]), jsonld: crumbs([['the75', '/'], ['Meta reports', '/reports'], [F, `/reports/${m[1]}`]]) });
  }
  if ((m = p.match(/^\/reports\/([a-z]+)\/(latest|\d{4}-\d{2}-\d{2})$/))) {
    const r = await getReport(env, m[1], m[2]);
    if (!r) return shellPage(req, env, { lang, title: 'Report not found · the75', status: 404, cache: 'public, max-age=60' });
    const F = LABEL[r.format];
    return shellPage(req, env, {
      lang, title: `${reportTitle(r)} · the75`, desc: r.summary, path: reportPath(r), body: reportBody(r), head: feeds(r.format),
      // "latest" changes every week; a dated report never does.
      cache: m[2] === 'latest' ? 'public, max-age=600' : 'public, max-age=86400',
      jsonld: [crumbs([['the75', '/'], ['Meta reports', '/reports'], [F, `/reports/${r.format}`], [`${nice(r.from)} to ${nice(r.to)}`, reportPath(r)]]),
        { '@context': 'https://schema.org', '@type': 'Article', headline: reportTitle(r), description: r.summary, datePublished: r.generated_at, dateModified: r.generated_at, inLanguage: 'en',
          mainEntityOfPage: SITE + reportPath(r), image: [SITE + '/brand/og.png'], articleSection: `${F} metagame`, keywords: [`${F} meta`, `${F} metagame`, 'MTG', ...r.top.slice(0, 5).map(a => a.name)],
          author: { '@type': 'Organization', name: 'the75', url: SITE }, publisher: { '@type': 'Organization', name: 'the75', url: SITE, logo: { '@type': 'ImageObject', url: SITE + '/brand/icon-512.png' } } }],
    });
  }
  return null;
}
