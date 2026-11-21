// Crawlable versions of the pages the app draws in the browser: the metagame, archetypes, events and tournament lists.
// Search engines and link previews that don't run JavaScript would otherwise get the same empty page with the site's
// default title for every one of these URLs. Here the Worker fills in the title, description, canonical link and
// structured data, and puts a plain HTML version of the page inside #root, which React replaces as soon as it starts.
// Tournament data comes from MetaScout's public, read-only database, the same one src/lib/metascout.ts reads.

export const SITE = 'https://the75.gg';
const MS = 'https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/';
// MetaScout's public key (the same one the app ships): it can only read the published tables.
const MS_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhaHJpanBrZnR1eWZia2FydHFzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE0Mjk2MzksImV4cCI6MjEwNzAwNTYzOX0.KtuA-Pb-7LAxfyAqi55_7zz0KlZxCWSm9fjmDplCIIM';
export const META_FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'];
const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern', cedh: 'cEDH' };
const fmt = f => LABEL[f] || f;
const SOURCE = { mtgo: 'MTGO', melee: 'paper', topdeck: 'paper' };
// Keep in sync with public/_headers (this file builds pages, so it needs the same policy). static.cloudflareinsights.com
// and cloudflareinsights.com are Cloudflare Web Analytics' beacon, which Cloudflare adds to pages when it's turned on.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' %CSP_SCRIPT_HASH% https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://cards.scryfall.io https://svgs.scryfall.io; connect-src 'self' https://lahrijpkftuyfbkartqs.supabase.co https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'none'; object-src 'self' blob:; form-action 'self'";
export { CSP };

export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const enc = encodeURIComponent;
const pct = x => (x == null ? '—' : `${(x * 100).toFixed(1)}%`);
const day = d => String(d || '').slice(0, 10);
const longDate = d => { const t = new Date(day(d) + 'T00:00:00Z'); return isNaN(t) ? day(d) : t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); };
const monthYear = d => { const t = new Date(d); return isNaN(t) ? '' : t.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
export const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
export const finishLabel = n => !n ? '' : n === 1 ? '1st' : n === 2 ? '2nd' : n <= 4 ? 'Top 4' : n <= 8 ? 'Top 8' : n <= 16 ? 'Top 16' : n <= 32 ? 'Top 32' : ordinal(n);
const BASICS = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes', 'Snow-Covered Plains', 'Snow-Covered Island', 'Snow-Covered Swamp', 'Snow-Covered Mountain', 'Snow-Covered Forest']);

/** A GET from MetaScout's REST API, cached at the edge for `ttl` seconds (its data refreshes at most every half hour). */
/** A MetaScout RPC (POST rpc/<fn>), e.g. shot_candidates: the lists in a format that play given cards. */
export async function msRpc(fn, args) {
  const res = await fetch(MS + 'rpc/' + fn, { method: 'POST', headers: { apikey: MS_KEY, Authorization: `Bearer ${MS_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`MetaScout ${res.status} for rpc/${fn}`);
  return res.json();
}
/** A MetaScout edge function (POST functions/v1/<name>), e.g. live: Melee pairings for the round being played. */
export async function msFn(name, body) {
  const res = await fetch(MS.replace('/rest/v1/', '/functions/v1/') + name, { method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { apikey: MS_KEY, Authorization: `Bearer ${MS_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok && !j.error) throw new Error(`MetaScout ${res.status} for ${name}`);
  return j;
}
export async function msGet(path, ttl = 600) {
  const res = await fetch(MS + path, { headers: { apikey: MS_KEY, Authorization: `Bearer ${MS_KEY}` }, cf: { cacheEverything: true, cacheTtl: ttl } });
  if (!res.ok) throw new Error(`MetaScout ${res.status} for ${path.split('?')[0]}`);
  return res.json();
}
const snapshot = async key => (await msGet(`snapshots?key=eq.${enc(key)}&select=data,updated_at`))[0] || null;

/* ---------------- the page shell ---------------- */

/**
 * The app's index.html with this page's title, description, share image, canonical link and JSON-LD (plus `head`, trusted
 * HTML for <head>), and `body` as the pre-rendered content of #root. Security headers are set here because _headers doesn't apply to Worker-built responses.
 * The page names this deploy's hashed CSS/JS, which the next deploy removes, so by default browsers must check back before
 * reusing a stored copy (`no-cache`); a stale copy that still slips through reloads itself once (index.html).
 */
export async function shellPage(req, env, { title, desc, image, path, jsonld, head: extra = '', body, robots, status = 200, cache = 'no-cache' }) {
  const res = await env.ASSETS.fetch(new Request(new URL('/', req.url)));
  if (!res.ok) return env.ASSETS.fetch(req);
  // Replacer functions, so "$&" and friends in names stay literal.
  const set = (html, re, v) => html.replace(re, (_, a, b) => a + esc(v) + b);
  let html = await res.text();
  if (title) {
    html = set(html, /(<title>)[^<]*(<\/title>)/, title);
    html = set(html, /(<meta property="og:title" content=")[^"]*(")/, title);
    html = set(html, /(<meta name="twitter:title" content=")[^"]*(")/, title);
  }
  if (desc) {
    html = set(html, /(<meta name="description" content=")[^"]*(")/, desc);
    html = set(html, /(<meta property="og:description" content=")[^"]*(")/, desc);
    html = set(html, /(<meta name="twitter:description" content=")[^"]*(")/, desc);
  }
  if (image) {
    html = set(html, /(<meta property="og:image" content=")[^"]*(")/, image);
    html = set(html, /(<meta name="twitter:image" content=")[^"]*(")/, image);
  }
  let head = extra ? extra + '\n' : '';
  // Thin pages (unplayed cards, unfinished decks, empty profiles) stay out of the index but their links still count.
  if (robots) head += `<meta name="robots" content="${esc(robots)}">\n`;
  if (path) head += `<link rel="canonical" href="${esc(SITE + path)}">\n<meta property="og:url" content="${esc(SITE + path)}">\n`;
  // JSON-LD is data, not script: browsers never run it, so the CSP doesn't need to allow it. "<" is escaped so no
  // name can close the tag.
  if (jsonld) head += `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>\n`;
  if (head) html = html.replace('</head>', () => head + '</head>');
  if (body) html = html.replace(/<div id="root"><\/div>/, () => `<div id="root">${body}</div>`);

  const headers = new Headers(res.headers);
  for (const h of ['Content-Length', 'ETag', 'Content-Encoding']) headers.delete(h);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', cache);
  // The page's one runnable inline <script> (theme + data version) is allowed by hash; with none, nothing inline runs.
  const inline = [...html.matchAll(/<script(?![^>]*\b(?:src|type)=)[^>]*>([\s\S]*?)<\/script>/gi)];
  let hash = '';
  if (inline.length === 1) hash = `'sha256-${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inline[0][1])))))}'`;
  headers.set('Content-Security-Policy', CSP.replace(' %CSP_SCRIPT_HASH%', hash ? ' ' + hash : ''));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  return new Response(html, { status, headers });
}

const crumbs = items => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + path })),
});
const cta = text => `<p class="seo-cta"><a href="/signup">${esc(text)}</a></p>`;
/** A card's name, linked to its card page when it has one (tournament decks play it and it isn't a basic land). */
export const cardName = (links, name) => { const id = !BASICS.has(name) && links?.[name]; return id ? `<a href="/cards/${id}">${esc(name)}</a>` : esc(name); };
const cardList = (rows, links) => `<ul>${rows.map(([q, name, note]) => `<li>${esc(q)} ${cardName(links, name)}${note ? ` <small>(${esc(note)})</small>` : ''}</li>`).join('')}</ul>`;
// Card name -> oracle id for every card with a page (scripts/seo-cards.mjs writes it at build time); kept per instance.
let linksFile = null;
export async function cardLinks(req, env) {
  linksFile ||= (async () => {
    const r = await env.ASSETS.fetch(new Request(new URL('/data/seo/links.json', req.url)));
    if (!r.ok || !(r.headers.get('Content-Type') || '').includes('json')) throw new Error(`no card links (${r.status})`);
    return r.json();
  })();
  linksFile.catch(() => { linksFile = null; });
  return linksFile.catch(() => ({}));
}
const notFound = async (req, env, title) => shellPage(req, env, { title: `${title} · the75`, status: 404, cache: 'public, max-age=60' });

/* ---------------- pages ---------------- */

async function metaPage(req, env, url) {
  const q = url.searchParams.get('format');
  const f = META_FORMATS.includes(q) ? q : 'modern';
  const snap = await snapshot(`meta:${f}`);
  const w = snap?.data?.windows?.['30']?.all;
  const path = `/meta?format=${f}`;
  if (!w) return shellPage(req, env, { title: `${fmt(f)} metagame · the75`, path });
  const rows = (w.archetypes || []).slice(0, 40);
  const when = monthYear(snap.updated_at);
  const title = `${fmt(f)} meta${when ? ` (${when})` : ''}: top decks and metagame share · the75`;
  const desc = `The ${fmt(f)} meta from ${w.decks} decks in ${w.events} MTGO and paper events over the last 30 days. Top decks: ${rows.slice(0, 4).map(a => `${a.name} ${pct(a.share)}`).join(', ')}.`;
  const body = `<div class="wrap page seo">
<h1>${esc(fmt(f))} metagame</h1>
<p>${esc(w.decks)} decks from ${esc(w.events)} MTGO and paper events in the last 30 days, updated ${esc(longDate(snap.updated_at))}.</p>
<p>${META_FORMATS.map(x => x === f ? `<b>${fmt(x)}</b>` : `<a href="/meta?format=${x}">${fmt(x)}</a>`).join(' · ')}</p>
<table><thead><tr><th>#</th><th>Archetype</th><th>Share</th><th>Change</th><th>Top 8s</th></tr></thead><tbody>
${rows.map((a, i) => `<tr><td>${i + 1}</td><td>${a.id != null ? `<a href="/meta/archetype/${a.id}">${esc(a.name)}</a>` : esc(a.name)}</td><td>${pct(a.share)}</td><td>${a.delta > 0 ? '+' : ''}${(a.delta * 100).toFixed(1)}</td><td>${esc(a.top8)}</td></tr>`).join('\n')}
</tbody></table>
${cta(`Build and test your ${fmt(f)} deck on the75`)}
</div>`;
  return shellPage(req, env, { title, desc, path, body, jsonld: crumbs([['the75', '/'], [`${fmt(f)} metagame`, path]]) });
}

async function archetypePage(req, env, id) {
  const [snap, links] = await Promise.all([snapshot(`arch:${id}`), cardLinks(req, env)]);
  const a = snap?.data;
  if (!a?.name) return notFound(req, env, 'Archetype not found');
  const F = fmt(a.format);
  const path = `/meta/archetype/${id}`;
  const core = (a.main || []).filter(c => !BASICS.has(c.card)).sort((x, y) => y.incl * y.avg - x.incl * x.avg).slice(0, 4).map(c => c.card);
  const when = monthYear(snap.updated_at);
  const title = `${a.name} ${F} decklist${when ? ` (${when})` : ''}: sideboard and meta share · the75`;
  const desc = `${a.name} is ${pct(a.share30)} of the ${F} metagame over the last 30 days, with ${a.count60} tournament results in 60 days.${core.length ? ` Core cards: ${core.join(', ')}.` : ''} Average list, sideboard and the winningest decklists.`;
  const decks = (a.decks || []).slice(0, 25);
  const body = `<div class="wrap page seo">
<p><a href="/meta?format=${esc(a.format)}">&larr; ${esc(F)} metagame</a></p>
<h1>${esc(a.name)}</h1>
<p>${esc(a.name)} is ${pct(a.share30)} of the ${esc(F)} metagame over the last 30 days, with ${esc(a.count60)} results in the last 60 days. Updated ${esc(longDate(snap.updated_at))}.</p>
<h2>Average main deck</h2>
${cardList((a.main || []).map(c => [Math.round(c.avg) || 1, c.card, c.incl < 1 ? `in ${Math.round(c.incl * 100)}% of lists` : '']), links)}
${(a.side || []).length ? `<h2>Sideboard</h2>\n${cardList(a.side.map(c => [Math.round(c.avg) || 1, c.card, c.incl < 1 ? `in ${Math.round(c.incl * 100)}% of lists` : '']), links)}` : ''}
${decks.length ? `<h2>Recent results</h2>\n<ul>${decks.map(d => `<li><a href="/lists/${enc(d.id)}">${esc([finishLabel(d.finish) || d.record, d.player].filter(Boolean).join(' · '))}</a> at ${esc(d.event)}, ${esc(day(d.date))} (${esc(SOURCE[d.source] || d.source)})</li>`).join('')}</ul>` : ''}
${(a.spicy || []).length ? `<h2>Spicy tech</h2>\n<ul>${a.spicy.slice(0, 10).map(s => `<li>${cardName(links, s.card)}, played by ${esc(s.player)} (${esc(finishLabel(s.finish) || 'finished')} at ${esc(s.event)})</li>`).join('')}</ul>` : ''}
${cta(`Copy this ${a.name} list to the75 and make it yours`)}
</div>`;
  return shellPage(req, env, { title, desc, path, body, jsonld: crumbs([['the75', '/'], [`${F} metagame`, `/meta?format=${a.format}`], [a.name, path]]) });
}

async function eventPage(req, env, id) {
  const ev = (await msGet(`events?id=eq.${enc(id)}&select=id,source,ext_id,status,format,name,kind,date,players,url,meta`))[0];
  if (!ev) return notFound(req, env, 'Event not found');
  if (ev.status === 'duplicate' && ev.ext_id) { // an empty MTGO row sharing a real event's number: send crawlers to the real one
    const real = (await msGet(`events?source=eq.${enc(ev.source)}&ext_id=eq.${enc(ev.ext_id)}&status=eq.done&select=id&limit=1`))[0];
    if (real) return Response.redirect(new URL(`/events/${enc(real.id)}`, req.url).toString(), 301);
    return notFound(req, env, 'Event not found');
  }
  const decks = await msGet(`decks?event_id=eq.${enc(id)}&select=id,player,finish,record,archetype_id,deck_name&order=finish.asc.nullslast,wins.desc.nullslast,id.asc&limit=1000`);
  const ids = [...new Set(decks.map(d => d.archetype_id).filter(n => Number.isInteger(n)))].slice(0, 300);
  const names = new Map(ids.length ? (await msGet(`archetypes?id=in.(${ids.join(',')})&select=id,name`)).map(a => [a.id, a.name]) : []);
  const arch = d => (d.archetype_id != null && names.get(d.archetype_id)) || d.deck_name || 'Unclassified';
  const F = fmt(ev.format);
  const path = `/events/${enc(ev.id)}`;
  const winner = decks.find(d => d.finish === 1);
  const cut = Number(ev.meta?.top_cut) >= 2 && Number(ev.meta?.top_cut) <= 64 ? Number(ev.meta.top_cut) : 8;
  const top8 = decks.filter(d => d.finish && d.finish <= cut);
  const title = `${ev.name} (${F}, ${day(ev.date)}) results and decklists · the75`;
  const desc = [`${F} ${ev.players ? `${ev.players}-player ` : ''}${SOURCE[ev.source] || ''} event on ${longDate(ev.date)}.`,
    winner ? `Won by ${winner.player} with ${arch(winner)}.` : '',
    top8.length > 1 ? `Top ${cut}: ${[...new Set(top8.map(arch))].join(', ')}.` : '',
    'Every decklist, standings and the field breakdown.'].filter(Boolean).join(' ');
  const shown = decks.slice(0, 64);
  const body = `<div class="wrap page seo">
<p><a href="/events?format=${esc(ev.format)}">&larr; ${esc(F)} tournaments</a></p>
<h1>${esc(ev.name)}</h1>
<p>${esc(F)} · ${esc(longDate(ev.date))}${ev.players ? ` · ${esc(ev.players)} players` : ''} · ${esc(SOURCE[ev.source] || ev.source)}</p>
${shown.length ? `<h2>Standings and decklists</h2>\n<ol>${shown.map(d => `<li><a href="/lists/${enc(d.id)}">${esc(d.player)}</a>: ${d.archetype_id != null && names.get(d.archetype_id) ? `<a href="/meta/archetype/${d.archetype_id}">${esc(arch(d))}</a>` : esc(arch(d))}${d.record ? ` (${esc(d.record)})` : ''}</li>`).join('')}</ol>` : ''}
${cta('Import any of these lists into the75 in one click')}
</div>`;
  return shellPage(req, env, { title, desc, path, body, jsonld: crumbs([['the75', '/'], [`${F} tournaments`, `/events?format=${ev.format}`], [ev.name, path]]) });
}

async function listPage(req, env, id) {
  const d = (await msGet(`decks?id=eq.${enc(id)}&select=id,event_id,source,format,date,player,deck_name,main,side,finish,record,archetype_id`))[0];
  if (!d) return notFound(req, env, 'List not found');
  const [ev, a, links] = await Promise.all([
    msGet(`events?id=eq.${enc(d.event_id)}&select=id,name,date,players`).then(r => r[0]).catch(() => null),
    d.archetype_id != null ? msGet(`archetypes?id=eq.${d.archetype_id}&select=id,name`).then(r => r[0]).catch(() => null) : null,
    cardLinks(req, env),
  ]);
  const name = a?.name || d.deck_name || 'Decklist';
  const F = fmt(d.format);
  const path = `/lists/${enc(d.id)}`;
  const result = finishLabel(d.finish) || d.record;
  const sorted = o => Object.entries(o || {}).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  const main = sorted(d.main), side = sorted(d.side);
  const key = main.filter(([c]) => !BASICS.has(c)).slice(0, 5).map(([c]) => c);
  const title = `${d.player}'s ${name}${result ? ` (${result})` : ''}${ev ? ` · ${ev.name}` : ''} · ${F} decklist · the75`;
  const desc = `${F} ${name} decklist piloted by ${d.player}${result ? ` to ${result}` : ''}${ev ? ` at ${ev.name}` : ''} on ${longDate(d.date)}.${key.length ? ` Plays ${key.join(', ')}.` : ''} Main deck and sideboard.`;
  const body = `<div class="wrap page seo">
${ev ? `<p><a href="/events/${enc(ev.id)}">&larr; ${esc(ev.name)}</a></p>` : ''}
<h1>${esc(name)} by ${esc(d.player)}</h1>
<p>${esc(F)}${a ? ` · <a href="/meta/archetype/${a.id}">${esc(a.name)}</a>` : ''} · ${esc(longDate(d.date))}${result ? ` · ${esc(result)}` : ''}</p>
<h2>Main deck (${main.reduce((s, [, n]) => s + n, 0)})</h2>
${cardList(main.map(([c, n]) => [n, c]), links)}
${side.length ? `<h2>Sideboard (${side.reduce((s, [, n]) => s + n, 0)})</h2>\n${cardList(side.map(([c, n]) => [n, c]), links)}` : ''}
${cta('Copy this list to the75: price it, tune the mana and print a registration sheet')}
</div>`;
  return shellPage(req, env, { title, desc, path, body, jsonld: crumbs([['the75', '/'], ...(ev ? [[ev.name, `/events/${enc(ev.id)}`]] : []), [`${d.player}'s ${name}`, path]]) });
}

// Card pages read the per-card files scripts/seo-cards.mjs writes at build time (served from this deploy's assets), so
// they cost one small file read and no outside call. Each file holds about 1/256 of the cards; kept per instance.
const FORMAT_ORDER = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern', 'cedh']; // the legality string's order
const LEGAL = { l: 'Legal', b: 'Banned', r: 'Restricted', n: 'Not legal' };
const seoShards = new Map();
async function cardSeo(req, env, id) {
  const k = id.slice(0, 2);
  if (!seoShards.has(k)) {
    const p = (async () => {
      const r = await env.ASSETS.fetch(new Request(new URL(`/data/seo/${k}.json`, req.url)));
      if (!r.ok || !(r.headers.get('Content-Type') || '').includes('json')) throw new Error(`no card file ${k} (${r.status})`);
      return r.json();
    })();
    seoShards.set(k, p);
    p.catch(() => seoShards.delete(k));
  }
  return (await seoShards.get(k))[id] || null;
}

async function cardPage(req, env, id) {
  const c = await cardSeo(req, env, id);
  if (!c) return notFound(req, env, 'Card not found');
  const path = `/cards/${id}`;
  const legal = FORMAT_ORDER.map((f, i) => [f, c.l?.[i] || 'n']);
  const legalIn = legal.filter(([, v]) => v === 'l' || v === 'r').map(([f]) => fmt(f));
  const use = c.use || [];
  const price = c.u != null ? `$${c.u.toFixed(2)}` : '';
  const title = `${c.n} (MTG): price, legality and the decks that play it · the75`;
  const desc = [`${c.n}${c.m ? ` ${c.m}` : ''}, ${c.t}.`,
    legalIn.length ? `Legal in ${legalIn.join(', ')}.` : 'Not legal in any constructed format the75 covers.',
    price ? `From ${price}.` : '',
    use.length ? `Played in ${use.slice(0, 3).map(u => `${u.n} (${fmt(u.f)})`).join(', ')}.` : ''].filter(Boolean).join(' ');
  const image = /^[0-9a-f]{8}-/.test(c.d || '') ? `https://cards.scryfall.io/normal/front/${c.d[0]}/${c.d[1]}/${c.d}.jpg` : undefined;
  const body = `<div class="wrap page seo">
<p><a href="/cards">&larr; Card search</a></p>
<h1>${esc(c.n)}</h1>
<p>${c.m ? `${esc(c.m)} · ` : ''}${esc(c.t)}${price ? ` · from ${esc(price)}` : ''}</p>
${c.x ? c.x.split('\n').map(l => `<p>${esc(l)}</p>`).join('\n') : ''}
<h2>Format legality</h2>
<ul>${legal.map(([f, v]) => `<li>${esc(fmt(f))}: ${LEGAL[v] || LEGAL.n}</li>`).join('')}</ul>
${use.length ? `<h2>Tournament decks playing ${esc(c.n)}</h2>
<ul>${use.map(u => `<li><a href="/meta/archetype/${u.a}">${esc(u.n)}</a> (${esc(fmt(u.f))}, ${pct(u.s)} of the meta): ${u.v} ${u.b === 'side' ? 'in the sideboard' : 'in the main deck'} of ${Math.round(u.i * 100)}% of lists</li>`).join('')}</ul>` : ''}
${cta(`Add ${c.n} to a deck on the75`)}
</div>`;
  // A card no tournament deck plays is only its rules text, which Scryfall and Gatherer already have: kept out of the index.
  return shellPage(req, env, { title, desc, image, path, body, robots: use.length ? undefined : 'noindex, follow', cache: 'public, max-age=3600', jsonld: crumbs([['the75', '/'], ['Cards', '/cards'], [c.n, path]]) });
}

// Tool and hub pages: a real title, description and a short crawlable intro that links into the data pages.
const STATIC = {
  '/cards': ['Magic card search · the75', 'Search every Magic: The Gathering card and printing, with prices, format legality and the tournament decks that play it.'],
  '/tools/top8': ['Top 8 draw calculator · the75', 'Can you draw into Top 8? Enter the standings and see who is safe to intentionally draw in the last round of Swiss.'],
  '/tools/events': ['Magic event locator: RCQs and Store Championships near you · the75', 'Find Magic: The Gathering RCQs, Store Championships and other tournaments within 25, 50 or 100 miles of you.'],
  '/tools/ocelot': ['Ocelot Pride calculator · the75', 'How many tokens you have after your end step with Ocelot Pride: a calculator for Magic: The Gathering.'],
  '/tools/guess': ['Guess the deck: what is my opponent playing? · the75', 'Type the cards your opponent has shown and see which tournament archetypes fit, and what else to expect from them.'],
  '/tools/rounds': ['Swiss rounds and Top 8 cut table · the75', 'How many Swiss rounds a Magic tournament runs for any number of players, and the record you need to make the cut.'],
  '/tools/life': ['Magic life counter · the75', 'A free life counter for Magic: The Gathering with poison, energy, a storm count and a game history, right in your browser.'],
};
const metaLinks = `<p>Metagame: ${META_FORMATS.map(f => `<a href="/meta?format=${f}">${fmt(f)}</a>`).join(' · ')}</p>`;
// The Magic Tournament Rules' recommended Swiss rounds (same bands as src/lib/swisscut.ts ROUND_BANDS).
const ROUND_BANDS = [[2, 2, 1], [3, 4, 2], [5, 8, 3], [9, 16, 4], [17, 32, 5], [33, 64, 6], [65, 128, 7], [129, 226, 8], [227, 409, 9], [410, null, 10]];
const MORE = {
  '/tools/rounds': `<h2>How many Swiss rounds for my tournament?</h2>
<p>The Magic Tournament Rules recommend this many Swiss rounds for each player count. The calculator also shows which records make a Top 4, 8, 16, 32 or 64 cut.</p>
<table><thead><tr><th>Players</th><th>Swiss rounds</th></tr></thead><tbody>
${ROUND_BANDS.map(([a, b, r]) => `<tr><td>${b == null ? `${a}+` : a === b ? a : `${a}–${b}`}</td><td>${r}</td></tr>`).join('\n')}
</tbody></table>
<p>Playing today? The <a href="/tools/top8">Top 8 draw calculator</a> reads your event's standings and tells you who can safely draw.</p>`,
  '/tools/top8': `<h2>Can I draw into Top 8?</h2>
<p>Add the standings from screenshots of MTG Companion or paste them as text, pick yourself, and see whether an intentional draw in the last round of Swiss gets you into the top cut.</p>
<p>Planning an event? See <a href="/tools/rounds">how many Swiss rounds it runs and the records that make the cut</a>.</p>`,
  '/tools/events': `<p>Enter a ZIP code or city to see RCQs and Store Championships near you, from the Wizards Store &amp; Event Locator. Stores list their own events, so check the store's page for start time, entry fee and registration before you go.</p>`,
};
const staticPage = (req, env, p) => {
  const [title, desc] = STATIC[p];
  const body = `<div class="wrap page seo"><h1>${esc(title.replace(/ · the75$/, ''))}</h1><p>${esc(desc)}</p>${MORE[p] || ''}${metaLinks}</div>`;
  return shellPage(req, env, { title, desc, path: p, body, cache: 'public, max-age=3600', jsonld: crumbs([['the75', '/'], [title.replace(/ · the75$/, ''), p]]) });
};

/** The top archetypes per format from the meta snapshots; a format MetaScout can't answer for is left out. */
async function topDecks(n) {
  const snaps = await Promise.all(META_FORMATS.map(f => snapshot(`meta:${f}`).catch(() => null)));
  return META_FORMATS.map((f, i) => [f, (snaps[i]?.data?.windows?.['30']?.all?.archetypes || []).slice(0, n)]).filter(([, a]) => a.length);
}

/**
 * The home page. `reports` is listReports() output and `decks` the newest public, complete decks ({ id, name, format,
 * username }), both read by worker/index.js since they live in D1.
 */
export async function homePage(req, env, { reports = [], decks = [] } = {}) {
  const top = await topDecks(5).catch(() => []);
  const title = 'the75 · MTG deck builder for Modern, Pioneer, Standard and more';
  const desc = 'A free Magic: The Gathering deck builder for 60-card formats with sideboards, and cEDH. Every printing, format legality, TCGplayer prices, deck import from Moxfield and MTGGoldfish, DCI registration sheets, and MTGO and paper tournament results.';
  const body = `<div class="wrap page seo">
<h1>the75: a Magic deck builder for 60-card formats</h1>
<p>Build, price and share Standard, Pioneer, Modern, Legacy, Vintage, Pauper and Premodern decks with a 15-card sideboard. 60 main, 15 side, 0 excuses.</p>
<ul>
<li>Every printing with its own art, format legality and TCGplayer prices.</li>
<li><a href="/import">Move your decks over</a> from Moxfield, Archidekt, MTGGoldfish, TappedOut and more in one go.</li>
<li>Print a filled-in DCI deck registration sheet and text-only proxies.</li>
<li>Sideboard guides, a match log and mana base analysis for every deck.</li>
<li>The <a href="/meta">metagame</a>, <a href="/events">tournament results</a> and <a href="/reports">weekly meta reports</a> from MTGO and paper events.</li>
</ul>
${top.map(([f, rows]) => `<h2>Top ${esc(fmt(f))} decks</h2>
<ol>${rows.map(a => `<li>${a.id != null ? `<a href="/meta/archetype/${a.id}">${esc(a.name)}</a>` : esc(a.name)} (${pct(a.share)})</li>`).join('')}</ol>
<p><a href="/meta?format=${f}">Full ${esc(fmt(f))} metagame</a></p>`).join('\n')}
${reports.length ? `<h2>This week's meta reports</h2>\n<ul>${reports.slice(0, 6).map(r => `<li><a href="/reports/${esc(r.format)}/${esc(r.week)}">${esc(r.title)}</a></li>`).join('')}</ul>` : ''}
${decks.length ? `<h2>New decks</h2>\n<ul>${decks.map(d => `<li><a href="/decks/${esc(d.id)}">${esc(d.name)}</a>: ${esc(fmt(d.format))} by ${esc(d.username)}</li>`).join('')}</ul>\n<p><a href="/decks">Browse all decks</a></p>` : ''}
<p><a href="/cards">Card search</a> · <a href="/formats">Formats and ban lists</a> · <a href="/previews">Set previews</a> · <a href="/tools/events">Event locator</a> · <a href="/tools/top8">Top 8 calculator</a></p>
${cta('Build your first deck on the75')}
</div>`;
  const jsonld = [
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'the75', alternateName: ['the75.gg', 'the75 MTG'], url: SITE + '/' },
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'the75', url: SITE + '/', logo: SITE + '/brand/icon-512.png', slogan: '60 main · 15 side · 0 excuses', sameAs: ['https://x.com/the75gg'] },
    { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'the75', url: SITE + '/', applicationCategory: 'GameApplication', operatingSystem: 'Any', description: desc, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } },
  ];
  return shellPage(req, env, { title, desc, path: '/', body, jsonld });
}

/** /decks: the newest public, complete decks (read from D1 by worker/index.js). */
export async function decksHub(req, env, decks = []) {
  const title = 'Magic: The Gathering decks · the75';
  const desc = 'Browse Standard, Pioneer, Modern, Legacy, Vintage, Pauper and Premodern decks built on the75, with prices, legality and exact printings.';
  const body = `<div class="wrap page seo"><h1>Magic decks</h1><p>${esc(desc)}</p>
${decks.length ? `<ul>${decks.map(d => `<li><a href="/decks/${esc(d.id)}">${esc(d.name)}</a>: ${esc(fmt(d.format))} by <a href="/users/${enc(d.username)}">${esc(d.username)}</a></li>`).join('')}</ul>` : ''}
<p>Looking for tournament lists? ${META_FORMATS.map(f => `<a href="/meta?format=${f}">${fmt(f)} metagame</a>`).join(' · ')}</p>
${cta('Build a deck on the75')}</div>`;
  return shellPage(req, env, { title, desc, path: '/decks', body, jsonld: crumbs([['the75', '/'], ['Decks', '/decks']]) });
}

async function eventsHub(req, env) {
  const rows = await msGet(`events?format=in.(${META_FORMATS.join(',')})&status=eq.done&kind=neq.league&select=id,name,format,date,players,source&order=date.desc,id.asc&limit=60`);
  const title = 'Magic tournament results and decklists · the75';
  const desc = 'Recent MTGO Challenges, RCQs, Regional Championships and Pro Tours, with every decklist, standings and the field breakdown.';
  const body = `<div class="wrap page seo"><h1>Magic tournament results</h1><p>${esc(desc)}</p>
<ul>${rows.map(e => `<li><a href="/events/${enc(e.id)}">${esc(e.name)}</a>: ${esc(fmt(e.format))}, ${esc(longDate(e.date))}${e.players ? `, ${esc(e.players)} players` : ''} (${esc(SOURCE[e.source] || e.source)})</li>`).join('')}</ul>
${metaLinks}</div>`;
  return shellPage(req, env, { title, desc, path: '/events', body, jsonld: crumbs([['the75', '/'], ['Tournaments', '/events']]) });
}

const FORMAT_ABOUT = {
  standard: 'The most recent sets, rotating once a year.', pioneer: 'Every set from Return to Theros on, minus a banned list.',
  modern: 'Every set from Eighth Edition on, minus a banned list.', legacy: 'Every card ever printed, minus a banned list.',
  vintage: 'Every card ever printed. The most powerful cards are restricted to one copy instead of banned.',
  pauper: 'Only cards printed at common.', premodern: 'Fourth Edition through Scourge (1995–2003), with a community banned list.',
  cedh: 'Competitive Commander: 100-card singleton decks led by a commander, with the official Commander banned list.',
};
async function formatsPage(req, env) {
  const r = await env.ASSETS.fetch(new Request(new URL('/data/seo/formats.json', req.url)));
  const lists = r.ok && (r.headers.get('Content-Type') || '').includes('json') ? await r.json() : {};
  const title = 'Magic formats and ban lists · the75';
  const desc = 'The current banned and restricted lists for Standard, Pioneer, Modern, Legacy, Vintage, Pauper and Premodern.';
  const names = xs => xs.map(n => esc(n)).join(', ');
  const body = `<div class="wrap page seo"><h1>Magic formats and ban lists</h1><p>${esc(desc)}</p>
${FORMAT_ORDER.map(f => { const l = lists[f] || {}; return `<h2>${esc(fmt(f))}</h2><p>${esc(FORMAT_ABOUT[f])}</p>
${l.banned?.length ? `<p><b>Banned (${l.banned.length}):</b> ${names(l.banned)}</p>` : ''}${l.restricted?.length ? `<p><b>Restricted (${l.restricted.length}):</b> ${names(l.restricted)}</p>` : ''}${META_FORMATS.includes(f) ? `<p><a href="/meta?format=${f}">${esc(fmt(f))} metagame</a></p>` : ''}`; }).join('\n')}
</div>`;
  return shellPage(req, env, { title, desc, path: '/formats', body, cache: 'public, max-age=3600', jsonld: crumbs([['the75', '/'], ['Formats', '/formats']]) });
}

/** The crawlable page for this URL, or null when the Worker has nothing to add (the static asset is served as is). */
export async function seoPage(req, env, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  let m;
  try {
    if (p === '/meta') return await metaPage(req, env, url);
    if ((m = p.match(/^\/meta\/archetype\/(\d{1,9})$/))) return await archetypePage(req, env, +m[1]);
    if (p === '/events') return await eventsHub(req, env);
    if ((m = p.match(/^\/events\/([^/]{1,200})$/))) return await eventPage(req, env, decodeURIComponent(m[1]));
    if ((m = p.match(/^\/lists\/([^/]{1,200})$/))) return await listPage(req, env, decodeURIComponent(m[1]));
    if ((m = p.match(/^\/cards\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/))) return await cardPage(req, env, m[1]);
    if (p === '/formats') return await formatsPage(req, env);
    if (STATIC[p]) return await staticPage(req, env, p);
  } catch (e) {
    // MetaScout down or a bad id: the plain app page still works, it just isn't pre-rendered.
    console.error(e);
  }
  return null;
}

/* ---------------- sitemaps ---------------- */

const urlset = urls => new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([p, mod]) => `<url><loc>${esc(SITE + p)}</loc>${mod ? `<lastmod>${esc(day(mod))}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`,
  { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });

/** Format meta pages and every archetype with at least two results in the last 60 days. */
export async function metaSitemap() {
  const snaps = await msGet(`snapshots?key=like.arch:*&select=key,updated_at,n:data->count60&limit=5000`, 3600);
  return urlset([
    ...META_FORMATS.map(f => [`/meta?format=${f}`]),
    ...snaps.filter(s => +s.n >= 2).map(s => [`/meta/archetype/${s.key.slice(5)}`, s.updated_at]),
  ]);
}

/** Finished events from the last 120 days, and the Top 8 lists from the last 60. */
export async function eventsSitemap() {
  const since = d => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
  const fmts = `format=in.(${META_FORMATS.join(',')})`;
  const pages = async (q, max) => {
    const out = [];
    for (let page = 0; page < max; page++) {
      const rows = await msGet(`${q}&limit=1000&offset=${page * 1000}`, 3600);
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  };
  const [events, lists] = await Promise.all([
    pages(`events?${fmts}&status=eq.done&kind=neq.league&date=gte.${since(120)}&select=id,date&order=date.desc,id.asc`, 10),
    pages(`decks?${fmts}&finish=lte.8&date=gte.${since(60)}&select=id,date&order=date.desc,id.asc`, 10),
  ]);
  return urlset([...events.map(e => [`/events/${enc(e.id)}`, e.date]), ...lists.map(d => [`/lists/${enc(d.id)}`, d.date])]);
}
