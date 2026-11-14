// Local watch party → Discord. After each finished round of a live event, one message to the local Discord's webhook
// with every watch-list player (watch_players) still active in that event: record, rank and a link to their player
// page on the75. Records come from MetaScout's live standings (events.meta.live_standings, refreshed after each round).
// Runs on the every-2-minutes cron; watch_posts remembers which event rounds were posted, so each goes out once.
import { SITE, msGet } from './seo.js';

const HOOK = /^https:\/\/(?:ptb\.|canary\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/;
export const validHook = u => HOOK.test(String(u || '').trim());

export async function getHook(db) {
  return (await db.prepare("SELECT value FROM watch_settings WHERE key = 'webhook'").first())?.value || null;
}

/** Sends a message to the webhook; throws with Discord's reason when it's refused. */
async function send(hook, content) {
  const res = await fetch(hook + '?wait=true', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    // flags 4 = no link previews (one message, not a wall of Melee embeds); no @mentions from player names.
    body: JSON.stringify({ username: 'the75.gg', content: content.slice(0, 2000), flags: 4, allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) throw new Error(`Discord refused the message (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

/** Saves the webhook after a test message goes through, so a bad URL is caught right away. */
export async function setHook(db, url) {
  url = String(url || '').trim();
  if (!validHook(url)) throw new Error('That isn’t a Discord webhook URL (https://discord.com/api/webhooks/…).');
  await send(url, 'the75 watch party is connected. Watch-list players’ records will post here after each round of a live event.');
  await db.prepare("INSERT INTO watch_settings (key, value) VALUES ('webhook', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(url).run();
}
export const clearHook = db => db.prepare("DELETE FROM watch_settings WHERE key = 'webhook'").run();

// Discord markdown: names like ___OVC___ or [x] must show as typed.
const md = s => String(s).replace(/([\\_*~|`>\[\]()])/g, '\\$1');
const profile = s => `${SITE}/players/${encodeURIComponent(s.n)}`;
const short = name => String(name).replace(/\s+-\s+(Saturday|Sunday|Friday|Monday|Thursday)\b.*$/i, '').trim();

/** The message for one event round, or null when no watch-list player is still active in it. Exported for tests. */
export function roundMessage(ev, rows, watch) {
  const ours = rows.filter(s => !s.x && watch.has(String(s.n).toLowerCase())).sort((a, b) => a.r - b.r);
  if (!ours.length) return null;
  const lines = ours.map(s => {
    const who = `[${md(s.n)}](<${profile(s)}>)`;
    return `• ${who}: **${md(s.rec || '—')}** (#${s.r})`;
  });
  return [`**${md(short(ev.name))}**: standings after round ${ev.round}`, ...lines, `[All standings](<${SITE}/events/${encodeURIComponent(ev.id)}>)`].join('\n');
}

export async function postWatchUpdates(env) {
  const db = env.DB;
  const hook = await getHook(db);
  if (!hook) return { skipped: 'no webhook' };
  const watch = new Set((await db.prepare('SELECT name FROM watch_players').all()).results.map(r => r.name.toLowerCase()));
  if (!watch.size) return { skipped: 'empty watch list' };
  const since = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  // Live events with standings (small query; the standings themselves are fetched only for a round not yet posted).
  const evs = await msGet(`events?meta->>live=eq.true&meta->>standings_round=not.is.null&date=gte.${since}&select=id,name,round:meta->standings_round`, 60);
  const out = [];
  for (const ev of evs) {
    const round = Number(ev.round);
    if (!(round > 0)) continue;
    // Claim the round first so two overlapping cron runs can't both post it.
    const claim = await db.prepare('INSERT OR IGNORE INTO watch_posts (event_id, round, posted_at) VALUES (?, ?, ?)').bind(ev.id, round, new Date().toISOString()).run();
    if (!claim.meta?.changes) continue;
    try {
      const [row] = await msGet(`events?id=eq.${encodeURIComponent(ev.id)}&select=rows:meta->live_standings,round:meta->standings_round`, 30);
      if (Number(row?.round) !== round) { await db.prepare('DELETE FROM watch_posts WHERE event_id = ? AND round = ?').bind(ev.id, round).run(); continue; }
      const msg = roundMessage({ ...ev, round }, row?.rows || [], watch);
      if (msg) { await send(hook, msg); out.push(`${ev.id} r${round}`); }
    } catch (e) {
      // Not posted: free the round so the next run tries again.
      await db.prepare('DELETE FROM watch_posts WHERE event_id = ? AND round = ?').bind(ev.id, round).run();
      throw e;
    }
  }
  return { posted: out };
}

/* ---------------- the feed for MetaScout's pairing poster ---------------- */
// MetaScout's watch-pairings function (round starts and match results) reads the watch list and webhook from here on
// each run, so Admin → Local watch party is the one place they're set. It sends the shared key that's stored here as
// watch_settings.feed_key (and on MetaScout as private.config the75_watch_key).

/** Constant-time string compare (no early exit on the first differing character). */
function sameKey(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

/** { players, webhook } for a caller with the feed key, or null. */
export async function watchFeed(db, key) {
  const want = (await db.prepare("SELECT value FROM watch_settings WHERE key = 'feed_key'").first())?.value;
  if (!want || want.length < 32 || !sameKey(key, want)) return null;
  const players = (await db.prepare('SELECT name FROM watch_players ORDER BY name COLLATE NOCASE').all()).results.map(r => r.name);
  return { players, webhook: await getHook(db) };
}

