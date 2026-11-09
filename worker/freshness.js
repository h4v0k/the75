// Daily freshness check on MetaScout's tournament data. MetaScout's pg_cron jobs report "succeeded" as soon as they've
// sent the request, even when the scraper behind it fails, so this looks at the data itself: the newest event from each
// source and the age of each format's meta snapshot the75 reads. When anything is older than its limit, every admin gets an email
// (once per daily run, until it's fixed). GET /api/admin/freshness shows the same check on demand.
import { META_FORMATS, msGet } from './seo.js';
import { sendMail } from './mail.js';

// Limits follow each source's normal rhythm: MTGO posts Challenges every day, Melee has events most days,
// TopDeck.gg is a handful of paper events a week (with quiet weeks), and snapshots rebuild hourly.
const SOURCES = [
  { source: 'mtgo', label: 'MTGO', maxDays: 2 },
  { source: 'melee', label: 'Melee (paper)', maxDays: 3 },
  { source: 'topdeck', label: 'TopDeck.gg (paper)', maxDays: 10 },
];
const SNAPSHOT_MAX_HOURS = 3;
const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern', cedh: 'cEDH' };
const DAY = 864e5;

const daysOld = (ymd, now) => Math.floor((now - Date.parse(ymd + 'T00:00:00Z')) / DAY);

/** Returns { ok, checks: [{ name, latest, age, limit, ok }] }. Never throws: an unreachable MetaScout is itself a failed check. */
export async function checkFreshness(now = Date.now()) {
  const checks = [];
  await Promise.all(SOURCES.map(async s => {
    try {
      const [row] = await msGet(`events?source=eq.${s.source}&status=eq.done&select=date&order=date.desc&limit=1`, 60);
      const age = row ? daysOld(row.date, now) : Infinity;
      checks.push({ name: s.label, latest: row?.date || 'none', age: row ? `${age} day${age === 1 ? '' : 's'}` : '—', limit: `${s.maxDays} days`, ok: age <= s.maxDays });
    } catch (e) {
      checks.push({ name: s.label, latest: 'unreachable', age: '—', limit: `${s.maxDays} days`, ok: false, error: String(e.message || e) });
    }
  }));
  // Each format's meta snapshot on its own: one format can fail to rebuild while the others keep updating
  // (Modern went 10 days stale that way while the newest snapshot of any format was always fresh).
  const formats = [...META_FORMATS, 'cedh'];
  const metaName = f => `Meta: ${LABEL[f] || f}`;
  try {
    const rows = await msGet(`snapshots?key=in.(${formats.map(f => 'meta:' + f).join(',')})&select=key,updated_at`, 60);
    for (const f of formats) {
      const row = rows.find(r => r.key === 'meta:' + f);
      const hours = row ? (now - Date.parse(row.updated_at)) / 36e5 : Infinity;
      checks.push({ name: metaName(f), latest: row?.updated_at || 'none', age: row ? `${hours.toFixed(1)} hours` : '—', limit: `${SNAPSHOT_MAX_HOURS} hours`, ok: hours <= SNAPSHOT_MAX_HOURS });
    }
  } catch (e) {
    checks.push({ name: 'Meta snapshots', latest: 'unreachable', age: '—', limit: `${SNAPSHOT_MAX_HOURS} hours`, ok: false, error: String(e.message || e) });
  }
  const order = [...SOURCES.map(s => s.label), ...formats.map(metaName), 'Meta snapshots'];
  checks.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  return { ok: checks.every(c => c.ok), checks };
}

const line = c => `${c.ok ? 'OK   ' : 'STALE'}  ${c.name}: newest ${c.latest} (${c.age} old, limit ${c.limit})${c.error ? ` — ${c.error}` : ''}`;

/** The cron: email every admin when something is stale. Returns what it found and how many emails went out. */
export async function freshnessAlert(env, now = Date.now()) {
  const r = await checkFreshness(now);
  if (r.ok) return { ...r, sent: 0 };
  const admins = (await env.DB.prepare('SELECT email FROM users WHERE is_admin = 1 AND email IS NOT NULL').all()).results.map(u => u.email);
  const stale = r.checks.filter(c => !c.ok);
  const subject = `the75: tournament data is stale (${stale.map(c => c.name.replace(/ \(.*\)/, '')).join(', ')})`;
  const text = [
    'MetaScout data hasn’t updated within its normal window. The scraper may be failing even though its cron says it succeeded.',
    '',
    ...r.checks.map(line),
    '',
    'Where to look: the MetaScout Supabase project → Edge Functions logs (ingest-mtgo / ingest-melee / ingest-topdeck / aggregate),',
    'and private.fetch_log for HTTP status codes from each source.',
    '',
    'You’ll get this email each morning until it’s fixed. Live status: https://the75.gg/api/admin/freshness (signed in as an admin).',
  ].join('\n');
  const html = `<pre style="font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap">${text.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch])}</pre>`;
  let sent = 0;
  for (const to of admins) {
    try { if (await sendMail(env, { to, subject, text, html })) sent++; } catch (e) { console.error('freshness mail', e); }
  }
  return { ...r, sent };
}
