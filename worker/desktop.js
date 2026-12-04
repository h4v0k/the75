// the75 Desktop (desktop/ in this repo): linking the app to an account, and syncing what it tracks.
//
// Linking works like signing in a TV: the app asks for a code (/api/desktop/link/start), opens
// the75.gg/desktop/link?code=… in the browser, the signed-in owner approves it there (/api/me/devices/link), and the
// app, polling with a secret only it knows, receives a device token. The token works only on /api/desktop/* (decks
// to read, tracked matches and drafts to sync), never as a site session; it is stored hashed, and the owner can see
// and remove devices in Settings. Sign-out-everywhere, a password reset or change, and deleting the account remove them.
//
// Requests come from the app's own origin (Tauri), so these routes answer CORS for those origins only. They take a
// bearer token, never a cookie, so a page elsewhere can't use someone's session through them.

export const DESKTOP_ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']);
const LINK_MINUTES = 10;
const TOKEN_DAYS = 365;
const MAX_MATCHES = 20000, MAX_DRAFTS = 2000;
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I

export const DESKTOP_MIGRATION = `CREATE TABLE desktop_links (
     code TEXT PRIMARY KEY,
     poll_hash TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL DEFAULT '',
     user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL
   );
   CREATE TABLE desktop_tokens (
     id TEXT PRIMARY KEY,
     hash TEXT NOT NULL UNIQUE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     last_used_at TEXT,
     expires_at TEXT NOT NULL
   );
   CREATE INDEX desktop_tokens_user ON desktop_tokens(user_id);
   CREATE TABLE tracked_matches (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     platform TEXT NOT NULL,
     started_at INTEGER NOT NULL,
     result TEXT NOT NULL DEFAULT '',
     format TEXT NOT NULL DEFAULT '',
     deck_id TEXT,
     data TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     seq INTEGER NOT NULL DEFAULT 0,
     deleted INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (user_id, id)
   );
   CREATE INDEX tracked_matches_seq ON tracked_matches(user_id, seq);
   CREATE TABLE tracked_drafts (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     platform TEXT NOT NULL,
     started_at INTEGER NOT NULL,
     data TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     seq INTEGER NOT NULL DEFAULT 0,
     deleted INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (user_id, id)
   );
   CREATE INDEX tracked_drafts_seq ON tracked_drafts(user_id, seq)`;

/** CORS headers for an allowed app origin (none for anyone else). */
export function desktopCors(req) {
  const o = req.headers.get('Origin');
  if (!o || !DESKTOP_ORIGINS.has(o)) return {};
  return { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' };
}

const linkCode = () => { const b = crypto.getRandomValues(new Uint8Array(8)); const s = [...b].map(x => ABC[x % ABC.length]).join(''); return `${s.slice(0, 4)}-${s.slice(4)}`; };
const later = (min) => new Date(Date.now() + min * 60e3).toISOString();
const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || 'the75 Desktop';

async function tokenUser(req, env, h) {
  const m = (req.headers.get('Authorization') || '').match(/^Bearer ([A-Za-z0-9_-]{20,100})$/);
  if (!m) h.fail(401, 'Link this app to your account first');
  const row = await env.DB.prepare('SELECT t.id AS token_id, t.name AS device, t.expires_at AS token_expires, t.last_used_at, users.* FROM desktop_tokens t JOIN users ON users.id = t.user_id WHERE t.hash = ?').bind(await h.sha256(m[1])).first();
  if (!row || row.token_expires < h.now()) h.fail(401, 'This app was signed out. Link it again.');
  // last used, at most once an hour (a write per request would be wasteful)
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 3600e3) await env.DB.prepare('UPDATE desktop_tokens SET last_used_at = ? WHERE id = ?').bind(h.now(), row.token_id).run();
  return row;
}

const intOr = (v, d) => (Number.isFinite(+v) ? Math.floor(+v) : d);
const okId = (s) => typeof s === 'string' && /^(mtgo|arena):[A-Za-z0-9:_.-]{1,100}$/.test(s);

/** A tracked match as stored: the app's own record (JSON), with a few columns pulled out for queries. */
function matchItem(x, h) {
  if (!x || typeof x !== 'object' || !okId(x.id)) h.fail(400, 'Bad match');
  // Match records and stats are kept; full game-by-game recordings (replays) stay on the player's computer only.
  if ('events' in x || 'replay' in x || (Array.isArray(x.games) && x.games.some(g => g && typeof g === 'object' && ('events' in g || 'replay' in g)))) {
    x = { ...x, games: Array.isArray(x.games) ? x.games.map(g => { if (!g || typeof g !== 'object') return g; const { events, replay, ...k } = g; return k; }) : x.games };
    delete x.events; delete x.replay;
  }
  const data = JSON.stringify(x);
  if (data.length > 40000) h.fail(413, 'Match too big');
  return { id: x.id, platform: x.platform === 'arena' ? 'arena' : 'mtgo', started_at: intOr(x.startedAt, 0), result: ['W', 'L', 'D'].includes(x.result) ? x.result : '',
    format: String(x.format || '').slice(0, 20), deck_id: typeof x.deckId === 'string' && /^[A-Za-z0-9]{6,16}$/.test(x.deckId) ? x.deckId : null, data, updated_at: intOr(x.updatedAt, Date.now()) };
}
function draftItem(x, h) {
  if (!x || typeof x !== 'object' || !okId(x.id)) h.fail(400, 'Bad draft');
  const data = JSON.stringify(x);
  if (data.length > 120000) h.fail(413, 'Draft too big');
  return { id: x.id, platform: x.platform === 'arena' ? 'arena' : 'mtgo', started_at: intOr(x.startedAt, 0), data, updated_at: intOr(x.updatedAt, Date.now()) };
}

/** The id of the deck-log row a tracked match writes (same match → same row). */
const deckLogId = async (h, userId, trackedId) => 't' + (await h.sha256(userId + '|' + trackedId)).replace(/[^A-Za-z0-9]/g, '').slice(0, 15);

/** A finished tracked match on one of the owner's decks also goes in that deck's match log on the site. */
async function toDeckLog(env, h, u, it, rec) {
  if (!it.deck_id || !it.result) return;
  const deck = await env.DB.prepare('SELECT owner FROM decks WHERE id = ?').bind(it.deck_id).first();
  if (!deck || deck.owner !== u.id) return;
  const mid = await deckLogId(h, u.id, it.id);
  const games = Array.isArray(rec.games) ? rec.games : [];
  const g = (f) => Math.max(0, Math.min(5, games.filter(f).length));
  const d = new Date(it.started_at || Date.now());
  const day = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const start = games[0]?.onPlay === true ? 'play' : games[0]?.onPlay === false ? 'draw' : '';
  const notes = [rec.oppArch ? `vs ${rec.oppArch}` : '', `Tracked by the75 Desktop (${it.platform === 'arena' ? 'Arena' : 'MTGO'})`].filter(Boolean).join(' · ').slice(0, 500);
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM matches WHERE deck_id = ?').bind(it.deck_id).first();
  if (n >= 2000) return;
  await env.DB.prepare(`INSERT INTO matches (id, deck_id, user_id, played_on, event, opponent, start, gw, gl, gd, result, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET deck_id = excluded.deck_id, played_on = excluded.played_on, event = excluded.event, opponent = excluded.opponent, start = excluded.start, gw = excluded.gw, gl = excluded.gl, gd = excluded.gd, result = excluded.result`)
    .bind(mid, it.deck_id, u.id, day, String(rec.event || '').slice(0, 80), String(rec.opp || '').slice(0, 60), start, g(x => x.won === true), g(x => x.won === false), 0, it.result, notes).run();
}

/**
 * /api/desktop/*. `h` is the Worker's helpers: json, fail, readBody, sha256, randomId, limit, now, ipBucket.
 */
export async function desktopApi(req, env, url, h) {
  const p = url.pathname.replace(/\/+$/, ''), m = req.method;
  const cors = desktopCors(req);
  const out = (data, status = 200) => h.json(data, status, cors);
  const net = h.ipBucket(req.headers.get('CF-Connecting-IP') || 'local');

  if (p === '/api/desktop/link/start' && m === 'POST') {
    await h.limit(env, `dlink:${net}`, 20, 3600);
    const b = await h.readBody(req);
    const poll = h.randomId(32);
    let code = linkCode();
    // A collision is astronomically unlikely, but cheap to rule out.
    for (let i = 0; i < 3 && await env.DB.prepare('SELECT 1 FROM desktop_links WHERE code = ?').bind(code).first(); i++) code = linkCode();
    await env.DB.prepare('DELETE FROM desktop_links WHERE expires_at < ?').bind(h.now()).run();
    await env.DB.prepare('INSERT INTO desktop_links (code, poll_hash, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').bind(code, await h.sha256(poll), cleanName(b.name), h.now(), later(LINK_MINUTES)).run();
    return out({ code, poll, url: `${url.origin}/desktop/link?code=${code}`, expires_in: LINK_MINUTES * 60, interval: 5 });
  }
  if (p === '/api/desktop/link/poll' && m === 'POST') {
    await h.limit(env, `dpoll:${net}`, 400, 3600);
    const b = await h.readBody(req);
    if (typeof b.poll !== 'string' || b.poll.length > 100) h.fail(400, 'Bad request');
    const row = await env.DB.prepare('SELECT * FROM desktop_links WHERE poll_hash = ?').bind(await h.sha256(b.poll)).first();
    if (!row || row.expires_at < h.now()) return out({ status: 'expired' }, 410);
    if (!row.user_id) return out({ status: 'pending' });
    // Claim the approved code in one statement, so two polls at once can't both get a token.
    const claim = await env.DB.prepare('DELETE FROM desktop_links WHERE code = ? AND user_id IS NOT NULL RETURNING user_id, name').bind(row.code).first();
    if (!claim) return out({ status: 'expired' }, 410);
    const token = h.randomId(32), id = h.randomId(9);
    await env.DB.prepare('INSERT INTO desktop_tokens (id, hash, user_id, name, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, await h.sha256(token), claim.user_id, claim.name, h.now(), h.now(), new Date(Date.now() + TOKEN_DAYS * 864e5).toISOString()).run();
    const u = await env.DB.prepare('SELECT id, username, avatar FROM users WHERE id = ?').bind(claim.user_id).first();
    return out({ status: 'ok', token, user: { id: u.id, username: u.username, avatar: u.avatar } });
  }

  // Where to download the app: the installers in R2 (see downloadRoute), or Worker variables DESKTOP_WINDOWS_URL /
  // DESKTOP_MAC_URL if set. Public.
  if (p === '/api/desktop/latest' && m === 'GET') {
    const okUrl = v => (typeof v === 'string' && /^https:\/\/[^\s"<>]+$/.test(v) ? v : null);
    const l = await latest(env);
    return h.json({
      version: env.DESKTOP_VERSION || l.windows?.version || l.mac?.version || null,
      windows: okUrl(env.DESKTOP_WINDOWS_URL) || (l.windows ? '/desktop/download/windows' : null),
      mac: okUrl(env.DESKTOP_MAC_URL) || (l.mac ? '/desktop/download/mac' : null),
    }, 200, { ...cors, 'Cache-Control': 'public, max-age=300' });
  }

  // Reads are limited only at the edge (RL_API, no D1 cost); the D1 counter is kept for writes.
  const u = await tokenUser(req, env, h);
  if (p === '/api/desktop/me' && m === 'GET') return out({ user: { id: u.id, username: u.username, avatar: u.avatar }, device: { id: u.token_id, name: u.device } });
  if (p === '/api/desktop/token' && m === 'DELETE') {
    await env.DB.prepare('DELETE FROM desktop_tokens WHERE id = ?').bind(u.token_id).run();
    return out({ ok: true });
  }
  if (p === '/api/desktop/decks' && m === 'GET') {
    const rows = await env.DB.prepare('SELECT id, name, format, archetype, cards, card_count, side_count, colors, updated_at FROM decks WHERE owner = ? ORDER BY updated_at DESC LIMIT 500').bind(u.id).all();
    return out({ decks: rows.results.map(d => ({ ...d, cards: JSON.parse(d.cards || '[]') })) });
  }
  // Changes since the caller's cursors. `seq` is the server's own order of writes (per user and table), so nothing is
  // missed whatever the computers' clocks say; deletions come back as ids.
  if (p === '/api/desktop/sync' && m === 'GET') {
    const ms0 = intOr(url.searchParams.get('m'), 0), ds0 = intOr(url.searchParams.get('d'), 0);
    const [ms, ds] = await Promise.all([
      env.DB.prepare('SELECT id, data, deleted, seq, updated_at FROM tracked_matches WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 500').bind(u.id, ms0).all(),
      env.DB.prepare('SELECT id, data, deleted, seq, updated_at FROM tracked_drafts WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 100').bind(u.id, ds0).all(),
    ]);
    const live = r => r.results.filter(x => !x.deleted).map(x => JSON.parse(x.data));
    // With when it was deleted: a computer that changed its copy after that keeps it (and its upload wins).
    const gone = r => r.results.filter(x => x.deleted).map(x => ({ id: x.id, at: x.updated_at }));
    const last = (r, d) => (r.results.length ? r.results[r.results.length - 1].seq : d);
    return out({ matches: live(ms), drafts: live(ds), deleted: { matches: gone(ms), drafts: gone(ds) },
      next: { m: last(ms, ms0), d: last(ds, ds0) }, more: ms.results.length === 500 || ds.results.length === 100 });
  }
  if (p === '/api/desktop/sync' && m === 'POST') {
    await h.limit(env, `dsync:${u.id}`, 300, 3600);
    const b = await h.readBody(req);
    const matches = Array.isArray(b.matches) ? b.matches : [], drafts = Array.isArray(b.drafts) ? b.drafts : [];
    if (matches.length > 200 || drafts.length > 20) h.fail(413, 'Send fewer at a time');
    const mi = matches.map(x => matchItem(x, h)), di = drafts.map(x => draftItem(x, h));
    if (mi.length) {
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM tracked_matches WHERE user_id = ? AND deleted = 0').bind(u.id).first();
      if (n + mi.length > MAX_MATCHES) h.fail(409, 'Your tracked match history is full');
    }
    if (di.length) {
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM tracked_drafts WHERE user_id = ? AND deleted = 0').bind(u.id).first();
      if (n + di.length > MAX_DRAFTS) h.fail(409, 'Your tracked draft history is full');
    }
    // Newer copies win: an older one (from a second computer that was offline) never overwrites. Each write that lands
    // takes the next `seq`, which is what other computers pull by.
    const SEQ = t => `(SELECT COALESCE(MAX(seq), 0) + 1 FROM ${t} WHERE user_id = ?)`;
    const stmts = [
      ...mi.map(x => env.DB.prepare(`INSERT INTO tracked_matches (user_id, id, platform, started_at, result, format, deck_id, data, updated_at, seq, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ${SEQ('tracked_matches')}, 0)
        ON CONFLICT(user_id, id) DO UPDATE SET platform = excluded.platform, started_at = excluded.started_at, result = excluded.result, format = excluded.format, deck_id = excluded.deck_id, data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq, deleted = 0
        WHERE excluded.updated_at >= tracked_matches.updated_at`).bind(u.id, x.id, x.platform, x.started_at, x.result, x.format, x.deck_id, x.data, x.updated_at, u.id)),
      ...di.map(x => env.DB.prepare(`INSERT INTO tracked_drafts (user_id, id, platform, started_at, data, updated_at, seq, deleted) VALUES (?, ?, ?, ?, ?, ?, ${SEQ('tracked_drafts')}, 0)
        ON CONFLICT(user_id, id) DO UPDATE SET platform = excluded.platform, started_at = excluded.started_at, data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq, deleted = 0
        WHERE excluded.updated_at >= tracked_drafts.updated_at`).bind(u.id, x.id, x.platform, x.started_at, x.data, x.updated_at, u.id)),
    ];
    const res = stmts.length ? await env.DB.batch(stmts) : [];
    // Only copies that actually landed go on to the deck log: an older copy that lost to a newer one, or one that
    // arrived after the match was deleted (a tombstone is newer), must not rewrite or resurrect the log row.
    for (let i = 0; i < mi.length; i++) if (res[i]?.meta?.changes) await toDeckLog(env, h, u, mi[i], JSON.parse(mi[i].data));
    return out({ ok: true, matches: mi.length, drafts: di.length });
  }
  if ((p.startsWith('/api/desktop/matches/') || p.startsWith('/api/desktop/drafts/')) && m === 'DELETE') {
    const id = decodeURIComponent(p.split('/').pop());
    if (!okId(id)) h.fail(400, 'Bad id');
    const table = p.startsWith('/api/desktop/matches/') ? 'tracked_matches' : 'tracked_drafts';
    // A tombstone, so the user's other computers remove it too; and the row it put in a deck's match log goes.
    await env.DB.prepare(`UPDATE ${table} SET deleted = 1, data = '{}', updated_at = ?, ${table === 'tracked_matches' ? 'deck_id = NULL, ' : ''} seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM ${table} WHERE user_id = ?) WHERE user_id = ? AND id = ?`)
      .bind(Date.now(), u.id, u.id, id).run();
    if (table === 'tracked_matches') await env.DB.prepare('DELETE FROM matches WHERE id = ? AND user_id = ?').bind(await deckLogId(h, u.id, id), u.id).run();
    return out({ ok: true });
  }
  h.fail(404, 'Not found');
}

/**
 * The site's side, with the owner's session (cookie routes inside api()): see and approve a link code, list and
 * remove linked devices. Returns null when the path isn't one of these.
 */
export async function deviceRoutes(req, env, url, p, m, need, h) {
  if (p === '/api/me/devices/link' && m === 'GET') {
    need();
    const code = String(url.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9);
    const row = await env.DB.prepare('SELECT name, created_at, expires_at, user_id FROM desktop_links WHERE code = ?').bind(code).first();
    if (!row || row.expires_at < h.now()) h.fail(404, 'That code has expired. Start linking again from the app.');
    return h.json({ name: row.name, created_at: row.created_at, approved: !!row.user_id });
  }
  if (p === '/api/me/devices/link' && m === 'POST') {
    const u = need();
    await h.limit(env, `dapprove:${u.id}`, 30, 3600);
    const b = await h.readBody(req);
    const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9);
    const row = await env.DB.prepare('SELECT code, user_id, expires_at FROM desktop_links WHERE code = ?').bind(code).first();
    if (!row || row.expires_at < h.now()) h.fail(404, 'That code has expired. Start linking again from the app.');
    if (row.user_id && row.user_id !== u.id) h.fail(409, 'That code was already used.');
    if (b.deny) { await env.DB.prepare('DELETE FROM desktop_links WHERE code = ?').bind(code).run(); return h.json({ ok: true, denied: true }); }
    await env.DB.prepare('UPDATE desktop_links SET user_id = ? WHERE code = ? AND user_id IS NULL').bind(u.id, code).run();
    return h.json({ ok: true });
  }
  if (p === '/api/me/devices' && m === 'GET') {
    const u = need();
    const rows = await env.DB.prepare('SELECT id, name, created_at, last_used_at FROM desktop_tokens WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC').bind(u.id, h.now()).all();
    const counts = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM tracked_matches WHERE user_id = ? AND deleted = 0) AS matches, (SELECT COUNT(*) FROM tracked_drafts WHERE user_id = ? AND deleted = 0) AS drafts').bind(u.id, u.id).first();
    return h.json({ devices: rows.results, tracked: counts });
  }
  let r;
  if ((r = p.match(/^\/api\/me\/devices\/([A-Za-z0-9_-]{6,20})$/)) && m === 'DELETE') {
    const u = need();
    await env.DB.prepare('DELETE FROM desktop_tokens WHERE id = ? AND user_id = ?').bind(r[1], u.id).run();
    return h.json({ ok: true });
  }
  if (p === '/api/me/tracked' && m === 'DELETE') {
    const u = need();
    // Tombstones, not deletes: linked computers pull by `seq`, so it must keep rising (a hard delete would reset it
    // and they'd miss later uploads), and the tombstones tell them to drop their copies. Live rows are renumbered
    // densely above the current max, so seq stays distinct and grows only by the number of rows cleared.
    const wipe = t => env.DB.prepare(`UPDATE ${t} SET deleted = 1, data = '{}', updated_at = ?, ${t === 'tracked_matches' ? 'deck_id = NULL, ' : ''}
      seq = (SELECT COALESCE(MAX(seq), 0) FROM ${t} WHERE user_id = ?) + seq - (SELECT MIN(seq) FROM ${t} WHERE user_id = ? AND deleted = 0) + 1
      WHERE user_id = ? AND deleted = 0 RETURNING id`).bind(Date.now(), u.id, u.id, u.id);
    // Matches first, then the deck-log rows exactly those matches wrote (an upload landing meanwhile is caught here).
    const ids = (await wipe('tracked_matches').all()).results;
    await wipe('tracked_drafts').all();
    const logIds = await Promise.all(ids.map(r => deckLogId(h, u.id, r.id)));
    for (let i = 0; i < logIds.length; i += 50) {
      const part = logIds.slice(i, i + 50);
      await env.DB.prepare(`DELETE FROM matches WHERE user_id = ? AND id IN (${part.map(() => '?').join(',')})`).bind(u.id, ...part).run();
    }
    return h.json({ ok: true });
  }
  return null;
}

/** desktop/latest.json in the DOWNLOADS bucket: { windows: { version, key, name, size, at }, mac: {…} }. */
async function latest(env) {
  try { const o = await env.DOWNLOADS?.get('desktop/latest.json'); return o ? await o.json() : {}; } catch { return {}; }
}

/**
 * GET /desktop/download/windows | /windows/msi | /mac: the newest installer from R2 (private bucket, served only here).
 * Null for any other path.
 */
export async function downloadRoute(req, env, url) {
  const m = url.pathname.match(/^\/desktop\/download\/(windows|mac)(?:\/(msi))?\/?$/);
  if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return null;
  const entry = (await latest(env))[m[1]];
  const file = m[2] ? entry?.extra?.[m[2]] : entry;
  if (!file?.key) return new Response('That installer isn’t available yet.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
  const obj = req.method === 'HEAD' ? await env.DOWNLOADS.head(file.key) : await env.DOWNLOADS.get(file.key);
  if (!obj) return new Response('Not found', { status: 404 });
  const name = String(file.name || file.key.split('/').pop()).replace(/[^\w.-]+/g, '-');
  return new Response(req.method === 'HEAD' ? null : obj.body, { headers: {
    'Content-Type': 'application/octet-stream', 'Content-Length': String(obj.size), 'Content-Disposition': `attachment; filename="${name}"`,
    'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff',
  } });
}

/** Statements that remove every desktop token of a user (sign out everywhere, password reset, account deletion). */
export const revokeDesktop = (env, userId) => env.DB.prepare('DELETE FROM desktop_tokens WHERE user_id = ?').bind(userId);
