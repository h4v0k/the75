// Exact "goldfish" cast odds: with the best possible sequencing, how often can card X be cast by turn t?
//
// Single player, no opponent, no other spells. Every choice (which land to play, when to crack a fetch and what to
// find, which mana creatures to cast, which land to earthbend, what to bottom after a mulligan) is made to maximize the
// chance of casting X in time, knowing only what has been seen so far. Every shuffle outcome is counted exactly
// (expectimax over all draws), so the result has no sampling error. Rules: tests/castsim-spec.md.

export const W = 1, U = 2, B = 4, R = 8, G = 16, C = 32, ANY = 64; // ANY: "makes some mana" (pays generic)
export type Cost = { pips: number[]; generic: number };
// check: untapped if you control a land with a type in `needs`; reveal: if your hand has one; battle: if you control two
// or more basic lands.
export type Enters = 'untapped' | 'tapped' | 'fast' | 'slow' | 'check' | 'reveal' | 'battle';
export type GCard =
  | { kind: 'blank'; qty: number }
  | { kind: 'land'; qty: number; masks: number[]; enters: Enters; needs?: number; types?: number; basic?: boolean; creature?: boolean;
      /** Verge: also makes `extra` while you control a land with a type in `needs`. */ verge?: { extra: number; needs: number } }
  | { kind: 'fetch'; qty: number; find: { types: number; basicOnly?: boolean; tapped?: boolean; untapIf4?: boolean } }
  | { kind: 'dork'; qty: number; cost: Cost; prod: number }
  | { kind: 'amp'; qty: number; cost: Cost; extra: number };

type Cls = GCard & { id: number };
const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };

/** Collapse the deck to the classes that matter for X (same behaviour for X → same class). */
function normalize(cards: GCard[], X: Cost, creatures: boolean): Cls[] {
  const rel0 = X.pips.reduce((m, p) => m | p, 0);
  let rel = rel0;
  if (creatures) for (const c of cards) if (c.kind === 'dork' || c.kind === 'amp') for (const p of c.cost.pips) rel |= p;
  const typesUsed = cards.reduce((m, c) => m | (c.kind === 'fetch' ? c.find.types : 0) | (c.kind === 'land' && (c.enters === 'check' || c.enters === 'reveal') ? c.needs || 0 : 0) | (c.kind === 'land' && c.verge ? c.verge.needs : 0), 0);
  const basicUsed = cards.some(c => (c.kind === 'fetch' && c.find.basicOnly) || (c.kind === 'land' && c.enters === 'battle'));
  const mk = (m: number) => (m ? (m & rel) | ANY : 0);
  const out = new Map<string, Cls>();
  for (const c0 of cards) {
    let c: GCard = c0;
    if (!creatures && (c.kind === 'dork' || c.kind === 'amp')) c = { kind: 'blank', qty: c.qty };
    if (c.kind === 'land') {
      const masks = [...new Set((!creatures && c.creature ? [0] : c.masks).map(mk))].sort((a, b) => a - b);
      const vx = c.verge ? c.verge.extra & rel & ~masks.reduce((m, x) => m | x, 0) : 0;
      c = { kind: 'land', qty: c.qty, masks, enters: c.enters, needs: c.enters === 'check' || c.enters === 'reveal' ? (c.needs || 0) & typesUsed : 0, types: (c.types || 0) & typesUsed, basic: basicUsed && !!c.basic, creature: creatures && !!c.creature, verge: vx && c.verge ? { extra: vx, needs: c.verge.needs & typesUsed } : undefined };
      if ((c.enters === 'check' || c.enters === 'reveal') && !c.needs) c.enters = 'tapped';
      if (!c.verge) delete c.verge;
    } else if (c.kind === 'dork') c = { ...c, prod: mk(c.prod), cost: { pips: c.cost.pips.map(p => p & rel), generic: c.cost.generic } };
    else if (c.kind === 'amp') c = { ...c, extra: mk(c.extra), cost: { pips: c.cost.pips.map(p => p & rel), generic: c.cost.generic } };
    else if (c.kind === 'fetch') c = { kind: 'fetch', qty: c.qty, find: { types: c.find.types, basicOnly: !!c.find.basicOnly, tapped: !!c.find.tapped, untapIf4: !!c.find.untapIf4 } };
    const { qty, ...rest } = c as any;
    const key = JSON.stringify(rest);
    const prev = out.get(key);
    if (prev) prev.qty += qty; else if (qty > 0) out.set(key, { ...(c as any), id: 0 });
  }
  // Blanks first (index 0), then the rest in a stable order.
  const list = [...out.values()].sort((a, b) => Number(b.kind === 'blank') - Number(a.kind === 'blank'));
  if (!list.length || list[0].kind !== 'blank') list.unshift({ kind: 'blank', qty: 0, id: 0 });
  list.forEach((c, i) => (c.id = i));
  return list;
}

// ---- Paying costs within one main phase -------------------------------------------------------------------------
// A unit of mana: which colors it can be (mask) and the first spell (in casting order) it can pay for.
type Unit = { mask: number; from: number };
/** Can these units pay the demands? Bipartite matching (demands: spell index + allowed colors). */
function payable(units: Unit[], demands: { spell: number; mask: number }[]): boolean {
  if (demands.length > units.length) return false;
  const match = new Array(units.length).fill(-1);
  const ok = (d: number, seen: boolean[]): boolean => {
    for (let u = 0; u < units.length; u++) {
      if (seen[u] || units[u].from > demands[d].spell || !(units[u].mask & demands[d].mask)) continue;
      seen[u] = true;
      if (match[u] < 0 || ok(match[u], seen)) { match[u] = d; return true; }
    }
    return false;
  };
  // Most constrained demands first helps the search but any order is exact.
  for (let d = 0; d < demands.length; d++) if (!ok(d, new Array(units.length).fill(false))) return false;
  return true;
}

type Source = { mask: number; creature: boolean; n: number; sick?: boolean }; // usable this turn (sick: only if earthbent)
/**
 * Can we cast `spells` in this order this turn? `amps` = how many of the leading spells are amps (each earthbends a
 * land and adds `extra` per creature tapped afterwards). `a0` = amps already in play. Creature sources choose when to
 * tap (later = more bonus mana); an amp's earthbend turns an untapped land into a hasty creature.
 */
function castable(sources: Source[], spells: Cost[], nAmps: number, a0: number, extra: number, fixedBent?: number[]): boolean {
  const demands: { spell: number; mask: number }[] = [];
  spells.forEach((s, i) => { for (const p of s.pips) demands.push({ spell: i, mask: p || ANY }); for (let g = 0; g < s.generic; g++) demands.push({ spell: i, mask: ANY }); });
  const total = sources.reduce((t, s) => t + (s.sick ? 0 : s.n * (1 + (s.creature ? a0 + nAmps : 0))), 0) + nAmps * (1 + a0 + nAmps);
  if (total < demands.length) return false;
  if (!nAmps) {
    const units: Unit[] = [];
    for (const s of sources) if (!s.sick) for (let k = 0; k < s.n; k++) { units.push({ mask: s.mask, from: 0 }); if (s.creature) for (let b = 0; b < a0; b++) units.push({ mask: extra, from: 0 }); }
    return payable(units, demands);
  }
  // With amps: choose earthbend targets (one land per amp, by source index) and a tap stage for every creature unit.
  const S = sources.length;
  const tryAssign = (bent: number[]): boolean => {
    // Expand to individual sources with stage choices; stage s = tapped after s amps resolved (pays spells >= s).
    const items: { mask: number; creature: boolean; minStage: number }[] = [];
    const left = sources.map(s => s.n);
    bent.forEach((si, i) => { if (si < 0) return; left[si]--; items.push({ mask: sources[si].mask, creature: true, minStage: i + 1 }); });
    sources.forEach((s, si) => { if (!s.sick) for (let k = 0; k < left[si]; k++) items.push({ mask: s.mask, creature: s.creature, minStage: 0 }); });
    const lands = items.filter(x => !x.creature), crit = items.filter(x => x.creature);
    const base: Unit[] = lands.map(x => ({ mask: x.mask, from: 0 }));
    // Group identical creature items to enumerate stage counts, not permutations.
    const groups = new Map<string, { mask: number; minStage: number; n: number }>();
    for (const x of crit) { const k = x.mask + ':' + x.minStage; const g = groups.get(k); if (g) g.n++; else groups.set(k, { mask: x.mask, minStage: x.minStage, n: 1 }); }
    const gl = [...groups.values()];
    const rec = (gi: number, units: Unit[]): boolean => {
      if (gi === gl.length) return payable(units, demands);
      const g = gl[gi];
      const stages = nAmps - g.minStage + 1;
      // distribute g.n identical creatures over stages minStage..nAmps
      const dist = (st: number, n: number, acc: Unit[]): boolean => {
        const s = g.minStage + st;
        if (st === stages - 1) {
          const u = acc.slice();
          for (let k = 0; k < n; k++) { u.push({ mask: g.mask, from: s }); for (let b = 0; b < a0 + s; b++) u.push({ mask: extra, from: s }); }
          return rec(gi + 1, u);
        }
        for (let x = n; x >= 0; x--) {
          const u = acc.slice();
          for (let k = 0; k < x; k++) { u.push({ mask: g.mask, from: s }); for (let b = 0; b < a0 + s; b++) u.push({ mask: extra, from: s }); }
          if (dist(st + 1, n - x, u)) return true;
        }
        return false;
      };
      return dist(0, g.n, units);
    };
    return rec(0, base);
  };
  // Earthbend targets: any source that is a land (non-creature preferred; creature lands gain nothing). Enumerate
  // multisets of distinct source indices among non-creature sources; if not enough, the amp's earthbend is wasted.
  if (fixedBent) return tryAssign(fixedBent);
  // A sick creature land (Dryad Arbor that arrived this turn) gains haste when earthbent, so it is a target too.
  const landIdx = sources.map((s, i) => (!s.creature || s.sick ? i : -1)).filter(i => i >= 0);
  const pick = (i: number, start: number, chosen: number[]): boolean => {
    if (i === nAmps) return tryAssign(chosen);
    for (let k = start; k < landIdx.length; k++) {
      const si = landIdx[k];
      if (chosen.filter(x => x === si).length >= sources[si].n) continue;
      if (pick(i + 1, k, [...chosen, si])) return true;
    }
    // Or this and later earthbends hit a tapped land / creature land and add nothing this turn.
    return tryAssign(chosen);
  };
  return pick(0, 0, []);
}

// ---- The model ----------------------------------------------------------------------------------------------------
// A state is one Int16Array: hand counts by class, library counts, bottomed counts, battlefield slot counts, and (only
// inside a main phase) how many of each slot can tap this turn and how many are summoning-sick creature lands.
export type GoldfishResult = { p: number; states: number };
/** Caches are cleared when they reach this size, to keep memory bounded (about a few hundred MB at most). */
const CACHE_MAX = 400_000;
export type SampleResult = { p: number; se: number; n: number };

/**
 * Everything about one question: "can X be cast by turn t?" for one deck, play or draw, with or without creature mana.
 * `exact()` is the full expectimax (the referee); `sample()` plays shuffled games choosing each move with a
 * depth-limited version of the same search.
 */
export function makeModel(cards: GCard[], X: Cost, t: number, onDraw: boolean, creatures = true) {
  const cls = normalize(cards, X, creatures);
  const K = cls.length;
  const deck = cls.map(c => c.qty);
  const N = sum(deck);
  const isLand = cls.map(c => c.kind === 'land' || c.kind === 'fetch');
  const ampExtra = cls.reduce((m, c) => (c.kind === 'amp' ? m | c.extra : m), 0) || (G | ANY);
  const MV = X.pips.length + X.generic;

  type Slot = { kind: 'land' | 'fetch' | 'dork' | 'amp'; c: number; mask: number; bent: boolean; creature: boolean };
  const slots: Slot[] = [];
  const landSlot = new Map<string, number>();
  for (const c of cls) {
    if (c.kind === 'land') c.masks.forEach(m => { for (const bent of [false, true]) { landSlot.set(`${c.id}:${m}:${bent ? 1 : 0}`, slots.length); slots.push({ kind: 'land', c: c.id, mask: m, bent, creature: bent || !!c.creature }); } });
    else if (c.kind === 'fetch' || c.kind === 'dork' || c.kind === 'amp') slots.push({ kind: c.kind, c: c.id, mask: c.kind === 'dork' ? c.prod : 0, bent: false, creature: c.kind !== 'fetch' });
  }
  const SL = slots.length;
  const fetchSlot: number[] = [], creatureSlot: number[] = [];
  slots.forEach((s, i) => { if (s.kind === 'fetch') fetchSlot[s.c] = i; if (s.kind === 'dork' || s.kind === 'amp') creatureSlot[s.c] = i; });
  const bentOf = slots.map(s => (s.kind === 'land' && !s.bent ? landSlot.get(`${s.c}:${s.mask}:1`)! : -1));
  const enterSlot = cls.map(c => c.kind === 'land' ? c.masks.map(m => landSlot.get(`${c.id}:${m}:0`)!) : []);
  // Offsets into a state.
  const H = 0, Lb = K, Bt = 2 * K, F = 3 * K, Us = 3 * K + SL, Sk = 3 * K + 2 * SL, SZ = 3 * K + 3 * SL, KEYEND = 3 * K + SL;
  const isLandSlot = slots.map(s => s.kind === 'land' || s.kind === 'fetch');
  const slotTypes = slots.map(s => (s.kind === 'land' ? (cls[s.c] as any).types || 0 : 0));
  const slotBasic = slots.map(s => s.kind === 'land' && !!(cls[s.c] as any).basic);
  const landsOn = (w: Int16Array) => { let n = 0; for (let i = 0; i < SL; i++) if (isLandSlot[i]) n += w[F + i]; return n; };
  const typesOn = (w: Int16Array) => { let m = 0; for (let i = 0; i < SL; i++) if (w[F + i]) m |= slotTypes[i]; return m; };
  const basicsOn = (w: Int16Array) => { let n = 0; for (let i = 0; i < SL; i++) if (slotBasic[i]) n += w[F + i]; return n; };
  const ampsOn = (w: Int16Array) => { let n = 0; for (let i = 0; i < SL; i++) if (slots[i].kind === 'amp') n += w[F + i]; return n; };
  const typesIn = (w: Int16Array) => { let m = 0; for (let c = 0; c < K; c++) if (w[H + c] && cls[c].kind === 'land') m |= (cls[c] as any).types || 0; return m; };
  const libSize = (w: Int16Array) => { let n = 0; for (let c = 0; c < K; c++) n += w[Lb + c]; return n; };
  const drawsOn = (k: number) => k > 1 || onDraw;

  // ---- Optimistic test: colors ignored, every draw is the best card left, every land untapped. If even that can't
  // reach X's mana value by turn t, the state is lost. Bottomed cards count as drawable (a fetch shuffles them in).
  const minCost = (kind: 'dork' | 'amp') => Math.min(99, ...cls.filter(c => c.kind === kind).map(c => (c as any).cost.pips.length + (c as any).cost.generic));
  const cD = creatures ? minCost('dork') : 99, cA = creatures ? minCost('amp') : 99;
  const creatureLands = creatures && cls.some(c => c.kind === 'land' && c.creature);
  const hasCreatureMana = creatures && cls.some(c => c.kind === 'dork' || c.kind === 'amp' || (c.kind === 'land' && c.creature));
  const possMemo = new Map<number, boolean>();
  const go = (j: number, N0: number, CR: number, A: number, hl: number, hd: number, ha: number, ll: number, ld: number, la: number, draws: number, draw: boolean, pre: number): boolean => {
    if (j > t) return false;
    if (pre > 0) {
      if (ll && go(j, N0, CR, A, hl + 1, hd, ha, ll - 1, ld, la, draws, draw, pre - 1)) return true;
      if (ld && go(j, N0, CR, A, hl, hd + 1, ha, ll, ld - 1, la, draws, draw, pre - 1)) return true;
      if (la && go(j, N0, CR, A, hl, hd, ha + 1, ll, ld, la - 1, draws, draw, pre - 1)) return true;
      return go(j, N0, CR, A, hl, hd, ha, ll, ld, la, draws, draw, 0);
    }
    if (draw && draws > 0) {
      let any = false;
      if (ll) { any = true; if (go(j, N0, CR, A, hl + 1, hd, ha, ll - 1, ld, la, draws - 1, false, 0)) return true; }
      if (ld) { any = true; if (go(j, N0, CR, A, hl, hd + 1, ha, ll, ld - 1, la, draws - 1, false, 0)) return true; }
      if (la) { any = true; if (go(j, N0, CR, A, hl, hd, ha + 1, ll, ld, la - 1, draws - 1, false, 0)) return true; }
      return any ? false : go(j, N0, CR, A, hl, hd, ha, ll, ld, la, 0, false, 0);
    }
    const nDrops = hl ? (creatureLands ? 2 : 1) : 1;
    for (let dI = 0; dI < nDrops; dI++) {
      const nl = hl && dI === 0 ? 1 : 0, sick = hl && dI === 1 ? 1 : 0;
      const n0 = N0 + nl, h = hl - (nl || sick ? 1 : 0);
      for (let x = 0; x <= ha; x++) {
        const bentSick = Math.min(x, sick), bentLand = Math.min(x - bentSick, n0);
        const nn = n0 - bentLand, cr = CR + bentSick + bentLand;
        const gross = nn + cr * (1 + A + x);
        if (gross < x * cA) break;
        const mana = gross - x * cA;
        if (mana >= MV) return true;
        const y = Math.min(hd, Math.floor(mana / Math.max(1, cD)));
        if (go(j + 1, nn, cr + (sick - bentSick) + y, A + x, h, hd - y, ha - x, ll, ld, la, draws, drawsOn(j + 1), 0)) return true;
      }
    }
    return false;
  };
  const possible = (k: number, w: Int16Array, draws: number, pre = 0): boolean => {
    let N0 = 0, CR = 0, A = 0, hl = 0, hd = 0, ha = 0, ll = 0, ld = 0, la = 0;
    for (let i = 0; i < SL; i++) {
      const sl = slots[i], n = w[F + i];
      if (!n) continue;
      if (sl.kind === 'land') { if (sl.creature && creatures) CR += n; else N0 += n; }
      else if (sl.kind === 'fetch') N0 += n;
      else if (sl.kind === 'dork') CR += n; else if (sl.kind === 'amp') A += n;
    }
    for (let c = 0; c < K; c++) {
      const kd = cls[c].kind, lb = w[Lb + c] + w[Bt + c];
      if (isLand[c]) { hl += w[H + c]; ll += lb; } else if (kd === 'dork' && creatures) { hd += w[H + c]; ld += lb; } else if (kd === 'amp' && creatures) { ha += w[H + c]; la += lb; }
    }
    const cap = draws + pre;
    ll = Math.min(ll, cap, 15); ld = Math.min(ld, cap, 15); la = Math.min(la, cap, 15);
    const f = (v: number) => Math.min(v, 15);
    const pk = ((((((((((k * 16 + f(N0)) * 16 + f(CR)) * 8 + Math.min(A, 7)) * 16 + f(hl)) * 16 + f(hd)) * 16 + f(ha)) * 16 + ll) * 16 + ld) * 16 + la) * 16 + f(draws)) * 8 + Math.min(pre, 7);
    const hit = possMemo.get(pk); if (hit !== undefined) return hit;
    const r = go(k, N0, CR, A, hl, hd, ha, ll, ld, la, draws, drawsOn(k), pre);
    if (possMemo.size > CACHE_MAX) possMemo.clear();
    possMemo.set(pk, r);
    return r;
  };

  // ---- One turn's mana: cast X now? Otherwise which sets of mana creatures (and how many lands end up earthbent) are
  // affordable. Depends only on the battlefield and the creatures in hand, so it is cached.
  type Analysis = { win: boolean; kinds: number[]; opts: { o: number[]; bend: number }[] };
  const anCache = new Map<string, Analysis>();
  const creatureCls = cls.filter(c => c.kind === 'amp' || c.kind === 'dork').map(c => c.id);
  const anBuf = new Int16Array(3 * SL + creatureCls.length + 1);
  const NOOPTS: Analysis = { win: false, kinds: [], opts: [{ o: [], bend: 0 }] };
  const analyze = (w: Int16Array, last: boolean): Analysis => {
    anBuf.set(w.subarray(F, SZ), 0);
    creatureCls.forEach((c, i) => (anBuf[3 * SL + i] = w[H + c]));
    anBuf[anBuf.length - 1] = last ? 1 : 0;
    const ky = String.fromCharCode.apply(null, anBuf as unknown as number[]);
    const hit = anCache.get(ky); if (hit) return hit;
    const a0 = ampsOn(w), bfTypes = typesOn(w);
    const srcMap = new Map<string, Source>();
    for (let i = 0; i < SL; i++) {
      const s = slots[i], u = w[Us + i];
      if (s.kind === 'fetch' || s.kind === 'amp' || !u || !s.mask) continue;
      const vg = s.kind === 'land' ? (cls[s.c] as any).verge : undefined;
      const mask = vg && (bfTypes & vg.needs) ? s.mask | vg.extra : s.mask;
      const kk = mask + ':' + (s.creature ? 1 : 0);
      const e = srcMap.get(kk); if (e) e.n += u; else srcMap.set(kk, { mask, creature: s.creature, n: u });
    }
    for (let i = 0; i < SL; i++) if (w[Sk + i] && slots[i].mask) { const kk = slots[i].mask + ':s'; const e = srcMap.get(kk); if (e) e.n += w[Sk + i]; else srcMap.set(kk, { mask: slots[i].mask, creature: true, n: w[Sk + i], sick: true }); }
    const sources = [...srcMap.values()];
    const handAmps: number[] = [], handDorks: number[] = [];
    for (const c of creatureCls) { if (cls[c].kind === 'amp') for (let x = 0; x < w[H + c]; x++) handAmps.push(c); else for (let x = 0; x < w[H + c]; x++) handDorks.push(c); }
    let res: Analysis = { win: false, kinds: [], opts: [] };
    for (let j = 0; j <= handAmps.length && !res.win; j++) {
      const amps = handAmps.slice(0, j).map(c => (cls[c] as any).cost as Cost);
      if (castable(sources, [...amps, X], j, a0, ampExtra)) res.win = true;
    }
    if (!res.win && !last && !handAmps.length && !handDorks.length) res = NOOPTS;
    if (res.win || last || res === NOOPTS) { anCache.set(ky, res); return res; }
    const kinds = [...new Set([...handAmps, ...handDorks])];
    res.kinds = kinds;
    const maxN = kinds.map(c => w[H + c]);
    const options: number[][] = [];
    const rec = (i: number, cur: number[]) => {
      if (i === kinds.length) { options.push(cur.slice()); return; }
      for (let x = maxN[i]; x >= 0; x--) { cur.push(x); rec(i + 1, cur); cur.pop(); }
    };
    rec(0, []);
    const candIdx = sources.map((s, i) => (!s.creature || s.sick ? i : -1)).filter(i => i >= 0);
    let freeLands = 0; for (let i = 0; i < SL; i++) if (slots[i].kind === 'land' && !slots[i].creature) freeLands += w[F + i];
    for (const o of options) {
      const amps: Cost[] = [], dorks: Cost[] = [];
      o.forEach((x, i) => { const cc = cls[kinds[i]] as any; for (let y = 0; y < x; y++) (cc.kind === 'amp' ? amps : dorks).push(cc.cost); });
      if (res.opts.some(f => f.o.every((y, i) => y >= o[i]) && f.bend >= Math.min(amps.length, freeLands))) continue;
      const spells = [...amps, ...dorks];
      let bestBend = -1;
      const pickB = (i: number, start: number, chosen: number[]) => {
        if (i === amps.length) {
          if (!castable(sources, spells, amps.length, a0, ampExtra, chosen)) return;
          const direct = chosen.filter(x => x >= 0 && !sources[x].sick).length;
          const others = chosen.filter(x => x < 0).length;
          bestBend = Math.max(bestBend, Math.min(freeLands, direct + others));
          return;
        }
        for (let q = start; q < candIdx.length; q++) {
          const si = candIdx[q];
          if (chosen.filter(x => x === si).length >= sources[si].n) continue;
          pickB(i + 1, q, [...chosen, si]);
        }
        pickB(i + 1, candIdx.length, [...chosen, -1]);
      };
      if (!amps.length) { if (castable(sources, spells, 0, a0, ampExtra)) bestBend = 0; }
      else pickB(0, 0, []);
      if (bestBend >= 0) res.opts.push({ o, bend: bestBend });
    }
    if (!res.opts.length) res.opts.push({ o: kinds.map(() => 0), bend: 0 });
    if (anCache.size > CACHE_MAX) anCache.clear();
    anCache.set(ky, res);
    return res;
  };
  /** End-of-turn states (usable/sick cleared) after casting one of the affordable creature sets. */
  const nextStates = (w: Int16Array, an: Analysis, out: Int16Array[]) => {
    for (const { o, bend } of an.opts) {
      const n = w.slice(); n.fill(0, Us, SZ);
      for (let i = 0; i < o.length; i++) if (o[i]) { n[H + an.kinds[i]] -= o[i]; n[F + creatureSlot[an.kinds[i]]] += o[i]; }
      for (let e = 0; e < bend; e++) for (let i = 0; i < SL; i++) if (slots[i].kind === 'land' && !slots[i].creature && n[F + i] > 0) { n[F + i]--; n[F + bentOf[i]]++; break; }
      out.push(n);
    }
  };

  // ---- Structural choices in a main phase: crack held fetches (or keep holding), play a land (or not), crack the new
  // fetch. Calls `visit` for every resulting layout; stops early if it returns true.
  const enterLand = (w: Int16Array, c: number, opt: number, forceTapped: boolean, untapIf4: boolean): void => {
    const cc = cls[c] as Extract<Cls, { kind: 'land' }>;
    const others = landsOn(w);
    let untapped: boolean;
    if (forceTapped) untapped = untapIf4 && others + 1 >= 4;
    else if (cc.enters === 'untapped') untapped = true;
    else if (cc.enters === 'tapped') untapped = false;
    else if (cc.enters === 'fast') untapped = others <= 2;
    else if (cc.enters === 'slow') untapped = others >= 2;
    else if (cc.enters === 'battle') untapped = basicsOn(w) >= 2;
    else if (cc.enters === 'reveal') untapped = !!(typesIn(w) & (cc.needs || 0));
    else untapped = !!(typesOn(w) & (cc.needs || 0));
    const si = enterSlot[c][opt];
    w[F + si]++;
    if (untapped && !cc.creature) w[Us + si]++;
    else if (untapped) w[Sk + si]++; // a creature land is summoning sick the turn it arrives (unless earthbent)
  };
  const targets = cls.map(f => f.kind !== 'fetch' ? [] : cls.filter(c => c.kind === 'land' && ((c.types || 0) & f.find.types) && (!f.find.basicOnly || c.basic)).map(c => c.id));
  const shuffleIn = (w: Int16Array) => { for (let c = 0; c < K; c++) { w[Lb + c] += w[Bt + c]; w[Bt + c] = 0; } };
  // Crack one fetch of class f: find a target (from the library or the bottomed cards) or nothing; the search
  // shuffles the library, bottomed cards included.
  // Where the land comes from (library or bottomed cards) doesn't matter: both are shuffled together right after.
  // Finding nothing only matters for a fast land in hand (one land fewer on the battlefield). Several fetches of one
  // class crack with targets in a fixed order (any order gives the same result).
  const fastIn = (w: Int16Array) => { for (let c = 0; c < K; c++) if (w[H + c] && cls[c].kind === 'land' && (cls[c] as any).enters === 'fast') return true; return false; };
  const crackOne = (w: Int16Array, f: number, minT: number, after: (w: Int16Array, ti: number) => boolean): boolean => {
    const fd = (cls[f] as Extract<Cls, { kind: 'fetch' }>).find;
    const tl = targets[f];
    for (let ti = minT; ti < tl.length; ti++) {
      const c = tl[ti];
      if (!w[Lb + c] && !w[Bt + c]) continue;
      const nm = (cls[c] as Extract<Cls, { kind: 'land' }>).masks.length;
      for (let opt = 0; opt < nm; opt++) {
        const w2 = w.slice();
        if (w2[Bt + c]) w2[Bt + c]--; else w2[Lb + c]--;
        w2[F + fetchSlot[f]]--; shuffleIn(w2);
        enterLand(w2, c, opt, !!fd.tapped || !!fd.untapIf4, !!fd.untapIf4);
        if (after(w2, ti)) return true;
      }
    }
    if (minT === 0 && fastIn(w)) { const w2 = w.slice(); w2[F + fetchSlot[f]]--; shuffleIn(w2); if (after(w2, 0)) return true; } // find nothing
    return false;
  };
  const crackN = (w: Int16Array, f: number, n: number, after: (w: Int16Array) => boolean, minT = 0): boolean =>
    n === 0 ? after(w) : crackOne(w, f, minT, (w2, ti) => crackN(w2, f, n - 1, after, ti));
  const fetchCls = cls.filter(c => c.kind === 'fetch').map(c => c.id);
  const early = fetchCls.filter(f => !(cls[f] as any).find.untapIf4), late = fetchCls.filter(f => (cls[f] as any).find.untapIf4);
  const crackSome = (w: Int16Array, list: number[], i: number, after: (w: Int16Array) => boolean): boolean => {
    if (i === list.length) return after(w);
    const held = w[F + fetchSlot[list[i]]];
    for (let n = 0; n <= held; n++) if (crackN(w, list[i], n, w2 => crackSome(w2, list, i + 1, after))) return true;
    return false;
  };
  const layouts = (s: Int16Array, visit: (w: Int16Array) => boolean): boolean => {
    const w0 = s.slice();
    for (let i = 0; i < SL; i++) { const k = slots[i].kind; w0[Us + i] = k === 'land' || k === 'dork' ? s[F + i] : 0; w0[Sk + i] = 0; }
    return crackSome(w0, early, 0, w => {
      if (crackSome(w, late, 0, visit)) return true; // no land drop
      for (let c = 0; c < K; c++) {
        if (!w[H + c] || !isLand[c]) continue;
        const cc = cls[c];
        if (cc.kind === 'fetch') {
          const w2 = w.slice(); w2[H + c]--; w2[F + fetchSlot[c]]++;
          if (crackSome(w2, late.includes(c) ? late : [c, ...late], 0, visit)) return true;
        } else if (cc.kind === 'land') {
          for (let opt = 0; opt < cc.masks.length; opt++) {
            const w2 = w.slice(); w2[H + c]--;
            enterLand(w2, c, opt, false, false);
            if (crackSome(w2, late, 0, visit)) return true;
          }
        }
      }
      return false;
    });
  };

  // ---- Values. V(k, s, d): chance to cast X by turn t from the start of turn k, averaging over the next d draws and
  // treating later draws as blanks (d = Infinity: exact; d = 0: "can I win with what I have?", a lower bound because an
  // extra card never hurts).
  let states = 0;
  const memo = new Map<string, number>();
  const keyOf = (k: number, d: number, s: Int16Array) => String.fromCharCode(k, Math.min(d, 20)) + String.fromCharCode.apply(null, s.subarray(1, KEYEND) as unknown as number[]);
  const V = (k: number, s: Int16Array, d: number): number => {
    if (k > t) return 0;
    const ky = keyOf(k, d, s);
    const hit = memo.get(ky); if (hit !== undefined) return hit;
    const drawNow = drawsOn(k);
    const draws = Math.min(d, t - k + (drawNow ? 1 : 0));
    let v: number;
    if (!possible(k, s, draws)) v = 0;
    else if (d > 0 && k < t && sureWin(k, s, draws)) v = 1;
    else if (d > 0 && drawNow && libSize(s) > 0) {
      states++;
      v = 0;
      const L = libSize(s);
      for (let c = 0; c < K; c++) {
        const q = s[Lb + c];
        if (!q) continue;
        const n = s.slice(); n[H + c]++; n[Lb + c]--;
        v += (q / L) * main(k, n, d - 1);
      }
    } else v = main(k, s, d);
    if (memo.size > CACHE_MAX) memo.clear(); // a cache, not a result: clearing only costs time
    memo.set(ky, v);
    return v;
  };
  // Win even if every remaining draw is a blank, and even if draws take the lands a fetch plan wants.
  const sureWin = (k: number, s: Int16Array, draws: number): boolean => {
    const safe = s.slice();
    for (let c = 0; c < K; c++) safe[Lb + c] = Math.max(0, s[Lb + c] - draws);
    return V(k, safe, 0) >= 1;
  };
  // With no more draws to come (last turn, or d = 0) the library only matters for what fetches can find, so those
  // results are cached on a smaller key: hand, battlefield, and fetchable lands left (capped at fetches available).
  const isTarget = cls.map(c => fetchCls.some(f => targets[f].includes(c.id)));
  const mainMemo = new Map<string, number>();
  const redBuf = new Int16Array(2 * K + SL + 2);
  const main = (k: number, s: Int16Array, d: number): number => {
    if (k >= t || d === 0) {
      let fetches = 0; for (const f of fetchCls) fetches += s[H + f] + s[F + fetchSlot[f]];
      redBuf[0] = k; redBuf[1] = k >= t ? 1 : 0;
      for (let c = 0; c < K; c++) { redBuf[2 + c] = c ? s[H + c] : 0; redBuf[2 + K + c] = isTarget[c] ? Math.min(s[Lb + c] + s[Bt + c], fetches) : 0; }
      redBuf.set(s.subarray(F, F + SL), 2 + 2 * K);
      const rk = String.fromCharCode.apply(null, redBuf as unknown as number[]);
      const hit = mainMemo.get(rk); if (hit !== undefined) return hit;
      const v = mainFull(k, s, d);
      if (mainMemo.size > CACHE_MAX) mainMemo.clear();
      mainMemo.set(rk, v);
      return v;
    }
    return mainFull(k, s, d);
  };
  const mainFull = (k: number, s: Int16Array, d: number): number => {
    let best = 0;
    const last = k >= t;
    const nexts: Int16Array[] = [];
    const won = layouts(s, w => {
      const an = analyze(w, last);
      if (an.win) return true;
      if (last) return false;
      nexts.length = 0;
      nextStates(w, an, nexts);
      for (const n of nexts) { const v = V(k + 1, n, d); if (v > best) best = v; if (best >= 1 - 1e-15) return true; }
      return false;
    });
    return won ? 1 : best;
  };

  // ---- Opening hands: London mulligan, Karsten's keep rules; which cards to bottom is the best choice.
  const landIdx = cls.map((c, i) => (isLand[i] ? i : -1)).filter(i => i >= 0), spellIdx = cls.map((c, i) => (!isLand[i] ? i : -1)).filter(i => i >= 0);
  const comp = function* (n: number, caps: number[], i = 0, cur: number[] = []): Generator<number[]> {
    if (!caps.length) { if (n === 0) yield []; return; }
    if (i === caps.length - 1) { if (n <= caps[i]) yield [...cur, n]; return; }
    for (let x = Math.min(n, caps[i]); x >= 0; x--) { cur.push(x); yield* comp(n - x, caps, i + 1, cur); cur.pop(); }
  };
  const mulligan = (h7: ArrayLike<number>, stage: number): { keep: boolean; bl: number; bs: number } => {
    let lands = 0; for (const i of landIdx) lands += h7[i];
    const spells = 7 - lands;
    let bl = 0, bs = 0;
    if (stage === 6) { if (spells > 3) bs = 1; else bl = 1; }
    if (stage === 5) { if (spells > 3) bs = 2; else if (spells === 3) { bl = 1; bs = 1; } else bl = 2; }
    if (stage === 4) { if (spells > 3) bs = 3; else if (spells === 3) { bl = 1; bs = 2; } else if (spells === 2) { bl = 2; bs = 1; } else bl = 3; }
    const after = lands - bl;
    return { keep: stage === 7 ? lands >= 2 && lands <= 5 : stage === 4 ? true : after >= 2 && after <= 4, bl, bs };
  };
  /** Best bottoming of a 7-card hand (class counts), judged by V(1, ·, d). */
  const bestStart = (h7: ArrayLike<number>, bl: number, bs: number, d: number, needValue = true): { v: number; s: Int16Array } => {
    let best: { v: number; s: Int16Array } = { v: -1, s: new Int16Array(SZ) };
    const opts: Int16Array[] = [];
    for (const xl of comp(bl, landIdx.map(i => h7[i]))) for (const xs of comp(bs, spellIdx.map(i => h7[i]))) {
      const s = new Int16Array(SZ);
      for (let c = 0; c < K; c++) { s[H + c] = h7[c]; s[Lb + c] = deck[c] - h7[c]; }
      landIdx.forEach((c, i) => { s[H + c] -= xl[i]; s[Bt + c] += xl[i]; });
      spellIdx.forEach((c, i) => { s[H + c] -= xs[i]; s[Bt + c] += xs[i]; });
      opts.push(s);
    }
    if (!needValue && opts.length === 1) return { v: NaN, s: opts[0] }; // nothing to choose (no mulligan): skip the search
    for (const s of opts) {
      const v = V(1, s, d);
      if (v > best.v) best = { v, s };
    }
    return best;
  };
  const impossible = () => { const s = new Int16Array(SZ); for (let c = 0; c < K; c++) s[Lb + c] = deck[c]; return !possible(1, s, t, 7); };

  /** The exact answer: every shuffle, best play. `budget` caps the work (states); exceeding it returns null. */
  const exact = (budget = Infinity, timeLimitMs = Infinity): GoldfishResult | null => {
    if (impossible()) return { p: 0, states: 0 };
    const started = Date.now();
    let hands = 0;
    const lnf = [0]; for (let i = 1; i <= N; i++) lnf[i] = lnf[i - 1] + Math.log(i);
    const bin = (n: number, k: number) => (k < 0 || k > n ? 0 : Math.exp(lnf[n] - lnf[k] - lnf[n - k]));
    const tot7 = bin(N, 7);
    let pReach = 1, total = 0;
    for (const stage of [7, 6, 5, 4]) {
      let kept = 0;
      for (const h of comp(7, deck)) {
        let ph = 1; for (let i = 0; i < K; i++) ph *= bin(deck[i], h[i]); ph /= tot7;
        if (!ph) continue;
        const m = mulligan(h, stage);
        if (!m.keep) continue;
        kept += ph;
        total += pReach * ph * bestStart(h, m.bl, m.bs, Infinity).v;
        hands++;
        if (states + hands > budget || ((hands & 63) === 0 && Date.now() - started > timeLimitMs)) return null;
      }
      pReach *= 1 - kept;
    }
    return { p: total, states };
  };

  /**
   * Play `n` shuffled games. Each move is chosen by the same search looking `depth` draws ahead (later draws treated
   * as blanks), ties broken by looking further. Returns the success rate and its standard error.
   */
  const sample = (n: number, seed = 1, depth = 2, timeLimitMs = Infinity): SampleResult => {
    const started = Date.now();
    if (impossible()) return { p: 0, se: 0, n };
    let r = seed >>> 0 || 1;
    const rnd = () => { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r / 4294967296; };
    const all: number[] = []; deck.forEach((q, c) => { for (let i = 0; i < q; i++) all.push(c); });
    const shuffle = (a: number[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const x = a[i]; a[i] = a[j]; a[j] = x; } return a; };
    const choose = (k: number, all: Int16Array[]): Int16Array => {
      const seen = new Set<string>(), cands: Int16Array[] = [];
      for (const c of all) { const ck = keyOf(0, 0, c); if (!seen.has(ck)) { seen.add(ck); cands.push(c); } }
      if (cands.length === 1) return cands[0];
      let pool = cands.map((_, i) => i);
      if (depth === 0) {
        // Fast mode: a guaranteed win with what's in hand (safe even if draws take fetch targets), then a win if the
        // library stays as it is, then the most mana and color coverage next turn.
        const draws = t - k;
        const score = (c: Int16Array) => [sureWin(k + 1, c, draws) ? 1 : 0, V(k + 1, c, 0), quick(c)];
        const sc = pool.map(i => score(cands[i]));
        let best = 0;
        for (let j = 1; j < sc.length; j++) for (let q = 0; q < 3; q++) { if (sc[j][q] > sc[best][q] + 1e-12) { best = j; break; } if (sc[j][q] < sc[best][q] - 1e-12) break; }
        return cands[pool[best]];
      }
      for (let dd = depth; dd <= depth + 2 && pool.length > 1; dd++) {
        const vals = pool.map(i => V(k + 1, cands[i], dd));
        const m = Math.max(...vals);
        pool = pool.filter((_, j) => vals[j] >= m - 1e-12);
      }
      return cands[pool[0]];
    };
    // Next turn's mana: lands and ready creatures (held fetches count if they can still find a land), with the scarcest
    // of X's colors weighted most, then cards still in hand that can become mana.
    const pipColors = [...new Set(X.pips)];
    const quick = (c: Int16Array): number => {
      let mana = 0; const per = pipColors.map(() => 0);
      for (let i = 0; i < SL; i++) {
        const n = c[F + i]; if (!n) continue;
        const sl = slots[i];
        let m = sl.mask;
        if (sl.kind === 'fetch') { m = 0; for (const tc of targets[sl.c]) if (c[Lb + tc] + c[Bt + tc]) for (const mm of (cls[tc] as any).masks) m |= mm; }
        if (sl.kind === 'amp' || !m) continue;
        mana += n; pipColors.forEach((p, j) => { if (m & p) per[j] += n; });
      }
      let inHand = 0; for (let cc = 0; cc < K; cc++) if (isLand[cc] || cls[cc].kind === 'dork' || cls[cc].kind === 'amp') inHand += c[H + cc];
      return (pipColors.length ? Math.min(...per) : 0) * 100 + mana * 10 + Math.min(inHand, 9);
    };
    const decisions = new Map<string, { won: boolean; next: Int16Array | null }>();
    const startCache = new Map<string, Int16Array>();
    let wins = 0, played = 0;
    for (let g = 0; g < n; g++) {
      // Stop early on a time limit (checked every 200 games); the standard error then reflects the games played.
      if (g >= 300 && Date.now() - started > timeLimitMs) break;
      played++;
      let order: number[] = [], s: Int16Array | null = null;
      for (const stage of [7, 6, 5, 4]) {
        order = shuffle(all.slice());
        const h7 = new Int16Array(K); for (let i = 0; i < 7; i++) h7[order[i]]++;
        const m = mulligan(h7, stage);
        if (!m.keep) continue;
        const hk = stage + ':' + h7.join(',');
        s = startCache.get(hk) || null;
        if (!s) { s = bestStart(h7, m.bl, m.bs, depth, false).s; startCache.set(hk, s); }
        break;
      }
      s = s!.slice();
      let lib = order.slice(7), pos = 0;
      let won = false;
      for (let k = 1; k <= t && !won; k++) {
        if (drawsOn(k) && pos < lib.length) { const c = lib[pos++]; s = s.slice(); s[H + c]++; s[Lb + c]--; }
        // Decisions are shared between positions that differ only in how many blanks are left in the library.
        const sv = s[Lb]; s[Lb] = 0; const dk = keyOf(k, 99, s); s[Lb] = sv;
        let dec = decisions.get(dk);
        if (!dec) {
          const cands: Int16Array[] = [];
          const last = k >= t;
          const w = layouts(s, w => {
            const an = analyze(w, last);
            if (an.win) return true;
            if (!last) nextStates(w, an, cands);
            return false;
          });
          dec = { won: w, next: w || last ? null : choose(k, cands) };
          if (decisions.size > CACHE_MAX) decisions.clear();
          decisions.set(dk, dec);
        }
        won = dec.won;
        if (won || k >= t) break;
        const next = dec.next!;
        // A fetch changed the library (found a land, shuffled bottomed cards in): the rest is a fresh shuffle.
        let changed = false; for (let c = 0; c < K; c++) if (next[Lb + c] !== s[Lb + c] || next[Bt + c] !== s[Bt + c]) { changed = true; break; }
        if (changed) { lib = []; pos = 0; for (let c = 0; c < K; c++) for (let i = 0; i < next[Lb + c]; i++) lib.push(c); shuffle(lib); }
        s = next;
      }
      if (won) wins++;
    }
    const p = wins / played;
    return { p, se: Math.sqrt(p * (1 - p) / played), n: played };
  };

  return { exact, sample, classes: cls, hasCreatureMana };
}

/** P(X can be cast on or before turn t) with optimal play, exactly. */
export function goldfish(cards: GCard[], X: Cost, t: number, onDraw: boolean, creatures = true): GoldfishResult {
  return makeModel(cards, X, t, onDraw, creatures).exact()!;
}
