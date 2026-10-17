// Event locator Worker code against a fake Wizards API. Run: node tests/locator.test.mjs
import assert from 'node:assert/strict';
const store = new Map();
globalThis.caches = { default: { match: async r => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } } };
const calls = [];
// The live API's fields (Oct 2026), minus a couple, so the self-healing path still gets exercised.
const known = new Set(['id', 'title', 'scheduledStartTime', 'timeZone', 'address', 'latitude', 'longitude', 'distance', 'tags', 'capacity', 'format', 'entryFee', 'organization']);
globalThis.fetch = async (url, opt = {}) => {
  url = String(url);
  if (url.includes('zippopotam')) return Response.json({ places: [{ 'place name': 'Tampa', 'state abbreviation': 'FL', latitude: '27.9477', longitude: '-82.4584' }] });
  if (url.includes('open-meteo')) return Response.json({ results: [{ name: 'Tampa', admin1: 'Florida', country_code: 'US', latitude: 27.95, longitude: -82.46, population: 400000 }, { name: 'Tampa', admin1: 'Kansas', country_code: 'US', latitude: 38.5, longitude: -97.1, population: 100 }] });
  if (url.includes('tabletop.wizards.com')) {
    const { query, variables } = JSON.parse(opt.body);
    calls.push({ query, variables });
    const sel = query.match(/events \{ (.*) \} pageInfo/)[1];
    const top = sel.replace(/\{[^}]*\}/g, '').split(/\s+/).filter(Boolean);
    // Like a real GraphQL server, report every unknown field at once.
    const bad = top.filter(f => !known.has(f));
    if (bad.length) return Response.json({ errors: bad.map(b => ({ message: `Cannot query field "${b}" on type "Event".` })) });
    if (/organization \{[^}]*\bphoneNumber\b/.test(sel)) return Response.json({ errors: [{ message: 'Cannot query field "phoneNumber" on type "Organization".' }] });
    if (/\$sort:/.test(query)) return Response.json({ errors: [{ message: 'Unknown type "EventSearchSortField".' }] });
    const tag = variables.tags[0];
    const ev = (id, days, lat, lng, name, format = null) => ({ id, title: name, format, scheduledStartTime: new Date(Date.now() + days * 86400000).toISOString().replace(/\.\d+Z$/, '.0000000Z'), timeZone: 'America/New_York', address: '1 Main St\nSuite 2\nTampa, FL 33602\nUnited States', latitude: lat, longitude: lng, distance: 1000, tags: [tag], capacity: 32, entryFee: { amount: 3000, currency: 'USD' }, organization: { id: 'o' + id, name: 'Store ' + id, website: 'https://store.example', postalAddress: '1 Main St' } });
    const events = tag === 'regional_championship_qualifier'
      ? [ev(1, 10, 28.05, -82.40, 'RCQ - Modern'), ev(2, 3, 27.77, -82.64, 'Pioneer RCQ'), ev(4, 4, 27.9, -82.5, 'RCQ Round 2 Sealed', 'Sealed_deck'), ev(9, 400, 28, -82.4, 'Far future')]
      : [ev(3, 5, 28.24, -82.33, 'Store Championship (Standard)')];
    return Response.json({ data: { searchEvents: { events, pageInfo: { page: 0, pageSize: 100, totalResults: events.length } } } });
  }
  throw new Error('unexpected fetch ' + url);
};
const { geocode, locatorApi } = await import('../worker/locator.js');
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

await t('geocode: ZIP, city with state, coordinates', async () => {
  assert.deepEqual(await geocode('33602'), { name: 'Tampa, FL 33602', lat: 27.9477, lng: -82.4584 });
  const c = await geocode('Tampa, FL'); assert.equal(c.name, 'Tampa, FL'); assert.equal(c.lat, 27.95);
  assert.deepEqual(await geocode('27.9,-82.4'), { name: 'Your location', lat: 27.9, lng: -82.4 });
});
await t('events: drops fields and inputs the API rejects, then returns normalized events soonest first', async () => {
  const r = await locatorApi(new URL('https://x/api/locator/events?q=33602&miles=50&types=rcq,sc&days=90'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const ev = r.body.events;
  assert.deepEqual(ev.map(e => e.id), ['2', '4', '3', '1']); // far-future event filtered out
  assert.equal(ev[0].format, 'Pioneer'); assert.equal(ev[1].format, 'Sealed'); assert.equal(ev[2].kind, 'sc'); assert.equal(ev[2].format, 'Standard');
  assert.equal(ev[0].address, '1 Main St, Suite 2, Tampa, FL 33602'); assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(ev[0].start));
  assert.equal(ev[3].store, 'Store 1'); assert.equal(ev[3].url, 'https://locator.wizards.com/event/1');
  assert.ok(ev.every(e => e.miles < 51)); assert.deepEqual(ev[0].fee, { amount: 30, currency: 'USD' }); // cents → dollars
  const last = calls.at(-1);
  assert.equal(last.variables.maxMeters, Math.round(50 * 1609.344));
  assert.ok(!/\$sort:/.test(last.query) && !/\bdescription\b/.test(last.query) && /\btitle\b/.test(last.query));
});
await t('events: bad input is a clear error', async () => {
  const r = await locatorApi(new URL('https://x/api/locator/events?q=&types=rcq'));
  assert.equal(r.status, 400);
  const r2 = await locatorApi(new URL('https://x/api/locator/events?q=33602&types=nope'));
  assert.equal(r2.status, 400);
});
console.log(`\n${n} locator checks passed`);
