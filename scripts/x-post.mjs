// Weekly X post: the current RCQ season format's meta report, with a Haiku-written tweet, the report link and the
// report card image. Run by .github/workflows/x-autopost.yml every Monday after the Worker writes the reports.
//
// Env: DRY_RUN=1 (no post), ANTHROPIC_API_KEY (optional; falls back to a template),
//      X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET (required unless DRY_RUN),
//      GITHUB_STEP_SUMMARY (optional), OUT_DIR (optional, default x-post-out), TODAY (optional YYYY-MM-DD, for testing).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';

const SITE = 'https://the75.gg';
const HAIKU = 'claude-haiku-5-5';
const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern' };
const DRY = /^(1|true|yes)$/i.test(process.env.DRY_RUN || '');
const OUT = process.env.OUT_DIR || 'x-post-out';
const WARN_DAYS = 21; // open the "add the next round" issue this long before the last known round ends
const pct = x => `${(x * 100).toFixed(1)}%`;
const ymd = t => new Date(t).toISOString().slice(0, 10);
// X counts emoji and CJK double; budget conservatively. The main post has no link (it goes in a reply), so the caption
// gets up to CAPTION_MAX plus the pointer line (POINTER, weight 17) and stays well under 280.
const CAPTION_MAX = 255;
const POINTER = 'Full report below 👇';
const xWeight = t => [...t].reduce((n, ch) => n + (ch.codePointAt(0) > 0x10ff ? 2 : 1), 0);

/** Monday (UTC) of the week `t` falls in: the id the Worker gives that week's report (worker/reports.js weekOf). */
export function weekOf(t) {
  const d = new Date(t);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return ymd(d);
}

/** The RCQ format for `today`: the round it falls in, else the latest round that has started (between rounds). */
export function seasonFor(rounds, today) {
  const sorted = [...rounds].sort((a, b) => a.start.localeCompare(b.start));
  for (const r of sorted) if (!LABEL[r.format]) throw new Error(`rcq-seasons.json: unknown format "${r.format}" in ${r.name}`);
  const current = sorted.find(r => r.start <= today && today <= r.end);
  const started = sorted.filter(r => r.start <= today);
  const round = current || started[started.length - 1] || null;
  const last = sorted[sorted.length - 1];
  const daysLeft = last ? Math.round((Date.parse(last.end) - Date.parse(today)) / 864e5) : -1;
  return { round, inRound: !!current, last, needsNextRound: !last || daysLeft <= WARN_DAYS };
}

/* What counts as news: an event big enough to matter (64+ players, the site's "large paper" bar) or an MTGO Challenge or
   bigger. A 56-player local is not a hook. */
const BIG_EVENT_PLAYERS = 64;
const MAJOR = /\b(challenge|showcase|qualifier|rcq|regional|pro tour|open|championship|spotlight)\b/i;
const newsworthy = e => e.winner && ((e.players || 0) >= BIG_EVENT_PLAYERS || (e.source === 'mtgo' && MAJOR.test(e.name)));
const pts = d => `${(Math.abs(d) * 100).toFixed(1)}`;

/** Hook candidates from the report, strongest first, each a plain fact Haiku may use and the template can post. */
export function hooks(r) {
  const F = LABEL[r.format], out = [];
  const up = r.risers?.[0], down = r.fallers?.[0], lead = r.top?.[0];
  if (up && up.delta >= 0.03) out.push({ kind: 'riser', fact: `${up.name} gained ${pts(up.delta)} points this week, to ${pct(up.share)} of the ${F} field` });
  if (down && down.delta <= -0.03) out.push({ kind: 'faller', fact: `${down.name} dropped ${pts(down.delta)} points this week, to ${pct(down.share)}` });
  const na = r.newArchetypes?.[0];
  if (na && na.count >= 2) out.push({ kind: 'new', fact: `New archetype ${na.name}: ${na.count} decks, best finish ${ordinal(na.bestFinish)}` });
  const sp = (r.spicy || []).find(x => x.finish && x.finish <= 8);
  if (sp) out.push({ kind: 'spicy', fact: `${sp.card} appeared in a ${sp.finish === 1 ? 'first-place' : 'top 8'} ${sp.archName} list` });
  const big = (r.events || []).find(newsworthy);
  if (big) out.push({ kind: 'event', fact: `${big.winner.archName} won ${big.name} (${big.players} players)` });
  if (up && up.delta > 0 && !out.some(h => h.kind === 'riser')) out.push({ kind: 'riser', fact: `${up.name} is up ${pts(up.delta)} points to ${pct(up.share)}` });
  if (lead) out.push({ kind: 'leader', fact: `${lead.name} is the most-played deck at ${pct(lead.share)}` });
  return out;
}
const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

/** Plain facts from the report for the caption prompt. Small events and player names are left out on purpose. */
function facts(r) {
  return {
    format: LABEL[r.format], context: `${LABEL[r.format]} is the current RCQ season format`, decks: r.decks,
    top5: (r.top || []).slice(0, 5).map(a => `${a.name} ${pct(a.share)} (${a.delta >= 0 ? '+' : '-'}${pts(a.delta)})`),
    hooks: hooks(r).map(h => h.fact),
    mtgoChallengeWinners: (r.challenges || []).filter(c => c.winner).map(c => c.winner.archName),
  };
}

function fallbackCaption(r) {
  const F = LABEL[r.format], hs = hooks(r);
  const parts = [hs[0] ? `${hs[0].fact}.` : `The ${F} meta moved this week.`];
  const second = hs.find((h, i) => i > 0 && h.kind !== 'leader') || hs.find((h, i) => i > 0);
  if (second) parts.push(`${second.fact}.`);
  let t = parts.join(' ');
  while (xWeight(t) > CAPTION_MAX && parts.length > 1) { parts.pop(); t = parts.join(' '); }
  while (xWeight(t) > CAPTION_MAX) t = [...t].slice(0, -2).join('') + '…';
  return t;
}

/** Cleans a model caption; returns null if unusable (too short, too long, or tags an account). */
export function cleanCaption(s) {
  if (!s) return null;
  // Keep only the first paragraph: models sometimes append notes ("Count check: ...") after a blank line.
  let t = String(s).trim().split(/\n\s*\n/)[0].trim().replace(/^["“']+|["”']+$/g, '').replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if ((t.match(/#\w+/g) || []).length > 2) t = t.replace(/#\w+/g, m => m.slice(1)); // hashtag spam: drop the #s
  if (/@\w/.test(t)) return null; // never tag accounts (player names come from public results)
  if (/\b(characters?|char count|count check|the facts|word count)\b/i.test(t)) return null; // self-commentary, not a tweet
  t = t.replace(/\s*(the\s+)?full\s+(\w+\s+){0,3}report\s+(is\s+)?below\.?\s*$/i, '').trim(); // the pointer line is added after
  if (/\b(dominan|dominat|explosive|crush|massive|insane|broken|must[- ]play|best deck|safe pick|unstoppable|take over|takes over|taking over|the deck to play)/i.test(t)) return null; // no hype
  if (t.length < 20 || xWeight(t) > CAPTION_MAX) return null;
  return t;
}

async function haikuCaption(r) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { console.log('::warning::ANTHROPIC_API_KEY is not set for this run'); return null; }
  const prompt = `Write one tweet for @the75gg, a Magic: The Gathering deck site, introducing this week's ${LABEL[r.format]} meta report. ${LABEL[r.format]} is the current RCQ season format.

Facts (the ONLY source; never invent or round numbers, decks, cards or events). "hooks" are the most notable items, in order:
${JSON.stringify(facts(r), null, 2)}

Voice: catchy and fun, like a player hyping up the weekend, but every claim has to be backed by the facts.
- Lead with the most notable fact (usually hooks[0]) and its exact number.
- Catchy framing of what the data shows is welcome, e.g. "Lifegain is on the rise!", "Don't be surprised if you see more of it at your RCQ this weekend.", "Keep an eye on...". Only say that about a deck whose share actually went up.
- Don't draw big conclusions: never call a deck the best, broken, dominant or the one to play, never claim it will win, and never explain why something happened. One week of data is one week.
- Never invent or round numbers, decks, cards or events. No superlatives the facts don't establish.
- Don't open with "This week in" or "Meta update".
- At most 240 characters. No links (the report link goes in a reply). No @mentions. At most one emoji; no hashtags.
- Output only the tweet text.`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: HAIKU, max_tokens: 4000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) { const body = (await res.text()).replace(/sk-ant-[\w-]+/g, '[key]').replace(/[\r\n]+/g, ' ').slice(0, 300); console.log(`::warning::Haiku attempt ${attempt}: HTTP ${res.status} ${body}`); continue; }
      const j = await res.json();
      const raw = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      if (!raw) { console.log(`::warning::Haiku attempt ${attempt}: no text (stop_reason ${j.stop_reason}, blocks ${(j.content || []).map(b => b.type).join(',') || 'none'}, model ${j.model})`); continue; }
      const text = cleanCaption(raw);
      if (text) return text;
      console.log(`::warning::Haiku attempt ${attempt}: caption unusable (${xWeight((j.content || []).map(b => b.text || '').join(''))} weighted chars or mentions an account)`);
    } catch (e) { console.log(`::warning::Haiku attempt ${attempt}: ${String(e.message).slice(0, 200)}`); }
  }
  console.log('::warning::Haiku caption unavailable; using the template caption');
  return null;
}

/** Renders the site's own report card (src/lib/reportimage.ts) in headless Chromium, so the image matches the site. */
async function renderCard(report) {
  const bundle = await build({ entryPoints: ['src/lib/reportimage.ts'], bundle: true, format: 'iife', globalName: 'R', platform: 'browser', write: false, logLevel: 'silent' });
  const js = bundle.outputFiles[0].text;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@500;700;800&display=block">
</head><body></body></html>`, { waitUntil: 'networkidle' });
    await page.addScriptTag({ content: js });
    const dataUrl = await page.evaluate(async rep => {
      await document.fonts.ready;
      const c = document.createElement('canvas');
      await window.R.renderReport(c, rep);
      return c.toDataURL('image/png');
    }, report);
    // check() is true when no face is declared at all, so require actually loaded faces of both families.
    const fontsOk = await page.evaluate(() => ['Archivo', 'JetBrains Mono'].every(fam => [...document.fonts].some(f => f.family.replace(/["']/g, '') === fam && f.status === 'loaded')));
    if (!fontsOk) throw new Error('Report fonts did not load; refusing to post a card in fallback fonts');
    return Buffer.from(dataUrl.split(',')[1], 'base64');
  } finally { await browser.close(); }
}

/** The week's top-8 matchup matrix (src/lib/matriximage.ts, compact + dark), or null when no event that week has every
 *  round's pairings and decklists. Rendered in headless Chromium like the report card, pulling MetaScout data there. */
async function renderMatrixCard(report, link) {
  const bundle = await build({
    stdin: { contents: "export { windowMatrix } from './src/lib/matrix'; export { renderMatrix, matrixAlt } from './src/lib/matriximage';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, format: 'iife', globalName: 'MX', platform: 'browser', write: false, logLevel: 'silent' });
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800;900&family=JetBrains+Mono:wght@500;700;800&display=block">
</head><body></body></html>`, { waitUntil: 'networkidle' });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const out = await page.evaluate(async ({ rep, link, label }) => {
      await document.fonts.ready;
      const m = await window.MX.windowMatrix(rep.format, rep.from, rep.to, 8, false);
      if (!m) return null;
      const day = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      const n = m.events.length, title = `${label} Weekly Matchups`;
      const c = document.createElement('canvas');
      await window.MX.renderMatrix(c, m, { theme: 'dark', compact: true, title, link,
        subtitle: `${day(rep.from)}–${day(rep.to)}  ·  ${n} event${n === 1 ? '' : 's'} with every round known  ·  ${m.decided.toLocaleString('en-US')} matches` });
      return { png: c.toDataURL('image/png'), alt: window.MX.matrixAlt(m, title), events: m.events.map(e => e.name) };
    }, { rep: report, link, label: LABEL[report.format] });
    if (!out) return null;
    const fontsOk = await page.evaluate(() => ['Archivo', 'JetBrains Mono'].every(fam => [...document.fonts].some(f => f.family.replace(/["']/g, '') === fam && f.status === 'loaded')));
    if (!fontsOk) throw new Error('Matrix fonts did not load; refusing to post a card in fallback fonts');
    return { png: Buffer.from(out.png.split(',')[1], 'base64'), alt: out.alt, events: out.events };
  } finally { await browser.close(); }
}

function altText(r) {
  const f = facts(r);
  return `${f.format} meta report card for ${r.from} to ${r.to} from the75. Top decks by share of the field: ${(r.top || []).slice(0, 8).map(a => `${a.name} ${pct(a.share)}`).join(', ')}.`.slice(0, 1000);
}

async function postToX(text, images, replyText) {
  const need = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'].filter(k => !process.env[k]);
  if (need.length) throw new Error(`Missing secrets: ${need.join(', ')}`);
  const { TwitterApi } = await import('twitter-api-v2');
  const client = new TwitterApi({ appKey: process.env.X_API_KEY, appSecret: process.env.X_API_SECRET, accessToken: process.env.X_ACCESS_TOKEN, accessSecret: process.env.X_ACCESS_SECRET });
  const mediaIds = [];
  for (const { png, alt } of images) {
    const mediaId = await client.v2.uploadMedia(png, { media_type: 'image/png' });
    try { await client.v2.createMediaMetadata(mediaId, { alt_text: { text: alt } }); } catch (e) { console.warn(`alt text not set: ${e.message}`); }
    mediaIds.push(mediaId);
  }
  const res = await client.v2.tweet({ text, media: { media_ids: mediaIds } });
  const id = res.data?.id;
  // The link goes in a reply so the main post gets the full text space (and link posts reportedly get less reach).
  let replyError = null;
  for (let attempt = 1; attempt <= 2 && id; attempt++) {
    try { await client.v2.reply(replyText, id); replyError = null; break; } catch (e) { replyError = e; }
  }
  return { id, replyError };
}

async function summary(md) {
  console.log(md);
  try { if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, md + '\n', { flag: 'a' }); } catch {}
}

/* Double-post guard: one GitHub issue, "X auto-post log", gets a comment per post; a week already logged is skipped. */
const LOG_TITLE = 'X auto-post log';
async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, { ...opts,
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' } });
  if (!res.ok) throw new Error(`GitHub ${path}: HTTP ${res.status}`);
  return res.json();
}
async function postLog() {
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPOSITORY) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required to guard against double posts');
  const open = await gh(`/issues?state=all&per_page=100&sort=created&direction=asc`);
  const issue = open.find(i => i.title === LOG_TITLE && !i.pull_request) || await gh('/issues', { method: 'POST', body: JSON.stringify({ title: LOG_TITLE,
    body: 'One comment per weekly X post (written by .github/workflows/x-autopost.yml). The poster skips any week already listed here.' }) });
  const comments = [];
  for (let page = 1; page <= 10; page++) { const c = await gh(`/issues/${issue.number}/comments?per_page=100&page=${page}`); comments.push(...c); if (c.length < 100) break; }
  return { has: key => comments.some(c => c.body.includes(`posted:${key}`)), add: body => gh(`/issues/${issue.number}/comments`, { method: 'POST', body: JSON.stringify({ body }) }) };
}

async function main() {
  const now = process.env.TODAY ? Date.parse(process.env.TODAY + 'T12:00:00Z') : Date.now();
  const today = ymd(now);
  const { rounds } = JSON.parse(await readFile(new URL('./rcq-seasons.json', import.meta.url), 'utf8'));
  const s = seasonFor(rounds, today);
  await mkdir(OUT, { recursive: true });
  await writeFile(`${OUT}/season.json`, JSON.stringify({ today, needsNextRound: s.needsNextRound, lastEnd: s.last?.end ?? null }));
  if (!s.round) throw new Error(`No RCQ round has started as of ${today}; add one to scripts/rcq-seasons.json`);
  const format = s.round.format, week = weekOf(now);

  const res = await fetch(`${SITE}/api/reports/${format}/${week}`, { headers: { 'User-Agent': 'the75-x-autopost' } });
  if (res.status === 404) throw new Error(`No ${format} report for the week of ${week} yet`);
  if (!res.ok) throw new Error(`Report fetch failed: HTTP ${res.status}`);
  const { report } = await res.json();

  const link = `${SITE}/reports/${format}/${week}`;
  const ai = await haikuCaption(report);
  const caption = ai || fallbackCaption(report);
  const text = `${caption}\n\n${POINTER}`;
  const replyText = `The full ${LABEL[format]} meta report, decklists and matchups included: ${link}`;
  const png = await renderCard(report);
  await writeFile(`${OUT}/card.png`, png);
  // Second image: the week's top-8 matchup matrix, when any event that week has every round known. Never blocks the post.
  let matrix = null;
  try { matrix = await renderMatrixCard(report, `the75.gg/reports/${format}/${week}`); }
  catch (e) { console.log(`::warning::Matchup matrix skipped: ${String(e.message).slice(0, 200)}`); }
  if (matrix) await writeFile(`${OUT}/matrix.png`, matrix.png);
  await writeFile(`${OUT}/tweet.txt`, `${text}\n\n--- reply ---\n${replyText}`);
  const alt = altText(report);

  let note = `**Format:** ${LABEL[format]} (${s.round.name}${s.inRound ? '' : ', between rounds'})  \n**Report:** ${link}  \n**Caption source:** ${ai ? 'Haiku' : 'template'}  \n**Matchup image:** ${matrix ? `yes (${matrix.events.length} events: ${matrix.events.join('; ')})` : 'no qualifying events'}\n\n> ${text.replace(/\n/g, '\n> ')}\n\nReply: ${replyText}`;
  if (DRY) { console.log(`::notice title=Dry-run tweet (${ai ? 'Haiku' : 'template'})::${text.replace(/\n/g, ' ⏎ ')} ⏎ REPLY: ${replyText}`); await summary(`### X post (dry run, not posted)\n${note}`); return; }
  const log = await postLog(), key = `${format}/${week}`;
  if (log.has(key)) { await summary(`### Skipped: already posted ${key}\n${note}`); return; }
  const images = [{ png, alt }, ...(matrix ? [{ png: matrix.png, alt: matrix.alt }] : [])];
  const { id, replyError } = await postToX(text, images, replyText);
  const url = `https://x.com/the75gg/status/${id}`;
  try { await log.add(`posted:${key} ${url}${replyError ? ' (link reply FAILED)' : ''}`); } catch (e) { console.log(`::warning::Posted but could not log it: ${e.message}`); }
  if (replyError) { console.log(`::error title=Link reply failed::Main post is up (${url}) but the link reply failed twice: ${String(replyError.message).slice(0, 200)} ${replyError.data ? JSON.stringify(replyError.data).slice(0, 300) : ''}. Reply with ${link} by hand.`); process.exitCode = 1; }
  await summary(`### Posted to X\n${note}\n\n${url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(async e => {
  // twitter-api-v2 puts X's reason in e.data (title/detail/errors); show it as a run error so it's visible without logs.
  const x = e?.data ? ` | X ${e.code ?? ''}: ${JSON.stringify(e.data).replace(/[\r\n]+/g, ' ').slice(0, 400)}` : '';
  console.log(`::error title=X post failed::${String(e?.message || e).replace(/[\r\n]+/g, ' ').slice(0, 300)}${x}`);
  await summary(`### X post failed\n${e?.message || e}${x}`);
  process.exit(1);
});
