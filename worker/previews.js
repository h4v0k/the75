// Previews: a gallery of the cards officially previewed for upcoming sets, newest first (/previews, /previews/<set>).
//
// Scryfall adds each officially previewed card to its set within hours, with who previewed it and when. An hourly cron
// copies the cards of every set releasing soon into their own D1 database (binding PREVIEWS), images included, so the
// gallery never depends on Scryfall being up when someone opens it. Only official previews: no leaks, no uploads.
//   preview_sets(code, name, released_at, set_type, icon, parent, updated_at)
//   preview_cards(id, set_code, oracle_id, name, cn, rarity, colors, type_line, data, source, source_uri,
//                 previewed_at, first_seen): data = {mana, text, faces: [{name, mana, type, text}], pt, img: [urls]}
//   preview_images(id, face, type, body): the card's image(s), base64 (R2 isn't on for this account).

const SCRYFALL = 'https://api.scryfall.com';
const HEADERS = { 'User-Agent': 'the75.gg/1.0 (+https://the75.gg)', Accept: 'application/json' };
// Sets that get preview seasons. Commander, Jumpstart and the like ride along with their main set.
const SET_TYPES = new Set(['expansion', 'core', 'masters', 'draft_innovation', 'commander', 'funny']);
const AHEAD_DAYS = 150;   // sets releasing this far ahead
const KEEP_DAYS = 30;     // and sets released this recently; after that a set and its cards and images are deleted
const FETCHES_PER_RUN = 45; // Scryfall requests plus image downloads, inside the Workers free-plan limit of 50
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS preview_sets (code TEXT PRIMARY KEY, name TEXT NOT NULL, released_at TEXT NOT NULL, set_type TEXT NOT NULL, icon TEXT, parent TEXT, updated_at TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS preview_cards (id TEXT PRIMARY KEY, set_code TEXT NOT NULL, oracle_id TEXT, name TEXT NOT NULL, cn TEXT, rarity TEXT, colors TEXT, type_line TEXT, data TEXT NOT NULL, source TEXT, source_uri TEXT, previewed_at TEXT, first_seen TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS preview_cards_set ON preview_cards (set_code, previewed_at)',
  'CREATE TABLE IF NOT EXISTS preview_images (id TEXT NOT NULL, face INTEGER NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, face)) WITHOUT ROWID',
];
const day = t => new Date(t).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The sets worth a gallery on day `t`: paper sets of a previewed type, releasing soon or just released. */
export function upcomingSets(sets, t = Date.now()) {
  const from = day(t - KEEP_DAYS * 864e5), to = day(t + AHEAD_DAYS * 864e5);
  return sets.filter(s => SET_TYPES.has(s.set_type) && !s.digital && s.released_at && s.released_at >= from && s.released_at <= to && !isPlaytestSet(s));
}

/** Playtest-card sets (Unknown Event and its spin-offs like Prismatic Pride): event-only cards, never tournament legal,
 *  so they never get a gallery. Scryfall files them as "funny" under Unknown Event (UNK). */
export function isPlaytestSet(s) {
  return s.code === 'unk' || s.parent_set_code === 'unk' || /\bplaytest\b|\bunknown event\b/i.test(s.name || '');
}
/** A playtest card in any set (Scryfall's promo type "playtest"). */
export const isPlaytestCard = c => (c.promo_types || []).includes('playtest');

/** One Scryfall card as a preview_cards row (without first_seen). */
export function cardRow(c) {
  const faces = c.card_faces?.length ? c.card_faces : null;
  const img = (faces && !c.image_uris ? faces.map(f => f.image_uris?.normal) : [c.image_uris?.normal]).filter(Boolean);
  const colors = c.colors ?? [...new Set((faces || []).flatMap(f => f.colors || []))];
  return {
    id: c.id, set_code: c.set, oracle_id: c.oracle_id || faces?.[0]?.oracle_id || null, name: c.name, cn: c.collector_number,
    rarity: c.rarity, colors: colors.join(''), type_line: c.type_line || faces?.map(f => f.type_line).join(' // ') || '',
    data: JSON.stringify({
      mana: c.mana_cost ?? faces?.map(f => f.mana_cost).filter(Boolean).join(' // ') ?? '',
      text: c.oracle_text ?? '',
      ...(faces ? { faces: faces.map(f => ({ name: f.name, mana: f.mana_cost || '', type: f.type_line || '', text: f.oracle_text || '', ...(f.power != null ? { pt: `${f.power}/${f.toughness}` } : {}), ...(f.loyalty ? { loyalty: f.loyalty } : {}) })) } : {}),
      ...(c.power != null ? { pt: `${c.power}/${c.toughness}` } : {}), ...(c.loyalty ? { loyalty: c.loyalty } : {}),
      ...(c.frame_effects?.length || c.border_color === 'borderless' || c.promo_types?.length ? { variant: [c.border_color === 'borderless' ? 'borderless' : '', ...(c.frame_effects || []), ...(c.promo_types || [])].filter(Boolean).slice(0, 3) } : {}),
      img,
    }),
    source: c.preview?.source || null, source_uri: /^https?:\/\//.test(c.preview?.source_uri || '') ? c.preview.source_uri : null,
    previewed_at: c.preview?.previewed_at || null,
  };
}

async function scryfall(fetcher, url) {
  const r = await fetcher(url, { headers: HEADERS });
  if (r.status === 404) return null; // a search with no cards yet
  if (!r.ok) throw new Error(`scryfall ${url}: ${r.status}`);
  return r.json();
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** One cron run: refresh the upcoming sets and their cards, then copy missing images with the requests left. */
export async function syncPreviews(env, { fetch: fetcher = fetch, t = Date.now(), pause = 120 } = {}) {
  const db = env.PREVIEWS;
  if (!db) return { skipped: 'no PREVIEWS database' };
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  const all = await scryfall(fetcher, `${SCRYFALL}/sets`);
  const sets = upcomingSets(all?.data || [], t);
  const stamp = new Date(t).toISOString();
  let cards = 0, used = 1;
  for (const s of sets) {
    await db.prepare('INSERT INTO preview_sets (code, name, released_at, set_type, icon, parent, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET name = excluded.name, released_at = excluded.released_at, set_type = excluded.set_type, icon = excluded.icon, parent = excluded.parent, updated_at = excluded.updated_at')
      .bind(s.code, s.name, s.released_at, s.set_type, s.icon_svg_uri || null, s.parent_set_code || null, stamp).run();
    let url = `${SCRYFALL}/cards/search?q=${encodeURIComponent(`e:${s.code}`)}&unique=prints&order=set&include_extras=true&include_variations=true`;
    while (url) {
      await sleep(pause); // Scryfall asks for 50–100 ms between requests
      const page = await scryfall(fetcher, url);
      used++;
      if (!page) break;
      const stmts = (page.data || []).filter(c => !c.digital && c.layout !== 'token' && c.layout !== 'art_series' && !isPlaytestCard(c)).map(c => {
        const r = cardRow(c);
        return db.prepare(`INSERT INTO preview_cards (id, set_code, oracle_id, name, cn, rarity, colors, type_line, data, source, source_uri, previewed_at, first_seen)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET oracle_id = excluded.oracle_id, name = excluded.name, cn = excluded.cn, rarity = excluded.rarity,
          colors = excluded.colors, type_line = excluded.type_line, data = excluded.data, source = COALESCE(excluded.source, source), source_uri = COALESCE(excluded.source_uri, source_uri),
          previewed_at = COALESCE(excluded.previewed_at, previewed_at)`)
          .bind(r.id, r.set_code, r.oracle_id, r.name, r.cn, r.rarity, r.colors, r.type_line, r.data, r.source, r.source_uri, r.previewed_at, stamp);
      });
      if (stmts.length) await db.batch(stmts);
      cards += stmts.length;
      url = page.has_more ? page.next_page : null;
    }
  }
  // Playtest sets stored before the block: gone, with their cards and images.
  const stale = (await db.prepare(`SELECT code FROM preview_sets WHERE code = 'unk' OR parent = 'unk' OR name LIKE '%playtest%' OR name LIKE '%unknown event%'`).all()).results.map(r => r.code);
  for (const code of stale) await db.batch([
    db.prepare('DELETE FROM preview_images WHERE id IN (SELECT id FROM preview_cards WHERE set_code = ?)').bind(code),
    db.prepare('DELETE FROM preview_cards WHERE set_code = ?').bind(code),
    db.prepare('DELETE FROM preview_sets WHERE code = ?').bind(code),
  ]);
  // Sets released more than KEEP_DAYS ago leave the gallery for good, with their cards and images.
  const cutoff = day(t - KEEP_DAYS * 864e5);
  const old = (await db.prepare('SELECT code FROM preview_sets WHERE released_at < ?').bind(cutoff).all()).results.length;
  if (old) await db.batch([
    db.prepare('DELETE FROM preview_images WHERE id IN (SELECT c.id FROM preview_cards c JOIN preview_sets s ON s.code = c.set_code WHERE s.released_at < ?)').bind(cutoff),
    db.prepare('DELETE FROM preview_cards WHERE set_code IN (SELECT code FROM preview_sets WHERE released_at < ?)').bind(cutoff),
    db.prepare('DELETE FROM preview_sets WHERE released_at < ?').bind(cutoff),
  ]);
  // Images: newest previews first, so this morning's cards are stored before last month's.
  const missing = await db.prepare(`SELECT c.id, c.data FROM preview_cards c WHERE NOT EXISTS (SELECT 1 FROM preview_images i WHERE i.id = c.id)
    ORDER BY COALESCE(c.previewed_at, substr(c.first_seen, 1, 10)) DESC, c.first_seen DESC LIMIT ?`).bind(Math.max(0, FETCHES_PER_RUN - used)).all();
  let images = 0;
  for (const row of missing.results) {
    const urls = JSON.parse(row.data).img || [];
    if (used + urls.length > FETCHES_PER_RUN) break;
    const stmts = [];
    for (let face = 0; face < urls.length; face++) {
      try {
        if (!/^https:\/\/cards\.scryfall\.io\//.test(urls[face])) continue;
        used++;
        const r = await fetcher(urls[face]);
        const type = r.headers.get('Content-Type') || '';
        if (!r.ok || !type.startsWith('image/')) continue;
        stmts.push(db.prepare('INSERT OR REPLACE INTO preview_images (id, face, type, body) VALUES (?, ?, ?, ?)').bind(row.id, face, type, toBase64(await r.arrayBuffer())));
      } catch (e) { console.error('preview image', row.id, e); }
    }
    if (stmts.length) { await db.batch(stmts); images++; }
  }
  return { sets: sets.length, cards, images, removed: old };
}

const pub = (data, maxAge = 300) => new Response(JSON.stringify(data), { headers: {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${maxAge}`, 'X-Content-Type-Options': 'nosniff',
} });
const notFound = msg => new Response(JSON.stringify({ error: msg }), { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' } });

/** /api/previews (the sets), /api/previews/<set> (its cards) and /api/previews/img/<id>/<face> (a stored image). */
export async function previewsApi(req, env, url) {
  const db = env.PREVIEWS;
  if (req.method !== 'GET' && req.method !== 'HEAD') return notFound('Not found');
  if (!db) return pub({ sets: [] }, 60);
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  const p = url.pathname.replace(/\/+$/, '');
  let m;
  if ((m = p.match(/^\/api\/previews\/img\/([0-9a-f-]{36})\/([01])$/))) {
    const row = await db.prepare('SELECT type, body FROM preview_images WHERE id = ? AND face = ?').bind(m[1], +m[2]).first();
    if (row) {
      const bin = Uint8Array.from(atob(row.body), ch => ch.charCodeAt(0));
      return new Response(req.method === 'HEAD' ? null : bin, { headers: { 'Content-Type': row.type, 'Cache-Control': 'public, max-age=604800', 'X-Content-Type-Options': 'nosniff' } });
    }
    // Not copied yet (the cron stores a few each hour): send the browser to Scryfall's copy.
    const card = await db.prepare('SELECT data FROM preview_cards WHERE id = ?').bind(m[1]).first();
    const src = card && JSON.parse(card.data).img?.[+m[2]];
    if (src && /^https:\/\/cards\.scryfall\.io\//.test(src)) return new Response(null, { status: 302, headers: { Location: src, 'Cache-Control': 'public, max-age=600' } });
    return new Response('Not found', { status: 404 });
  }
  if (p === '/api/previews') {
    const today = day(Date.now());
    // cards = distinct cards previewed, not printings: a card's borderless and showcase versions count once.
    const rows = await db.prepare(`SELECT s.code, s.name, s.released_at, s.set_type, s.icon, s.parent, COUNT(DISTINCT COALESCE(c.oracle_id, c.id)) AS cards,
      MAX(COALESCE(c.previewed_at, substr(c.first_seen, 1, 10))) AS latest FROM preview_sets s LEFT JOIN preview_cards c ON c.set_code = s.code
      WHERE s.released_at >= ? GROUP BY s.code HAVING cards > 0 ORDER BY s.released_at, s.parent IS NOT NULL, s.name`).bind(day(Date.now() - KEEP_DAYS * 864e5)).all();
    return pub({ today, sets: rows.results });
  }
  if ((m = p.match(/^\/api\/previews\/([a-z0-9]{2,8})$/))) {
    const set = await db.prepare('SELECT code, name, released_at, set_type, icon, parent FROM preview_sets WHERE code = ?').bind(m[1]).first();
    if (!set) return notFound('No previews for that set.');
    // The main set and its Commander decks and the like, for links between their galleries.
    const related = await db.prepare('SELECT code, name FROM preview_sets WHERE code != ? AND COALESCE(parent, code) = ? ORDER BY parent IS NOT NULL, name')
      .bind(set.code, set.parent || set.code).all();
    const cards = await db.prepare(`SELECT c.id, c.oracle_id, c.name, c.cn, c.rarity, c.colors, c.type_line, c.data, c.source, c.source_uri,
      COALESCE(c.previewed_at, substr(c.first_seen, 1, 10)) AS previewed_at
      FROM preview_cards c WHERE c.set_code = ? ORDER BY previewed_at DESC, c.first_seen DESC, c.cn`).bind(set.code).all();
    return pub({ set, related: related.results, cards: cards.results.map(({ data, ...c }) => {
      const d = JSON.parse(data);
      return { ...c, ...d, img: d.img.map((_, i) => `/api/previews/img/${c.id}/${i}`) };
    }) });
  }
  return notFound('Not found');
}
