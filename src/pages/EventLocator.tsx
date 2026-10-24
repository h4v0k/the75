// Toolbox → Event locator: RCQs and Store Championships near a ZIP code, city or the phone's location.
// Data comes from Wizards' Store & Event Locator through /api/locator/events (worker/locator.js).
import { useEffect, useMemo, useState } from 'react';
import { Icon, Spinner } from '../components/ui';
import { setQuery, useRoute } from '../router';
import * as api from '../lib/api';
import type { LocatorEvent } from '../lib/api';

const KEY = 'the75.locator';
const RANGES = [25, 50, 100];
const KIND_LABEL = { rcq: 'RCQ', sc: 'Store Championship' } as const;
const saved = (): { q?: string } => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = (v: object) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ } };

function when(e: LocatorEvent) {
  if (!e.start) return { day: 'Date TBA', time: '' };
  const d = new Date(e.start);
  const opt = e.tz ? { timeZone: e.tz } : {};
  try {
    return {
      day: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...opt }),
      time: d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...opt, ...(e.tz ? { timeZoneName: 'short' } : {}) }),
      key: d.toLocaleDateString('en-CA', opt),
    };
  } catch { return { day: d.toDateString(), time: d.toLocaleTimeString() }; }
}

/** An .ics file for one event, so it can go straight into the phone's calendar. */
function icsHref(e: LocatorEvent) {
  if (!e.start) return '';
  const s = new Date(e.start), end = new Date(s.getTime() + 8 * 3600000);
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (t: string) => t.replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//the75.gg//Event locator//EN', 'BEGIN:VEVENT', `UID:${e.id}@the75.gg`, `DTSTAMP:${f(new Date())}`,
    `DTSTART:${f(s)}`, `DTEND:${f(end)}`, `SUMMARY:${esc(`${KIND_LABEL[e.kind]}: ${e.name}`)}`, `LOCATION:${esc([e.store, e.address].filter(Boolean).join(', '))}`,
    `DESCRIPTION:${esc(e.url)}`, `URL:${e.url}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(body);
}

export function EventLocatorPage() {
  const { query } = useRoute();
  const [q, setQ] = useState(() => query.get('q') || saved().q || '');
  const miles = RANGES.includes(+(query.get('miles') || '')) ? +query.get('miles')! : 50;
  const types = (query.get('types') || 'rcq,sc').split(',').filter(t => t === 'rcq' || t === 'sc');
  const days = [30, 60, 90, 180].includes(+(query.get('days') || '')) ? +query.get('days')! : 90;
  const searched = query.get('q') || '';
  const [data, setData] = useState<Awaited<ReturnType<typeof api.locatorEvents>> | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [fmt, setFmt] = useState('');

  useEffect(() => { document.title = 'Event locator · the75'; }, []);
  useEffect(() => {
    if (!searched || !types.length) { setData(null); return; }
    let live = true;
    setBusy(true); setErr('');
    api.locatorEvents(searched, miles, types, days)
      .then(d => { if (live) { setData(d); setFmt(''); } })
      .catch(e => { if (live) { setErr(e.message); setData(null); } })
      .finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [searched, miles, types.join(','), days]);

  const go = (where = q) => { const v = where.trim(); if (!v || (v === 'My location' && searched)) return; if (!/^-?\d/.test(v) || /^\d{5}/.test(v)) save({ q: v }); setQuery({ q: v }); };
  const useMyLocation = () => {
    if (!navigator.geolocation) { setErr('This browser can’t share your location. Enter a ZIP code instead.'); return; }
    setLocating(true); setErr('');
    navigator.geolocation.getCurrentPosition(
      p => { setLocating(false); const v = `${p.coords.latitude.toFixed(3)},${p.coords.longitude.toFixed(3)}`; setQ('My location'); go(v); },
      () => { setLocating(false); setErr('Location is off for this site. Enter a ZIP code instead.'); },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  };
  const toggle = (t: 'rcq' | 'sc') => { const next = types.includes(t) ? types.filter(x => x !== t) : [...types, t]; setQuery({ types: next.length === 2 ? null : next.join(',') || 'none' }); };

  const formats = useMemo(() => [...new Set((data?.events || []).map(e => e.format).filter(Boolean))].sort(), [data]);
  const shown = (data?.events || []).filter(e => !fmt || e.format === fmt);
  const groups = useMemo(() => {
    const out: { day: string; items: LocatorEvent[] }[] = [];
    for (const e of shown) { const d = when(e).day; const last = out.at(-1); if (last && last.day === d) last.items.push(e); else out.push({ day: d, items: [e] }); }
    return out;
  }, [shown]);

  return (
    <div className="wrap page loc">
      <div className="page-head"><h1>Event locator</h1></div>
      <p className="muted loc-lede">RCQs and Store Championships near you, from the Wizards Store &amp; Event Locator.</p>

      <form className="loc-card loc-search" onSubmit={e => { e.preventDefault(); go(); }}>
        <label className="field"><span>ZIP code or city</span>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="33602 or Tampa, FL" inputMode="search" autoComplete="postal-code" enterKeyHint="search" />
        </label>
        <div className="loc-buttons">
          <button className="btn primary big" disabled={!q.trim() || busy}><Icon name="search" />Find events</button>
          <button type="button" className="btn big" onClick={useMyLocation} disabled={locating}><Icon name="target" />{locating ? 'Locating…' : 'Use my location'}</button>
        </div>
        <div className="loc-filters">
          <div className="segmented" role="radiogroup" aria-label="Distance">
            {RANGES.map(r => <button type="button" key={r} role="radio" aria-checked={miles === r} className={miles === r ? 'on' : ''} onClick={() => setQuery({ miles: r === 50 ? null : r })}>{r} mi</button>)}
          </div>
          <div className="loc-types" role="group" aria-label="Event types">
            {(['rcq', 'sc'] as const).map(t => <button type="button" key={t} className={`chip ${types.includes(t) ? '' : 'off'}`} aria-pressed={types.includes(t)} onClick={() => toggle(t)}>{types.includes(t) && <Icon name="check" size={14} />}{KIND_LABEL[t]}s</button>)}
          </div>
          <label className="loc-days"><span className="muted">Next</span>
            <select value={days} onChange={e => setQuery({ days: +e.target.value === 90 ? null : e.target.value })} aria-label="How far ahead">
              {[30, 60, 90, 180].map(d => <option key={d} value={d}>{d} days</option>)}
            </select>
          </label>
        </div>
      </form>

      {err && <p className="loc-note bad" role="alert"><Icon name="warn" /><span>{err}</span></p>}
      {busy && <Spinner label="Searching events…" />}
      {!busy && data && (
        <>
          <div className="loc-summary">
            <p><b>{shown.length}</b> event{shown.length === 1 ? '' : 's'} within {data.miles} miles of {data.place.name}</p>
            {formats.length > 1 && (
              <div className="loc-types" role="group" aria-label="Format">
                <button className={`chip ${fmt ? 'off' : ''}`} aria-pressed={!fmt} onClick={() => setFmt('')}>All formats</button>
                {formats.map(f => <button key={f} className={`chip ${fmt === f ? '' : 'off'}`} aria-pressed={fmt === f} onClick={() => setFmt(fmt === f ? '' : f)}>{f}</button>)}
              </div>
            )}
          </div>
          {!shown.length && <div className="empty"><Icon name="info" size={28} /><h2>No events found</h2><p>Nothing scheduled in that range yet. Try a wider distance or look further ahead.</p></div>}
          {groups.map(g => (
            <section key={g.day} className="loc-day">
              <h2>{g.day}</h2>
              {g.items.map(e => <EventCard key={e.id} e={e} />)}
            </section>
          ))}
          <p className="muted loc-small">Stores list their own events, so check the store's page for start time, entry fee and registration before you go.</p>
        </>
      )}
      {!busy && !data && !err && !searched && <p className="muted loc-small">Enter where you are to see qualifiers and Store Championships around you. Your last search is remembered on this device.</p>}
      <p className="muted loc-small loc-credit">Event listings from the <a href="https://locator.wizards.com" target="_blank" rel="noopener noreferrer">Wizards Store &amp; Event Locator</a>. Places found with <a href="https://www.zippopotam.us" target="_blank" rel="noopener noreferrer">Zippopotam.us</a>, <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Open-Meteo</a> geocoding (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>) and <a href="https://nominatim.openstreetmap.org" target="_blank" rel="noopener noreferrer">Nominatim</a>; map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>.</p>
    </div>
  );
}

function EventCard({ e }: { e: LocatorEvent }) {
  const w = when(e);
  const maps = e.lat != null && e.lng != null
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.store, e.address].filter(Boolean).join(', ') || `${e.lat},${e.lng}`)}`
    : e.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.address)}` : '';
  return (
    <article className={`loc-event k-${e.kind}`}>
      <div className="loc-event-top">
        <span className="loc-kind">{KIND_LABEL[e.kind]}</span>
        {e.format && <span className="loc-format">{e.format}</span>}
        {e.miles != null && <span className="loc-miles">{e.miles < 1 ? '<1' : Math.round(e.miles)} mi</span>}
      </div>
      <h3>{e.name}</h3>
      <p className="loc-meta">{w.time && <><Icon name="clock" size={14} />{w.time}</>}{e.fee && e.fee.amount > 0 && <span> · {new Intl.NumberFormat(undefined, { style: 'currency', currency: e.fee.currency || 'USD', maximumFractionDigits: 0 }).format(e.fee.amount)} entry</span>}{e.capacity ? <span> · {e.capacity} seats</span> : null}</p>
      {e.store && <p className="loc-store">{e.store}</p>}
      {e.address && <p className="muted loc-address">{e.address}</p>}
      <div className="loc-actions">
        <a className="btn small" href={e.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={14} />Details</a>
        {maps && <a className="btn small" href={maps} target="_blank" rel="noopener noreferrer"><Icon name="pin" size={14} />Directions</a>}
        {e.start && <a className="btn small" href={icsHref(e)} download={`${e.kind}-${e.id}.ics`}><Icon name="calendar" size={14} />Add to calendar</a>}
        {e.storeSite && <a className="btn small ghost" href={e.storeSite} target="_blank" rel="noopener noreferrer">Store site</a>}
      </div>
    </article>
  );
}
