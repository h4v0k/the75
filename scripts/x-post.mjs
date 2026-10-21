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
const LABEL = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', pauper: 'Pauper', premodern: 'Premodern' };
const DRY = /^(1|true|yes)$/i.test(process.env.DRY_RUN || '');
const OUT = process.env.OUT_DIR || 'x-post-out';
const WARN_DAYS = 21; // open the "add the next round" issue this long before the last known round ends
const pct = x => `${(x * 100).toFixed(1)}%`;
const ymd = t => new Date(t).toISOString().slice(0, 10);
// X counts emoji and CJK double; budget conservatively. Captions stay within 240 (+ 2 newlines + 23 for the link = 265 of 280).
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

/** Plain facts from the report for the caption prompt and the fallback. */
function facts(r) {
  const F = LABEL[r.format];
  const lead = r.top?.[0];
  const big = (r.events || []).find(e => e.winner);
  return {
    format: F, dates: `${r.from} to ${r.to}`, decks: r.decks, events: r.events_count,
    top5: (r.top || []).slice(0, 5).map(a => `${a.name} ${pct(a.share)}`),
    leader: lead ? `${lead.name} at ${pct(lead.share)} of decks` : null,
    biggestRiser: r.risers?.[0] ? `${r.risers[0].name}, up ${(r.risers[0].delta * 100).toFixed(1)} points to ${pct(r.risers[0].share)}` : null,
    biggestFaller: r.fallers?.[0] ? `${r.fallers[0].name}, down ${Math.abs(r.fallers[0].delta * 100).toFixed(1)} points` : null,
    newArchetype: r.newArchetypes?.[0] ? `${r.newArchetypes[0].name} (${r.newArchetypes[0].count} decks, best finish ${r.newArchetypes[0].bestFinish})` : null,
    spicyCard: r.spicy?.[0] ? `${r.spicy[0].card} in ${r.spicy[0].archName} (${r.spicy[0].player}, finished ${r.spicy[0].finish} at ${r.spicy[0].event})` : null,
    biggestEvent: big ? `${big.name} (${big.players} players), won by ${big.winner.player} on ${big.winner.archName}` : null,
  };
}

function fallbackCaption(r) {
  const f = facts(r);
  const parts = [`This week in ${f.format}: ${f.leader || 'the meta shifted'}.`];
  if (f.biggestRiser) parts.push(`Climbing: ${f.biggestRiser}.`);
  if (f.biggestEvent) parts.push(`${f.biggestEvent}.`);
  let t = parts.join(' ');
  while (xWeight(t) > 240 && parts.length > 1) { parts.pop(); t = parts.join(' '); }
  while (xWeight(t) > 240) t = [...t].slice(0, -2).join('') + '…';
  return t;
}

/** Cleans a model caption; returns null if unusable. X counts a link as 23 characters; we keep the text to 240. */
export function cleanCaption(s) {
  if (!s) return null;
  let t = String(s).trim().replace(/^["“']+|["”']+$/g, '').replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if ((t.match(/#\w+/g) || []).length > 2) t = t.replace(/#\w+/g, m => m.slice(1)); // hashtag spam: drop the #s
  if (/@\w/.test(t)) return null; // never tag accounts (player names come from public results)
  if (t.length < 20 || xWeight(t) > 240) return null;
  return t;
}

async function haikuCaption(r) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { console.log('::warning::ANTHROPIC_API_KEY is not set for this run'); return null; }
  const prompt = `Write one tweet for @the75gg, a Magic: The Gathering deck site, promoting this week's ${LABEL[r.format]} meta report (it's the current RCQ season format, so competitive players care).

Facts (use ONLY these; never invent numbers, decks, players or events):
${JSON.stringify(facts(r), null, 2)}

Rules:
- Lead with the single most interesting angle: a big riser, a new archetype, a spicy card or a notable win beats "X is the most played deck".
- Punchy and confident, written for competitive players. Sound like a person, not a press release.
- At most 220 characters. No links (one is added after). At most one hashtag (e.g. #MTG${LABEL[r.format]}), and none is fine. At most one emoji.
- Output only the tweet text.`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: HAIKU, max_tokens: 1024, messages: [{ role: 'user', content: prompt }] }),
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

function altText(r) {
  const f = facts(r);
  return `${f.format} meta report card for ${r.from} to ${r.to} from the75: top decks ${f.top5.join(', ')}.${f.biggestRiser ? ` Biggest riser: ${f.biggestRiser}.` : ''}`.slice(0, 1000);
}

async function postToX(text, png, alt) {
  const need = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'].filter(k => !process.env[k]);
  if (need.length) throw new Error(`Missing secrets: ${need.join(', ')}`);
  const { TwitterApi } = await import('twitter-api-v2');
  const client = new TwitterApi({ appKey: process.env.X_API_KEY, appSecret: process.env.X_API_SECRET, accessToken: process.env.X_ACCESS_TOKEN, accessSecret: process.env.X_ACCESS_SECRET });
  const mediaId = await client.v2.uploadMedia(png, { media_type: 'image/png' });
  try { await client.v2.createMediaMetadata(mediaId, { alt_text: { text: alt } }); } catch (e) { console.warn(`alt text not set: ${e.message}`); }
  const res = await client.v2.tweet({ text, media: { media_ids: [mediaId] } });
  return res.data?.id;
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
  const text = `${caption}\n\n${link}`;
  const png = await renderCard(report);
  await writeFile(`${OUT}/card.png`, png);
  await writeFile(`${OUT}/tweet.txt`, text);
  const alt = altText(report);

  let note = `**Format:** ${LABEL[format]} (${s.round.name}${s.inRound ? '' : ', between rounds'})  \n**Report:** ${link}  \n**Caption source:** ${ai ? 'Haiku' : 'template'}\n\n> ${text.replace(/\n/g, '\n> ')}`;
  if (DRY) { console.log(`::notice title=Dry-run tweet (${ai ? 'Haiku' : 'template'})::${text.replace(/\n/g, ' ⏎ ')}`); await summary(`### X post (dry run, not posted)\n${note}`); return; }
  const log = await postLog(), key = `${format}/${week}`;
  if (log.has(key)) { await summary(`### Skipped: already posted ${key}\n${note}`); return; }
  const id = await postToX(text, png, alt);
  const url = `https://x.com/the75gg/status/${id}`;
  try { await log.add(`posted:${key} ${url}`); } catch (e) { console.log(`::warning::Posted but could not log it: ${e.message}`); }
  await summary(`### Posted to X\n${note}\n\n${url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(async e => { await summary(`### X post failed\n${e.message}`); process.exit(1); });
