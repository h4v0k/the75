// "What does X need to make Top 8?" for Discord /ask: simulates the rest of the Swiss from the real standings.
// For each record the player could go in the remaining rounds, the field plays out the other rounds many times
// (Swiss pairings top-down by points, random within a point group, coin-flip matches with a few draws) and we count how
// often the player finishes inside the cut. Tiebreakers aren't known ahead of time, so ties on points are split by the
// current standings order plus chance: answers on the bubble are odds, not promises.
// The event's structure (Swiss rounds, cut, a day-two points cut, an early-qualification win count) comes from
// MetaScout's events.meta.structure when it's been entered (e.g. World Championship 32), else from the caller.

export const DRAW_RATE = 0.03;

/** A small seeded random generator (mulberry32), so results are repeatable for the same inputs. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const parseRec = rec => { const [w, l, d] = String(rec || '').split('-').map(n => parseInt(n, 10) || 0); return { w, l, d }; };

/**
 * One player's chances by final record.
 *   field: [{ name, points, wins, rank }] players still in the event (rank = current standings order, 1 = best)
 *   me: index into field; remaining: Swiss rounds left; cut: places that advance; earlyWins: wins that lock a spot early
 *   (those players leave the pairings), or null.
 * Returns [{ wins, losses, draws, top: chance 0..1 }] for each scenario, best first.
 */
export function cutOdds({ field, me, remaining, cut, earlyWins = null, sims = 800, seed = 1 }) {
  const n = field.length, R = Math.max(0, remaining | 0);
  const scenarios = [];
  for (let k = R; k >= 0; k--) scenarios.push({ wins: k, losses: R - k, draws: 0 });
  // An intentional draw in the last round is the usual way in from the top tables.
  if (R >= 1) for (let k = R - 1; k >= Math.max(0, R - 3); k--) scenarios.push({ wins: k, losses: R - 1 - k, draws: 1, idLast: true });
  const rand = rng(seed);
  const pts = new Float64Array(n), wins = new Int32Array(n), out = new Uint8Array(n);
  const order = [...Array(n).keys()];
  const result = [];
  for (const sc of scenarios) {
    // My results, round by round: wins and losses in random order, the draw (if any) last.
    let made = 0;
    for (let s = 0; s < sims; s++) {
      for (let i = 0; i < n; i++) { pts[i] = field[i].points; wins[i] = field[i].wins; out[i] = 0; }
      const mine = [];
      for (let i = 0; i < sc.wins; i++) mine.push('W');
      for (let i = 0; i < sc.losses; i++) mine.push('L');
      for (let i = mine.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [mine[i], mine[j]] = [mine[j], mine[i]]; }
      if (sc.draws) mine.push('D');
      for (let r = 0; r < R; r++) {
        // Swiss pairing among players still playing: top-down by points, random within a point group.
        const live = order.filter(i => !out[i]);
        for (let i = live.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [live[i], live[j]] = [live[j], live[i]]; }
        live.sort((a, b) => pts[b] - pts[a]);
        for (let i = 0; i < live.length; i += 2) {
          const a = live[i], b = live[i + 1];
          if (b === undefined) { pts[a] += 3; wins[a]++; continue; } // bye
          let res; // result for a: W, L or D
          if (a === me || b === me) {
            const m = mine[r];
            res = a === me ? m : m === 'W' ? 'L' : m === 'L' ? 'W' : 'D';
          } else {
            const x = rand();
            res = x < DRAW_RATE ? 'D' : x < (1 + DRAW_RATE) / 2 ? 'W' : 'L';
          }
          if (res === 'W') { pts[a] += 3; wins[a]++; } else if (res === 'L') { pts[b] += 3; wins[b]++; } else { pts[a] += 1; pts[b] += 1; }
        }
        if (earlyWins) for (const i of live) if (wins[i] >= earlyWins) out[i] = 1;
      }
      // Final standings: early qualifiers are in; the rest by points, ties by current rank with a little chance.
      const early = earlyWins ? order.filter(i => wins[i] >= earlyWins) : [];
      if (earlyWins && wins[me] >= earlyWins) { made++; continue; }
      const room = cut - early.length;
      if (room <= 0) continue;
      const myPts = pts[me];
      let ahead = 0;
      for (let i = 0; i < n && ahead < room; i++) {
        if (i === me || (earlyWins && wins[i] >= earlyWins)) continue;
        if (pts[i] > myPts) ahead++;
        else if (pts[i] === myPts) {
          // Tiebreakers: the better-ranked player now usually stays ahead (OMW tends to persist), not always.
          const better = field[i].rank < field[me].rank;
          if (rand() < (better ? 0.7 : 0.3)) ahead++;
        }
      }
      if (ahead < room) made++;
    }
    result.push({ ...sc, top: made / sims });
  }
  return result;
}

/** Turns the standings rows (meta.live_standings) into the field still playing, after any day-two cut. */
export function fieldFrom(rows, { roundsDone, cutAfterRound = null, cutMinPoints = null } = {}) {
  return rows.filter(s => !s.x).filter(s => !(cutAfterRound && roundsDone >= cutAfterRound && cutMinPoints != null && Number(s.pts) < cutMinPoints))
    .map(s => ({ name: s.n, user: s.u, points: Number(s.pts) || 0, wins: parseRec(s.rec).w, rank: Number(s.r) || 9999, rec: s.rec }));
}
