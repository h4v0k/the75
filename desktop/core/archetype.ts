// Naming the opponent's deck from the cards they showed, against the archetypes in MetaScout's tournament data.

export type ArchCandidate = { name: string; colors?: string; share?: number; main: { card: string; incl: number }[]; side?: { card: string; incl: number }[] };
export type ArchGuess = { name: string; sure: number; hits: number };

const key = (s: string) => s.split(' // ')[0].trim().toLowerCase();
const BASICS = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes', 'snow-covered plains', 'snow-covered island', 'snow-covered swamp', 'snow-covered mountain', 'snow-covered forest']);

/**
 * The archetype whose winning lists best explain the cards seen. Each seen card scores how often the archetype plays
 * it (main deck, or half for sideboard); the score is the average over the seen cards, so one shared staple can't win
 * on its own. `sure` mixes that score with the gap to the runner-up. Null when fewer than two nonbasic cards were seen
 * or nothing fits.
 */
export function guessArchetype(seen: string[], candidates: ArchCandidate[]): ArchGuess | null {
  const cards = [...new Set(seen.map(key))].filter(c => c && !BASICS.has(c));
  if (cards.length < 2 || !candidates.length) return null;
  const scored = candidates.map(a => {
    const main = new Map(a.main.map(c => [key(c.card), Math.min(1, c.incl > 1 ? c.incl / 100 : c.incl)]));
    const side = new Map((a.side || []).map(c => [key(c.card), Math.min(1, c.incl > 1 ? c.incl / 100 : c.incl)]));
    let total = 0, hits = 0;
    for (const c of cards) {
      const v = main.get(c) ?? (side.has(c) ? side.get(c)! * 0.5 : 0);
      total += v; if (v > 0) hits++;
    }
    // A popular archetype gets a small nudge on ties.
    return { name: a.name, score: total / cards.length + (a.share || 0) * 0.02, hits };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best || best.hits < 2 || best.score < 0.25) return null;
  const gap = next ? (best.score - next.score) / best.score : 1;
  return { name: best.name, sure: Math.max(0, Math.min(1, best.score * 0.6 + gap * 0.4)), hits: best.hits };
}

const PAIRS: Record<string, string> = {
  WU: 'Azorius', UB: 'Dimir', BR: 'Rakdos', RG: 'Gruul', GW: 'Selesnya', WB: 'Orzhov', UR: 'Izzet', BG: 'Golgari', RW: 'Boros', GU: 'Simic',
  WUB: 'Esper', UBR: 'Grixis', BRG: 'Jund', RGW: 'Naya', GWU: 'Bant', WBG: 'Abzan', URW: 'Jeskai', BGU: 'Sultai', RWB: 'Mardu', GUR: 'Temur',
};
const ORDER = 'WUBRG';
/** "Izzet", "Mono-Red", "Jund", "4-Color": a deck name from its colors, for Limited or when no archetype fits. */
export function colorName(colors: string): string {
  const cs = [...new Set(colors.toUpperCase().split('').filter(c => ORDER.includes(c)))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  if (!cs.length) return 'Colorless';
  if (cs.length === 1) return 'Mono-' + ({ W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' } as Record<string, string>)[cs[0]];
  if (cs.length >= 4) return cs.length === 5 ? '5-Color' : '4-Color';
  // Pairs and wedges are written in a fixed order; try each rotation.
  const s = cs.join('');
  for (const k of Object.keys(PAIRS)) if (k.length === s.length && [...k].sort().join('') === [...s].sort().join('')) return PAIRS[k];
  return s;
}
