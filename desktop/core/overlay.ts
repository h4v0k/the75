// What the overlay shows beside the game: only public or deducible information (cards shown, the turn), never
// anything hidden.
import type { GameEvent, GameRec } from './types.ts';

export type OverlayView = {
  turn: number;
  active?: 'me' | 'opp';
  game: number;
  me: string;
  opp: string;
  oppCards: { name: string; n: number }[];
  oppArch?: string;
  unseen: { name: string; left: number; total: number }[];   // my deck minus the copies I've shown this game
  unseenTotal: number;
  lastLines: string[];
};

export function overlayView(args: { game: GameRec | undefined; events: GameEvent[]; me: string; opp: string; deck?: Record<string, number>; oppArch?: string }): OverlayView {
  const { game, events } = args;
  const last = events[events.length - 1];
  const oppCards = Object.entries(game?.oppSeen || {}).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const unseen: OverlayView['unseen'] = [];
  let unseenTotal = 0;
  if (args.deck) {
    for (const [name, total] of Object.entries(args.deck)) {
      const left = Math.max(0, total - (game?.mySeen?.[name] || 0));
      unseen.push({ name, left, total });
      unseenTotal += left;
    }
    unseen.sort((a, b) => b.left - a.left || a.name.localeCompare(b.name));
  }
  return {
    turn: last?.turn || 0, active: last?.active, game: game?.n || 1, me: args.me, opp: args.opp, oppCards, oppArch: args.oppArch,
    unseen, unseenTotal, lastLines: events.filter(e => e.kind !== 'draw' && e.kind !== 'turn').slice(-4).map(e => e.text),
  };
}
