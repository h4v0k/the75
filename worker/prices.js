// Price history: a daily snapshot of every printing's price, kept in its own D1 database (binding PRICES) so it can
// never fill up the main one.
//
// The site already ships each day's prices in its card data (dist/data/v/<version>/p/<xx>.json). A cron trigger
// copies them into D1 a few files at a time, so each run stays well inside the Workers CPU limits:
//   price_days(b, day, data): b = first three hex digits of the oracle id, day = the Scryfall data date,
//                              data = {"<first 8 of printing id>": [usd cents, foil cents, tix hundredths]} (0 = none)
//   price_progress(day, next): how many of the 256 card files are done for that day.
// Daily rows are kept for 90 days, then one a week (Mondays).

const FILES_PER_RUN = 4;
const KEEP_DAILY_DAYS = 90;
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS price_days (b TEXT NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (b, day)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS price_progress (day TEXT PRIMARY KEY, next INTEGER NOT NULL)',
];
const cents = v => (typeof v === 'number' && v > 0 ? Math.round(v * 100) : 0);

async function asset(env, path) {
  const r = await env.ASSETS.fetch(new Request('https://assets.local' + path));
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) throw new Error(`asset ${path}: ${r.status}`);
  return r.json();
}

/** Rows for one card file: one per oracle-id bucket. Exported for tests. */
export function bucketRows(shard) {
  const out = new Map();
  for (const [oid, prints] of Object.entries(shard)) {
    const b = oid.slice(0, 3);
    for (const p of prints) {
      const row = [cents(p.u), cents(p.uf ?? p.ue), cents(p.t)];
      if (!row[0] && !row[1] && !row[2]) continue;
      while (row.length > 1 && !row[row.length - 1]) row.pop();
      if (!out.has(b)) out.set(b, {});
      out.get(b)[p.id.slice(0, 8)] = row;
    }
  }
  return out;
}

/** One cron run: record the next few card files for today's data, and prune once the day is complete. */
export async function snapshotPrices(env) {
  if (!env.PRICES) return { skipped: 'no PRICES database' };
  await env.PRICES.batch(SCHEMA.map(s => env.PRICES.prepare(s)));
  const manifest = await asset(env, '/data/manifest.json');
  const day = String(manifest.updated || '').slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !manifest.v) return { skipped: 'no card data' };
  const next = (await env.PRICES.prepare('SELECT next FROM price_progress WHERE day = ?').bind(day).first())?.next ?? 0;
  if (next >= 256) return { day, done: true };
  const end = Math.min(256, next + FILES_PER_RUN);
  const stmts = [];
  for (let i = next; i < end; i++) {
    const hex = i.toString(16).padStart(2, '0');
    let shard;
    try { shard = await asset(env, `/data/v/${manifest.v}/p/${hex}.json`); }
    catch { continue; } // no cards start with these digits
    for (const [b, data] of bucketRows(shard)) {
      stmts.push(env.PRICES.prepare('INSERT OR REPLACE INTO price_days (b, day, data) VALUES (?, ?, ?)').bind(b, day, JSON.stringify(data)));
    }
  }
  stmts.push(env.PRICES.prepare('INSERT INTO price_progress (day, next) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET next = excluded.next').bind(day, end));
  if (end >= 256) {
    stmts.push(env.PRICES.prepare(`DELETE FROM price_days WHERE day < date(?, '-${KEEP_DAILY_DAYS} days') AND strftime('%w', day) != '1'`).bind(day));
    stmts.push(env.PRICES.prepare(`DELETE FROM price_progress WHERE day < date(?, '-7 days')`).bind(day));
  }
  await env.PRICES.batch(stmts);
  return { day, from: next, to: end };
}

const OID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** GET /api/prices/<oracle id>/<printing id>: [[day, usd, foil, tix], …] oldest first, prices in dollars/tix. */
export async function priceHistory(req, env, ctx, url) {
  const m = url.pathname.match(/^\/api\/prices\/([^/]+)\/([^/]+)$/);
  const head = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'strict-origin-when-cross-origin' };
  if (req.method !== 'GET' || !m || !OID.test(m[1]) || !OID.test(m[2])) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: head });
  if (!env.PRICES) return new Response(JSON.stringify({ points: [] }), { headers: head });
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(url.origin + url.pathname);
  const hit = cache && await cache.match(key);
  if (hit) return hit;
  const pid8 = m[2].slice(0, 8);
  let rows = [];
  try { rows = (await env.PRICES.prepare('SELECT day, data FROM price_days WHERE b = ? ORDER BY day').bind(m[1].slice(0, 3)).all()).results; }
  catch (e) { if (!/no such table/.test(String(e?.message))) throw e; }
  const points = [];
  for (const r of rows) {
    const v = JSON.parse(r.data)[pid8];
    if (v) points.push([r.day, (v[0] || 0) / 100 || null, (v[1] || 0) / 100 || null, (v[2] || 0) / 100 || null]);
  }
  const res = new Response(JSON.stringify({ points }), { headers: { ...head, 'Cache-Control': 'public, max-age=3600' } });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
