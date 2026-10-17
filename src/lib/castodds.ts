// Cast odds with real lands, fetches and mana creatures: turns a deck into the goldfish model (lib/castsim.ts) and
// asks, for each spell, how often it can be cast on curve (and a turn early when creatures can ramp).
//
// Exact rules where they matter (fetch targets and thinning, Dryad Arbor's summoning sickness, enters-tapped
// conditions, mana creatures, Badgermole Cub's extra mana and earthbend). Not modeled: mana rocks, ramp spells,
// Treasures, cantrips, mana creatures with conditions or costs, lands whose colors cost mana or need a condition
// (they count only for the mana they make for free, often none), removal of your creatures (shown as a second number
// with creature mana left out).

import type { LandInfo } from './lands';
import { makeModel, type GCard, type Cost, type Enters } from './castsim';
import { pipsOf, BIT } from './exact';

const TYPE_BIT: Record<string, number> = { Plains: 1, Island: 2, Swamp: 4, Mountain: 8, Forest: 16 };
const maskOf = (cs: string) => [...cs].reduce((m, c) => m | (BIT[c] || 0), 0);
const typesOf = (ts?: string[]) => (ts || []).reduce((m, t) => m | (TYPE_BIT[t] || 0), 0);

/** One land (or the land face of a spell/land card) as the model sees it. */
export function landCard(info: LandInfo, qty: number, deckColors: string): GCard {
  if (info.fetch) return { kind: 'fetch', qty, find: { types: typesOf(info.fetch.types), basicOnly: info.fetch.basicOnly, tapped: info.fetch.tapped && !info.fetch.untapIf4, untapIf4: !!info.fetch.untapIf4 } };
  let masks: number[];
  let verge: { extra: number; needs: number } | undefined;
  const C = BIT.C;
  if (info.restricted) masks = [info.colorless ? C : 0];
  else if (info.pathway) masks = [...info.colors].map(c => BIT[c]);
  else if (info.choose) {
    const others = [...deckColors].filter(c => !info.colors.includes(c));
    masks = others.length ? others.map(c => maskOf(info.colors + c)) : [maskOf(info.colors)];
  } else if (info.verge) { masks = [BIT[info.verge.primary]]; verge = { extra: BIT[info.verge.secondary], needs: typesOf(info.verge.needs) }; }
  else masks = [maskOf(info.colors) | (info.colorless ? C : 0)];
  const enters: Enters = info.enters === 'shock' ? 'untapped' : info.enters === 'conditional' ? 'tapped' : info.enters;
  return { kind: 'land', qty, masks, enters, needs: typesOf(info.needs), types: typesOf(info.types), basic: info.basic, creature: !!info.creature, ...(verge ? { verge } : {}) };
}

/** A nonland card as the model sees it: a mana creature, a Badgermole Cub, or nothing. */
export function spellCard(typeLine: string, cost: string, text: string, qty: number): GCard {
  const front = typeLine.split('//')[0];
  if (!/\bCreature\b/.test(front) || /\bLand\b/.test(front)) return { kind: 'blank', qty };
  const x = text.replace(/\([^)]*\)/g, '');
  const amp = x.match(/Whenever you tap a creature for mana, add an additional \{([WUBRG])\}/);
  const c: Cost = { pips: pipsOf(cost), generic: 0 };
  const mv = [...cost.matchAll(/\{([^}]+)\}/g)].reduce((s, m) => s + (/^\d+$/.test(m[1]) ? Number(m[1]) : /^X$/.test(m[1]) ? 0 : 1), 0);
  c.generic = Math.max(0, mv - c.pips.length);
  if (amp && /earthbend/i.test(x)) return { kind: 'amp', qty, cost: c, extra: BIT[amp[1]] };
  // Only a plain, unconditional ability that makes one mana: "{T}: Add {G}." / "{T}: Add {G}, {W}, or {U}." / "{T}: Add
  // one mana of any color." Anything else (restrictions, conditions, "for each", two mana, life costs) is left out.
  for (const line of x.split('\n')) {
    const l = line.trim();
    if (/^\{T\}: Add one mana of any color\.$/.test(l)) return { kind: 'dork', qty, cost: c, prod: maskOf('WUBRG') };
    const m = l.match(/^\{T\}: Add (\{[WUBRGC]\}(?:(?:,| or|, or) \{[WUBRGC]\})*)\.$/);
    if (m) return { kind: 'dork', qty, cost: c, prod: [...m[1].matchAll(/\{([WUBRGC])\}/g)].reduce((mm, s) => mm | BIT[s[1]], 0) };
  }
  return { kind: 'blank', qty };
}

export type OddsQuery = { key: string; X: Cost; t: number; onDraw: boolean; creatures: boolean };
/** X's cost for the model: colored and hybrid pips, the rest generic. */
export function costOf(cost: string, mv: number): Cost {
  const pips = pipsOf(cost);
  return { pips, generic: Math.max(0, mv - pips.length) };
}
export const queryKey = (X: Cost, t: number, onDraw: boolean, creatures: boolean) => `${[...X.pips].sort((a, b) => a - b).join('.')}|${X.generic}|${t}|${onDraw ? 1 : 0}|${creatures ? 1 : 0}`;

export type OddsResult = { p: number; se: number };
/** Run one question. `samples` shuffled games with near-optimal play (the exact solver is the referee in tests). */
export function runQuery(cards: GCard[], q: OddsQuery, samples: number, seed = 12345): OddsResult {
  const m = makeModel(cards, q.X, q.t, q.onDraw, q.creatures);
  const r = m.sample(samples, seed);
  return { p: r.p, se: r.se };
}

/**
 * P(at least T land cards among your kept hand and draws by turn T), London mulligan with Karsten's keep rules.
 * Karsten's targets assume you hit your land drops; multiplying by this puts them on the same footing as the
 * odds above (which count every game).
 */
export function landDropChance(N: number, L: number, T: number, onDraw: boolean): number {
  if (N < 7 + T + 1 || L <= 0) return 0;
  const lnf = [0]; for (let i = 1; i <= N; i++) lnf[i] = lnf[i - 1] + Math.log(i);
  const bin = (n: number, k: number) => (k < 0 || k > n || n < 0 ? 0 : Math.exp(lnf[n] - lnf[k] - lnf[n - k]));
  const S = N - L, draws = onDraw ? T : T - 1;
  let pReach = 1, total = 0;
  for (const stage of [7, 6, 5, 4]) {
    let kept = 0;
    for (let l = 0; l <= 7; l++) {
      const ph = bin(L, l) * bin(S, 7 - l) / bin(N, 7);
      if (!ph) continue;
      const s = 7 - l;
      let bl = 0;
      if (stage === 6) bl = s > 3 ? 0 : 1;
      if (stage === 5) bl = s > 3 ? 0 : s === 3 ? 1 : 2;
      if (stage === 4) bl = s > 3 ? 0 : s === 3 ? 1 : s === 2 ? 2 : 3;
      const after = l - bl;
      const keep = stage === 7 ? l >= 2 && l <= 5 : stage === 4 ? true : after >= 2 && after <= 4;
      if (!keep) continue;
      kept += ph;
      // Draws come from the 53 cards not in the 7-card hand.
      let p = 0;
      for (let x = 0; x <= draws; x++) if (after + x >= T) p += bin(L - l, x) * bin(S - s, draws - x) / bin(N - 7, draws);
      total += pReach * ph * p;
    }
    pReach *= 1 - kept;
  }
  return total;
}

/**
 * Three tiers. 1) Exact, if it finishes within the budget (states) and a few seconds. 2) Sampled games choosing each
 * move with a one-draw-ahead search (matches exact within the ±). Used when mana creatures are in play. 3) If that
 * can't play enough games in time, or there are no mana creatures, sampled games with quick move choices (a sure win
 * with what's in hand, else the most mana and colors next turn): within about half a point of exact on land-only
 * questions, and up to about 2 points low for creature ramp. Its choices can only be worse than the best, so it
 * reads low, never high (`approx`).
 */
export function runOdds(cards: GCard[], q: OddsQuery, budget: number, samples: number, timeLimitMs = Infinity): OddsResult & { exact: boolean; approx?: boolean; n?: number } {
  const m = makeModel(cards, q.X, q.t, q.onDraw, q.creatures);
  const e = m.exact(budget, Math.min(3000, timeLimitMs / 3));
  if (e) return { p: e.p, se: 0, exact: true };
  if (q.creatures && m.hasCreatureMana) {
    const s = m.sample(samples, 12345, 1, timeLimitMs / 3);
    if (s.n >= 3000) return { p: s.p, se: s.se, exact: false, n: s.n };
  }
  const f = makeModel(cards, q.X, q.t, q.onDraw, q.creatures).sample(samples, 12345, 0, timeLimitMs / 2);
  return { p: f.p, se: f.se, exact: false, approx: !!(q.creatures && m.hasCreatureMana), n: f.n };
}

export type OddsSpell = { X: Cost; turn: number };
export type OddsJob = { key: string; base: 'cur' | 'plan'; query: OddsQuery };
/** The questions the Mana panel asks, in the order it asks them (your lands first), without duplicates. */
export function oddsJobs(spells: OddsSpell[], creatureMana: boolean): OddsJob[] {
  const jobs: OddsJob[] = [], seen = new Set<string>();
  const add = (base: 'cur' | 'plan', X: Cost, t: number, onDraw: boolean, creatures: boolean) => {
    if (t < 1) return;
    const key = `${base}|${queryKey(X, t, onDraw, creatures)}`;
    if (seen.has(key)) return;
    seen.add(key);
    jobs.push({ key, base, query: { key, X, t, onDraw, creatures } });
  };
  const sorted = [...spells].sort((a, b) => a.turn - b.turn);
  for (const base of ['cur', 'plan'] as const) {
    for (const s of sorted) for (const d of [false, true]) add(base, s.X, s.turn, d, true);
    if (creatureMana) {
      for (const s of sorted) for (const d of [false, true]) add(base, s.X, s.turn, d, false);
      for (const s of sorted) if (s.turn >= 2) for (const d of [false, true]) add(base, s.X, s.turn - 1, d, true);
    }
  }
  return jobs;
}
