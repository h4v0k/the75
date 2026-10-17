// Exact cast probabilities for a real mana base: no rules of thumb, no game-play decisions.
//
// Same question and assumptions as Frank Karsten's 2022 model (London mulligan with his keep rules, counting only
// games where you've drawn at least T lands, only untapped lands for one-drops), but instead of turning each card into
// "N sources of one color" it counts every combination of land kinds you could draw. So gold cards, hybrid pips and
// dual lands are exact, and it works on the play or on the draw.
//
// A land is described by its "mask": the colors it can make (one mana per land). A card's pips are each a set of
// allowed colors. Whether the lands drawn can pay the pips is a matching problem, decided with Hall's condition.

export const BIT: Record<string, number> = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 };
export type LandGroup = { mask: number; untapped: boolean; qty: number };
export type Pip = number; // mask of allowed colors

const lnf = (() => { const t = [0]; for (let i = 1; i <= 400; i++) t[i] = t[i - 1] + Math.log(i); return t; })();
const binom = (n: number, k: number) => (k < 0 || k > n || n < 0 ? 0 : Math.exp(lnf[n] - lnf[k] - lnf[n - k]));
const bits = (m: number) => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; };

/** All ways to put n identical items into the given capacities: arrays of counts. */
function* compositions(n: number, caps: number[], i = 0, cur: number[] = []): Generator<number[]> {
  if (i === caps.length - 1) { if (n <= caps[i]) yield [...cur, n]; return; }
  for (let x = Math.min(n, caps[i]); x >= 0; x--) { cur.push(x); yield* compositions(n - x, caps, i + 1, cur); cur.pop(); }
}

/** Can lands with these mask counts pay the pips? Hall's condition over groups of identical pips. */
export function canPay(landCounts: Map<number, number>, pips: Pip[]): boolean {
  if (!pips.length) return true;
  const kinds = new Map<number, number>(); for (const p of pips) kinds.set(p, (kinds.get(p) || 0) + 1);
  const ks = [...kinds.entries()];
  for (let sub = 1; sub < 1 << ks.length; sub++) {
    let need = 0, allowed = 0;
    ks.forEach(([m, c], i) => { if (sub & (1 << i)) { need += c; allowed |= m; } });
    let have = 0; for (const [m, c] of landCounts) if (m & allowed) have += c;
    if (have < need) return false;
  }
  return true;
}

const cache = new Map<string, number>();

/**
 * P(the lands seen by turn T can pay `pips` | at least T lands seen), with Karsten's London mulligan rules.
 * `spells` = nonland cards, `lands` = land groups (anything that doesn't help is just a land with mask 0).
 */
export function exactCast(spells: number, lands: LandGroup[], T: number, pips: Pip[], onDraw = false): number {
  T = Math.max(1, Math.round(T));
  const relevant = pips.reduce((a, p) => a | p, 0);
  // Collapse lands into classes by the relevant colors they make (tapped lands make nothing on turn one).
  const cls = new Map<number, number>();
  for (const g of lands) {
    const m = T === 1 && !g.untapped ? 0 : g.mask & relevant;
    cls.set(m, (cls.get(m) || 0) + g.qty);
  }
  // Mulligan bottoming order, least useful land first: fewest relevant colors, then colors the fewest pips can use,
  // then a fixed tie-break.
  const demand = (m: number) => pips.filter(p => p & m).length;
  const masks = [...cls.keys()].sort((a, b) => bits(a) - bits(b) || demand(a) - demand(b) || a - b);
  const counts = [spells, ...masks.map(m => cls.get(m)!)];
  const N = counts.reduce((a, b) => a + b, 0);
  const key = `${N}|${T}|${onDraw ? 1 : 0}|${pips.join(',')}|${masks.map((m, i) => `${m}:${counts[i + 1]}`).join(',')}|${spells}`;
  const hit = cache.get(key); if (hit !== undefined) return hit;

  const K = counts.length;
  const draws = (onDraw ? T : T - 1);
  // Precomputed binomials (counts are at most a few dozen; hands at most 7 + draws cards).
  const B: number[][] = []; for (let n = 0; n <= N; n++) { B[n] = []; for (let k = 0; k <= Math.min(n, 7 + draws); k++) B[n][k] = binom(n, k); }
  const bn = (n: number, k: number) => (k < 0 || k > n ? 0 : B[n][k]);
  // Hall's condition, precomputed: for each group of pip kinds, how many pips it needs and which land classes help.
  const kinds = new Map<number, number>(); for (const p of pips) kinds.set(p, (kinds.get(p) || 0) + 1);
  const ks = [...kinds.entries()];
  const halls: { need: number; cls: number[] }[] = [];
  for (let sub = 1; sub < 1 << ks.length; sub++) {
    let need = 0, allowed = 0;
    ks.forEach(([m, c], i) => { if (sub & (1 << i)) { need += c; allowed |= m; } });
    const cl: number[] = []; masks.forEach((m, i) => { if (m & allowed) cl.push(i + 1); });
    halls.push({ need, cls: cl });
  }
  const pays = (f: number[]) => { for (const hc of halls) { let have = 0; for (const i of hc.cls) have += f[i]; if (have < hc.need) return false; } return true; };
  const total7 = B[N][7];
  let pReach = 1, succ = 0, rel = 0;
  const f = new Array(K).fill(0);
  for (const stage of [7, 6, 5, 4]) {
    let kept = 0;
    for (const hand of compositions(7, counts)) {
      let ph = 1; for (let i = 0; i < K; i++) ph *= bn(counts[i], hand[i]); ph /= total7;
      if (!ph) continue;
      const h = [...hand];
      const landsIn = () => { let s = 0; for (let i = 1; i < K; i++) s += h[i]; return s; };
      const bottomLands = (n: number) => { for (let i = 1; i < K && n > 0; i++) { const b = Math.min(h[i], n); h[i] -= b; n -= b; } };
      let keep: boolean;
      if (stage === 7) keep = landsIn() >= 2 && landsIn() <= 5;
      else if (stage === 6) { if (h[0] > 3) h[0]--; else bottomLands(1); keep = landsIn() >= 2 && landsIn() <= 4; }
      else if (stage === 5) { if (h[0] > 3) h[0] -= 2; else if (h[0] === 3) { bottomLands(1); h[0]--; } else bottomLands(2); keep = landsIn() >= 2 && landsIn() <= 4; }
      else { if (h[0] > 3) h[0] -= 3; else if (h[0] === 3) { bottomLands(1); h[0] -= 2; } else if (h[0] === 2) { bottomLands(2); h[0]--; } else bottomLands(3); keep = true; }
      if (!keep) continue;
      kept += ph;
      const lib = counts.map((c, i) => c - hand[i]);
      const libTotal = bn(N - 7, draws);
      const handLands = landsIn();
      for (const dr of compositions(draws, lib)) {
        let pd = 1; for (let i = 0; i < K; i++) pd *= bn(lib[i], dr[i]); pd /= libTotal;
        if (!pd) continue;
        if (handLands + draws - dr[0] < T) continue;
        for (let i = 0; i < K; i++) f[i] = h[i] + dr[i];
        const w = pReach * ph * pd;
        rel += w;
        if (pays(f)) succ += w;
      }
    }
    pReach *= 1 - kept;
  }
  const p = rel ? succ / rel : 0;
  if (cache.size > 20000) cache.clear();
  cache.set(key, p);
  return p;
}

/** Karsten's consistency bar: (89 + mana value)%, capped at mana value 7 like his tables. */
export const target = (T: number) => (89 + Math.min(Math.max(1, T), 7)) / 100;

/** Pips of a mana cost as masks; generic, X and Phyrexian pips need no particular color. */
export function pipsOf(cost: string): Pip[] {
  const out: Pip[] = [];
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const s = m[1].toUpperCase();
    if (/^[WUBRGC]$/.test(s)) out.push(BIT[s]);
    else if (/^[WUBRG]\/[WUBRG]$/.test(s)) out.push(BIT[s[0]] | BIT[s[2]]);
  }
  return out;
}
