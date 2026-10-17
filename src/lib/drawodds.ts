// "Will I see this card?" with real mulligans: London mulligan with Frank Karsten's keep rules (keep 7 with 2–5
// lands; after a mulligan put cards on the bottom, spells first if you have more than three, then keep 2–4 lands),
// keeping copies of the card you're looking for when there's a choice. Exact (every hand counted), no simulation.

const lnf: number[] = [0];
const ln = (n: number) => { for (let i = lnf.length; i <= n; i++) lnf[i] = lnf[i - 1] + Math.log(i); return lnf[n]; };
const C = (n: number, k: number) => (k < 0 || k > n || n < 0 ? 0 : Math.exp(ln(n) - ln(k) - ln(n - k)));

/**
 * P(at least `need` copies of a card among the cards you've seen by turn T).
 * N cards, `copies` of the card, L lands in the deck (including the card if it's a land). Turn 1 on the play is just
 * the opening hand; each later turn (and turn 1 on the draw) adds one card.
 */
export function seeChance(N: number, copies: number, L: number, cardIsLand: boolean, T: number, onDraw: boolean, need = 1): number {
  if (N < 7 || copies < need || copies > N || L > N) return 0;
  const otherLands = Math.max(0, L - (cardIsLand ? copies : 0));
  const otherSpells = Math.max(0, N - copies - otherLands);
  const draws = Math.max(0, (onDraw ? T : T - 1));
  const total7 = C(N, 7);
  let pReach = 1, p = 0;
  for (const stage of [7, 6, 5, 4]) {
    let kept = 0;
    for (let a = 0; a <= Math.min(7, copies); a++) for (let l = 0; l + a <= 7; l++) {
      const s = 7 - a - l;
      const ph = C(copies, a) * C(otherLands, l) * C(otherSpells, s) / total7;
      if (!ph) continue;
      const lands = l + (cardIsLand ? a : 0), spells = 7 - lands;
      let bl = 0, bs = 0;
      if (stage === 6) { if (spells > 3) bs = 1; else bl = 1; }
      if (stage === 5) { if (spells > 3) bs = 2; else if (spells === 3) { bl = 1; bs = 1; } else bl = 2; }
      if (stage === 4) { if (spells > 3) bs = 3; else if (spells === 3) { bl = 1; bs = 2; } else if (spells === 2) { bl = 2; bs = 1; } else bl = 3; }
      const after = lands - bl;
      const keep = stage === 7 ? lands >= 2 && lands <= 5 : stage === 4 ? true : after >= 2 && after <= 4;
      if (!keep) continue;
      kept += ph;
      // Bottom other cards first; copies of the card only if nothing else of that kind is left.
      let keepA = a;
      if (cardIsLand) keepA -= Math.max(0, bl - l); else keepA -= Math.max(0, bs - s);
      keepA = Math.max(0, keepA);
      // Draws come from the cards not in the 7 you looked at (bottomed cards stay at the bottom).
      const left = copies - a, rest = N - 7, d = Math.min(draws, rest);
      let q = 0;
      for (let x = Math.max(0, need - keepA); x <= Math.min(d, left); x++) q += C(left, x) * C(rest - left, d - x) / C(rest, d);
      p += pReach * ph * (keepA >= need ? 1 : q);
    }
    pReach *= 1 - kept;
  }
  return p;
}
