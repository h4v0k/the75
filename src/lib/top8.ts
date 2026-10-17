// Top 8 draw calculator: can a player intentionally draw (ID) and still make the cut?
// Pure functions, no DOM, so they're unit tested in tests/unit.mjs.
//
// Rules used (Magic Tournament Rules, appendix C):
//  - Match points: win 3, draw 1, loss 0. A bye is a 2-0 win.
//  - Tiebreakers in order: Opponents' Match-win % (OMW), Game-win % (GW), Opponents' Game-win % (OGW).
//  - A player's own match-win % counts at least 1/3 when used inside someone's OMW (the 33% floor).
// Standings screens show OMW and GW but not who played whom, so the next round's effect on OMW is modelled,
// not known. Points alone settle most cases; breakers only matter on the bubble, and those answers are odds.

export type Player = {
  rank: number;
  name: string;
  points: number;
  w: number; l: number; d: number;
  omw: number; // 0..1
  gw: number;  // 0..1
};

export type Setup = {
  players: Player[];      // everyone in the standings you have (any order)
  me: number;             // index into players
  totalPlayers: number;   // people in the event (unlisted ones are assumed to be below the lowest listed)
  roundsPlayed: number;
  totalRounds: number;    // Swiss rounds
  cut: number;            // 8 for top 8
  opponent?: number | null; // index of this round's opponent, if known
  winRate?: number;       // your chance to win a match you play (0..1), default .5
  sims?: number;
  seed?: number;
};

export type Verdict = 'locked' | 'safe' | 'likely' | 'risky' | 'out';

export type Result = {
  myIdPoints: number;              // your final points if you ID every remaining round
  remaining: number;
  /** Others who can still finish level with or above your ID total, by their best case. */
  threats: { name: string; points: number; max: number }[];
  lockedByPoints: boolean;         // guaranteed: fewer than `cut` players can reach your ID total at all
  lockedByPairings: boolean;       // final round only: guaranteed under top-down Swiss pairings
  inWithLoss: boolean;             // you make it even if you lose out
  id: number;                      // P(top cut) if you ID out
  win: number;                     // P(top cut) if you win this round (then ID the rest)
  loss: number;                    // P(top cut) if you lose this round (then play the rest)
  play: number;                    // P(top cut) if you play this round at winRate
  verdict: Verdict;
  likelyOpponents: { name: string; share: number }[]; // who you'd likely be paired against, when not given
  missing: number;                 // unlisted players who could still matter (0 = your list covers everyone who can catch you)
  notes: string[];
};

/** Wizards' recommended number of Swiss rounds for a competitive event of n players. */
export function recommendedRounds(n: number): number {
  if (n <= 2) return 1;
  if (n <= 4) return 2;
  if (n <= 8) return 3;
  if (n <= 16) return 4;
  if (n <= 32) return 5;
  if (n <= 64) return 6;
  if (n <= 128) return 7;
  if (n <= 226) return 8;
  if (n <= 409) return 9;
  return 10;
}

/* ---------------- reading standings text ---------------- */

const pct = (s: string): number | null => {
  let t = s.replace(/[^\d.,]/g, '').replace(',', '.');
  if (!t) return null;
  if (!t.includes('.') && t.length === 3 && +t > 100) t = t.slice(0, 2) + '.' + t.slice(2); // "645%" → 64.5
  const v = parseFloat(t);
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v / 100 : null;
};

/** Record like 3-1-0, 3-1, or OCR's "40-0" (a lost dash). */
function record(tok: string): [number, number, number] | null {
  const parts = tok.split(/[-–—]/).filter(Boolean);
  if (parts.length === 3 && parts.every(p => /^\d{1,2}$/.test(p))) return parts.map(Number) as [number, number, number];
  if (parts.length === 2 && parts.every(p => /^\d{1,2}$/.test(p))) {
    if (parts[0].length === 2) return [+parts[0][0], +parts[0][1], +parts[1]];
    if (parts[1].length === 2) return [+parts[0], +parts[1][0], +parts[1][1]];
    return [+parts[0], +parts[1], 0];
  }
  return null;
}

/** Fill in W-L-D from points when the record is missing or doesn't add up. */
function fixRecord(p: Player, rounds: number) {
  if (3 * p.w + p.d === p.points && (!rounds || p.w + p.l + p.d <= rounds)) return;
  const w = Math.floor(p.points / 3), d = p.points - 3 * w;
  p.w = w; p.d = d; p.l = Math.max(0, (rounds || w + d) - w - d);
}

/**
 * Reads pasted or OCR'd standings: one player per line, "rank name points W-L-D OMW% GW%".
 * Tolerates stray symbols, missing columns after points, and repeated rows from overlapping screenshots.
 */
export function parseStandings(text: string): { players: Player[]; round: number | null } {
  const round = (() => { const m = text.match(/round\s*(\d{1,2})/i); return m ? +m[1] : null; })();
  const byRank = new Map<number, Player>();
  for (const raw of text.split(/\r?\n/)) {
    const toks = raw.replace(/[|§=©®«»_~]+/g, ' ').trim().split(/\s+/)
      .map(t => t.replace(/^[^\w%.-]+|[^\w%.]+$/g, '')).filter(Boolean);
    if (toks.length < 3) continue;
    const rank = toks[0].replace(/[.,:)]$/, '');
    if (!/^\d{1,4}$/.test(rank)) continue;
    // The points column is the first bare 1-2 digit number after the name, followed by a record or a number.
    let pi = -1;
    for (let i = 2; i < toks.length; i++) {
      if (/^\d{1,2}$/.test(toks[i]) && (i + 1 >= toks.length || record(toks[i + 1]) || /^\d/.test(toks[i + 1]))) { pi = i; break; }
    }
    if (pi < 2) continue;
    const name = toks.slice(1, pi).join(' ').replace(/\s*[.…]+$/, '…').replace(/^…$/, '');
    if (!/[A-Za-z]/.test(name)) continue;
    const rest = toks.slice(pi + 1);
    let rec: [number, number, number] | null = null, omw: number | null = null, gw: number | null = null;
    for (const t of rest) {
      if (!rec && !omw && record(t)) { rec = record(t); continue; }
      if (omw === null && /[%.,]/.test(t) && pct(t) !== null) { omw = pct(t); continue; }
      if (omw === null && rec && pct(t) !== null && /^\d{3}$/.test(t)) { omw = pct(t); continue; } // "645"
      if (omw !== null && gw === null && pct(t) !== null) { gw = pct(t); continue; }
    }
    const p: Player = { rank: +rank, name, points: +toks[pi], w: rec?.[0] ?? 0, l: rec?.[1] ?? 0, d: rec?.[2] ?? 0, omw: omw ?? 0.5, gw: gw ?? 0.5 };
    if (p.points > 60) continue;
    byRank.set(p.rank, p);
  }
  const players = [...byRank.values()].sort((a, b) => a.rank - b.rank);
  const rounds = round ?? Math.max(0, ...players.map(p => p.w + p.l + p.d));
  for (const p of players) fixRecord(p, rounds);
  return { players, round };
}

/* ---------------- simulation ---------------- */

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

type SimP = {
  pts: number;
  // Old opponents: modelled as `r` players whose average match-win % is the shown OMW.
  oldOppPts: number; oldOppRounds: number; oldN: number;
  newOpp: number[];  // indices of opponents from simulated rounds
  gp: number; gPlayed: number; // game points / games played (for GW%)
  idx: number;
};

/** Swiss pairing: top-down by points, random within a point group, pair-downs from the group above. */
function pairRound(order: number[], pts: (i: number) => number, rand: () => number, fixed: [number, number] | null): [number, number | null][] {
  const list = order.filter(i => !fixed || (i !== fixed[0] && i !== fixed[1]));
  // shuffle then stable-sort by points: random within groups
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  list.sort((a, b) => pts(b) - pts(a));
  const out: [number, number | null][] = fixed ? [fixed] : [];
  for (let i = 0; i < list.length; i += 2) out.push([list[i], i + 1 < list.length ? list[i + 1] : null]);
  return out;
}

const mwOf = (pts: number, rounds: number) => Math.max(1 / 3, rounds ? pts / (3 * rounds) : 0);

/** Who can still finish level with or above `target` points, given `rem` rounds left, ignoring pairings. */
function threatsFor(players: Player[], me: number, target: number, rem: number, opp: number | null) {
  return players.map((p, i) => ({ i, name: p.name, points: p.points, max: p.points + 3 * rem - (i === opp ? 2 : 0) }))
    .filter(t => t.i !== me && t.max >= target);
}

export function analyze(s: Setup): Result {
  const notes: string[] = [];
  const cut = Math.max(1, s.cut | 0);
  const remaining = Math.max(0, s.totalRounds - s.roundsPlayed);
  const winRate = s.winRate ?? 0.5;
  const sims = s.sims ?? 6000;
  const me = s.players[s.me];
  const opp = s.opponent ?? null;
  // Unlisted players: assumed to sit below the lowest listed player.
  const listed = s.players.length;
  const unlisted = Math.max(0, s.totalPlayers - listed);
  const lowest = listed ? Math.min(...s.players.map(p => p.points)) : 0;
  const all: Player[] = s.players.concat(Array.from({ length: unlisted }, (_, k) => ({
    rank: 10000 + k, name: '(not in screenshots)', points: Math.max(0, lowest - 3), w: 0, l: 0, d: 0, omw: 0.45, gw: 0.45,
  })));
  // A player at the same points as the lowest listed could also be unlisted (screenshot cut off mid-group).
  const myIdPoints = me.points + remaining;
  const reachFloor = myIdPoints - 3 * remaining; // anyone at or above this can still tie your ID total
  const missing = unlisted > 0 && lowest >= reachFloor ? unlisted : 0;
  if (missing) notes.push(`Your list ends at ${lowest} points, but players at ${reachFloor}+ can still reach ${myIdPoints}. Add the next screenshot so nobody is missed.`);
  if (remaining === 0) notes.push('Swiss is over: the standings already decide the cut.');

  const threats = threatsFor(s.players, s.me, myIdPoints, remaining, opp).map(({ name, points, max }) => ({ name, points, max }));
  const lockedByPoints = !missing && threats.length <= cut - 1;
  const lossPoints = me.points; // lose out
  const lossThreats = threatsFor(s.players, s.me, lossPoints, remaining, null);
  const inWithLoss = !missing && lossThreats.length <= cut - 1;

  const rand = rng(s.seed ?? 7);
  const r0 = s.roundsPlayed;

  // Final round, pairing-aware worst case: within each pairing at most the best combined outcome counts.
  let lockedByPairings = lockedByPoints;
  const oppCount = new Map<number, number>();

  type Plan = 'id' | 'win' | 'loss' | 'play';
  const runOnce = (plan: Plan, collectOpp: boolean): boolean => {
    const P: SimP[] = all.map((p, i) => ({
      pts: p.points, idx: i,
      oldN: r0, oldOppRounds: r0, oldOppPts: Math.max(1 / 3, p.omw) * 3 * r0,
      newOpp: [],
      gPlayed: 2.5 * r0, gp: p.gw * 3 * 2.5 * r0,
    }));
    const order = P.map((_, i) => i);
    let myOpp: number | null = null;
    for (let rd = 0; rd < remaining; rd++) {
      const fixed: [number, number] | null = rd === 0 && opp !== null ? [s.me, opp] : null;
      const pairs = pairRound(order, i => P[i].pts, rand, fixed);
      for (const [a, b] of pairs) {
        if (b === null) { P[a].pts += 3; P[a].gp += 6; P[a].gPlayed += 2; continue; } // bye
        P[a].newOpp.push(b); P[b].newOpp.push(a);
        if (rd === 0 && (a === s.me || b === s.me)) myOpp = a === s.me ? b : a;
        let res: number; // 3 = a wins, 0 = b wins, 1 = draw
        const mine = a === s.me || b === s.me;
        if (mine) {
          const mySide = a === s.me ? 'a' : 'b';
          let myRes: number;
          if (plan === 'id') myRes = 1;
          else if (plan === 'win') myRes = rd === 0 ? 3 : 1;
          else if (plan === 'loss') myRes = rd === 0 ? 0 : (rand() < winRate ? 3 : 0);
          else myRes = rand() < winRate ? 3 : 0;
          res = mySide === 'a' ? myRes : (myRes === 1 ? 1 : 3 - myRes);
        } else {
          // Two players who are both comfortably in tend to ID; everyone else plays it out.
          const both = P[a].pts + (remaining - rd) >= myIdPoints && P[b].pts + (remaining - rd) >= myIdPoints && rd === remaining - 1;
          res = both && rand() < 0.85 ? 1 : (rand() < 0.03 ? 1 : (rand() < 0.5 ? 3 : 0));
        }
        if (res === 1) { P[a].pts += 1; P[b].pts += 1; P[a].gp += 1.5; P[b].gp += 1.5; P[a].gPlayed += 1.5; P[b].gPlayed += 1.5; }
        else {
          const [wi, li] = res === 3 ? [a, b] : [b, a];
          const three = rand() < 0.45;
          P[wi].pts += 3; P[wi].gp += 6; P[wi].gPlayed += three ? 3 : 2;
          P[li].gp += three ? 3 : 0; P[li].gPlayed += three ? 3 : 2;
        }
      }
      // Old opponents keep playing too: move their combined points a random amount.
      for (const p of P) {
        if (!p.oldN) continue;
        const mw = p.oldOppPts / (3 * p.oldOppRounds);
        let add = 0;
        for (let k = 0; k < p.oldN; k++) add += rand() < mw ? 3 : (rand() < 0.04 ? 1 : 0);
        p.oldOppPts += add; p.oldOppRounds += p.oldN;
      }
    }
    if (collectOpp && myOpp !== null && myOpp < listed) oppCount.set(myOpp, (oppCount.get(myOpp) || 0) + 1);
    const R = r0 + remaining;
    const omw = (p: SimP) => {
      let sum = p.oldN ? Math.max(1 / 3, p.oldOppPts / (3 * p.oldOppRounds)) * p.oldN : 0, n = p.oldN;
      for (const o of p.newOpp) { sum += mwOf(P[o].pts, R); n++; }
      return n ? sum / n : 0;
    };
    const key = P.map(p => ({ i: p.idx, pts: p.pts, omw: omw(p), gw: p.gPlayed ? p.gp / (3 * p.gPlayed) : 0, tie: rand() }));
    key.sort((x, y) => y.pts - x.pts || y.omw - x.omw || y.gw - x.gw || y.tie - x.tie);
    return key.findIndex(k => k.i === s.me) < cut;
  };

  const prob = (plan: Plan, collect = false) => {
    if (remaining === 0) { const sorted = [...all].sort((a, b) => b.points - a.points || b.omw - a.omw || b.gw - a.gw); return sorted.indexOf(me) < cut ? 1 : 0; }
    let n = 0; for (let k = 0; k < sims; k++) if (runOnce(plan, collect)) n++; return n / sims;
  };

  const id = lockedByPoints ? 1 : prob('id', opp === null);
  const win = remaining ? prob('win') : id;
  const loss = inWithLoss ? 1 : (remaining ? prob('loss') : id);
  const play = remaining ? winRate * win + (1 - winRate) * loss : id;

  // Final round: is the ID safe under every top-down pairing we can draw, not just on average?
  if (!lockedByPoints && remaining === 1 && !missing) {
    let worst = 0;
    const pairings = 400;
    for (let k = 0; k < pairings; k++) {
      const pairs = pairRound(s.players.map((_, i) => i), i => s.players[i].points, rand, opp !== null ? [s.me, opp] : null);
      let count = 0;
      for (const [a, b] of pairs) {
        if (a === s.me || b === s.me) { const o = a === s.me ? b : a; if (o !== null && s.players[o].points + 1 >= myIdPoints) count++; continue; }
        const pa = s.players[a].points, pb = b === null ? -99 : s.players[b].points;
        if (b === null) { if (pa + 3 >= myIdPoints) count++; continue; }
        // best for the threat count: both draw (+1 each) or one wins (+3)
        const drawBoth = (pa + 1 >= myIdPoints ? 1 : 0) + (pb + 1 >= myIdPoints ? 1 : 0);
        const oneWins = Math.max((pa + 3 >= myIdPoints ? 1 : 0) + (pb >= myIdPoints ? 1 : 0), (pb + 3 >= myIdPoints ? 1 : 0) + (pa >= myIdPoints ? 1 : 0));
        count += Math.max(drawBoth, oneWins);
      }
      worst = Math.max(worst, count);
    }
    lockedByPairings = worst <= cut - 1;
  }

  const sure = lockedByPoints || lockedByPairings;
  const pId = sure ? 1 : id;
  const verdict: Verdict = sure ? 'locked' : pId >= 0.97 ? 'safe' : pId >= 0.85 ? 'likely' : pId > 0.005 ? 'risky' : 'out';
  if (!sure && remaining > 1) notes.push(`"ID" here means drawing all ${remaining} remaining rounds.`);
  if (!sure && pId > 0 && pId < 1) notes.push('Odds come from tiebreakers, which shift with results you can\'t see from standings (your past opponents\' matches). Treat them as estimates.');
  const likelyOpponents = opp === null ? [...oppCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([i, c]) => ({ name: s.players[i].name, share: c / sims })) : [];
  return { myIdPoints, remaining, threats, lockedByPoints, lockedByPairings, inWithLoss, id: pId, win, loss, play, verdict, likelyOpponents, missing, notes };
}
