// Opens the Mana panel on public decks of a deployed site (preview or production) in a phone-sized browser and saves
// screenshots plus the panel text. Run by .github/workflows/mana-e2e.yml. Usage: node scripts/mana-e2e.mjs <base url>
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
const base = process.argv[2];
mkdirSync('e2e', { recursive: true });
const log = [];
const res = await fetch(`${base}/api/decks?per=60&sort=likes`);
log.push(`GET /api/decks -> ${res.status}`);
const decks = res.ok ? (await res.json()).decks || [] : [];
const pick = []; const seen = new Set();
for (const d of decks) { if (seen.has(d.format) && pick.length >= 3) continue; seen.add(d.format); pick.push(d); if (pick.length >= 6) break; }
log.push(`public decks: ${decks.length}; testing ${pick.map(d => `${d.id} ${d.format} "${d.name}"`).join(', ')}`);
const browser = await chromium.launch();
for (const [i, d] of pick.entries()) {
  for (const [label, vp] of [['phone', { width: 390, height: 844 }], ['bigtext', { width: 260, height: 563 }]]) {
    const page = await browser.newPage({ viewport: vp, deviceScaleFactor: label === 'bigtext' ? 3 : 2 });
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
    try {
      await page.goto(`${base}/decks/${d.id}`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.getByRole('button', { name: 'Mana', exact: true }).click({ timeout: 20000 });
      await page.waitForSelector('.mana-num, .mana .form-error', { timeout: 90000 });
      await page.waitForTimeout(500);
      await page.locator('.modal').screenshot({ path: `e2e/${i}-${label}.png` }).catch(() => page.screenshot({ path: `e2e/${i}-${label}.png`, fullPage: true }));
      if (label === 'phone') {
        const text = await page.locator('.modal').innerText();
        log.push(`\n### ${d.format} — ${d.name} (${d.id})\n${text.slice(0, 3000)}`);
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      if (wide) log.push(`  ${label}: page scrolls sideways`);
    } catch (e) { log.push(`  ${label} ${d.id}: FAILED ${e.message.split('\n')[0]}`); await page.screenshot({ path: `e2e/${i}-${label}-fail.png`, fullPage: true }).catch(() => {}); }
    if (errs.length) log.push(`  ${label} console errors: ${errs.slice(0, 5).join(' | ')}`);
    await page.close();
  }
}
await browser.close();
writeFileSync('e2e/report.txt', log.join('\n') + '\n');
console.log(log.slice(0, 3).join('\n'));
