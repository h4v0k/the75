// End-to-end check of the deck page's Mana panel, entirely off production: builds the site with the day's card data,
// runs it locally (tests/serve.mjs, in-memory database), creates decks from recent MetaScout top-8 lists, opens the
// panel in a phone-sized browser and saves screenshots plus the panel text to e2e/. Run by .github/workflows/mana-e2e.yml.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

const BASE = 'http://localhost:8787';
mkdirSync('e2e', { recursive: true });
const log = [];
const server = spawn('node', ['--experimental-sqlite', '--no-warnings', 'tests/serve.mjs'], { stdio: 'inherit' });
await new Promise(r => setTimeout(r, 2500));

// Card names → ids from the built card data.
const cards = JSON.parse(readFileSync('data-build/core.json', 'utf8'));
const byName = new Map();
for (const c of cards) { byName.set(c.n.toLowerCase(), c); const f = c.n.split(' // ')[0].toLowerCase(); if (!byName.has(f)) byName.set(f, c); }

// A signed-in session (cookie jar of one).
let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Origin: BASE, Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) cookie = sc.map(c => c.split(';')[0]).join('; ');
  return { status: r.status, data: await r.json().catch(() => null) };
};
const su = await api('POST', '/api/auth/signup', { email: 'e2e@example.com', username: 'e2etester', password: 'e2e-password-123' });
log.push(`signup ${su.status}`);

// Recent top-8 lists from MetaScout.
const KEY = readFileSync('src/lib/metascout.ts', 'utf8').match(/const KEY = '([^']+)'/)[1];
const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
const want = (process.env.E2E_QUICK ? [['modern', 1]] : [['modern', 3], ['pioneer', 2], ['standard', 2], ['legacy', 1], ['pauper', 1]]);
const created = [];
for (const [format, n] of want) {
  const r = await fetch(`https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/decks?format=eq.${format}&date=gte.${since}&finish=eq.1&select=id,deck_name,main,side&order=date.desc&limit=12`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  const lists = r.ok ? await r.json() : [];
  let made = 0;
  for (const l of lists) {
    if (made >= n) break;
    const entries = []; let miss = 0;
    for (const [name, q] of Object.entries(l.main)) { const c = byName.get(name.toLowerCase()); if (!c) { miss++; continue; } entries.push({ o: c.i, p: c.d, q, b: 'main', n: c.n }); }
    if (miss) continue;
    const d = await api('POST', '/api/decks', { name: l.deck_name || `${format} deck`, format, is_public: true, cards: entries });
    if (d.status === 200) { created.push({ id: d.data.id || d.data.deck?.id, name: l.deck_name, format }); made++; }
    else log.push(`create ${format} failed ${d.status} ${JSON.stringify(d.data).slice(0, 200)}`);
  }
}
// A brew: a top list with its lands stripped down to basics, to see the optimizer fix it.
log.push(`decks created: ${created.map(d => `${d.format} ${d.name}`).join(', ')}`);

const browser = await chromium.launch();
const innerWidthOf = vp => vp.width;
for (const [i, d] of created.entries()) {
  for (const [label, vp, scale] of [['phone', { width: 390, height: 844 }, 2], ['bigtext', { width: 260, height: 563 }, 3]]) {
    const page = await browser.newPage({ viewport: vp, deviceScaleFactor: scale });
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
    try {
      await page.goto(`${BASE}/decks/${d.id}`, { waitUntil: 'networkidle', timeout: 60000 });
      const btn = page.getByRole('button', { name: 'Mana', exact: true });
      await btn.scrollIntoViewIfNeeded(); await btn.click({ timeout: 20000 });
      await page.waitForSelector('.mana-num, .mana .form-error, .mana .muted', { timeout: 120000 });
      await page.waitForSelector('.mana-num', { timeout: 120000 }).catch(() => {});
      await page.waitForTimeout(600);
      // Cast odds fill in from a web worker; on the phone run, wait for them (up to 5 minutes) and time it.
      if (label === 'phone') {
        const t0 = Date.now();
        await page.waitForFunction(() => !document.querySelector('.modal')?.textContent?.includes('Working it out'), null, { timeout: 300000, polling: 1000 }).catch(() => log.push('  cast odds still working after 5 minutes'));
        log.push(`  cast odds took ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      }
      const modal = page.locator('.modal');
      await modal.screenshot({ path: `e2e/${i}-${d.format}-${label}.png` }).catch(async () => page.screenshot({ path: `e2e/${i}-${d.format}-${label}.png`, fullPage: true }));
      if (label === 'phone') log.push(`\n### ${d.format} — ${d.name}\n${(await modal.innerText()).slice(0, 7000)}`);
      const sideways = await page.evaluate(() => [...document.querySelectorAll('.modal *')].filter(e => e.getBoundingClientRect().right > innerWidth + 2 && !e.closest('.mana-table-wrap'))
        .slice(0, 6).map(e => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')} w=${Math.round(e.getBoundingClientRect().width)} r=${Math.round(e.getBoundingClientRect().right)}`));
      if (sideways.length) log.push(`  ${label}: runs off the screen (${innerWidthOf(vp)}): ${sideways.join(' | ')}`);
    } catch (e) { log.push(`  ${label} ${d.name}: FAILED ${e.message.split('\n')[0]}`); await page.screenshot({ path: `e2e/${i}-${label}-fail.png`, fullPage: true }).catch(() => {}); }
    if (errs.length) log.push(`  ${label} console errors: ${errs.slice(0, 5).join(' | ')}`);
    await page.close();
  }
}
// New deck tools on the first deck, phone size: sideboard guide editor, match log, proxies, draw odds.
if (created.length) {
  // Signed in as the deck's owner (the API session cookie), so the owner-only tools show.
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const [cn, cv] = cookie.split('=');
  await ctx2.addCookies([{ name: cn, value: cookie.slice(cn.length + 1), url: BASE }]);
  const page = await ctx2.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const shot = async (name) => { await page.waitForTimeout(800); await page.screenshot({ path: `e2e/tools-${name}.png`, fullPage: true }); };
  try {
    await page.goto(`${BASE}/decks/${created[0].id}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.getByRole('button', { name: 'Sideboard guide', exact: true }).click();
    await page.getByRole('button', { name: 'Make a sideboard guide' }).click();
    await page.waitForSelector('.sbg-arch', { timeout: 30000 }).catch(() => log.push('  tools: no archetype list'));
    const boxes = page.locator('.sbg-arch input'); if (await boxes.count()) { await boxes.nth(0).check(); await boxes.nth(1).check(); }
    const sel = page.locator('.sbg-row-edit select').first(); if (await sel.count()) await sel.selectOption({ index: 1 });
    const out = page.locator('.sbg-row-edit select').nth(1); if (await out.count()) await out.selectOption({ index: 1 });
    await shot('guide-edit');
    await page.getByRole('button', { name: 'Save guide' }).click();
    await shot('guide-view');
    await page.getByRole('button', { name: 'Match log', exact: true }).click();
    await page.getByPlaceholder('e.g. Boros Energy').fill('Boros Energy');
    await page.getByRole('button', { name: 'On the play' }).click();
    await page.getByRole('button', { name: 'More Won' }).click(); await page.getByRole('button', { name: 'More Won' }).click(); await page.getByRole('button', { name: 'More Lost' }).click();
    await page.getByRole('button', { name: 'Log match' }).click();
    await shot('matchlog');
    await page.getByRole('button', { name: 'Deck', exact: false }).first().click();
    await page.locator('.deck-actions button[title="More"]').click();
    await page.getByRole('menuitem', { name: 'Print proxies' }).click();
    await shot('proxies');
    log.push(`  tools: ok${errs.length ? ` (console errors: ${errs.slice(0, 3).join(' | ')})` : ''}`);
  } catch (e) { log.push(`  tools: FAILED ${e.message.split('\n')[0]}`); await page.screenshot({ path: 'e2e/tools-fail.png', fullPage: true }).catch(() => {}); }
  await page.close();
}
await browser.close();
server.kill();
writeFileSync('e2e/report.txt', log.join('\n') + '\n');
console.log(log.slice(0, 4).join('\n'));
process.exit(0);
