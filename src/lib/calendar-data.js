// The competitive calendar's schedule (types and helpers in calendar.ts). Plain JS so the Worker's pre-rendered
// /calendar page (worker/seo.js) and the app read the same list.
//
// Curated by hand from Wizards' announcements; every entry links its source. Dates are YYYY-MM-DD and `end` is
// inclusive. Online events with a fixed start carry `utc`. `tba: true` means only the month is announced (start = the 1st).
// `match` lists words that find the event in tournament results (default: the city); an empty list turns that off.

/** When the schedule was last checked against the sources (the scheduled refresh bumps it every run). */
export const CHECKED = '2027-01-01';

/** Same day as NEXT_ROTATION.date in rotation.ts (a unit test keeps them equal). */
export const ROTATION_DATE = '2027-01-29';

const S = {
  rc2: 'https://magic.gg/news/play-update-2026-27-round-2-regional-championship-promos-and-qualifiers',
  rc3: 'https://magic.gg/news/play-update-2026-27-round-3-regional-championship-promos-and-qualifiers',
  op27: 'https://magic.wizards.com/en/news/announcements/everything-new-for-competitive-play-in-2027',
  con27: 'https://magic.wizards.com/en/news/announcements/magiccon-heads-to-japan-europe-and-the-us-in-2027',
  sets27: 'https://magic.wizards.com/en/news/announcements/everything-announced-for-the-magic-multiverse-in-2027',
  mtgoDec: 'https://www.mtgo.com/news/mtgo120126',
  mtgoPP: 'https://www.mtgo.com/premier-play',
  arenaQ: 'https://magic.wizards.com/en/news/mtg-arena/qualifier-play-ins-and-qualifier-weekend-information',
  wc32: 'https://magic.gg/news/world-championship-32-fact-sheet-for-competitors',
  bnrOct: 'https://magic.wizards.com/en/news/announcements/banned-and-restricted-october-12-2026',
  bnrNov: 'https://magic.wizards.com/en/news/announcements/banned-and-restricted-november-30-2026',
  arena27: 'https://magic.wizards.com/de/news/mtg-arena/premier-play-2027',
  scg27: 'https://articles.starcitygames.com/magic-the-gathering/full-scg-con-2027-schedule-announced/',
};
const PT_TOKYO = 'Pro Tour at MagicCon: Tokyo';
const PT_NAUCTIS = 'Pro Tour Nauctis';
const PT3 = 'Third Pro Tour of 2027 (MagicCon: Las Vegas)';

const rc = (id, region, place, host, start, end, format, feeds, source, match) =>
  ({ id, kind: 'rc', name: `Regional Championship · ${place.split(',')[0]}`, start, end, formats: [format], platform: 'paper', place, region, host, feeds, source, match });
const spot = (id, set, place, host, start, end, format, team = false) =>
  ({ id, kind: 'spot', name: `Magic Spotlight: ${set}${team ? ' (Team Limited)' : ''}`, start, end, formats: [format], platform: 'paper', place, host, feeds: 'Pro Tour invitations for the Top 8', source: S.op27 });
const sq = (id, label, start, utc, format) =>
  ({ id, kind: 'sq', name: `${label} Showcase Qualifier`, start, utc, formats: [format], platform: 'mtgo', feeds: 'MOCS Champions Showcase and Pro Tour at MagicCon: Tokyo', source: S.mtgoDec, match: [`${label} Showcase Qualifier`] });
// MTGO Premier Play calendar entries (times from the page's UTC column; start = that UTC day).
const FMT = { Modern: 'modern', Pioneer: 'pioneer', Standard: 'standard', Legacy: 'legacy', Vintage: 'vintage', Pauper: 'pauper', Limited: 'limited' };
const RC_C3 = 'Regional Championships (2026–27 cycle 3, April–May 2027)';
const mo = (kind, name, label, utc, feeds, match) =>
  ({ id: `${kind}-${utc.slice(2, 10)}-${label.toLowerCase()}`, kind, name, start: utc.slice(0, 10), utc, formats: [FMT[label]], platform: 'mtgo', feeds, source: S.mtgoPP, match });
const schal = (label, utc) => mo('schal', `${label} Showcase Challenge`, label, utc, `${label} Showcase Qualifier`, [`${label} Showcase Challenge`]);
const superq = (label, utc, note) => ({ ...mo('superq', `${label} RC Super Qualifier`, label, utc, RC_C3, ['Super Qualifier']), ...(note && { note }) });
const mrcq = (label, utc, note) => ({ ...mo('mrcq', `${label} RC Qualifier`, label, utc, RC_C3, ['RC Qualifier', 'Regional Championship Qualifier']), ...(note && { note }) });
const alcq = (n, start, end) =>
  ({ id: `alcq-27-${n}`, kind: 'alcq', name: `Arena Limited Championship Qualifier #${n}`, start, end, formats: ['limited'], platform: 'arena', feeds: 'Arena Limited Championship 2 (tentatively January 2028)', note: 'Expected date (working roadmap)', source: S.arena27, match: ['Limited Championship Qualifier'] });
const sq27 = (label, utc) => ({ ...mo('sq', `${label} Showcase Qualifier`, label, utc, 'MOCS 2027 Season 1 Champions Showcase, Pro Tour at MagicCon: Las Vegas and 2026–27 Regional Championships (cycle 3)', [`${label} Showcase Qualifier`]), id: `sq-27-${label.toLowerCase()}` });

export const EVENTS = [
  // ---- Fall 2026 (recent results) ----
  { id: 'rcq-26-2', kind: 'rcq', name: 'RCQ season · Standard', start: '2026-08-15', end: '2026-11-29', formats: ['standard'], platform: 'paper', feeds: 'Regional Championships (January–February 2027)', source: S.rc2 },
  rc('rc-26-hangzhou', 'CN', 'Hangzhou, China', 'Kadou', '2026-09-11', '2026-09-13', 'modern', PT_NAUCTIS, S.rc2),
  rc('rc-26-baltimore', 'US', 'Baltimore, Maryland', 'Star City Games', '2026-09-11', '2026-09-13', 'modern', PT_NAUCTIS, S.rc2),
  { id: 'mocs-26-2', kind: 'mocs', name: 'MOCS 2026 Season 2 Champions Showcase', start: '2026-09-17', end: '2026-09-20', platform: 'mtgo', feeds: '2027 World Championship', note: '$50,000 prize pool', source: 'https://www.mtgo.com/news/mtgo090826', match: ['Champions Showcase'] },
  rc('rc-26-ottawa', 'CA', 'Ottawa, Canada', 'Face to Face Games', '2026-10-02', '2026-10-04', 'modern', PT_NAUCTIS, S.rc2),
  rc('rc-26-yokohama', 'JP', 'Yokohama, Japan', 'BIG MAGIC', '2026-10-03', '2026-10-04', 'modern', PT_NAUCTIS, S.rc2),
  rc('rc-26-la', 'US', 'Los Angeles, California', 'Star City Games', '2026-10-09', '2026-10-11', 'modern', PT_NAUCTIS, S.rc2, ['Los Angeles', 'LA ']),
  rc('rc-26-ghent', 'EU', 'Ghent, Belgium', 'Fanfinity', '2026-10-09', '2026-10-11', 'modern', PT_NAUCTIS, S.rc2),
  rc('rc-26-mexico', 'LATAM', 'Mexico City, Mexico', 'Necrotower', '2026-10-09', '2026-10-11', 'modern', PT_NAUCTIS, S.rc2),
  { id: 'bnr-26-10', kind: 'bnr', name: 'Banned & Restricted update', start: '2026-10-12', platform: 'all', source: S.bnrOct },
  rc('rc-26-buenosaires', 'SA', 'Buenos Aires, Argentina', 'Devir Brasil', '2026-10-23', '2026-10-24', 'modern', PT_NAUCTIS, S.rc2),
  rc('rc-26-sydney', 'ANZ', 'Sydney, Australia', "Let's Play Games", '2026-10-23', '2026-10-25', 'modern', PT_NAUCTIS, S.rc2),
  { id: 'ac-13', kind: 'ac', name: 'Arena Championship 13', start: '2026-10-24', end: '2026-10-25', formats: ['standard'], platform: 'arena', feeds: '2027 World Championship', source: 'https://mtg.wiki/page/2026%E2%80%9327_Premier_Play_Season', match: ['Arena Championship'] },
  { id: 'worlds-32', kind: 'worlds', name: 'Magic World Championship 32', start: '2026-11-13', end: '2026-11-15', formats: ['standard', 'limited'], platform: 'paper', place: 'MagicCon: Atlanta, USA', note: 'Star Trek Draft and Standard', source: S.wc32, match: ['World Championship'] },
  { id: 'bnr-26-11', kind: 'bnr', name: 'Banned & Restricted update', start: '2026-11-30', platform: 'all', note: 'Pioneer: 4 banned, 1 unbanned · Modern: 2 banned · Timeless: 1 restricted', source: S.bnrNov },

  // ---- December 2026: MOCS postseason, Arena, new RCQ season ----
  sq('sq-26-modern', 'Modern', '2026-12-05', '2026-12-05T16:00:00Z', 'modern'),
  sq('sq-26-pioneer', 'Pioneer', '2026-12-06', '2026-12-06T16:00:00Z', 'pioneer'),
  { id: 'rcq-26-3', kind: 'rcq', name: 'RCQ season · Pioneer', start: '2026-12-11', end: '2027-03-07', formats: ['pioneer'], platform: 'paper', feeds: 'Regional Championships (April 10–May 23, 2027)', source: S.rc3 },
  sq('sq-26-standard', 'Standard', '2026-12-12', '2026-12-12T14:00:00Z', 'standard'),
  sq('sq-26-legacy', 'Legacy', '2026-12-13', '2026-12-13T16:00:00Z', 'legacy'),
  { id: 'so-26-1', kind: 'so', name: 'MOCS Showcase Open · Star Trek Sealed', start: '2026-12-19', utc: '2026-12-19T15:00:00Z', formats: ['limited'], platform: 'mtgo', feeds: 'MOCS Champions Showcase and Pro Tour at MagicCon: Tokyo', source: S.mtgoPP, match: ['Showcase Open'] },
  { id: 'qw-26-12', kind: 'qw', name: 'Arena Qualifier Weekend', start: '2026-12-19', end: '2026-12-20', formats: ['pioneer'], platform: 'arena', feeds: 'Arena Championship 14', note: 'Play-Ins: Best-of-One Dec 12, Best-of-Three Dec 18', source: S.arenaQ, match: ['Qualifier Weekend'] },
  { id: 'so-26-2', kind: 'so', name: 'MOCS Showcase Open · Star Trek Sealed', start: '2026-12-20', utc: '2026-12-20T15:00:00Z', formats: ['limited'], platform: 'mtgo', feeds: 'MOCS Champions Showcase and Pro Tour at MagicCon: Tokyo', source: S.mtgoPP, match: ['Showcase Open'] },
  superq('Pauper', '2026-12-26T15:00:00Z'),
  superq('Legacy', '2026-12-27T15:00:00Z'),
  superq('Limited', '2026-12-28T15:00:00Z', 'Star Trek Sealed'),
  superq('Modern', '2026-12-29T15:00:00Z'),
  superq('Standard', '2026-12-30T15:00:00Z'),
  mrcq('Limited', '2026-12-31T08:00:00Z', 'Star Trek Sealed'),

  // ---- MOCS 2027 Season 1 (Dec 2, 2026 – Mar 17, 2027) and MTGO RC cycle 3 (Dec 26, 2026 – Mar 7, 2027) ----
  mrcq('Pioneer', '2027-01-01T22:00:00Z'),
  schal('Vintage', '2027-01-02T16:00:00Z'),
  schal('Legacy', '2027-01-03T16:00:00Z'),
  mrcq('Legacy', '2027-01-09T09:00:00Z'),
  superq('Vintage', '2027-01-10T15:00:00Z'),
  mrcq('Limited', '2027-01-15T22:00:00Z', 'Star Trek Sealed'),
  schal('Modern', '2027-01-16T16:00:00Z'),
  schal('Standard', '2027-01-17T16:00:00Z'),
  mrcq('Standard', '2027-01-18T15:00:00Z'),
  mrcq('Pauper', '2027-01-24T09:00:00Z'),
  schal('Vintage', '2027-01-30T16:00:00Z'),
  schal('Legacy', '2027-01-31T16:00:00Z'),
  superq('Modern', '2027-02-06T09:00:00Z'),
  superq('Limited', '2027-02-07T15:00:00Z', 'Nauctis Sealed'),
  mrcq('Standard', '2027-02-13T15:00:00Z'),
  superq('Pioneer', '2027-02-14T15:00:00Z'),
  superq('Limited', '2027-02-15T15:00:00Z', 'Nauctis Sealed'),
  schal('Modern', '2027-02-20T16:00:00Z'),
  schal('Standard', '2027-02-21T15:00:00Z'),
  mrcq('Limited', '2027-02-26T15:00:00Z', 'Nauctis Sealed'),
  superq('Modern', '2027-02-28T15:00:00Z'),
  superq('Limited', '2027-03-05T22:00:00Z', 'Nauctis Sealed'),
  schal('Modern', '2027-03-06T16:00:00Z'),
  schal('Standard', '2027-03-07T16:00:00Z'),
  schal('Vintage', '2027-03-13T16:00:00Z'),
  schal('Legacy', '2027-03-14T15:00:00Z'),
  sq27('Modern', '2027-03-20T15:00:00Z'),
  sq27('Vintage', '2027-03-21T15:00:00Z'),
  sq27('Standard', '2027-03-27T13:00:00Z'),
  sq27('Legacy', '2027-03-28T15:00:00Z'),
  { id: 'so-27-1', kind: 'so', name: 'MOCS Showcase Open · Nauctis Sealed', start: '2027-04-03', utc: '2027-04-03T14:00:00Z', formats: ['limited'], platform: 'mtgo', feeds: 'MOCS 2027 Season 1 Champions Showcase', source: S.mtgoPP, match: ['Showcase Open'] },
  { id: 'so-27-2', kind: 'so', name: 'MOCS Showcase Open · Nauctis Sealed', start: '2027-04-04', utc: '2027-04-04T14:00:00Z', formats: ['limited'], platform: 'mtgo', feeds: 'MOCS 2027 Season 1 Champions Showcase', source: S.mtgoPP, match: ['Showcase Open'] },
  { id: 'mocs-27-1', kind: 'mocs', name: 'MOCS 2027 Season 1 Champions Showcase', start: '2027-04-29', end: '2027-05-02', platform: 'mtgo', feeds: 'Magic World Championship (two invites)', note: 'April 29 and May 2 · formats to be announced · $50,000 prize pool', source: S.mtgoPP, match: ['Champions Showcase'] },

  // ---- January–February 2027: Standard RCs, rotation, Nauctis, PT Nauctis ----
  rc('rc-27-shanghai', 'CN', 'Shanghai, China', 'Kadou', '2027-01-08', '2027-01-10', 'standard', PT_TOKYO, S.rc3),
  rc('rc-27-bangkok', 'SEA', 'Bangkok, Thailand', 'Oracle Events', '2027-01-08', '2027-01-10', 'standard', PT_TOKYO, S.rc3),
  spot('spot-27-minneapolis', 'Star Trek', 'Minneapolis, USA', 'Star City Games', '2027-01-09', '2027-01-10', 'limited'),
  spot('spot-27-lille', 'Star Trek', 'Lille, France', 'Fanfinity', '2027-01-09', '2027-01-10', 'limited'),
  { id: 'mocs-26-3', kind: 'mocs', name: 'MOCS 2026 Season 3 Champions Showcase', start: '2027-01-14', end: '2027-01-18', formats: ['cube', 'modern'], platform: 'mtgo', feeds: '2027 World Championship', note: 'January 14 and 18 · Vintage Cube and Modern · $50,000 prize pool', source: S.mtgoPP, match: ['Champions Showcase'] },
  { id: 'alc-1', kind: 'ac', name: 'Arena Limited Championship', start: '2027-01-16', end: '2027-01-17', formats: ['limited'], platform: 'arena', source: S.arena27, match: ['Arena Limited Championship'] },
  rc('rc-27-stlouis', 'US', 'St. Louis, Missouri', 'StarCityGames.com', '2027-01-22', '2027-01-24', 'standard', PT_TOKYO, S.rc3, ['St. Louis', 'St Louis', 'Saint Louis']),
  rc('rc-27-saopaulo', 'SA', 'São Paulo, Brazil', 'Devir Brasil', '2027-01-22', '2027-01-24', 'standard', PT_TOKYO, S.rc3, ['São Paulo', 'Sao Paulo']),
  rc('rc-27-mexico', 'LATAM', 'Mexico City, Mexico', 'Necrotower', '2027-01-22', '2027-01-24', 'standard', PT_TOKYO, S.rc3),
  { id: 'qw-27-01', kind: 'qw', name: 'Arena Qualifier Weekend', start: '2027-01-23', end: '2027-01-24', platform: 'arena', feeds: 'Arena Championship 15', note: 'Format to be announced', source: S.arena27, match: ['Qualifier Weekend'] },
  { id: 'rot-27', kind: 'rot', name: 'Standard rotation', start: ROTATION_DATE, formats: ['standard'], platform: 'all', note: 'Sets from 2024 and earlier leave (except Foundations) with Nauctis: The Sunken Realm', source: S.bnrNov },
  { id: 'set-nauctis', kind: 'set', name: 'Nauctis: The Sunken Realm', start: '2027-02-05', platform: 'all', note: 'Tabletop release', source: S.sets27 },
  rc('rc-27-sandiego', 'US', 'San Diego, California', 'StarCityGames.com', '2027-02-05', '2027-02-07', 'standard', PT_TOKYO, S.rc3),
  rc('rc-27-vancouver', 'CA', 'Vancouver, Canada', 'Face to Face Games', '2027-02-05', '2027-02-06', 'standard', PT_TOKYO, S.rc3),
  rc('rc-27-melbourne', 'ANZ', 'Melbourne, Australia', "Let's Play Games", '2027-02-05', '2027-02-07', 'standard', PT_TOKYO, S.rc3),
  rc('rc-27-aichi', 'JP', 'Aichi, Japan', 'BIG MAGIC', '2027-02-06', '2027-02-07', 'standard', PT_TOKYO, S.rc3, ['Aichi', 'Nagoya']),
  rc('rc-27-bilbao', 'EU', 'Bilbao, Spain', 'Fanfinity', '2027-02-12', '2027-02-14', 'standard', PT_TOKYO, S.rc3),
  rc('rc-27-taipei', 'TW', 'Taipei City, Chinese Taipei', 'Game Square', '2027-02-14', '2027-02-14', 'standard', PT_TOKYO, S.rc3, ['Taipei']),
  { id: 'pt-nauctis', kind: 'pt', name: 'Pro Tour Nauctis', start: '2027-02-26', end: '2027-02-28', formats: ['modern', 'limited'], platform: 'paper', place: 'MagicCon: Detroit, USA', note: 'Nauctis Draft and Modern', feeds: '2027 World Championship', source: S.con27, match: ['Pro Tour'] },

  // ---- Spring 2027 ----
  { id: 'ac-14', kind: 'ac', name: 'Arena Championship 14', start: '2027-03-13', end: '2027-03-14', formats: ['pioneer'], platform: 'arena', feeds: '2027 World Championship', source: S.arenaQ, match: ['Arena Championship'] },
  spot('spot-27-zagreb', 'Nauctis', 'Zagreb, Croatia', 'Fanfinity', '2027-03-13', '2027-03-14', 'limited'),
  spot('spot-27-toronto', 'Nauctis', 'Toronto, Canada', 'Face to Face Games', '2027-03-20', '2027-03-21', 'limited'),
  alcq(1, '2027-04-02', '2027-04-04'),
  { id: 'set-darkhold', kind: 'set', name: 'Marvel: Darkhold Destiny', start: '2027-04-09', platform: 'all', note: 'Tabletop release', source: 'https://icv2.com/articles/news/view/63731/magic-the-gathering-2027-product-release-calendar' },
  { id: 'rc-27-r3', kind: 'rc', name: 'Regional Championships · Pioneer', start: '2027-04-10', end: '2027-05-23', formats: ['pioneer'], platform: 'paper', place: 'Worldwide · more locations to be announced', feeds: PT3, source: S.op27, match: [] },
  rc('rc-27-louisville', 'US', 'Louisville, Kentucky', 'Star City Games', '2027-04-16', '2027-04-18', 'pioneer', PT3, S.scg27),
  rc('rc-27-prague', 'EU', 'Prague, Czechia', 'Fanfinity', '2027-04-23', '2027-04-25', 'pioneer', PT3, 'https://www.fanfinity.gg/event/ultimate-guard-european-magic-series-regional-championship-prague-2027/'),
  { id: 'rcq-27-1', kind: 'rcq', name: 'RCQ season · Modern', start: '2027-04-10', end: '2027-06-27', formats: ['modern'], platform: 'paper', feeds: '2027–28 Regional Championships', source: S.op27 },
  spot('spot-27-seattle', 'Marvel Darkhold Destiny', 'Seattle, USA', 'Star City Games', '2027-04-24', '2027-04-25', 'modern'),
  { id: 'pt-tokyo', kind: 'pt', name: 'Pro Tour at MagicCon: Tokyo', start: '2027-05-14', end: '2027-05-16', formats: ['standard', 'limited'], platform: 'paper', place: 'MagicCon: Tokyo, Japan', note: 'Draft and Standard', feeds: '2027 World Championship', source: S.con27, match: ['Pro Tour'] },
  rc('rc-27-richmond', 'US', 'Richmond, Virginia', 'Star City Games', '2027-05-21', '2027-05-23', 'pioneer', PT3, S.scg27),
  spot('spot-27-beijing', 'Marvel Darkhold Destiny', 'Beijing, China', 'Kadou', '2027-05-22', '2027-05-23', 'modern'),
  alcq(2, '2027-05-28', '2027-05-30'),

  // ---- Summer 2027 ----
  { id: 'set-titanbreach', kind: 'set', name: 'Kamigawa: Titanbreach', start: '2027-06-04', platform: 'all', note: 'Tabletop release', source: S.sets27 },
  spot('spot-27-hartford', 'Kamigawa Titanbreach', 'Hartford, USA', 'Star City Games', '2027-06-12', '2027-06-13', 'limited'),
  { id: 'lch-27', kind: 'lch', name: 'Magic Limited Championship', start: '2027-06-18', end: '2027-06-20', formats: ['limited'], platform: 'paper', place: 'Minneapolis, USA', feeds: '2027 World Championship (Top 8)', note: '$500,000 prize pool', source: S.con27, match: ['Limited Championship'] },
  { id: 'rcq-27-2', kind: 'rcq', name: 'RCQ season · Pioneer', start: '2027-07-03', end: '2027-09-26', formats: ['pioneer'], platform: 'paper', feeds: '2027–28 Regional Championships', source: S.op27 },
  { id: 'ac-15', kind: 'ac', name: 'Arena Championship 15', start: '2027-07-10', end: '2027-07-11', formats: ['standard'], platform: 'arena', source: S.arenaQ, match: ['Arena Championship'] },
  spot('spot-27-shizuoka', 'Kamigawa Titanbreach', 'Shizuoka, Japan', 'BIG MAGIC', '2027-07-24', '2027-07-25', 'limited'),
  spot('spot-27-montreal', 'Kamigawa Titanbreach', 'Montreal, Canada', 'Face to Face Games', '2027-07-24', '2027-07-25', 'limited'),
  alcq(3, '2027-07-30', '2027-08-01'),
  { id: 'set-ub-aug', kind: 'set', name: 'Universes Beyond set (not yet announced)', start: '2027-08-06', platform: 'all', note: 'Tabletop release', source: S.sets27 },
  spot('spot-27-dc', 'TBA', 'Washington, D.C., USA', 'Star City Games', '2027-08-14', '2027-08-15', 'limited', true),
  { id: 'pt-vegas', kind: 'pt', name: 'Pro Tour at MagicCon: Las Vegas', start: '2027-08-27', end: '2027-08-29', formats: ['standard', 'limited'], platform: 'paper', place: 'MagicCon: Las Vegas, USA', note: 'Draft and Standard', feeds: '2027 World Championship', source: S.con27, match: ['Pro Tour'] },
  spot('spot-27-utrecht', 'TBA', 'Utrecht, Netherlands', 'Fanfinity', '2027-09-04', '2027-09-05', 'limited', true),
  spot('spot-27-sydney', 'TBA', 'Sydney, Australia', "Let's Play Games", '2027-09-04', '2027-09-05', 'limited', true),
  rc('rc-27-atlanta', 'US', 'Atlanta, Georgia', 'Star City Games', '2027-09-10', '2027-09-12', 'modern', undefined, S.scg27),
  alcq(4, '2027-09-24', '2027-09-26'),

  // ---- Fall 2027 ----
  rc('rc-27-milwaukee', 'US', 'Milwaukee, Wisconsin', 'Star City Games', '2027-10-01', '2027-10-03', 'modern', undefined, S.scg27),
  { id: 'set-zhalfir', kind: 'set', name: 'Zhalfir', start: '2027-10-01', platform: 'all', note: 'Tabletop release', source: S.sets27 },
  spot('spot-27-valencia', 'Zhalfir', 'Valencia, Spain', 'Fanfinity', '2027-10-16', '2027-10-17', 'pioneer'),
  { id: 'ac-16', kind: 'ac', name: 'Arena Championship 16', start: '2027-10-16', end: '2027-10-17', platform: 'arena', note: 'Historic', source: S.arenaQ, match: ['Arena Championship'] },
  spot('spot-27-dfw', 'Zhalfir', 'Dallas–Fort Worth, USA', 'Star City Games', '2027-10-23', '2027-10-24', 'pioneer'),
  alcq(5, '2027-11-12', '2027-11-14'),
  { id: 'set-ub-nov', kind: 'set', name: 'Universes Beyond set (not yet announced)', start: '2027-11-19', platform: 'all', note: 'Tabletop release', source: S.sets27 },
  { id: 'worlds-33', kind: 'worlds', name: 'Magic World Championship 33', start: '2027-12-03', end: '2027-12-05', formats: ['standard', 'limited'], platform: 'paper', place: 'MagicCon: Amsterdam, Netherlands', note: 'Draft and Standard', source: S.con27, match: ['World Championship'] },
  alcq(6, '2027-12-17', '2027-12-19'),
];


// ---------- .ics files (shared by the app and the Worker's /calendar.ics and /calendar/<id>.ics) ----------
const GROUPS = { pt: 'majors', worlds: 'majors', lch: 'majors', rc: 'rc', spot: 'spot', rcq: 'rcq', set: 'sets', bnr: 'sets', rot: 'sets' };
/** The filter group of a kind (everything not listed is MTGO/Arena). */
export const groupOf = kind => GROUPS[kind] || 'online';
const dayNum = key => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 864e5;
const lastOfMonth = key => new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7), 0)).toISOString().slice(0, 10);
const endKey = e => (e.tba ? lastOfMonth(e.start) : e.end || e.start);
const nextDay = key => new Date((dayNum(key) + 1) * 864e5).toISOString().slice(0, 10);
const esc = s => String(s).replace(/[\\,;]/g, m => '\\' + m).replace(/\r?\n/g, '\\n');
const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines over 75 octets are folded (RFC 5545); Apple Calendar is fussy about long DESCRIPTION lines.
function fold(line) {
  const out = []; let cur = '', bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
function vevent(e, now) {
  const lines = ['BEGIN:VEVENT', `UID:${e.id}@the75.gg`, `DTSTAMP:${stamp(now)}`];
  if (e.utc) { const s = new Date(e.utc); lines.push(`DTSTART:${stamp(s)}`, `DTEND:${stamp(new Date(s.getTime() + 9 * 3600000))}`); }
  else lines.push(`DTSTART;VALUE=DATE:${e.start.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${nextDay(endKey(e)).replace(/-/g, '')}`);
  const desc = [e.feeds && `Feeds: ${e.feeds}`, e.note, e.host && `Hosted by ${e.host}`, e.tba && 'Day to be announced', e.source].filter(Boolean).join('\n');
  lines.push(`SUMMARY:${esc(e.kind === 'rc' && e.region ? `RC ${e.region}: ${e.place}` : e.name)}`);
  if (e.place) lines.push(`LOCATION:${esc(e.place)}`);
  lines.push(`DESCRIPTION:${esc(desc)}`, `URL:${e.source}`, 'END:VEVENT');
  return lines;
}
/** A calendar file for these events: timed for online events with a start time, all-day otherwise. */
export function toIcs(list, now = new Date()) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//the75.gg//Competitive calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:the75 · Magic competitive calendar', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H',
    ...list.flatMap(e => vevent(e, now)), 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
/** Events for /calendar.ics: everything not yet over (plus the last 30 days, so a subscribed calendar keeps recent ones),
 *  narrowed by ?show= (group), ?platform= and ?format= like the page. */
export function feedEvents(params, today = new Date().toISOString().slice(0, 10)) {
  const show = params.get('show'), platform = params.get('platform'), format = params.get('format');
  const from = new Date((dayNum(today) - 30) * 864e5).toISOString().slice(0, 10);
  return EVENTS.filter(e => endKey(e) >= from
    && (!show || groupOf(e.kind) === show)
    && (!platform || e.platform === 'all' || e.platform === platform)
    && (!format || (e.formats ? e.formats.includes(format) : e.kind === 'set' || e.kind === 'bnr')));
}
