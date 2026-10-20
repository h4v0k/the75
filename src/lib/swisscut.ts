// Toolbox → Rounds and cut table: how many Swiss rounds an event runs, and which records make the top cut.
// Pure functions, no DOM, so they're unit tested in tests/unit.mjs.
//
// Model: every match is a coin flip and nobody draws by accident, so after R rounds the number of players on W wins
// is N × C(R, W) / 2^R. That is exact when N is a power of two and a close average otherwise (pair-downs and byes
// move a few players a bit). Optional: in the last round, players whose intentional draw can't miss the cut take it
// (everyone level with or above them, counted together, fits in the cut).
import { recommendedRounds } from './top8';

export { recommendedRounds };
export type RecordRow = { wins: number; losses: number; draws: number; points: number; players: number; above: number; status: 'in' | 'bubble' | 'out'; chance: number };

const choose = (n: number, k: number) => { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };

export function cutTable(players: number, rounds: number, cut: number, lastRoundIds = false): RecordRow[] {
  const N = Math.max(2, Math.floor(players)), R = Math.max(1, Math.min(18, Math.floor(rounds)));
  type B = { wins: number; losses: number; draws: number; players: number };
  let rows: B[];
  if (!lastRoundIds || R < 2) {
    rows = Array.from({ length: R + 1 }, (_, i) => ({ wins: R - i, losses: i, draws: 0, players: N * choose(R, R - i) / 2 ** R }));
  } else {
    // Standings going into the last round.
    const pre = Array.from({ length: R }, (_, i) => ({ wins: R - 1 - i, players: N * choose(R - 1, R - 1 - i) / 2 ** (R - 1) }));
    // From the top, a whole bucket draws when everyone at or above it fits in the cut. Nobody below can catch up:
    // one win fewer plus a last-round win is 3W points, less than a draw's 3W + 1.
    let above = 0, drawTo = -1;
    for (let i = 0; i < pre.length; i++) { if (above + pre[i].players <= cut + 1e-9) { above += pre[i].players; drawTo = i; } else break; }
    const out = new Map<string, B>();
    const add = (w: number, l: number, d: number, n: number) => { const k = `${w}-${l}-${d}`; const b = out.get(k); if (b) b.players += n; else out.set(k, { wins: w, losses: l, draws: d, players: n }); };
    pre.forEach((b, i) => {
      const losses = R - 1 - b.wins;
      if (i <= drawTo) add(b.wins, losses, 1, b.players);
      else { add(b.wins + 1, losses, 0, b.players / 2); add(b.wins, losses + 1, 0, b.players / 2); }
    });
    rows = [...out.values()];
  }
  // Points never tie across these records (3W and 3W + 1 differ), so each record is its own band of the standings.
  rows.sort((a, b) => (b.wins * 3 + b.draws) - (a.wins * 3 + a.draws));
  let above = 0;
  return rows.map(r => {
    const before = above;
    above += r.players;
    const status: RecordRow['status'] = above <= cut + 1e-9 ? 'in' : before >= cut - 1e-9 ? 'out' : 'bubble';
    const chance = status === 'in' ? 1 : status === 'out' ? 0 : (cut - before) / r.players;
    return { wins: r.wins, losses: r.losses, draws: r.draws, points: r.wins * 3 + r.draws, players: r.players, above: before, status, chance };
  });
}

/** The Magic Tournament Rules' recommended Swiss rounds by player count (Appendix E), for the reference table. */
export const ROUND_BANDS: { from: number; to: number | null; rounds: number }[] = [
  { from: 2, to: 2, rounds: 1 }, { from: 3, to: 4, rounds: 2 }, { from: 5, to: 8, rounds: 3 }, { from: 9, to: 16, rounds: 4 },
  { from: 17, to: 32, rounds: 5 }, { from: 33, to: 64, rounds: 6 }, { from: 65, to: 128, rounds: 7 }, { from: 129, to: 226, rounds: 8 },
  { from: 227, to: 409, rounds: 9 }, { from: 410, to: null, rounds: 10 },
];
