// Toolbox → Guess the deck: which archetype is my opponent on, given the cards I've seen?
// Pure ranking (unit tested); the page loads the archetypes from MetaScout.
//
// Bayes with the meta as the prior: P(archetype | seen) ∝ meta share × Π P(card shows up | archetype). A card's chance
// is the share of the archetype's recent lists that play it (main deck, or main or sideboard after game 1). Cards no
// list plays get a small floor instead of zero, so one spicy card doesn't rule an archetype out.

export type GuessStat = { card: string; incl: number; avg: number };
export type GuessArch = { id: number; name: string; colors: string; share: number; main: GuessStat[]; side: GuessStat[] };
export type Guess = { id: number; name: string; colors: string; share: number; p: number; matched: number; missing: string[]; expectMain: GuessStat[]; expectSide: GuessStat[] };

const FLOOR = 0.01;
// Among archetypes that don't show up in the data at all (the long tail of brews), how much prior mass to keep.
const OTHER = 0.04;
const key = (s: string) => s.toLowerCase().split(' // ')[0].replace(/[’‘]/g, "'").trim();

export function guessDeck(archs: GuessArch[], seen: string[], opts: { postboard?: boolean; limit?: number } = {}): { guesses: Guess[]; other: number } {
  const original = new Map(seen.map(s => [key(s), s.trim()]));
  const want = [...original.keys()].filter(Boolean);
  const total = archs.reduce((s, a) => s + Math.max(0, a.share), 0) || 1;
  const scored = archs.map(a => {
    const main = new Map(a.main.map(c => [key(c.card), c]));
    const side = new Map(a.side.map(c => [key(c.card), c]));
    let logL = Math.log(Math.max(a.share, 1e-4) / total * (1 - OTHER));
    let matched = 0;
    const missing: string[] = [];
    for (const c of want) {
      const m = main.get(c)?.incl ?? 0;
      const s = opts.postboard ? side.get(c)?.incl ?? 0 : 0;
      // Seen in either board: the chance the list plays it in at least one of them.
      const incl = Math.min(1, 1 - (1 - m) * (1 - s));
      if (incl > 0.05) matched++; else missing.push(original.get(c) || c);
      logL += Math.log(Math.max(FLOOR, incl));
    }
    return { a, logL, matched, missing };
  });
  // Everything else in the meta: no card information, so every seen card gets the floor.
  const otherL = Math.log(OTHER) + want.length * Math.log(FLOOR);
  const top = Math.max(otherL, ...scored.map(s => s.logL));
  const z = Math.exp(otherL - top) + scored.reduce((n, s) => n + Math.exp(s.logL - top), 0);
  const seenSet = new Set(want);
  const guesses = scored
    .map(({ a, logL, matched, missing }) => ({
      id: a.id, name: a.name, colors: a.colors, share: a.share, p: Math.exp(logL - top) / z, matched, missing,
      expectMain: a.main.filter(c => !seenSet.has(key(c.card)) && c.incl >= 0.5).sort((x, y) => y.incl - x.incl || y.avg - x.avg).slice(0, 16),
      expectSide: a.side.filter(c => !seenSet.has(key(c.card)) && c.incl >= 0.25).sort((x, y) => y.incl - x.incl || y.avg - x.avg).slice(0, 12),
    }))
    .sort((x, y) => y.p - x.p)
    .slice(0, opts.limit ?? 6);
  return { guesses, other: Math.exp(otherL - top) / z };
}
