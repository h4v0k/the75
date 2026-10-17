// Checks worker/locator.js against the real Wizards API from a GitHub runner (see .github/workflows/locator-probe.yml).
// Prints the schema bits it uses and a sample search, so the query can be fixed if Wizards changes it.
const store = new Map();
globalThis.caches = { default: { match: async r => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); } } };
const { schemaProbe, locatorApi } = await import('../worker/locator.js');
// On GitHub, also emit annotations (readable through the checks API when logs aren't).
const note = (label, obj) => { const t = JSON.stringify(obj); if (!process.env.GITHUB_ACTIONS) return; for (let i = 0, k = 0; i < t.length && k < 9; i += 3500, k++) console.log(`::warning title=${label} ${k}::${t.slice(i, i + 3500).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`); };
const where = process.argv[2] || '33602';
const s = await schemaProbe().catch(e => ({ error: String(e) }));
console.log('SCHEMA', JSON.stringify(s, null, 1));
note('schema-query', { errors: s.errors, error: s.error, query: s.query, input: s.input });
note('schema-event', (s.event || []).map(f => `${f.name}:${f.type?.name || f.type?.ofType?.name || f.type?.kind}`));
for (const types of ['rcq', 'sc']) {
  const r = await locatorApi(new URL(`https://x/api/locator/events?q=${encodeURIComponent(where)}&miles=100&types=${types}&days=180`));
  note(`search-${types}`, { status: r.status, ...(r.status === 200 ? { place: r.body.place, count: r.body.events.length, sample: r.body.events.slice(0, 2) } : r.body) });
  console.log('SEARCH', types, r.status, JSON.stringify(r.status === 200 ? { place: r.body.place, count: r.body.events.length, sample: r.body.events.slice(0, 3) } : r.body, null, 1));
}
const s2 = await schemaProbe().catch(() => null);
console.log('USING', JSON.stringify(s2?.using));
note('using', s2?.using);
