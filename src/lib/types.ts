// Display labels below go through t() (src/lib/i18n.ts): they're only ever shown, never exported or compared.
import { t } from './i18n';
// In the order of each card's legality string (scripts/cards.mjs): new formats go on the end.
export const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern', 'cedh'] as const;
export type Format = typeof FORMATS[number];
export const FORMAT_LABEL: Record<Format, string> = {
  standard: t('Standard'), pioneer: t('Pioneer'), modern: t('Modern'), legacy: t('Legacy'), vintage: t('Vintage'), pauper: t('Pauper'), premodern: t('Premodern'), cedh: 'cEDH',
};
/** cEDH (competitive Commander): 100-card singleton with a commander zone and no sideboard. */
export const isCommander = (f: Format | string | null | undefined) => f === 'cedh';
/** cmdr = the commander zone (cEDH only). */
export type Board = 'main' | 'side' | 'maybe' | 'cmdr';
export const BOARD_LABEL: Record<Board, string> = { main: t('Main'), side: t('Sideboard'), maybe: t('Considering'), cmdr: t('Commander') };
/** n = nonfoil, f = foil, e = etched */
export type Finish = 'n' | 'f' | 'e';
export const FINISH_LABEL: Record<Finish, string> = { n: t('Nonfoil'), f: t('Foil'), e: t('Etched') };
/** l = legal, b = banned, r = restricted, n = not legal */
export type Legality = 'l' | 'b' | 'r' | 'n';

/** One card (all printings share it), from core.json. */
export type Card = {
  i: string;        // oracle id
  n: string;        // full name ("Fire // Ice")
  m: string;        // mana cost
  v: number;        // mana value
  t: string;        // type line
  c: string;        // colors, e.g. "UR"
  ci: string;       // color identity
  l: string;        // legality, one letter per FORMATS entry
  k: string;        // layout
  d: string;        // default printing id
  f?: string[];     // face names, for multi-face cards
  a?: string[];     // other names decklists use for it (Universes Within / printed / flavor names)
  ja?: string;      // Japanese name: set at load time, only when the site is in Japanese (src/lib/data.ts)
  jr?: string;      // its reading in hiragana without voicing marks (kana.js fold), Japanese site only
  ji?: string;      // a Japanese printing's id, for its picture (Japanese site only)
  pr?: number;      // popularity rank (EDHREC; lower = more played)
  p?: string; h?: string; y?: string; // power, toughness, loyalty (front face)
  q?: number;       // copies allowed when not 4 (999 = any number)
  bl?: 1;           // basic land
  rl?: 1;           // reserved list
  pm?: string;      // lands only: colors it can make (Scryfall produced_mana), e.g. "WU" or "C"
  gc?: 1;           // Commander "game changer"
  cm?: string;      // commander roles (scripts/cards.mjs commanderTags): "c|p", "c|w:<name>", "B"…
};

/** Rules text and faces, from text.json. */
export type CardText = {
  x?: string; p?: string; h?: string; y?: string; df?: string; kw?: string[];
  faces?: { n: string; m: string; t: string; x: string; p?: string; h?: string; y?: string; df?: string }[];
};

/** One printing, from p/<xx>.json. */
export type Printing = {
  id: string; s: string; n: string; r: string; d: string; a: string; f: string;
  b?: 1; x?: string; u?: number; uf?: number; ue?: number; t?: number; g?: number; ge?: number; ni?: 1;
};

export type SetInfo = { n: string; t: string; d: string; i?: string };

/** What a deck stores per card. */
export type DeckEntry = { o: string; p: string; q: number; b: Board; n: string; f?: 'f' | 'e' };
/** A deck line with its card and printing filled in once data has loaded. */
export type Line = DeckEntry & { card?: Card; print?: Printing };

export type User = { id: string; username: string | null; bio: string; avatar: string; created_at: string; email?: string; email_verified?: boolean; is_admin?: boolean; has_password?: boolean; google?: boolean; passkeys?: number; reg?: RegInfo; hide_spicy?: boolean; admin_private?: boolean };
export type Passkey = { id: string; name: string; created_at: string; last_used_at: string | null };
/** Private details for tournament registration sheets (only the account owner sees them). */
export type RegInfo = { first: string; last: string; wizards: string };

export type DeckRow = {
  id: string; owner: string; name: string; format: Format; description: string; is_public: boolean;
  cover: string; colors: string; price: number; card_count: number; side_count: number;
  like_count: number; view_count: number; comment_count: number; featured: boolean; archetype: string;
  created_at: string; updated_at: string;
  owner_profile: { username: string; avatar: string } | null;
  primer?: string; cards?: DeckEntry[]; source?: string; liked?: boolean; sbguide?: SbGuide | null;
  /** Own decks in lists: '|name|name|' (lower case), for legality checks. */
  names?: string;
};

/** Sideboard guide: per opposing archetype, cards in and out on the play and on the draw. */
export type SbCard = { n: string; q: number };
export type SbRow = { name: string; arch: number | null; play: { in: SbCard[]; out: SbCard[] }; draw: { in: SbCard[]; out: SbCard[] }; same: boolean; note: string };
export type SbGuide = { rows: SbRow[]; note?: string };
/** One round in a deck's match log (owner only). */
export type Match = { id: string; played_on: string; event: string; opponent: string; start: '' | 'play' | 'draw'; gw: number; gl: number; gd: number; result: 'W' | 'L' | 'D'; notes: string; created_at: string };

export type Comment = { id: string; body: string; created_at: string; user_id: string; author: { username: string; avatar: string } };
