// Pulling decks from other deck builders so people can move their collection of lists to the75.
// Each site's deck becomes a plain text list ("4 Name (SET) 123 *F*" under Deck / Sideboard / Considering /
// Commander headings) that the site's own list parser turns into deck entries, so printings and foils carry over.
//
// Only fixed hosts are ever requested: links are parsed into a site and an id, and the request URL is built
// from those, never from the link itself.

const UA = 'the75 deck importer (+https://github.com/h4v0k/the75)';
const MAX_BYTES = 3_000_000;

export class ImportError extends Error {
  /** code: bad_link | not_found | blocked | needs_export | failed */
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

export const SITES = {
  moxfield: 'Moxfield', archidekt: 'Archidekt', mtggoldfish: 'MTGGoldfish', tappedout: 'TappedOut', scryfall: 'Scryfall', tcgplayer: 'TCGplayer', youtube: 'YouTube',
};

/** A deck link to { site, id }, or null when it isn't a deck page on a site we read. */
export function parseLink(raw) {
  let u;
  try { u = new URL(String(raw || '').trim().replace(/^(?!https?:\/\/)/i, 'https://')); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, ''), path = u.pathname;
  let m;
  if (host === 'moxfield.com' && (m = path.match(/^\/decks\/([A-Za-z0-9_-]{4,40})\/?$/))) return { site: 'moxfield', id: m[1] };
  if (host === 'archidekt.com' && (m = path.match(/^\/(?:api\/)?decks\/(\d{1,12})(?:\/|$)/))) return { site: 'archidekt', id: m[1] };
  if (host === 'mtggoldfish.com' && (m = path.match(/^\/deck\/(?:download\/)?(\d{1,12})(?:\/|$)/))) return { site: 'mtggoldfish', id: m[1] };
  // Archetype pages show one featured list; the Worker finds that list's deck on the page.
  if (host === 'mtggoldfish.com' && (m = path.match(/^\/archetype\/([a-z0-9-]{1,120})\/?$/i))) return { site: 'mtggoldfish', archetype: m[1].toLowerCase() };
  if (host === 'tappedout.net' && (m = path.match(/^\/mtg-decks\/([A-Za-z0-9_-]{1,120})\/?$/))) return { site: 'tappedout', id: m[1] };
  if (host === 'scryfall.com' && (m = path.match(/^\/@[A-Za-z0-9_-]+\/decks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i))) return { site: 'scryfall', id: m[1].toLowerCase() };
  if ((host === 'tcgplayer.com' || host === 'infinite.tcgplayer.com') && (m = path.match(/\/magic-the-gathering\/deck\/[^/]+\/(\d{1,12})\/?$/))) return { site: 'tcgplayer', id: m[1] };
  // YouTube videos: the decklist comes from the description (a deck link in it, or the list itself).
  const vid = /^[A-Za-z0-9_-]{11}$/;
  if (host === 'youtu.be' && vid.test(path.slice(1).split('/')[0])) return { site: 'youtube', id: path.slice(1).split('/')[0] };
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    const v = u.searchParams.get('v');
    if (path === '/watch' && v && vid.test(v)) return { site: 'youtube', id: v };
    if ((m = path.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/))) return { site: 'youtube', id: m[1] };
  }
  return null;
}

export const deckUrl = (site, id) => ({
  moxfield: `https://moxfield.com/decks/${id}`, archidekt: `https://archidekt.com/decks/${id}`, mtggoldfish: `https://www.mtggoldfish.com/deck/${id}`,
  tappedout: `https://tappedout.net/mtg-decks/${id}/`, scryfall: `https://scryfall.com/decks/${id}`, tcgplayer: `https://infinite.tcgplayer.com/magic-the-gathering/deck/x/${id}`,
  youtube: `https://www.youtube.com/watch?v=${id}`,
})[site];

const bare = h => h.replace(/^www\./i, '').toLowerCase();
const sameSite = (a, b) => bare(a) === bare(b);

async function get(url, { type = 'json', headers = {}, site } = {}) {
  let res;
  try {
    // Redirects are followed by hand and only within the original host (or its www. twin), so a compromised or open-redirecting
    // site can't point the Worker at some other server.
    const host = new URL(url).host;
    for (let hops = 0; ; hops++) {
      res = await fetch(url, { headers: { 'User-Agent': UA, Accept: type === 'json' ? 'application/json' : 'text/plain, text/html, */*', ...headers }, redirect: 'manual', signal: AbortSignal.timeout(12000) });
      if (res.status < 300 || res.status >= 400 || !res.headers.get('Location')) break;
      const next = new URL(res.headers.get('Location'), url);
      if (hops >= 3 || next.protocol !== 'https:' || !sameSite(next.host, host)) throw new ImportError('failed', `${SITES[site]} sent us somewhere unexpected, so the deck wasn’t imported.`, 502);
      url = next.href;
    }
  }
  catch (e) { if (e instanceof ImportError) throw e; throw new ImportError('failed', `${SITES[site]} didn’t answer. Try again in a minute.`, 502); }
  if (res.status === 404 || res.status === 410) throw new ImportError('not_found', `${SITES[site]} says that deck doesn’t exist or isn’t public.`, 404);
  if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 503) throw new ImportError('blocked', `${SITES[site]} didn’t let the75 read that deck. Export it from ${SITES[site]} and drop the file here instead.`, 502);
  if (!res.ok) throw new ImportError('failed', `${SITES[site]} returned an error (${res.status}).`, 502);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new ImportError('failed', 'That deck is too big to import.', 413);
  if (type !== 'json') {
    // A challenge page instead of the file means a bot wall.
    if (type === 'text' && /<html|<!doctype/i.test(text.slice(0, 400))) throw new ImportError('blocked', `${SITES[site]} didn’t let the75 read that deck. Export it from ${SITES[site]} and drop the file here instead.`, 502);
    return text;
  }
  try { return JSON.parse(text); } catch { throw new ImportError('blocked', `${SITES[site]} didn’t send the deck. Export it from ${SITES[site]} and drop the file here instead.`, 502); }
}

const clean = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const line = (q, name, set, num, finish) => {
  q = Math.floor(Number(q) || 0); name = clean(name);
  if (q < 1 || !name) return '';
  let s = `${q} ${name}`;
  if (set) s += ` (${clean(set).toUpperCase()})${num ? ' ' + clean(num) : ''}`;
  if (finish === 'f' || finish === 'e') s += ` *${finish.toUpperCase()}*`;
  return s;
};
const finishOf = v => { const s = String(v || '').toLowerCase(); return s.includes('etch') ? 'e' : s === 'foil' || s === 'true' || s.includes('foil') && !s.includes('non') ? 'f' : ''; };
function sections(groups) {
  const out = [];
  // Companions go under their own heading, which the list parser files with the sideboard.
  for (const [head, rows] of [['Commander', groups.commander], ['Companion', groups.companion], ['Deck', groups.main], ['Sideboard', groups.side], ['Considering', groups.maybe]]) {
    const ls = (rows || []).filter(Boolean);
    if (ls.length) out.push(head + '\n' + ls.join('\n'));
  }
  return out.join('\n\n') + '\n';
}
const stripHtml = s => clean(String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')).slice(0, 500);

/* ---------------- one deck per site ---------------- */

function moxfieldUA(env) {
  const ua = env?.MOXFIELD_USER_AGENT;
  if (!ua) throw new ImportError('needs_export', 'Moxfield doesn’t let other sites pull decks yet. In Moxfield, open the deck, choose More → Export, download it, and drop the file here.', 400);
  return ua;
}
/** Moxfield's v3 deck (boards → { cards: { key: {...} } }) or the older v2 shape (mainboard: { name: {...} }). */
export function moxfieldToText(d) {
  const board = k => {
    const b = d.boards?.[k]?.cards || d[k] || {};
    return Object.entries(b).map(([key, e]) => line(e.quantity, e.card?.name || key, e.card?.set, e.card?.cn, finishOf(e.finish || (e.isFoil ? 'foil' : ''))));
  };
  return sections({ commander: board('commanders'), companion: board('companions'), main: board('mainboard'), side: board('sideboard'), maybe: board('maybeboard') });
}
async function moxfield(id, env) {
  const d = await get(`https://api2.moxfield.com/v3/decks/all/${id}`, { site: 'moxfield', headers: { 'User-Agent': moxfieldUA(env) } });
  return { name: d.name, format: d.format, description: stripHtml(d.description), text: moxfieldToText(d) };
}

const ARCHIDEKT_FORMATS = { 1: 'standard', 2: 'modern', 3: 'commander', 4: 'legacy', 5: 'vintage', 6: 'pauper' };
export function archidektToText(d) {
  const inDeck = new Map((d.categories || []).map(c => [c.name, c.includedInDeck !== false]));
  const g = { commander: [], companion: [], main: [], side: [], maybe: [] };
  for (const e of d.cards || []) {
    const cats = (e.categories || []).map(String), lc = cats.map(c => c.toLowerCase());
    const c = e.card || {};
    const l = line(e.quantity, c.oracleCard?.name || c.name, c.edition?.editioncode, c.collectorNumber, finishOf(e.modifier));
    if (lc.includes('commander')) g.commander.push(l);
    else if (lc.includes('companion')) g.companion.push(l);
    else if (lc.includes('sideboard')) g.side.push(l);
    else if (lc.includes('maybeboard') || lc.includes('considering') || (cats.length && cats.every(x => inDeck.get(x) === false))) g.maybe.push(l);
    else g.main.push(l);
  }
  return sections(g);
}
async function archidekt(id) {
  const d = await get(`https://archidekt.com/api/decks/${id}/`, { site: 'archidekt' });
  return { name: d.name, format: ARCHIDEKT_FORMATS[d.deckFormat] || '', description: stripHtml(typeof d.description === 'string' && !d.description.startsWith('{') ? d.description : ''), text: archidektToText(d) };
}

async function mtggoldfish(id) {
  // The deck page gives the name and format; the download is the list itself (MTGO style, sideboard after a blank line).
  const page = await get(`https://www.mtggoldfish.com/deck/${id}`, { site: 'mtggoldfish', type: 'html' }).catch(e => { if (e.code === 'not_found') throw e; return ''; });
  const text = await get(`https://www.mtggoldfish.com/deck/download/${id}`, { site: 'mtggoldfish', type: 'text' });
  const title = page.match(/<h1[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || page.match(/<title>([^<]*)<\/title>/i)?.[1] || '';
  const name = stripHtml(title.replace(/<span[\s\S]*$/i, '')).replace(/\s*(Deck for Magic.*|by\s+\S+.*|[•|-]\s*MTGGoldfish.*)$/i, '').trim();
  const format = stripHtml(page.match(/Format:\s*([^<\n]+)/i)?.[1] || '').toLowerCase();
  return { name, format, description: '', text: text.replace(/\r/g, '') };
}

async function tappedout(id) {
  const text = await get(`https://tappedout.net/mtg-decks/${id}/?fmt=txt`, { site: 'tappedout', type: 'text' });
  const name = id.replace(/^\d+-\d+-\d+-/, '').replace(/-\d+$/, '').split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  return { name, format: '', description: '', text };
}

/** Scryfall's deck CSV: section,count,name,set_code,collector_number,... */
export function scryfallCsvToText(csv) {
  const rows = parseCsv(csv);
  const head = (rows.shift() || []).map(h => h.toLowerCase());
  const col = k => head.indexOf(k);
  const g = { commander: [], companion: [], main: [], side: [], maybe: [] };
  for (const r of rows) {
    const sec = (r[col('section')] || '').toLowerCase();
    const l = line(r[col('count')], r[col('name')], r[col('set_code')], r[col('collector_number')], finishOf(r[col('finish')] || r[col('foil')]));
    (sec.startsWith('command') ? g.commander : sec === 'outside' ? g.companion : sec.startsWith('side') ? g.side : sec.startsWith('maybe') ? g.maybe : g.main).push(l);
  }
  return sections(g);
}
async function scryfall(id) {
  const csv = await get(`https://api.scryfall.com/decks/${id}/export/csv`, { site: 'scryfall', type: 'csv' });
  return { name: '', format: '', description: '', text: scryfallCsvToText(csv) };
}

export function tcgplayerToText(r) {
  const deck = r?.result?.deck || {}, cards = r?.result?.cards || {}, sub = deck.subDecks || {};
  // TCGplayer's set field is a set name, not a code, so printings are left to the default.
  const rows = list => (list || []).map(e => line(e.quantity, (cards[String(e.cardID)] || {}).name));
  return sections({ commander: rows(sub.commandzone), main: rows(sub.maindeck), side: rows(sub.sideboard) });
}
async function tcgplayer(id) {
  const r = await get(`https://infinite-api.tcgplayer.com/deck/magic/${id}/?subDecks=true&cards=true&stats=false`, { site: 'tcgplayer' });
  const deck = r?.result?.deck || {};
  return { name: deck.name, format: String(deck.format || '').toLowerCase(), description: '', text: tcgplayerToText(r) };
}

const FETCHERS = { moxfield, archidekt, mtggoldfish, tappedout, scryfall, tcgplayer };

/** The deck behind an MTGGoldfish archetype page: its featured list, plus the archetype's name. */
export function goldfishArchetypeDeck(html) {
  const ids = [...String(html).matchAll(/\/deck\/(?:download|arena_download|visual)\/(\d{1,12})/g)].map(m => m[1]);
  const id = ids[0] || String(html).match(/href="\/deck\/(\d{1,12})(?:[#"?])/)?.[1] || '';
  const title = String(html).match(/<h1[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || String(html).match(/<title>([^<]*)<\/title>/i)?.[1] || '';
  const name = stripHtml(title.replace(/<span[\s\S]*$/i, '')).replace(/\s*([•|-]\s*MTGGoldfish.*|Deck for Magic.*|Decks?$)/i, '').trim();
  return { id, name };
}
async function goldfishArchetype(slug) {
  const html = await get(`https://www.mtggoldfish.com/archetype/${slug}`, { site: 'mtggoldfish', type: 'html' });
  const a = goldfishArchetypeDeck(html);
  if (!a.id) throw new ImportError('not_found', 'Couldn’t find a decklist on that MTGGoldfish archetype page. Open one of its decks and paste that link instead.', 404);
  return a;
}

/** Reads one deck. Returns { site, id, url, source, name, format, description, text }. */
/* ---------------- YouTube: the list in a video's description ---------------- */

/** A JSON string literal's value, from the text right after its opening quote. */
const jsonStr = (raw) => { try { return JSON.parse(`"${raw}"`); } catch { return ''; } };
const STR = '"((?:[^"\\\\]|\\\\.)*)"';

/** Title, channel and description from a YouTube response or watch page, read from the raw text with targeted
 *  searches. These blobs run to megabytes, and fully parsing one can use up a Worker's CPU time. Player
 *  responses carry videoDetails.shortDescription; the "next" response and the page's ytInitialData carry an
 *  attributedDescription { content }. */
export function descriptionFrom(text) {
  const t = String(text || '');
  const get = (re) => { const m = t.match(re); return m ? jsonStr(m[1]) : ''; };
  const description = get(new RegExp(`"shortDescription":${STR}`)) || get(new RegExp(`"attributedDescription":\\{"content":${STR}`));
  if (!description) return null;
  const title = get(new RegExp(`"videoDetails":\\{[^}]{0,400}?"title":${STR}`)) || get(new RegExp(`"videoPrimaryInfoRenderer":\\{"title":\\{"runs":\\[\\{"text":${STR}`));
  const author = get(new RegExp(`"ownerChannelName":${STR}`)) || get(new RegExp(`"videoDetails":\\{[^}]{0,1500}?"author":${STR}`)) || get(new RegExp(`"videoOwnerRenderer":\\{[\\s\\S]{0,3000}?"title":\\{"runs":\\[\\{"text":${STR}`));
  return { title, author, description };
}

/** A video's title, channel and description. YouTube answers servers unevenly (a bot check on one route often
 *  isn't on another), so several routes are tried before giving up: the player endpoint as the web player and
 *  as the embedded player, the "next" endpoint (the panel under the video), then the watch page. */
async function youtubeVideo(id) {
  const api = async (path, client, extra = {}) => {
    try {
      const res = await fetch(`https://www.youtube.com/youtubei/v1/${path}?prettyPrint=false`, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({ videoId: id, context: { client: { hl: 'en', gl: 'US', ...client } }, ...extra }),
      });
      return res.ok ? (await res.text()).slice(0, MAX_BYTES) : '';
    } catch { return ''; }
  };
  let gone = false;
  const tries = [
    () => api('player', { clientName: 'WEB', clientVersion: '2.20261001.00.00' }),
    () => api('player', {}, { context: { client: { clientName: 'WEB_EMBEDDED_PLAYER', clientVersion: '1.20261001.00.00', hl: 'en', gl: 'US' }, thirdParty: { embedUrl: 'https://www.youtube.com/' } } }),
    () => api('next', { clientName: 'WEB', clientVersion: '2.20261001.00.00' }),
  ];
  for (const t of tries) {
    const text = await t();
    const d = descriptionFrom(text);
    if (d) return { title: clean(d.title), author: clean(d.author), description: d.description };
    // Only a plain "this video doesn't exist" counts as gone; a bot check or sign-in prompt just means try elsewhere.
    if (/"playabilityStatus":\{"status":"ERROR"/.test(text) && /"reason":"[^"]*(unavailable|does not exist|removed|private)/i.test(text)) gone = true;
  }
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' }, signal: AbortSignal.timeout(12000) });
    if (res.ok) {
      const d = descriptionFrom((await res.text()).slice(0, MAX_BYTES));
      if (d) return { title: clean(d.title), author: clean(d.author), description: d.description };
    } else if (res.status === 404) gone = true;
  } catch { /* fall through */ }
  if (gone) throw new ImportError('not_found', 'That YouTube video doesn’t exist or has been made private.', 404);
  throw new ImportError('blocked', 'YouTube didn’t let the75 read that video’s description. Open the video, copy the deck link from its description (Moxfield, MTGGoldfish…) and paste that instead.', 502);
}

/** A decklist written out in a video description: the "4 Card Name" lines, with Sideboard headings kept. */
export function listFromDescription(text) {
  const out = []; let cards = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.replace(/^[\s•*\-–—]+/, '').trim();
    if (/^(sideboard|side board|sb)\b[:\s]*$/i.test(l) || /^sideboard\s*\(\d+\)\s*:?$/i.test(l)) { out.push('', 'Sideboard'); continue; }
    if (/^(main ?deck|deck|maindeck)\b[:\s]*(\(\d+\))?\s*:?$/i.test(l)) { out.push('Deck'); continue; }
    const m = l.match(/^(\d{1,2})\s*x?\s+([A-Za-z][^\n]{1,140})$/i);
    if (m && !/https?:\/\//i.test(l) && !/^\d{1,2}:\d{2}/.test(l)) { out.push(`${m[1]} ${m[2].trim()}`); cards += +m[1]; }
  }
  return cards >= 40 ? out.join('\n') : '';
}

async function youtubeDeck(id, env) {
  const v = await youtubeVideo(id);
  const from = [v.author, v.title].filter(Boolean).join(' · ');
  // 1. A deck link in the description (the creator's own list, usually the cleanest copy).
  const links = [...new Set((v.description.match(/https?:\/\/[^\s)<>"']+/gi) || []).map(s => s.replace(/[.,;:!?]+$/, '')))];
  const tried = [];
  for (const url of links.slice(0, 20)) {
    const p = parseLink(url);
    if (!p || p.site === 'youtube') continue;
    try {
      const d = await fetchDeck(p, env);
      return { ...d, name: d.name || v.title.slice(0, 80), description: `From ${from} (${deckUrl('youtube', id)}).`.slice(0, 500), via: { site: 'youtube', id, title: v.title, author: v.author } };
    } catch (e) { tried.push(SITES[p.site]); }
  }
  // 2. The list itself, written out in the description.
  const text = listFromDescription(v.description);
  if (text) return { site: 'youtube', id, url: deckUrl('youtube', id), source: `youtube:${id}`, name: v.title.slice(0, 80), format: '', description: `From ${from}.`.slice(0, 500), text };
  if (tried.length) throw new ImportError('blocked', `That video links its deck on ${[...new Set(tried)].join(' and ')}, but the75 couldn’t read it from there. Open the link and import it from that site.`, 502);
  throw new ImportError('not_found', 'That video’s description has no decklist or deck link the75 can read.', 404);
}

export async function fetchDeck(link, env) {
  const p = typeof link === 'string' ? parseLink(link) : link && { ...link };
  if (p?.site === 'youtube') return youtubeDeck(p.id, env);
  if (!p || !FETCHERS[p.site]) throw new ImportError('bad_link', 'That isn’t a deck link we can read. Deck pages from Moxfield, Archidekt, MTGGoldfish (decks or archetypes), TappedOut, Scryfall and TCGplayer work, and YouTube videos with the list in the description.');
  let archName = '';
  if (p.archetype) {
    const a = await goldfishArchetype(p.archetype);
    p.id = a.id; archName = a.name;
  }
  const d = await FETCHERS[p.site](p.id, env);
  if (archName) d.name = archName;
  if (!/^\d/m.test(d.text || '')) throw new ImportError('not_found', `That ${SITES[p.site]} deck is empty.`, 404);
  return {
    site: p.site, id: p.id, url: deckUrl(p.site, p.id), source: `${p.site}:${p.id}`,
    name: clean(d.name).slice(0, 80), format: clean(d.format).toLowerCase().slice(0, 40), description: d.description || '', text: d.text.slice(0, 60000),
  };
}

/* ---------------- every public deck on a profile ---------------- */

const USER_SITES = ['archidekt', 'mtggoldfish', 'moxfield'];
/** Public decks on a profile: [{ site, id, url, name, format, updated, cards }], newest first, up to 300. */
export async function listUserDecks(site, username, env) {
  const user = String(username || '').trim().replace(/^@/, '');
  if (!USER_SITES.includes(site)) throw new ImportError('bad_link', 'Profiles work for Archidekt, MTGGoldfish and Moxfield. For other sites, paste deck links or drop exported files.');
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(user)) throw new ImportError('bad_link', 'Enter a username (letters, numbers, dots, dashes or underscores).');
  const out = [];
  if (site === 'mtggoldfish') {
    // MTGGoldfish's advanced deck search, filtered to user-submitted decks by this player.
    const end = new Date(), mm = n => String(n).padStart(2, '0');
    const range = `01/01/2010 - ${mm(end.getUTCMonth() + 1)}/${mm(end.getUTCDate())}/${end.getUTCFullYear()}`;
    const q = `deck_search%5Btypes%5D%5B%5D=user&deck_search%5Bplayer%5D=${encodeURIComponent(user)}&deck_search%5Bdate_range%5D=${encodeURIComponent(range)}`;
    let seenRows = 0;
    for (let page = 1; page <= 20 && out.length < 300; page++) {
      const html = await get(`https://www.mtggoldfish.com/deck_searches/create?${q}&page=${page}`, { site, type: 'html' });
      const r = goldfishSearchResults(html, user);
      for (const d of r.decks) if (!out.some(x => x.id === d.id)) out.push({ site, id: d.id, url: deckUrl(site, d.id), name: d.name, format: d.format, updated: d.date, cards: null });
      seenRows += r.rows;
      // Stop at an empty page, at the reported total, or (when no total is shown) when there's no next page link.
      if (!r.rows || (r.total ? seenRows >= r.total : !html.includes(`page=${page + 1}`))) break;
    }
  } else if (site === 'moxfield') {
    const ua = moxfieldUA(env);
    for (let page = 1; page <= 3 && out.length < 300; page++) {
      const r = await get(`https://api2.moxfield.com/v2/decks/search?authorUserNames=${encodeURIComponent(user)}&pageNumber=${page}&pageSize=100&sortType=updated&sortDirection=Descending&board=mainboard`, { site, headers: { 'User-Agent': ua } });
      for (const d of r.data || []) if (d.publicId) out.push({ site, id: d.publicId, url: deckUrl(site, d.publicId), name: clean(d.name), format: clean(d.format).toLowerCase(), updated: d.lastUpdatedAtUtc || '', cards: d.mainboardCount ?? null });
      if (!r.totalPages || page >= r.totalPages) break;
    }
  } else {
    let url = `https://archidekt.com/api/decks/v3/?ownerUsername=${encodeURIComponent(user)}&orderBy=-updatedAt&pageSize=50`;
    for (let i = 0; i < 6 && url && out.length < 300; i++) {
      const r = await get(url, { site });
      for (const d of r.results || []) {
        const owner = d.owner?.username;
        if (owner && owner.toLowerCase() !== user.toLowerCase()) continue;
        out.push({ site, id: String(d.id), url: deckUrl(site, d.id), name: clean(d.name), format: ARCHIDEKT_FORMATS[d.deckFormat] || '', updated: d.updatedAt || '', cards: d.size ?? null });
      }
      // Only follow "next" back to Archidekt's own API.
      url = typeof r.next === 'string' && r.next.startsWith('https://archidekt.com/api/') ? r.next : '';
    }
  }
  if (!out.length) throw new ImportError('not_found', `No public decks found for ${user} on ${SITES[site]}. Check the spelling, or make the decks public there first.`, 404);
  return out;
}

/** Rows of an MTGGoldfish deck search results page, kept only when the author is exactly this user. */
export function goldfishSearchResults(html, user) {
  const decks = []; let rows = 0;
  const u = user.toLowerCase();
  for (const tr of String(html).match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const link = tr.match(/href="(?:https:\/\/www\.mtggoldfish\.com)?\/deck\/(\d{1,12})(?:[#"?])[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    rows++;
    const cells = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map(c => stripHtml(c));
    if (!cells.some(c => c.toLowerCase() === u)) continue;
    decks.push({
      id: link[1], name: stripHtml(link[2]).slice(0, 80),
      format: (cells.find(c => /^(standard|pioneer|modern|legacy|vintage|pauper|premodern|commander|brawl|historic|explorer|timeless|alchemy|penny dreadful|frontier|free ?form|oathbreaker|duel commander|old school)/i.test(c)) || '').toLowerCase(),
      date: cells.find(c => /^\d{4}-\d{2}-\d{2}$/.test(c)) || '',
    });
  }
  const total = +(String(html).match(/of\s*(?:<[^>]+>\s*)*([\d,]+)\s*(?:<[^>]+>\s*)*in total/i)?.[1] || '0').replace(/,/g, '') || 0;
  return { decks, rows, total };
}

/* ---------------- shared ---------------- */

/** RFC 4180-ish CSV rows (quoted fields, doubled quotes, newlines inside quotes). */
export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += ch;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
