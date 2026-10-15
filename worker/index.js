// the75 Worker: the /api/* routes (accounts, decks, comments, reports) on Cloudflare D1.
// Everything else is the static site, served straight from assets without running this code.
import { MIGRATIONS } from './schema.js';
import { ImportError, fetchDeck, listUserDecks, parseLink } from './importers.js';

const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'];
const SESSION_DAYS = 60;
const COOKIE = 't75s';
const now = () => new Date().toISOString();

/* ---------------- helpers ---------------- */
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomId = (bytes = 16) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
const deckId = () => {
  // Short, URL-friendly deck ids like "k3Jq9xT2pL".
  const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(10))].map(b => abc[b % abc.length]).join('');
};
async function sha256(text) { return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); }
const str = (v, max, name) => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') fail(400, `${name} must be text`);
  if (v.length > max) fail(400, `${name} is too long (max ${max})`);
  return v;
};
function cookies(req) {
  const out = {};
  for (const part of (req.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
/** A same-site path to send someone back to after signing in; anything else becomes "/". */
const safePath = p => (typeof p === 'string' && /^\/(?![\/\\])[\x21-\x5b\x5d-\x7e]*$/.test(p) && p.length < 300 ? p : '/');
const cookie = (name, value, maxAge, extra = '') => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}${extra}`;

/* ---------------- passwords (PBKDF2, the strongest Workers allows) ---------------- */
const ITER = 100000;
async function hashPassword(pw, saltB64) {
  const salt = saltB64 ? Uint8Array.from(atob(saltB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((saltB64.length + 3) % 4)), c => c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return `pbkdf2$${ITER}$${b64url(salt)}$${b64url(bits)}`;
}
async function checkPassword(pw, stored) {
  if (!stored) return false;
  const [, , salt, want] = stored.split('$');
  const got = (await hashPassword(pw, salt)).split('$')[3];
  if (got.length !== want.length) return false;
  let diff = 0; for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

/* ---------------- database ---------------- */
let migrated = false;
async function migrate(db) {
  if (migrated) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS _migrations (n INTEGER PRIMARY KEY, at TEXT NOT NULL)').run();
  const done = (await db.prepare('SELECT COALESCE(MAX(n), 0) AS n FROM _migrations').first()).n;
  for (let i = done; i < MIGRATIONS.length; i++) {
    const stmts = MIGRATIONS[i].split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean).map(s => db.prepare(s));
    stmts.push(db.prepare('INSERT INTO _migrations (n, at) VALUES (?, ?)').bind(i + 1, now()));
    // Two cold Workers can race here; whichever loses sees the other's tables and carries on.
    try { await db.batch(stmts); }
    catch (e) {
      // Another Worker may have just applied it. Carry on only if it's recorded as done; otherwise it's a real failure.
      const now2 = (await db.prepare('SELECT COALESCE(MAX(n), 0) AS n FROM _migrations').first()).n;
      if (now2 < i + 1) throw e;
    }
  }
  migrated = true;
}

/** Counts attempts per key and refuses once `max` happen inside `windowSec`. */
async function limit(env, key, max, windowSec) {
  // Record the attempt and count in one batch, so a burst of parallel requests can't all see the old count.
  const t = Math.floor(Date.now() / 1000);
  // Recorded only while under the limit, so refused requests don't extend a lockout.
  const res = await env.DB.prepare('INSERT INTO hits (key, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM hits WHERE key = ? AND at > ?) < ?')
    .bind(key, t, key, t - windowSec, max).run();
  if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM hits WHERE at < ? AND key NOT LIKE 'view:%'").bind(t - 86400).run();
  if (!res.meta.changes) fail(429, 'Too many attempts. Wait a few minutes and try again.');
}
/** Failed attempts only: counted without recording, recorded separately on failure. */
async function recentFails(env, key, windowSec) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?').bind(key, Math.floor(Date.now() / 1000) - windowSec).first();
  return row.n;
}

const publicUser = u => u && ({ id: u.id, username: u.username, bio: u.bio, avatar: u.avatar, created_at: u.created_at });
const selfUser = u => u && ({ ...publicUser(u), email: u.email, is_admin: !!u.is_admin, has_password: !!u.pw_hash, google: !!u.google_sub,
  reg: { first: u.reg_first || '', last: u.reg_last || '', wizards: u.reg_wizards || '' } });

async function currentUser(req, env) {
  const tok = cookies(req)[COOKIE];
  if (!tok) return null;
  const sid = await sha256(tok);
  const row = await env.DB.prepare('SELECT u.* , s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?').bind(sid).first();
  if (!row) return null;
  if (row.expires_at < now()) { await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run(); return null; }
  return row;
}
async function startSession(env, userId) {
  const tok = randomId(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(tok), userId, expires).run();
  return cookie(COOKIE, tok, SESSION_DAYS * 86400);
}

const USERNAME = /^[A-Za-z0-9_]{3,20}$/;
const RESERVED = new Set(['admin', 'administrator', 'the75', 'support', 'moderator', 'mod', 'staff', 'root', 'system', 'me', 'null', 'undefined']);
function checkUsername(name) {
  if (!USERNAME.test(name || '')) fail(400, 'Usernames are 3 to 20 letters, numbers or underscores.');
  if (RESERVED.has(name.toLowerCase())) fail(400, 'That username is taken.');
}
const isUnique = e => /UNIQUE constraint failed/i.test(String(e?.message || e));

/* ---------------- Google sign-in (on once GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set) ---------------- */
const googleOn = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
function googleStart(req, env, url) {
  if (!googleOn(env)) fail(404, 'Google sign-in is not set up yet.');
  const state = randomId(24);
  const next = url.searchParams.get('next') || '/';
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${url.origin}/api/auth/google/callback`, response_type: 'code',
    scope: 'openid email profile', state, prompt: 'select_account',
  });
  const safeNext = safePath(next);
  return new Response(null, { status: 302, headers: [
    ['Location', `https://accounts.google.com/o/oauth2/v2/auth?${q}`],
    ['Set-Cookie', cookie('t75g', `${state}|${safeNext}`, 600)],
  ] });
}
async function googleCallback(req, env, url) {
  if (!googleOn(env)) fail(404, 'Google sign-in is not set up yet.');
  const [state, next = '/'] = (cookies(req).t75g || '').split('|');
  const back = (msg) => new Response(null, { status: 302, headers: [['Location', `/login?error=${encodeURIComponent(msg)}`], ['Set-Cookie', cookie('t75g', '', 0)]] });
  if (!state || state !== url.searchParams.get('state')) return back('That sign-in link expired. Try again.');
  if (url.searchParams.get('error')) return back('Google sign-in was cancelled.');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: url.searchParams.get('code') || '', client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${url.origin}/api/auth/google/callback`, grant_type: 'authorization_code' }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.id_token) return back('Google sign-in failed. Try again.');
  // The token came straight from Google over TLS, so its claims can be read without re-checking the signature.
  const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(tok.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
  if (claims.aud !== env.GOOGLE_CLIENT_ID || !claims.sub) return back('Google sign-in failed. Try again.');
  const email = claims.email_verified ? String(claims.email || '').toLowerCase() : null;
  let user = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ?').bind(claims.sub).first();
  if (!user && email) {
    user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    if (user) {
      // Someone may have signed up with this address and a password without owning it. Google has proven
      // who owns it, so the unverified password and any sessions it opened are dropped.
      const stmts = [env.DB.prepare('UPDATE users SET google_sub = ?, email_verified = 1' + (user.email_verified ? '' : ', pw_hash = NULL') + ' WHERE id = ?').bind(claims.sub, user.id)];
      if (!user.email_verified) stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id));
      await env.DB.batch(stmts);
    }
  }
  if (!user) {
    const id = randomId(12);
    await env.DB.prepare('INSERT INTO users (id, email, email_verified, google_sub) VALUES (?, ?, ?, ?)').bind(id, email, email ? 1 : 0, claims.sub).run();
    user = { id };
  }
  const set = await startSession(env, user.id);
  return new Response(null, { status: 302, headers: [['Location', safePath(next)], ['Set-Cookie', set], ['Set-Cookie', cookie('t75g', '', 0)]] });
}

/* ---------------- decks ---------------- */
const DECK_LIST_COLS = `d.id, d.owner, d.name, d.format, d.description, d.is_public, d.cover, d.colors, d.price, d.card_count, d.side_count,
  d.like_count, d.view_count, d.comment_count, d.featured, d.archetype, d.created_at, d.updated_at, u.username AS owner_name, u.avatar AS owner_avatar`;
const deckOut = (d, full = false) => d && ({
  id: d.id, owner: d.owner, name: d.name, format: d.format, description: d.description, is_public: !!d.is_public,
  cover: d.cover, colors: d.colors, price: d.price, card_count: d.card_count, side_count: d.side_count,
  like_count: d.like_count, view_count: d.view_count, comment_count: d.comment_count, featured: !!d.featured,
  archetype: d.archetype, created_at: d.created_at, updated_at: d.updated_at,
  owner_profile: d.owner_name ? { username: d.owner_name, avatar: d.owner_avatar || '' } : null,
  ...(full ? { primer: d.primer, cards: JSON.parse(d.cards || '[]'), source: d.source } : {}),
});

/** Checks and normalizes the fields a deck save may change. */
function deckPatch(body) {
  const out = {};
  if ('name' in body) { const n = str(body.name, 80, 'Name').trim(); out.name = n || 'Untitled deck'; }
  if ('format' in body) { if (!FORMATS.includes(body.format)) fail(400, 'Unknown format'); out.format = body.format; }
  if ('description' in body) out.description = str(body.description, 500, 'Description');
  if ('primer' in body) out.primer = str(body.primer, 20000, 'Primer');
  if ('is_public' in body) out.is_public = body.is_public ? 1 : 0;
  if ('cover' in body) { const c = str(body.cover, 64, 'Cover'); if (c && !/^[0-9a-f-]{36}$/.test(c)) fail(400, 'Bad cover'); out.cover = c; }
  if ('colors' in body) { const c = str(body.colors, 5, 'Colors'); if (!/^[WUBRG]*$/.test(c)) fail(400, 'Bad colors'); out.colors = c; }
  if ('archetype' in body) out.archetype = str(body.archetype, 60, 'Archetype');
  if ('source' in body) out.source = str(body.source, 200, 'Source');
  if ('price' in body) { const p = Number(body.price); out.price = Number.isFinite(p) && p >= 0 && p < 1e7 ? Math.round(p * 100) / 100 : 0; }
  if ('cards' in body) {
    if (!Array.isArray(body.cards) || body.cards.length > 400) fail(400, 'Too many cards');
    const cards = body.cards.map(e => {
      if (!e || typeof e !== 'object') fail(400, 'Bad card');
      const o = String(e.o || ''), p = String(e.p || ''), n = String(e.n || '').slice(0, 160);
      if (!/^[0-9a-f-]{36}$/.test(o) || (p && !/^[0-9a-f-]{36}$/.test(p))) fail(400, 'Bad card id');
      const q = Math.max(1, Math.min(250, Math.floor(Number(e.q) || 0)));
      const b = ['main', 'side', 'maybe'].includes(e.b) ? e.b : 'main';
      const entry = { o, p, q, b, n };
      if (e.f === 'f' || e.f === 'e') entry.f = e.f;
      return entry;
    });
    const text = JSON.stringify(cards);
    if (text.length > 100000) fail(400, 'Deck is too big');
    out.cards = text;
    out.names = '|' + [...new Set(cards.filter(c => c.b !== 'maybe').map(c => c.n.toLowerCase()))].join('|') + '|';
    out.card_count = cards.filter(c => c.b === 'main').reduce((n, c) => n + c.q, 0);
    out.side_count = cards.filter(c => c.b === 'side').reduce((n, c) => n + c.q, 0);
  }
  return out;
}

async function listDecks(env, url, user) {
  const q = url.searchParams;
  const where = [], args = [];
  const mine = q.get('mine') === '1';
  if (mine) { if (!user) fail(401, 'Sign in first'); where.push('d.owner = ?'); args.push(user.id); }
  else if (q.get('owner')) { where.push('u.username = ? AND d.is_public = 1'); args.push(q.get('owner')); }
  else where.push('d.is_public = 1');
  if (q.get('format') && FORMATS.includes(q.get('format'))) { where.push('d.format = ?'); args.push(q.get('format')); }
  if (q.get('q')) { where.push('(d.name LIKE ? OR d.archetype LIKE ?)'); const s = `%${q.get('q').slice(0, 60).replace(/[%_]/g, '')}%`; args.push(s, s); }
  if (q.get('card')) { where.push('d.names LIKE ?'); args.push(`%|${q.get('card').toLowerCase().slice(0, 160).replace(/[%_]/g, '')}|%`); }
  if (q.get('featured') === '1') where.push('d.featured = 1');
  if (!mine && q.get('complete') !== '0') where.push('d.card_count >= 60');
  const order = { likes: 'd.like_count DESC, d.updated_at DESC', views: 'd.view_count DESC, d.updated_at DESC', new: 'd.created_at DESC' }[q.get('sort')] || 'd.updated_at DESC';
  const per = Math.min(60, Math.max(1, +q.get('per') || 24));
  const page = Math.max(0, +q.get('page') || 0);
  const rows = await env.DB.prepare(`SELECT ${DECK_LIST_COLS} FROM decks d JOIN users u ON u.id = d.owner WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...args, per + 1, page * per).all();
  const list = rows.results.slice(0, per).map(d => deckOut(d));
  return { decks: list, more: rows.results.length > per };
}

async function getDeck(env, id, user) {
  const d = await env.DB.prepare(`SELECT ${DECK_LIST_COLS}, d.primer, d.cards, d.source FROM decks d JOIN users u ON u.id = d.owner WHERE d.id = ?`).bind(id).first();
  if (!d || (!d.is_public && d.owner !== user?.id)) fail(404, 'Deck not found');
  const out = deckOut(d, true);
  if (user && user.id !== d.owner) out.liked = !!(await env.DB.prepare('SELECT 1 FROM likes WHERE user_id = ? AND deck_id = ?').bind(user.id, id).first());
  return out;
}

async function ownDeck(env, id, user) {
  if (!user) fail(401, 'Sign in first');
  const d = await env.DB.prepare('SELECT owner FROM decks WHERE id = ?').bind(id).first();
  if (!d) fail(404, 'Deck not found');
  if (d.owner !== user.id && !user.is_admin) fail(403, 'That isn’t your deck');
}

/* ---------------- router ---------------- */
async function readBody(req) {
  const t = req.headers.get('Content-Type') || '';
  if (!t.includes('application/json')) fail(415, 'Send JSON');
  const text = await req.text();
  if (text.length > 200000) fail(413, 'Too big');
  try { return text ? JSON.parse(text) : {}; } catch { fail(400, 'Bad JSON'); }
}

async function api(req, env, ctx, url) {
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  // Writes must come from our own pages: blocks other sites from using someone's session cookie.
  if (m !== 'GET' && m !== 'HEAD') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) fail(403, 'Cross-site request blocked');
  }
  await migrate(env.DB);
  const user = await currentUser(req, env);
  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  let r;

  if (p === '/api/auth/config' && m === 'GET') return json({ google: googleOn(env) });
  if (p === '/api/auth/me' && m === 'GET') return json({ user: selfUser(user) });
  if (p === '/api/auth/google' && m === 'GET') return googleStart(req, env, url);
  if (p === '/api/auth/google/callback' && m === 'GET') return googleCallback(req, env, url);

  if (p === '/api/auth/signup' && m === 'POST') {
    const b = await readBody(req);
    await limit(env, `signup:${ip}`, 8, 3600);
    const email = str(b.email, 254, 'Email').trim().toLowerCase();
    const username = str(b.username, 20, 'Username').trim();
    const pw = str(b.password, 200, 'Password');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email address.');
    checkUsername(username);
    if (pw.length < 8) fail(400, 'Use at least 8 characters for your password.');
    const id = randomId(12);
    try { await env.DB.prepare('INSERT INTO users (id, email, username, pw_hash) VALUES (?, ?, ?, ?)').bind(id, email, username, await hashPassword(pw)).run(); }
    catch (e) {
      if (!isUnique(e)) throw e;
      const taken = await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
      fail(409, taken ? 'That username is taken.' : 'There’s already an account with that email. Sign in instead.');
    }
    return json({ user: selfUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first()) }, 200, { 'Set-Cookie': await startSession(env, id) });
  }
  if (p === '/api/auth/login' && m === 'POST') {
    const b = await readBody(req);
    const login = str(b.login, 254, 'Email').trim().toLowerCase();
    await limit(env, `login:${ip}`, 20, 900);
    await limit(env, `login:${ip}:${login}`, 8, 900);
    const u = await env.DB.prepare('SELECT * FROM users WHERE email = ? OR username = ?').bind(login, login).first();
    // Across all IPs, an account takes 100 wrong passwords per 15 minutes before pausing password sign-in.
    const failKey = `loginfail:${u ? u.id : login}`;
    if (await recentFails(env, failKey, 900) >= 100) fail(429, 'Too many attempts. Wait a few minutes and try again.');
    const pw = str(b.password, 200, 'Password');
    // Unknown accounts still pay for a hash, so timing doesn't reveal which accounts exist.
    const ok = u?.pw_hash ? await checkPassword(pw, u.pw_hash) : (await hashPassword(pw), false);
    if (!ok) {
      await env.DB.prepare('INSERT INTO hits (key, at) VALUES (?, ?)').bind(failKey, Math.floor(Date.now() / 1000)).run();
      fail(401, u && !u.pw_hash && u.google_sub ? 'This account signs in with Google.' : 'That email or password isn’t right.');
    }
    return json({ user: selfUser(u) }, 200, { 'Set-Cookie': await startSession(env, u.id) });
  }
  if (p === '/api/auth/logout' && m === 'POST') {
    const tok = cookies(req)[COOKIE];
    if (tok) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256(tok)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(COOKIE, '', 0) });
  }

  // Everything below needs to know who's asking only for some routes.
  const need = () => { if (!user) fail(401, 'Sign in first'); return user; };

  if (p === '/api/me' && m === 'PATCH') {
    const u = need(); const b = await readBody(req);
    const sets = [], args = [];
    if ('username' in b) {
      const name = str(b.username, 20, 'Username').trim(); checkUsername(name);
      sets.push('username = ?'); args.push(name);
    }
    if ('bio' in b) { sets.push('bio = ?'); args.push(str(b.bio, 300, 'Bio')); }
    if ('reg' in b && b.reg && typeof b.reg === 'object') {
      const r = b.reg;
      if ('first' in r) { sets.push('reg_first = ?'); args.push(str(r.first, 40, 'First name').trim()); }
      if ('last' in r) { sets.push('reg_last = ?'); args.push(str(r.last, 40, 'Last name').trim()); }
      if ('wizards' in r) { sets.push('reg_wizards = ?'); args.push(str(r.wizards, 100, 'Wizards Account').trim()); }
    }
    if ('avatar' in b) { const a = str(b.avatar, 64, 'Avatar'); if (a && !/^[0-9a-f-]{36}$/.test(a)) fail(400, 'Bad avatar'); sets.push('avatar = ?'); args.push(a); }
    if (sets.length) {
      try { await env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...args, u.id).run(); }
      catch (e) { if (isUnique(e)) fail(409, 'That username is taken.'); throw e; }
    }
    return json({ user: selfUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(u.id).first()) });
  }
  if (p === '/api/me/password' && m === 'POST') {
    const u = need(); const b = await readBody(req);
    await limit(env, `pw:${u.id}`, 10, 3600);
    if (u.pw_hash && !(await checkPassword(str(b.current, 200, 'Password'), u.pw_hash))) fail(401, 'Your current password isn’t right.');
    const pw = str(b.password, 200, 'Password');
    if (pw.length < 8) fail(400, 'Use at least 8 characters for your password.');
    const keep = await sha256(cookies(req)[COOKIE] || '');
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').bind(await hashPassword(pw), u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(u.id, keep),
    ]);
    return json({ ok: true });
  }
  if (p === '/api/me' && m === 'DELETE') {
    const u = need();
    // Likes and comments on other people's decks go with the account, so their counts come down first.
    await env.DB.batch([
      env.DB.prepare('UPDATE decks SET like_count = MAX(0, like_count - (SELECT COUNT(*) FROM likes l WHERE l.deck_id = decks.id AND l.user_id = ?)) WHERE id IN (SELECT deck_id FROM likes WHERE user_id = ?)').bind(u.id, u.id),
      env.DB.prepare('UPDATE decks SET comment_count = MAX(0, comment_count - (SELECT COUNT(*) FROM comments c WHERE c.deck_id = decks.id AND c.user_id = ?)) WHERE id IN (SELECT deck_id FROM comments WHERE user_id = ?)').bind(u.id, u.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(u.id),
    ]);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(COOKIE, '', 0) });
  }

  if ((r = p.match(/^\/api\/users\/([A-Za-z0-9_]{1,20})$/)) && m === 'GET') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(r[1]).first();
    if (!u) fail(404, 'No one by that name');
    const stats = await env.DB.prepare('SELECT COUNT(*) AS decks, COALESCE(SUM(like_count),0) AS likes FROM decks WHERE owner = ? AND is_public = 1').bind(u.id).first();
    return json({ user: publicUser(u), stats });
  }

  if (p === '/api/decks' && m === 'GET') return json(await listDecks(env, url, user));
  if (p === '/api/decks' && m === 'POST') {
    const u = need(); if (!u.username) fail(400, 'Pick a username first');
    await limit(env, `deck:${u.id}`, 60, 3600);
    const b = await readBody(req);
    const d = deckPatch({ name: 'Untitled deck', format: 'modern', ...b });
    const id = deckId();
    const cols = ['id', 'owner', ...Object.keys(d)];
    await env.DB.prepare(`INSERT INTO decks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(id, u.id, ...Object.values(d)).run();
    return json(await getDeck(env, id, u));
  }
  // Moving decks in from other deck builders (see importers.js and src/pages/Import.tsx).
  if (p.startsWith('/api/import/')) {
    const u = need();
    try {
      if (p === '/api/import/deck' && m === 'POST') {
        const b = await readBody(req);
        const link = parseLink(str(b.url, 500, 'Link'));
        if (!link) fail(400, 'That isn’t a deck link we can read. Deck pages from Moxfield, Archidekt, MTGGoldfish (decks or archetypes), TappedOut, Scryfall and TCGplayer work.');
        await limit(env, `import:${u.id}`, 300, 3600);
        return json({ deck: await fetchDeck(link, env) });
      }
      if (p === '/api/import/profile' && m === 'GET') {
        await limit(env, `import-profile:${u.id}`, 30, 3600);
        return json({ decks: await listUserDecks(url.searchParams.get('site') || '', url.searchParams.get('user') || '', env) });
      }
      if (p === '/api/import/config' && m === 'GET') return json({ moxfield: !!env.MOXFIELD_USER_AGENT });
      if (p === '/api/import/sources' && m === 'GET') {
        const rows = await env.DB.prepare("SELECT id, source FROM decks WHERE owner = ? AND source != ''").bind(u.id).all();
        return json({ sources: Object.fromEntries(rows.results.map(r => [r.source, r.id])) });
      }
      if (p === '/api/import/save' && m === 'POST') {
        // Several decks in one request, so moving a whole collection doesn't run into the one-deck-at-a-time limit.
        if (!u.username) fail(400, 'Pick a username first');
        const b = await readBody(req);
        if (!Array.isArray(b.decks) || !b.decks.length || b.decks.length > 10) fail(400, 'Send 1 to 10 decks at a time');
        await limit(env, `import-save:${u.id}`, 60, 86400);
        const rows = b.decks.map(x => deckPatch({ name: 'Imported deck', format: 'modern', is_public: 0, ...(x && typeof x === 'object' ? x : {}) }));
        const ids = rows.map(() => deckId());
        await env.DB.batch(rows.map((d, i) => {
          const cols = ['id', 'owner', ...Object.keys(d)];
          return env.DB.prepare(`INSERT INTO decks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(ids[i], u.id, ...Object.values(d));
        }));
        return json({ ids });
      }
    } catch (e) {
      if (e instanceof ImportError) return json({ error: e.message, code: e.code }, e.status);
      throw e;
    }
    fail(404, 'Not found');
  }
  if ((r = p.match(/^\/api\/decks\/([A-Za-z0-9]{6,16})$/))) {
    const id = r[1];
    if (m === 'GET') return json(await getDeck(env, id, user));
    if (m === 'PATCH') {
      await ownDeck(env, id, user);
      const d = deckPatch(await readBody(req));
      if (Object.keys(d).length) await env.DB.prepare(`UPDATE decks SET ${Object.keys(d).map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...Object.values(d), now(), id).run();
      return json({ ok: true, updated_at: now() });
    }
    if (m === 'DELETE') { await ownDeck(env, id, user); await env.DB.prepare('DELETE FROM decks WHERE id = ?').bind(id).run(); return json({ ok: true }); }
  }
  if ((r = p.match(/^\/api\/decks\/([A-Za-z0-9]{6,16})\/(like|view|feature|comments)$/))) {
    const [, id, what] = r;
    if (what === 'view' && m === 'POST') {
      const deck = await env.DB.prepare('SELECT 1 FROM decks WHERE id = ? AND is_public = 1').bind(id).first();
      if (!deck) return json({ ok: true });
      await limit(env, `views:${ip}`, 120, 3600);
      const key = `view:${await sha256(`${id}:${ip}`)}`;
      // Only the request that actually records this visitor's first view bumps the count.
      const ins = await env.DB.prepare('INSERT INTO hits (key, at) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM hits WHERE key = ?)').bind(key, Math.floor(Date.now() / 1000), key).run();
      if (ins.meta.changes) ctx.waitUntil(env.DB.prepare('UPDATE decks SET view_count = view_count + 1 WHERE id = ? AND is_public = 1').bind(id).run());
      return json({ ok: true });
    }
    if (what === 'like' && (m === 'POST' || m === 'DELETE')) {
      const u = need();
      const deck = await env.DB.prepare('SELECT owner, is_public FROM decks WHERE id = ?').bind(id).first();
      if (!deck || (!deck.is_public && deck.owner !== u.id)) fail(404, 'Deck not found');
      if (m === 'POST') {
        const res = await env.DB.prepare('INSERT OR IGNORE INTO likes (user_id, deck_id) VALUES (?, ?)').bind(u.id, id).run();
        if (res.meta.changes) await env.DB.prepare('UPDATE decks SET like_count = like_count + 1 WHERE id = ?').bind(id).run();
      } else {
        const res = await env.DB.prepare('DELETE FROM likes WHERE user_id = ? AND deck_id = ?').bind(u.id, id).run();
        if (res.meta.changes) await env.DB.prepare('UPDATE decks SET like_count = MAX(0, like_count - 1) WHERE id = ?').bind(id).run();
      }
      return json({ ok: true });
    }
    if (what === 'feature' && m === 'POST') {
      const u = need(); if (!u.is_admin) fail(403, 'Admins only');
      const b = await readBody(req);
      await env.DB.prepare('UPDATE decks SET featured = ? WHERE id = ?').bind(b.on ? 1 : 0, id).run();
      return json({ ok: true });
    }
    if (what === 'comments') {
      const deck = await env.DB.prepare('SELECT owner, is_public FROM decks WHERE id = ?').bind(id).first();
      if (!deck || (!deck.is_public && deck.owner !== user?.id)) fail(404, 'Deck not found');
      if (m === 'GET') {
        const rows = await env.DB.prepare('SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.deck_id = ? ORDER BY c.created_at LIMIT 500').bind(id).all();
        return json({ comments: rows.results.map(c => ({ id: c.id, body: c.body, created_at: c.created_at, user_id: c.user_id, author: { username: c.username, avatar: c.avatar } })) });
      }
      if (m === 'POST') {
        const u = need(); if (!u.username) fail(400, 'Pick a username first');
        await limit(env, `comment:${u.id}`, 30, 3600);
        const body = str((await readBody(req)).body, 2000, 'Comment').trim();
        if (!body) fail(400, 'Write something first');
        const cid = randomId(10);
        await env.DB.batch([
          env.DB.prepare('INSERT INTO comments (id, deck_id, user_id, body) VALUES (?, ?, ?, ?)').bind(cid, id, u.id, body),
          env.DB.prepare('UPDATE decks SET comment_count = comment_count + 1 WHERE id = ?').bind(id),
        ]);
        return json({ comment: { id: cid, body, created_at: now(), user_id: u.id, author: { username: u.username, avatar: u.avatar } } });
      }
    }
  }
  if ((r = p.match(/^\/api\/comments\/([A-Za-z0-9_-]{6,20})$/)) && m === 'DELETE') {
    const u = need();
    const c = await env.DB.prepare('SELECT c.user_id, c.deck_id, d.owner FROM comments c JOIN decks d ON d.id = c.deck_id WHERE c.id = ?').bind(r[1]).first();
    if (!c) fail(404, 'Comment not found');
    if (c.user_id !== u.id && c.owner !== u.id && !u.is_admin) fail(403, 'You can’t delete that comment');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(r[1]),
      env.DB.prepare('UPDATE decks SET comment_count = MAX(0, comment_count - 1) WHERE id = ?').bind(c.deck_id),
    ]);
    return json({ ok: true });
  }

  if (p === '/api/reports' && m === 'POST') {
    const b = await readBody(req);
    if (b.website) return json({ ok: true }); // the hidden field only bots fill in
    await limit(env, `report:${ip}`, 6, 3600);
    const message = str(b.message, 4000, 'Message').trim();
    if (message.length < 5) fail(400, 'Tell us a little more about what happened.');
    await env.DB.prepare('INSERT INTO reports (message, email, page, agent, user_id) VALUES (?, ?, ?, ?, ?)')
      .bind(message, str(b.email, 254, 'Email').trim(), str(b.page, 500, 'Page'), (req.headers.get('User-Agent') || '').slice(0, 300), user?.id || null).run();
    return json({ ok: true });
  }

  if (p.startsWith('/api/admin/')) {
    const u = need(); if (!u.is_admin) fail(403, 'Admins only');
    if (p === '/api/admin/reports' && m === 'GET') {
      const rows = await env.DB.prepare('SELECT r.*, u.username FROM reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.id DESC LIMIT 200').all();
      return json({ reports: rows.results });
    }
    if ((r = p.match(/^\/api\/admin\/reports\/(\d+)$/)) && m === 'PATCH') {
      const status = (await readBody(req)).status;
      if (!['new', 'done', 'ignored'].includes(status)) fail(400, 'Bad status');
      await env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?').bind(status, +r[1]).run();
      return json({ ok: true });
    }
    if (p === '/api/admin/stats' && m === 'GET') {
      const q = s => env.DB.prepare(s).first();
      const [users, decks, pub, comments, reports] = await Promise.all([
        q('SELECT COUNT(*) AS n FROM users'), q('SELECT COUNT(*) AS n FROM decks'), q('SELECT COUNT(*) AS n FROM decks WHERE is_public = 1'),
        q('SELECT COUNT(*) AS n FROM comments'), q("SELECT COUNT(*) AS n FROM reports WHERE status = 'new'"),
      ]);
      const recent = await env.DB.prepare('SELECT username, email, created_at FROM users ORDER BY created_at DESC LIMIT 20').all();
      return json({ users: users.n, decks: decks.n, public_decks: pub.n, comments: comments.n, open_reports: reports.n, recent_users: recent.results });
    }
  }
  fail(404, 'Not found');
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, ctx, url); }
    catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on our end. Try again.' }, 500);
    }
  },
};
