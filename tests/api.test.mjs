// End-to-end checks of the Worker's API against an in-memory database.
// Run: node --experimental-sqlite tests/api.test.mjs
import assert from 'node:assert/strict';
import { d1 } from './d1-shim.mjs';
import worker from '../worker/index.js';
import { syncPreviews, upcomingSets } from '../worker/previews.js';
import { INDEXNOW_KEY, pingIndexNow } from '../worker/indexnow.js';
import { readFileSync } from 'node:fs';

const env = { DB: d1(), ASSETS: { fetch: () => new Response('asset') } };
// waitUntil work (emails) is collected so tests can wait for it.
const pending = [];
const ctx = { waitUntil: p => { pending.push(p); return p; } };
const flush = async () => { while (pending.length) await pending.shift(); };
const ORIGIN = 'https://the75mtg.us';

function client(ip = '1.1.1.1', e = env) {
  let jar = '';
  return async (method, path, body, headers = {}) => {
    const req = new Request(ORIGIN + path, {
      method,
      headers: { 'CF-Connecting-IP': ip, ...(jar ? { Cookie: jar } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: ORIGIN } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const res = await worker.fetch(req, e, ctx);
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) { const [kv] = c.split(';'); if (kv.startsWith('t75s=')) jar = /Max-Age=0/.test(c) ? '' : kv; }
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
}

const O1 = '4457ed35-7c10-48c8-9776-456485fdf070', P1 = 'aaaa1111-0000-0000-0000-000000000002';
// On GitHub, a failure is also printed as an annotation so it shows on the commit without opening the logs.
let n = 0; const t = async (name, fn) => {
  try { await fn(); } catch (e) {
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=API test failed: ${name.replace(/[\r\n:,]/g, ' ')}::${String(e?.message || e).replace(/\r?\n/g, '%0A').slice(0, 900)}`);
    throw e;
  }
  n++; console.log('ok', name);
};

const a = client(), b = client('2.2.2.2'), anon = client('3.3.3.3');

await t('non-api paths go to static assets', async () => {
  assert.equal((await anon('GET', '/decks/abc')).data, 'asset');
});
await t('signed out', async () => {
  const r = await anon('GET', '/api/auth/me');
  assert.equal(r.status, 200); assert.equal(r.data.user, null);
  assert.equal((await anon('GET', '/api/auth/config')).data.google, false);
});
await t('signup validates', async () => {
  assert.equal((await a('POST', '/api/auth/signup', { email: 'nope', username: 'havok', password: 'longenough' })).status, 400);
  assert.equal((await a('POST', '/api/auth/signup', { email: 'h@x.com', username: 'h', password: 'longenough' })).status, 400);
  assert.equal((await a('POST', '/api/auth/signup', { email: 'h@x.com', username: 'havok', password: 'short' })).status, 400);
  assert.equal((await a('POST', '/api/auth/signup', { email: 'h@x.com', username: 'admin', password: 'longenough' })).status, 400);
});
await t('signup and session', async () => {
  const r = await a('POST', '/api/auth/signup', { email: 'H@X.com', username: 'havok', password: 'longenough' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.username, 'havok'); assert.equal(r.data.user.email, 'h@x.com');
  assert.equal(r.data.user.pw_hash, undefined);
  assert.equal((await a('GET', '/api/auth/me')).data.user.username, 'havok');
});
await t('duplicate email and username', async () => {
  assert.equal((await b('POST', '/api/auth/signup', { email: 'h@x.com', username: 'other', password: 'longenough' })).status, 409);
  const r = await b('POST', '/api/auth/signup', { email: 'o@x.com', username: 'HAVOK', password: 'longenough' });
  assert.equal(r.status, 409); assert.match(r.data.error, /username/);
});
await t('second user', async () => {
  assert.equal((await b('POST', '/api/auth/signup', { email: 'b@x.com', username: 'bobby', password: 'longenough' })).status, 200);
});
await t('cross-site writes are blocked', async () => {
  const r = await a('POST', '/api/decks', {}, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});
let deck;
await t('create deck', async () => {
  const r = await a('POST', '/api/decks', { name: 'Burn', format: 'modern', cards: [{ o: O1, p: P1, q: 4, b: 'main', n: 'Lightning Bolt' }, { o: O1, p: P1, q: 56, b: 'main', n: 'Lightning Bolt' }, { o: O1, p: '', q: 2, b: 'side', n: 'Lightning Bolt', f: 'f' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  deck = r.data;
  assert.equal(deck.card_count, 60); assert.equal(deck.side_count, 2);
  assert.equal(deck.cards[2].f, 'f');
  assert.match(deck.id, /^[A-Za-z0-9]{10}$/);
});
await t('bad deck input is refused', async () => {
  assert.equal((await a('POST', '/api/decks', { format: 'commander' })).status, 400);
  assert.equal((await a('POST', '/api/decks', { cards: [{ o: 'x', q: 1 }] })).status, 400);
  assert.equal((await anon('POST', '/api/decks', { name: 'x' })).status, 401);
});
await t('public listing and card search', async () => {
  const r = await anon('GET', '/api/decks?format=modern');
  assert.equal(r.data.decks.length, 1); assert.equal(r.data.decks[0].owner_profile.username, 'havok');
  assert.equal(r.data.decks[0].cards, undefined);
  assert.equal((await anon('GET', '/api/decks?card=Lightning%20Bolt')).data.decks.length, 1);
  assert.equal((await anon('GET', '/api/decks?card=Lightning')).data.decks.length, 0);
  assert.equal((await anon('GET', '/api/decks?format=legacy')).data.decks.length, 0);
});
await t('only the owner edits', async () => {
  assert.equal((await b('PATCH', `/api/decks/${deck.id}`, { name: 'Mine now' })).status, 403);
  assert.equal((await a('PATCH', `/api/decks/${deck.id}`, { name: 'Boros Burn', is_public: false })).status, 200);
  assert.equal((await anon('GET', `/api/decks/${deck.id}`)).status, 404);
  assert.equal((await a('GET', `/api/decks/${deck.id}`)).data.name, 'Boros Burn');
  assert.equal((await a('GET', '/api/decks?mine=1')).data.decks.length, 1);
  assert.equal((await a('PATCH', `/api/decks/${deck.id}`, { is_public: true })).status, 200);
});
await t('likes count once', async () => {
  await b('POST', `/api/decks/${deck.id}/like`, {}); await b('POST', `/api/decks/${deck.id}/like`, {});
  let r = await b('GET', `/api/decks/${deck.id}`);
  assert.equal(r.data.like_count, 1); assert.equal(r.data.liked, true);
  await b('DELETE', `/api/decks/${deck.id}/like`, {});
  r = await b('GET', `/api/decks/${deck.id}`);
  assert.equal(r.data.like_count, 0); assert.equal(r.data.liked, false);
});
await t('views count once per visitor', async () => {
  await anon('POST', `/api/decks/${deck.id}/view`, {}); await anon('POST', `/api/decks/${deck.id}/view`, {});
  assert.equal((await anon('GET', `/api/decks/${deck.id}`)).data.view_count, 1);
});
let comment;
await t('comments are turned off: none can be added and none are listed', async () => {
  assert.equal((await b('POST', `/api/decks/${deck.id}/comments`, { body: 'Nice list' })).status, 410);
  assert.deepEqual((await anon('GET', `/api/decks/${deck.id}/comments`)).data.comments, []);
  assert.equal((await anon('GET', `/api/decks/${deck.id}`)).data.comment_count, 0);
});
await t('login, wrong password, logout', async () => {
  const c = client('4.4.4.4');
  assert.equal((await c('POST', '/api/auth/login', { login: 'h@x.com', password: 'wrongwrong' })).status, 401);
  const r = await c('POST', '/api/auth/login', { login: 'Havok', password: 'longenough' });
  assert.equal(r.status, 200); assert.equal(r.data.user.username, 'havok');
  assert.equal((await c('GET', '/api/auth/me')).data.user.username, 'havok');
  await c('POST', '/api/auth/logout', {});
  assert.equal((await c('GET', '/api/auth/me')).data.user, null);
});
await t('login attempts are limited', async () => {
  const c = client('5.5.5.5');
  let last;
  for (let i = 0; i < 9; i++) last = await c('POST', '/api/auth/login', { login: 'b@x.com', password: 'wrongwrong' });
  assert.equal(last.status, 429);
});
await t('profile', async () => {
  assert.equal((await a('PATCH', '/api/me', { bio: 'Burn player' })).data.user.bio, 'Burn player');
  assert.equal((await a('PATCH', '/api/me', { username: 'bobby' })).status, 409);
  const r = await anon('GET', '/api/users/havok');
  assert.equal(r.data.user.bio, 'Burn player'); assert.equal(r.data.user.email, undefined); assert.equal(r.data.stats.decks, 1);
  const reg = (await a('PATCH', '/api/me', { reg: { first: ' Mike ', last: 'Rivera', wizards: 'me@example.com' } })).data.user.reg;
  assert.deepEqual(reg, { first: 'Mike', last: 'Rivera', wizards: 'me@example.com' });
  assert.equal((await a('GET', '/api/auth/me')).data.user.reg.last, 'Rivera');
  assert.equal((await anon('GET', '/api/users/havok')).data.user.reg, undefined);
});
await t('password change keeps this session, ends others', async () => {
  const other = client('6.6.6.6');
  await other('POST', '/api/auth/login', { login: 'havok', password: 'longenough' });
  assert.equal((await a('POST', '/api/me/password', { current: 'nope', password: 'newpassword1' })).status, 401);
  assert.equal((await a('POST', '/api/me/password', { current: 'longenough', password: 'newpassword1' })).status, 200);
  assert.equal((await a('GET', '/api/auth/me')).data.user.username, 'havok');
  assert.equal((await other('GET', '/api/auth/me')).data.user, null);
});
await t('reports and admin', async () => {
  assert.equal((await anon('POST', '/api/reports', { message: 'The search is broken', page: '/cards' })).status, 200);
  assert.equal((await a('GET', '/api/admin/reports')).status, 403);
  env.DB._db.exec("UPDATE users SET is_admin = 1 WHERE username = 'havok'");
  const r = await a('GET', '/api/admin/reports');
  assert.equal(r.data.reports.length, 1); assert.equal(r.data.reports[0].page, '/cards');
  assert.equal((await a('PATCH', `/api/admin/reports/${r.data.reports[0].id}`, { status: 'done' })).status, 200);
  assert.equal((await a('GET', '/api/admin/stats')).data.users, 2);
});
await t('admins see private decks only with the setting on', async () => {
  const mk = await b('POST', '/api/decks', { name: 'Secret tech', format: 'modern', is_public: false, cards: [{ o: O1, p: P1, q: 60, b: 'main', n: 'Lightning Bolt' }] });
  assert.equal(mk.status, 200, JSON.stringify(mk.data));
  const id = mk.data.id;
  assert.equal((await b('PATCH', '/api/me', { admin_private: true })).status, 403);
  assert.equal((await a('GET', `/api/decks/${id}`)).status, 404);
  assert.ok(!(await a('GET', '/api/decks?format=modern')).data.decks.some(d => d.id === id));
  const on = await a('PATCH', '/api/me', { admin_private: true });
  assert.equal(on.status, 200); assert.equal(on.data.user.admin_private, true);
  assert.equal((await a('GET', `/api/decks/${id}`)).data.name, 'Secret tech');
  assert.ok((await a('GET', '/api/decks?format=modern')).data.decks.some(d => d.id === id && !d.is_public));
  assert.ok((await a('GET', '/api/decks?owner=bobby')).data.decks.some(d => d.id === id));
  assert.equal((await anon('GET', `/api/decks/${id}`)).status, 404);
  assert.ok(!(await anon('GET', '/api/decks?format=modern')).data.decks.some(d => d.id === id));
  assert.equal((await a('PATCH', '/api/me', { admin_private: false })).status, 200);
  assert.equal((await a('GET', `/api/decks/${id}`)).status, 404);
  assert.equal((await b('DELETE', `/api/decks/${id}`, {})).status, 200);
});
await t('judge review links: admins make them, the judge answers without an account', async () => {
  assert.equal((await b('POST', '/api/admin/judge', { name: 'Jo' })).status, 403);
  const mk = await a('POST', '/api/admin/judge', { name: 'Jo Judge' });
  assert.equal(mk.status, 200, JSON.stringify(mk.data));
  const id = mk.data.id;
  const got = await anon('GET', `/api/judge/${id}`);
  assert.equal(got.status, 200);
  assert.equal(got.data.review.name, 'Jo Judge'); assert.ok(got.data.set.questions.length >= 50); assert.deepEqual(got.data.answers, []);
  assert.equal((await anon('GET', '/api/judge/not-a-real-link-at-all-xyz')).status, 404);
  assert.equal((await anon('PUT', `/api/judge/${id}/answers/1`, { verdict: 'maybe' })).status, 400);
  assert.equal((await anon('PUT', `/api/judge/${id}/answers/9999`, { verdict: 'correct' })).status, 404);
  assert.equal((await anon('PUT', `/api/judge/${id}/answers/1`, { verdict: 'correct' })).status, 200);
  assert.equal((await anon('PUT', `/api/judge/${id}/answers/2`, { verdict: 'fix', corrected: 'Say "it", not "the land"', notes: 'n' })).status, 200);
  assert.equal((await anon('PUT', `/api/judge/${id}/answers/1`, { verdict: 'wrong', corrected: 'No.' })).status, 200); // changes, not duplicates
  const again = (await anon('GET', `/api/judge/${id}`)).data.answers.sort((x, y) => x.qid - y.qid);
  assert.deepEqual(again.map(x => [x.qid, x.verdict]), [[1, 'wrong'], [2, 'fix']]);
  const fin = await anon('PATCH', `/api/judge/${id}`, { notes: 'Add a Humility question', submitted: true });
  assert.equal(fin.status, 200); assert.ok(fin.data.submitted_at);
  const row = (await a('GET', '/api/admin/judge')).data.reviews.find(x => x.id === id);
  assert.equal(row.answered, 2); assert.equal(row.correct, 0); assert.ok(row.submitted_at); assert.ok(row.total >= 50);
  assert.equal((await b('GET', `/api/admin/judge/${id}.csv`)).status, 403);
  const csv = await a('GET', `/api/admin/judge/${id}.csv`);
  assert.equal(csv.status, 200); assert.match(csv.headers.get('Content-Type'), /text\/csv/);
  assert.ok(csv.data.includes('"Say ""it"", not ""the land"""')); assert.ok(csv.data.includes('Add a Humility question'));
  assert.equal((await a('DELETE', `/api/admin/judge/${id}`, {})).status, 200);
  assert.equal((await anon('GET', `/api/judge/${id}`)).status, 404);
  // The tournament policy set: picked when making the link, and its references point at /policy sections.
  const list = (await a('GET', '/api/admin/judge')).data;
  assert.ok(list.sets.some(x => x.id === 2 && x.total > 0));
  assert.equal((await a('POST', '/api/admin/judge', { name: 'P', set_id: 99 })).status, 400);
  const pol = (await a('POST', '/api/admin/judge', { name: 'Policy Judge', set_id: 2 })).data.id;
  const ps = (await anon('GET', `/api/judge/${pol}`)).data.set;
  assert.equal(ps.kind, 'policy'); assert.ok(ps.questions.every(q => q.rules.every(r => /^(jar|mtr|ipg)\/[\w.-]+$/.test(r))));
  assert.equal((await anon('PUT', `/api/judge/${pol}/answers/1`, { verdict: 'correct' })).status, 200);
});
await t('delete deck and account', async () => {
  assert.equal((await b('DELETE', `/api/decks/${deck.id}`, {})).status, 403);
  assert.equal((await a('DELETE', `/api/decks/${deck.id}`, {})).status, 200);
  assert.equal((await b('DELETE', '/api/me', {})).status, 200);
  assert.equal((await anon('GET', '/api/users/bobby')).status, 404);
});
await t('sign-in redirects stay on this site', async () => {
  const envG = { ...env, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' };
  for (const [next, want] of [['/decks/abc', '/decks/abc'], ['/\\evil.com', '/'], ['//evil.com', '/'], ['https://evil.com', '/'], ['/forgot', '/'], ['/login?next=/x', '/'], ['/reset?token=abc', '/'], ['/verify-email', '/'], ['/forgotten-decks', '/forgotten-decks']]) {
    const res = await worker.fetch(new Request(ORIGIN + '/api/auth/google?next=' + encodeURIComponent(next)), envG, ctx);
    const c = res.headers.get('Set-Cookie') || '';
    assert.equal(decodeURIComponent(c.split(';')[0].split('=')[1]).split('|')[1], want, next);
  }
});
await t('views of missing decks are ignored', async () => {
  await anon('POST', '/api/decks/nosuchdeck1/view', {});
  assert.equal((env.DB._db.prepare("SELECT COUNT(*) AS n FROM hits WHERE key LIKE 'view:%'").get()).n, 1);
});
await t('deleting an account fixes counts on other decks', async () => {
  const c = client('7.7.7.7'), d = client('8.8.8.8');
  await c('POST', '/api/auth/signup', { email: 'c@x.com', username: 'carol', password: 'longenough' });
  await d('POST', '/api/auth/signup', { email: 'd@x.com', username: 'dave', password: 'longenough' });
  const deck = (await c('POST', '/api/decks', { name: 'Elves', format: 'legacy' })).data;
  await d('POST', `/api/decks/${deck.id}/like`, {});
  await d('POST', `/api/decks/${deck.id}/comments`, { body: 'cool' });
  await d('DELETE', '/api/me', {});
  const r = await c('GET', `/api/decks/${deck.id}`);
  assert.equal(r.data.like_count, 0); assert.equal(r.data.comment_count, 0);
});
await t('writes need Origin or Sec-Fetch-Site, and exact JSON', async () => {
  const send = (headers) => worker.fetch(new Request(ORIGIN + '/api/reports', { method: 'POST', headers: { 'CF-Connecting-IP': '9.9.9.1', ...headers }, body: JSON.stringify({ message: 'hello there' }) }), env, ctx);
  assert.equal((await send({ 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await send({ 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await send({ 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  assert.equal((await send({ 'Content-Type': 'application/json; charset=utf-8', Origin: ORIGIN })).status, 200);
  assert.equal((await send({ 'Content-Type': 'text/plain; x=application/json', Origin: ORIGIN })).status, 415);
  assert.equal((await send({ 'Content-Type': 'application/json', Origin: ORIGIN, 'Content-Length': '999999' })).status, 413);
});
await t('API responses carry hardening headers', async () => {
  const r = await anon('GET', '/api/auth/config');
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff'); assert.match(r.headers.get('Content-Security-Policy'), /default-src 'none'/);
});
await t('only failed logins count toward the IP limit', async () => {
  const c = client('10.0.0.1');
  for (let i = 0; i < 22; i++) assert.equal((await c('POST', '/api/auth/login', { login: 'havok', password: 'newpassword1' })).status, 200, 'login ' + i);
  for (let i = 0; i < 8; i++) assert.equal((await c('POST', '/api/auth/login', { login: 'havok', password: 'wrongwrong' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { login: 'havok', password: 'wrongwrong' })).status, 429);
});
await t('no account-wide lockout from other IPs', async () => {
  for (let k = 0; k < 4; k++) { const x = client('10.1.0.' + k); for (let i = 0; i < 8; i++) await x('POST', '/api/auth/login', { login: 'carol', password: 'wrongwrong' }); }
  const c = client('10.1.1.1');
  assert.equal((await c('POST', '/api/auth/login', { login: 'carol', password: 'longenough' })).status, 200);
});
await t('if_updated_at detects concurrent edits', async () => {
  const c = client('10.2.0.1');
  await c('POST', '/api/auth/signup', { email: 'race@x.com', username: 'racer', password: 'longenough' });
  const d = (await c('POST', '/api/decks', { name: 'Race' })).data;
  // Freeze the clock so every write lands in the same millisecond; versions must still differ and stay increasing.
  const realNow = Date.now; Date.now = () => Date.parse(d.updated_at);
  let r1;
  try { r1 = await c('PATCH', `/api/decks/${d.id}`, { name: 'One', if_updated_at: d.updated_at }); } finally { Date.now = realNow; }
  assert.equal(r1.status, 200); assert.ok(r1.data.updated_at > d.updated_at, 'updated_at strictly increases');
  assert.equal((await c('GET', `/api/decks/${d.id}`)).data.updated_at, r1.data.updated_at);
  const r2 = await c('PATCH', `/api/decks/${d.id}`, { name: 'Two', if_updated_at: d.updated_at });
  assert.equal(r2.status, 409); assert.equal(r2.data.conflict, true); assert.equal(r2.data.updated_at, r1.data.updated_at);
  assert.equal((await c('GET', `/api/decks/${d.id}`)).data.name, 'One');
  assert.equal((await c('PATCH', `/api/decks/${d.id}`, { name: 'Three' })).status, 200);
});
await t('deck cap and PATCH limit', async () => {
  const c = client('10.3.0.1');
  await c('POST', '/api/auth/signup', { email: 'cap@x.com', username: 'capper', password: 'longenough' });
  const uid = env.DB._db.prepare("SELECT id FROM users WHERE username = 'capper'").get().id;
  const ins = env.DB._db.prepare("INSERT INTO decks (id, owner, name, format) VALUES (?, ?, 'x', 'modern')");
  for (let i = 0; i < 1000; i++) ins.run('fill' + String(i).padStart(6, '0'), uid);
  const r = await c('POST', '/api/decks', { name: 'one too many' });
  assert.equal(r.status, 409); assert.match(r.data.error, /1,000-deck limit/);
  assert.equal((await c('POST', '/api/import/save', { decks: [{ name: 'y' }] })).status, 409);
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 1800; i++) env.DB._db.prepare('INSERT INTO hits (key, at) VALUES (?, ?)').run('patch:' + uid, now);
  const lim = await c('PATCH', '/api/decks/fill000000', { name: 'z' });
  assert.equal(lim.status, 429); assert.ok(Number(lim.headers.get('Retry-After')) > 0, 'Retry-After on 429');
});
await t('imports count decks per day', async () => {
  const c = client('10.4.0.1');
  await c('POST', '/api/auth/signup', { email: 'imp@x.com', username: 'importer', password: 'longenough' });
  const uid = env.DB._db.prepare("SELECT id FROM users WHERE username = 'importer'").get().id;
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 295; i++) env.DB._db.prepare('INSERT INTO hits (key, at) VALUES (?, ?)').run('import-save:' + uid, now);
  assert.equal((await c('POST', '/api/import/save', { decks: Array.from({ length: 6 }, () => ({})) })).status, 429);
  assert.equal((await c('POST', '/api/import/save', { decks: Array.from({ length: 5 }, () => ({})) })).status, 200);
});
await t('deck pages get per-deck previews; sitemap lists complete public decks and their brewers', async () => {
  const e2 = { ...env, ASSETS: { fetch: r => new Response('<title>the75</title><meta property="og:title" content="the75"><meta property="og:image" content="/x.png"><meta name="twitter:image" content="/x.png">', { headers: { 'Content-Type': 'text/html' } }) } };
  const c = client('10.5.0.1');
  await c('POST', '/api/auth/signup', { email: 'prev@x.com', username: 'previewer', password: 'longenough' });
  const d = (await c('POST', '/api/decks', { name: 'A <b>"Deck"</b> $&', format: 'pauper', is_public: true, cover: P1 })).data;
  const html = await (await worker.fetch(new Request(ORIGIN + '/decks/' + d.id), e2, ctx)).text();
  assert.match(html, /<title>A &lt;b&gt;&quot;Deck&quot;&lt;\/b&gt; \$&amp; · Pauper deck on the75<\/title>/);
  assert.match(html, /art_crop\/front\/a\/a\/aaaa1111-/);
  await c('PATCH', `/api/decks/${d.id}`, { is_public: false });
  assert.doesNotMatch(await (await worker.fetch(new Request(ORIGIN + '/decks/' + d.id), e2, ctx)).text(), /Pauper/);
  await c('PATCH', `/api/decks/${d.id}`, { is_public: true });
  // Only complete public decks (60+ main) go in the sitemap, with their brewers' profiles; thin decks stay out.
  let sm = await worker.fetch(new Request(ORIGIN + '/sitemap.xml'), env, ctx);
  assert.equal(sm.headers.get('Content-Type').split(';')[0], 'application/xml');
  let xml = await sm.text();
  assert.doesNotMatch(xml, new RegExp('/decks/' + d.id)); assert.doesNotMatch(xml, /\/users\/previewer</);
  await c('PATCH', `/api/decks/${d.id}`, { cards: [{ o: O1, p: P1, q: 60, b: 'main', n: 'Lightning Bolt' }] });
  xml = await (await worker.fetch(new Request(ORIGIN + '/sitemap.xml'), env, ctx)).text();
  assert.match(xml, new RegExp('/decks/' + d.id)); assert.match(xml, /\/users\/previewer</);
  // The Worker builds the preview itself, so _headers can't apply: it must carry the security headers (and a script hash).
  const e3 = { ...env, ASSETS: { fetch: () => new Response('<title>the75</title><script>window.x=1</script>', { headers: { 'Content-Type': 'text/html' } }) } };
  const pr = await worker.fetch(new Request(ORIGIN + '/decks/' + d.id), e3, ctx);
  const csp = pr.headers.get('Content-Security-Policy');
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+/]+=*'/); assert.match(csp, /object-src 'self' blob:/); assert.doesNotMatch(csp, /CSP_SCRIPT_HASH/);
  assert.equal(pr.headers.get('X-Content-Type-Options'), 'nosniff'); assert.equal(pr.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(pr.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(pr.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
  assert.equal(pr.headers.get('Permissions-Policy'), 'camera=(), microphone=(), geolocation=(), payment=()');
  // Same policy text as public/_headers, apart from the hash.
  const { readFileSync } = await import('node:fs');
  const fileCsp = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').match(/Content-Security-Policy: (.+)/)[1];
  assert.equal(csp.replace(/ 'sha256-[^']+'/, ' %CSP_SCRIPT_HASH%'), fileCsp);
});
await t('www and workers.dev get a 301 to the75.gg; plain app pages get a canonical link', async () => {
  for (const host of ['https://www.the75.gg', 'https://the75.mpr0317.workers.dev']) {
    const r = await worker.fetch(new Request(host + '/tools/rules?q=1'), env, ctx);
    assert.equal(r.status, 301); assert.equal(r.headers.get('Location'), 'https://the75.gg/tools/rules?q=1');
  }
  const shell = '<!doctype html><html><head><title>the75</title></head><body><div id="root"></div></body></html>';
  const e2 = { ...env, ASSETS: { fetch: () => new Response(shell, { headers: { 'Content-Type': 'text/html' } }) } };
  const html = await (await worker.fetch(new Request(ORIGIN + '/settings/?tab=profile'), e2, ctx)).text();
  assert.match(html, /<link rel="canonical" href="https:\/\/the75.gg\/settings">/);
});
/* ---------------- crawlable tournament pages (worker/seo.js) ---------------- */
await t('meta, archetype, event and list pages are pre-rendered for search engines', async () => {
  const shell = '<!doctype html><html><head><title>the75</title><meta name="description" content="x"><meta property="og:title" content="the75"><meta property="og:description" content="x"><meta name="twitter:title" content="the75"><meta name="twitter:description" content="x"><script>window.t=1</script></head><body><div id="root"></div></body></html>';
  const e2 = { ...env, ASSETS: { fetch: () => new Response(shell, { headers: { 'Content-Type': 'text/html' } }) } };
  // A stand-in for MetaScout's REST API.
  const arch = { id: 7, format: 'pauper', name: 'Mono-Red <Kuldotha>', colors: 'R', count60: 41, share30: 0.123, main: [{ card: 'Mountain', incl: 1, avg: 14 }, { card: 'Kuldotha Rebirth', incl: 1, avg: 4 }, { card: 'Fireblast', incl: 0.5, avg: 2 }], side: [{ card: 'Molten Rain', incl: 0.8, avg: 2 }], decks: [{ id: 'mtgo:1', player: 'zed', event: 'Pauper Challenge 32', date: '2026-10-18', finish: 1, record: '7-1', source: 'mtgo' }], spicy: [] };
  const routes = [
    [/snapshots\?key=eq\.arch%3A7&/, [{ data: arch, updated_at: '2026-10-19T10:00:00Z' }]],
    [/snapshots\?key=eq\.arch%3A8&/, []],
    [/snapshots\?key=eq\.meta%3Apauper&/, [{ data: { windows: { 30: { all: { decks: 900, events: 40, archetypes: [{ id: 7, name: 'Mono-Red <Kuldotha>', share: 0.123, delta: 0.01, top8: 9 }] } } } }, updated_at: '2026-10-19T10:00:00Z' }]],
    [/events\?id=eq\.mtgo%3Ap1&/, [{ id: 'mtgo:p1', source: 'mtgo', format: 'pauper', name: 'Pauper Challenge 32', kind: 'challenge', date: '2026-10-18', players: 120 }]],
    [/decks\?event_id=eq\.mtgo%3Ap1&/, [{ id: 'mtgo:1', player: 'zed', finish: 1, record: '7-1', archetype_id: 7 }, { id: 'mtgo:2', player: 'amy', finish: 2, record: '6-2', archetype_id: null, deck_name: 'Elves' }]],
    [/archetypes\?id=in\.\(7\)/, [{ id: 7, name: 'Mono-Red <Kuldotha>' }]],
    [/archetypes\?id=eq\.7&/, [{ id: 7, name: 'Mono-Red <Kuldotha>' }]],
    // MetaScout's seo_list RPC (migration 019): the deck with its event and archetype in one call; null when unknown.
    [/^rpc\/seo_list\?p_id=mtgo%3A1$/, { id: 'mtgo:1', event_id: 'mtgo:p1', source: 'mtgo', format: 'pauper', date: '2026-10-18', player: 'zed', main: { Mountain: 14, 'Kuldotha Rebirth': 4 }, side: { 'Molten Rain': 2 }, finish: 1, record: '7-1', archetype_id: 7, event: { id: 'mtgo:p1', name: 'Pauper Challenge 32', date: '2026-10-18', players: 120 }, archetype: { id: 7, name: 'Mono-Red <Kuldotha>' } }],
    [/^rpc\/seo_list\?/, null],
    [/decks\?id=eq\.mtgo%3A1&/,[{ id: 'mtgo:1', event_id: 'mtgo:p1', source: 'mtgo', format: 'pauper', date: '2026-10-18', player: 'zed', main: { Mountain: 14, 'Kuldotha Rebirth': 4 }, side: { 'Molten Rain': 2 }, finish: 1, record: '7-1', archetype_id: 7 }]],
    [/snapshots\?key=like\.arch:\*/, [{ key: 'arch:7', updated_at: '2026-10-19T10:00:00Z', n: 41, name: 'Mono-Red <Kuldotha>', format: 'pauper' }, { key: 'arch:9', updated_at: '2026-10-19T10:00:00Z', n: 1 }]],
    [/^events\?format=in/, [{ id: 'mtgo:p1', date: '2026-10-18' }]],
    [/^decks\?format=in/, [{ id: 'mtgo:1', date: '2026-10-18', player: 'zed' }]],
    [/^decks\?player=ilike\.ZED&/, [{ id: 'mtgo:1', player: 'zed', format: 'pauper', date: '2026-10-18', record: '7-1', finish: 1, archetype_id: 7, event_id: 'mtgo:p1' }]],
    [/^decks\?player=ilike\.zed&/, [{ id: 'mtgo:1', player: 'zed', format: 'pauper', date: '2026-10-18', record: '7-1', finish: 1, archetype_id: 7, event_id: 'mtgo:p1' }]],
    [/^events\?id=in\.\(%22mtgo%3Ap1%22\)/, [{ id: 'mtgo:p1', name: 'Pauper Challenge 32', date: '2026-10-18', kind: 'challenge', players: 120 }]],
  ];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    const s = String(u);
    if (!s.startsWith('https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/')) return realFetch(u, init);
    const path = s.slice('https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/'.length);
    const hit = routes.find(([re]) => re.test(path));
    return new Response(JSON.stringify(hit ? hit[1] : []), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const get = async p => { const r = await worker.fetch(new Request(ORIGIN + p), e2, ctx); return { status: r.status, html: await r.text(), headers: r.headers }; };
    const A7 = '/meta/archetype/7-mono-red-kuldotha-pauper';
    // The bare number (and any old name) moves permanently to the archetype's readable address, query kept.
    let r = await get('/meta/archetype/7?x=1');
    assert.equal(r.status, 301); assert.equal(r.headers.get('Location'), ORIGIN + A7 + '?x=1');
    assert.equal((await get('/meta/archetype/7-old-name')).headers.get('Location'), ORIGIN + A7);
    r = await get(A7);
    assert.equal(r.status, 200);
    assert.match(r.html, /<title>Mono-Red &lt;Kuldotha&gt; Pauper decklist \(October 2026\): sideboard and meta share · the75<\/title>/);
    assert.match(r.html, /<meta name="description" content="Mono-Red &lt;Kuldotha&gt; is 12\.3% of the Pauper metagame[^"]*Core cards: Kuldotha Rebirth, Fireblast\./);
    assert.match(r.html, /<link rel="canonical" href="https:\/\/the75\.gg\/meta\/archetype\/7-mono-red-kuldotha-pauper">/);
    assert.match(r.html, /<link rel="alternate" hreflang="en" href="https:\/\/the75\.gg\/meta\/archetype\/7-mono-red-kuldotha-pauper">\n<link rel="alternate" hreflang="ja" href="https:\/\/the75\.gg\/ja\/meta\/archetype\/7-mono-red-kuldotha-pauper">\n<link rel="alternate" hreflang="x-default" href="https:\/\/the75\.gg\/meta\/archetype\/7-mono-red-kuldotha-pauper">/);
    assert.match(r.html, /<div id="root"><div class="wrap page seo">[\s\S]*<h1>Mono-Red &lt;Kuldotha&gt;<\/h1>/);
    assert.match(r.html, /<li>4 Kuldotha Rebirth<\/li>/);
    assert.match(r.html, /href="\/lists\/mtgo%3A1"/);
    // JSON-LD can't be closed early by a name, and only the real inline script is hashed into the CSP.
    assert.match(r.html, /"name":"Mono-Red \\u003cKuldotha>"/);
    assert.match(r.headers.get('Content-Security-Policy'), /script-src 'self' 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+/]+=*' https:\/\/static\.cloudflareinsights\.com;/);
    assert.equal((await get('/meta/archetype/8')).status, 404);
    r = await get('/meta?format=pauper');
    assert.match(r.html, /<title>Pauper meta \(October 2026\): top decks and metagame share · the75<\/title>/);
    assert.match(r.html, /href="\/meta\/archetype\/7-mono-red-kuldotha-pauper"/);
    // The Japanese site: Japanese title and description, its own canonical, links that stay on /ja, and redirects that do too.
    r = await get('/ja' + A7);
    assert.equal(r.status, 200);
    assert.match(r.html, /<title>Mono-Red &lt;Kuldotha&gt;（パウパー）デッキリスト 2026年10月：サイドボードとメタシェア · the75<\/title>/);
    assert.match(r.html, /<meta name="description" content="Mono-Red &lt;Kuldotha&gt;は過去30日間のパウパーメタゲームの12\.3%を占め/);
    assert.match(r.html, /<link rel="canonical" href="https:\/\/the75\.gg\/ja\/meta\/archetype\/7-mono-red-kuldotha-pauper">/);
    assert.match(r.html, /<meta property="og:locale" content="ja_JP">/);
    assert.match(r.html, /href="\/ja\/lists\/mtgo%3A1"/); assert.match(r.html, /href="\/ja\/meta\?format=pauper"/); assert.doesNotMatch(r.html, /href="\/lists\//);
    assert.equal((await get('/ja/meta/archetype/7')).headers.get('Location'), ORIGIN + '/ja' + A7);
    assert.match((await get('/ja/meta?format=pauper')).html, /<title>パウパーのメタゲーム（2026年10月）：トップデッキとシェア · the75<\/title>/);
    assert.match((await get('/ja/events/mtgo%3Ap1')).html, /優勝：zed（Mono-Red &lt;Kuldotha&gt;）。/);
    assert.match((await get('/ja/tools/top8')).html, /<title>トップ8 IDカリキュレーター · the75<\/title>/);
    r = await get('/ja/brand/og.png'); assert.equal(r.status, 301); assert.equal(r.headers.get('Location'), ORIGIN + '/brand/og.png');
    assert.match((await get('/meta')).html, /canonical" href="https:\/\/the75\.gg\/meta\?format=modern"/);
    r = await get('/events/mtgo%3Ap1');
    assert.match(r.html, /<title>Pauper Challenge 32 \(Pauper, 2026-10-18\) results and decklists · the75<\/title>/);
    assert.match(r.html, /Won by zed with Mono-Red &lt;Kuldotha&gt;\. Top 8: Mono-Red &lt;Kuldotha&gt;, Elves\./);
    // Player pages: every result, one address per player, thin (one event) pages kept out of the index.
    r = await get('/players/zed');
    assert.equal(r.status, 200);
    assert.match(r.html, /<title>zed: MTG tournament results and decklists · the75<\/title>/);
    assert.match(r.html, /1 event, 1 Top 8, best finish 1st at Pauper Challenge 32\. Plays Mono-Red &lt;Kuldotha&gt; in Pauper\./);
    assert.match(r.html, /<a href="\/lists\/mtgo%3A1">Mono-Red &lt;Kuldotha&gt;<\/a> \(<a href="\/meta\/archetype\/7-mono-red-kuldotha-pauper">Pauper<\/a>\) at <a href="\/events\/mtgo%3Ap1">Pauper Challenge 32<\/a>, 1st/);
    assert.match(r.html, /<meta name="robots" content="noindex, follow">/);
    r = await get('/players/ZED'); assert.equal(r.status, 301); assert.equal(r.headers.get('Location'), ORIGIN + '/players/zed');
    assert.equal((await get('/players/nobody')).status, 404);
    assert.match((await get('/events/mtgo%3Ap1')).html, /<li><a href="\/players\/zed">zed<\/a> \(<a href="\/lists\/mtgo%3A1">list<\/a>\)/);
    r = await get('/lists/mtgo%3A1');
    assert.match(r.html, /<title>zed&#39;s Mono-Red &lt;Kuldotha&gt; \(1st\) · Pauper Challenge 32 · Pauper decklist · the75<\/title>/);
    assert.match(r.html, /<h2>Main deck \(18\)<\/h2>/);
    assert.equal((await get('/lists/mtgo%3A404')).status, 404);
    assert.match((await get('/tools/top8')).html, /<title>Top 8 draw calculator · the75<\/title>/);
    r = await get('/calendar');
    assert.match(r.html, /<title>Magic competitive calendar: Pro Tours, Regionals, Spotlights and qualifiers · the75<\/title>/);
    assert.match(r.html, /2027-12-03 to 2027-12-05: <a href="https:\/\/magic\.wizards\.com\/[^"]+" rel="noopener">Magic World Championship 33<\/a> \(Worlds, MagicCon: Amsterdam, Netherlands\)/);
    assert.match(r.html, /"@type":"Event","name":"Magic World Championship 33","startDate":"2027-12-03","endDate":"2027-12-05"/);
    let ical = await worker.fetch(new Request(ORIGIN + '/calendar/pt-nauctis.ics'), env, ctx);
    assert.equal(ical.status, 200); assert.match(ical.headers.get('Content-Type'), /^text\/calendar/);
    let body = await ical.text();
    assert.match(body, /^BEGIN:VCALENDAR\r\n/); assert.match(body, /DTSTART;VALUE=DATE:20270226\r\nDTEND;VALUE=DATE:20270301/);
    assert.ok(body.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75), 'lines folded');
    assert.equal((await worker.fetch(new Request(ORIGIN + '/calendar/nope.ics'), env, ctx)).status, 404);
    body = await (await worker.fetch(new Request(ORIGIN + '/calendar.ics?show=majors'), env, ctx)).text();
    assert.match(body, /UID:worlds-33@the75\.gg/); assert.doesNotMatch(body, /UID:rc-27-stlouis/);
    r = await get('/tools/rounds');
    assert.match(r.html, /<h2>How many Swiss rounds for my tournament\?<\/h2>/);
    assert.match(r.html, /<tr><td>33–64<\/td><td>6<\/td><\/tr>/); assert.match(r.html, /<tr><td>410\+<\/td><td>10<\/td><\/tr>/);
    // Anything the Worker has nothing to add to is the plain asset.
    assert.equal((await worker.fetch(new Request(ORIGIN + '/settings'), env, ctx).then(x => x.text())), 'asset');
    const sm = await (await worker.fetch(new Request(ORIGIN + '/sitemap-meta.xml'), env, ctx)).text();
    assert.match(sm, /<loc>https:\/\/the75\.gg\/meta\/archetype\/7-mono-red-kuldotha-pauper<\/loc><lastmod>2026-10-19<\/lastmod><xhtml:link rel="alternate" hreflang="en" href="https:\/\/the75\.gg\/meta\/archetype\/7-mono-red-kuldotha-pauper"\/><xhtml:link rel="alternate" hreflang="ja" href="https:\/\/the75\.gg\/ja\/meta\/archetype\/7-mono-red-kuldotha-pauper"\/>/);
    assert.match(sm, /<loc>https:\/\/the75\.gg\/ja\/meta\/archetype\/7-mono-red-kuldotha-pauper<\/loc>/);
    assert.doesNotMatch(sm, /archetype\/9/); assert.match(sm, /meta\?format=premodern/);
    const se = await (await worker.fetch(new Request(ORIGIN + '/sitemap-events.xml'), env, ctx)).text();
    assert.match(se, /\/events\/mtgo%3Ap1</); assert.match(se, /\/lists\/mtgo%3A1</); assert.match(se, /<loc>https:\/\/the75\.gg\/players\/zed<\/loc><lastmod>2026-10-18/);
    assert.doesNotMatch(se, /\/ja\//); // English only: the stored copy has to fit in one D1 row
    // MetaScout down: the plain app page (still with its canonical link), not an error.
    globalThis.fetch = async () => new Response('nope', { status: 503 });
    const u7 = 'https://the75.gg' + A7;
    assert.equal((await get(A7)).html, shell.replace('</head>', `<link rel="canonical" href="${u7}">\n<meta property="og:url" content="${u7}">\n<link rel="alternate" hreflang="en" href="${u7}">\n<link rel="alternate" hreflang="ja" href="https://the75.gg/ja${A7}">\n<link rel="alternate" hreflang="x-default" href="${u7}">\n</head>`));
    // ...and the sitemaps fall back to their last good copy, even once it's due for a rebuild.
    env.DB._db.prepare("UPDATE seo_cache SET updated_at = '2026-01-01T00:00:00Z'").run();
    r = await worker.fetch(new Request(ORIGIN + '/sitemap-events.xml'), env, ctx);
    assert.equal(r.status, 200); assert.match(await r.text(), /\/lists\/mtgo%3A1</);
    env.DB._db.prepare("DELETE FROM seo_cache WHERE key = '/sitemap-meta.xml'").run();
    assert.equal((await worker.fetch(new Request(ORIGIN + '/sitemap-meta.xml'), env, ctx)).status, 503);
  } finally { globalThis.fetch = realFetch; }
});
await t('embeds: public decks and the metagame, framable anywhere, private decks hidden', async () => {
  const c = client('10.7.0.1');
  await c('POST', '/api/auth/signup', { email: 'emb@x.com', username: 'embedder', password: 'longenough' });
  const d = (await c('POST', '/api/decks', { name: 'Bolt <Tribal>', format: 'modern', is_public: true, cards: [{ o: O1, p: P1, q: 4, b: 'main', n: 'Lightning Bolt' }, { o: O1, p: '', q: 2, b: 'side', n: 'Lightning Bolt' }] })).data;
  let r = await worker.fetch(new Request(ORIGIN + '/embed/decks/' + d.id), env, ctx);
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Security-Policy'), /frame-ancestors \*/);
  assert.match(r.headers.get('Content-Security-Policy'), /default-src 'none'/);
  assert.equal(r.headers.get('X-Frame-Options'), null);
  assert.match(html, /<h1><a href="https:\/\/the75\.gg\/decks\/\w+\?utm_source=embed&utm_medium=iframe&utm_campaign=deck" target="_blank" rel="noopener">Bolt &lt;Tribal&gt;<\/a><\/h1>/);
  assert.match(html, /<h2>Sideboard<\/h2><div class="cols"><ul><li><span class="q">2<\/span> Lightning Bolt<\/li>/);
  assert.doesNotMatch(html, /<script/);
  assert.match(await (await worker.fetch(new Request(ORIGIN + `/embed/decks/${d.id}?theme=light`), env, ctx)).text(), /--bg:#fbfaf7/);
  // The deck page itself carries the list for search engines.
  const e2 = { ...env, ASSETS: { fetch: () => new Response('<html><head><title>the75</title></head><body><div id="root"></div></body></html>', { headers: { 'Content-Type': 'text/html' } }) } };
  assert.match(await (await worker.fetch(new Request(ORIGIN + '/decks/' + d.id), e2, ctx)).text(), /<div id="root"><div class="wrap page seo"><h1>Bolt &lt;Tribal&gt;<\/h1>[\s\S]*<h2>Main deck \(4\)<\/h2><ul><li>4 Lightning Bolt<\/li><\/ul>/);
  await c('PATCH', `/api/decks/${d.id}`, { is_public: false });
  r = await worker.fetch(new Request(ORIGIN + '/embed/decks/' + d.id), env, ctx);
  assert.equal(r.status, 404); assert.doesNotMatch(await r.text(), /Tribal/);
  assert.equal((await worker.fetch(new Request(ORIGIN + '/embed/nope'), env, ctx)).status, 404);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify([{ data: { windows: { 30: { all: { decks: 900, events: 40, archetypes: [{ id: 7, name: 'Red <Deck>', share: 0.12, delta: 0 }, { id: null, name: 'Other', share: 0.06, delta: 0 }] } } } }, updated_at: '2026-10-19' }]), { headers: { 'Content-Type': 'application/json' } });
  try {
    const m = await (await worker.fetch(new Request(ORIGIN + '/embed/meta/pauper'), env, ctx)).text();
    assert.match(m, /<i style="width:100\.0%"><\/i><span>1\. <a href="https:\/\/the75\.gg\/meta\/archetype\/7-red-deck-pauper\?utm_source=embed[^"]*" target="_blank" rel="noopener">Red &lt;Deck&gt;<\/a><\/span><span>12\.0%<\/span>/);
    assert.match(m, /<span>2\. Other<\/span>/);
    assert.equal((await worker.fetch(new Request(ORIGIN + '/embed/meta/cedh'), env, ctx)).status, 404);
  } finally { globalThis.fetch = realFetch; }
});
await t('card pages: build-time data from tournament lists, pre-rendered for search engines', async () => {
  const { buildCardSeo } = await import('../scripts/seo-cards.mjs');
  const cards = [
    { i: '4457ed35-7c10-48c8-9776-456485fdf070', n: 'Lightning Bolt', m: '{R}', t: 'Instant', l: 'nnlllll', k: 'normal', d: 'aaaa1111-0000-0000-0000-000000000002' },
    { i: 'bbbb0000-1111-2222-3333-444455556666', n: 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', m: '{2}{R}', t: 'Enchantment — Saga // Enchantment Creature — Goblin Shaman', l: 'lllllll', k: 'transform', f: ['Fable of the Mirror-Breaker', 'Reflection of Kiki-Jiki'], d: 'bbbb2222-0000-0000-0000-000000000001' },
  ];
  const text = { '4457ed35-7c10-48c8-9776-456485fdf070': { x: 'Lightning Bolt deals 3 damage to any target.' }, 'bbbb0000-1111-2222-3333-444455556666': { faces: [{ n: 'Fable of the Mirror-Breaker', x: 'Saga.' }, { n: 'Reflection of Kiki-Jiki', x: 'Copy.' }] } };
  const prints = { '4457ed35-7c10-48c8-9776-456485fdf070': [{ u: 1.5, uf: 9.99 }, { u: 0.75 }] };
  const archetypes = [
    { id: 5, name: 'Boros <Burn>', format: 'modern', share: 0.061, count: 80, main: [{ card: 'Lightning Bolt', incl: 1, avg: 4 }], side: [{ card: 'Lightning Bolt', incl: 0.1, avg: 1 }] },
    { id: 6, name: 'Rakdos Midrange', format: 'pioneer', share: 0.09, count: 50, main: [{ card: 'Fable of the Mirror-Breaker', incl: 0.95, avg: 3.6 }], side: [] },
    { id: 7, name: 'One-off', format: 'modern', share: 0.001, count: 1, main: [{ card: 'Lightning Bolt', incl: 1, avg: 4 }], side: [] },
  ];
  const { shards, played, links, bySlug } = buildCardSeo(cards, text, prints, archetypes, { '4457ed35-7c10-48c8-9776-456485fdf070': '稲妻' });
  const FABLE = 'fable-of-the-mirror-breaker-reflection-of-kiki-jiki';
  assert.deepEqual(links, { 'Lightning Bolt': 'lightning-bolt', 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki': FABLE, 'Fable of the Mirror-Breaker': FABLE });
  assert.equal(bySlug.li['lightning-bolt'], '4457ed35-7c10-48c8-9776-456485fdf070');
  assert.deepEqual([...played].sort(), [FABLE, 'lightning-bolt']);
  const bolt = shards['44']['4457ed35-7c10-48c8-9776-456485fdf070'];
  assert.equal(bolt.u, 0.75);
  assert.deepEqual(bolt.use, [{ a: 5, n: 'Boros <Burn>', f: 'modern', s: 0.061, i: 1, v: 4, b: 'main' }], 'one entry per archetype, main board wins, 1-deck archetypes skipped');
  assert.equal(shards.bb['bbbb0000-1111-2222-3333-444455556666'].use[0].n, 'Rakdos Midrange', 'front-face names match double-faced cards');
  assert.match(shards.bb['bbbb0000-1111-2222-3333-444455556666'].x, /^Fable of the Mirror-Breaker: Saga\.\nReflection/);
  assert.equal(played.length, 2);

  const shell = '<!doctype html><html><head><title>the75</title><meta name="description" content="x"></head><body><div id="root"></div></body></html>';
  const e2 = { ...env, ASSETS: { fetch: r => {
    const path = new URL(r.url).pathname;
    if (path === '/data/seo/links.json') return new Response(JSON.stringify(links), { headers: { 'Content-Type': 'application/json' } });
    const sl = path.match(/^\/data\/seo\/s\/(\w\w)\.json$/);
    if (sl) return bySlug[sl[1]] ? new Response(JSON.stringify(bySlug[sl[1]]), { headers: { 'Content-Type': 'application/json' } }) : new Response(shell, { headers: { 'Content-Type': 'text/html' } });
    const m = path.match(/^\/data\/seo\/(\w\w)\.json$/);
    if (m) return shards[m[1]] ? new Response(JSON.stringify(shards[m[1]]), { headers: { 'Content-Type': 'application/json' } }) : new Response(shell, { headers: { 'Content-Type': 'text/html' } });
    return new Response(shell, { headers: { 'Content-Type': 'text/html' } });
  } } };
  const get = async p => { const r = await worker.fetch(new Request(ORIGIN + p), e2, ctx); return { status: r.status, text: await r.text() }; };
  // Old links by oracle id move to the card's name.
  const old = await worker.fetch(new Request(ORIGIN + '/cards/4457ed35-7c10-48c8-9776-456485fdf070'), e2, ctx);
  assert.equal(old.status, 301); assert.equal(old.headers.get('Location'), ORIGIN + '/cards/lightning-bolt');
  const r = await get('/cards/lightning-bolt');
  assert.equal(r.status, 200);
  assert.match(r.text, /<title>Lightning Bolt \(MTG\): price, legality and the decks that play it · the75<\/title>/);
  assert.match(r.text, /<meta name="description" content="Lightning Bolt \{R\}, Instant\. Legal in Modern, Legacy, Vintage, Pauper, Premodern\. From \$0\.75\. Played in Boros &lt;Burn&gt; \(Modern\)\.">/);
  assert.match(r.text, /<li><a href="\/meta\/archetype\/5-boros-burn-modern">Boros &lt;Burn&gt;<\/a> \(Modern, 6\.1% of the meta\): 4 in the main deck of 100% of lists<\/li>/);
  assert.match(r.text, /<li>Standard: Not legal<\/li>/);
  assert.match(r.text, /canonical" href="https:\/\/the75\.gg\/cards\/lightning-bolt"/);
  // The Japanese card page leads with the Japanese name.
  const ja = await get('/ja/cards/lightning-bolt');
  assert.match(ja.text, /<title>稲妻（MTG）：価格・使用可能フォーマット・採用デッキ · the75<\/title>/);
  assert.match(ja.text, /<meta name="description" content="稲妻（Lightning Bolt） \{R\}、Instant。モダン、レガシー、ヴィンテージ、パウパー、プレモダンで使用可能。\$0\.75から。/);
  assert.match(ja.text, /canonical" href="https:\/\/the75\.gg\/ja\/cards\/lightning-bolt"/);
  assert.equal((await get('/cards/44000000-0000-0000-0000-000000000000')).status, 404);
  assert.equal((await get('/cards/no-such-card')).status, 200); // no slug file for it: the app's own not-found page
  // Public decks link the cards that have pages; basics and unplayed cards stay plain text.
  const c = client('10.7.0.9', e2);
  await c('POST', '/api/auth/signup', { email: 'links@x.com', username: 'linker', password: 'longenough' });
  const dk = (await c('POST', '/api/decks', { name: 'Burn', format: 'modern', is_public: true, cards: [{ o: O1, p: P1, q: 4, b: 'main', n: 'Lightning Bolt' }] })).data;
  assert.match((await get('/decks/' + dk.id)).text, /<li>4 <a href="\/cards\/lightning-bolt">Lightning Bolt<\/a><\/li>/);
  // A shard that isn't there (an id from an older card file): the plain app page, with its canonical link.
  const u0 = 'https://the75.gg/cards/00000000-0000-0000-0000-000000000000';
  assert.equal((await get('/cards/00000000-0000-0000-0000-000000000000')).text, shell.replace('</head>', `<link rel="canonical" href="${u0}">\n<meta property="og:url" content="${u0}">\n<link rel="alternate" hreflang="en" href="${u0}">\n<link rel="alternate" hreflang="ja" href="https://the75.gg/ja/cards/00000000-0000-0000-0000-000000000000">\n<link rel="alternate" hreflang="x-default" href="${u0}">\n</head>`));
});
await t('IndexNow: new pages are sent in both languages, with the key file the site serves', async () => {
  let sent;
  const status = await pingIndexNow(['/reports/modern/2026-11-23', '/meta?format=modern'], async (u, init) => { sent = { u, body: JSON.parse(init.body) }; return new Response('', { status: 202 }); });
  assert.equal(status, 202); assert.equal(sent.u, 'https://api.indexnow.org/indexnow');
  assert.deepEqual(sent.body, { host: 'the75.gg', key: INDEXNOW_KEY, keyLocation: `https://the75.gg/${INDEXNOW_KEY}.txt`,
    urlList: ['https://the75.gg/reports/modern/2026-11-23', 'https://the75.gg/ja/reports/modern/2026-11-23', 'https://the75.gg/meta?format=modern', 'https://the75.gg/ja/meta?format=modern'] });
  assert.equal(readFileSync(new URL(`../public/${INDEXNOW_KEY}.txt`, import.meta.url), 'utf8'), INDEXNOW_KEY);
  assert.equal(await pingIndexNow([], () => { throw new Error('no call'); }), null);
});
await t('weekly meta reports: written once a week, served as pages, JSON, RSS and in the sitemap', async () => {
  const shell = '<!doctype html><html><head><title>the75</title><meta name="description" content="x"></head><body><div id="root"></div></body></html>';
  const e2 = { ...env, ASSETS: { fetch: () => new Response(shell, { headers: { 'Content-Type': 'text/html' } }) } };
  const today = new Date().toISOString().slice(0, 10);
  const snaps = {
    'meta:pauper': { windows: { 7: { all: { decks: 1200, events: 30, archetypes: [
      { id: 7, name: 'Mono-Red Kuldotha', colors: 'R', count: 140, share: 0.117, prevShare: 0.1, delta: 0.017, top8: 12, wins: 3 },
      { id: 8, name: 'Elves', colors: 'G', count: 60, share: 0.05, prevShare: 0.08, delta: -0.03, top8: 2, wins: 0 },
      { id: 9, name: 'Faeries', colors: 'UB', count: 50, share: 0.042, prevShare: 0.01, delta: 0.032, top8: 4, wins: 1 }] } } } },
    'breakouts:pauper': { newArchetypes: [{ id: 11, name: 'Golgari <Gardens>', colors: 'BG', firstSeen: today, count: 3, bestFinish: 5, deckId: 'mtgo:5' }], rising: [], spicy: [], newCards: [{ card: 'Some Card', firstSeen: today, decks: 4, top8: 1, archetypes: ['Elves'] }] },
    'top:pauper': { events: [{ id: 'mtgo:p9', name: 'Pauper Challenge 64', date: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), source: 'mtgo', players: 130, url: '', decks: [{ id: 'mtgo:9', player: 'zed', finish: 1, record: '8-1', archId: 9, archName: 'Faeries' }] }], leagues: [] },
  };
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (u, init) => {
    const s = String(u);
    if (!s.includes('supabase.co/rest/v1/')) return realFetch(u, init);
    calls++;
    const key = decodeURIComponent((s.match(/key=eq\.([^&]+)/) || [])[1] || '');
    return new Response(JSON.stringify(snaps[key] ? [{ data: snaps[key], updated_at: new Date().toISOString() }] : []), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const get = async p => { const r = await worker.fetch(new Request(ORIGIN + p), e2, ctx); return { status: r.status, text: await r.text(), headers: r.headers }; };
    // The first visit of the week writes the missing reports (only Pauper has data here).
    let r = await get('/reports');
    assert.equal(r.status, 200);
    assert.match(r.text, /<title>Weekly Magic meta reports · the75<\/title>/);
    assert.match(r.text, /application\/rss\+xml/);
    // No ANTHROPIC_API_KEY in tests, so the template summary is used.
    assert.match(r.text, /Faeries gained the most Pauper share this week, up 3\.2 points to 4\.2%\. Mono-Red Kuldotha remains the most-played deck at 11\.7%\. Elves dropped 3\.0 points to 5\.0%\. New archetypes this week: Golgari &lt;Gardens&gt;\./);
    const rows = env.DB._db.prepare('SELECT format, week FROM meta_reports').all();
    assert.equal(rows.length, 1); assert.equal(rows[0].format, 'pauper');
    const week = rows[0].week;
    assert.equal(new Date(week + 'T00:00:00Z').getUTCDay(), 1, 'weeks start on Monday');
    r = await get(`/reports/pauper/${week}`);
    assert.match(r.text, /<title>Pauper meta report: [A-Z][a-z]{2} \d+ to [A-Z][a-z]{2} \d+, \d{4} · the75<\/title>/);
    assert.match(r.text, /<link rel="canonical" href="https:\/\/the75\.gg\/reports\/pauper\/\d{4}-\d{2}-\d{2}">/);
    assert.match(r.text, /"@type":"Article"/);
    assert.match(r.text, /<h2>Falling<\/h2><ul><li><a href="\/meta\/archetype\/8-elves-pauper">Elves<\/a>: 5\.0% \(-3\.0\)/);
    assert.equal(r.headers.get('Cache-Control'), 'public, max-age=86400');
    // "latest" points search engines at the dated page.
    assert.match((await get('/reports/pauper/latest')).text, new RegExp(`canonical" href="https://the75\\.gg/reports/pauper/${week}"`));
    assert.equal((await get('/reports/pauper/2001-01-01')).status, 404);
    assert.equal((await get('/reports/nope')).text, shell);
    const api = client('10.9.0.1');
    assert.equal((await api('GET', '/api/reports')).data.reports[0].week, week);
    assert.equal((await api('GET', '/api/reports/pauper/latest')).data.report.top[0].name, 'Mono-Red Kuldotha');
    assert.equal((await api('GET', '/api/reports/modern/latest')).status, 404);
    const feed = await get('/reports/feed.xml');
    assert.equal(feed.headers.get('Content-Type'), 'application/rss+xml; charset=utf-8');
    assert.match(feed.text, new RegExp(`<item><title>Pauper meta report: [^<]+</title><link>https://the75\\.gg/reports/pauper/${week}</link>`));
    assert.match((await get('/reports/pauper/feed.xml')).text, /<title>the75 Pauper meta reports<\/title>/);
    // The Monday cron doesn't write a second report for the same week.
    const before = calls;
    await worker.scheduled({ cron: '0 6 * * 1' }, env, ctx); await flush();
    assert.equal(env.DB._db.prepare('SELECT COUNT(*) AS n FROM meta_reports').get().n, 1);
    assert.ok(calls > before, 'the cron still tries the formats without a report');
    const sm = await (await worker.fetch(new Request(ORIGIN + '/sitemap.xml'), env, ctx)).text();
    assert.match(sm, /\/reports<\/loc>/);
  } finally { globalThis.fetch = realFetch; }
});
/* ---------------- passkeys, against a software authenticator ---------------- */
const enc = new TextEncoder();
const b64u = bytes => Buffer.from(bytes).toString('base64url');
const unb64u = s => new Uint8Array(Buffer.from(s, 'base64url'));
const sha = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
function cbor(v) {
  const head = (major, n) => n < 24 ? [major << 5 | n] : n < 256 ? [major << 5 | 24, n] : n < 65536 ? [major << 5 | 25, n >> 8, n & 255] : [major << 5 | 26, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  if (typeof v === 'number') return Uint8Array.from(v >= 0 ? head(0, v) : head(1, -1 - v));
  if (typeof v === 'string') { const b = enc.encode(v); return cat(Uint8Array.from(head(3, b.length)), b); }
  if (v instanceof Uint8Array) return cat(Uint8Array.from(head(2, v.length)), v);
  const entries = v instanceof Map ? [...v] : Object.entries(v);
  return cat(Uint8Array.from(head(5, entries.length)), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)]));
}
// WebCrypto signs ECDSA as raw r||s; authenticators send DER.
function toDer(raw) {
  const int = b => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = [...b.slice(i)]; if (v[0] & 0x80) v = [0, ...v]; return [2, v.length, ...v]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
}
async function softKey(alg = -7) {
  const credId = crypto.getRandomValues(new Uint8Array(32));
  if (alg === -257) {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.from([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    return { alg, pair, credId, cose: cbor(new Map([[1, 3], [3, -257], [-1, unb64u(jwk.n)], [-2, unb64u(jwk.e)]])) };
  }
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { alg, pair, credId, cose: cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, unb64u(jwk.x)], [-3, unb64u(jwk.y)]])) };
}
const RP_HASH = await sha(enc.encode(new URL(ORIGIN).hostname));
const counter = n => Uint8Array.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
async function attest(key, options, { origin = ORIGIN, rpHash = RP_HASH } = {}) {
  const clientDataJSON = enc.encode(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin, crossOrigin: false }));
  const authData = cat(rpHash, Uint8Array.from([0x45]), counter(0), new Uint8Array(16), Uint8Array.from([0, key.credId.length]), key.credId, key.cose);
  const id = b64u(key.credId);
  return { id, rawId: id, type: 'public-key', transports: ['internal', 'hybrid'],
    response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(cbor({ fmt: 'none', attStmt: {}, authData })) } };
}
async function assertion(key, challenge, { count = 1, origin = ORIGIN, userHandle } = {}) {
  const clientDataJSON = enc.encode(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
  const authData = cat(RP_HASH, Uint8Array.from([0x05]), counter(count));
  const signed = cat(authData, await sha(clientDataJSON));
  const sig = key.alg === -257
    ? new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.pair.privateKey, signed))
    : toDer(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.pair.privateKey, signed)));
  return { id: b64u(key.credId), response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(sig), ...(userHandle !== undefined ? { userHandle } : {}) } };
}
async function addPasskey(c, key, name = 'Test key') {
  const { options } = (await c('POST', '/api/passkeys/register/options', {})).data;
  return c('POST', '/api/passkeys/register/verify', { ...(await attest(key, options)), name });
}
async function signIn(c, key, opts = {}, tamper = x => x) {
  const o = (await c('POST', '/api/passkeys/auth/options', {})).data;
  const body = tamper({ ...(await assertion(key, o.options.challenge, opts)), challengeId: o.challengeId });
  return { res: await c('POST', '/api/passkeys/auth/verify', body), body };
}

const k1 = await softKey();
await t('passkey registration options', async () => {
  assert.equal((await anon('POST', '/api/passkeys/register/options', {})).status, 401);
  const r = await a('POST', '/api/passkeys/register/options', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const o = r.data.options;
  assert.equal(o.rp.id, 'the75mtg.us'); assert.equal(o.rp.name, 'the75');
  assert.equal(unb64u(o.challenge).length, 32); assert.match(o.user.id, /^[A-Za-z0-9_-]{43}$/); assert.equal(o.user.displayName, 'havok');
  assert.deepEqual(o.pubKeyCredParams.map(x => x.alg), [-7, -257]);
  assert.equal(o.authenticatorSelection.residentKey, 'required'); assert.equal(o.attestation, 'none'); assert.deepEqual(o.excludeCredentials, []);
  // The handle is stable per user.
  assert.equal((await a('POST', '/api/passkeys/register/options', {})).data.options.user.id, o.user.id);
});
await t('passkey registration checks origin, rp and challenge', async () => {
  let { options } = (await a('POST', '/api/passkeys/register/options', {})).data;
  assert.equal((await a('POST', '/api/passkeys/register/verify', { ...(await attest(k1, options, { origin: 'https://evil.example' })), name: 'x' })).status, 400);
  ({ options } = (await a('POST', '/api/passkeys/register/options', {})).data);
  assert.equal((await a('POST', '/api/passkeys/register/verify', { ...(await attest(k1, options, { rpHash: await sha(enc.encode('evil.example')) })), name: 'x' })).status, 400);
  ({ options } = (await a('POST', '/api/passkeys/register/options', {})).data);
  // Someone else's challenge doesn't count for you.
  const other = client('10.6.0.9');
  await other('POST', '/api/auth/signup', { email: 'pkother@x.com', username: 'pkother', password: 'longenough' });
  assert.equal((await other('POST', '/api/passkeys/register/verify', { ...(await attest(k1, options)), name: 'x' })).status, 400);
  const good = { ...(await attest(k1, options)), name: 'My laptop' };
  const r = await a('POST', '/api/passkeys/register/verify', good);
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.passkey.name, 'My laptop');
  const replay = await a('POST', '/api/passkeys/register/verify', good);
  assert.equal(replay.status, 400, 'challenge is single use'); assert.match(replay.data.error, /took too long/);
  assert.equal((await a('GET', '/api/auth/me')).data.user.passkeys, 1);
  const again = (await a('POST', '/api/passkeys/register/options', {})).data.options;
  assert.deepEqual(again.excludeCredentials.map(c => c.id), [b64u(k1.credId)]);
  assert.deepEqual(again.excludeCredentials[0].transports, ['internal', 'hybrid']);
});
await t('passkey sign-in', async () => {
  const c = client('10.6.0.1');
  const o = (await c('POST', '/api/passkeys/auth/options', {})).data;
  assert.deepEqual(o.options.allowCredentials, []); assert.equal(o.options.rpId, 'the75mtg.us'); assert.ok(o.challengeId);
  const handle = (await a('POST', '/api/passkeys/register/options', {})).data.options.user.id;
  const { res, body } = await signIn(c, k1, { count: 5, userHandle: handle });
  assert.equal(res.status, 200, JSON.stringify(res.data)); assert.equal(res.data.user.username, 'havok'); assert.equal(res.data.user.passkeys, 1);
  assert.match(res.headers.get('Set-Cookie'), /^t75s=/);
  assert.equal((await c('GET', '/api/auth/me')).data.user.username, 'havok');
  assert.equal((await c('POST', '/api/passkeys/auth/verify', body)).status, 401, 'challenge is single use');
  assert.ok((await a('GET', '/api/passkeys')).data.passkeys[0].last_used_at);
});
await t('passkey sign-in refuses bad assertions', async () => {
  const c = client('10.6.0.2');
  const no = async (opts, tamper) => { const { res } = await signIn(c, k1, opts, tamper); assert.equal(res.status, 401, JSON.stringify(res.data)); assert.equal(res.data.error, 'That passkey didn’t work. Try again.'); };
  await no({ count: 9, origin: 'https://evil.example' });
  await no({ count: 9 }, x => { const s = unb64u(x.response.signature); s[s.length - 1] ^= 1; return { ...x, response: { ...x.response, signature: b64u(s) } }; });
  await no({ count: 9 }, x => { const d = unb64u(x.response.authenticatorData); d[36] ^= 1; return { ...x, response: { ...x.response, authenticatorData: b64u(d) } }; });
  await no({ count: 3 }); // stored count is 5: a lower one means a cloned key
  await no({ count: 5 });
  await no({ count: 9, userHandle: b64u(new Uint8Array(32)) });
  await no({ count: 9 }, x => ({ ...x, id: b64u(new Uint8Array(32)) }));
  await no({ count: 9 }, x => ({ ...x, challengeId: 'nope' }));
  assert.equal((await c('GET', '/api/auth/me')).data.user, null);
  assert.equal((await signIn(c, k1, { count: 6 })).res.status, 200, 'the real key still works');
});
await t('passkeys are private to their owner', async () => {
  const id = b64u(k1.credId);
  const b = client('10.6.0.9'); await b('POST', '/api/auth/login', { login: 'pkother', password: 'longenough' });
  assert.deepEqual((await b('GET', '/api/passkeys')).data.passkeys, []);
  assert.equal((await b('DELETE', `/api/passkeys/${id}`, {})).status, 404);
  assert.equal((await b('PATCH', `/api/passkeys/${id}`, { name: 'mine now' })).status, 404);
  assert.equal((await anon('GET', '/api/passkeys')).status, 401);
  assert.equal((await a('PATCH', `/api/passkeys/${id}`, { name: 'Work laptop' })).status, 200);
  assert.equal((await a('GET', '/api/passkeys')).data.passkeys[0].name, 'Work laptop');
});
await t('the last way to sign in can’t be removed', async () => {
  const c = client('10.6.0.3');
  await c('POST', '/api/auth/signup', { email: 'pk@x.com', username: 'pkonly', password: 'longenough' });
  const k2 = await softKey(), k3 = await softKey();
  assert.equal((await addPasskey(c, k2)).status, 200); assert.equal((await addPasskey(c, k3)).status, 200);
  env.DB._db.prepare("UPDATE users SET pw_hash = NULL WHERE username = 'pkonly'").run();
  assert.equal((await c('DELETE', `/api/passkeys/${b64u(k2.credId)}`, {})).status, 200);
  const r = await c('DELETE', `/api/passkeys/${b64u(k3.credId)}`, {});
  assert.equal(r.status, 400); assert.equal(r.data.error, 'Add another way to sign in before removing your last passkey.');
  // With a password it can go.
  assert.equal((await a('DELETE', `/api/passkeys/${b64u(k1.credId)}`, {})).status, 200);
  assert.equal((await a('GET', '/api/auth/me')).data.user.passkeys, 0);
  // Deleting the account takes its passkeys with it.
  assert.equal((await c('DELETE', '/api/me', {})).status, 200);
  assert.equal(env.DB._db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE id = ?').get(b64u(k3.credId)).n, 0);
});
const signedUp = async (ip, username) => { const c = client(ip); await c('POST', '/api/auth/signup', { email: `${username}@x.com`, username, password: 'longenough' }); return c; };
const uid = name => env.DB._db.prepare('SELECT id FROM users WHERE username = ?').get(name).id;
await t('adding a passkey needs a recent sign-in', async () => {
  const c = await signedUp('10.7.0.1', 'stale');
  env.DB._db.prepare("UPDATE sessions SET created_at = '2000-01-01T00:00:00.000Z' WHERE user_id = ?").run(uid('stale'));
  for (const path of ['/api/passkeys/register/options', '/api/passkeys/register/verify']) {
    const r = await c('POST', path, {});
    assert.equal(r.status, 403); assert.equal(r.data.reauth, true); assert.equal(r.data.error, 'For your security, sign in again to add a passkey.');
  }
  // Listing still works on an older session.
  assert.equal((await c('GET', '/api/passkeys')).status, 200);
});
await t('RS256 passkeys register and sign in', async () => {
  const c = await signedUp('10.7.0.2', 'rsauser');
  const k = await softKey(-257);
  assert.equal((await addPasskey(c, k)).status, 200);
  const { res } = await signIn(client('10.7.0.3'), k, { count: 0 });
  assert.equal(res.status, 200, JSON.stringify(res.data)); assert.equal(res.data.user.username, 'rsauser');
  // Both counts 0 is allowed (synced passkeys never count).
  assert.equal((await signIn(client('10.7.0.3'), k, { count: 0 })).res.status, 200);
});
await t('a counter that drops to 0 is refused', async () => {
  const c = await signedUp('10.7.0.4', 'counter');
  const k = await softKey(); await addPasskey(c, k);
  assert.equal((await signIn(client('10.7.0.5'), k, { count: 3 })).res.status, 200);
  assert.equal((await signIn(client('10.7.0.5'), k, { count: 0 })).res.status, 401);
});
await t('expired challenges are refused', async () => {
  const c = await signedUp('10.7.0.6', 'expiry');
  const k = await softKey();
  const { options } = (await c('POST', '/api/passkeys/register/options', {})).data;
  env.DB._db.prepare("UPDATE webauthn_challenges SET expires_at = '2000-01-01T00:00:00.000Z' WHERE challenge = ?").run(options.challenge);
  assert.equal((await c('POST', '/api/passkeys/register/verify', { ...(await attest(k, options)), name: 'x' })).status, 400);
  assert.equal((await addPasskey(c, k)).status, 200);
  // Sign-in challenge ids are signed: forge one with the stored key to get an expired-but-genuine id.
  const { createHmac } = await import('node:crypto');
  const secret = env.DB._db.prepare('SELECT webauthn_key FROM settings WHERE id = 1').get().webauthn_key;
  const forge = (c, e) => { const pl = Buffer.from(JSON.stringify({ c, e, k: 'auth' })).toString('base64url'); return `${pl}.${createHmac('sha256', secret).update(pl).digest('base64url')}`; };
  const anonC = client('10.7.0.7');
  const ch = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const verify = async challengeId => (await anonC('POST', '/api/passkeys/auth/verify', { ...(await assertion(k, ch, { count: 1 })), challengeId })).status;
  assert.equal(await verify(forge(ch, Date.now() - 1000)), 401, 'expired');
  // The same forge with a live expiry works, which shows the expiry was the only thing wrong.
  assert.equal(await verify(forge(ch, Date.now() + 60000)), 200);
});
await t('sign-in challenge ids can’t be altered and are single use', async () => {
  const c = await signedUp('10.7.0.10', 'tamper');
  const k = await softKey(); await addPasskey(c, k);
  const anonC = client('10.7.0.11');
  const o = (await anonC('POST', '/api/passkeys/auth/options', {})).data;
  assert.equal(env.DB._db.prepare('SELECT COUNT(*) AS n FROM webauthn_challenges WHERE user_id IS NULL').get().n, 0, 'nothing stored for sign-in options');
  const body = { ...(await assertion(k, o.options.challenge, { count: 1 })), challengeId: o.challengeId };
  const [pl, mac] = o.challengeId.split('.');
  const later = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(pl, 'base64url')), e: Date.now() + 864e5 })).toString('base64url');
  for (const bad of [`${later}.${mac}`, `${pl}.${mac.slice(0, -2)}AA`, pl, `${pl}.${mac}.x`, '']) {
    assert.equal((await anonC('POST', '/api/passkeys/auth/verify', { ...body, challengeId: bad })).status, 401, bad);
  }
  assert.equal((await anonC('POST', '/api/passkeys/auth/verify', body)).status, 200);
  assert.equal((await anonC('POST', '/api/passkeys/auth/verify', body)).status, 401, 'replay');
});
await t('a first password needs a recent sign-in', async () => {
  const c = await signedUp('10.7.0.12', 'nopass');
  env.DB._db.prepare("UPDATE users SET pw_hash = NULL WHERE username = 'nopass'").run();
  assert.equal((await c('POST', '/api/me/password', { password: 'newpassword' })).status, 200);
  env.DB._db.prepare("UPDATE users SET pw_hash = NULL WHERE username = 'nopass'").run();
  env.DB._db.prepare("UPDATE sessions SET created_at = '2000-01-01T00:00:00.000Z' WHERE user_id = ?").run(uid('nopass'));
  const r = await c('POST', '/api/me/password', { password: 'newpassword' });
  assert.equal(r.status, 403); assert.equal(r.data.reauth, true);
});
await t('sign-in limits count an IPv6 /64 as one address', async () => {
  const v6 = ip => client(ip);
  for (let i = 0; i < 20; i++) await v6(`2001:db8:5:6::${i.toString(16)}`)('POST', '/api/auth/login', { login: 'nobody' + i, password: 'wrongwrong' });
  assert.equal((await v6('2001:0db8:0005:0006:ffff::1')('POST', '/api/auth/login', { login: 'x', password: 'wrongwrong' })).status, 429);
  assert.equal((await v6('2001:db8:5:7::1')('POST', '/api/auth/login', { login: 'x', password: 'wrongwrong' })).status, 401);
});
await t('ten passkeys at most; a known credential id gets the generic error', async () => {
  const c = await signedUp('10.7.0.8', 'collector');
  const keys = [];
  for (let i = 0; i < 10; i++) { keys.push(await softKey()); assert.equal((await addPasskey(c, keys[i])).status, 200); }
  const r = await addPasskey(c, await softKey());
  assert.equal(r.status, 400); assert.match(r.data.error, /up to 10/);
  const d = await signedUp('10.7.0.9', 'copycat');
  const dup = await addPasskey(d, keys[0]);
  assert.equal(dup.status, 400); assert.equal(dup.data.error, 'That passkey couldn’t be added. Try again.');
});
await t('password change reports passkeys', async () => {
  const c = client('10.7.0.8'); await c('POST', '/api/auth/login', { login: 'collector', password: 'longenough' });
  const r = await c('POST', '/api/me/password', { current: 'longenough', password: 'longenough2' });
  assert.equal(r.status, 200); assert.equal(r.data.passkeys, 10);
});
await t('Google linking an unverified email drops its passkeys', async () => {
  const c = await signedUp('10.7.1.2', 'squatter');
  await addPasskey(c, await softKey());
  const id = uid('squatter');
  const genv = { ...env, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret' };
  const payload = Buffer.from(JSON.stringify({ aud: 'cid', sub: 'g-squat', iss: 'https://accounts.google.com', email: 'squatter@x.com', email_verified: true })).toString('base64url');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ id_token: `x.${payload}.y` }), { headers: { 'Content-Type': 'application/json' } });
  try {
    const res = await worker.fetch(new Request(ORIGIN + '/api/auth/google/callback?state=S1&code=c', { headers: { Cookie: 't75g=S1|/' } }), genv, ctx);
    assert.equal(res.status, 302); assert.equal(res.headers.get('Location'), '/');
  } finally { globalThis.fetch = realFetch; }
  const db = env.DB._db;
  assert.equal(db.prepare('SELECT google_sub, pw_hash FROM users WHERE id = ?').get(id).pw_hash, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?').get(id).n, 0);
});
/* ---------------- email: reset and confirmation ---------------- */
const sent = [];
const MAILER = { send: async m => { sent.push(m); } };
const menv = { ...env, SMTP_USER: 'u@the75.gg', SMTP_PASS: 'app-pass', MAIL_FROM: 'noreply@the75.gg', MAILER };
const { createHash } = await import('node:crypto');
const hashTok = tok => createHash('sha256').update(tok).digest('base64url');
const linkToken = (m, path) => m.text.match(new RegExp(`/${path}\\?token=([A-Za-z0-9_-]+)`))[1];
await t('email is off without the three secrets', async () => {
  assert.equal((await anon('GET', '/api/auth/config')).data.email, false);
  assert.equal((await client('10.8.0.1', menv)('GET', '/api/auth/config')).data.email, true);
  // MAILER alone isn't "on": forgot answers the same and sends nothing.
  const off = client('10.8.0.2', { ...env, MAILER });
  const r = await off('POST', '/api/auth/forgot', { email: 'h@x.com' });
  assert.equal(r.status, 200); assert.deepEqual(r.data, { ok: true });
  await flush(); assert.equal(sent.length, 0);
});
await t('signup sends a confirmation; the link confirms once', async () => {
  const c = client('10.8.0.3', menv);
  const r = await c('POST', '/api/auth/signup', { email: 'mail@x.com', username: 'mailer', password: 'longenough' });
  assert.equal(r.data.user.email_verified, false);
  await flush();
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'mail@x.com'); assert.equal(sent[0].subject, 'Confirm your email for the75');
  assert.match(sent[0].raw, /\r\nSubject: Confirm your email for the75\r\n/); assert.match(sent[0].html, /\[the75\]/);
  const tok = linkToken(sent[0], 'verify-email');
  // Links always point at the real site, not at the Host the request came in on (here the75mtg.us).
  assert.ok(sent[0].text.includes('https://the75.gg/verify-email?token='), 'link uses SITE');
  // A different device, signed out, can use the link.
  const other = client('10.8.0.4', menv);
  assert.deepEqual((await other('POST', '/api/auth/verify-email', { token: tok })).data, { ok: true });
  assert.equal((await other('POST', '/api/auth/verify-email', { token: tok })).status, 400);
  assert.equal((await c('GET', '/api/auth/me')).data.user.email_verified, true);
  assert.equal((await c('POST', '/api/me/verify-email/resend', {})).status, 400, 'already confirmed');
  sent.length = 0;
});
await t('a confirmation link only counts for the address it was sent to', async () => {
  const c = client('10.8.0.5', menv);
  await c('POST', '/api/auth/signup', { email: 'move@x.com', username: 'mover', password: 'longenough' });
  await flush(); const tok = linkToken(sent.pop(), 'verify-email');
  env.DB._db.prepare("UPDATE users SET email = 'moved@x.com' WHERE username = 'mover'").run();
  assert.equal((await c('POST', '/api/auth/verify-email', { token: tok })).status, 400);
  assert.equal((await c('GET', '/api/auth/me')).data.user.email_verified, false);
});
await t('confirmation resends are limited', async () => {
  const c = client('10.8.0.6', menv);
  await c('POST', '/api/auth/signup', { email: 'again@x.com', username: 'resender', password: 'longenough' });
  for (let i = 0; i < 3; i++) assert.equal((await c('POST', '/api/me/verify-email/resend', {})).status, 200);
  assert.equal((await c('POST', '/api/me/verify-email/resend', {})).status, 429);
  await flush();
  // Only the newest link is kept.
  assert.equal(env.DB._db.prepare("SELECT COUNT(*) AS n FROM email_tokens WHERE email = 'again@x.com'").get().n, 1);
  assert.equal((await anon('POST', '/api/me/verify-email/resend', {})).status, 401);
  sent.length = 0;
});
await t('forgot answers the same for known and unknown emails', async () => {
  const known = await client('10.8.0.7', menv)('POST', '/api/auth/forgot', { email: 'Mail@X.com' });
  const unknown = await client('10.8.0.8', menv)('POST', '/api/auth/forgot', { email: 'nobody-here@x.com' });
  assert.equal(known.status, unknown.status); assert.deepEqual(known.data, unknown.data); assert.deepEqual(known.data, { ok: true });
  await flush();
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'mail@x.com'); assert.equal(sent[0].subject, 'Reset your the75 password');
});
await t('reset tokens are stored only as hashes and work once', async () => {
  const tok = linkToken(sent.shift(), 'reset');
  const rows = env.DB._db.prepare('SELECT * FROM password_resets').all();
  assert.ok(rows.some(r => r.token_hash === hashTok(tok)));
  assert.ok(!JSON.stringify(rows).includes(tok), 'no plaintext token stored');
  // Sessions from before the reset all end.
  const before = client('10.8.0.9', menv); await before('POST', '/api/auth/login', { login: 'mailer', password: 'longenough' });
  assert.equal((await before('GET', '/api/auth/me')).data.user.username, 'mailer');
  // A confirmed account's passkeys go too: whoever had the account may have added one.
  assert.equal((await addPasskey(before, await softKey())).status, 200);
  const c = client('10.8.0.10', menv);
  assert.equal((await c('POST', '/api/auth/reset', { token: tok, password: 'short' })).status, 400, 'bad password');
  const r = await c('POST', '/api/auth/reset', { token: tok, password: 'brandnewpass' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.user.username, 'mailer'); assert.match(r.headers.get('Set-Cookie'), /^t75s=/);
  assert.equal(r.data.removed_passkeys, 1); assert.equal(r.data.user.passkeys, 0);
  assert.equal((await c('GET', '/api/auth/me')).data.user.username, 'mailer');
  assert.equal((await before('GET', '/api/auth/me')).data.user, null);
  const again = await client('10.8.0.11', menv)('POST', '/api/auth/reset', { token: tok, password: 'anotherpass' });
  assert.equal(again.status, 400); assert.equal(again.data.error, 'That reset link has expired or was already used. Request a new one.');
  assert.equal((await client('10.8.0.12')('POST', '/api/auth/login', { login: 'mailer', password: 'brandnewpass' })).status, 200);
  await flush();
  const notice = sent.pop();
  assert.equal(notice.subject, 'Your the75 password was changed');
  assert.match(notice.text, /Every device was signed out, and the account’s passkey was removed\./);
});
await t('expired reset links and older links are refused', async () => {
  const f = client('10.8.0.13', menv);
  // Both requests in the same millisecond (as happens on a fast machine): the newer link must still win.
  const realNow = Date.now, frozen = realNow(); Date.now = () => frozen;
  let first, second;
  try {
    await f('POST', '/api/auth/forgot', { email: 'again@x.com' }); await flush();
    first = linkToken(sent.pop(), 'reset');
    await f('POST', '/api/auth/forgot', { email: 'again@x.com' }); await flush();
    second = linkToken(sent.pop(), 'reset');
  } finally { Date.now = realNow; }
  assert.equal((await f('POST', '/api/auth/reset', { token: first, password: 'brandnewpass' })).status, 400, 'replaced by the newer link');
  env.DB._db.prepare("UPDATE password_resets SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token_hash = ?").run(hashTok(second));
  assert.equal((await f('POST', '/api/auth/reset', { token: second, password: 'brandnewpass' })).status, 400, 'expired');
  assert.equal((await f('POST', '/api/auth/reset', { token: 'x'.repeat(43), password: 'brandnewpass' })).status, 400);
});
await t('two overlapping reset requests never cancel each other', async () => {
  // Each send waits on a gate, so request B's send starts before A's finishes.
  const gates = [], slow = { send: m => new Promise(res => gates.push(() => { sent.push(m); res(); })) };
  const genv = { ...menv, MAILER: slow };
  assert.equal((await client('10.8.0.30', menv)('POST', '/api/auth/signup', { email: 'racer@x.com', username: 'resetracer', password: 'longenough' })).status, 200); await flush(); sent.length = 0;
  const g = client('10.8.0.31', genv);
  await g('POST', '/api/auth/forgot', { email: 'racer@x.com' });
  await g('POST', '/api/auth/forgot', { email: 'racer@x.com' });
  for (let i = 0; gates.length < 2 && i < 200; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(gates.length, 2, `both sends started (${gates.length})`);
  // Let A finish completely (its clean-up included) while B is still sending, then let B finish.
  const [a] = pending; gates[0](); await a; gates[1](); await flush();
  const newest = linkToken(sent[1], 'reset');
  assert.equal((await client('10.8.0.32', menv)('POST', '/api/auth/reset', { token: newest, password: 'racerspass1' })).status, 200, 'the newest link survives the race');
});
await t('a reset of a never-confirmed account confirms it and drops its passkeys', async () => {
  const c = client('10.8.0.14', menv);
  await c('POST', '/api/auth/signup', { email: 'squat2@x.com', username: 'squat2', password: 'longenough' });
  await addPasskey(c, await softKey());
  await flush(); sent.length = 0;
  await client('10.8.0.15', menv)('POST', '/api/auth/forgot', { email: 'squat2@x.com' }); await flush();
  const r = await client('10.8.0.15', menv)('POST', '/api/auth/reset', { token: linkToken(sent.pop(), 'reset'), password: 'ownerspass' });
  assert.equal(r.data.user.email_verified, true); assert.equal(r.data.user.passkeys, 0); assert.equal(r.data.removed_passkeys, 1);
  // Account deletion takes any outstanding links with it.
  const d = client('10.8.0.16', menv); await d('POST', '/api/auth/login', { login: 'squat2', password: 'ownerspass' });
  const id = uid('squat2');
  await client('10.8.0.15', menv)('POST', '/api/auth/forgot', { email: 'squat2@x.com' }); await flush();
  const links = () => env.DB._db.prepare('SELECT (SELECT COUNT(*) FROM password_resets WHERE user_id = ?) AS r, (SELECT COUNT(*) FROM email_tokens WHERE user_id = ?) AS e').get(id, id);
  assert.ok(links().r > 0 && links().e > 0, 'both kinds of link exist before deletion');
  assert.equal((await d('DELETE', '/api/me', {})).status, 200);
  assert.equal(env.DB._db.prepare('SELECT (SELECT COUNT(*) FROM password_resets WHERE user_id = ?) + (SELECT COUNT(*) FROM email_tokens WHERE user_id = ?) AS n').get(id, id).n, 0);
  sent.length = 0;
});
await t('forgot is rate limited per email', async () => {
  for (let i = 0; i < 3; i++) assert.equal((await client(`10.8.1.${i}`, menv)('POST', '/api/auth/forgot', { email: 'limit@x.com' })).status, 200);
  assert.equal((await client('10.8.1.9', menv)('POST', '/api/auth/forgot', { email: 'LIMIT@x.com ' })).status, 429);
});
await t('forgot is capped per address per day', async () => {
  const day = env.DB._db.prepare('INSERT INTO hits (key, at) VALUES (?, ?)');
  for (let i = 0; i < 5; i++) day.run('forgot-day:' + hashTok('daily@x.com'), Math.floor(Date.now() / 1000) - 7200);
  assert.equal((await client('10.8.2.1', menv)('POST', '/api/auth/forgot', { email: 'daily@x.com' })).status, 429);
});
// Runs fn with console.error captured; returns what was logged.
const quietly = async fn => { const err = console.error, logged = []; console.error = (...a) => { logged.push(a.join(' ')); }; try { await fn(); await flush(); } finally { console.error = err; } return logged; };
const fillHits = (key, n) => { const t0 = Math.floor(Date.now() / 1000), ins = env.DB._db.prepare('INSERT INTO hits (key, at) VALUES (?, ?)'); for (let i = 0; i < n; i++) ins.run(key, t0); };
const clearHits = key => env.DB._db.prepare('DELETE FROM hits WHERE key = ?').run(key);
await t('a full confirmation budget doesn’t block reset emails', async () => {
  await flush(); sent.length = 0;
  fillHits('mail:confirm', 30);
  let r;
  const logged = await quietly(async () => { r = await client('10.8.2.2', menv)('POST', '/api/auth/signup', { email: 'capped@x.com', username: 'capped', password: 'longenough' }); });
  assert.equal(r.status, 200); assert.equal(sent.length, 0);
  assert.ok(logged.some(l => /confirm budget/.test(l)), 'logged with the budget name');
  const f = await client('10.8.2.3', menv)('POST', '/api/auth/forgot', { email: 'capped@x.com' });
  assert.deepEqual(f.data, { ok: true }); await flush();
  assert.equal(sent.length, 1); assert.equal(sent[0].subject, 'Reset your the75 password');
  sent.length = 0; clearHits('mail:confirm');
});
await t('one network gets at most 20 sign-up confirmations a day', async () => {
  fillHits('confirm-day:10.8.3.1', 20);
  let r;
  const logged = await quietly(async () => { r = await client('10.8.3.1', menv)('POST', '/api/auth/signup', { email: 'netcap@x.com', username: 'netcap', password: 'longenough' }); });
  assert.equal(r.status, 200, 'the sign-up still works'); assert.equal(sent.length, 0);
  assert.ok(logged.some(l => /confirm-day/.test(l)));
  // A resend from Settings later isn't counted against the network.
  const later = client('10.8.3.1', menv); await later('POST', '/api/auth/login', { login: 'netcap', password: 'longenough' });
  assert.equal((await later('POST', '/api/me/verify-email/resend', {})).status, 200); await flush();
  assert.equal(sent.length, 1); assert.equal(sent.pop().to, 'netcap@x.com');
});
await t('the last link keeps working when a newer one isn’t sent', async () => {
  await client('10.8.3.2', menv)('POST', '/api/auth/forgot', { email: 'capped@x.com' }); await flush();
  const first = linkToken(sent.pop(), 'reset');
  fillHits('mail:reset', 60);
  const logged = await quietly(() => client('10.8.3.3', menv)('POST', '/api/auth/forgot', { email: 'capped@x.com' }));
  assert.equal(sent.length, 0); assert.ok(logged.some(l => /reset budget/.test(l)));
  clearHits('mail:reset');
  assert.equal((await client('10.8.3.4', menv)('POST', '/api/auth/reset', { token: first, password: 'stillworks' })).status, 200);
  await flush(); sent.length = 0;
  // Same for confirmation links when the mail server fails.
  const c = client('10.8.3.5', menv);
  await c('POST', '/api/auth/signup', { email: 'flaky@x.com', username: 'flaky', password: 'longenough' }); await flush();
  const confirm = linkToken(sent.pop(), 'verify-email');
  const down = { ...menv, MAILER: { send: async () => { throw new Error('smtp down'); } } };
  const c2 = client('10.8.3.6', down); await c2('POST', '/api/auth/login', { login: 'flaky', password: 'longenough' });
  const failed = await quietly(() => c2('POST', '/api/me/verify-email/resend', {}));
  assert.ok(failed.some(l => /confirm send failed/.test(l)));
  assert.deepEqual((await c('POST', '/api/auth/verify-email', { token: confirm })).data, { ok: true });
});
await t('emails with commas, quotes or brackets are refused', async () => {
  const c = client('10.8.2.4', menv);
  for (const email of ['a,b@x.com', '"a"@x.com', 'a<b>@x.com', 'a b@x.com', 'a@x.com,b@y.com']) {
    assert.equal((await c('POST', '/api/auth/signup', { email, username: 'oddmail', password: 'longenough' })).status, 400, email);
    assert.equal((await c('POST', '/api/auth/forgot', { email })).status, 400, email);
  }
  // A bad reply-to on a report is dropped, not refused.
  assert.equal((await c('POST', '/api/reports', { message: 'Something broke here', email: 'x@y.com, z@w.com' })).status, 200);
  assert.equal(env.DB._db.prepare("SELECT email FROM reports WHERE message = 'Something broke here'").get().email, '');
});
await t('sideboard guide saves with the deck and is checked', async () => {
  const c = client('6.1.1.1');
  await c('POST', '/api/auth/signup', { email: 'sb@x.com', username: 'sbguy', password: 'longenough' });
  const deck = (await c('POST', '/api/decks', { name: 'Guide', format: 'modern' })).data;
  const g = { rows: [{ name: 'Boros Energy', arch: 117, play: { in: [{ n: 'Blood Moon', q: 2 }], out: [{ n: 'Thoughtseize', q: 2 }] }, draw: { in: [], out: [] }, same: false, note: 'Be the control deck' }, { name: '', play: {} }] };
  assert.equal((await c('PATCH', `/api/decks/${deck.id}`, { sbguide: g })).status, 200);
  const got = (await c('GET', `/api/decks/${deck.id}`)).data.sbguide;
  assert.equal(got.rows.length, 1); assert.equal(got.rows[0].play.in[0].q, 2); assert.equal(got.rows[0].arch, 117);
  assert.equal((await c('PATCH', `/api/decks/${deck.id}`, { sbguide: { rows: 'x' } })).status, 400);
  assert.equal((await c('PATCH', `/api/decks/${deck.id}`, { sbguide: null })).status, 200);
  assert.equal((await c('GET', `/api/decks/${deck.id}`)).data.sbguide, null);
});
await t('match log is private to the deck owner', async () => {
  const c = client('6.1.1.2'), d = client('6.1.1.3');
  await c('POST', '/api/auth/signup', { email: 'ml@x.com', username: 'logger', password: 'longenough' });
  await d('POST', '/api/auth/signup', { email: 'ml2@x.com', username: 'snoop', password: 'longenough' });
  const deck = (await c('POST', '/api/decks', { name: 'Log', format: 'modern' })).data;
  const m1 = (await c('POST', `/api/decks/${deck.id}/matches`, { played_on: '2026-10-17', event: 'RCQ', opponent: 'Boros Energy', start: 'play', gw: 2, gl: 1 })).data.match;
  assert.equal(m1.result, 'W');
  assert.equal((await c('POST', `/api/decks/${deck.id}/matches`, { opponent: 'Dimir', gw: 0, gl: 0, gd: 0 })).data.match.result, 'D');
  assert.equal((await c('POST', `/api/decks/${deck.id}/matches`, { played_on: 'yesterday' })).status, 400);
  assert.equal((await c('GET', `/api/decks/${deck.id}/matches`)).data.matches.length, 2);
  assert.equal((await d('GET', `/api/decks/${deck.id}/matches`)).status, 404);
  assert.equal((await d('DELETE', `/api/matches/${m1.id}`, {})).status, 404);
  assert.equal((await c('PATCH', `/api/matches/${m1.id}`, { opponent: 'Boros Energy', gw: 0, gl: 2 })).data.match.result, 'L');
  assert.equal((await c('DELETE', `/api/matches/${m1.id}`, {})).status, 200);
  assert.equal((await c('GET', `/api/decks/${deck.id}/matches`)).data.matches.length, 1);
});
await t('follows and the following feed', async () => {
  const c = client('6.1.1.4'), d = client('6.1.1.5'), anon = client('6.1.1.6');
  await c('POST', '/api/auth/signup', { email: 'f1@x.com', username: 'fan', password: 'longenough' });
  await d('POST', '/api/auth/signup', { email: 'f2@x.com', username: 'star', password: 'longenough' });
  const cards = [{ o: '11111111-1111-1111-1111-111111111111', p: '', q: 60, b: 'main', n: 'Island' }];
  await d('POST', '/api/decks', { name: 'Public one', format: 'modern', is_public: true, cards });
  await d('POST', '/api/decks', { name: 'Hidden one', format: 'modern', is_public: false, cards });
  assert.equal((await c('POST', '/api/users/fan/follow', {})).status, 400);
  assert.equal((await c('POST', '/api/users/star/follow', {})).status, 200);
  assert.equal((await c('POST', '/api/users/star/follow', {})).status, 200);
  const prof = (await c('GET', '/api/users/star')).data;
  assert.equal(prof.stats.followers, 1); assert.equal(prof.is_following, true);
  const feed = (await c('GET', '/api/decks?following=1')).data.decks;
  assert.deepEqual(feed.map(x => x.name), ['Public one']);
  assert.equal((await anon('GET', '/api/decks?following=1')).status, 401);
  assert.equal((await c('DELETE', '/api/users/star/follow', {})).status, 200);
  assert.equal((await c('GET', '/api/decks?following=1')).data.decks.length, 0);
});
await t('the spicy-card setting saves', async () => {
  const c = client('6.1.1.7');
  await c('POST', '/api/auth/signup', { email: 'sp@x.com', username: 'spicy', password: 'longenough' });
  assert.equal((await c('GET', '/api/auth/me')).data.user.hide_spicy, false);
  assert.equal((await c('PATCH', '/api/me', { hide_spicy: true })).data.user.hide_spicy, true);
});
await t('download my data, sign out everywhere, and deletion leaves nothing behind', async () => {
  const c = client('6.2.1.1'), c2 = client('6.2.1.2'), d = client('6.2.1.3');
  await c('POST', '/api/auth/signup', { email: 'gdpr@x.com', username: 'gdpr', password: 'longenough' });
  await c2('POST', '/api/auth/login', { login: 'gdpr', password: 'longenough' });
  await d('POST', '/api/auth/signup', { email: 'other@x.com', username: 'other', password: 'longenough' });
  const deck = (await c('POST', '/api/decks', { name: 'Mine', format: 'modern', is_public: false })).data;
  await c('PATCH', '/api/me', { reg: { first: 'Pat', last: 'Doe' } });
  await c('POST', `/api/decks/${deck.id}/matches`, { opponent: 'Boros', gw: 2, gl: 0 });
  await c('POST', '/api/users/other/follow', {});
  await d('POST', '/api/users/gdpr/follow', {});
  await c('POST', '/api/reports', { message: 'Something broke on export' });
  const ex = await c('GET', '/api/me/export');
  assert.equal(ex.status, 200); assert.match(ex.headers.get('Content-Disposition'), /attachment/);
  assert.equal(ex.data.account.email, 'gdpr@x.com'); assert.equal(ex.data.account.registration_sheet.first_name, 'Pat');
  assert.ok(!JSON.stringify(ex.data).includes('pbkdf2') && !('pw_hash' in ex.data.account));
  assert.equal(ex.data.decks[0].name, 'Mine'); assert.equal(ex.data.match_log.length, 1); assert.deepEqual(ex.data.following.map(f => f.username), ['other']); assert.equal(ex.data.followers, 1);
  assert.equal(ex.data.reports_sent.length, 1);
  assert.equal((await d('GET', '/api/me/export')).data.decks.length, 0);
  // Sign out everywhere ends the other device's session too.
  assert.equal((await c('DELETE', '/api/me/sessions', {})).status, 200);
  assert.equal((await c2('GET', '/api/auth/me')).data.user, null);
  await c('POST', '/api/auth/login', { login: 'gdpr', password: 'longenough' });
  const uid = env.DB._db.prepare("SELECT id FROM users WHERE username = 'gdpr'").get().id;
  assert.equal((await c('DELETE', '/api/me', {})).status, 200);
  const left = sql => env.DB._db.prepare(sql).get(uid).n;
  for (const tbl of ['decks WHERE owner', 'matches WHERE user_id', 'follows WHERE follower', 'follows WHERE followee', 'sessions WHERE user_id', 'reports WHERE user_id']) assert.equal(left(`SELECT COUNT(*) AS n FROM ${tbl} = ?`), 0, tbl);
  assert.equal(env.DB._db.prepare("SELECT COUNT(*) AS n FROM reports WHERE message = 'Something broke on export'").get().n, 1);
});
await t('price history: cron copies the day\'s card files, then the API returns one printing\'s prices', async () => {
  const OID = '4457ed35-7c10-48c8-9776-456485fdf070', PID = 'aaaa1111-0000-0000-0000-000000000001';
  let price = 1.25;
  const files = () => ({
    '/data/manifest.json': { v: 'abc', updated: day },
    '/data/v/abc/p/44.json': { [OID]: [{ id: PID, u: price, uf: 4, t: 0.02 }, { id: 'bbbb2222-0000-0000-0000-000000000009', s: 'x' }] },
  });
  let day = '2026-10-19';
  const assets = { fetch: req => { const f = files()[new URL(req.url).pathname]; return f ? new Response(JSON.stringify(f), { headers: { 'Content-Type': 'application/json' } }) : new Response('<html>', { headers: { 'Content-Type': 'text/html' } }); } };
  const e = { ...env, ASSETS: assets, PRICES: d1() };
  const run = async () => { const w = []; await worker.scheduled({}, e, { waitUntil: p => w.push(p) }); await Promise.all(w); };
  for (let i = 0; i < 64; i++) await run();
  assert.equal(e.PRICES._db.prepare('SELECT next FROM price_progress WHERE day = ?').get(day).next, 256);
  await run(); // nothing left to do for this day
  day = '2026-10-20'; price = 1.5;
  for (let i = 0; i < 64; i++) await run();
  const c = client('9.9.9.9', e);
  const r = await c('GET', `/api/prices/${OID}/${PID}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.points, [['2026-10-19', 1.25, 4, 0.02], ['2026-10-20', 1.5, 4, 0.02]]);
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual((await c('GET', `/api/prices/${OID}/bbbb2222-0000-0000-0000-000000000009`)).data.points, []);
  assert.equal((await c('GET', '/api/prices/nope/x')).status, 404);
  // Without the price database the page still works, just with no history.
  assert.deepEqual((await client('9.9.9.8')('GET', `/api/prices/${OID}/${PID}`)).data.points, []);
});
await t('set previews: copied from Scryfall with images, served newest first, falling back to Scryfall images', async () => {
  const T = Date.parse('2026-10-21T03:00:00Z');
  const sets = [
    { code: 'trk', name: 'Star Trek', released_at: '2026-11-13', set_type: 'expansion', digital: false, icon_svg_uri: 'https://svgs.scryfall.io/sets/trk.svg' },
    { code: 'trc', name: 'Star Trek Commander', released_at: '2026-11-13', set_type: 'commander', digital: false, parent_set_code: 'trk' },
    { code: 'ttrk', name: 'Star Trek Tokens', released_at: '2026-11-13', set_type: 'token', digital: false },
    { code: 'old', name: 'Old Set', released_at: '2025-01-01', set_type: 'expansion', digital: false },
    { code: 'ya26', name: 'Alchemy', released_at: '2026-11-20', set_type: 'alchemy', digital: true },
    { code: 'punk', name: 'Prismatic Pride', released_at: '2026-11-13', set_type: 'funny', digital: false, parent_set_code: 'unk' }, // playtest cards: never
    { code: 'unk', name: 'Unknown Event', released_at: '2026-11-01', set_type: 'funny', digital: false },
  ];
  assert.deepEqual(upcomingSets(sets, T).map(s => s.code), ['trk', 'trc']);
  const img = id => `https://cards.scryfall.io/normal/front/${id[0]}/${id[1]}/${id}.jpg`;
  const card = (id, name, extra = {}) => ({ id, oracle_id: 'o-' + name, name, set: 'trk', collector_number: String(extra.cn || 1), rarity: 'rare', colors: ['U'], type_line: 'Legendary Creature — Human', mana_cost: '{1}{U}', oracle_text: 'Draw a card.', power: '2', toughness: '3', image_uris: { normal: img(id) }, ...extra });
  const K = 'aaaaaaaa-0000-0000-0000-000000000001', S = 'bbbbbbbb-0000-0000-0000-000000000002', V = 'cccccccc-0000-0000-0000-000000000003';
  const trk = [
    card(K, 'Captain James T. Kirk', { cn: 1, preview: { source: 'Wizards of the Coast', source_uri: 'https://magic.wizards.com/x', previewed_at: '2026-10-20' } }),
    card(S, 'Mr. Spock', { cn: 2, colors: ['U', 'W'], preview: { source: 'Some Creator', source_uri: 'javascript:alert(1)', previewed_at: '2026-10-21' } }),
    card(V, 'Captain James T. Kirk', { cn: 300, border_color: 'borderless', preview: { previewed_at: '2026-10-21' } }),
    card('dddddddd-0000-0000-0000-000000000004', 'Playtest Tribble', { cn: 'PT1', promo_types: ['playtest'], preview: { previewed_at: '2026-10-21' } }), // never stored
  ];
  const calls = [];
  const fake = async u => {
    const s = String(u); calls.push(s);
    if (s.endsWith('/sets')) return Response.json({ data: sets });
    if (s.includes('/cards/search')) {
      const q = decodeURIComponent(s.match(/q=([^&]+)/)[1]);
      if (q === 'e:trk' && !s.includes('page=2')) return Response.json({ data: trk.slice(0, 2), has_more: true, next_page: 'https://api.scryfall.com/cards/search?q=e%3Atrk&page=2' });
      if (q === 'e:trk') return Response.json({ data: trk.slice(2), has_more: false });
      return new Response('{}', { status: 404 });
    }
    if (s.startsWith('https://cards.scryfall.io/')) return new Response(new Uint8Array([0xff, 0xd8, 1, 2, 3]), { headers: { 'Content-Type': 'image/jpeg' } });
    return new Response('nope', { status: 500 });
  };
  const e3 = { ...env, PREVIEWS: d1() };
  const r = await syncPreviews(e3, { fetch: fake, t: T, pause: 0 });
  assert.deepEqual(r, { sets: 2, cards: 3, images: 3, removed: 0 });
  assert.ok(calls.every(c => !c.includes('ttrk') && !c.includes('e%3Aold')));
  const get = async p => { const res = await worker.fetch(new Request(ORIGIN + p), e3, ctx); return { status: res.status, headers: res.headers, body: res.headers.get('Content-Type')?.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()) }; };
  let res = await get('/api/previews');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.sets.map(s => [s.code, s.cards, s.latest]), [['trk', 2, '2026-10-21']]); // TRC has no cards yet; Kirk's borderless version counts once
  res = await get('/api/previews/trk');
  assert.deepEqual(res.body.cards.map(c => c.name), ['Mr. Spock', 'Captain James T. Kirk', 'Captain James T. Kirk']);
  const spock = res.body.cards[0];
  assert.equal(spock.source_uri, null); // only http(s) links
  assert.equal(spock.pt, '2/3'); assert.equal(spock.colors, 'UW');
  assert.deepEqual(spock.img, [`/api/previews/img/${S}/0`]);
  assert.deepEqual(res.body.cards[1].variant, ['borderless']);
  assert.deepEqual(res.body.related, [{ code: 'trc', name: 'Star Trek Commander' }]);
  res = await get(`/api/previews/img/${K}/0`);
  assert.equal(res.status, 200); assert.equal(res.headers.get('Content-Type'), 'image/jpeg'); assert.deepEqual([...res.body], [0xff, 0xd8, 1, 2, 3]);
  // A card whose image isn't stored yet sends the browser to Scryfall's copy.
  await e3.PREVIEWS.prepare('DELETE FROM preview_images WHERE id = ?').bind(V).run();
  res = await worker.fetch(new Request(ORIGIN + `/api/previews/img/${V}/0`), e3, ctx);
  assert.equal(res.status, 302); assert.equal(res.headers.get('Location'), img(V));
  assert.equal((await get('/api/previews/nope')).status, 404);
  // A second run keeps the first-seen dates and fetches only the missing image.
  calls.length = 0;
  assert.deepEqual(await syncPreviews(e3, { fetch: fake, t: T + 3600e3, pause: 0 }), { sets: 2, cards: 3, images: 1, removed: 0 });
  assert.equal(calls.filter(c => c.startsWith('https://cards.scryfall.io/')).length, 1);
  // A playtest set stored before the block is deleted on the next run, with its cards and images.
  await e3.PREVIEWS.prepare(`INSERT INTO preview_sets (code, name, released_at, set_type, parent, updated_at) VALUES ('punk', 'Prismatic Pride', '2026-11-13', 'funny', 'unk', 'x')`).run();
  await e3.PREVIEWS.prepare(`INSERT INTO preview_cards (id, set_code, name, data, first_seen) VALUES ('p1', 'punk', 'Ashiok, Genderfear', '{"img":[]}', 'x')`).run();
  await e3.PREVIEWS.prepare(`INSERT INTO preview_images (id, face, type, body) VALUES ('p1', 0, 'image/jpeg', 'AA==')`).run();
  await syncPreviews(e3, { fetch: fake, t: T + 7200e3, pause: 0 });
  for (const tb of ['preview_sets WHERE code = \'punk\'', 'preview_cards WHERE set_code = \'punk\'', 'preview_images WHERE id = \'p1\'']) assert.equal((await e3.PREVIEWS.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).first()).n, 0, tb);
  // 30 days after release the set, its cards and its images are deleted.
  assert.deepEqual(await syncPreviews(e3, { fetch: fake, t: Date.parse('2026-12-14T00:00:00Z'), pause: 0 }), { sets: 0, cards: 0, images: 0, removed: 2 });
  for (const tb of ['preview_sets', 'preview_cards', 'preview_images']) assert.equal((await e3.PREVIEWS.prepare(`SELECT COUNT(*) AS n FROM ${tb}`).first()).n, 0, tb);
  // Without the database the page still answers.
  assert.deepEqual((await worker.fetch(new Request(ORIGIN + '/api/previews'), env, ctx).then(x => x.json())).sets, []);
});
await t('ask a judge: admins only until switched on, settings, exam references from judge reviews', async () => {
  const ek = { ...env, ANTHROPIC_API_KEY: 'test-key' };
  const boss = client('9.9.9.1', ek), user = client('9.9.9.2', ek);
  await boss('POST', '/api/auth/signup', { email: 'boss@x.com', username: 'aiboss', password: 'longenough' });
  await user('POST', '/api/auth/signup', { email: 'aiuser@x.com', username: 'aiuser', password: 'longenough' });
  env.DB._db.exec("UPDATE users SET is_admin = 1 WHERE username = 'aiboss'");
  assert.deepEqual((await user('GET', '/api/rules/ai')).data, { cr: false, policy: false, signedIn: true, beta: { cr: true, policy: true } });
  assert.equal((await boss('GET', '/api/rules/ai')).data.cr, true);
  assert.equal((await user('POST', '/api/rules/ai/ask', { question: 'Does trample work with deathtouch?' })).status, 503);
  assert.equal((await user('GET', '/api/admin/rules-ai')).status, 403);
  const s = await boss('PATCH', '/api/admin/rules-ai', { cr_public: true, daily_budget: '3', bogus: 'x' });
  assert.equal(s.data.settings.cr_public, '1'); assert.equal(s.data.settings.daily_budget, '3'); assert.equal(s.data.settings.bogus, undefined);
  assert.deepEqual((await user('GET', '/api/rules/ai')).data, { cr: true, policy: false, signedIn: true, beta: { cr: false, policy: true } });
  assert.equal((await user('POST', '/api/rules/ai/ask', { question: 'Trample?' })).status, 400);
  assert.equal((await user('POST', '/api/rules/ai/policy', { situation: 'My opponent drew an extra card.' })).status, 503);
  // Reviewed questions: approved (1), wrong with no correction (2, left out), fix with a correction (3).
  const at = new Date().toISOString();
  env.DB._db.exec(`INSERT INTO judge_reviews (id, name, set_id, created_at) VALUES ('rv1', 'J', 1, '${at}');
    INSERT INTO judge_answers (review_id, qid, verdict, corrected, notes, updated_at) VALUES ('rv1', 1, 'correct', '', '', '${at}'), ('rv1', 2, 'wrong', '', '', '${at}'), ('rv1', 3, 'fix', 'Say it more plainly.', '', '${at}')`);
  const adm = await boss('GET', '/api/admin/rules-ai');
  assert.deepEqual(adm.data.sets.find(x => x.id === 1).reviewed, [1, 3]);
  assert.equal(adm.data.key, true); assert.equal(adm.data.spent, 0);
  assert.equal((await boss('POST', '/api/admin/rules-ai/exam', { run: 'bad run!', set: 1, qid: 1 })).status, 400);
});
await t('cEDH decks: the commander zone is kept and counted, and a deck is complete at 100, not 60', async () => {
  const c = client('9.9.8.1');
  await c('POST', '/api/auth/signup', { email: 'cedh@x.com', username: 'cedhplayer', password: 'longenough' });
  const E = (q, b, n = 'Lightning Bolt') => ({ o: O1, p: P1, q, b, n });
  const d = (await c('POST', '/api/decks', { name: 'Kinnan', format: 'cedh', is_public: true, cards: [E(1, 'cmdr', 'Kinnan, Bonder Prodigy'), E(80, 'main')] })).data;
  assert.equal(d.format, 'cedh'); assert.equal(d.card_count, 81);
  const got = (await c('GET', `/api/decks/${d.id}`)).data;
  assert.deepEqual(got.cards.map(x => x.b), ['cmdr', 'main']);
  // 81 cards: past 60, but not a complete cEDH deck, so not in browse or the sitemap.
  const listed = async () => (await c('GET', '/api/decks?format=cedh')).data.decks.some(x => x.id === d.id);
  assert.equal(await listed(), false);
  await c('PATCH', `/api/decks/${d.id}`, { cards: [E(1, 'cmdr', 'Kinnan, Bonder Prodigy'), E(99, 'main')] });
  assert.equal(await listed(), true);
  assert.match(await (await worker.fetch(new Request(ORIGIN + '/sitemap.xml'), env, ctx)).text(), new RegExp('/decks/' + d.id));
  // 60-card formats can't use the commander zone's name for anything else: an unknown board still becomes main.
  const m = (await c('POST', '/api/decks', { name: 'Burn', format: 'modern', cards: [E(4, 'bogus'), E(56, 'main')] })).data;
  assert.equal(m.card_count, 60);
});
await t('desktop app: link with a code, sync matches and drafts, deck match log, revoke', async () => {
  const c = client('9.9.7.1');
  await c('POST', '/api/auth/signup', { email: 'desk@x.com', username: 'deskuser', password: 'longenough' });
  const deck = (await c('POST', '/api/decks', { name: 'Burn', format: 'modern', cards: [{ o: O1, p: P1, q: 60, b: 'main', n: 'Lightning Bolt' }] })).data;
  // The app: its own origin, no cookie.
  const APP = 'tauri://localhost';
  const app = async (method, path, body, token) => {
    const res = await worker.fetch(new Request(ORIGIN + path, { method, headers: { 'CF-Connecting-IP': '9.9.7.2', Origin: APP, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), env, ctx);
    return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
  };
  const pre = await worker.fetch(new Request(ORIGIN + '/api/desktop/sync', { method: 'OPTIONS', headers: { Origin: APP } }), env, ctx);
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('Access-Control-Allow-Origin'), APP);
  assert.equal((await worker.fetch(new Request(ORIGIN + '/api/desktop/sync', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), env, ctx)).status, 403);
  assert.equal((await app('GET', '/api/desktop/decks')).status, 401);
  const start = await app('POST', '/api/desktop/link/start', { name: 'Havok PC' });
  assert.equal(start.status, 200); assert.match(start.data.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(start.headers.get('Access-Control-Allow-Origin'), APP);
  assert.equal((await app('POST', '/api/desktop/link/poll', { poll: start.data.poll })).data.status, 'pending');
  // The owner sees what is asking, then approves on the site with their session.
  assert.equal((await c('GET', `/api/me/devices/link?code=${start.data.code}`)).data.name, 'Havok PC');
  assert.equal((await anon('POST', '/api/me/devices/link', { code: start.data.code })).status, 401);
  assert.equal((await c('POST', '/api/me/devices/link', { code: start.data.code })).status, 200);
  const done = await app('POST', '/api/desktop/link/poll', { poll: start.data.poll });
  assert.equal(done.data.status, 'ok'); assert.equal(done.data.user.username, 'deskuser');
  const tok = done.data.token;
  assert.equal((await app('POST', '/api/desktop/link/poll', { poll: start.data.poll })).status, 410, 'a code links once');
  // The token is not a site session.
  assert.equal((await app('GET', '/api/auth/me', undefined, tok)).data.user, null);
  const decks = await app('GET', '/api/desktop/decks', undefined, tok);
  assert.equal(decks.status, 200); assert.equal(decks.data.decks[0].id, deck.id); assert.equal(decks.data.decks[0].cards[0].n, 'Lightning Bolt');
  const match = { id: 'mtgo:abc-1', platform: 'mtgo', startedAt: Date.UTC(2026, 11, 3), me: 'deskuser', opp: 'Rival', games: [{ n: 1, onPlay: true, won: true }, { n: 2, onPlay: false, won: false }, { n: 3, onPlay: true, won: true }], wins: 2, losses: 1, draws: 0, result: 'W', format: 'modern', event: 'Modern League', oppArch: 'Izzet Murktide', deckId: deck.id, tags: [], notes: '', updatedAt: 1000 };
  const draft = { id: 'arena:bot:QuickDraft_SOS_20260831', platform: 'arena', startedAt: 5, event: 'QuickDraft_SOS_20260831', kind: 'bot', picks: [], wins: 0, losses: 0, done: false, notes: '', updatedAt: 1000 };
  assert.equal((await app('POST', '/api/desktop/sync', { matches: [match], drafts: [draft] }, tok)).data.matches, 1);
  assert.equal((await app('POST', '/api/desktop/sync', { matches: [{ ...match, id: 'not a valid id' }] }, tok)).status, 400);
  // An older copy never overwrites a newer one.
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, notes: 'stale', updatedAt: 500 }] }, tok);
  const got = await app('GET', '/api/desktop/sync?m=0&d=0', undefined, tok);
  assert.equal(got.data.matches.length, 1); assert.equal(got.data.matches[0].notes, ''); assert.equal(got.data.drafts[0].event, 'QuickDraft_SOS_20260831');
  // Records and stats are kept, but a full replay is never stored, whoever sends it.
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, id: 'mtgo:rep-1', events: [[{ t: 1, turn: 1, kind: 'cast', text: 'x', cards: [] }]], games: [{ n: 1, onPlay: true, won: true, mySeen: { Bolt: 2 }, events: [{ t: 1 }] }] }] }, tok);
  const rep = (await app('GET', '/api/desktop/sync?m=0&d=0', undefined, tok)).data.matches.find(x => x.id === 'mtgo:rep-1');
  assert.equal(rep.events, undefined); assert.equal(rep.games[0].events, undefined); assert.deepEqual(rep.games[0].mySeen, { Bolt: 2 }, 'stats are kept');
  await app('DELETE', '/api/desktop/matches/' + encodeURIComponent('mtgo:rep-1'), undefined, tok);
  const cur = got.data.next;
  assert.equal((await app('GET', `/api/desktop/sync?m=${cur.m}&d=${cur.d}`, undefined, tok)).data.matches.length, 0);
  // Uploaded late with an old timestamp (another computer was offline): still pulled, because the cursor is the server's order.
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, id: 'mtgo:late-1', updatedAt: 5 }] }, tok);
  const late = await app('GET', `/api/desktop/sync?m=${cur.m}&d=${cur.d}`, undefined, tok);
  assert.deepEqual(late.data.matches.map(x => x.id), ['mtgo:late-1']);
  // Deleting leaves a tombstone the other computer pulls.
  assert.equal((await app('DELETE', '/api/desktop/matches/' + encodeURIComponent('mtgo:late-1'), undefined, tok)).status, 200);
  const del = await app('GET', `/api/desktop/sync?m=${late.data.next.m}&d=${cur.d}`, undefined, tok);
  assert.deepEqual(del.data.deleted.matches.map(x => x.id), ['mtgo:late-1']); assert.ok(del.data.deleted.matches[0].at > 1000); assert.equal(del.data.matches.length, 0);
  // A finished match on one of my decks shows up in that deck's match log on the site, once.
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, updatedAt: 2000 }] }, tok);
  const log = (await c('GET', `/api/decks/${deck.id}/matches`)).data.matches;
  assert.equal(log.length, 1); assert.deepEqual([log[0].result, log[0].gw, log[0].gl, log[0].start, log[0].opponent], ['W', 2, 1, 'play', 'Rival']);
  assert.match(log[0].notes, /Izzet Murktide/);
  assert.equal((await app('DELETE', '/api/desktop/matches/' + encodeURIComponent(match.id), undefined, tok)).status, 200);
  assert.equal((await c('GET', `/api/decks/${deck.id}/matches`)).data.matches.length, 0, 'deleting the tracked match takes it out of the deck log');
  // A stale copy arriving after the delete loses to the tombstone: no match back, and no deck-log row back.
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, updatedAt: 3000 }] }, tok);
  assert.equal((await c('GET', `/api/decks/${deck.id}/matches`)).data.matches.length, 0, 'a stale upload does not resurrect the deck-log row');
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, updatedAt: Date.now() + 1000 }] }, tok);
  assert.equal((await c('GET', `/api/decks/${deck.id}/matches`)).data.matches.length, 1, 'a newer upload lands');
  const devs = (await c('GET', '/api/me/devices')).data;
  assert.equal(devs.devices.length, 1); assert.equal(devs.tracked.matches, 1);
  assert.equal((await c('GET', '/api/me/export')).data.desktop.tracked_matches.length, 1);
  // Clearing tracked data from the site: tombstones the linked app pulls, the deck-log row goes, and the server's
  // order keeps rising so later uploads still reach the other computers.
  const before = (await app('GET', '/api/desktop/sync?m=0&d=0', undefined, tok)).data;
  let mc = before.next.m, dc = before.next.d;
  assert.equal((await anon('DELETE', '/api/me/tracked', {})).status, 401);
  assert.equal((await c('DELETE', '/api/me/tracked', {})).status, 200);
  assert.equal((await c('GET', `/api/decks/${deck.id}/matches`)).data.matches.length, 0, 'clearing takes the deck-log rows');
  assert.equal((await c('GET', '/api/me/devices')).data.tracked.matches, 0);
  const wiped = (await app('GET', `/api/desktop/sync?m=${mc}&d=${dc}`, undefined, tok)).data;
  assert.deepEqual(wiped.deleted.matches.map(x => x.id), [match.id]); assert.deepEqual(wiped.deleted.drafts.map(x => x.id), [draft.id]);
  await app('POST', '/api/desktop/sync', { matches: [{ ...match, id: 'mtgo:after-wipe', updatedAt: Date.now() + 2000 }] }, tok);
  assert.deepEqual((await app('GET', `/api/desktop/sync?m=${wiped.next.m}&d=${wiped.next.d}`, undefined, tok)).data.matches.map(x => x.id), ['mtgo:after-wipe']);
  // Removing the device signs the app out.
  assert.equal((await c('DELETE', `/api/me/devices/${devs.devices[0].id}`, {})).status, 200);
  assert.equal((await app('GET', '/api/desktop/me', undefined, tok)).status, 401);
  // Sign out everywhere ends app links too.
  const s2 = await app('POST', '/api/desktop/link/start', {});
  await c('POST', '/api/me/devices/link', { code: s2.data.code });
  const tok2 = (await app('POST', '/api/desktop/link/poll', { poll: s2.data.poll })).data.token;
  assert.equal((await app('GET', '/api/desktop/me', undefined, tok2)).status, 200);
  await c('DELETE', '/api/me/sessions', {});
  assert.equal((await app('GET', '/api/desktop/me', undefined, tok2)).status, 401);
});
await t('desktop installers: served from R2, download links only once uploaded', async () => {
  const get = async path => worker.fetch(new Request(ORIGIN + path), env, ctx);
  assert.equal((await get('/desktop/download/windows')).status, 404, 'no bucket binding yet');
  assert.deepEqual(await (await get('/api/desktop/latest')).json(), { version: null, windows: null, mac: null });
  const files = { 'desktop/latest.json': JSON.stringify({ windows: { version: '0.1.0', key: 'desktop/0.1.0-7/the75-Desktop_0.1.0_x64-setup.exe', name: 'the75-Desktop_0.1.0_x64-setup.exe', extra: { msi: { key: 'desktop/0.1.0-7/x.msi', name: 'x.msi' } } } }), 'desktop/0.1.0-7/the75-Desktop_0.1.0_x64-setup.exe': 'MZ-installer', 'desktop/0.1.0-7/x.msi': 'msi' };
  const obj = k => (k in files ? { size: files[k].length, body: files[k], json: async () => JSON.parse(files[k]) } : null);
  env.DOWNLOADS = { get: async k => obj(k), head: async k => obj(k) };
  try {
    const l = await (await get('/api/desktop/latest')).json();
    assert.deepEqual(l, { version: '0.1.0', windows: '/desktop/download/windows', mac: null });
    const r = await get('/desktop/download/windows');
    assert.equal(r.status, 200); assert.equal(await r.text(), 'MZ-installer');
    assert.match(r.headers.get('Content-Disposition'), /attachment; filename="the75-Desktop_0\.1\.0_x64-setup\.exe"/);
    assert.equal(r.headers.get('X-Robots-Tag'), 'noindex');
    assert.equal(await (await get('/desktop/download/windows/msi')).text(), 'msi');
    assert.equal((await get('/desktop/download/mac')).status, 404);
  } finally { delete env.DOWNLOADS; }
});
console.log(`\n${n} API checks passed`);
