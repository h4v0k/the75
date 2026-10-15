// End-to-end checks of the Worker's API against an in-memory database.
// Run: node --experimental-sqlite tests/api.test.mjs
import assert from 'node:assert/strict';
import { d1 } from './d1-shim.mjs';
import worker from '../worker/index.js';

const env = { DB: d1(), ASSETS: { fetch: () => new Response('asset') } };
const ctx = { waitUntil: p => p };
const ORIGIN = 'https://the75mtg.us';

function client(ip = '1.1.1.1') {
  let jar = '';
  return async (method, path, body, headers = {}) => {
    const req = new Request(ORIGIN + path, {
      method,
      headers: { 'CF-Connecting-IP': ip, ...(jar ? { Cookie: jar } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: ORIGIN } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const res = await worker.fetch(req, env, ctx);
    const set = res.headers.getSetCookie?.() || [];
    for (const c of set) { const [kv] = c.split(';'); if (kv.startsWith('t75s=')) jar = /Max-Age=0/.test(c) ? '' : kv; }
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
}

const O1 = '4457ed35-7c10-48c8-9776-456485fdf070', P1 = 'aaaa1111-0000-0000-0000-000000000002';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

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
await t('comments', async () => {
  const r = await b('POST', `/api/decks/${deck.id}/comments`, { body: 'Nice list' });
  assert.equal(r.status, 200); comment = r.data.comment;
  assert.equal((await anon('GET', `/api/decks/${deck.id}/comments`)).data.comments[0].author.username, 'bobby');
  assert.equal((await anon('GET', `/api/decks/${deck.id}`)).data.comment_count, 1);
  // the deck owner may remove comments on their deck
  assert.equal((await a('DELETE', `/api/comments/${comment.id}`, {})).status, 200);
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
await t('delete deck and account', async () => {
  assert.equal((await b('DELETE', `/api/decks/${deck.id}`, {})).status, 403);
  assert.equal((await a('DELETE', `/api/decks/${deck.id}`, {})).status, 200);
  assert.equal((await b('DELETE', '/api/me', {})).status, 200);
  assert.equal((await anon('GET', '/api/users/bobby')).status, 404);
});
await t('sign-in redirects stay on this site', async () => {
  const envG = { ...env, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' };
  for (const [next, want] of [['/decks/abc', '/decks/abc'], ['/\\evil.com', '/'], ['//evil.com', '/'], ['https://evil.com', '/']]) {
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
console.log(`\n${n} API checks passed`);
