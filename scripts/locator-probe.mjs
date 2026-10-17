// Checks worker/locator.js against the real Wizards API from a GitHub runner (see .github/workflows/locator-probe.yml).
// Prints the schema bits it uses and a sample search, so the query can be fixed if Wizards changes it.
const store = new Map();
globalThis.caches = { default: { match: async r => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } } };
const { schemaProbe, locatorApi } = await import('../worker/locator.js');
const where = process.argv[2] || '33602';
const s = await schemaProbe().catch(e => ({ error: String(e) }));
console.log('SCHEMA', JSON.stringify(s, null, 1));
for (const types of ['rcq', 'sc']) {
  const r = await locatorApi(new URL(`https://x/api/locator/events?q=${encodeURIComponent(where)}&miles=100&types=${types}&days=180`));
  console.log('SEARCH', types, r.status, JSON.stringify(r.status === 200 ? { place: r.body.place, count: r.body.events.length, sample: r.body.events.slice(0, 3) } : r.body, null, 1));
}
const s2 = await schemaProbe().catch(() => null);
console.log('USING', JSON.stringify(s2?.using));
