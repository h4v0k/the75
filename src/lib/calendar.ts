// Competitive calendar: Pro Tours, Worlds, Regional Championships, Spotlights, MTGO and Arena qualifiers, RCQ seasons,
// set releases, Standard rotation and banned & restricted dates. Kept separate from the Event locator (local RCQs and
// Store Championships near you); this is the big-picture schedule, paper and online.
//
// The schedule is curated by hand from Wizards' announcements (each entry links its source), in calendar-data.js (plain
// JS so the Worker can pre-render it for search engines too). To update: add or edit entries there. Dates are YYYY-MM-DD, `end` is inclusive. Online events with a fixed start time carry `utc`
// so the page can show it in the reader's own time zone. `tba` marks a month that's announced without a day.
import { EVENTS as RAW, CHECKED } from './calendar-data.js';
export { CHECKED };

export type Kind =
  | 'pt' | 'worlds' | 'lch'          // Pro Tours, World Championship, Magic Limited Championship
  | 'rc' | 'spot'                    // Regional Championships, Magic Spotlight Series
  | 'sq' | 'so' | 'mocs' | 'superq'  // MTGO: Showcase Qualifiers, Showcase Opens, Champions Showcase, Super Qualifiers
  | 'mrcq' | 'schal'                 // MTGO: RC Qualifiers, Showcase Challenges
  | 'qw' | 'ac' | 'alcq'             // Arena: Qualifier Weekends, Arena Championships, Arena Limited Championship Qualifiers
  | 'rcq'                            // RCQ season windows
  | 'set' | 'bnr' | 'rot';           // set releases, banned & restricted, Standard rotation

export type Group = 'majors' | 'rc' | 'spot' | 'online' | 'rcq' | 'sets';
export type Platform = 'paper' | 'mtgo' | 'arena' | 'all';
/** the75's format ids, plus limited and cube for events that aren't Constructed. */
export type CalFormat = 'standard' | 'modern' | 'pioneer' | 'legacy' | 'vintage' | 'pauper' | 'limited' | 'cube';

export type CalEvent = {
  id: string;
  kind: Kind;
  name: string;
  start: string;
  end?: string;
  /** Exact start for online events, ISO UTC. */
  utc?: string;
  /** Only the month is announced (start is the 1st). */
  tba?: boolean;
  formats?: CalFormat[];
  platform: Platform;
  /** City, country, or the region for an RC. */
  place?: string;
  /** Short region tag shown on RC badges (US, EU, JP…). */
  region?: string;
  host?: string;
  /** The event it qualifies players for (a proper noun, shown as "Feeds …"). */
  feeds?: string;
  /** A short fact line (B&R changes, rotation, what an event is). */
  note?: string;
  source: string;
  /** Words to find the event in tournament results (defaults to the city). */
  match?: string[];
};

export const GROUP_OF: Record<Kind, Group> = {
  pt: 'majors', worlds: 'majors', lch: 'majors',
  rc: 'rc', spot: 'spot',
  sq: 'online', so: 'online', mocs: 'online', superq: 'online', mrcq: 'online', schal: 'online', qw: 'online', ac: 'online', alcq: 'online',
  rcq: 'rcq',
  set: 'sets', bnr: 'sets', rot: 'sets',
};
export const CODE: Record<Kind, string> = {
  pt: 'PT', worlds: 'WORLDS', lch: 'LCH', rc: 'RC', spot: 'SPOT', sq: 'SQ', so: 'SO', mocs: 'MOCS', superq: 'SUPER Q',
  mrcq: 'MTGO RCQ', schal: 'SC', qw: 'QW', ac: 'AC', alcq: 'ALCQ', rcq: 'RCQ', set: 'SET', bnr: 'B&R', rot: 'ROT',
};
export const FORMAT_CODE: Record<CalFormat, string> = {
  standard: 'STD', modern: 'MOD', pioneer: 'PIO', legacy: 'LEG', vintage: 'VIN', pauper: 'PAU', limited: 'LTD', cube: 'CUBE',
};

export const EVENTS = RAW as unknown as CalEvent[];

// ---------- dates ----------
/** Today as YYYY-MM-DD in the reader's time zone. */
export const todayKey = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const dayNum = (key: string) => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 864e5;
export const endOf = (e: CalEvent) => e.tba ? lastOfMonth(e.start) : e.end || e.start;
function lastOfMonth(key: string) { const d = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7), 0)); return d.toISOString().slice(0, 10); }
/** The local calendar day an event happens on (an online start in UTC can be the next or previous day locally). */
export const startKey = (e: CalEvent) => (e.utc ? todayKey(new Date(e.utc)) : e.start);

export type When = { state: 'past' | 'now' | 'soon'; days: number };
/** Where an event sits relative to today: days until it starts, or days since it ended. */
export function when(e: CalEvent, today = todayKey()): When {
  const t = dayNum(today), s = dayNum(startKey(e)), end = Math.max(s, dayNum(e.utc ? startKey(e) : endOf(e)));
  if (e.tba && t < s) return { state: 'soon', days: s - t };
  if (t < s) return { state: 'soon', days: s - t };
  if (t > end) return { state: 'past', days: t - end };
  return { state: 'now', days: 0 };
}

// ---------- filters ----------
export type Filter = { group: Group | 'all'; platform: Platform | 'all'; format: CalFormat | 'all' };
export function matches(e: CalEvent, f: Filter): boolean {
  if (f.group !== 'all' && GROUP_OF[e.kind] !== f.group) return false;
  if (f.platform !== 'all' && e.platform !== 'all' && e.platform !== f.platform) return false;
  if (f.format !== 'all') {
    // Sets and bans aren't tied to one format, except rotation (Standard).
    if (!e.formats) return e.kind === 'set' || e.kind === 'bnr';
    if (!e.formats.includes(f.format)) return false;
  }
  return true;
}
const sortKey = (e: CalEvent) => `${startKey(e)}|${e.tba ? 1 : 0}|${e.utc || ''}|${GROUP_OF[e.kind] === 'majors' ? 0 : 1}`;
/** Upcoming and live events (soonest first) and past ones (newest first). */
export function split(list: CalEvent[], today = todayKey()) {
  const upcoming: CalEvent[] = [], past: CalEvent[] = [];
  for (const e of list) (when(e, today).state === 'past' ? past : upcoming).push(e);
  upcoming.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
  past.sort((a, b) => (endOf(a) > endOf(b) ? -1 : endOf(a) < endOf(b) ? 1 : sortKey(a) < sortKey(b) ? -1 : 1));
  return { upcoming, past };
}
/** Events touching a month (YYYY-MM), in date order. */
export function inMonth(list: CalEvent[], ym: string) {
  return list.filter(e => startKey(e).slice(0, 7) <= ym && endOf(e).slice(0, 7) >= ym).sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
}
/** Whether an event is on a given day (season windows are left out of the grid; they'd fill every cell). */
export const onDay = (e: CalEvent, key: string) => e.kind !== 'rcq' && !e.tba && startKey(e) <= key && (e.utc ? startKey(e) : endOf(e)) >= key;

// ---------- calendar files ----------
const icsEsc = (s: string) => s.replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
const icsDay = (key: string) => key.replace(/-/g, '');
const nextDay = (key: string) => new Date((dayNum(key) + 1) * 864e5).toISOString().slice(0, 10);
const icsStamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** One VEVENT: timed for online events with a start time, all-day otherwise. */
function vevent(e: CalEvent, now: Date) {
  const lines = ['BEGIN:VEVENT', `UID:${e.id}@the75.gg`, `DTSTAMP:${icsStamp(now)}`];
  if (e.utc) { const s = new Date(e.utc); lines.push(`DTSTART:${icsStamp(s)}`, `DTEND:${icsStamp(new Date(s.getTime() + 9 * 3600000))}`); }
  else lines.push(`DTSTART;VALUE=DATE:${icsDay(e.start)}`, `DTEND;VALUE=DATE:${icsDay(nextDay(endOf(e)))}`);
  const desc = [e.feeds && `Feeds: ${e.feeds}`, e.note, e.host && `Hosted by ${e.host}`, e.source].filter(Boolean).join('\n');
  lines.push(`SUMMARY:${icsEsc(e.kind === 'rc' && e.region ? `RC ${e.region}: ${e.place}` : e.name)}`);
  if (e.place) lines.push(`LOCATION:${icsEsc(e.place)}`);
  lines.push(`DESCRIPTION:${icsEsc(desc)}`, `URL:${e.source}`, 'END:VEVENT');
  return lines;
}
export function ics(list: CalEvent[], now = new Date()) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//the75.gg//Competitive calendar//EN', 'X-WR-CALNAME:the75 · Magic competitive calendar', ...list.flatMap(e => vevent(e, now)), 'END:VCALENDAR'].join('\r\n');
}
export const icsHref = (list: CalEvent[]) => 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics(list));

// ---------- results ----------
type ResultEvent = { id: string; name: string; date: string; source: string; format?: string };
/** The tournament in the results database that a calendar entry refers to: inside its dates (a day either side for time
 *  zones), on the same platform, and with one of its match words (or its city) in the name. */
export function findResult(e: CalEvent, events: ResultEvent[]): ResultEvent | null {
  if (['set', 'bnr', 'rot', 'rcq'].includes(e.kind)) return null;
  const lo = dayNum(startKey(e)) - 1, hi = dayNum(e.utc ? startKey(e) : endOf(e)) + 1;
  const words = (e.match || [e.place?.split(',')[0] || '']).filter(Boolean).map(w => w.toLowerCase());
  if (!words.length) return null;
  const online = e.platform === 'mtgo' || e.platform === 'arena';
  const hits = events.filter(r => {
    const d = dayNum(r.date);
    if (d < lo || d > hi) return false;
    if (online !== (r.source === 'mtgo' || r.source === 'arena')) return false;
    if (e.formats && r.format && !e.formats.includes(r.format as CalFormat) && !e.formats.includes('limited')) return false;
    const n = r.name.toLowerCase();
    return words.some(w => n.includes(w));
  });
  return hits[0] || null;
}
