// the75 Worker: the /api/* routes (accounts, decks, comments, reports) on Cloudflare D1.
// Everything else is the static site, served straight from assets without running this code.
import { EVENTS as CALENDAR_EVENTS, toIcs, feedEvents } from '../src/lib/calendar-data.js';
import { MIGRATIONS } from './schema.js';
import { confirmEmail, mailOn, passwordChangedEmail, resetEmail, sendMail, validEmail } from './mail.js';
import { ImportError, fetchDeck, listUserDecks, parseLink } from './importers.js';
import { readShotWithAI, splitUpload } from './shotai.js';
import { locatorApi } from './locator.js';
import { CSP, META_FORMATS, SITE, cardLinks, cardName, decksHub, esc, eventsSitemap, homePage, metaSitemap, seoPage, shellPage, urlset } from './seo.js';
import { pingIndexNow } from './indexnow.js';
import { getReport, listReports, publishReports, reportsRoute } from './reports.js';
import { priceHistory, snapshotPrices } from './prices.js';
import { embedRoute } from './embed.js';
import { previewsApi, syncPreviews } from './previews.js';
import { checkFreshness, freshnessAlert } from './freshness.js';
import { clearHook, getHook, postWatchUpdates, setHook, watchFeed } from './watchparty.js';
import { connectDiscord, discordInteractions, discordLog, discordStatus, disconnectDiscord, ENDPOINT_PATH, registerAsk, setDiscordBudget, setDiscordHome, setDiscordModel, setDiscordSnark, snapshotStandings } from './discordbot.js';
// The Durable Object that runs Discord /ask answers (wrangler.jsonc durable_objects).
export { AskRunner } from './discordbot.js';
import * as bot from './rulesbot.js';
import { listNotes, saveNote } from './judgenotes.js';
import { JUDGE_SETS, VERDICTS } from './judgeset.js';
import { DESKTOP_ORIGINS, desktopApi, desktopCors, deviceRoutes, downloadRoute, revokeDesktop } from './desktop.js';
import { AT, UP, b64urlDecode, b64urlEncode, cborDecode, checkClientData, coseToJwk, parseAuthData, rpIdHashOk, verifyAssertion } from './webauthn.js';

const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern', 'cedh'];
// A "complete" deck, for browsing, search engines and profiles: 60+ main for the 75-card formats; 100 (commander
// included) for cEDH. `a` is the decks table alias with its dot ('d.' or '').
const COMPLETE = (a = 'd.') => `${a}card_count >= (CASE ${a}format WHEN 'cedh' THEN 100 ELSE 60 END)`;
const isComplete = d => d.card_count >= (d.format === 'cedh' ? 100 : 60);
const SESSION_DAYS = 60;
const REPORTS_CRON = '0 6 * * 1'; // Mondays 06:00 UTC: the weekly meta reports (worker/reports.js)
const PREVIEWS_CRON = '17 * * * *'; // hourly: new-set previews from Scryfall (worker/previews.js)
const FRESHNESS_CRON = '23 11 * * *'; // daily 11:23 UTC: email admins if MetaScout's data has gone stale (worker/freshness.js)
const COOKIE = 't75s';
const now = () => new Date().toISOString();

/* ---------------- helpers ---------------- */
// `extra` adds fields to the error's JSON body (e.g. {reauth: true}).
class HttpError extends Error { constructor(status, message, headers, extra) { super(message); this.status = status; this.headers = headers; this.extra = extra; } }
const fail = (status, message, headers, extra) => { throw new HttpError(status, message, headers, extra); };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    // API responses are data, never pages: no sniffing, no framing, nothing runs if one is opened directly.
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'strict-origin-when-cross-origin', ...headers },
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
// After signing in, go back where you were, unless that was a sign-in, forgot, reset or confirm page.
const safePath = p => (typeof p === 'string' && /^\/(?![\/\\])[\x21-\x5b\x5d-\x7e]*$/.test(p) && p.length < 300 && !/^\/(login|signup|forgot|reset|verify-email)(?=[/?#]|$)/.test(p) ? p : '/');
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

/** Counts attempts per key and refuses once `max` happen inside `windowSec`. `cost` counts one request as several attempts.
 *  Returns the rowids of the recorded attempts, so refund() can take back exactly those. */
async function limit(env, key, max, windowSec, cost = 1) {
  // Record the attempt and count in one batch, so a burst of parallel requests can't all see the old count.
  const t = Math.floor(Date.now() / 1000);
  // Recorded only while under the limit, so refused requests don't extend a lockout.
  const res = await env.DB.prepare('INSERT INTO hits (key, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM hits WHERE key = ? AND at > ?) + ? <= ?')
    .bind(key, t, key, t - windowSec, cost, max).run();
  // View de-dup rows (`view:`) outlive the day-long windows; they go after 90 days.
  if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM hits WHERE (at < ? AND key NOT LIKE 'view:%') OR at < ?").bind(t - 86400, t - 90 * 86400).run();
  if (!res.meta.changes) {
    // The oldest attempt still in the window is the first to expire, which is when there's room again.
    const old = await env.DB.prepare('SELECT MIN(at) AS at FROM hits WHERE key = ? AND at > ?').bind(key, t - windowSec).first();
    const wait = old?.at != null ? Math.min(windowSec, Math.max(1, old.at + windowSec - t + 1)) : windowSec;
    fail(429, 'Too many attempts. Wait a few minutes and try again.', { 'Retry-After': String(wait) });
  }
  const ids = [res.meta.last_row_id];
  if (cost > 1) {
    const more = await env.DB.batch(Array.from({ length: cost - 1 }, () => env.DB.prepare('INSERT INTO hits (key, at) VALUES (?, ?)').bind(key, t)));
    for (const r of more) if (r?.meta?.last_row_id != null) ids.push(r.meta.last_row_id);
  }
  return ids;
}
/** Takes back exactly the attempt(s) a limit() call recorded (its returned rowids), so only failures end up counting. */
/** Card-picture reading: everyone signed in. SHOT_AI_PUBLIC = "0" limits it to admins again. */
/** AI features (card-picture reads, Ask a judge) need a confirmed email, so throwaway sign-ups can't spend the API budget. Admins are exempt. */
function needConfirmedEmail(u) {
  if (!u.is_admin && !u.email_verified) fail(403, 'Confirm your email to use AI features.', undefined, { need_email_confirm: true });
}
/** Cloudflare Workers Rate Limiting binding (wrangler.jsonc "ratelimits"), keyed on the caller's address. Fails open if the binding is missing or errors. */
async function edgeLimit(env, binding, key) {
  const b = env[binding];
  if (!b) return;
  let ok = true;
  try { ok = (await b.limit({ key })).success !== false; } catch (e) { console.error('ratelimit', binding, e); }
  if (!ok) fail(429, 'Too many requests. Wait a minute and try again.', { 'Retry-After': '60' });
}
const shotAIFor = (env, u) => !!env.ANTHROPIC_API_KEY && !!u && (!!u.is_admin || env.SHOT_AI_PUBLIC !== '0');
/** Card-picture reads per person per day. */
const SHOT_AI_PER_DAY = 10, SHOT_AI_PER_DAY_ADMIN = 25; // admins get more, for testing
const refund = (env, ids) => ids?.length
  ? env.DB.prepare(`DELETE FROM hits WHERE rowid IN (${ids.map(() => '?').join(',')})`).bind(...ids).run() : Promise.resolve();
const publicUser = u => u && ({ id: u.id, username: u.username, bio: u.bio, avatar: u.avatar, created_at: u.created_at });
// selfUser needs passkey_count from the row; select users with this alongside.
const PK_COUNT = '(SELECT COUNT(*) FROM passkeys pk WHERE pk.user_id = users.id) AS passkey_count';
const selfUser = u => u && ({ ...publicUser(u), email: u.email, email_verified: !!u.email_verified, is_admin: !!u.is_admin, has_password: !!u.pw_hash, google: !!u.google_sub, passkeys: u.passkey_count || 0,
  reg: { first: u.reg_first || '', last: u.reg_last || '', wizards: u.reg_wizards || '' }, hide_spicy: !!u.hide_spicy,
  ...(u.is_admin ? { admin_private: !!u.admin_private } : {}) });
/** An admin who has turned on "Show private decks" in Settings. */
const seesPrivate = u => !!(u?.is_admin && u.admin_private);

async function currentUser(req, env) {
  const tok = cookies(req)[COOKIE];
  if (!tok) return null;
  const sid = await sha256(tok);
  const row = await env.DB.prepare('SELECT users.*, s.expires_at, s.created_at AS session_created_at, ' + PK_COUNT + ' FROM sessions s JOIN users ON users.id = s.user_id WHERE s.id = ?').bind(sid).first();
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
  if (claims.aud !== env.GOOGLE_CLIENT_ID || !claims.sub || (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com')) return back('Google sign-in failed. Try again.');
  const email = claims.email_verified ? String(claims.email || '').toLowerCase() : null;
  let user = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ?').bind(claims.sub).first();
  if (!user && email) {
    user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    if (user) {
      // Someone may have signed up with this address and a password without owning it. Google has proven
      // who owns it, so the unverified password and any sessions it opened are dropped.
      const stmts = [env.DB.prepare('UPDATE users SET google_sub = ?, email_verified = 1' + (user.email_verified ? '' : ', pw_hash = NULL') + ' WHERE id = ?').bind(claims.sub, user.id)];
      // Passkeys too: a squatter could have added one before the real owner showed up.
      if (!user.email_verified) stmts.push(
        env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
        revokeDesktop(env, user.id),
        env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(user.id),
        env.DB.prepare('DELETE FROM webauthn_challenges WHERE user_id = ?').bind(user.id));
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
  ...(full ? { primer: d.primer, cards: JSON.parse(d.cards || '[]'), source: d.source, sbguide: d.sbguide ? JSON.parse(d.sbguide) : null } : {}),
});

/** One match for the log. The result follows the games unless it's an intentional draw (0-0-0 with result D). */
function matchRow(b) {
  const g = v => Math.max(0, Math.min(5, Math.floor(Number(v) || 0)));
  const gw = g(b.gw), gl = g(b.gl), gd = g(b.gd);
  const date = String(b.played_on || '');
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'Bad date');
  const result = gw > gl ? 'W' : gl > gw ? 'L' : 'D';
  return { played_on: date, event: str(b.event, 80, 'Event').trim(), opponent: str(b.opponent, 60, 'Opponent').trim(),
    start: ['play', 'draw'].includes(b.start) ? b.start : '', gw, gl, gd, result, notes: str(b.notes, 500, 'Notes') };
}

/** A sideboard guide: rows (one per opposing archetype) with cards in and out on the play and on the draw. */
function sbGuide(g) {
  if (g === null || g === '') return '';
  if (!g || typeof g !== 'object' || !Array.isArray(g.rows)) fail(400, 'Bad sideboard guide');
  if (g.rows.length > 40) fail(400, 'Too many matchups in the sideboard guide');
  const cards = list => (Array.isArray(list) ? list : []).slice(0, 30).map(e => {
    if (!e || typeof e !== 'object') fail(400, 'Bad sideboard guide');
    return { n: String(e.n || '').slice(0, 160), q: Math.max(1, Math.min(15, Math.floor(Number(e.q) || 1))) };
  }).filter(e => e.n);
  const side = x => ({ in: cards(x?.in), out: cards(x?.out) });
  const rows = g.rows.map(r => {
    if (!r || typeof r !== 'object') fail(400, 'Bad sideboard guide');
    return { name: String(r.name || '').slice(0, 60), arch: Number.isFinite(+r.arch) && r.arch !== null && r.arch !== '' ? Math.floor(+r.arch) : null,
      play: side(r.play), draw: side(r.draw), same: !!r.same, note: String(r.note || '').slice(0, 200) };
  }).filter(r => r.name);
  const text = JSON.stringify({ rows, note: String(g.note || '').slice(0, 300) });
  if (text.length > 40000) fail(400, 'The sideboard guide is too long');
  return text;
}

/** Checks and normalizes the fields a deck save may change. */
function deckPatch(body) {
  const out = {};
  if ('name' in body) { const n = str(body.name, 80, 'Name').trim(); out.name = n || 'Untitled deck'; }
  if ('format' in body) { if (!FORMATS.includes(body.format)) fail(400, 'Unknown format'); out.format = body.format; }
  if ('description' in body) out.description = str(body.description, 500, 'Description');
  if ('primer' in body) out.primer = str(body.primer, 20000, 'Primer');
  if ('sbguide' in body) out.sbguide = sbGuide(body.sbguide);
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
      const b = ['main', 'side', 'maybe', 'cmdr'].includes(e.b) ? e.b : 'main';
      const entry = { o, p, q, b, n };
      if (e.f === 'f' || e.f === 'e') entry.f = e.f;
      return entry;
    });
    const text = JSON.stringify(cards);
    if (text.length > 100000) fail(400, 'Deck is too big');
    out.cards = text;
    out.names = '|' + [...new Set(cards.filter(c => c.b !== 'maybe').map(c => c.n.toLowerCase()))].join('|') + '|';
    // The commander zone (cEDH) counts toward the deck's 100.
    out.card_count = cards.filter(c => c.b === 'main' || c.b === 'cmdr').reduce((n, c) => n + c.q, 0);
    out.side_count = cards.filter(c => c.b === 'side').reduce((n, c) => n + c.q, 0);
  }
  return out;
}

async function listDecks(env, url, user) {
  const q = url.searchParams;
  const where = [], args = [];
  const mine = q.get('mine') === '1';
  if (mine) { if (!user) fail(401, 'Sign in first'); where.push('d.owner = ?'); args.push(user.id); }
  else if (q.get('owner')) { where.push('u.username = ?' + (seesPrivate(user) ? '' : ' AND d.is_public = 1')); args.push(q.get('owner')); }
  else if (q.get('following') === '1') { if (!user) fail(401, 'Sign in first'); where.push('d.is_public = 1 AND d.owner IN (SELECT followee FROM follows WHERE follower = ?)'); args.push(user.id); }
  else if (!seesPrivate(user)) where.push('d.is_public = 1');
  if (q.get('format') && FORMATS.includes(q.get('format'))) { where.push('d.format = ?'); args.push(q.get('format')); }
  if (q.get('q')) { where.push('(d.name LIKE ? OR d.archetype LIKE ?)'); const s = `%${q.get('q').slice(0, 64).replace(/[%_]/g, '')}%`; args.push(s, s); }
  if (q.get('card')) { where.push('d.names LIKE ?'); args.push(`%|${q.get('card').toLowerCase().slice(0, 160).replace(/[%_]/g, '')}|%`); }
  if (q.get('featured') === '1') where.push('d.featured = 1');
  if (!mine && q.get('complete') !== '0') where.push(COMPLETE());
  const order = { likes: 'd.like_count DESC, d.updated_at DESC, d.id DESC', views: 'd.view_count DESC, d.updated_at DESC, d.id DESC', new: 'd.created_at DESC, d.id DESC' }[q.get('sort')] || 'd.updated_at DESC, d.id DESC';
  const per = Math.min(60, Math.max(1, +q.get('per') || 24));
  const page = Math.min(200, Math.max(0, +q.get('page') || 0));
  const rows = await env.DB.prepare(`SELECT ${DECK_LIST_COLS}${mine ? ', d.names' : ''} FROM decks d JOIN users u ON u.id = d.owner WHERE ${where.join(' AND ') || '1'} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...args, per + 1, page * per).all();
  // Your own decks also carry their card names, so My decks can flag cards that stopped being legal.
  const list = rows.results.slice(0, per).map(d => mine ? { ...deckOut(d), names: d.names } : deckOut(d));
  return { decks: list, more: rows.results.length > per };
}

async function getDeck(env, id, user) {
  const d = await env.DB.prepare(`SELECT ${DECK_LIST_COLS}, d.primer, d.cards, d.source, d.sbguide FROM decks d JOIN users u ON u.id = d.owner WHERE d.id = ?`).bind(id).first();
  if (!d || (!d.is_public && d.owner !== user?.id && !seesPrivate(user))) fail(404, 'Deck not found');
  const out = deckOut(d, true);
  if (user && user.id !== d.owner) out.liked = !!(await env.DB.prepare('SELECT 1 FROM likes WHERE user_id = ? AND deck_id = ?').bind(user.id, id).first());
  return out;
}

async function ownDeck(env, id, user) {
  if (!user) fail(401, 'Sign in first');
  const d = await env.DB.prepare('SELECT owner, updated_at FROM decks WHERE id = ?').bind(id).first();
  if (!d) fail(404, 'Deck not found');
  if (d.owner !== user.id && !user.is_admin) fail(403, 'That isn’t your deck');
  return d;
}
const MAX_DECKS = 1000;
/** Refuses when saving `adding` more decks would put the user over the cap. */
async function deckRoom(env, userId, adding = 1) {
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM decks WHERE owner = ?').bind(userId).first();
  if (n + adding > MAX_DECKS) fail(409, 'You’ve reached the 1,000-deck limit');
}

/* ---------------- passkeys (WebAuthn; the crypto is in webauthn.js) ---------------- */
const PASSKEY_MAX = 10;
const CHALLENGE_MS = 5 * 60 * 1000;
const REAUTH_MS = 15 * 60 * 1000;

/** Planting a passkey or a first password is a way to stay in for good, so a stolen session cookie alone mustn't be
 *  enough: these need a sign-in from the last 15 minutes. The client sees `reauth` and offers to sign in again. */
function requireFresh(u, message) {
  if (!(Date.parse(u.session_created_at) > Date.now() - REAUTH_MS)) fail(403, message, undefined, { reauth: true });
  return u;
}

/** Rate-limit bucket for an address: IPv6 users usually get a whole /64, so counting single addresses would let one
 *  person rotate through billions of them. */
function ipBucket(raw) {
  const ip = String(raw || 'local').trim().toLowerCase();
  if (!ip.includes(':')) return ip;
  const v4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return v4[1];
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/* Sign-in challenges are stateless: the id is the challenge and its expiry, signed with a key only the Worker has.
   Nothing is stored until one is used, so there's no shared pool for anyone to fill. */
let hmacKey = null;
function challengeKey(env) {
  hmacKey ||= (async () => {
    let secret = env.WEBAUTHN_SECRET;
    if (!secret) {
      // First use: make a key and keep it in the database. Racing isolates both insert-or-ignore, then read the winner.
      await env.DB.prepare('INSERT OR IGNORE INTO settings (id, webauthn_key) VALUES (1, ?)').bind(randomId(32)).run();
      secret = (await env.DB.prepare('SELECT webauthn_key FROM settings WHERE id = 1').first()).webauthn_key;
    }
    return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  })().catch(e => { hmacKey = null; throw e; });
  return hmacKey;
}
async function signChallenge(env, challenge) {
  const payload = b64urlEncode(new TextEncoder().encode(JSON.stringify({ c: challenge, e: Date.now() + CHALLENGE_MS, k: 'auth' })));
  const mac = await crypto.subtle.sign('HMAC', await challengeKey(env), new TextEncoder().encode(payload));
  return `${payload}.${b64urlEncode(mac)}`;
}
/** The challenge inside a signed id, or null if the id is forged, altered or expired. */
async function openChallenge(env, id) {
  if (typeof id !== 'string' || id.length > 400) return null;
  const [payload, mac, extra] = id.split('.');
  if (!payload || !mac || extra !== undefined) return null;
  try {
    // subtle.verify compares in constant time.
    if (!(await crypto.subtle.verify('HMAC', await challengeKey(env), b64urlDecode(mac), new TextEncoder().encode(payload)))) return null;
    const d = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    return d.k === 'auth' && typeof d.c === 'string' && typeof d.e === 'number' && d.e > Date.now() && d.e <= Date.now() + CHALLENGE_MS ? d : null; // never honour a longer life than we issue
  } catch { return null; }
}
const PASSKEY_FAIL = 'That passkey didn’t work. Try again.';
const PK_ID = /^\/api\/passkeys\/([A-Za-z0-9_-]{1,1400})$/;
const bytesField = (v, name) => { try { return b64urlDecode(v); } catch { fail(400, `${name} is missing`); } };

async function newChallenge(env, userId, kind) {
  const id = randomId(16), challenge = randomId(32);
  // Expired rows go on every insert (indexed, so cheap), which keeps the table to about five minutes of traffic.
  await env.DB.prepare('DELETE FROM webauthn_challenges WHERE expires_at < ?').bind(now()).run();
  // Only registration uses this table: those are per signed-in user and capped by the per-user limit.
  await env.DB.prepare('INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, userId, challenge, kind, new Date(Date.now() + CHALLENGE_MS).toISOString()).run();
  return { id, challenge };
}

async function passkeys(req, env, url, p, m, user, need, net) {
  // The relying party is whatever host served this request, so previews and localhost work as well as the75.gg.
  const rpId = url.hostname;
  let r;
  const fresh = () => requireFresh(need(), 'For your security, sign in again to add a passkey.');

  if (p === '/api/passkeys/register/options' && m === 'POST') {
    const u = fresh();
    await limit(env, `pkreg:${u.id}`, 30, 3600);
    // The handle authenticators store is random, so a passkey never carries the account's real id.
    if (!u.webauthn_id) await env.DB.prepare('UPDATE users SET webauthn_id = ? WHERE id = ? AND webauthn_id IS NULL').bind(randomId(32), u.id).run();
    const handle = (await env.DB.prepare('SELECT webauthn_id FROM users WHERE id = ?').bind(u.id).first()).webauthn_id;
    const { challenge } = await newChallenge(env, u.id, 'reg');
    const existing = (await env.DB.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').bind(u.id).all()).results;
    return json({ options: {
      challenge, rp: { id: rpId, name: 'the75' },
      user: { id: handle, name: u.username || u.email || 'the75 player', displayName: u.username || u.email || 'the75 player' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
      attestation: 'none', timeout: 120000,
      excludeCredentials: existing.map(c => ({ type: 'public-key', id: c.id, ...(c.transports ? { transports: c.transports.split(',') } : {}) })),
    } });
  }

  if (p === '/api/passkeys/register/verify' && m === 'POST') {
    const u = fresh(); const b = await readBody(req);
    const name = str(b.name, 60, 'Name').trim() || 'Passkey';
    const res = b.response || {};
    const clientBytes = bytesField(res.clientDataJSON, 'clientDataJSON');
    const c = checkClientData(clientBytes, 'webauthn.create', url.origin);
    if (!c) fail(400, 'That passkey couldn’t be added. Try again.');
    // Single use: the challenge is gone whether or not the rest checks out.
    const ch = await env.DB.prepare("DELETE FROM webauthn_challenges WHERE challenge = ? AND kind = 'reg' AND user_id = ? RETURNING expires_at").bind(c.challenge, u.id).first();
    if (!ch || ch.expires_at < now()) fail(400, 'That took too long. Try adding the passkey again.');
    let auth, key;
    try {
      const [att] = cborDecode(bytesField(res.attestationObject, 'attestationObject'));
      if (!(att instanceof Map) || !(att.get('authData') instanceof Uint8Array)) throw new Error('bad attestation');
      auth = parseAuthData(att.get('authData'));
      if (!(auth.flags & AT) || !auth.credId) throw new Error('no credential');
      key = coseToJwk(auth.cose);
    } catch { fail(400, 'That passkey couldn’t be added. Your device may not support the kinds of keys the75 uses.'); }
    if (!(await rpIdHashOk(auth, rpId)) || !(auth.flags & UP)) fail(400, 'That passkey couldn’t be added. Try again.');
    const credId = b64urlEncode(auth.credId);
    if (b.id !== credId || (b.rawId !== undefined && b.rawId !== credId)) fail(400, 'That passkey couldn’t be added. Try again.');
    const transports = (Array.isArray(b.transports) ? b.transports : Array.isArray(res.transports) ? res.transports : [])
      .filter(t => typeof t === 'string' && /^[a-z-]{1,20}$/.test(t)).slice(0, 8).join(',');
    // The cap is checked in the insert itself, so parallel adds can't go past it.
    let ins;
    try {
      ins = await env.DB.prepare(`INSERT INTO passkeys (id, user_id, public_key_jwk, alg, sign_count, transports, name) SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE (SELECT COUNT(*) FROM passkeys WHERE user_id = ?) < ?`)
        .bind(credId, u.id, JSON.stringify(key.jwk), key.alg, auth.signCount, transports, name, u.id, PASSKEY_MAX).run();
    } catch (e) {
      // An id that's already saved (on any account) gets the same answer as any other failure: no hint whose it is.
      if (isUnique(e)) fail(400, 'That passkey couldn’t be added. Try again.');
      throw e;
    }
    if (!ins.meta.changes) fail(400, `You can have up to ${PASSKEY_MAX} passkeys. Remove one first.`);
    return json({ passkey: { id: credId, name, created_at: now(), last_used_at: null } });
  }

  if (p === '/api/passkeys/auth/options' && m === 'POST') {
    await limit(env, `pkopt:${net}`, 120, 900);
    const challenge = randomId(32);
    // No allowCredentials: the passkey itself says whose it is, so nobody has to type a username.
    return json({ challengeId: await signChallenge(env, challenge), options: { challenge, rpId, allowCredentials: [], userVerification: 'preferred', timeout: 120000 } });
  }

  if (p === '/api/passkeys/auth/verify' && m === 'POST') {
    const b = await readBody(req);
    const hit = await limit(env, `pkauth:${net}`, 30, 900);
    const res = b.response || {};
    // Every failure gets the same message, so probing can't tell an unknown passkey from a bad signature.
    const no = () => fail(401, PASSKEY_FAIL);
    let clientBytes, authBytes, sig;
    try { clientBytes = b64urlDecode(res.clientDataJSON); authBytes = b64urlDecode(res.authenticatorData); sig = b64urlDecode(res.signature); } catch { no(); }
    if (typeof b.challengeId !== 'string' || typeof b.id !== 'string') no();
    const ch = await openChallenge(env, b.challengeId);
    if (!ch) no();
    const c = checkClientData(clientBytes, 'webauthn.get', url.origin);
    if (!c || c.challenge !== ch.c) no();
    // Single use: the first verify of a challenge records it, and any later one hits the primary key.
    const t = Date.now();
    await env.DB.prepare('DELETE FROM webauthn_used WHERE expires_at < ?').bind(t).run();
    try { await env.DB.prepare('INSERT INTO webauthn_used (challenge, expires_at) VALUES (?, ?)').bind(ch.c, ch.e).run(); }
    catch (e) { if (isUnique(e)) no(); throw e; }
    const pk = await env.DB.prepare('SELECT pk.*, u.webauthn_id FROM passkeys pk JOIN users u ON u.id = pk.user_id WHERE pk.id = ?').bind(b.id).first();
    if (!pk) no();
    if (res.userHandle != null && res.userHandle !== '' && res.userHandle !== pk.webauthn_id) no();
    let auth; try { auth = parseAuthData(authBytes); } catch { no(); }
    if (!(await rpIdHashOk(auth, rpId)) || !(auth.flags & UP)) no();
    if (!(await verifyAssertion(JSON.parse(pk.public_key_jwk), pk.alg, authBytes, clientBytes, sig))) no();
    // Once a key has counted, the count must keep rising: a lower (or zero) one means two copies of the key exist.
    // Keys that always send 0 (many synced passkeys) are fine.
    if ((pk.sign_count > 0 || auth.signCount > 0) && auth.signCount <= pk.sign_count) no();
    // Compare-and-set, so two racing sign-ins with the same counter can't both pass.
    const upd = await env.DB.prepare('UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ? AND sign_count = ?').bind(auth.signCount, now(), pk.id, pk.sign_count).run();
    if (!upd.meta.changes) no();
    await refund(env, hit);
    const u = await env.DB.prepare(`SELECT *, ${PK_COUNT} FROM users WHERE id = ?`).bind(pk.user_id).first();
    return json({ user: selfUser(u) }, 200, { 'Set-Cookie': await startSession(env, u.id) });
  }

  if (p === '/api/passkeys' && m === 'GET') {
    const u = need();
    const { results } = await env.DB.prepare('SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at').bind(u.id).all();
    return json({ passkeys: results });
  }
  if ((r = p.match(PK_ID)) && (m === 'PATCH' || m === 'DELETE')) {
    const u = need();
    const pk = await env.DB.prepare('SELECT id FROM passkeys WHERE id = ? AND user_id = ?').bind(r[1], u.id).first();
    if (!pk) fail(404, 'That passkey isn’t on your account.');
    if (m === 'PATCH') {
      const b = await readBody(req);
      const name = str(b.name, 60, 'Name').trim();
      if (!name) fail(400, 'Give the passkey a name.');
      await env.DB.prepare('UPDATE passkeys SET name = ? WHERE id = ?').bind(name, pk.id).run();
      return json({ ok: true });
    }
    // Leave at least one way back in. The count check and delete run together, so two parallel deletes can't both pass.
    const res = await env.DB.prepare(`DELETE FROM passkeys WHERE id = ? AND (
        (SELECT pw_hash IS NOT NULL OR google_sub IS NOT NULL FROM users WHERE id = ?)
        OR (SELECT COUNT(*) FROM passkeys WHERE user_id = ?) > 1)`).bind(pk.id, u.id, u.id).run();
    if (!res.meta.changes) fail(400, 'Add another way to sign in before removing your last passkey.');
    return json({ ok: true });
  }
  fail(404, 'Not found');
}

/* ---------------- emailed links (password reset, email confirmation) ---------------- */
const RESET_MS = 60 * 60 * 1000, CONFIRM_MS = 24 * 60 * 60 * 1000;
const RESET_FAIL = 'That reset link has expired or was already used. Request a new one.';
const CONFIRM_FAIL = 'That confirmation link has expired or was already used.';
/** Runs mail work after the response, so how long a request takes says nothing about whether an account exists. */
const later = (ctx, work) => ctx.waitUntil(work().catch(e => console.error('mail', e)));
/** Daily sending budgets, kept apart so a flood of sign-ups can't use up the mail that password resets need. */
// Resend's free plan sends 100 a day: resets get the larger share so sign-up confirmations can never starve them.
const MAIL_BUDGETS = { reset: 60, confirm: 30 };
/** Hits `limit` without failing the request: true if there was room. Used for caps that should skip mail quietly. */
async function room(env, key, max, windowSec) {
  try { await limit(env, key, max, windowSec); return true; }
  catch (e) { if (e instanceof HttpError && e.status === 429) return false; throw e; }
}
/** Sends one email against a budget ('reset' or 'confirm'). Returns true only if it was handed to the mail server;
 *  a full budget or a failed send is logged and returns false (the request already got its identical answer). */
async function deliver(env, budget, msg) {
  if (!(await room(env, `mail:${budget}`, MAIL_BUDGETS[budget], 86400))) { console.error(`mail: daily ${budget} budget (${MAIL_BUDGETS[budget]}) reached, not sending`); return false; }
  try { return await sendMail(env, msg); }
  catch (e) { console.error(`mail: ${budget} send failed`, e); return false; }
}

/** Sends a confirmation link. `net` (sign-ups only) caps how many one network can trigger a day. */
async function sendConfirmation(env, userId, email, net) {
  if (net && !(await room(env, `confirm-day:${net}`, 20, 86400))) { console.error(`mail: confirm-day limit reached for ${net}, not sending`); return; }
  const token = randomId(32), hash = await sha256(token), t = Date.now();
  await env.DB.prepare('INSERT INTO email_tokens (token_hash, user_id, email, expires_at) VALUES (?, ?, ?, ?)').bind(hash, userId, email, new Date(t + CONFIRM_MS).toISOString()).run();
  // Links always point at the real site, never at whatever Host a request claimed.
  // Older links are dropped only once the new one is on its way, so a failed send leaves the last one working.
  if (await deliver(env, 'confirm', { to: email, ...confirmEmail(`${SITE}/verify-email?token=${token}`) }))
    // Only links issued before this one (insertion order, exact even within a millisecond): two sends racing
    // must never delete each other's link.
    await env.DB.prepare('DELETE FROM email_tokens WHERE (user_id = ? AND rowid < (SELECT rowid FROM email_tokens WHERE token_hash = ?)) OR expires_at < ?').bind(userId, hash, new Date(t).toISOString()).run();
}


async function readBody(req) {
  // The media type must be exactly JSON (a plain form post can't send that without a CORS preflight).
  if (!/^application\/json\s*(;\s*charset=[^;]+)?$/i.test((req.headers.get('Content-Type') || '').trim())) fail(415, 'Send JSON');
  if (Number(req.headers.get('Content-Length')) > 200000) fail(413, 'Too big');
  const text = await req.text();
  if (text.length > 200000) fail(413, 'Too big');
  try { return text ? JSON.parse(text) : {}; } catch { fail(400, 'Bad JSON'); }
}

async function api(req, env, ctx, url) {
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  // Writes must come from our own pages: blocks other sites from using someone's session cookie.
  // Browsers always send one of these two on a cross-site write; a request with neither isn't from a page of ours.
  if (m !== 'GET' && m !== 'HEAD') {
    const origin = req.headers.get('Origin');
    if (origin ? origin !== url.origin : req.headers.get('Sec-Fetch-Site') !== 'same-origin') fail(403, 'Cross-site request blocked');
  }
  const ip = req.headers.get('CF-Connecting-IP') || 'local';
  // Per-address edge limit on routes that write to D1 or call other sites, before any D1 read (fails open without the binding).
  if ((m !== 'GET' && m !== 'HEAD') || p === '/api/locator/events' || p === '/api/import/profile') await edgeLimit(env, 'RL_API', ip);
  await migrate(env.DB);
  const user = await currentUser(req, env);
  const net = ipBucket(ip); // for sign-in limits: the address's /64 on IPv6
  let r;

  // Watch party feed for MetaScout's pairing poster (worker/watchparty.js): the watch list and webhook, key required.
  if (p === '/api/watch/feed' && m === 'GET') {
    await limit(env, `watchfeed:${net}`, 120, 3600);
    const feed = await watchFeed(env.DB, req.headers.get('x-watch-key'));
    if (!feed) fail(401, 'Not allowed');
    return json(feed, 200, { 'Cache-Control': 'no-store' });
  }
  // Toolbox → Event locator (worker/locator.js): RCQs and Store Championships near a place, from Wizards' locator.
  if (p === '/api/locator/events' && m === 'GET') {
    await limit(env, `locator:${net}`, 60, 600);
    const r = await locatorApi(url);
    return json(r.body, r.status, r.status === 200 ? { 'Cache-Control': 'private, max-age=300' } : {});
  }
  // Weekly meta reports (worker/reports.js), for the app's /reports pages.
  if (p === '/api/reports' && m === 'GET') {
    const f = url.searchParams.get('format');
    return json({ reports: await listReports(env, META_FORMATS.includes(f) ? f : null, 60) }, 200, { 'Cache-Control': 'public, max-age=600' });
  }
  if ((r = p.match(/^\/api\/reports\/([a-z]+)\/(latest|\d{4}-\d{2}-\d{2})$/)) && m === 'GET') {
    const report = await getReport(env, r[1], r[2]);
    if (!report) fail(404, 'No report for that week yet.');
    return json({ report }, 200, { 'Cache-Control': 'public, max-age=600' });
  }
  if (p === '/api/auth/config' && m === 'GET') return json({ google: googleOn(env), email: mailOn(env) });
  if (p === '/api/auth/me' && m === 'GET') return json({ user: selfUser(user) });
  if (p === '/api/auth/google' && m === 'GET') return googleStart(req, env, url);
  if (p === '/api/auth/google/callback' && m === 'GET') return googleCallback(req, env, url);

  if (p === '/api/auth/signup' && m === 'POST') {
    const b = await readBody(req);
    await limit(env, `signup:${net}`, 30, 3600);
    const email = str(b.email, 254, 'Email').trim().toLowerCase();
    const username = str(b.username, 20, 'Username').trim();
    const pw = str(b.password, 200, 'Password');
    if (!validEmail(email)) fail(400, 'Enter a valid email address.');
    checkUsername(username);
    if (pw.length < 8) fail(400, 'Use at least 8 characters for your password.');
    const id = randomId(12);
    try { await env.DB.prepare('INSERT INTO users (id, email, username, pw_hash) VALUES (?, ?, ?, ?)').bind(id, email, username, await hashPassword(pw)).run(); }
    catch (e) {
      if (!isUnique(e)) throw e;
      const taken = await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
      fail(409, taken ? 'That username is taken.' : 'There’s already an account with that email. Sign in instead.');
    }
    if (mailOn(env)) later(ctx, () => sendConfirmation(env, id, email, net));
    return json({ user: selfUser(await env.DB.prepare(`SELECT *, ${PK_COUNT} FROM users WHERE id = ?`).bind(id).first()) }, 200, { 'Set-Cookie': await startSession(env, id) });
  }
  if (p === '/api/auth/forgot' && m === 'POST') {
    const b = await readBody(req);
    const email = str(b.email, 254, 'Email').trim().toLowerCase();
    if (!validEmail(email)) fail(400, 'Enter a valid email address.');
    await limit(env, `forgot:${net}`, 10, 3600);
    const who = await sha256(email);
    await limit(env, `forgot:${who}`, 3, 3600);
    await limit(env, `forgot-day:${who}`, 5, 86400);
    // Same answer, same work before answering, whether or not the account exists: the lookup happens afterwards.
    if (mailOn(env)) later(ctx, async () => {
      const u = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?').bind(email).first();
      if (!u) return;
      const token = randomId(32), hash = await sha256(token), t = Date.now();
      await env.DB.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(hash, u.id, new Date(t + RESET_MS).toISOString()).run();
      // Only the newest link works, but older ones (and anyone's expired ones) go only once this one is sent:
      // if the send fails or the budget is spent, the last link that did arrive still works.
      if (await deliver(env, 'reset', { to: u.email, ...resetEmail(`${SITE}/reset?token=${token}`) }))
        // Only links issued before this one (insertion order, exact even within a millisecond): two requests
        // racing must never delete each other's link.
        await env.DB.prepare('DELETE FROM password_resets WHERE (user_id = ? AND used_at IS NULL AND rowid < (SELECT rowid FROM password_resets WHERE token_hash = ?)) OR expires_at < ?').bind(u.id, hash, new Date(t).toISOString()).run();
    });
    return json({ ok: true });
  }
  if (p === '/api/auth/reset' && m === 'POST') {
    const b = await readBody(req);
    await limit(env, `reset:${net}`, 30, 3600);
    const token = str(b.token, 100, 'Token');
    const pw = str(b.password, 200, 'Password');
    // Checked before the token is spent, so a too-short password doesn't burn the link.
    if (pw.length < 8) fail(400, 'Use at least 8 characters for your password.');
    if (!token) fail(400, RESET_FAIL);
    const hash = await hashPassword(pw);
    // Spending the token is one statement, so two clicks of the same link can't both get through.
    const row = await env.DB.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id')
      .bind(now(), await sha256(token), now()).first();
    if (!row) fail(400, RESET_FAIL);
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(row.user_id).first();
    if (!u) fail(400, RESET_FAIL);
    // The inbox is proven now. A reset is a full recovery: every session and every passkey goes, since whoever had
    // the account may have added one, and a passkey would outlive the new password.
    const [, , , gone] = await env.DB.batch([
      env.DB.prepare('UPDATE users SET pw_hash = ?, email_verified = 1 WHERE id = ?').bind(hash, u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL').bind(u.id),
      env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM webauthn_challenges WHERE user_id = ?').bind(u.id),
      revokeDesktop(env, u.id),
    ]);
    const removed = gone?.meta?.changes || 0;
    if (u.email) later(ctx, () => deliver(env, 'reset', { to: u.email, ...passwordChangedEmail(SITE, removed) }));
    const set = await startSession(env, u.id);
    return json({ user: selfUser(await env.DB.prepare(`SELECT *, ${PK_COUNT} FROM users WHERE id = ?`).bind(u.id).first()), removed_passkeys: removed }, 200, { 'Set-Cookie': set });
  }
  if (p === '/api/auth/verify-email' && m === 'POST') {
    const b = await readBody(req);
    await limit(env, `verify:${net}`, 30, 3600);
    const token = str(b.token, 100, 'Token');
    if (!token) fail(400, CONFIRM_FAIL);
    const row = await env.DB.prepare('UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id, email')
      .bind(now(), await sha256(token), now()).first();
    if (!row) fail(400, CONFIRM_FAIL);
    // Only if the account still has the address the link was sent to.
    const res = await env.DB.prepare('UPDATE users SET email_verified = 1 WHERE id = ? AND email = ?').bind(row.user_id, row.email).run();
    if (!res.meta.changes) fail(400, CONFIRM_FAIL);
    return json({ ok: true });
  }
  if (p === '/api/auth/login' && m === 'POST') {
    const b = await readBody(req);
    const login = str(b.login, 254, 'Email').trim().toLowerCase();
    // Counted up front so parallel guesses can't slip past, then taken back on success: only failures count.
    // Per IP (and per IP + account) only; a global per-account lock would let anyone lock a victim out.
    const ipHit = await limit(env, `login:${net}`, 20, 900);
    let loginHit;
    try { loginHit = await limit(env, `login:${net}:${login}`, 8, 900); } catch (e) { await refund(env, ipHit); throw e; }
    const u = await env.DB.prepare(`SELECT *, ${PK_COUNT} FROM users WHERE email = ? OR username = ?`).bind(login, login).first();
    const pw = str(b.password, 200, 'Password');
    // Unknown accounts still pay for a hash, so timing doesn't reveal which accounts exist.
    const ok = u?.pw_hash ? await checkPassword(pw, u.pw_hash) : (await hashPassword(pw), false);
    if (!ok) fail(401, u && !u.pw_hash && u.google_sub ? 'This account signs in with Google.' : 'That email or password isn’t right.');
    await refund(env, ipHit); await refund(env, loginHit);
    return json({ user: selfUser(u) }, 200, { 'Set-Cookie': await startSession(env, u.id) });
  }
  if (p === '/api/auth/logout' && m === 'POST') {
    const tok = cookies(req)[COOKIE];
    if (tok) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256(tok)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(COOKIE, '', 0) });
  }

  // Everything below needs to know who's asking only for some routes.
  const need = () => { if (!user) fail(401, 'Sign in first'); return user; };

  if (p.startsWith('/api/passkeys')) return passkeys(req, env, url, p, m, user, need, net);
  if (p.startsWith('/api/me/devices') || p === '/api/me/tracked') {
    const res = await deviceRoutes(req, env, url, p, m, need, { json, fail, readBody, limit, now, sha256 });
    if (res) return res;
  }

  // Ask a judge (worker/rulesbot.js). Signed in only; each part has an Admin switch, and a daily budget covers both.
  if (p === '/api/rules/ai' && m === 'GET') {
    const st = env.ANTHROPIC_API_KEY ? await bot.settings(env.DB) : null;
    const on = k => !!st && (st[k] === '1' || !!user?.is_admin);
    return json({ cr: on('cr_public'), policy: on('policy_public'), signedIn: !!user, beta: { cr: st?.cr_public !== '1', policy: st?.policy_public !== '1' } }, 200, { 'Cache-Control': 'no-store' });
  }
  if ((p === '/api/rules/ai/ask' || p === '/api/rules/ai/policy') && m === 'POST') {
    const u = need();
    if (!env.ANTHROPIC_API_KEY) fail(503, 'Ask a judge isn’t switched on.');
    const st = await bot.settings(env.DB);
    const scope = p.endsWith('/ask') ? 'cr' : 'policy';
    if (st[scope === 'cr' ? 'cr_public' : 'policy_public'] !== '1' && !u.is_admin) fail(503, 'Ask a judge isn’t switched on yet.');
    const b = await readBody(req);
    const question = String((scope === 'cr' ? b.question : b.situation) || '').trim();
    if (question.length < 12) fail(400, scope === 'cr' ? 'Ask a full question.' : 'Describe what happened.');
    if (question.length > 2000) fail(400, 'Keep it under 2,000 characters.');
    const c = await bot.loadCorpus(env);
    if (scope === 'cr') {
      const hit = await bot.cachedOnly(env.DB, c, question);
      if (hit) { await bot.logUse(env.DB, { user: u.id, scope, kind: 'answer', cached: true }); return json(hit); }
    }
    const answers = scope === 'policy' && Array.isArray(b.answers) ? b.answers.slice(0, 6).map(a => ({ question: String(a?.question || '').slice(0, 300), answer: String(a?.answer || '').slice(0, 500) })).filter(a => a.answer) : [];
    const rule = scope === 'cr' || b.skip || Number(b.round) >= 2;
    needConfirmedEmail(u);
    const perUser = Math.max(1, Number(st.per_user_daily) || 15);
    try { await limit(env, `rulesai:${rule ? 'rule' : 'intake'}:${u.id}`, u.is_admin ? 500 : rule ? perUser : perUser * 3, 86400); }
    catch (e) { if (e instanceof HttpError && e.status === 429) fail(429, `You’ve used today’s ${perUser} questions. Try again tomorrow.`); throw e; }
    // Reserve an estimated cost in the log atomically (only while the day's total plus the estimate fits the budget), so parallel calls
    // can't all pass the check; the row is corrected to the real cost afterwards, or removed if the call fails.
    let hold = null;
    if (!u.is_admin) {
      hold = await bot.reserve(env.DB, { user: u.id, scope, est: rule ? 0.3 : 0.05, budget: Number(st.daily_budget || 5) });
      if (!hold) fail(503, 'Ask a judge has reached today’s limit. Try again tomorrow.');
    }
    let r;
    try {
      if (scope === 'cr') r = await bot.askRules(env, c, question);
      else if (!rule) { r = await bot.intake(env, c, question, answers); if (r.ready) r = { ...(await bot.council(env, c, question, answers)), intakeCost: r.cost }; }
      else r = await bot.council(env, c, question, answers);
    } catch (e) { if (hold) await bot.release(env.DB, hold).catch(() => {}); throw e; }
    const spent = (r.cost || 0) + (r.intakeCost || 0);
    if (hold) await bot.settle(env.DB, hold, { kind: r.questions ? 'intake' : 'answer', cost: spent });
    else await bot.logUse(env.DB, { user: u.id, scope, kind: r.questions ? 'intake' : 'answer', cost: spent });
    const { steps, bad, ...out } = r;
    return json(u.is_admin ? { ...out, cost: spent, steps, bad } : out);
  }


  if (p === '/api/me' && m === 'PATCH') {
    const u = need(); const b = await readBody(req);
    const sets = [], args = [];
    if ('username' in b) {
      const name = str(b.username, 20, 'Username').trim(); checkUsername(name);
      sets.push('username = ?'); args.push(name);
    }
    if ('bio' in b) { sets.push('bio = ?'); args.push(str(b.bio, 300, 'Bio')); }
    if ('hide_spicy' in b) { sets.push('hide_spicy = ?'); args.push(b.hide_spicy ? 1 : 0); }
    if ('admin_private' in b) { if (!u.is_admin) fail(403, 'Admins only'); sets.push('admin_private = ?'); args.push(b.admin_private ? 1 : 0); }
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
    return json({ user: selfUser(await env.DB.prepare(`SELECT *, ${PK_COUNT} FROM users WHERE id = ?`).bind(u.id).first()) });
  }
  if (p === '/api/me/password' && m === 'POST') {
    const u = need(); const b = await readBody(req);
    await limit(env, `pw:${u.id}`, 10, 3600);
    // A first password on a Google- or passkey-only account is a new way in, so it needs a recent sign-in too.
    if (!u.pw_hash) requireFresh(u, 'For your security, sign in again to set a password.');
    if (u.pw_hash && !(await checkPassword(str(b.current, 200, 'Password'), u.pw_hash))) fail(401, 'Your current password isn’t right.');
    const pw = str(b.password, 200, 'Password');
    if (pw.length < 8) fail(400, 'Use at least 8 characters for your password.');
    const keep = await sha256(cookies(req)[COOKIE] || '');
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').bind(await hashPassword(pw), u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(u.id, keep),
      revokeDesktop(env, u.id),
    ]);
    // Passkeys survive a password change, so the owner is shown how many there are in case one isn't theirs.
    return json({ ok: true, passkeys: u.passkey_count || 0 });
  }
  if (p === '/api/me/verify-email/resend' && m === 'POST') {
    const u = need();
    if (u.email_verified) fail(400, 'Your email is already confirmed.');
    if (!u.email) fail(400, 'There’s no email on your account.');
    await limit(env, `confirm:${u.id}`, 3, 3600);
    if (mailOn(env)) later(ctx, () => sendConfirmation(env, u.id, u.email));
    return json({ ok: true });
  }
  // Your data: everything stored about your account, as one JSON file (passwords and keys only as "set"/"not set").
  if (p === '/api/me/export' && m === 'GET') {
    const u = need();
    await limit(env, `export:${u.id}`, 10, 3600);
    const q = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then(r => r.results);
    const [decks, matches, likes, following, followers, comments, passkeys, reports, devices, tracked, drafts] = await Promise.all([
      q('SELECT id, name, format, description, primer, sbguide, cards, is_public, archetype, source, cover, created_at, updated_at FROM decks WHERE owner = ? ORDER BY created_at', u.id),
      q('SELECT m.deck_id, d.name AS deck, m.played_on, m.event, m.opponent, m.start, m.gw, m.gl, m.gd, m.result, m.notes, m.created_at FROM matches m JOIN decks d ON d.id = m.deck_id WHERE m.user_id = ? ORDER BY m.created_at', u.id),
      q('SELECT l.deck_id, d.name AS deck FROM likes l LEFT JOIN decks d ON d.id = l.deck_id WHERE l.user_id = ?', u.id),
      q('SELECT x.username, f.created_at FROM follows f JOIN users x ON x.id = f.followee WHERE f.follower = ?', u.id),
      q('SELECT COUNT(*) AS n FROM follows WHERE followee = ?', u.id),
      q('SELECT c.deck_id, c.body, c.created_at FROM comments c WHERE c.user_id = ? ORDER BY c.created_at', u.id),
      q('SELECT name, created_at, last_used_at FROM passkeys WHERE user_id = ?', u.id),
      q('SELECT message, email, page, created_at FROM reports WHERE user_id = ? ORDER BY created_at', u.id),
      q('SELECT name, created_at, last_used_at FROM desktop_tokens WHERE user_id = ?', u.id),
      q('SELECT data FROM tracked_matches WHERE user_id = ? AND deleted = 0 ORDER BY started_at', u.id),
      q('SELECT data FROM tracked_drafts WHERE user_id = ? AND deleted = 0 ORDER BY started_at', u.id),
    ]);
    const body = {
      exported_at: now(),
      account: { id: u.id, email: u.email, email_verified: !!u.email_verified, username: u.username, bio: u.bio, avatar_card: u.avatar, created_at: u.created_at,
        password: u.pw_hash ? 'set (stored only as a salted hash)' : 'not set', google_sign_in: u.google_sub ? 'linked' : 'not linked',
        registration_sheet: { first_name: u.reg_first, last_name: u.reg_last, wizards_account: u.reg_wizards }, settings: { hide_spicy: !!u.hide_spicy } },
      decks: decks.map(d => ({ ...d, is_public: !!d.is_public, cards: JSON.parse(d.cards || '[]'), sbguide: d.sbguide ? JSON.parse(d.sbguide) : null })),
      match_log: matches, likes, following, followers: followers[0]?.n || 0, comments, passkeys, reports_sent: reports,
      desktop: { linked_devices: devices, tracked_matches: tracked.map(x => JSON.parse(x.data)), tracked_drafts: drafts.map(x => JSON.parse(x.data)) },
    };
    return new Response(JSON.stringify(body, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="the75-data-${(u.username || 'account').replace(/[^A-Za-z0-9_-]/g, '')}.json"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  // Sign out everywhere: ends every session for this account, this one included.
  if (p === '/api/me/sessions' && m === 'DELETE') {
    const u = need();
    await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id), revokeDesktop(env, u.id)]);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(COOKIE, '', 0) });
  }
  if (p === '/api/me' && m === 'DELETE') {
    const u = need();
    // Likes and comments on other people's decks go with the account, so their counts come down first.
    await env.DB.batch([
      env.DB.prepare('UPDATE decks SET like_count = MAX(0, like_count - (SELECT COUNT(*) FROM likes l WHERE l.deck_id = decks.id AND l.user_id = ?)) WHERE id IN (SELECT deck_id FROM likes WHERE user_id = ?)').bind(u.id, u.id),
      env.DB.prepare('UPDATE decks SET comment_count = MAX(0, comment_count - (SELECT COUNT(*) FROM comments c WHERE c.deck_id = decks.id AND c.user_id = ?)) WHERE id IN (SELECT deck_id FROM comments WHERE user_id = ?)').bind(u.id, u.id),
      env.DB.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM webauthn_challenges WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM email_tokens WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM matches WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM follows WHERE follower = ? OR followee = ?').bind(u.id, u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
      revokeDesktop(env, u.id),
      env.DB.prepare('DELETE FROM desktop_links WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM tracked_matches WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM tracked_drafts WHERE user_id = ?').bind(u.id),
      env.DB.prepare('UPDATE reports SET user_id = NULL WHERE user_id = ?').bind(u.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(u.id),
    ]);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(COOKIE, '', 0) });
  }

  // Top bar search on /decks: brewers by username. Only people with a public, complete deck show up.
  if (p === '/api/users' && m === 'GET') {
    const s = (url.searchParams.get('q') || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 20);
    if (s.length < 2) return json({ users: [] });
    const like = s.replace(/_/g, '\\_');
    const rows = await env.DB.prepare(`SELECT u.username, u.avatar, COUNT(d.id) AS decks FROM users u JOIN decks d ON d.owner = u.id AND d.is_public = 1 AND ${COMPLETE()}
      WHERE u.username LIKE ? ESCAPE '\\' GROUP BY u.id ORDER BY (u.username LIKE ? ESCAPE '\\') DESC, decks DESC, u.username LIMIT 6`).bind(`%${like}%`, `${like}%`).all();
    return json({ users: rows.results }, 200, { 'Cache-Control': 'public, max-age=60' });
  }
  if ((r = p.match(/^\/api\/users\/([A-Za-z0-9_]{1,20})$/)) && m === 'GET') {
    const u = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(r[1]).first();
    if (!u) fail(404, 'No one by that name');
    const stats = await env.DB.prepare('SELECT COUNT(*) AS decks, COALESCE(SUM(like_count),0) AS likes FROM decks WHERE owner = ? AND is_public = 1').bind(u.id).first();
    const f = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM follows WHERE followee = ?) AS followers, (SELECT COUNT(*) FROM follows WHERE follower = ?) AS following').bind(u.id, u.id).first();
    const following = user ? !!(await env.DB.prepare('SELECT 1 FROM follows WHERE follower = ? AND followee = ?').bind(user.id, u.id).first()) : false;
    return json({ user: publicUser(u), stats: { ...stats, followers: f.followers, following: f.following }, is_following: following });
  }
  if ((r = p.match(/^\/api\/users\/([A-Za-z0-9_]{1,20})\/follow$/)) && (m === 'POST' || m === 'DELETE')) {
    const me2 = need();
    const u = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(r[1]).first();
    if (!u) fail(404, 'No one by that name');
    if (u.id === me2.id) fail(400, 'You can’t follow yourself');
    if (m === 'POST') {
      await limit(env, `follow:${me2.id}`, 200, 3600);
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM follows WHERE follower = ?').bind(me2.id).first();
      if (n >= 2000) fail(409, 'You’re following the most people you can');
      await env.DB.prepare('INSERT OR IGNORE INTO follows (follower, followee) VALUES (?, ?)').bind(me2.id, u.id).run();
    } else await env.DB.prepare('DELETE FROM follows WHERE follower = ? AND followee = ?').bind(me2.id, u.id).run();
    return json({ ok: true });
  }

  if (p === '/api/decks' && m === 'GET') return json(await listDecks(env, url, user));
  if (p === '/api/decks' && m === 'POST') {
    const u = need(); if (!u.username) fail(400, 'Pick a username first');
    await limit(env, `deck:${u.id}`, 60, 3600);
    await deckRoom(env, u.id);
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
      if (p === '/api/import/config' && m === 'GET') return json({ moxfield: !!env.MOXFIELD_USER_AGENT, shotAI: shotAIFor(env, u) });
      if (p === '/api/import/shot' && m === 'POST') {
        // Card-picture screenshots read by Claude. The upload is plain text (settings line, then base64 images) so the
        // image data is never JSON-parsed; the Origin check above still keeps other sites out.
        if (Number(req.headers.get('Content-Length')) > 4_700_000) fail(413, 'That image is too big. Try a screenshot instead of a photo.');
        const text = await req.text();
        if (text.length > 4_700_000) fail(413, 'That image is too big. Try a screenshot instead of a photo.');
        const up = splitUpload(text);
        if (!up.meta) fail(400, 'Bad upload');
        const b = { ...up.meta, images: up.images, admin: !!u.is_admin };
        if (!shotAIFor(env, u)) fail(503, 'Reading card pictures isn’t switched on yet.');
        needConfirmedEmail(u);
        // 10 a day per person, and a ceiling for the whole site so a burst can't run up the bill.
        const cap = u.is_admin ? SHOT_AI_PER_DAY_ADMIN : SHOT_AI_PER_DAY;
        let mine;
        // A recount of the same image (sent with `retry`) has its own allowance, so it doesn't use up a read.
        try { mine = await limit(env, b?.retry ? `shot-ai-retry:${u.id}` : `shot-ai:${u.id}`, cap, 86400); }
        catch (e) { if (e instanceof HttpError && e.status === 429) fail(429, `You’ve used today’s ${cap} card-picture reads. Text screenshots and pasted lists still work.`); throw e; }
        let all;
        try { all = await limit(env, 'shot-ai:all', Number(env.SHOT_AI_DAILY) || 200, 86400); }
        catch (e) { await refund(env, mine); if (e instanceof HttpError && e.status === 429) fail(429, 'Card-picture reading is busy today. Try again tomorrow, or paste the list.'); throw e; }
        try { return json({ deck: await readShotWithAI(env, b, fail) }); }
        catch (e) { await refund(env, mine); await refund(env, all); throw e; }
      }
      if (p === '/api/import/sources' && m === 'GET') {
        const rows = await env.DB.prepare("SELECT id, source FROM decks WHERE owner = ? AND source != ''").bind(u.id).all();
        return json({ sources: Object.fromEntries(rows.results.map(r => [r.source, r.id])) });
      }
      if (p === '/api/import/save' && m === 'POST') {
        // Several decks in one request, so moving a whole collection doesn't run into the one-deck-at-a-time limit.
        if (!u.username) fail(400, 'Pick a username first');
        const b = await readBody(req);
        if (!Array.isArray(b.decks) || !b.decks.length || b.decks.length > 10) fail(400, 'Send 1 to 10 decks at a time');
        // Counts decks saved, not requests.
        // Room is checked first, so a refused save doesn't burn any of the day's allowance.
        await deckRoom(env, u.id, b.decks.length);
        await limit(env, `import-save:${u.id}`, 300, 86400, b.decks.length);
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
      const cur = await ownDeck(env, id, user);
      await limit(env, `patch:${user.id}`, 1800, 3600);
      const body = await readBody(req);
      const seen = body.if_updated_at;
      if (seen !== undefined && typeof seen !== 'string') fail(400, 'if_updated_at must be text');
      const conflict = () => json({ error: 'This deck was changed somewhere else.', conflict: true, updated_at: cur.updated_at }, 409);
      if (seen !== undefined && seen !== cur.updated_at) return conflict();
      const d = deckPatch(body);
      if (!Object.keys(d).length) return json({ ok: true, updated_at: cur.updated_at });
      // Strictly after the deck's previous stamp, so two writes in the same millisecond still get different versions.
      const prev = Date.parse(cur.updated_at);
      const t = new Date(Math.max(Date.now(), Number.isFinite(prev) ? prev + 1 : 0)).toISOString();
      // The check is part of the UPDATE, so two saves racing from the same version can't both win.
      const res = await env.DB.prepare(`UPDATE decks SET ${Object.keys(d).map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?${seen !== undefined ? ' AND updated_at = ?' : ''}`)
        .bind(...Object.values(d), t, id, ...(seen !== undefined ? [seen] : [])).run();
      if (!res.meta.changes) {
        const now2 = await env.DB.prepare('SELECT updated_at FROM decks WHERE id = ?').bind(id).first();
        if (!now2) fail(404, 'Deck not found');
        cur.updated_at = now2.updated_at; return conflict();
      }
      return json({ ok: true, updated_at: t });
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
        await env.DB.batch([
          env.DB.prepare('INSERT OR IGNORE INTO likes (user_id, deck_id) VALUES (?, ?)').bind(u.id, id),
          env.DB.prepare('UPDATE decks SET like_count = (SELECT COUNT(*) FROM likes WHERE deck_id = ?) WHERE id = ?').bind(id, id),
        ]);
      } else {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM likes WHERE user_id = ? AND deck_id = ?').bind(u.id, id),
          env.DB.prepare('UPDATE decks SET like_count = (SELECT COUNT(*) FROM likes WHERE deck_id = ?) WHERE id = ?').bind(id, id),
        ]);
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
      if (!deck || (!deck.is_public && deck.owner !== user?.id && !seesPrivate(user))) fail(404, 'Deck not found');
      if (m === 'GET') {
        if (true) return json({ comments: [] }); // comments aren't shown any more (see the privacy policy)
        const rows = await env.DB.prepare('SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.deck_id = ? ORDER BY c.created_at LIMIT 500').bind(id).all();
        return json({ comments: rows.results.map(c => ({ id: c.id, body: c.body, created_at: c.created_at, user_id: c.user_id, author: { username: c.username, avatar: c.avatar } })) });
      }
      if (m === 'POST') {
        fail(410, 'Comments are turned off');
        const u = need(); if (!u.username) fail(400, 'Pick a username first');
        await limit(env, `comment:${u.id}`, 30, 3600);
        const body = str((await readBody(req)).body, 2000, 'Comment').trim();
        if (!body) fail(400, 'Write something first');
        const cid = randomId(10);
        await env.DB.batch([
          env.DB.prepare('INSERT INTO comments (id, deck_id, user_id, body) VALUES (?, ?, ?, ?)').bind(cid, id, u.id, body),
          env.DB.prepare('UPDATE decks SET comment_count = (SELECT COUNT(*) FROM comments WHERE deck_id = ?) WHERE id = ?').bind(id, id),
        ]);
        return json({ comment: { id: cid, body, created_at: now(), user_id: u.id, author: { username: u.username, avatar: u.avatar } } });
      }
    }
  }
  // Match log: the deck owner's own results with this deck (private to them).
  if ((r = p.match(/^\/api\/decks\/([A-Za-z0-9]{6,16})\/matches$/))) {
    const id = r[1];
    const u = need();
    const deck = await env.DB.prepare('SELECT owner FROM decks WHERE id = ?').bind(id).first();
    if (!deck || deck.owner !== u.id) fail(404, 'Deck not found');
    if (m === 'GET') {
      const rows = await env.DB.prepare('SELECT id, played_on, event, opponent, start, gw, gl, gd, result, notes, created_at FROM matches WHERE deck_id = ? ORDER BY played_on DESC, created_at DESC LIMIT 2000').bind(id).all();
      return json({ matches: rows.results });
    }
    if (m === 'POST') {
      const row = matchRow(await readBody(req));
      await limit(env, `match:${u.id}`, 300, 3600);
      const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM matches WHERE deck_id = ?').bind(id).first();
      if (n >= 2000) fail(409, 'This deck’s match log is full');
      const mid = randomId(10);
      await env.DB.prepare('INSERT INTO matches (id, deck_id, user_id, played_on, event, opponent, start, gw, gl, gd, result, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(mid, id, u.id, row.played_on, row.event, row.opponent, row.start, row.gw, row.gl, row.gd, row.result, row.notes).run();
      return json({ match: { id: mid, ...row, created_at: now() } });
    }
  }
  if ((r = p.match(/^\/api\/matches\/([A-Za-z0-9_-]{6,20})$/)) && (m === 'DELETE' || m === 'PATCH')) {
    const u = need();
    const row = await env.DB.prepare('SELECT user_id FROM matches WHERE id = ?').bind(r[1]).first();
    if (!row || row.user_id !== u.id) fail(404, 'Match not found');
    await limit(env, `match-edit:${u.id}`, 600, 3600);
    if (m === 'DELETE') { await env.DB.prepare('DELETE FROM matches WHERE id = ?').bind(r[1]).run(); return json({ ok: true }); }
    const x = matchRow(await readBody(req));
    await env.DB.prepare('UPDATE matches SET played_on = ?, event = ?, opponent = ?, start = ?, gw = ?, gl = ?, gd = ?, result = ?, notes = ? WHERE id = ?')
      .bind(x.played_on, x.event, x.opponent, x.start, x.gw, x.gl, x.gd, x.result, x.notes, r[1]).run();
    return json({ match: { id: r[1], ...x } });
  }
  if ((r = p.match(/^\/api\/comments\/([A-Za-z0-9_-]{6,20})$/)) && m === 'DELETE') {
    const u = need();
    const c = await env.DB.prepare('SELECT c.user_id, c.deck_id, d.owner FROM comments c JOIN decks d ON d.id = c.deck_id WHERE c.id = ?').bind(r[1]).first();
    if (!c) fail(404, 'Comment not found');
    if (c.user_id !== u.id && c.owner !== u.id && !u.is_admin) fail(403, 'You can’t delete that comment');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(r[1]),
      env.DB.prepare('UPDATE decks SET comment_count = (SELECT COUNT(*) FROM comments WHERE deck_id = ?) WHERE id = ?').bind(c.deck_id, c.deck_id),
    ]);
    return json({ ok: true });
  }

  if (p === '/api/reports' && m === 'POST') {
    const b = await readBody(req);
    if (b.website) return json({ ok: true }); // the hidden field only bots fill in
    await limit(env, `report:${ip}`, 6, 3600);
    const message = str(b.message, 4000, 'Message').trim();
    if (message.length < 5) fail(400, 'Tell us a little more about what happened.');
    // A reply-to that isn't a usable address is dropped rather than refusing the report.
    const given = str(b.email, 254, 'Email').trim();
    const replyTo = validEmail(given) ? given : '';
    await env.DB.prepare('INSERT INTO reports (message, email, page, agent, user_id) VALUES (?, ?, ?, ?, ?)')
      .bind(message, replyTo, str(b.page, 500, 'Page'), (req.headers.get('User-Agent') || '').slice(0, 300), user?.id || null).run();
    return json({ ok: true });
  }

  // Judge review of a rules test set (worker/judgeset.js). The link's id is the only key: no account needed.
  if ((r = p.match(/^\/api\/judge\/([\w-]{20,64})(?:\/answers\/(\d+))?$/))) {
    await limit(env, `judge:${net}`, m === 'GET' ? 120 : 1200, 3600);
    const rev = await env.DB.prepare('SELECT * FROM judge_reviews WHERE id = ?').bind(r[1]).first();
    const set = rev && JUDGE_SETS[rev.set_id];
    if (!set) fail(404, 'This review link isn’t valid. Ask for a new one.');
    if (!r[2] && m === 'GET') {
      const rows = await env.DB.prepare('SELECT qid, verdict, corrected, notes, updated_at FROM judge_answers WHERE review_id = ?').bind(rev.id).all();
      return json({ review: { name: rev.name, notes: rev.notes, submitted_at: rev.submitted_at }, set, answers: rows.results });
    }
    if (!r[2] && m === 'PATCH') {
      const b = await readBody(req);
      const notes = 'notes' in b ? str(b.notes, 20000, 'Notes') : rev.notes;
      const submitted = 'submitted' in b ? (b.submitted ? rev.submitted_at || now() : null) : rev.submitted_at;
      await env.DB.prepare('UPDATE judge_reviews SET notes = ?, submitted_at = ? WHERE id = ?').bind(notes, submitted, rev.id).run();
      return json({ notes, submitted_at: submitted });
    }
    if (r[2] && m === 'PUT') {
      const qid = +r[2];
      if (!set.questions.some(q => q.id === qid)) fail(404, 'No such question');
      const b = await readBody(req);
      const verdict = str(b.verdict, 20, 'Verdict');
      if (verdict && !VERDICTS.includes(verdict)) fail(400, 'Bad verdict');
      const corrected = str(b.corrected, 5000, 'Corrected answer'), notes = str(b.notes, 5000, 'Notes');
      await env.DB.prepare(`INSERT INTO judge_answers (review_id, qid, verdict, corrected, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (review_id, qid) DO UPDATE SET verdict = excluded.verdict, corrected = excluded.corrected, notes = excluded.notes, updated_at = excluded.updated_at`)
        .bind(rev.id, qid, verdict, corrected, notes, now()).run();
      return json({ ok: true });
    }
    fail(405, 'Method not allowed');
  }

  if (p.startsWith('/api/admin/')) {
    const u = need(); if (!u.is_admin) fail(403, 'Admins only');
    if (p === '/api/admin/rules-ai' && m === 'GET') {
      const sets = await Promise.all(Object.values(JUDGE_SETS).map(async x => ({ id: x.id, title: x.title, kind: x.kind || 'cr', total: x.questions.length, reviewed: (await bot.references(env.DB, x.id)).map(r => r.qid) })));
      return json({ key: !!env.ANTHROPIC_API_KEY, settings: await bot.settings(env.DB), spent: await bot.spentToday(env.DB), usage: await bot.usage(env.DB), runs: await bot.examRuns(env.DB), sets });
    }
    if (p === '/api/admin/rules-ai' && m === 'PATCH') return json({ settings: await bot.saveSettings(env.DB, await readBody(req)) });
    if (p === '/api/admin/rules-ai/exam' && m === 'POST') {
      if (!env.ANTHROPIC_API_KEY) fail(503, 'No ANTHROPIC_API_KEY on the Worker.');
      const b = await readBody(req);
      if (!/^[\w:.-]{4,40}$/.test(String(b.run || '')) || !JUDGE_SETS[b.set]) fail(400, 'Bad exam request');
      const r = await bot.examQuestion(env, await bot.loadCorpus(env), { run: b.run, setId: +b.set, qid: +b.qid });
      if (!r) fail(404, 'That question hasn’t been reviewed by a judge');
      await bot.logUse(env.DB, { user: u.id, scope: JUDGE_SETS[b.set].kind === 'policy' ? 'policy' : 'cr', kind: 'exam', cost: r.cost + r.grade_cost });
      return json(r);
    }
    if ((r = p.match(/^\/api\/admin\/rules-ai\/exam\/([\w:.-]{4,40})$/)) && m === 'GET') return json({ misses: await bot.examMisses(env.DB, r[1]) });
    // Judge notes (worker/judgenotes.js): list, add or edit (by key; status 'off' switches one off).
    if (p === '/api/admin/rules-ai/notes' && m === 'GET') return json({ notes: await listNotes(env.DB, await bot.loadCorpus(env).catch(() => null)) });
    if (p === '/api/admin/rules-ai/notes' && m === 'POST') {
      try { return json(await saveNote(env.DB, { source: `admin: ${u.username || u.id}`, ...(await readBody(req)) })); } catch (e) { fail(400, e.message); }
    }
    if (p === '/api/admin/watch/webhook') {
      if (m === 'GET') return json({ set: !!(await getHook(env.DB)) });
      if (m === 'PUT') {
        try { await setHook(env.DB, (await readBody(req)).url); } catch (e) { fail(400, e.message); }
        // Post the current round of any live event right away rather than at the next cron.
        ctx.waitUntil(postWatchUpdates(env).catch(e => console.error('watch party', e)));
        return json({ set: true });
      }
      if (m === 'DELETE') { await clearHook(env.DB); return json({ set: false }); }
    }
    // Discord /ask (worker/discordbot.js): connect from the bot token, re-register the command, switch off.
    if (p === '/api/admin/discord') {
      if (m === 'GET') return json(await discordStatus(env.DB), 200, { 'Cache-Control': 'no-store' });
      if (m === 'PUT') { try { return json(await connectDiscord(env.DB, (await readBody(req)).token)); } catch (e) { fail(400, e.message); } }
      if (m === 'DELETE') { await disconnectDiscord(env.DB); return json(await discordStatus(env.DB)); }
      if (m === 'PATCH') {
        const b = await readBody(req);
        try { return json(b.snark != null ? await setDiscordSnark(env.DB, !!b.snark) : b.budget != null ? await setDiscordBudget(env.DB, b.budget) : b.home != null ? await setDiscordHome(env.DB, b.home) : await setDiscordModel(env.DB, b.model)); } catch (e) { fail(400, e.message); }
      }
    }
    if (p === '/api/admin/discord/log' && m === 'GET') {
      const sp = url.searchParams;
      return json(await discordLog(env.DB, { q: sp.get('q') || '', filter: sp.get('filter') || 'all', before: sp.get('before') }), 200, { 'Cache-Control': 'no-store' });
    }
    if (p === '/api/admin/discord/register' && m === 'POST') {
      try { await registerAsk(env.DB); } catch (e) { fail(400, e.message); }
      return json(await discordStatus(env.DB));
    }
    if (p === '/api/admin/watch' && m === 'GET') {
      const rows = await env.DB.prepare('SELECT name FROM watch_players ORDER BY name COLLATE NOCASE').all();
      return json({ players: rows.results.map(r => r.name) });
    }
    if (p === '/api/admin/watch' && (m === 'POST' || m === 'DELETE')) {
      const name = String((await readBody(req)).name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!name) fail(400, 'Enter a player name');
      if (m === 'POST') await env.DB.prepare('INSERT OR IGNORE INTO watch_players (name, added_at) VALUES (?, ?)').bind(name, new Date().toISOString()).run();
      else await env.DB.prepare('DELETE FROM watch_players WHERE name = ?').bind(name).run();
      const rows = await env.DB.prepare('SELECT name FROM watch_players ORDER BY name COLLATE NOCASE').all();
      return json({ players: rows.results.map(r => r.name) });
    }
    if (p === '/api/admin/freshness' && m === 'GET') return json(await checkFreshness(), 200, { 'Cache-Control': 'no-store' });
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
    if (p === '/api/admin/judge' && m === 'GET') {
      const rows = await env.DB.prepare(`SELECT r.id, r.name, r.set_id, r.created_at, r.submitted_at,
          COUNT(a.qid) FILTER (WHERE a.verdict != '') AS answered,
          COUNT(a.qid) FILTER (WHERE a.verdict = 'correct') AS correct
        FROM judge_reviews r LEFT JOIN judge_answers a ON a.review_id = r.id GROUP BY r.id ORDER BY r.created_at DESC`).all();
      const sets = Object.values(JUDGE_SETS).map(s => ({ id: s.id, title: s.title, total: s.questions.length }));
      return json({ sets, reviews: rows.results.map(x => ({ ...x, total: JUDGE_SETS[x.set_id]?.questions.length || 0 })) });
    }
    if (p === '/api/admin/judge' && m === 'POST') {
      const b = await readBody(req);
      const setId = b.set_id === undefined ? 1 : +b.set_id;
      if (!JUDGE_SETS[setId]) fail(400, 'No such test set');
      const id = randomId(24);
      await env.DB.prepare('INSERT INTO judge_reviews (id, name, set_id, created_at) VALUES (?, ?, ?, ?)').bind(id, str(b.name, 100, 'Name').trim(), setId, now()).run();
      return json({ id });
    }
    if ((r = p.match(/^\/api\/admin\/judge\/([\w-]{20,64})$/)) && m === 'DELETE') {
      await env.DB.prepare('DELETE FROM judge_answers WHERE review_id = ?').bind(r[1]).run();
      await env.DB.prepare('DELETE FROM judge_reviews WHERE id = ?').bind(r[1]).run();
      return json({ ok: true });
    }
    if ((r = p.match(/^\/api\/admin\/judge\/([\w-]{20,64})\.csv$/)) && m === 'GET') {
      const rev = await env.DB.prepare('SELECT * FROM judge_reviews WHERE id = ?').bind(r[1]).first();
      const set = rev && JUDGE_SETS[rev.set_id];
      if (!set) fail(404, 'Not found');
      const ans = new Map((await env.DB.prepare('SELECT * FROM judge_answers WHERE review_id = ?').bind(rev.id).all()).results.map(a => [a.qid, a]));
      const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['#', 'Area', 'Cards', 'Question', 'Proposed answer', 'Rules cited', 'Verdict', 'Corrected answer', 'Notes', 'Updated'].map(cell).join(',')];
      for (const q of set.questions) {
        const a = ans.get(q.id) || {};
        lines.push([q.id, q.area, q.cards, q.question, q.answer, q.rules.join(', '), a.verdict, a.corrected, a.notes, a.updated_at].map(cell).join(','));
      }
      if (rev.notes) lines.push(['', '', '', 'General notes and added questions', '', '', '', '', rev.notes, ''].map(cell).join(','));
      const file = `judge-review-${(rev.name || 'judge').replace(/[^\w-]+/g, '-').toLowerCase()}.csv`;
      return new Response('\ufeff' + lines.join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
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

/* ---------------- link previews and sitemap ---------------- */
// Pages for the tournament data (meta, archetypes, events, lists) are in seo.js.
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** The app's index.html with this public deck's title, description and cover art in the share tags; the plain page for anything else. */
async function deckPage(req, env, url, id, lang = 'en') {
  try {
    await migrate(env.DB);
    const d = await env.DB.prepare('SELECT d.name, d.format, d.description, d.cover, d.card_count, d.side_count, d.cards, u.username FROM decks d JOIN users u ON u.id = d.owner WHERE d.id = ? AND d.is_public = 1').bind(id).first();
    if (!d) return env.ASSETS.fetch(req);
    const fmtName = d.format === 'cedh' ? 'cEDH' : cap(d.format);
    const title = `${d.name} · ${fmtName} deck on the75`;
    let cards = [];
    try { cards = JSON.parse(d.cards || '[]'); } catch {}
    const commanders = [...new Set(cards.filter(c => c.b === 'cmdr' && c.n).map(c => c.n))];
    const desc = [commanders.length ? `${fmtName} deck led by ${commanders.join(' and ')}, by ${d.username}.` : `${d.card_count}-card ${d.format} deck with a ${d.side_count}-card sideboard by ${d.username}.`, (d.description || '').trim().slice(0, 150)].filter(Boolean).join(' ');
    const art = /^[0-9a-f]{8}-/.test(d.cover || '') ? `https://cards.scryfall.io/art_crop/front/${d.cover[0]}/${d.cover[1]}/${d.cover}.jpg` : null;
    // The list as plain HTML for search engines, until the app replaces it.
    const board = b => { const by = new Map(); for (const c of cards) if (c.b === b && c.n) by.set(c.n, (by.get(c.n) || 0) + (c.q || 0)); return [...by].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])); };
    const links = await cardLinks(req, env);
    const list = rows => `<ul>${rows.map(([n, q]) => `<li>${q} ${cardName(links, n)}</li>`).join('')}</ul>`;
    const main = board('main'), side = board('side'), cmdr = board('cmdr');
    const body = `<div class="wrap page seo"><h1>${esc(d.name)}</h1><p>${esc(fmtName)} deck by <a href="/users/${encodeURIComponent(d.username)}">${esc(d.username)}</a></p>`
      + (d.description ? `<p>${esc(d.description.trim().slice(0, 500))}</p>` : '')
      + (cmdr.length ? `<h2>Commander</h2>${list(cmdr)}` : '') + (main.length ? `<h2>${cmdr.length ? 'Deck' : 'Main deck'} (${cmdr.length ? d.card_count - cmdr.reduce((n, [, q]) => n + q, 0) : d.card_count})</h2>${list(main)}` : '') + (side.length ? `<h2>Sideboard (${d.side_count})</h2>${list(side)}` : '') + '</div>';
    // Short cache, since the deck can go private or change.
    // A deck still being built (under 60 cards) is a thin page: viewable and shareable, but kept out of the index.
    return await shellPage(req, env, { title, desc, image: art, path: `/decks/${id}`, body, lang, robots: isComplete(d) ? undefined : 'noindex, follow' });
  } catch (e) { console.error(e); return env.ASSETS.fetch(req); }
}

/** The newest public, complete decks, for the home page and /decks. */
const newDecks = (env, n) => env.DB.prepare('SELECT d.id, d.name, d.format, u.username FROM decks d JOIN users u ON u.id = d.owner WHERE d.is_public = 1 AND ' + COMPLETE() + ' ORDER BY d.created_at DESC LIMIT ?').bind(n).all().then(r => r.results);

async function homeRoute(req, env, lang) {
  await migrate(env.DB);
  const [reports, decks] = await Promise.all([listReports(env, null, 6).catch(() => []), newDecks(env, 10).catch(() => [])]);
  return homePage(req, env, { reports, decks, lang });
}

/** A brewer's profile with their public decks; a profile with no complete public deck stays out of the index. */
async function userPage(req, env, name, lang = 'en') {
  await migrate(env.DB);
  const u = await env.DB.prepare('SELECT id, username, bio FROM users WHERE username = ?').bind(name).first();
  if (!u) return null;
  const decks = (await env.DB.prepare('SELECT id, name, format, card_count FROM decks WHERE owner = ? AND is_public = 1 ORDER BY updated_at DESC LIMIT 100').bind(u.id).all()).results;
  const done = decks.filter(isComplete);
  const fmts = [...new Set(done.map(d => cap(d.format)))];
  const title = `${u.username}'s Magic decks · the75`;
  const desc = done.length ? `${done.length} public ${fmts.join(', ')} deck${done.length === 1 ? '' : 's'} by ${u.username} on the75.` : `${u.username} on the75.`;
  const path = `/users/${encodeURIComponent(u.username)}`;
  const body = `<div class="wrap page seo"><h1>${esc(u.username)}</h1>${u.bio ? `<p>${esc(String(u.bio).slice(0, 300))}</p>` : ''}`
    + (done.length ? `<h2>Decks</h2><ul>${done.map(d => `<li><a href="/decks/${esc(d.id)}">${esc(d.name)}</a> (${esc(cap(d.format))})</li>`).join('')}</ul>` : '') + '</div>';
  return shellPage(req, env, { title, desc, path, body, lang, robots: done.length ? undefined : 'noindex, follow' });
}

/** Set preview galleries, rendered from the same data /api/previews serves. */
async function previewPage(req, env, url, code, lang = 'en') {
  const apiUrl = new URL(code ? `/api/previews/${code}` : '/api/previews', url);
  const api = await previewsApi(new Request(apiUrl), env, apiUrl);
  if (!api.ok) return null;
  const data = await api.json();
  if (!code) {
    const sets = data.sets || [];
    const title = 'Magic set previews and spoilers · the75';
    const desc = sets.length ? `Every previewed card from ${sets.map(s => s.name).slice(0, 4).join(', ')} and other upcoming Magic sets, updated daily.` : 'Previewed cards from upcoming Magic: The Gathering sets, updated daily.';
    const body = `<div class="wrap page seo"><h1>Magic set previews</h1><p>${esc(desc)}</p><ul>${sets.map(s => `<li><a href="/previews/${esc(s.code)}">${esc(s.name)}</a>: ${esc(s.cards)} cards previewed, releases ${esc(s.released_at)}</li>`).join('')}</ul></div>`;
    return shellPage(req, env, { title, desc, path: '/previews', body, lang, cache: 'public, max-age=1800' });
  }
  const { set, cards: printings = [] } = data;
  // One line per card, not per printing (borderless, showcase and other versions share an oracle id).
  const seen = new Set();
  const cards = printings.filter(c => { const k = c.oracle_id || c.id; if (seen.has(k)) return false; seen.add(k); return true; });
  const title = `${set.name} previews: every card revealed so far · the75`;
  const desc = `${cards.length} ${set.name} cards previewed so far${cards.length ? `, including ${cards.slice(0, 3).map(c => c.name).join(', ')}` : ''}. Releases ${set.released_at}.`;
  const body = `<div class="wrap page seo"><p><a href="/previews">&larr; Set previews</a></p><h1>${esc(set.name)} previews</h1><p>${esc(desc)}</p>
<ul>${cards.map(c => `<li>${esc(c.name)}${c.type_line ? ` · ${esc(c.type_line)}` : ''}${c.rarity ? ` · ${esc(c.rarity)}` : ''}</li>`).join('')}</ul></div>`;
  return shellPage(req, env, { title, desc, path: `/previews/${set.code}`, body, lang, cache: 'public, max-age=1800' });
}

/** One-minute edge copies of anonymous responses (callers only use these when the request has no session cookie). */
const edgeKey = (req, tag) => { const u = new URL(req.url); u.searchParams.set('__edge', tag); return new Request(u.toString()); };
const edgeGet = async (req, tag) => (typeof caches !== 'undefined' ? caches.default.match(edgeKey(req, tag)) : undefined);
function edgePut(ctx, req, tag, res) {
  if (typeof caches === 'undefined' || res.status !== 200) return;
  const copy = new Response(res.clone().body, res);
  copy.headers.set('Cache-Control', 'public, max-age=60');
  copy.headers.delete('Set-Cookie');
  ctx?.waitUntil?.(caches.default.put(edgeKey(req, tag), copy).catch(e => console.error(e)));
}
const EDGE_PAGE = /^\/(?:decks(?:\/[A-Za-z0-9]{6,16})?|users\/[A-Za-z0-9_]{1,20})?\/?$/;

/** A sitemap from `build`, kept at the edge for an hour. */
async function cachedXml(req, ctx, build) {
  const edge = typeof caches !== 'undefined' ? caches.default : null;
  const u = new URL(req.url);
  const key = new Request(u.origin + u.pathname); // no query string, so ?x=1 can't bypass or fill the cache
  const hit = edge && await edge.match(key);
  if (hit) return hit;
  const res = await build();
  if (edge) { const p = edge.put(key, res.clone()).catch(e => console.error(e)); ctx?.waitUntil?.(p); }
  return res;
}
const sitemap = (req, env, ctx) => cachedXml(req, ctx, () => buildSitemap(env));

/**
 * The MetaScout sitemaps, kept in D1: rebuilt when the copy is older than 6 hours, and when a rebuild fails the
 * last good copy is served instead, so search engines never see an error because MetaScout was slow.
 */
const STORED_XML = { '/sitemap-meta.xml': metaSitemap, '/sitemap-events.xml': eventsSitemap };
const XML_HEADERS = { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' };
async function storedXml(env, key, { maxAge = 6 * 3600e3 } = {}) {
  await migrate(env.DB);
  const row = await env.DB.prepare('SELECT body, updated_at FROM seo_cache WHERE key = ?').bind(key).first();
  if (row && Date.now() - Date.parse(row.updated_at) < maxAge) return new Response(row.body, { headers: XML_HEADERS });
  try {
    const body = await (await STORED_XML[key]()).text();
    await env.DB.prepare('INSERT INTO seo_cache (key, body, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at')
      .bind(key, body, new Date().toISOString()).run();
    return new Response(body, { headers: XML_HEADERS });
  } catch (e) {
    if (!row) throw e;
    console.error('sitemap rebuild, serving the stored copy', key, e);
    return new Response(row.body, { headers: XML_HEADERS });
  }
}
/** From the every-2-minutes cron: keeps the stored sitemaps fresh, so a request rarely has to wait on MetaScout. */
const refreshSitemaps = env => Promise.all(Object.keys(STORED_XML).map(k => storedXml(env, k).catch(e => console.error('sitemap refresh', k, e))));
async function buildSitemap(env) {
  await migrate(env.DB);
  const rows = await env.DB.prepare(`SELECT id, updated_at FROM decks WHERE is_public = 1 AND ${COMPLETE('')} ORDER BY updated_at DESC, id DESC LIMIT 5000`).all();
  const brewers = await env.DB.prepare(`SELECT DISTINCT u.username FROM users u JOIN decks d ON d.owner = u.id WHERE d.is_public = 1 AND ${COMPLETE()} LIMIT 5000`).all();
  const reports = await env.DB.prepare('SELECT format, week FROM meta_reports ORDER BY week DESC LIMIT 2000').all();
  return urlset(['/', '/decks', '/cards', '/meta', '/events', '/calendar', '/formats', '/tools/top8', '/tools/events', '/tools/ocelot', '/tools/guess', '/tools/rounds', '/tools/life', '/previews', '/reports', ...META_FORMATS.map(f => `/reports/${f}`)].map(p => [p])
    .concat(reports.results.map(r => [`/reports/${r.format}/${r.week}`, r.week]))
    .concat(rows.results.map(d => [`/decks/${d.id}`, d.updated_at]))
    .concat(brewers.results.map(u => [`/users/${encodeURIComponent(u.username)}`])));
}

// Same-origin copies of Scryfall card images, for the deck image export when a browser won't read Scryfall's
// images back from a canvas. Only card fronts by printing id, only from cards.scryfall.io, cached at the edge.
async function cardImage(req, url) {
  const m = url.pathname.match(/^\/api\/img\/(normal|large|art_crop)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/);
  if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return new Response('Not found', { status: 404 });
  const [, size, id] = m;
  try {
    const r = await fetch(`https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`, { cf: { cacheEverything: true, cacheTtl: 2592000 } });
    if (!r.ok || !(r.headers.get('Content-Type') || '').startsWith('image/')) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
    return new Response(req.method === 'HEAD' ? null : r.body, { headers: {
      'Content-Type': r.headers.get('Content-Type'), 'Cache-Control': 'public, max-age=2592000',
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  } catch (e) { console.error(e); return new Response('Unavailable', { status: 502 }); }
}

/**
 * Any other page (settings, toolbox, legal, ...): the plain app page, plus a canonical link without query or trailing
 * slash so Google stops picking its own canonical for ?tab= and similar variants. Files and non-GETs pass straight through.
 */
async function appPage(req, env, url, lang = 'en') {
  const res = await env.ASSETS.fetch(req);
  if (req.method !== 'GET' || !res.ok || !(res.headers.get('Content-Type') || '').includes('text/html')) return res;
  const path = url.pathname.replace(/\/+$/, '') || '/';
  let page;
  try { page = await shellPage(req, env, { path, lang }); } catch (e) { console.error(e); page = res; }
  // the75 Desktop is in testing: its pages work by direct link only and stay out of search results.
  if (/^\/desktop(\/|$)/.test(path)) { page = new Response(page.body, page); page.headers.set('X-Robots-Tag', 'noindex, nofollow'); }
  return page;
}

/**
 * Every app page, in English or (lang 'ja', reached as /ja/...) Japanese. `url` is the page's address without /ja.
 * Each pre-rendered page falls back to the plain app page when its data can't be read.
 */
async function sitePage(req, env, url, lang, ctx) {
  // Anonymous visitors get a one-minute shared copy of the server-rendered pages; signed-in requests always render fresh.
  if (req.method === 'GET' && EDGE_PAGE.test(url.pathname) && !cookies(req)[COOKIE]) {
    const tag = 'page-' + lang;
    const hit = await edgeGet(new Request(url.toString()), tag);
    if (hit) return hit;
    const res = await sitePageRender(req, env, url, lang);
    edgePut(ctx, new Request(url.toString()), tag, res);
    return res;
  }
  return sitePageRender(req, env, url, lang);
}
async function sitePageRender(req, env, url, lang) {
  let m;
  if (req.method === 'GET' && (m = url.pathname.match(/^\/decks\/([A-Za-z0-9]{6,16})\/?$/))) return deckPage(req, env, url, m[1], lang);
  // Crawlable home, decks, profile and preview pages; on any failure the plain app page is served instead.
  if (req.method === 'GET') {
    let page = null;
    try {
      if (url.pathname === '/') page = await homeRoute(req, env, lang);
      else if (/^\/decks\/?$/.test(url.pathname)) { await migrate(env.DB); page = await decksHub(req, env, await newDecks(env, 50), lang); }
      else if ((m = url.pathname.match(/^\/users\/([A-Za-z0-9_]{1,20})\/?$/))) page = await userPage(req, env, m[1], lang);
      else if ((m = url.pathname.match(/^\/previews(?:\/([a-z0-9]{2,8}))?\/?$/))) page = await previewPage(req, env, url, m[1], lang);
    } catch (e) { console.error(e); }
    if (page) return page;
  }
  if (req.method === 'GET' && (url.pathname === '/reports' || url.pathname.startsWith('/reports/'))) {
    try { await migrate(env.DB); const page = await reportsRoute(req, env, url, lang); if (page) return page; }
    catch (e) { console.error(e); }
    return lang === 'ja' ? appPage(req, env, url, lang) : env.ASSETS.fetch(req);
  }
  if (req.method === 'GET') { const page = await seoPage(req, env, url, lang); if (page) return page; }
  return appPage(req, env, url, lang);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // One address for search engines: www and any other host get a permanent redirect to the75.gg (a JS redirect left
    // Google indexing duplicates). Local dev and Wrangler previews keep their own host.
    if (url.hostname !== 'the75.gg' && (url.hostname === 'www.the75.gg' || url.hostname.endsWith('.workers.dev') && !url.hostname.includes('-the75.'))) {
      return Response.redirect(SITE + url.pathname + url.search, 301);
    }
    if (!url.pathname.startsWith('/api/')) {
      let m;
      if (req.method === 'GET' && url.pathname === '/sitemap.xml') {
        try { return await sitemap(req, env, ctx); } catch (e) { console.error(e); return json({ error: 'Something went wrong on our end. Try again.' }, 500); }
      }
      if (req.method === 'GET' && (url.pathname === '/sitemap-meta.xml' || url.pathname === '/sitemap-events.xml')) {
        try { return await cachedXml(req, ctx, () => storedXml(env, url.pathname)); }
        catch (e) { console.error(e); return new Response('Unavailable', { status: 503, headers: { 'Retry-After': '600' } }); }
      }
      // Competitive calendar files: /calendar.ics (subscribable, filterable like /calendar) and /calendar/<id>.ics.
      if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/calendar.ics' || /^\/calendar\/[a-z0-9-]+\.ics$/.test(url.pathname))) {
        const one = url.pathname.match(/^\/calendar\/([a-z0-9-]+)\.ics$/)?.[1];
        const list = one ? CALENDAR_EVENTS.filter(e => e.id === one) : feedEvents(url.searchParams);
        if (one && !list.length) return new Response('Not found', { status: 404 });
        return new Response(toIcs(list), { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `inline; filename="${one || 'the75-calendar'}.ics"`, 'Cache-Control': 'public, max-age=3600' } });
      }
      if (url.pathname.startsWith('/desktop/download/')) {
        try { const res = await downloadRoute(req, env, url); if (res) return res; }
        catch (e) { console.error(e); return new Response('Unavailable', { status: 503 }); }
      }
      if (req.method === 'GET' && url.pathname.startsWith('/embed/')) {
        try { await migrate(env.DB); const page = await embedRoute(req, env, url); if (page) return page; }
        catch (e) { console.error(e); return new Response('Unavailable', { status: 503, headers: { 'Retry-After': '60' } }); }
        return new Response('Not found', { status: 404 });
      }
      // The Japanese site: /ja and /ja/<any page>. Files, feeds and the API have one version, so /ja/<file> goes to it.
      if ((m = url.pathname.match(/^\/ja(\/.*)?$/))) {
        const inner = new URL(url);
        inner.pathname = m[1] || '/';
        if (/^\/(api|embed|data|assets|brand)\//.test(inner.pathname) || /\.[a-z0-9]{2,12}$/i.test(inner.pathname)) return Response.redirect(inner.toString(), 301);
        return sitePage(new Request(inner, req), env, inner, 'ja', ctx);
      }
      return sitePage(req, env, url, 'en', ctx);
    }
    // Discord sends /ask here, signed (worker/discordbot.js). Not a page of ours, so it skips the same-origin check.
    if (url.pathname === ENDPOINT_PATH) {
      try {
        // Unsigned junk is turned away before any D1 read: the headers must at least look like Discord's (hex Ed25519 signature, timestamp).
        if (req.method === 'POST') {
          if (!/^[0-9a-f]{128}$/i.test(req.headers.get('X-Signature-Ed25519') || '') || !/^\d{1,15}$/.test(req.headers.get('X-Signature-Timestamp') || '')) return new Response('invalid request signature', { status: 401 });
          await edgeLimit(env, 'RL_API', 'discord:' + (req.headers.get('CF-Connecting-IP') || 'local'));
        }
        await migrate(env.DB); return await discordInteractions(req, env, ctx);
      }
      catch (e) { console.error('discord', e); return json({ error: 'Something went wrong' }, 500); }
    }
    // the75 Desktop (worker/desktop.js): its own origin, a bearer token instead of the session cookie.
    if (url.pathname.startsWith('/api/desktop/')) {
      const cors = desktopCors(req);
      if (req.method === 'OPTIONS') return new Response(null, { status: Object.keys(cors).length ? 204 : 403, headers: cors });
      const o = req.headers.get('Origin');
      if (o && !DESKTOP_ORIGINS.has(o) && o !== url.origin) return json({ error: 'Not allowed' }, 403);
      try {
        await edgeLimit(env, 'RL_API', req.headers.get('CF-Connecting-IP') || 'local');
        await migrate(env.DB);
        return await desktopApi(req, env, url, { json, fail, readBody, sha256, randomId, limit, now, ipBucket });
      } catch (e) {
        if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status, { ...e.headers, ...cors });
        console.error(e);
        return json({ error: 'Something went wrong on our end. Try again.' }, 500, cors);
      }
    }
    if (url.pathname.startsWith('/api/img/')) return cardImage(req, url);
    if (url.pathname === '/api/previews' || url.pathname.startsWith('/api/previews/')) {
      try { return await previewsApi(req, env, url); } catch (e) { console.error(e); return json({ error: 'Previews aren’t available right now.' }, 500); }
    }
    if (url.pathname.startsWith('/api/prices/')) {
      try { return await priceHistory(req, env, ctx, url); } catch (e) { console.error(e); return json({ error: 'Price history isn’t available right now.' }, 500); }
    }
    try {
      // Public search lists: rate limited per address, and the anonymous answers are shared at the edge for a minute.
      if (req.method === 'GET' && (url.pathname === '/api/decks' || url.pathname === '/api/users')) {
        const anon = !cookies(req)[COOKIE];
        const hit = anon && await edgeGet(req, 'api');
        if (hit) return hit;
        await edgeLimit(env, 'RL_SEARCH', req.headers.get('CF-Connecting-IP') || 'local');
        const res = await api(req, env, ctx, url);
        if (anon) edgePut(ctx, req, 'api', res);
        return res;
      }
      return await api(req, env, ctx, url);
    }
    catch (e) {
      // retry_after mirrors the Retry-After header in the body, since the app reads error bodies, not headers.
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra, ...(e.headers?.['Retry-After'] ? { retry_after: +e.headers['Retry-After'] } : {}) }, e.status, e.headers);
      console.error(e);
      return json({ error: 'Something went wrong on our end. Try again.' }, 500);
    }
  },
  // Crons (wrangler.jsonc "triggers"), told apart by their schedule. Every other one (*/2): copies the day's prices
  // into the price history a few files per run, and rebuilds the stored sitemaps when they're 6 hours old. Mondays 06:00 UTC: the weekly meta reports.
  // Hourly at :17: the preview gallery's cards and images. Daily 11:23 UTC: the MetaScout freshness check.
  async scheduled(event, env, ctx) {
    if (event.cron === REPORTS_CRON) ctx.waitUntil(migrate(env.DB)
      // New reports go straight to IndexNow (Bing), so they're findable the day they're written.
      .then(() => publishReports(env, Date.now(), paths => pingIndexNow(paths).then(s => console.log(`indexnow: ${s} for ${paths.length} pages`)).catch(e => console.error('indexnow', e))))
      .then(n => console.log(`meta reports written: ${n}`)).catch(e => console.error('meta reports', e)));
    else if (event.cron === FRESHNESS_CRON) ctx.waitUntil(freshnessAlert(env).then(r => console.log('freshness', JSON.stringify({ ok: r.ok, sent: r.sent, stale: r.checks.filter(c => !c.ok).map(c => c.name) }))).catch(e => console.error('freshness', e)));
    else if (event.cron === PREVIEWS_CRON) ctx.waitUntil(syncPreviews(env).then(r => console.log('previews', JSON.stringify(r))).catch(e => console.error('previews', e)));
    else {
      ctx.waitUntil(snapshotPrices(env).catch(e => console.error('price snapshot', e)));
      ctx.waitUntil(migrate(env.DB).then(() => bot.examTick(env)).then(r => r?.run && console.log('exam', JSON.stringify(r))).catch(e => console.error('exam tick', e)));
      ctx.waitUntil(refreshSitemaps(env));
      // Watch party: one Discord message per finished round of a live event (worker/watchparty.js).
      ctx.waitUntil(migrate(env.DB).then(() => postWatchUpdates(env)).then(r => r.posted?.length && console.log('watch party', JSON.stringify(r))).catch(e => console.error('watch party', e)));
      // Discord /ask lookbacks: the official standings after each newly finished round (worker/discordbot.js).
      ctx.waitUntil(migrate(env.DB).then(() => snapshotStandings(env)).then(r => r.saved.length && console.log('standings history', JSON.stringify(r))).catch(e => console.error('standings history', e)));
    }
  },
};
