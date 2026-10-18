// Mana base optimizer: how many lands a deck needs, how many sources of each color, and which lands to play.
// Pure functions (no DOM, no network), tested in tests/unit.mjs.
//
// Built on Frank Karsten's work:
//  - Colored sources: an exact computation of the model in his "How Many Sources Do You Need to Consistently Cast
//    Your Spells? A 2022 Update" (github.com/frankkarsten/MTG-Math, HowManySources2022Update.py): London mulligan
//    with his keep rules, on the play, counting only games where you hit your land drops, and asking for
//    (89 + mana value)% to cast the spell on curve. It reproduces his published tables (112 of 114 cells exactly,
//    the other two off by one where his simulation has noise), and works for any deck size and land count.
//    His adjustments from the same article: gold cards +1 per color plus a combined requirement; hybrid uses
//    combined sources; only untapped sources count for one-drops; fetches count for every color they can find;
//    Pathways and basic-only fetches count fully in two colors and as 2/3 in three or more; spell/land MDFCs count
//    0.8 (non-mythic) or 1 (mythic) source; fragile mana dorks count half a source for spells of mana value 2+.
//  - Land count: lands = 19.59 + 1.90 × average mana value − 0.28 × cheap card draw/ramp (+0.27 with a companion),
//    from his 2022 land-count analysis; spell/land MDFCs count as 0.40 of a land (0.75 if mythic).
//  - Tapped lands: no more than about 3 in an aggro deck with one-drops, about 9 in midrange/control without
//    one-drops; conditional lands count as a fraction of a tapped land.

import { classifyLand, COLORS, BASIC_TYPE, TYPE_COLOR, type Color, type LandInfo } from './lands';
import { FORMATS, type Card, type CardText, type Format } from './types';
import { exactCast, pipsOf, target, BIT, type LandGroup } from './exact';
import { landCard, spellCard, costOf, landDropChance } from './castodds';
import type { GCard, Cost } from './castsim';

/* ---------------- Karsten's model, computed exactly ---------------- */

const lnf = (() => { const t = [0]; for (let i = 1; i <= 320; i++) t[i] = t[i - 1] + Math.log(i); return t; })();
const binom = (n: number, k: number) => (k < 0 || k > n || n < 0 ? 0 : Math.exp(lnf[n] - lnf[k] - lnf[n - k]));

/** P(cast a spell needing k sources of a color by turn T on the play | hit T land drops), with London mulligans. */
export function castChance(N: number, L: number, S: number, T: number, k: number): number {
  S = Math.max(0, Math.min(S, L));
  const sp0 = N - L, g0 = S, o0 = L - S;
  const deck99 = N >= 99;
  let pReach = 1, succ = 0, rel = 0;
  for (const st of (deck99 ? ['free', 7, 6, 5, 4] : [7, 6, 5, 4]) as ('free' | number)[]) {
    let kept = 0;
    for (let sp = 0; sp <= 7; sp++) for (let g = 0; g <= 7 - sp; g++) {
      const o = 7 - sp - g;
      const ph = binom(sp0, sp) * binom(g0, g) * binom(o0, o) / binom(N, 7);
      if (!ph) continue;
      const h = { sp, g, o };
      const bottom = (n: number) => { const bo = Math.min(h.o, n); h.o -= bo; h.g -= Math.min(h.g, n - bo); };
      const lands = () => h.g + h.o;
      let keep: boolean;
      if (st === 'free') keep = lands() >= 3 && lands() <= 5;
      else if (st === 7) keep = lands() >= 2 && lands() <= 5;
      else if (st === 6) { if (h.sp > 3) h.sp--; else bottom(1); keep = lands() >= 2 && lands() <= 4; }
      else if (st === 5) { if (h.sp > 3) h.sp -= 2; else if (h.sp === 3) { bottom(1); h.sp--; } else bottom(2); keep = lands() >= 2 && lands() <= 4; }
      else { if (h.sp > 3) h.sp -= 3; else if (h.sp === 3) { bottom(1); h.sp -= 2; } else if (h.sp === 2) { bottom(2); h.sp--; } else bottom(3); keep = true; }
      if (!keep) continue;
      kept += ph;
      const ls = sp0 - sp, lg = g0 - g, lo = o0 - o, ln = N - 7;
      const d = (deck99 ? 1 : 0) + (T - 1);
      for (let dg = 0; dg <= Math.min(d, lg); dg++) for (let dob = 0; dob <= Math.min(d - dg, lo); dob++) {
        const ds = d - dg - dob; if (ds > ls) continue;
        const pd = binom(lg, dg) * binom(lo, dob) * binom(ls, ds) / binom(ln, d);
        if (h.g + h.o + dg + dob >= T) { const w = pReach * ph * pd; rel += w; if (h.g + dg >= k) succ += w; }
      }
    }
    pReach *= 1 - kept;
  }
  return rel ? succ / rel : 0;
}

const needCache = new Map<string, number>();
/** Sources needed to cast a spell needing k pips of one color on turn T (mana value), in an N-card deck with L lands. */
export function sourcesNeeded(T: number, k: number, N = 60, L = 25): number {
  if (k <= 0) return 0;
  T = Math.max(1, Math.min(Math.round(T), 7), k); // his tables stop at mana value 7; beyond that the conditioning gets extreme
  L = Math.max(k, Math.round(L));
  const key = `${N}/${L}/${T}/${k}`;
  const hit = needCache.get(key); if (hit != null) return hit;
  const th = (89 + Math.min(T, 10)) / 100;
  let out = L;
  for (let S = k; S <= L; S++) if (castChance(N, L, S, T, k) >= th) { out = S; break; }
  needCache.set(key, out);
  return out;
}

/* ---------------- reading a spell's mana ---------------- */

export type Pips = { color: Partial<Record<Color | 'C', number>>; hybrid: [Color, Color][]; phyrexian: number; x: boolean };
export function parseCost(cost: string): Pips {
  const out: Pips = { color: {}, hybrid: [], phyrexian: 0, x: false };
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const s = m[1].toUpperCase();
    if (/^[WUBRGC]$/.test(s)) out.color[s as Color] = (out.color[s as Color] || 0) + 1;
    else if (/^[WUBRG]\/P$/.test(s)) out.phyrexian++;
    else if (/^[WUBRG]\/[WUBRG]$/.test(s)) out.hybrid.push([s[0] as Color, s[2] as Color]);
    else if (s === 'X') out.x = true;
  }
  return out;
}
const mvOf = (cost: string) => [...cost.matchAll(/\{([^}]+)\}/g)].reduce((s, m) => s + (/^\d+$/.test(m[1]) ? +m[1] : m[1] === 'X' ? 0 : /^2\/[WUBRG]$/.test(m[1]) ? 2 : 1), 0);

/** What you usually pay: cost reducers (delve, affinity, "costs {1} less for each…"), madness and free spells are cast
 *  for less than their printed mana value. Returns the cost string and mana value to plan around. */
export function effectiveCost(cost: string, mv: number, text: string): { cost: string; mv: number; why?: string } {
  const madness = text.match(/\bMadness (\{[^—\n(]+\})/);
  if (madness) return { cost: madness[1].trim(), mv: mvOf(madness[1]), why: 'madness' };
  const strip = (n: number) => { // drop n generic mana from the cost
    let left = n;
    const out = cost.replace(/\{(\d+)\}/, (_, g) => { const v = Math.max(0, +g - left); left = Math.max(0, left - +g); return v ? `{${v}}` : ''; });
    return { cost: out, mv: Math.max(1, mv - n + left) };
  };
  if (/\bDelve\b/.test(text)) return { ...strip(4), why: 'delve' };
  if (/\bAffinity for\b/i.test(text)) return { ...strip(4), why: 'affinity' };
  if (/This spell costs \{1\} less to cast for each/i.test(text)) return { ...strip(3), why: 'cost reduction' };
  if (/\b(Improvise|Convoke)\b/.test(text)) return { ...strip(2), why: 'convoke/improvise' };
  return { cost, mv };
}

/** X spells are planned as if cast with X = 2. */
export const X_ASSUMED = 2;

/** The faces you cast: front of MDFCs/adventures, both halves of split cards and spell/spell MDFCs. */
function castableFaces(card: Card, text?: CardText): { name: string; cost: string; mv: number }[] {
  return rawFaces(card, text).map(f => { const e = effectiveCost(f.cost, f.mv, f.text); return { name: f.name, cost: e.cost, mv: e.mv + (/\{X\}/.test(e.cost) ? X_ASSUMED : 0) }; });
}
function rawFaces(card: Card, text?: CardText): { name: string; cost: string; mv: number; text: string }[] {
  const faces = text?.faces;
  if (faces?.length) {
    const spellFaces = faces.filter(f => f.m && !/\bLand\b/.test(f.t));
    if (card.k === 'split' || (card.k === 'modal_dfc' && spellFaces.length === 2)) return spellFaces.map(f => ({ name: f.n, cost: f.m, mv: mvOf(f.m), text: f.x }));
    if (card.k === 'adventure') return spellFaces.map(f => ({ name: f.n, cost: f.m, mv: mvOf(f.m), text: f.x }));
    const f0 = faces[0];
    return f0.m ? [{ name: f0.n, cost: f0.m, mv: mvOf(f0.m), text: f0.x }] : [];
  }
  return card.m ? [{ name: card.n, cost: card.m, mv: card.v, text: text?.x || '' }] : [];
}

/* ---------------- inputs and outputs ---------------- */

export type DeckCard = { name: string; qty: number; card: Card; text?: CardText; rarity?: string };
export type ArchRef = {
  id: number; name: string; decks: number; similarity: number;
  lands: { name: string; incl: number; avg: number }[];
  /** Average number of lands in the archetype's lists (incl × avg copies, lands only). */
  landCount: number;
  /** The archetype's nonland cards with their weight (incl × avg copies), for comparing curves. */
  spells?: { card: Card; text?: CardText; weight: number; rarity?: string }[];
};
export type Options = {
  fetches: boolean; shocks: boolean;
  /** How often each land shows up in winning lists across the format (0–1), for decks no archetype matches. */
  prior?: Map<string, number>;
};

export type Requirement = {
  kind: 'color' | 'untapped' | 'either';
  colors: (Color | 'C')[];
  needed: number;
  drivenBy: string;
  current: number;
  recommended: number;
};
export type LandPick = { name: string; qty: number; category: string; colors: string; reason: string; current: number };
export type ManaReport = {
  deckSize: number;
  colors: Color[];
  spells: number;
  avgMv: number;
  cheapDraw: string[];
  dorks: string[];
  mdfcs: { name: string; qty: number; land: number; source: number }[];
  lands: { current: number; mdfcCredit: number; formula: number; recommended: number; archetype?: number; basis: 'formula' | 'archetype'; archAdjust: number };
  requirements: Requirement[];
  exceptions: string[];
  tapped: { current: number; recommended: number; limit: number };
  picks: LandPick[];
  changes: { add: { name: string; qty: number }[]; remove: { name: string; qty: number }[] };
  archetype?: ArchRef;
  consider: { name: string; incl: number; avg: number; note: string }[];
  notes: string[];
  /** Every card with 2+ copies: Karsten's rule-of-thumb verdict and its exact odds to cast on curve. */
  cards: CardOdds[];
  /** The deck as the goldfish model sees it (lib/castodds.ts), for the cast-odds worker. */
  sim: SimInput;
};
export type SimSpell = { name: string; cost: string; turn: number; qty: number; X: Cost; permanent: boolean;
  /** Karsten's target turned into "share of all games" for each mana base and play/draw. */
  bar: { play: number; draw: number; planPlay: number; planDraw: number } };
export type SimInput = { current: GCard[]; plan: GCard[]; spells: SimSpell[]; creatureMana: string[] };
export type CardOdds = {
  name: string; cost: string; turn: number; qty: number; target: number;
  karsten: boolean;          // passes Karsten's source counts with your current lands
  play: number; draw: number; // exact odds with your current lands
  planPlay: number; planDraw: number; // exact odds with the recommended lands
  planKarsten: boolean;
};

const isLandCard = (c: Card) => /\bLand\b/.test((c.t.split('//')[0] || '').trim());
const isMdfcLand = (c: Card) => c.k === 'modal_dfc' && !isLandCard(c) && /\/\/.*\bLand\b/.test(c.t);
const legalIn = (c: Card, f: Format) => { const v = c.l[FORMATS.indexOf(f)]; return v === 'l' || v === 'r'; };
const textOf = (t?: CardText) => (t?.faces ? t.faces[0].x : t?.x) || '';

/** Karsten's "cheap card draw or mana ramp": nonland, mana value 2 or less, and the card itself draws, looks at cards,
 *  or makes/finds mana when cast or played. Triggered and conditional draws (Orcish Bowmasters, Psychic Frog,
 *  Ragavan, Clue tokens) don't count. */
export function isCheapDrawOrRamp(c: Card, text?: CardText): boolean {
  if (isLandCard(c) || isMdfcLand(c) || c.v > 2) return false;
  const x = textOf(text).replace(/\([^)]*\)/g, '');
  const spell = /\b(Instant|Sorcery)\b/.test(c.t.split('//')[0]);
  const effect = /\bdraws? (?:a|two|three) cards?\b|\bdraw a card\b|look at the top (?:two|three|four) cards|\bscry 2\b|\bsurveil 2\b|search your library for an? (?:basic )?land|Add \{|Add (?:one|two) mana/i;
  if (spell) return effect.test(x) && !/^\s*Whenever/im.test(x);
  // Permanents: an enters-the-battlefield draw/ramp, a mana ability, or a cheap sacrifice-to-draw (Mishra's Bauble).
  return /^When (?:this|[^,]+?) enters[^.]*?(?:draw|search your library for an? (?:basic )?land|Treasure)/im.test(x)
    || /^\{T\}: Add /m.test(x) || /^\{T\}, Sacrifice [^:]+: Add /m.test(x)
    || /^(?:\{\d\}, )?\{T\}, Sacrifice (?:this|it)[^:]*: [^.]*draw a card/im.test(x);
}

/** A one-mana creature that taps for mana (Karsten: half a source for spells of mana value 2+). */
function dorkColors(c: Card, text?: CardText): string {
  if (c.v !== 1 || !/\bCreature\b/.test(c.t)) return '';
  const x = textOf(text);
  if (/\{T\}: Add one mana of any color/i.test(x)) return 'WUBRG';
  const m = x.match(/\{T\}: Add ((?:\{[WUBRG]\}(?:,? (?:or )?)?)+)/);
  return m ? [...m[1].matchAll(/\{([WUBRG])\}/g)].map(x => x[1]).join('') : '';
}

/** Spell/land MDFC value (Karsten): as a land 0.40 (mythic 0.75); as a color source 0.8 (mythic 1). */
export const mdfcValue = (rarity?: string) => (rarity === 'm' ? { land: 0.75, source: 1 } : { land: 0.4, source: 0.8 });

/* ---------------- land pool ---------------- */

export type PoolLand = { card: Card; info: LandInfo };
export function buildPool(cards: Card[], texts: Record<string, CardText>, format: Format): PoolLand[] {
  const out: PoolLand[] = [];
  for (const c of cards) {
    if (!/\bLand\b/.test(c.t) || !legalIn(c, format)) continue;
    const t = texts[c.i];
    const info = classifyLand({ n: c.n, t: c.t, x: t?.x, pm: c.pm, k: c.k, f: t?.faces?.map(f => ({ n: f.n, t: f.t, m: f.m, x: f.x })) });
    if (info) out.push({ card: c, info });
  }
  return out;
}

type Base = Map<string, { info: LandInfo; qty: number; src?: number }>;

/** Context for counting sources: deck size, colors, and how many colors have heavy requirements. */
type Ctx = { N: number; nColors: number; nHeavy: number };

/** Sources of `color` from one copy of a land, given the rest of the mana base. `untapped` = for turn one. */
function landSource(l: LandInfo, color: Color | 'C', base: Base, ctx: Ctx, untapped: boolean): number {
  const live = (e: LandInfo) => ['untapped', 'shock', 'fast'].includes(e.enters);
  if (color === 'C') return l.colorless && (!untapped || live(l)) ? 1 : 0;
  if (l.restricted) return 0;
  if (untapped && !live(l)) return 0;
  // Karsten: Pathways and basic-only fetches are full sources in two colors, about 2/3 when three or more colors
  // all have heavy requirements.
  const partial = ctx.nHeavy >= 3 ? 2 / 3 : 1;
  if (l.fetch) {
    if (untapped && l.fetch.tapped) return 0;
    for (const { info, qty } of base.values()) {
      if (!qty || info.fetch || !info.colors.includes(color)) continue;
      if (l.fetch.basicOnly && !info.basic) continue;
      if (untapped && !live(info)) continue; // fetching a tapped land doesn't cast a one-drop
      if (info.types.some(t => l.fetch!.types.includes(t))) return l.fetch.basicOnly ? partial : 1;
    }
    return 0;
  }
  if (!l.colors.includes(color)) {
    // Mana that costs something or depends on a condition (Cabal Coffers, filter lands, counter lands, Spire of
    // Industry): partial credit, none on turn one.
    if (l.gated?.colors.includes(color)) return untapped ? 0 : l.gated.value;
    return l.choose ? (ctx.nColors === 2 ? 1 : 1 / Math.max(1, ctx.nColors - 1)) : 0;
  }
  if (l.pathway) return partial;
  // Verge: the second color needs a land of the right type. Exact chance of having one, given you drew the Verge
  // (the question Karsten's VergeLands.py asks): by turn three, or in the opening hand for turn-one targets.
  if (l.verge && l.verge.secondary === color) {
    let t = 0;
    for (const { info, qty } of base.values()) if (info !== l && info.types.some(x => l.verge!.needs.includes(x))) t += qty;
    const others = untapped ? 6 : 8;
    return Math.round((1 - binom(ctx.N - 1 - t, others) / binom(ctx.N - 1, others)) * 100) / 100;
  }
  return 1;
}

/** How much of a "tapped land" one copy is, for Karsten's tapped-land limit. */
function tapWeight(l: LandInfo, deckTypes: Set<string>, basics: number): number {
  if (l.fetch) return l.fetch.tapped ? 1 : 0;
  switch (l.enters) {
    case 'tapped': return 1;
    case 'slow': return 0.5;
    case 'battle': return basics >= 8 ? 0.35 : 0.6;
    case 'check': case 'reveal': return l.needs?.some(t => deckTypes.has(t)) ? 0.25 : 0.75;
    case 'conditional': return 0.5;
    default: return 0;
  }
}

/* ---------------- analysis ---------------- */

export function analyzeMana(deck: DeckCard[], format: Format, pool: PoolLand[], opts: Options, arch?: ArchRef): ManaReport {
  const notes: string[] = [];
  const main = deck.filter(d => d.qty > 0);
  // Every supported format is 60-card constructed: a short list (spells only, or still being built) is planned as the
  // 60-card deck it will become, with the missing cards as lands to add.
  const N = Math.max(60, main.reduce((s, d) => s + d.qty, 0));
  const lands = main.filter(d => isLandCard(d.card));
  const mdfcs = main.filter(d => isMdfcLand(d.card));
  const spells = main.filter(d => !isLandCard(d.card));
  const pureSpells = spells.filter(d => !isMdfcLand(d.card));
  const nSpells = pureSpells.reduce((s, d) => s + d.qty, 0);

  // Faces you cast, with their pips.
  let faces = spells.flatMap(d => castableFaces(d.card, d.text).map(f => ({ ...f, qty: d.qty, pips: parseCost(f.cost), permanent: !/\b(Instant|Sorcery)\b/.test(d.card.t.split('//')[0]) })));
  const colorSet = new Set<Color>();
  for (const f of faces) for (const c of Object.keys(f.pips.color)) if (c !== 'C') colorSet.add(c as Color);
  // A color with no sources in the deck (and none in the archetype's lands, when one matched) isn't being cast for:
  // Karsten says to ignore costs you never pay (Sneaky Snacker in Red Madness comes back from the graveyard).
  const landProduces = (c: Color) => lands.some(d => (d.card.pm || '').includes(c) || /\bLand\b/.test(d.card.t) && new RegExp(`\\b${BASIC_TYPE[c]}\\b`).test(d.card.t)) || mdfcs.some(d => (d.card.pm || '').includes(c));
  // Hybrid-only colors: whichever of the two the lands make (both if they make both).
  for (const f of faces) for (const [a, b] of f.pips.hybrid) if (!colorSet.has(a) && !colorSet.has(b)) {
    const made = [a, b].filter(c => landProduces(c));
    (made.length ? made : [a]).forEach(c => colorSet.add(c));
  }
  const archProduces = (c: Color) => !!arch && arch.similarity >= 0.35 && arch.lands.reduce((s, l) => s + (pool.find(p => p.card.n === l.name)?.info.colors.includes(c) ? l.incl * l.avg : 0), 0) >= 3;
  const ignored: Color[] = [];
  if (lands.length) for (const c of [...colorSet]) if (!landProduces(c) && !archProduces(c)) { colorSet.delete(c); ignored.push(c); }
  if (ignored.length) {
    const names = [...new Set(faces.filter(f => ignored.some(c => f.pips.color[c])).map(f => f.name))];
    notes.push(`Your lands make no ${ignored.map(c => BASIC_TYPE[c].replace(/s$/, '')).join(' or ')} mana${arch && arch.similarity >= 0.35 ? ` and neither do ${arch.name} lists` : ''}, so ${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} treated as not cast for ${names.length === 1 ? 'its' : 'their'} mana cost.`);
    faces = faces.filter(f => !ignored.some(c => f.pips.color[c]));
  }
  const colors = COLORS.filter(c => colorSet.has(c));
  const deckTypes = new Set(colors.map(c => BASIC_TYPE[c]));

  // Land count.
  const mvSum = pureSpells.reduce((s, d) => s + d.qty * (castableFaces(d.card, d.text)[0]?.mv ?? d.card.v), 0);
  const avgMv = nSpells ? mvSum / nSpells : 0;
  const cheap = pureSpells.filter(d => isCheapDrawOrRamp(d.card, d.text));
  const cheapN = cheap.reduce((s, d) => s + d.qty, 0);
  const formula = (19.59 + 1.90 * avgMv - 0.28 * cheapN) * (N / 60);
  const mdfcInfo = mdfcs.map(d => ({ d, v: mdfcValue(d.rarity) }));
  const mdfcCredit = mdfcInfo.reduce((s, x) => s + x.d.qty * x.v.land, 0);
  const currentLands = lands.reduce((s, d) => s + d.qty, 0);
  let recommended = Math.max(0, Math.round(formula - mdfcCredit));
  const archCount = arch && arch.similarity >= 0.35 && arch.landCount ? Math.round(arch.landCount * 10) / 10 : undefined;
  // Matched archetype: start from what its winning lists run, then move by Karsten's slopes for how this deck's curve,
  // cheap card draw and MDFCs differ from theirs. Winning lists already account for free spells, cost reduction and
  // the like that no formula sees.
  let landBasis: 'formula' | 'archetype' = 'formula';
  let archAdjust = 0;
  if (arch && arch.similarity >= 0.5 && arch.landCount && arch.spells?.length) {
    const w = arch.spells.filter(x => !isMdfcLand(x.card));
    const wSum = w.reduce((s, x) => s + x.weight, 0) || 1;
    const aMv = w.reduce((s, x) => s + x.weight * (castableFaces(x.card, x.text)[0]?.mv ?? x.card.v), 0) / wSum;
    const aCheap = w.filter(x => isCheapDrawOrRamp(x.card, x.text)).reduce((s, x) => s + x.weight, 0);
    const aMdfc = arch.spells.filter(x => isMdfcLand(x.card)).reduce((s, x) => s + x.weight * mdfcValue(x.rarity).land, 0);
    archAdjust = Math.max(-2, Math.min(2, (1.90 * (avgMv - aMv) - 0.28 * (cheapN - aCheap)) * (N / 60) - (mdfcCredit - aMdfc)));
    recommended = Math.max(0, Math.round(arch.landCount + archAdjust));
    landBasis = 'archetype';
  }
  const Lmodel = Math.max(14, Math.round(recommended + mdfcCredit));

  // Requirements (Karsten): the most demanding spell with 2+ copies sets each one; 1-ofs are listed, not built around.
  type Req = { kind: Requirement['kind']; colors: (Color | 'C')[]; needed: number; by: string; t?: number };
  const reqs = new Map<string, Req>();
  const exceptions: { label: string; needed: number; kind: Req['kind']; cs: string }[] = [];
  const soft = new Map<string, Req>();
  const bump = (kind: Req['kind'], cs: (Color | 'C')[], needed: number, by: string, qty: number, t = 9) => {
    const key = kind + ':' + [...cs].sort().join('');
    const cur = reqs.get(key);
    if (qty < 2) {
      if (!cur || needed > cur.needed) exceptions.push({ label: `${by}: ${needed} ${kind === 'untapped' ? 'untapped ' : ''}${cs.join('/')} sources`, needed, kind, cs: [...cs].sort().join('') });
      // One-ofs don't set the target (Karsten), but a color you still cast keeps a few sources: a soft target worth a
      // fraction of a real one, so splash lands stay when they're cheap.
      if (kind === 'color') { const sk = 'soft:' + cs.join(''); const sc = soft.get(sk); const n = Math.min(needed, Math.ceil(needed * 0.6)); if (!sc || n > sc.needed) soft.set(sk, { kind, colors: cs, needed: n, by }); }
      return;
    }
    if (!cur || needed > cur.needed) reqs.set(key, { kind, colors: cs, needed, by, t });
  };
  for (const f of faces) {
    const label = `${f.name} (${f.cost.replace(/[{}]/g, '')})`;
    const T = Math.max(1, f.mv);
    const single = (Object.entries(f.pips.color) as [Color | 'C', number][]);
    // Hybrid: payable by either color; if the deck plays only one of them, it's that color.
    const hybridEither: [Color, Color][] = [];
    for (const [a, b] of f.pips.hybrid) {
      // Payable with either color: an "either" target when the deck makes both, else the one it makes.
      const pa = colors.includes(a) || landProduces(a), pb = colors.includes(b) || landProduces(b);
      if (pa && !pb) single.push([a, 1]);
      else if (pb && !pa) single.push([b, 1]);
      else hybridEither.push([a, b]);
    }
    const merged = new Map<Color | 'C', number>(); for (const [c, k] of single) merged.set(c, (merged.get(c) || 0) + k);
    const realColors = [...merged.keys()].filter(c => c !== 'C') as Color[];
    const gold = realColors.length >= 2 ? 1 : 0;
    for (const [c, k] of merged) {
      bump('color', [c], Math.min(Lmodel, sourcesNeeded(T, k, N, Lmodel) + (c === 'C' ? 0 : gold)), label, f.qty, T);
      if (T === 1 && f.permanent) bump('untapped', [c], sourcesNeeded(1, 1, N, Lmodel), label, f.qty);
    }
    if (gold) { const total = realColors.reduce((s, c) => s + (merged.get(c) || 0), 0); bump('either', realColors, Math.min(Lmodel, sourcesNeeded(T, total, N, Lmodel) + 1), label, f.qty); }
    for (const [a, b] of hybridEither) bump('either', [a, b], sourcesNeeded(T, f.pips.hybrid.length, N, Lmodel), label, f.qty);
  }
  // A gold "either" requirement is satisfied if it's no more than the larger single-color one.
  // Soft targets only for colors no real target covers.
  const softList = [...soft.values()].filter(r => ![...reqs.values()].some(q => q.kind === 'color' && q.colors[0] === r.colors[0]));
  const reqList = [...reqs.values()].sort((a, b) => ({ color: 0, untapped: 1, either: 2 }[a.kind] - { color: 0, untapped: 1, either: 2 }[b.kind]) || (COLORS.indexOf(a.colors[0] as Color) - COLORS.indexOf(b.colors[0] as Color)));

  // Nonland sources: fragile mana dorks count half a source for spells of mana value 2+ (only for "color" needs at T>=2).
  const dorks = pureSpells.map(d => ({ d, cs: dorkColors(d.card, d.text) })).filter(x => x.cs);
  // Karsten: only for spells of mana value 2+, and only if the dork itself is castable on turn one (enough untapped
  // sources of its color; we ask for 80% of the one-drop target).
  const dorkBonus = (c: Color | 'C', base: Base) => {
    if (c === 'C' || !dorks.length) return 0;
    const need1 = 0.8 * sourcesNeeded(1, 1, N, Lmodel);
    return dorks.reduce((s, x) => {
      if (!x.cs.includes(c)) return s;
      const untapped = Math.max(...x.cs.split('').map(dc => [...base.values()].reduce((t, v) => t + v.qty * landSource(v.info, dc as Color, base, ctx, true), 0)));
      return untapped >= need1 ? s + 0.5 * x.d.qty : s;
    }, 0);
  };

  // Base helpers.
  const nColors = colors.length;
  const heavy = new Set([...reqs.values()].filter(r => r.kind === 'color' && r.colors[0] !== 'C' && r.needed >= 10).map(r => r.colors[0]));
  const ctx: Ctx = { N, nColors, nHeavy: heavy.size };
  const toBase = (entries: [string, LandInfo, number][]): Base => new Map(entries.map(([n, info, qty]) => [n, { info, qty }]));
  const mdfcBase: [string, LandInfo, number, number][] = [];
  for (const { d, v } of mdfcInfo) {
    const info = classifyLand({ n: d.card.n, t: d.card.t, pm: d.card.pm, k: d.card.k, f: d.text?.faces?.map(f => ({ n: f.n, t: f.t, m: f.m, x: f.x })) });
    if (info) mdfcBase.push([d.card.n, info, d.qty, v.source]);
  }
  // A fetch is only as good as what's left to fetch: for each color, fetches count for at most 2× the fetchable
  // lands that make that color (winning lists pair about 8 fetches with 4–6 targets).
  const FETCH_PER_TARGET = 2;
  const sources = (base: Base, r: Req | Requirement): number => {
    let s = 0;
    const colorsFor = r.kind === 'either' ? r.colors : [r.colors[0]];
    const untapped = r.kind === 'untapped';
    let fetchSum = 0;
    const targets = new Set<string>();
    for (const [name, { info, qty }] of base) {
      if (info.fetch) {
        const v = Math.max(...colorsFor.map(c => landSource(info, c, base, ctx, untapped)));
        if (v > 0) {
          fetchSum += qty * v;
          for (const [tn, t] of base) if (!t.info.fetch && (!info.fetch.basicOnly || t.info.basic) && t.info.types.some(x => info.fetch!.types.includes(x)) && colorsFor.some(c => t.info.colors.includes(c))) targets.add(tn);
        }
        continue;
      }
      s += qty * Math.max(...colorsFor.map(c => landSource(info, c, base, ctx, untapped)));
      void name;
    }
    const targetCopies = [...targets].reduce((t, n) => t + (base.get(n)?.qty || 0), 0);
    s += Math.min(fetchSum, FETCH_PER_TARGET * targetCopies);
    for (const [, info, qty, w] of mdfcBase) if (!untapped || ['untapped', 'shock'].includes(info.enters)) s += qty * w * Math.max(...colorsFor.map(c => landSource(info, c, base, ctx, untapped)));
    if (r.kind === 'color' && ((r as Req).t ?? 9) >= 2) s += dorkBonus(r.colors[0], base);
    return Math.round(s * 10) / 10;
  };

  // Current mana base.
  const curEntries: [string, LandInfo, number][] = [];
  const unknown: string[] = [];
  for (const d of lands) {
    const info = pool.find(p => p.card.i === d.card.i)?.info || classifyLand({ n: d.card.n, t: d.card.t, x: d.text?.x, pm: d.card.pm, k: d.card.k, f: d.text?.faces?.map(f => ({ n: f.n, t: f.t, m: f.m, x: f.x })) });
    if (info) curEntries.push([d.card.n, info, d.qty]); else unknown.push(d.card.n);
  }
  const curBase = toBase(curEntries);
  const basicsIn = (b: Base) => [...b.values()].filter(v => v.info.basic).reduce((s, v) => s + v.qty, 0);
  const tappedIn = (b: Base) => { const bs = basicsIn(b); return Math.round([...b.values()].reduce((s, v) => s + v.qty * tapWeight(v.info, deckTypes, bs), 0) * 10) / 10; };

  // Karsten's tapped-land limit: ~3 for aggro decks with one-drops, ~9 for decks without them.
  const oneDrops = faces.filter(f => f.mv === 1 && Object.keys(f.pips.color).length).reduce((s, f) => s + f.qty, 0);
  const lowCurve = pureSpells.filter(d => (castableFaces(d.card, d.text)[0]?.mv ?? 9) <= 2).reduce((s, d) => s + d.qty, 0) / Math.max(1, nSpells);
  const tapLimit = oneDrops >= 8 ? 3 : oneDrops >= 4 ? 4 : oneDrops >= 1 ? 6 : lowCurve > 0.45 ? 6 : 9;

  // Archetype lands: in at least half of winning lists → keep; 20–50% → offered as options.
  const archOk = arch && arch.similarity >= 0.35 ? arch : undefined;
  const archCore = new Map<string, number>();
  const share = (n: string) => archOk?.lands.find(l => l.name === n)?.incl || 0;
  const strongArch = !!archOk && archOk.similarity >= 0.5;
  const consider: ManaReport['consider'] = [];
  // An archetype can span color variants (Living End in three or four colors), so only lands that fit this deck count.
  // A fetch fits if it can find any land type the deck uses (Bloodstained Mire finds Steam Vents in Izzet).
  const fits = (i: LandInfo) => i.fetch ? i.fetch.types.some(t => deckTypes.has(t))
    : !i.colors || i.anyColor ? true : i.colors.split('').every(c => colors.includes(c as Color)) || !!(i.choose && colors.includes(i.colors as Color));
  if (archOk) for (const l of archOk.lands) {
    const p = pool.find(x => x.card.n === l.name);
    if (!p || p.info.basic || !fits(p.info)) continue;
    if (l.incl >= 0.5) archCore.set(l.name, Math.max(1, Math.round(l.avg)));
    else if (l.incl >= 0.2) consider.push({ name: l.name, incl: l.incl, avg: l.avg, note: p.info.utility[0] || p.info.category });
  }

  // Deck mechanics that change which lands are best.
  const allText = spells.map(d => textOf(d.text) + ' ' + (d.text?.faces?.map(f => f.x).join(' ') || '')).join('\n');
  const syn = {
    fetch: /\blandfall\b|whenever a land (?:you control )?enters|land cards? (?:in|from) your graveyard|\bdelirium\b|card types among cards in your graveyard|\bthreshold\b|sacrifice a land|lands? (?:were |was )?put into your graveyard/i.test(allText),
    domain: /basic land types among lands you control|\bdomain\b/i.test(allText),
    moon: /Nonbasic lands are Mountains/i.test(allText),
    snow: /\{S\}|\bsnow\b/i.test(allText) || spells.some(d => /\bSnow\b/.test(d.card.t)),
    artifacts: /\bAffinity for artifacts\b|\bmetalcraft\b|for each artifact you control|artifacts you control|\bImprovise\b/i.test(allText),
  };
  if (syn.fetch) notes.push('Your deck cares about lands entering or lands in the graveyard, so fetch lands get extra weight.');
  if (syn.domain) notes.push('Domain: lands with basic land types (triomes, shocks) get extra weight.');
  if (syn.moon) notes.push('You play Blood Moon effects, so basics get extra weight.');
  if (syn.artifacts) notes.push('Your deck counts artifacts, so artifact lands get extra weight.');

  const needsColorless = faces.some(f => f.pips.color.C);
  // Candidate lands.
  const inDeck = new Set(lands.map(d => d.card.n));
  const UTILITY_OK = new Set(['Creature land', 'Horizon land', 'Triome', 'Surveil land', 'Gain land', 'Scry land', 'Verge', 'Fast land', 'Slow land', 'Check land', 'Reveal land', 'Battle land', 'Pain land', 'Thriving land']);
  const ANY_OK = /^(Mana Confluence|City of Brass|Starting Town)$/;
  const cands = pool.filter(p => {
    const i = p.info, n = p.card.n;
    if (archCore.has(n)) return true;
    if (share(n) >= 0.2 && fits(i) && !i.mdfc) return true;
    if (!strongArch && (opts.prior?.get(n) || 0) >= 0.08 && fits(i) && !i.mdfc && !i.restricted && (!i.utility.length || UTILITY_OK.has(i.category) || (opts.prior?.get(n) || 0) >= 0.15)) return opts.fetches || i.category !== 'Fetch land' ? (opts.shocks || i.category !== 'Shock land') : false;
    if (inDeck.has(n) && (fits(i) || (i.utility.length && !i.colors))) return true;
    if (needsColorless && i.colorless && !i.colors && !i.mdfc && (i.basic || !i.utility.length || /Eldrazi|colorless/i.test(i.utility.join(' ')))) return true;
    if (i.mdfc || i.restricted) return false;
    if (!opts.fetches && (i.category === 'Fetch land')) return false;
    if (!opts.shocks && i.category === 'Shock land') return false;
    if (i.basic) return i.colors.length === 1 && colors.includes(i.colors as Color) && (/^Snow-Covered/.test(n) ? syn.snow : !syn.snow);
    if (i.utility.length && !UTILITY_OK.has(i.category)) return false;
    if (i.fetch) return (i.fetch.basicOnly ? /^(Prismatic Vista|Fabled Passage)$/.test(n) : i.fetch.types.filter(t => deckTypes.has(t)).length >= 2) && nColors >= 2;
    if (i.anyColor) return nColors >= 3 && ANY_OK.test(n);
    if (i.choose) return colors.includes(i.colors as Color) && nColors >= 2;
    if (i.artifact && syn.artifacts) return !i.colors || i.colors.split('').every(c => colors.includes(c as Color));
    const cs = i.colors.split('') as Color[];
    return cs.length >= 2 && cs.every(c => colors.includes(c)) && !['Bounce land', 'Tapped dual'].includes(i.category);
  });

  // Score: unmet requirements dominate, then tapped lands over the limit, then small per-land costs.
  const perLand = (n: string, i: LandInfo) => {
    let c = 0;
    if (i.enters === 'shock') c += 0.06;
    if (i.painPerUse) c += 0.1;
    if (i.fetch) c += 0.03 * i.fetch.life;
    if (i.colorless && !i.colors && !i.basic) c += 0.3;
    if (i.enters === 'fast') c += 0.06 * (1 - lowCurve);
    c += tapWeight(i, deckTypes, 10) * 0.15;
    if (i.utility.length && !i.basic && i.colors.split('').some(x => colors.includes(x as Color))) c -= 0.04;
    c -= share(n) * 0.25;
    if (archCore.has(n)) c -= 0.6;
    // Format-wide popularity: matters most when no archetype matched.
    // Format popularity only breaks ties between nonbasic lands; it never outweighs basics.
    if (!strongArch && !i.basic) c -= (opts.prior?.get(n) || 0) * 0.15;
    // With a strong archetype match, lands its winning lists don't play lose ties to ones they do.
    if (archOk && archOk.similarity >= 0.5 && !share(n)) c += 0.12;
    if (syn.fetch && i.fetch) c -= 0.3;
    if (syn.domain && !i.basic) c -= 0.08 * Math.max(0, i.types.length - 1);
    if (syn.moon && !i.basic) c += 0.25;
    if (syn.snow && i.basic) c += 0.02;
    if (syn.artifacts && i.artifact) c -= 0.25;
    return c;
  };
  const evaluate = (b: Base) => {
    let score = 0;
    for (const r of reqList) { const short = Math.max(0, r.needed - sources(b, r)); score += 4 * short + short * short; }
    for (const r of softList) { const short = Math.max(0, r.needed - sources(b, r)); score += 0.6 * short; }
    for (const r of reqList.filter(r => r.kind === 'color')) score -= Math.min(3, Math.max(0, sources(b, r) - r.needed)) * 0.03;
    const over = Math.max(0, tappedIn(b) - tapLimit); score += 3 * over + over * over;
    // Basics floor: weighted above a missing color source, so only an impossible color target can push below it.
    score += 12 * Math.max(0, basicFloor - basicsIn(b));
    for (const c of basicColors) if (![...b.values()].some(v => v.info.basic && v.info.colors === c)) score += 12;
    for (const [n, v] of b) score += v.qty * perLand(n, v.info);
    return score;
  };

  // Build: archetype core first, basics split by requirement, then the best single swap until nothing improves.
  const L = recommended;
  const plan: Base = new Map();
  const add = (p: PoolLand, q = 1) => { const v = plan.get(p.card.n); if (v) v.qty += q; else plan.set(p.card.n, { info: p.info, qty: q }); };
  const remove = (n: string) => { const v = plan.get(n)!; v.qty--; if (!v.qty) plan.delete(n); };
  let used = 0;
  for (const [n, q] of archCore) { const p = pool.find(x => x.card.n === n)!; const take = Math.min(q, L - used); if (take > 0) { add(p, take); used += take; } }
  const basics = cands.filter(p => p.info.basic);
  // Keep basics even where a dual would score better on mana alone: Path to Exile, Field of Ruin, Ghost Quarter and
  // Assassin's Trophy give a basic (none in the library = nothing), and Blood Moon turns nonbasics into Mountains.
  // One basic of each color (unless the archetype's winning lists skip that color's basic), and at least as many basics
  // as those lists average; with no archetype match, 2 per color in one- and two-color decks, 1 per color otherwise.
  let archBasics = 0;
  const archBasicIncl = new Map<string, number>();
  if (archOk) for (const l of archOk.lands) {
    const i = pool.find(x => x.card.n === l.name)?.info;
    if (!i?.basic || i.colors.length !== 1 || !colors.includes(i.colors as Color)) continue;
    archBasics += l.incl * l.avg;
    archBasicIncl.set(i.colors, Math.max(archBasicIncl.get(i.colors) || 0, l.incl));
  }
  const basicColors = nColors < 2 ? [] : colors.filter(c => basics.some(p => p.info.colors === c) && (!archOk || (archBasicIncl.get(c) || 0) >= 0.2));
  const basicFloor = Math.min(L, Math.max(basicColors.length, archOk ? Math.floor(archBasics) : nColors <= 2 ? 2 * Math.max(1, nColors) : nColors));
  if (basicFloor > 0 && nColors >= 2) notes.push(`Keeps at least ${basicFloor} basic${basicFloor === 1 ? '' : 's'}${basicColors.length ? `, including ${basicColors.length === nColors ? 'one of each color' : basicColors.map(c => BASIC_TYPE[c].replace(/s$/, '')).join(' and ')}` : ''}: Path to Exile, Field of Ruin and Ghost Quarter only give you a basic if one is left in your library, and Blood Moon shuts off nonbasics.`);
  const weight = (c: Color) => Math.max(1, ...reqList.filter(r => r.kind === 'color' && r.colors[0] === c).map(r => r.needed));
  const wsum = colors.reduce((s, c) => s + weight(c), 0) || 1;
  for (const c of colors) { const b = basics.find(p => p.info.colors === c); const q = Math.round((L - used) * weight(c) / wsum); if (b && q > 0) add(b, q); }
  let total = [...plan.values()].reduce((s, v) => s + v.qty, 0);
  while (total < L && (basics[0] || cands[0])) { add(basics[0] || cands[0]); total++; }
  while (total > L) { const b = [...plan.entries()].filter(([, v]) => v.info.basic).sort((a, b) => b[1].qty - a[1].qty)[0]; if (!b) break; remove(b[0]); total--; }
  // Copies follow what the archetype runs when it plays the land at all (a one-of stays a one-of).
  const maxCopies = (p: PoolLand) => {
    if (p.info.basic) return 99;
    if (p.card.q) return p.card.q;
    const a = archOk?.lands.find(l => l.name === p.card.n);
    if (a) return Math.max(1, archCore.get(p.card.n) || Math.ceil(a.avg - 0.25));
    return /\bLegendary\b/.test(p.card.t) ? 1 : 4;
  };
  let best = evaluate(plan);
  for (let iter = 0; iter < 300 && L > 0; iter++) {
    let move: { out: string; inn: PoolLand; s: number } | null = null;
    for (const out of [...plan.keys()]) {
      if (archCore.has(out) && plan.get(out)!.qty <= archCore.get(out)!) continue;
      for (const inn of cands) {
        if (inn.card.n === out || (plan.get(inn.card.n)?.qty || 0) >= maxCopies(inn)) continue;
        remove(out); add(inn);
        const s = evaluate(plan);
        remove(inn.card.n); const back = pool.find(x => x.card.n === out) || cands.find(x => x.card.n === out)!; add(back);
        if (s < best - 1e-9 && (!move || s < move.s)) move = { out, inn, s };
      }
    }
    if (!move) break;
    remove(move.out); add(move.inn); best = move.s;
  }

  // Exact odds (lib/exact.ts): each land as the set of colors it can make, one mana per land. Fetches make what they
  // can find (no more fetches than 2× their targets), Pathways either color, Verges both (assumes a matching land),
  // conditional lands only their unconditional colors, spell/land cards count as lands. Mana creatures aren't counted.
  const groupsOf = (base: Base): LandGroup[] => {
    const out: LandGroup[] = [];
    const maskOf = (cs: string) => cs.split('').reduce((m, c) => m | (BIT[c] || 0), 0);
    const live = (e: LandInfo) => ['untapped', 'shock', 'fast'].includes(e.enters);
    const fetchTargets = new Map<string, number>();
    for (const [name, { info, qty }] of base) {
      let mask = 0, untapped = live(info);
      if (info.restricted) mask = info.colorless ? BIT.C : 0;
      else if (info.fetch) {
        let tgt = 0, count = 0;
        for (const [tn, t] of base) if (!t.info.fetch && (!info.fetch.basicOnly || t.info.basic) && t.info.types.some(x => info.fetch!.types.includes(x))) { tgt |= maskOf(t.info.colors); count += t.qty; }
        const allowed = Math.max(0, 2 * count - (fetchTargets.get('used') || 0));
        const ok = Math.min(qty, allowed); fetchTargets.set('used', (fetchTargets.get('used') || 0) + ok);
        if (ok) out.push({ mask: tgt, untapped: !info.fetch.tapped, qty: ok });
        if (qty - ok) out.push({ mask: 0, untapped: true, qty: qty - ok });
        continue;
      } else if (info.choose) mask = maskOf(info.colors) | (nColors === 2 ? maskOf(colors.filter(c => !info.colors.includes(c)).join('')) : 0);
      else mask = maskOf(info.colors) | (info.colorless ? BIT.C : 0);
      void name;
      out.push({ mask, untapped, qty });
    }
    for (const [, info, qty] of mdfcBase) out.push({ mask: info.colors.split('').reduce((m, c) => m | (BIT[c] || 0), 0), untapped: ['untapped', 'shock'].includes(info.enters), qty });
    return out;
  };
  const curGroups = groupsOf(curBase), planGroups = groupsOf(plan);
  const landTotal = (g: LandGroup[]) => g.reduce((t, x) => t + x.qty, 0);
  // Karsten's per-card check, the same counting the targets above use.
  const karstenPasses = (base: Base, f: (typeof faces)[number]) => {
    const T = Math.max(1, f.mv);
    const merged = new Map<Color | 'C', number>();
    for (const [c, k] of Object.entries(f.pips.color) as [Color | 'C', number][]) merged.set(c, (merged.get(c) || 0) + k);
    for (const [a, b] of f.pips.hybrid) { const pa = colors.includes(a) || landProduces(a), pb = colors.includes(b) || landProduces(b); if (pa && !pb) merged.set(a, (merged.get(a) || 0) + 1); else if (pb && !pa) merged.set(b, (merged.get(b) || 0) + 1); }
    const real = [...merged.keys()].filter(c => c !== 'C') as Color[];
    const gold = real.length >= 2 ? 1 : 0;
    for (const [c, k] of merged) {
      const need = Math.min(Lmodel, sourcesNeeded(T, k, N, Lmodel) + (c === 'C' ? 0 : gold));
      if (sources(base, { kind: 'color', colors: [c], needed: need, by: '', t: T } as Req) < need - 0.01) return false;
      if (T === 1 && f.permanent && sources(base, { kind: 'untapped', colors: [c], needed: 0, by: '' } as Req) < sourcesNeeded(1, 1, N, Lmodel) - 0.01) return false;
    }
    if (gold) { const tot = real.reduce((t, c) => t + (merged.get(c) || 0), 0); const need = Math.min(Lmodel, sourcesNeeded(T, tot, N, Lmodel) + 1); if (sources(base, { kind: 'either', colors: real, needed: need, by: '' } as Req) < need - 0.01) return false; }
    // Hybrid pips the lands can pay either way: Karsten counts a land that makes either color.
    const pairs = new Map<string, number>();
    for (const [a, b] of f.pips.hybrid) { const pa = colors.includes(a) || landProduces(a), pb = colors.includes(b) || landProduces(b); if (pa && pb) { const k = [a, b].sort().join(''); pairs.set(k, (pairs.get(k) || 0) + 1); } }
    for (const [k, n] of pairs) { const need = Math.min(Lmodel, sourcesNeeded(T, n, N, Lmodel)); if (sources(base, { kind: 'either', colors: k.split('') as Color[], needed: need, by: '' } as Req) < need - 0.01) return false; }
    return true;
  };
  const cardOdds: CardOdds[] = [];
  for (const f of faces) {
    if (f.qty < 2 || !f.cost) continue;
    const pips = pipsOf(f.cost);
    if (!pips.length) continue;
    const T = Math.max(1, Math.min(7, f.mv));
    const sp = (g: LandGroup[]) => Math.max(0, N - landTotal(g));
    // Turn-one rule: only untapped lands count for permanents; one-mana instants/sorceries use every land, like the targets.
    const g1 = (g: LandGroup[]) => T === 1 && !f.permanent ? g.map(x => ({ ...x, untapped: true })) : g;
    cardOdds.push({
      name: f.name, cost: f.cost, turn: T, qty: f.qty, target: target(T),
      karsten: karstenPasses(curBase, f), planKarsten: karstenPasses(plan, f),
      play: exactCast(sp(curGroups), g1(curGroups), T, pips, false), draw: exactCast(sp(curGroups), g1(curGroups), T, pips, true),
      planPlay: exactCast(sp(planGroups), g1(planGroups), T, pips, false), planDraw: exactCast(sp(planGroups), g1(planGroups), T, pips, true),
    });
  }

  // The goldfish model's view of the deck: lands (current and recommended), mana creatures, everything else blank.
  const simLands = (base: Base): GCard[] => [
    ...[...base.values()].map(v => landCard(v.info, v.qty, colors.join(''))),
    ...mdfcBase.map(([, info, qty]) => landCard(info, qty, colors.join(''))),
  ];
  const simSpells: GCard[] = pureSpells.map(d => spellCard(d.card.t, d.card.m || '', textOf(d.text), d.qty));
  const creatureMana = pureSpells.filter((d, i) => simSpells[i].kind !== 'blank').map(d => d.name);
  const fill = (ls: GCard[]): GCard[] => {
    const used = [...ls, ...simSpells].reduce((t, c) => t + c.qty, 0);
    return [...ls, ...simSpells.filter(c => c.kind !== 'blank'), { kind: 'blank', qty: Math.max(0, N - used + simSpells.filter(c => c.kind === 'blank').reduce((t, c) => t + c.qty, 0)) }];
  };
  const simCur = fill(simLands(curBase)), simPlan = fill(simLands(plan));
  const landCards = (g: GCard[]) => g.filter(c => c.kind === 'land' || c.kind === 'fetch').reduce((t, c) => t + c.qty, 0);
  const lc = landCards(simCur), lp = landCards(simPlan);
  const simList: SimSpell[] = [];
  for (const f of faces) {
    if (f.qty < 2 || !f.cost || !pipsOf(f.cost).length) continue;
    const T = Math.max(1, Math.min(7, f.mv));
    const tg = target(T);
    simList.push({ name: f.name, cost: f.cost, turn: T, qty: f.qty, X: costOf(f.cost, f.mv), permanent: f.permanent,
      bar: { play: tg * landDropChance(N, lc, T, false), draw: tg * landDropChance(N, lc, T, true), planPlay: tg * landDropChance(N, lp, T, false), planDraw: tg * landDropChance(N, lp, T, true) } });
  }

  // Report.
  const requirements: Requirement[] = reqList.map(r => ({ kind: r.kind, colors: r.colors, needed: r.needed, drivenBy: r.by, current: sources(curBase, r), recommended: sources(plan, r) }));
  const reason = (n: string, i: LandInfo) => {
    const bits: string[] = [];
    const a = archOk?.lands.find(l => l.name === n);
    if (a && a.incl >= 0.2) bits.push(`in ${Math.round(a.incl * 100)}% of ${archOk!.name} lists`);
    if (i.basic) bits.push('basic');
    else if (i.fetch) bits.push(`finds ${i.fetch.types.filter(t => deckTypes.has(t)).join(' or ')}${i.fetch.tapped ? ' (tapped)' : ''}`);
    else if (i.pathway) bits.push('untapped, one color or the other');
    else if (i.enters === 'untapped' && i.colors.length >= 2) bits.push(i.painPerUse ? 'untapped, 1 damage for colored mana' : 'untapped dual');
    else if (i.enters === 'shock') bits.push('untapped for 2 life');
    else if (i.enters === 'fast') bits.push('untapped on turns 1–3');
    else if (i.enters === 'slow') bits.push('untapped from turn 3');
    else if (i.enters === 'check' || i.enters === 'reveal') bits.push(`untapped with ${i.needs?.join(' or ')}`);
    else if (i.enters === 'tapped') bits.push('enters tapped');
    if (i.utility.length && !i.basic && !/^When .* enters, you gain 1 life/.test(i.utility[0])) bits.push(i.utility[0].length > 70 ? i.utility[0].slice(0, 67) + '…' : i.utility[0]);
    return bits.join(' · ');
  };
  const picks: LandPick[] = [...plan.entries()].map(([n, v]) => ({ name: n, qty: v.qty, category: v.info.category, colors: v.info.colors, reason: reason(n, v.info), current: lands.find(d => d.card.n === n)?.qty || 0 }))
    .sort((a, b) => Number(a.category === 'Basic land') - Number(b.category === 'Basic land') || b.qty - a.qty || a.name.localeCompare(b.name));
  const addL: { name: string; qty: number }[] = [], remL: { name: string; qty: number }[] = [];
  for (const p of picks) if (p.qty > p.current) addL.push({ name: p.name, qty: p.qty - p.current });
  for (const d of lands) { const q = plan.get(d.card.n)?.qty || 0; if (q < d.qty) remL.push({ name: d.card.n, qty: d.qty - q }); }

  if (unknown.length) notes.push(`Couldn't read ${unknown.join(', ')}; not counted as a source.`);
  if (requirements.some(r => r.recommended < r.needed)) notes.push('Not every target can be met with this many lands. Cheaper colored cards, fewer colors or a few more dual lands would close the gap.');
  if (faces.some(f => f.pips.phyrexian)) notes.push('Phyrexian mana can be paid with life, so those pips don\'t set a color target.');
  if (dorks.length) notes.push(`Mana creatures (${dorks.map(x => x.d.name).join(', ')}) count as half a source for spells costing 2 or more.`);
  if (reqList.some(r => r.kind === 'untapped')) notes.push('Turn-one targets come from one-drop creatures and permanents, and only lands that can enter untapped count toward them. One-mana instants and sorceries rarely need casting on turn one, so they don\'t set one.');

  return {
    deckSize: N, colors, spells: nSpells, avgMv: Math.round(avgMv * 100) / 100, cheapDraw: cheap.map(d => d.name), dorks: dorks.map(x => x.d.name),
    mdfcs: mdfcInfo.map(({ d, v }) => ({ name: d.name, qty: d.qty, land: v.land, source: v.source })),
    lands: { current: currentLands, mdfcCredit: Math.round(mdfcCredit * 100) / 100, formula: Math.round(formula * 10) / 10, recommended, archetype: archCount, basis: landBasis, archAdjust: Math.round(archAdjust * 10) / 10 },
    requirements, exceptions: [...new Set(exceptions.filter(e => !reqList.some(r => r.kind === e.kind && [...r.colors].sort().join('') === e.cs && r.needed >= e.needed)).map(e => e.label))].slice(0, 6),
    tapped: { current: tappedIn(curBase), recommended: tappedIn(plan), limit: tapLimit },
    picks, changes: { add: addL, remove: remL }, archetype: archOk, consider, notes, cards: cardOdds,
    sim: { current: simCur, plan: simPlan, spells: simList, creatureMana },
  };
}

/* ---------------- archetype matching ---------------- */

/** Weighted overlap of nonland cards between a deck and an archetype's card stats (0–1). */
export function archetypeSimilarity(deck: { name: string; qty: number }[], stats: { card: string; incl: number; avg: number }[], isLand: (n: string) => boolean): number {
  const key = (s: string) => s.split(' // ')[0].toLowerCase();
  const mine = new Map<string, number>(); for (const d of deck) if (!isLand(d.name)) mine.set(key(d.name), (mine.get(key(d.name)) || 0) + d.qty);
  const theirs = new Map<string, number>(); for (const s of stats) if (!isLand(s.card)) theirs.set(key(s.card), s.incl * s.avg);
  let inter = 0, union = 0;
  for (const k of new Set([...mine.keys(), ...theirs.keys()])) { const a = mine.get(k) || 0, b = theirs.get(k) || 0; inter += Math.min(a, b); union += Math.max(a, b); }
  return union ? inter / union : 0;
}

export { TYPE_COLOR };

/** Format-wide land popularity: for each land, the share of winning lists that play it among lists whose colors it
 *  fits. `lists` are archetypes (or single decks) with their colors, a weight (meta share or 1) and land inclusion. */
export function landPrior(lists: { colors: string; weight: number; lands: { name: string; incl: number }[] }[], pool: PoolLand[]): Map<string, number> {
  const info = new Map(pool.map(p => [p.card.n, p.info]));
  const colorsOfLand = (i: LandInfo) => i.fetch ? i.fetch.types.map(t => TYPE_COLOR[t]).join('') : i.anyColor ? '' : i.colors;
  const num = new Map<string, number>(), den = new Map<string, number>();
  const names = new Set(lists.flatMap(l => l.lands.map(x => x.name)));
  for (const name of names) {
    const i = info.get(name); if (!i || i.basic) continue;
    const cs = colorsOfLand(i);
    for (const l of lists) {
      const eligible = !cs ? true : i.fetch ? cs.split('').some(c => l.colors.includes(c)) : cs.split('').every(c => l.colors.includes(c));
      if (!eligible) continue;
      den.set(name, (den.get(name) || 0) + l.weight);
      num.set(name, (num.get(name) || 0) + l.weight * (l.lands.find(x => x.name === name)?.incl || 0));
    }
  }
  const out = new Map<string, number>();
  for (const [n, d] of den) if (d > 0) out.set(n, (num.get(n) || 0) / d);
  return out;
}
