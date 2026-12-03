// Competitive calendar (/calendar): Pro Tours, Worlds, Regional Championships, Spotlights, MTGO and Arena qualifiers,
// RCQ seasons, set releases and ban dates, paper and online. Local RCQs and Store Championships live in the Event
// locator (/tools/events); this page links there from RCQ seasons but stays separate.
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/ui';
import { Link, setQuery, useRoute } from '../router';
import { useTitle } from '../hooks';
import { lang, t, tn } from '../lib/i18n';
import * as ms from '../lib/metascout';
import {
  CHECKED, CODE, EVENTS, FORMAT_CODE, GROUP_OF, endOf, eventIcsUrl, findResult, icsUrl, inMonth, matches, onDay, split, startKey, todayKey, when,
  type CalEvent, type CalFormat, type Filter, type Group, type Platform,
} from '../lib/calendar';

const GROUPS: [Group | 'all', string][] = [
  ['all', t('Everything')], ['majors', t('Pro Tours & Worlds')], ['rc', t('Regional Championships')], ['spot', t('Spotlights')],
  ['online', t('MTGO & Arena')], ['rcq', t('RCQ seasons')], ['sets', t('Sets & bans')],
];
const PLATFORMS: [Platform | 'all', string][] = [['all', t('All')], ['paper', t('Paper')], ['mtgo', 'MTGO'], ['arena', 'Arena']];
const FORMATS: [CalFormat | 'all', string][] = [
  ['all', t('All formats')], ['standard', t('Standard')], ['modern', t('Modern')], ['pioneer', t('Pioneer')], ['legacy', t('Legacy')],
  ['vintage', t('Vintage')], ['pauper', t('Pauper')], ['limited', t('Limited')], ['cube', t('Cube')],
];
const PLATFORM_LABEL: Record<Platform, string> = { paper: t('Paper'), mtgo: 'MTGO', arena: 'Arena', all: t('All platforms') };
const KIND_LABEL: Record<CalEvent['kind'], string> = {
  pt: t('Pro Tour'), worlds: t('World Championship'), lch: t('Limited Championship'), rc: t('Regional Championship'), spot: t('Magic Spotlight'),
  sq: t('MTGO Showcase Qualifier'), so: t('MTGO Showcase Open'), mocs: t('MTGO Champions Showcase'), superq: t('MTGO Super Qualifier'), mrcq: t('MTGO RC Qualifier'), schal: t('MTGO Showcase Challenge'), alcq: t('Arena Limited Championship Qualifier'),
  qw: t('Arena Qualifier Weekend'), ac: t('Arena Championship'), rcq: t('RCQ season'), set: t('Set release'), bnr: t('Banned & restricted'), rot: t('Standard rotation'),
};
const TOURNAMENT = (e: CalEvent) => !['set', 'bnr', 'rot', 'rcq'].includes(e.kind);
const locale = lang === 'ja' ? 'ja-JP' : undefined;
const asDate = (key: string) => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10));
const monthName = (ym: string) => asDate(ym + '-01').toLocaleDateString(locale, { month: 'long', year: 'numeric' });

function dateText(e: CalEvent) {
  if (e.tba) return t('{month} · day to be announced', { month: asDate(e.start).toLocaleDateString(locale, { month: 'long' }) });
  const s = asDate(startKey(e)), end = asDate(e.utc ? startKey(e) : endOf(e));
  const f = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  return s.getTime() === end.getTime() ? f.format(s) : f.formatRange(s, end);
}
function weekdays(e: CalEvent) {
  if (e.tba) return '';
  const s = asDate(startKey(e)), end = asDate(e.utc ? startKey(e) : endOf(e));
  const f = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  if ((end.getTime() - s.getTime()) / 864e5 > 6) return '';
  return s.getTime() === end.getTime() ? f.format(s) : `${f.format(s)}–${f.format(end)}`;
}
const timeText = (e: CalEvent) => e.utc ? new Date(e.utc).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';

function countdown(e: CalEvent, today: string) {
  const w = when(e, today);
  if (w.state === 'now') return { text: e.kind === 'rcq' ? t('Running now') : t('On now'), cls: 'now' };
  if (w.state === 'soon') {
    if (e.tba) return { text: t('Coming up'), cls: '' };
    return { text: w.days === 1 ? t('Tomorrow') : w.days < 60 ? t('In {n} days', { n: w.days }) : t('In about {n} months', { n: Math.round(w.days / 30.4) }), cls: w.days <= 7 ? 'near' : '' };
  }
  return { text: w.days === 1 ? t('Yesterday') : t('{n} days ago', { n: w.days }), cls: 'past' };
}
const badge = (e: CalEvent) => (e.kind === 'rc' && e.region ? `RC:${e.region}` : CODE[e.kind]);

type Results = Map<string, { id: string; live: boolean }>;

export function CalendarPage() {
  const { query } = useRoute();
  useTitle(t('Competitive calendar'));
  const pick = <T extends string>(key: string, list: [T, string][], def: T) => { const v = query.get(key) as T | null; return v && list.some(([k]) => k === v) ? v : def; };
  const filter: Filter = { group: pick('show', GROUPS, 'all'), platform: pick('platform', PLATFORMS, 'all'), format: pick('format', FORMATS, 'all') };
  const view = query.get('view') === 'month' ? 'month' : 'list';
  const [today, setToday] = useState(todayKey);
  // Countdowns roll over at midnight for a tab left open.
  useEffect(() => { const id = setInterval(() => setToday(todayKey()), 60000); return () => clearInterval(id); }, []);
  const ym = /^\d{4}-\d{2}$/.test(query.get('m') || '') ? query.get('m')! : today.slice(0, 7);
  const [showPast, setShowPast] = useState(query.get('past') === '1');

  const shown = useMemo(() => EVENTS.filter(e => matches(e, filter)), [filter.group, filter.platform, filter.format]);
  const { upcoming, past } = useMemo(() => split(shown, today), [shown, today]);
  const all = useMemo(() => split(EVENTS, today), [today]);
  const nextUp = all.upcoming.find(e => TOURNAMENT(e) && !e.tba);
  const nextMajor = all.upcoming.find(e => GROUP_OF[e.kind] === 'majors');

  // Results and live coverage for events that have started, from the tournament database.
  const [results, setResults] = useState<Results>(new Map());
  useEffect(() => {
    const started = EVENTS.filter(e => TOURNAMENT(e) && when(e, today).state !== 'soon');
    if (!started.length) return;
    const since = started.map(startKey).sort()[0];
    const from = new Date(asDate(since).getTime() - 2 * 864e5);
    let live = true;
    ms.calendarResults(todayKey(from)).then(rows => {
      if (!live) return;
      const m: Results = new Map();
      for (const e of started) { const r = findResult(e, rows); if (r) m.set(e.id, { id: r.id, live: (rows.find(x => x.id === r.id)?.status || 'done') !== 'done' }); }
      setResults(m);
    }).catch(() => { /* results links are extra; the calendar works without them */ });
    return () => { live = false; };
  }, [today]);

  const set = (patch: Record<string, string | null>) => setQuery(patch);
  const byMonth = (list: CalEvent[]) => {
    const out: { ym: string; items: CalEvent[] }[] = [];
    for (const e of list) { const k = (when(e, today).state === 'now' ? today : startKey(e)).slice(0, 7); const last = out.at(-1); if (last && last.ym === k) last.items.push(e); else out.push({ ym: k, items: [e] }); }
    return out;
  };

  return (
    <div className="wrap page cal">
      <div className="page-head"><h1>{t('Competitive calendar')}</h1></div>
      <p className="muted cal-lede">{t('Pro Tours, Worlds, Regional Championships, Spotlights, MTGO and Arena qualifiers, set releases and ban dates, paper and online.')} <Link to="/tools/events">{t('Looking for RCQs near you? Open the Event locator.')}</Link></p>

      {(nextUp || nextMajor) && (
        <div className="cal-hero">
          {nextUp && <HeroCard label={t('Next up')} e={nextUp} today={today} />}
          {nextMajor && nextMajor !== nextUp && <HeroCard label={t('Next major')} e={nextMajor} today={today} />}
        </div>
      )}

      <div className="cal-filters">
        <div className="cal-chips" role="radiogroup" aria-label={t('Show')}>
          {GROUPS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={filter.group === k} className={`chip ${filter.group === k ? '' : 'off'} ${k !== 'all' ? 'g-' + k : ''}`} onClick={() => set({ show: k === 'all' ? null : k })}>{k !== 'all' && <i className="cal-dot" aria-hidden="true" />}{label}</button>)}
        </div>
        <div className="cal-row">
          <div className="segmented" role="radiogroup" aria-label={t('Platform')}>
            {PLATFORMS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={filter.platform === k} className={filter.platform === k ? 'on' : ''} onClick={() => set({ platform: k === 'all' ? null : k })}>{label}</button>)}
          </div>
          <label className="cal-format"><span className="sr-only">{t('Format')}</span>
            <select value={filter.format} onChange={e => set({ format: e.target.value === 'all' ? null : e.target.value })} aria-label={t('Format')}>
              {FORMATS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <div className="segmented cal-view" role="radiogroup" aria-label={t('View')}>
            <button type="button" role="radio" aria-checked={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => set({ view: null })}><Icon name="list" size={14} />{t('List')}</button>
            <button type="button" role="radio" aria-checked={view === 'month'} className={view === 'month' ? 'on' : ''} onClick={() => set({ view: 'month' })}><Icon name="calendar" size={14} />{t('Month')}</button>
          </div>
        </div>
      </div>

      {view === 'month' ? (
        <MonthView ym={ym} today={today} list={shown} results={results} onMonth={m => set({ m: m === today.slice(0, 7) ? null : m })} />
      ) : (
        <>
          {!upcoming.length && <div className="empty"><Icon name="calendar" size={28} /><h2>{t('Nothing scheduled')}</h2><p>{t('No upcoming events match these filters yet.')}</p></div>}
          {byMonth(upcoming).map(g => (
            <section key={g.ym} className="cal-month">
              <h2>{monthName(g.ym)}</h2>
              {g.items.map(e => <EventRow key={e.id} e={e} today={today} result={results.get(e.id)} />)}
            </section>
          ))}
          {upcoming.length > 0 && <p className="cal-ics"><a className="btn small" href={icsUrl(filter)}><Icon name="calendar" size={14} />{tn(upcoming.length, 'Add this event to your calendar', 'Add these {n} events to your calendar')}</a> <a className="btn small ghost" href={`webcal://${location.host}${icsUrl(filter)}`}><Icon name="calendar" size={14} />{t('Subscribe (stays up to date)')}</a></p>}
          {past.length > 0 && (
            <section className="cal-past">
              <button type="button" className="btn ghost" aria-expanded={showPast} onClick={() => setShowPast(s => !s)}>
                <span style={{ display: 'inline-flex', transform: showPast ? 'rotate(180deg)' : undefined }}><Icon name="chevron" size={14} /></span>
                {showPast ? t('Hide past events') : tn(past.length, 'Show {n} past event', 'Show {n} past events')}
              </button>
              {showPast && byMonth(past).map(g => (
                <section key={g.ym} className="cal-month">
                  <h2>{monthName(g.ym)}</h2>
                  {g.items.map(e => <EventRow key={e.id} e={e} today={today} result={results.get(e.id)} />)}
                </section>
              ))}
            </section>
          )}
        </>
      )}

      <p className="muted cal-small">{t('Dates come from Wizards of the Coast and the organizers’ announcements; every event links its source. Check it before you book travel. Online start times are shown in your time zone.')} {t('Schedule last checked {date}.', { date: asDate(CHECKED).toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' }) })}</p>
    </div>
  );
}

function HeroCard({ label, e, today }: { label: string; e: CalEvent; today: string }) {
  const c = countdown(e, today);
  return (
    <a className={`cal-hero-card g-${GROUP_OF[e.kind]}`} href={`#${e.id}`} onClick={ev => { const el = document.getElementById(e.id); if (el) { ev.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }}>
      <span className="cal-hero-label">{label}</span>
      <span className={`cal-hero-count ${c.cls}`}>{c.text}</span>
      <strong>{e.name}</strong>
      <span className="muted">{dateText(e)}{e.place ? ` · ${e.place}` : ''}{e.utc ? ` · ${timeText(e)}` : ''}</span>
    </a>
  );
}

function EventRow({ e, today, result }: { e: CalEvent; today: string; result?: { id: string; live: boolean } }) {
  const c = countdown(e, today);
  const g = GROUP_OF[e.kind];
  const state = when(e, today).state;
  const fallback = !result && state !== 'soon' && (e.kind === 'pt' || e.kind === 'worlds') ? '/events?type=pro' : !result && state !== 'soon' && (e.kind === 'rc' || e.kind === 'spot') && e.formats?.some(f => f !== 'limited') ? '/events?type=rc' : '';
  return (
    <article id={e.id} className={`cal-ev g-${g} k-${e.kind} ${state}`}>
      <div className="cal-when">
        <b>{dateText(e)}</b>
        {weekdays(e) && <span>{weekdays(e)}</span>}
      </div>
      <div className="cal-body">
        <div className="cal-top">
          <span className="cal-code" title={KIND_LABEL[e.kind]}>{badge(e)}</span>
          {e.formats?.map(f => <span key={f} className="cal-fmt">{FORMAT_CODE[f]}</span>)}
          {e.platform !== 'all' && <span className="cal-plat">{PLATFORM_LABEL[e.platform]}</span>}
          <span className={`cal-count ${c.cls}`}>{c.text}</span>
        </div>
        <h3>{e.name}</h3>
        {(e.place || e.host || e.utc) && <p className="muted">{[e.place, e.host && t('hosted by {host}', { host: e.host }), timeText(e)].filter(Boolean).join(' · ')}</p>}
        {e.feeds && <p className="cal-feeds"><Icon name="trophy" size={14} />{t('Feeds {event}', { event: e.feeds })}</p>}
        {e.note && <p className="cal-note">{e.note}</p>}
        <div className="cal-actions">
          {result && <Link className={`btn small ${result.live ? 'primary' : ''}`} to={`/events/${result.id}`}><Icon name="trophy" size={14} />{result.live ? t('Live standings') : t('Results')}</Link>}
          {fallback && <Link className="btn small" to={fallback}><Icon name="trophy" size={14} />{t('Tournament results')}</Link>}
          {e.kind === 'rcq' && state !== 'past' && <Link className="btn small primary" to="/tools/events"><Icon name="pin" size={14} />{t('Find RCQs near you')}</Link>}
          {e.kind === 'bnr' && <Link className="btn small" to="/formats"><Icon name="shield" size={14} />{t('Ban lists')}</Link>}
          {state !== 'past' && !e.tba && <a className="btn small" href={eventIcsUrl(e)}><Icon name="calendar" size={14} />{t('Add to calendar')}</a>}
          <a className="btn small ghost" href={e.source} target="_blank" rel="noopener noreferrer"><Icon name="external" size={14} />{t('Source')}</a>
        </div>
      </div>
    </article>
  );
}

function MonthView({ ym, today, list, results, onMonth }: { ym: string; today: string; list: CalEvent[]; results: Results; onMonth: (ym: string) => void }) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
  const shift = (n: number) => { const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  const wd = Array.from({ length: 7 }, (_, i) => new Date(2027, 0, 3 + i).toLocaleDateString(locale, { weekday: 'short' }));
  const items = inMonth(list, ym);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return (
    <>
      <div className="cal-monthnav">
        <button type="button" className="icon-btn" aria-label={t('Previous month')} onClick={() => onMonth(shift(-1))}><span style={{ display: 'inline-flex', transform: 'rotate(90deg)' }}><Icon name="chevron" /></span></button>
        <h2>{monthName(ym)}</h2>
        <button type="button" className="icon-btn" aria-label={t('Next month')} onClick={() => onMonth(shift(1))}><span style={{ display: 'inline-flex', transform: 'rotate(-90deg)' }}><Icon name="chevron" /></span></button>
        {ym !== today.slice(0, 7) && <button type="button" className="btn small ghost" onClick={() => onMonth(today.slice(0, 7))}>{t('Today')}</button>}
      </div>
      <div className="cal-grid" role="grid" aria-label={monthName(ym)}>
        {wd.map(d => <div key={d} className="cal-wd" role="columnheader">{d}</div>)}
        {cells.map((key, i) => {
          if (!key) return <div key={'x' + i} className="cal-cell blank" />;
          const evs = items.filter(e => onDay(e, key));
          return (
            <div key={key} className={`cal-cell ${key === today ? 'today' : ''} ${key < today ? 'gone' : ''}`} role="gridcell">
              <span className="cal-day">{+key.slice(8)}</span>
              {evs.slice(0, 3).map(e => <button key={e.id} type="button" className={`cal-pill g-${GROUP_OF[e.kind]}`} title={e.name} onClick={() => jump(e.id)}>{badge(e)}</button>)}
              {evs.length > 3 && <span className="cal-more">+{evs.length - 3}</span>}
            </div>
          );
        })}
      </div>
      {!items.length && <div className="empty"><Icon name="calendar" size={28} /><h2>{t('Nothing scheduled')}</h2><p>{t('No events this month match these filters.')}</p></div>}
      <section className="cal-month">{items.map(e => <EventRow key={e.id} e={e} today={today} result={results.get(e.id)} />)}</section>
    </>
  );
}
