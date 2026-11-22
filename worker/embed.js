// Embeds for other sites: /embed/decks/<id> (a public deck's list) and /embed/meta/<format> (the top decks this
// month). Small standalone pages, no app and no scripts, meant for an <iframe>; every link opens the75 in a new tab
// and is tagged utm_source=embed so the traffic can be counted. ?theme=light for light pages.
import { META_FORMATS, SITE, esc, msGet } from './seo.js';
import { archetypePath } from '../src/lib/slug.js';

const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern', cedh: 'cEDH' };
const enc = encodeURIComponent;
const pct = x => `${(x * 100).toFixed(1)}%`;
const tag = (path, what) => `${SITE}${path}${path.includes('?') ? '&' : '?'}utm_source=embed&utm_medium=iframe&utm_campaign=${what}`;
const THEMES = {
  dark: '--bg:#121318;--panel:#1c1f26;--line:#3a404c;--text:#f2efe8;--muted:#a9a79f;--accent:#3dd6b5;--bar:rgba(61,214,181,.22)',
  light: '--bg:#fbfaf7;--panel:#f2efe8;--line:#cfc9bc;--text:#121318;--muted:#5e5c56;--accent:#09705c;--bar:rgba(9,112,92,.15)',
};

function page(title, body, theme) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="robots" content="noindex">
<style>:root{${THEMES[theme] || THEMES.dark}}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.e{padding:14px 16px}h1{font-size:17px;margin:0 0 2px}.sub{color:var(--muted);font-size:12.5px;margin:0 0 10px}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.cols{columns:2 180px;column-gap:18px}ul{list-style:none;margin:0 0 10px;padding:0}li{padding:1px 0;break-inside:avoid}.q{display:inline-block;min-width:1.6em;color:var(--muted);font-variant-numeric:tabular-nums}
h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:10px 0 4px}.row{position:relative;display:flex;justify-content:space-between;gap:10px;padding:5px 8px;margin:3px 0;background:var(--panel);border-radius:6px;overflow:hidden}
.row i{position:absolute;inset:0 auto 0 0;background:var(--bar)}.row span{position:relative}.foot{display:flex;justify-content:space-between;gap:8px;border-top:1px solid var(--line);margin-top:10px;padding-top:8px;font-size:12.5px}
.mark{font:800 13px ui-monospace,monospace}.mark b{color:var(--accent)}</style></head><body><div class="e">${body}</div></body></html>`;
  return new Response(html, { headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600',
    // Made to be framed by any site, so no X-Frame-Options and frame-ancestors *. No scripts at all.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors *; base-uri 'none'; form-action 'none'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  } });
}
const mark = '<span class="mark"><b>[</b>the75<b>]</b></span>';
const missing = theme => { const r = page('Not found', `<p class="sub">This deck is private or no longer exists.</p><div class="foot">${mark}<a href="${tag('/', 'missing')}" target="_blank" rel="noopener">the75.gg</a></div>`, theme); return new Response(r.body, { status: 404, headers: r.headers }); };

async function deckEmbed(env, id, theme) {
  const d = await env.DB.prepare('SELECT d.id, d.name, d.format, d.cards, d.card_count, d.side_count, d.price, u.username FROM decks d JOIN users u ON u.id = d.owner WHERE d.id = ? AND d.is_public = 1').bind(id).first();
  if (!d) return missing(theme);
  let cards = [];
  try { cards = JSON.parse(d.cards || '[]'); } catch {}
  const board = b => {
    const by = new Map();
    for (const c of cards) if (c.b === b && c.n) by.set(c.n, (by.get(c.n) || 0) + (c.q || 0));
    return [...by].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  };
  const list = rows => `<ul>${rows.map(([n, q]) => `<li><span class="q">${q}</span> ${esc(n)}</li>`).join('')}</ul>`;
  const main = board('main'), side = board('side'), cmdr = board('cmdr');
  const link = tag(`/decks/${enc(d.id)}`, 'deck');
  const body = `<h1><a href="${link}" target="_blank" rel="noopener">${esc(d.name)}</a></h1>
<p class="sub">${esc(LABEL[d.format] || d.format)} · by ${esc(d.username)} · ${cmdr.length ? `${d.card_count} cards` : `${d.card_count} main`}${d.side_count ? ` · ${d.side_count} side` : ''}${d.price ? ` · $${Number(d.price).toFixed(2)}` : ''}</p>
${cmdr.length ? `<h2>Commander${cmdr.length > 1 ? 's' : ''}</h2><div class="cols">${list(cmdr)}</div>` : ''}<h2>${cmdr.length ? 'Deck' : 'Main deck'}</h2><div class="cols">${list(main)}</div>
${side.length ? `<h2>Sideboard</h2><div class="cols">${list(side)}</div>` : ''}
<div class="foot">${mark}<a href="${link}" target="_blank" rel="noopener">Price, test and copy this deck on the75 &rarr;</a></div>`;
  return page(`${d.name} on the75`, body, theme);
}

async function metaEmbed(format, theme) {
  const snap = (await msGet(`snapshots?key=eq.${enc(`meta:${format}`)}&select=data,updated_at`))[0];
  const w = snap?.data?.windows?.['30']?.all;
  if (!w) return missing(theme);
  const rows = (w.archetypes || []).slice(0, 10);
  const max = Math.max(0.0001, ...rows.map(a => a.share));
  const body = `<h1><a href="${tag(`/meta?format=${format}`, 'meta')}" target="_blank" rel="noopener">${esc(LABEL[format])} metagame</a></h1>
<p class="sub">Last 30 days · ${w.decks.toLocaleString('en-US')} decks from MTGO and paper events</p>
${rows.map((a, i) => `<div class="row"><i style="width:${Math.max(2, (a.share / max) * 100).toFixed(1)}%"></i><span>${i + 1}. ${a.id != null ? `<a href="${tag(archetypePath(a.id, a.name, format), 'meta')}" target="_blank" rel="noopener">${esc(a.name)}</a>` : esc(a.name)}</span><span>${pct(a.share)}</span></div>`).join('')}
<div class="foot">${mark}<a href="${tag(`/reports/${format}/latest`, 'meta')}" target="_blank" rel="noopener">This week's ${esc(LABEL[format])} report &rarr;</a></div>`;
  return page(`${LABEL[format]} metagame on the75`, body, theme);
}

/** /embed/... pages; null for anything else. */
export async function embedRoute(req, env, url) {
  const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
  let m;
  if ((m = url.pathname.match(/^\/embed\/decks\/([A-Za-z0-9]{6,16})\/?$/))) return deckEmbed(env, m[1], theme);
  if ((m = url.pathname.match(/^\/embed\/meta\/([a-z]+)\/?$/)) && META_FORMATS.includes(m[1])) return metaEmbed(m[1], theme);
  return null;
}
