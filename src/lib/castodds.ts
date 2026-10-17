// Cast odds with real lands, fetches and mana creatures: turns a deck into the goldfish model (lib/castsim.ts) and
// asks, for each spell, how often it can be cast on curve (and a turn early when creatures can ramp).
//
// Exact rules where they matter (fetch targets and thinning, Dryad Arbor's summoning sickness, enters-tapped
// conditions, mana creatures, Badgermole Cub's extra mana and earthbend). Not modeled: mana rocks, ramp spells,
// Treasures, cantrips, lands whose colors cost mana or a condition (counted as colorless), removal of your creatures
// (shown as a second number with creature mana left out).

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
  // A plain mana ability that makes one mana: "{T}: Add {G}." / "{T}: Add {G} or {W}." / "any color".
  for (const line of x.split('\n')) {
    const m = line.trim().match(/^\{T\}: Add (.+?)\.$/);
    if (!m) continue;
    if (/one mana of any color/i.test(m[1])) return { kind: 'dork', qty, cost: c, prod: maskOf('WUBRG') };
    const syms = [...m[1].matchAll(/\{([WUBRGC])\}/g)].map(s => s[1]);
    if (syms.length && !/\}\{/.test(m[1])) return { kind: 'dork', qty, cost: c, prod: syms.reduce((mm, s) => mm | BIT[s], 0) };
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

/** Exact if it fits the budget (states), otherwise sampled games with one-draw lookahead. */
export function runOdds(cards: GCard[], q: OddsQuery, budget: number, samples: number): OddsResult & { exact: boolean } {
  const m = makeModel(cards, q.X, q.t, q.onDraw, q.creatures);
  const e = m.exact(budget);
  if (e) return { p: e.p, se: 0, exact: true };
  const s = m.sample(samples, 12345, 1);
  return { p: s.p, se: s.se, exact: false };
}
