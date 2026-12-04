// Shared shapes for the desktop tracker. Everything here is plain data, so it can be stored locally (IndexedDB),
// synced to the75 (worker/desktop.js) and tested in Node without a browser.

export type Platform = 'mtgo' | 'arena';

/** A card named in a game log. `cat` is the client's catalog id when the log gives one (MTGO CatID, Arena grpId). */
export type CardRef = { name: string; cat?: number };

/** One line of a game, for the replay. `turn` is the game turn (1, 2, 3… across both players). */
export type GameEvent = {
  t: number;              // ms since epoch
  turn: number;           // 0 before the first turn marker
  active?: 'me' | 'opp';  // whose turn it is
  actor?: 'me' | 'opp';   // who did it, when the line starts with a player
  kind: EventKind;
  text: string;           // the line with player names kept and card markup turned into [Card Name]
  cards: CardRef[];
  b?: number;             // Arena: index of the board this line shows (the game's `boards`)
};

/** The board at one step of an Arena game (the replay's board view). Rows follow the tournament layout: creatures
 *  nearest the middle (`c`), other permanents (`o`), lands nearest the player (`l`). */
export type BoardCard = { n: string; id: number; row: 'c' | 'o' | 'l'; t?: 1; atk?: 1; blk?: 1; sick?: 1; tok?: 1; dmg?: number; pt?: string; loy?: number; ctr?: number; ctrType?: number };
export type PileCard = { n: string; id: number };
export type BoardSide = { life: number; hand: number; handCards: PileCard[]; library: number; gy: PileCard[]; exile: PileCard[]; bf: BoardCard[]; mana: number };
export type BoardState = { phase: string; step: string; me: BoardSide; opp: BoardSide; stack: (PileCard & { by: 'me' | 'opp'; ability?: 1 })[] };
export type EventKind = 'turn' | 'play' | 'cast' | 'ability' | 'trigger' | 'attack' | 'block' | 'draw' | 'discard' | 'reveal' | 'mulligan' | 'keep' | 'choose' | 'result' | 'other';

export type GameRec = {
  n: number;                  // game number in the match, from 1
  onPlay: boolean | null;     // was I on the play
  myHand: number | null;      // cards I kept (7 = no mulligan)
  oppHand: number | null;
  turns: number;              // highest turn number either player reached
  won: boolean | null;        // null: no result in the log (unfinished, or a draw)
  how?: 'concede' | 'opp-concede' | 'timeout' | 'disconnect' | 'draw';
  startedAt?: number;
  endedAt?: number;
  myCards: string[];          // cards I was seen to play, cast or reveal (unique names)
  oppCards: string[];         // the same for my opponent
  mySeen?: Record<string, number>;  // copies of each seen (distinct game objects)
  oppSeen?: Record<string, number>;
  sbIn?: Record<string, number>;   // sideboard cards brought in for this game (MTGO, when the log has my deck)
  sbOut?: Record<string, number>;
};

export type MatchRec = {
  id: string;                 // stable: platform + the client's own match token
  platform: Platform;
  startedAt: number;
  endedAt?: number;
  me: string;
  opp: string;
  games: GameRec[];
  wins: number;
  losses: number;
  draws: number;
  result: 'W' | 'L' | 'D' | '';   // '' while unfinished
  format?: string;            // 'modern', 'limited'…
  formatSource?: 'log' | 'deck' | 'guess';   // the client's log, or the the75 deck played ('guess': old records, no longer made)
  mtgoMatchId?: string;       // MTGO's match id, from mtgo.log
  event?: string;             // "Modern League", "Legacy Showcase Challenge"…
  eventId?: string;
  deckName?: string;          // my deck: name of a the75 deck or a guessed archetype
  deckId?: string;            // the75 deck id, when picked
  myArch?: string;
  oppArch?: string;
  oppArchSure?: number;       // 0–1 confidence of the archetype guess
  myDeck?: Record<string, number>;   // main deck by name, game 1 (when the client log had it)
  mySide?: Record<string, number>;
  oppArchUser?: boolean;      // the player set oppArch: keep it when the log is read again
  formatUser?: boolean;
  resultUser?: boolean;       // result set by hand (a log that ends without one): re-reads keep it
  deckUser?: boolean;
  tags: string[];
  notes: string;
  source?: string;            // file it came from
  acct?: string;              // the75 account it belongs to (set when recorded while linked, or pulled); unset = not yet
  updatedAt: number;
};

/** One pick of a draft. `pick` and `pack` count from 1. */
export type Pick = { pack: number; pick: number; picked: CardRef[]; seen: CardRef[]; t?: number };

export type DraftRec = {
  id: string;
  platform: Platform;
  startedAt: number;
  event: string;              // client event name, e.g. QuickDraft_SOS_20260831
  set?: string;               // set code when the event name gives one
  kind: 'bot' | 'human' | 'unknown';
  picks: Pick[];
  wins: number;
  losses: number;
  done: boolean;
  deck?: CardRef[];
  notes: string;
  acct?: string;              // as on MatchRec
  updatedAt: number;
};
