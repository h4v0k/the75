// Joins what the different MTGO files say about the same match, and turns MTGO drafts into draft records.
import type { DraftRec, MatchRec, Pick } from './types.ts';
import { formatOf, mtgoTime, type CatCount, type MtgoDraft, type MtgoLogState } from './mtgo-log.ts';

/** Catalog id → card name (MTGO CatIDs and Arena grpIds both map to cards through the75's card data). */
export type NameOf = (cat: number) => string | undefined;

export function countsOf(deck: CatCount[], nameOf: NameOf, side: boolean): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of deck) {
    if (c.side !== side) continue;
    const n = nameOf(c.cat) || `#${c.cat}`;
    out[n] = (out[n] || 0) + c.qty;
  }
  return out;
}
const diff = (a: Record<string, number>, b: Record<string, number>) => {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(a)) { const d = v - (b[k] || 0); if (d > 0) out[k] = d; }
  return out;
};

/**
 * Adds event, format, my deck and per-game sideboarding from mtgo.log to a match read from its game log. Matches are
 * paired by player names and time: mtgo.log has no match tokens for every event type, but it always names the players.
 */
export function enrichFromMtgoLog(match: MatchRec, log: MtgoLogState, nameOf: NameOf): MatchRec {
  const lc = (s: string) => s.toLowerCase();
  const games = [...log.games.values()].filter(g => g.players.some(p => lc(p) === lc(match.opp)) && (!match.me || g.players.some(p => lc(p) === lc(match.me))));
  if (!games.length) return match;
  // Several matches against the same opponent in one log: take the match whose games are closest in time.
  const byMatch = new Map<string, typeof games>();
  for (const g of games) { const k = g.matchId || g.eventId || g.gameId; if (!byMatch.has(k)) byMatch.set(k, []); byMatch.get(k)!.push(g); }
  let best: typeof games | null = null, bestGap = Infinity;
  for (const gs of byMatch.values()) {
    const gap = Math.min(...gs.map(g => Math.abs(mtgoTime(log, g.t) - match.startedAt)));
    if (gap < bestGap) { best = gs; bestGap = gap; }
  }
  if (!best) return match;
  const gs = best.sort((a, b) => +a.gameId - +b.gameId);
  // Any of the match's games may carry the event (the first can open before MTGO writes the event's details).
  const ev = gs.map(g => log.events.get(g.eventId)).find(Boolean);
  const out: MatchRec = { ...match, games: match.games.map(g => ({ ...g })) };
  if (ev) { out.event = ev.description || ev.kind || out.event; out.eventId = ev.eventId; const f = formatOf(ev); if (f) { out.format = f; out.formatSource = 'log'; } }
  if (gs[0].matchId) out.mtgoMatchId = gs[0].matchId;
  const decks = gs.map(g => g.deck).filter((d): d is CatCount[] => !!d?.length);
  const first = decks[0] || (ev && log.joinDecks.get(ev.eventId));
  if (first) {
    out.myDeck = countsOf(first, nameOf, false);
    out.mySide = countsOf(first, nameOf, true);
    gs.forEach((g, i) => {
      const game = out.games[i];
      if (!game || !g.deck?.length || i === 0) return;
      const main = countsOf(g.deck, nameOf, false);
      game.sbIn = diff(main, out.myDeck!);
      game.sbOut = diff(out.myDeck!, main);
    });
  }
  return out;
}

/** An MTGO draft from mtgo.log as a draft record. Each pick pairs with the pack we were shown just before it. */
export function mtgoDraftRec(d: MtgoDraft, log: MtgoLogState, nameOf: NameOf, now = Date.now()): DraftRec {
  const picks = [...d.picks].sort((a, b) => a.t - b.t);
  const size = Math.max(...d.packs.map(p => p.cats.length), 0) || 14;
  const used = new Set<number>();
  const out: Pick[] = picks.map((p, i) => {
    // The pack offered for this pick: the first unused one with this pack id (packs come round more than once).
    let k = d.packs.findIndex((x, j) => !used.has(j) && x.packId === p.packId);
    if (k < 0) k = i < d.packs.length && !used.has(i) ? i : -1;
    if (k >= 0) used.add(k);
    const seen = k >= 0 ? d.packs[k].cats : [p.cat];
    return { pack: Math.floor(i / size) + 1, pick: (i % size) + 1, picked: [{ name: nameOf(p.cat) || '', cat: p.cat }], seen: seen.map(cat => ({ name: nameOf(cat) || '', cat })), t: p.t };
  });
  const ev = d.eventId ? log.events.get(d.eventId) : undefined;
  return {
    id: 'mtgo:' + d.token, platform: 'mtgo', startedAt: picks[0]?.t || mtgoTime(log, d.startedAt), event: ev?.description || d.description || 'MTGO draft',
    set: ev?.structure.match(/^[A-Z]\d([A-Z0-9]{3})/)?.[1] || ev?.format.match(/^([A-Z0-9]{3})x\d$/)?.[1],
    kind: /league|challenge|queue|draft/i.test(ev?.description || '') ? 'human' : 'unknown',
    picks: out, wins: 0, losses: 0, done: d.ended, notes: '', updatedAt: now,
  };
}

/** A draft's record: matches in its event that started after the draft. */
export function draftRecord(d: DraftRec, matches: MatchRec[], eventId?: string): { wins: number; losses: number } {
  const mine = matches.filter(m => m.platform === d.platform && m.startedAt >= d.startedAt && m.result && (eventId ? m.eventId === eventId : m.event === d.event));
  return { wins: mine.filter(m => m.result === 'W').length, losses: mine.filter(m => m.result === 'L').length };
}
