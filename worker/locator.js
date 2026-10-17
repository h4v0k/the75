// Toolbox → Event locator: RCQs and Store Championships near a ZIP code or place, from the Wizards Store & Event
// Locator's public GraphQL API (the same data locator.wizards.com shows). That API is undocumented, so the query
// asks for the fields it wants and drops any the API says don't exist, then remembers what worked.
// Places are geocoded with Zippopotam (US ZIP codes), Open-Meteo (place names) and OpenStreetMap Nominatim as
// a last resort. Results are cached at the edge for a few minutes.

const GQL = 'https://api.tabletop.wizards.com/silverbeak-griffin-service/graphql';
const UA = 'the75.gg event locator (+https://the75.gg)';
const MILE = 1609.344;

export const KINDS = {
  rcq: { label: 'RCQ', tags: ['regional_championship_qualifier'] },
  sc: { label: 'Store Championship', tags: ['store_championship'] },
};

class LocatorError extends Error { constructor(status, message) { super(message); this.status = status; } }

async function cached(key, ttl, make) {
  const cache = caches.default;
  const req = new Request(`https://cache.the75.internal/${key}`);
  const hit = await cache.match(req);
  if (hit) return hit.json();
  const val = await make();
  if (val !== undefined) await cache.put(req, new Response(JSON.stringify(val), { headers: { 'Cache-Control': `public, max-age=${ttl}`, 'Content-Type': 'application/json' } }));
  return val;
}

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  try { return await r.json(); } catch { return null; }
}

const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' };

/** "33602", "Tampa, FL", "Wesley Chapel FL", or "27.95,-82.46" → { name, lat, lng }. */
export async function geocode(q) {
  q = q.trim().replace(/\s+/g, ' ');
  if (!q || q.length > 100) throw new LocatorError(400, 'Enter a ZIP code or a city.');
  const ll = q.match(/^(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (ll && Math.abs(+ll[1]) <= 90 && Math.abs(+ll[2]) <= 180) return { name: 'Your location', lat: +ll[1], lng: +ll[2] };
  return cached(`geo/${encodeURIComponent(q.toLowerCase())}`, 30 * 86400, async () => {
    const zip = q.match(/^(\d{5})(?:-\d{4})?$/);
    if (zip) {
      const j = await getJson(`https://api.zippopotam.us/us/${zip[1]}`);
      const p = j?.places?.[0];
      if (p) return { name: `${p['place name']}, ${p['state abbreviation']} ${zip[1]}`, lat: +p.latitude, lng: +p.longitude };
    }
    // City, optionally followed by a state ("Tampa, FL" / "Tampa Florida").
    const m = q.match(/^(.+?)[,\s]+([A-Za-z]{2}|[A-Za-z ]{4,})$/);
    const tries = m ? [[m[1], m[2]], [q, '']] : [[q, '']];
    for (const [city, st] of tries) {
      const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=10&language=en&format=json`);
      const want = st ? (STATES[st.toUpperCase()] || st).toLowerCase() : '';
      const hits = (j?.results || []).filter(r => !want || (r.admin1 || '').toLowerCase() === want || (r.country_code || '').toLowerCase() === want);
      const r = hits.sort((a, b) => (b.country_code === 'US') - (a.country_code === 'US') || (b.population || 0) - (a.population || 0))[0];
      if (r) return { name: [r.name, r.admin1 && r.country_code === 'US' ? Object.keys(STATES).find(k => STATES[k] === r.admin1) || r.admin1 : r.admin1 || r.country].filter(Boolean).join(', '), lat: r.latitude, lng: r.longitude };
    }
    const j = await getJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
    if (j?.[0]) return { name: String(j[0].display_name).split(',').slice(0, 3).join(',').trim(), lat: +j[0].lat, lng: +j[0].lon };
    return undefined;
  }).then(r => { if (!r) throw new LocatorError(404, `Couldn't find "${q}". Try a ZIP code.`); return r; });
}

async function gql(query, variables) {
  const r = await fetch(GQL, {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA, Origin: 'https://locator.wizards.com', Referer: 'https://locator.wizards.com/' },
    body: JSON.stringify({ query, variables }),
  });
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { throw new LocatorError(502, `Wizards' event search answered ${r.status}.`); }
  return j;
}

// Fields we'd like on each event; any the API rejects are dropped (and remembered for this isolate).
// Confirmed against the live API (Oct 2026). Kept self-healing in case Wizards renames something.
const WANT = ['id', 'title', 'description', 'scheduledStartTime', 'timeZone', 'address', 'latitude', 'longitude', 'distance', 'tags', 'capacity',
  'isOnline', 'format', 'phoneNumber', 'emailAddress', 'entryFee { amount currency }', 'organization { id name website phoneNumber postalAddress }'];
let fields = null;   // what survived
let inputs = null;   // optional search inputs that survived
const OPTIONAL_INPUTS = ['startDate', 'endDate', 'sort', 'sortDirection', 'page', 'pageSize'];

function buildQuery(fs, ins) {
  const vars = ['$latitude: Float!', '$longitude: Float!', '$maxMeters: Int!', '$tags: [String!]!'];
  const args = ['latitude: $latitude', 'longitude: $longitude', 'maxMeters: $maxMeters', 'tags: $tags'];
  const types = { startDate: 'DateTime', endDate: 'DateTime', sort: 'EventSearchSortField', sortDirection: 'EventSearchSortDirection', page: 'Int', pageSize: 'Int' };
  for (const k of ins) { vars.push(`$${k}: ${types[k]}`); args.push(`${k}: $${k}`); }
  return `query searchEvents(${vars.join(', ')}) { searchEvents(query: {${args.join(', ')}}) { events { ${fs.join(' ')} } pageInfo { page pageSize totalResults } } }`;
}

/** Runs searchEvents, removing fields/inputs the schema rejects (up to a few rounds). */
async function searchEvents(vars) {
  let fs = fields || [...WANT], ins = inputs || [...OPTIONAL_INPUTS];
  for (let round = 0; round < 30; round++) {
    const v = { ...vars }; for (const k of OPTIONAL_INPUTS) if (!ins.includes(k)) delete v[k];
    const j = await gql(buildQuery(fs, ins), v);
    if (!j.errors?.length) { fields = fs; inputs = ins; return j.data?.searchEvents; }
    let changed = false;
    for (const e of j.errors) {
      const msg = String(e.message || '');
      const f = msg.match(/Cannot query field "(\w+)" on type "(\w+)"/);
      if (f) {
        const before = fs.join('|');
        if (fs.some(x => x.split(' ')[0] === f[1])) fs = fs.filter(x => x.split(' ')[0] !== f[1]);
        // A field inside a nested selection (organization { … }): drop it there, and the selection if it empties.
        else fs = fs.map(x => x.includes('{') ? x.replace(new RegExp(`(\\{[^}]*?)\\s${f[1]}\\b`), '$1') : x).filter(x => !/\{\s*\}/.test(x));
        if (fs.join('|') !== before) changed = true;
        continue;
      }
      const sub = msg.match(/Field "(\w+)" of type "[^"]+" must have a selection of subfields/);
      if (sub) { fs = fs.filter(x => x !== sub[1]).concat(`${sub[1]} { __typename }`); changed = true; continue; }
      const scalar = msg.match(/Field "(\w+)" must not have a selection since type/);
      if (scalar) { fs = fs.map(x => x.split(' ')[0] === scalar[1] ? scalar[1] : x); changed = true; continue; }
      const inp = msg.match(/Field "(\w+)" is not defined by type "\w+"/) || msg.match(/Unknown type "(\w+)"/) || msg.match(/Variable "\$(\w+)"/);
      if (inp) {
        const name = inp[1];
        const k = OPTIONAL_INPUTS.find(k => k === name || (name === 'EventSearchSortField' && k === 'sort') || (name === 'EventSearchSortDirection' && k === 'sortDirection'));
        if (k && ins.includes(k)) { ins = ins.filter(x => x !== k); changed = true; continue; }
      }
    }
    if (!changed) throw new LocatorError(502, `Wizards' event search rejected the request: ${j.errors.map(e => e.message).join(' | ').slice(0, 400)}`);
  }
  throw new LocatorError(502, 'Wizards\' event search kept rejecting the request.');
}

const pick = (o, ...ks) => { for (const k of ks) if (o?.[k] != null && o[k] !== '') return o[k]; return null; };
const FORMAT_RE = /\b(standard|pioneer|modern|legacy|vintage|pauper|premodern|sealed|draft|limited|commander|explorer|timeless|alchemy)\b/i;
const FORMAT_NAMES = { sealed_deck: 'Sealed', sealed: 'Sealed', booster_draft: 'Draft', draft: 'Draft', limited: 'Limited' };
function prettyFormat(f) {
  const k = f.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!k) return '';
  if (FORMAT_NAMES[k]) return FORMAT_NAMES[k];
  return k.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}
const haversine = (a, b, c, d) => {
  const R = 3958.8, r = x => x * Math.PI / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

function normalize(e, kind, place) {
  const lat = +pick(e, 'latitude'), lng = +pick(e, 'longitude');
  const name = String(pick(e, 'name', 'title') || KINDS[kind].label);
  const desc = String(pick(e, 'description') || '');
  const org = e.organization || e.store || {};
  const fmt = prettyFormat(String(pick(e, 'format') || '') || (name.match(FORMAT_RE) || desc.match(FORMAT_RE) || [])[0] || '');
  // The API gives fees in cents.
  const fee = e.entryFee && e.entryFee.amount != null ? { amount: +e.entryFee.amount / 100, currency: e.entryFee.currency || 'USD' } : null;
  const startRaw = pick(e, 'scheduledStartTime', 'startDatetime', 'startDate', 'startTime');
  // "2026-10-17T15:00:00.0000000Z": trim to milliseconds so every browser parses it.
  const start = startRaw ? (() => { const d = new Date(String(startRaw).replace(/(\.\d{3})\d+/, '$1')); return isNaN(d) ? String(startRaw) : d.toISOString(); })() : null;
  const addr = String(pick(e, 'address') || pick(org, 'postalAddress') || '').split(/\s*\n\s*/).filter(x => x && !/^united states$/i.test(x)).join(', ').replace(/,\s*United States$/i, '');
  return {
    id: String(e.id), kind, name,
    start,
    tz: pick(e, 'timeZone', 'timezone'),
    store: pick(org, 'name') || '',
    storeSite: pick(org, 'website') || '',
    phone: pick(e, 'phoneNumber') || pick(org, 'phoneNumber') || '',
    address: addr,
    lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null,
    miles: Number.isFinite(lat) && Number.isFinite(lng) ? Math.round(haversine(place.lat, place.lng, lat, lng) * 10) / 10 : (e.distance != null ? Math.round(e.distance / MILE * 10) / 10 : null),
    format: fmt,
    fee, capacity: pick(e, 'capacity'),
    online: !!e.isOnline,
    url: `https://locator.wizards.com/event/${encodeURIComponent(e.id)}`,
  };
}

/** Events of the given kinds within `miles` of `place`, starting from now through `days` ahead. */
export async function nearbyEvents(place, miles, kinds, days) {
  const now = new Date(), end = new Date(now.getTime() + days * 86400000);
  const key = `ev/${place.lat.toFixed(2)},${place.lng.toFixed(2)}/${miles}/${kinds.join('+')}/${days}/${now.toISOString().slice(0, 13)}`;
  return cached(key, 600, async () => {
    const out = [];
    for (const kind of kinds) {
      for (const tag of KINDS[kind].tags) {
        for (let page = 0; page < 5; page++) {
          const res = await searchEvents({
            latitude: place.lat, longitude: place.lng, maxMeters: Math.round(miles * MILE), tags: [tag],
            startDate: now.toISOString(), endDate: end.toISOString(), sort: 'date', sortDirection: 'Asc', page, pageSize: 100,
          });
          const evs = res?.events || [];
          for (const e of evs) out.push(normalize(e, kind, place));
          const info = res?.pageInfo;
          if (!evs.length || !info || (page + 1) * (info.pageSize || 100) >= (info.totalResults || 0)) break;
        }
      }
    }
    // De-dupe, keep upcoming and in range (in case the API ignored a filter), soonest first.
    const seen = new Set();
    const t0 = now.getTime() - 6 * 3600000;
    return out.filter(e => !seen.has(e.id) && seen.add(e.id))
      .filter(e => !e.start || (Date.parse(e.start) >= t0 && Date.parse(e.start) <= end.getTime()))
      .filter(e => e.miles == null || e.miles <= miles + 1)
      .sort((a, b) => String(a.start).localeCompare(String(b.start)) || (a.miles ?? 0) - (b.miles ?? 0));
  });
}

/** What the self-healing query settled on (for the probe workflow). */
export const usingFields = () => ({ fields, inputs });

export async function locatorApi(url) {
  try {
    const q = url.searchParams.get('q') || '';
    const miles = [25, 50, 100, 150, 250].includes(+url.searchParams.get('miles')) ? +url.searchParams.get('miles') : 50;
    const days = Math.min(180, Math.max(7, +url.searchParams.get('days') || 90));
    const kinds = (url.searchParams.get('types') || 'rcq,sc').split(',').filter(k => k in KINDS);
    if (!kinds.length) throw new LocatorError(400, 'Pick at least one event type.');
    const place = await geocode(q);
    const events = await nearbyEvents(place, miles, kinds, days);
    return { status: 200, body: { place, miles, days, events } };
  } catch (e) {
    if (e instanceof LocatorError) return { status: e.status, body: { error: e.message } };
    console.error(e);
    return { status: 502, body: { error: 'Wizards\' event search is not answering right now. Try again in a minute.' } };
  }
}
