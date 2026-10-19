// Clicks through the site in a real browser against the local preview (tests/serve.mjs) and fails on page errors.
// Run: node tests/smoke.mjs [baseUrl]
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://localhost:8787';
const shots = process.env.SHOTS || '';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push(`console: ${m.text()}`); });
const step = async (name, fn) => { await fn(); if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); console.log('ok', name); };

await step('home', async () => { await page.goto(BASE); await page.getByText('The Magic deck builder').waitFor(); });
await step('signup', async () => {
  await page.goto(BASE + '/signup');
  await page.getByLabel(/email/i).first().fill('h@x.com');
  await page.getByLabel(/username/i).fill('havok');
  await page.getByLabel(/password/i).first().fill('longenough');
  await page.getByRole('button', { name: /sign up|create/i }).last().click();
  await page.waitForURL(u => !/signup/.test(u.pathname), { timeout: 10000 });
});
await step('new-deck', async () => {
  await page.getByRole('button', { name: /new deck/i }).first().click();
  await page.getByPlaceholder('e.g. Boros Energy').fill('Burn');
  await page.getByRole('dialog').getByText('Paste a list', { exact: true }).click();
  await page.locator('textarea').fill('Deck\n4 Lightning Bolt (2X2) 117\n4 Fable of the Mirror-Breaker\n4 Fire // Ice\n20 Island\n10 Relentless Rats\n\nSideboard\n2 Lightning Bolt *F*\n1 Mystery Card');
  await page.getByRole('button', { name: 'Create deck' }).click();
  await page.waitForURL(/\/decks\/[A-Za-z0-9]+/);
  await page.getByText('Lightning Bolt').first().waitFor();
});
await step('mana', async () => {
  // Mana: land count and color sources against the deck's own lands; no suggested land list.
  await page.getByRole('button', { name: 'Mana', exact: true }).click();
  const d = page.getByRole('dialog');
  await d.getByText('Color sources').waitFor({ timeout: 20000 });
  if (await d.getByText('Recommended lands').count()) throw new Error('mana panel still shows recommended lands');
  if (await d.getByRole('button', { name: 'Recommended' }).count()) throw new Error('mana panel still offers the recommended base');
  await page.keyboard.press('Escape');
});
await step('deck-legality', async () => {
  await page.getByText(/Too many copies/).waitFor();
  await page.getByText('Fire // Ice').first().click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'One more', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByText('Saved').waitFor({ timeout: 8000 });
});
await step('add-card', async () => {
  const box = page.getByLabel('Search cards').last();
  await page.getByRole('button', { name: /Modern only/ }).click();
  await box.fill('sb: 3 black lo');
  await page.locator('.picker-list [role=option] button').first().click();
  await page.getByText('Saved').waitFor({ timeout: 8000 });
});
await step('export', async () => {
  await page.getByRole('button', { name: /export/i }).click();
  const v = await page.getByLabel('Exported list').inputValue();
  if (!/Sideboard\n/.test(v) || !/Lightning Bolt \(2X2\) 117/.test(v)) throw new Error('bad export: ' + v);
  await page.keyboard.press('Escape');
});
await step('edit-as-text-unfoil', async () => {
  await page.getByRole('button', { name: /edit as text/i }).click();
  const box = page.getByLabel('Decklist');
  const v = await box.inputValue();
  if (!/\*F\*/.test(v)) throw new Error('foil missing from edit text: ' + v);
  await box.fill(v.replace(/ \*F\*/g, ''));
  await page.getByRole('button', { name: 'Replace deck' }).click();
  await page.getByText('Saved').waitFor({ timeout: 8000 });
  await page.getByRole('button', { name: /export/i }).click();
  const out = await page.getByLabel('Exported list').inputValue();
  if (/\*F\*/.test(await (async () => { await page.getByRole('radio', { name: 'With printings' }).click(); return page.getByLabel('Exported list').inputValue(); })())) throw new Error('foil not removed');
  await page.keyboard.press('Escape');
});
await step('foil-without-set', async () => {
  await page.getByRole('button', { name: /new deck/i }).first().click();
  await page.getByRole('dialog').getByText('Paste a list', { exact: true }).click();
  await page.locator('textarea').fill('4 Lightning Bolt *F*\n56 Island');
  await page.getByRole('button', { name: 'Create deck' }).click();
  await page.waitForURL(/\/decks\/[A-Za-z0-9]+/);
  await page.getByText('Foil').first().waitFor();
  await page.goBack();
});
await step('reload-keeps-deck', async () => {
  await page.reload();
  await page.getByText('Black Lotus').first().waitFor();
});
await step('cards', async () => {
  await page.goto(BASE + '/cards?q=t%3Ainstant');
  await page.locator('.card-cell').first().waitFor();
  await page.goto(BASE + '/cards?q=o%3A%22draw+a+card%22');
  await page.locator('.card-cell').first().waitFor();
});
await step('card-page', async () => {
  await page.goto(BASE + '/cards/4457ed35-7c10-48c8-9776-456485fdf070');
  await page.getByRole('heading', { name: 'Lightning Bolt' }).waitFor();
  await page.getByText('Printings').waitFor();
});
await step('formats', async () => { await page.goto(BASE + '/formats?format=vintage'); await page.getByText(/Restricted/).first().waitFor(); });
await step('browse', async () => { await page.goto(BASE + '/decks?complete=0'); await page.waitForTimeout(500); });
await step('my-decks', async () => { await page.goto(BASE + '/my/decks'); await page.getByText('Burn').first().waitFor(); });
await step('meta', async () => { await page.goto(BASE + '/meta'); await page.waitForTimeout(1500); });
await step('events', async () => { await page.goto(BASE + '/events'); await page.waitForTimeout(1500); });
await step('settings', async () => { await page.goto(BASE + '/settings'); await page.waitForTimeout(500); });
await step('profile', async () => { await page.goto(BASE + '/users/havok'); await page.waitForTimeout(800); });

await browser.close();
if (errors.length) { console.error('\nPAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
console.log('\nsmoke test passed');
