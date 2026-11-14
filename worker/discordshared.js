// Shared by Discord /ask's two modules (worker/discordbot.js and worker/discordsite.js), which import this file and not
// each other: player-name matching, and reading events and their decks from MetaScout.
import { SITE } from './seo.js';

export const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'];

/* ---------------- names ---------------- */

export const NICK = {
  mike: ['michael', 'mikey', 'mikael'], mikey: ['michael', 'mike'], nick: ['nicholas', 'nicolas', 'nikolas', 'nickolas', 'niklas', 'nico'], nik: ['nick', 'nicholas', 'nicolas', 'nikolas'], nic: ['nick', 'nicholas', 'nicolas'],
  alex: ['alexander', 'alexandre', 'alessandro', 'alejandro'], chris: ['christopher', 'christian', 'kristopher'], matt: ['matthew', 'mathew', 'matthias'],
  sam: ['samuel', 'samantha'], sammy: ['samuel', 'sam'], javi: ['javier'], fran: ['francisco'], pepe: ['josep', 'jose'], kenny: ['ken', 'kenneth'], nicky: ['nicholas', 'nick'], will: ['william'], bill: ['william'], ben: ['benjamin'], dan: ['daniel'], danny: ['daniel'], dave: ['david'],
  jim: ['james'], jimmy: ['james'], joe: ['joseph'], tom: ['thomas'], tony: ['anthony'], andy: ['andrew'], drew: ['andrew'],
  rob: ['robert'], bob: ['robert'], josh: ['joshua'], jake: ['jacob'], zach: ['zachary', 'zachery'], nate: ['nathan', 'nathaniel'],
  jon: ['jonathan', 'john'], johnny: ['john', 'jonathan'], steve: ['steven', 'stephen'], greg: ['gregory'], pat: ['patrick'],
  rick: ['richard'], ricky: ['richard'], ed: ['edward'], eddie: ['edward'], ken: ['kenneth'], tim: ['timothy'], jeff: ['jeffrey'],
  max: ['maxwell', 'maximilian'], sasha: ['alexander'], ollie: ['oliver'], charlie: ['charles'], gabe: ['gabriel'], liz: ['elizabeth'],
  kate: ['katherine', 'kathryn', 'catherine'], jen: ['jennifer'], jess: ['jessica'], abby: ['abigail'],
};
export const normName = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Edit distance with swaps (Damerau-Levenshtein, optimal string alignment), stopping early past `max`. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v); low = Math.min(low, v);
    }
    if (low > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}
/** American Soundex: names that sound alike share a code (Bishara, Bshra and Beshara are all B260). */
export function soundex(w) {
  const s = normName(w).replace(/[^a-z]/g, '');
  if (!s) return '';
  const code = c => ('bfpv'.includes(c) ? '1' : 'cgjkqsxz'.includes(c) ? '2' : 'dt'.includes(c) ? '3' : c === 'l' ? '4' : 'mn'.includes(c) ? '5' : c === 'r' ? '6' : '');
  let out = s[0].toUpperCase(), last = code(s[0]);
  for (const c of s.slice(1)) {
    const d = code(c);
    if (d && d !== last) out += d;
    if (c !== 'h' && c !== 'w') last = d; // h and w don't separate equal codes; vowels do
  }
  return (out + '000').slice(0, 4);
}

/** How well one typed word fits one word of a name, 0 to 1. */
function wordScore(q, t) {
  if (q === t) return 1;
  if ((NICK[q] || []).includes(t) || (NICK[t] || []).includes(q)) return 0.95;
  let best = 1 - editDistance(q, t, 99) / Math.max(q.length, t.length);
  if (t.startsWith(q)) best = Math.max(best, q.length === 1 ? 0.7 : q.length === 2 ? 0.75 : 0.85); // initials, "Odenh"
  // Sounds the same (Bshra ~ Bishara). Weaker than spelling, and not for short or very different-length words, where
  // Soundex collides too easily (Nick ~ Nass).
  if (q.length >= 4 && Math.abs(q.length - t.length) <= 2 && soundex(q) === soundex(t)) best = Math.max(best, 0.7);
  // Inside a run-together name or handle: "manfeild" in SethManfieldMTG.
  if (q.length >= 4 && t.length >= q.length + 3) {
    let d = 99;
    for (let L = q.length - 1; L <= q.length + 1; L++) for (let i = 0; i + L <= t.length; i++) d = Math.min(d, editDistance(q, t.slice(i, i + L), 2));
    if (d <= 2) best = Math.max(best, 0.85 * (1 - d / q.length));
  }
  return best;
}

/**
 * Every player ranked by how well they fit what was typed, best first, for typing that's far off ("mikee bshra",
 * "odenhimer", "nik o", "mikeybishara"). Each typed word takes its best-fitting word of the name (spelling, sound,
 * nickname, initial), averaged; the whole thing run together is also compared, and usernames count.
 */
export function rankNames(query, people) {
  const words = normName(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const glued = words.join('');
  const seen = new Map();
  for (const p of people) {
    if (!p?.name) continue;
    const forms = [p.name, p.user].filter(Boolean).map(normName).filter(Boolean);
    let best = { score: 0, weakest: 0 };
    for (const f of forms) {
      const toks = f.split(' ');
      const each = words.map(w => Math.max(...toks.map(t => wordScore(w, t))));
      const perWord = each.reduce((a, b) => a + b, 0) / words.length;
      const whole = 1 - editDistance(glued, toks.join(''), 99) / Math.max(glued.length, toks.join('').length);
      // Initials: "AVS" for Alexander von Stange, "JED" for Jean-Emmanuel Depraz.
      if (words.length === 1 && /^[a-z]{2,5}$/.test(glued) && toks.length >= 2 && toks.map(t => t[0]).join('') === glued) {
        if (0.9 > best.score) best = { score: 0.9, weakest: 0.9 };
      }
      // weakest: how well the worst-fitting typed word fits ("Simon Nielson" vs Simon Linabury: the surname doesn't).
      const cand = whole > perWord ? { score: whole, weakest: whole } : { score: perWord, weakest: Math.min(...each) };
      if (cand.score > best.score) best = cand;
    }
    if (best.score > (seen.get(p.name)?.score ?? -1)) seen.set(p.name, best);
  }
  return [...seen].map(([name, b]) => ({ name, score: Math.round(b.score * 100) / 100, weakest: Math.round(b.weakest * 100) / 100 }))
    .sort((a, b) => b.score - a.score);
}

/**
 * The player meant, from what was typed: { name } when one clearly fits best and every typed word fits them,
 * { candidates } when a few are close or only part of the name fits (partial: true; the model asks or says the player
 * isn't there), or { none, did_you_mean }.
 */
export function pickPlayer(query, people, { prefer = [] } = {}) {
  // Typed exactly (name or username): that's who, even if a near-twin is in the field.
  const q = normName(query);
  const exact = [...new Set(people.filter(p => p?.name && (normName(p.name) === q || (p.user && normName(p.user) === q))).map(p => p.name))];
  if (exact.length === 1 && !prefer.length) return { name: exact[0] };
  // The server's own players (the watch list) win close calls: "AVS" is their Alexander von Stange, not a stranger.
  const pref = new Set(prefer.map(normName));
  const ranked = rankNames(query, people)
    .map(r => (pref.has(normName(r.name)) && r.score >= 0.55 ? { ...r, score: Math.min(1.05, Math.round((r.score + 0.15) * 100) / 100) } : r))
    .sort((x, y) => y.score - x.score);
  if (exact.length === 1 && !(ranked[0] && pref.has(normName(ranked[0].name)) && ranked[0].name !== exact[0] && ranked[0].score > 1)) return { name: exact[0] };
  const [a, b] = ranked;
  if (!a || a.score < 0.55) return { none: true, did_you_mean: ranked.filter(r => r.score >= 0.4).slice(0, 3).map(r => r.name) };
  const gap = b ? a.score - b.score : 1;
  const fits = a.weakest >= 0.6; // never pick on a first name alone when the surname they typed fits nobody
  if (fits && ((a.score >= 0.72 && gap >= 0.12) || (a.score >= 0.6 && gap >= 0.2))) return { name: a.name };
  return { candidates: ranked.filter(r => r.score >= Math.max(0.55, a.score - 0.2)).slice(0, 6)
    .map(r => (r.weakest < 0.6 ? { name: r.name, score: r.score, partial: true } : { name: r.name, score: r.score })) };
}
export const CANDIDATES_NOTE = 'No single clear match. If one candidate obviously fits what they typed (sounds the same, a nickname, typos), go with it and say who you took it to be; if a local player fits, prefer them; otherwise ask which one they mean. A candidate marked partial matches only part of what they typed (e.g. the first name): never present it as the answer; say that player doesn’t seem to be in this event and offer it only as a maybe. Then call this tool again with the exact name.';

/* ---------------- data (MetaScout, read-only) ---------------- */

export const enc = encodeURIComponent;
export const quoted = v => `"${String(v).replace(/["\\]/g, '')}"`;
export const inList = ids => enc(`in.(${ids.map(quoted).join(',')})`);
export const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
export const pct = x => (x == null ? null : Math.round(x * 1000) / 10);
export const eventPage = id => `${SITE}/events/${enc(id)}`;
export const playerPage = n => `${SITE}/players/${enc(n)}`;
export const lower = s => String(s || '').toLowerCase();

export async function archNames(get, ids) {
  const want = [...new Set(ids.filter(x => Number.isInteger(x)))];
  if (!want.length) return new Map();
  const rows = await get(`archetypes?id=in.(${want.join(',')})&select=id,name`, 3600);
  return new Map(rows.map(r => [r.id, r.name]));
}

/** An event's decks: by deck id and by lower-case player name, each with a deck label (archetype, else the list name). */
export async function eventDecks(get, id) {
  const rows = await get(`decks?event_id=eq.${enc(id)}&select=id,player,deck_name,archetype_id,finish,record&limit=3000`, 120);
  const names = await archNames(get, rows.map(r => r.archetype_id));
  const list = rows.map(r => ({ ...r, label: names.get(r.archetype_id) || r.deck_name || null }));
  return { list, byId: new Map(list.map(d => [d.id, d])), byPlayer: new Map(list.filter(d => d.player).map(d => [lower(d.player), d])) };
}

// The columns every event lookup reads: who's in it, how far along it is, and its structure.
export const EVENT_COLS = 'id,ext_id,name,date,format,players,source,live:meta->live,round:meta->standings_round,rows:meta->live_standings,'
  + 'structure:meta->structure,rounds_done:meta->rounds_done,started_done:meta->started_done,top_cut:meta->top_cut';
export async function eventRow(get, id) {
  const [ev] = await get(`events?id=eq.${enc(id)}&select=${EVENT_COLS}`, 60);
  return ev || null;
}

/** Wizards' recommended Swiss rounds for n players (Magic Tournament Rules, Appendix E). */
export const mtrRounds = n => (n <= 2 ? 1 : n <= 4 ? 2 : n <= 8 ? 3 : n <= 16 ? 4 : n <= 32 ? 5 : n <= 64 ? 6 : n <= 128 ? 7 : n <= 226 ? 8 : n <= 409 ? 9 : 10);

/**
 * How the event runs: Swiss rounds in total, the cut, a day-two cut and early qualification. From events.meta.structure
 * when it's been entered from the official fact sheet (marked official), else estimated from the player count.
 */
export function structureOf(ev) {
  const st = ev?.structure;
  if (st?.swiss_rounds) return { swiss_rounds: Number(st.swiss_rounds), top_cut: Number(st.top_cut) || 8, cut_after_round: st.cut_after_round ?? null,
    cut_min_points: st.cut_min_points ?? null, early_qualify_wins: st.early_qualify_wins ?? null,
    early_qualify_wins_likely: st.early_qualify_wins ? null : st.early_qualify_wins_likely ?? null, early_qualify_basis: st.early_qualify_basis || null,
    draft_rounds: Array.isArray(st.draft_rounds) ? st.draft_rounds.map(Number) : null,
    official: true, source: st.source || null };
  const n = Number(ev?.players) || (Array.isArray(ev?.rows) ? ev.rows.length : 0);
  if (!n) return null;
  return { swiss_rounds: mtrRounds(n), top_cut: Number(ev?.top_cut) || 8, cut_after_round: null, cut_min_points: null, early_qualify_wins: null, official: false,
    note: 'Estimated from the player count (Wizards’ recommended rounds); big events often run more.' };
}

/**
 * The early Top 8 lock for one player: the number of match wins that locks a seat (confirmed, or the likely number
 * with why), the wins they have, and how many more they need. Null when the event has no early lock.
 */
export function earlyLock(st, wins) {
  if (!st?.official) return null;
  const n = st.early_qualify_wins || st.early_qualify_wins_likely;
  if (!n) return st.swiss_rounds ? { rule: 'A Top 8 seat locks early at a set number of match wins; the number isn’t in the data.' } : null;
  const w = Number(wins) || 0;
  return { wins_to_lock: n, confirmed: !!st.early_qualify_wins, basis: st.early_qualify_wins ? undefined : st.early_qualify_basis, wins_now: w,
    more_wins_needed: Math.max(0, n - w), locked: w >= n };
}

/** Where the event is: rounds finished, whether a round is being played, rounds left. */
export function progressOf(ev) {
  const st = structureOf(ev);
  const done = Math.max(Number(ev?.round) || 0, Number(ev?.rounds_done) || 0);
  const started = Math.max(done, Number(ev?.started_done) || 0);
  return { rounds_finished: done, round_in_progress: started > done ? started : null, total_swiss_rounds: st?.swiss_rounds ?? null,
    swiss_rounds_left: st ? Math.max(0, st.swiss_rounds - done) : null, structure: st };
}

export const eventInfo = ev => ({ id: ev.id, name: ev.name, date: ev.date, format: ev.format, players: ev.players, source: ev.source,
  live: ev.live === true, standings_after_round: ev.round != null ? Number(ev.round) : null, ...progressOf(ev), page: eventPage(ev.id) });

