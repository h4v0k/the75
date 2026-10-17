// What a land does for a mana base, read from its rules text: colors it makes, when it enters untapped,
// what it can fetch, what it costs in life, and whether it does anything besides make mana.
// Pure functions; tested in tests/unit.mjs against real Scryfall text (tests/fixtures/lands-sample.json).

export const COLORS = ['W', 'U', 'B', 'R', 'G'] as const;
export type Color = typeof COLORS[number];
export const BASIC_TYPE: Record<Color, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
export const TYPE_COLOR: Record<string, Color> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
const TYPES = Object.keys(TYPE_COLOR);

/** When a land can tap for mana the turn it comes down. */
export type Enters =
  | 'untapped'   // always (basics, pain lands, original duals, pathways…)
  | 'tapped'     // always tapped (triomes, gain/scry/surveil lands, bounce lands…)
  | 'shock'      // untapped for 2 life
  | 'fast'       // untapped on turns 1–3, tapped later
  | 'slow'       // tapped on turns 1–2, untapped from turn 3
  | 'check'      // untapped if you control a land of the right type
  | 'reveal'     // untapped if you reveal a card of the right type
  | 'battle'     // untapped with two or more basics
  | 'conditional'; // any other "unless" clause

export type LandInfo = {
  name: string;
  /** Colors this land can add (fetch lands: none of their own; see fetch). */
  colors: string;
  colorless: boolean;
  anyColor: boolean;
  /** Basic land types on the card (Hallowed Fountain is a Plains Island), which fetches can find. */
  types: string[];
  basic: boolean;
  enters: Enters;
  /** Land types that turn a check/reveal land untapped. */
  needs?: string[];
  /** Life paid per colored mana (pain lands, horizon lands, City of Brass…). */
  painPerUse: number;
  /** A pathway: one color or the other, chosen as it's played. */
  pathway: boolean;
  /** Its colored mana only casts some spells, so it isn't counted as a color source. */
  restricted?: boolean;
  /** Thriving land: makes its own color plus one other color chosen as it enters. */
  choose?: boolean;
  /** Fetch land: which basic types it can find, whether only basics, whether the land arrives tapped, life paid. */
  fetch?: { types: string[]; basicOnly: boolean; tapped: boolean; life: number; untapIf4?: boolean };
  /** Abilities besides making mana (creature lands, channel, cycling, Cabal Coffers…). */
  utility: string[];
  category: string;
  /** Colors it can make only by paying mana, removing counters, sacrificing or meeting a condition, and how much of a
   *  source that is worth (Cabal Coffers, filter lands, Vivid lands' other colors, Spire of Industry). */
  gated?: { colors: string; value: number };
  /** Verge: always makes `primary`; makes `secondary` only if you control a land of one of `needs` types. */
  verge?: { primary: string; secondary: string; needs: string[] };
  /** An artifact land (Seat of the Synod, Darksteel Citadel). */
  artifact?: boolean;
  /** Spell on the front, land on the back (Sink into Stupor // Soporific Springs). */
  mdfc: boolean;
  /** A land creature (Dryad Arbor): summoning sick the turn it arrives. */
  creature?: boolean;
};

export type LandSource = { n: string; t: string; x?: string; pm?: string; k?: string; f?: { n: string; t: string; m?: string; x?: string }[] };

const stripReminder = (s: string) => s.replace(/\([^)]*\)/g, '').replace(/[ \t]+\n/g, '\n').trim();

/** The land half of a card: the whole card, or the land face of a modal double-faced card. */
export function landFace(c: LandSource): { name: string; type: string; text: string; mdfc: boolean; pathway: boolean } | null {
  if (c.f?.length) {
    const lands = c.f.filter(f => /\bLand\b/.test(f.t));
    if (!lands.length) return null;
    if (lands.length === 2 && c.k === 'modal_dfc') return { name: c.n, type: lands.map(f => f.t).join(' // '), text: lands.map(f => f.x || '').join('\n'), mdfc: false, pathway: true };
    // Transform/adventure/meld cards whose land side can't be played directly don't count.
    if (c.k !== 'modal_dfc' && !/\bLand\b/.test(c.f[0].t)) return null;
    const l = lands[0];
    return { name: c.n, type: l.t, text: l.x || '', mdfc: c.k === 'modal_dfc' && !/\bLand\b/.test(c.f[0].t), pathway: false };
  }
  if (!/\bLand\b/.test(c.t)) return null;
  return { name: c.n, type: c.t, text: c.x || '', mdfc: false, pathway: false };
}

const typeList = (s: string) => TYPES.filter(t => new RegExp(`\\b${t}\\b`).test(s));

export function classifyLand(c: LandSource): LandInfo | null {
  const face = landFace(c);
  if (!face) return null;
  const text = stripReminder(face.text);
  const types = typeList(face.type.split('—')[1] || '');
  const basic = /^Basic\b/.test(face.type) || /\bBasic Land\b/.test(face.type);
  let colors = (c.pm || '').replace(/[^WUBRG]/g, '');
  const colorless = /C/.test(c.pm || '') || /Add \{C\}/.test(text);
  // Typed lands without explicit text (Plains, Hallowed Fountain's reminder) tap for their types.
  for (const t of types) if (!colors.includes(TYPE_COLOR[t])) colors += TYPE_COLOR[t];
  colors = COLORS.filter(x => colors.includes(x)).join('');
  // Thriving lands: "choose a color other than red. {T}: Add {R} or one mana of the chosen color."
  const choose = /As it enters, choose a color other than (\w+)/i.test(text);
  if (choose) { const own = text.match(/\{T\}: Add \{([WUBRG])\} or one mana of the chosen color/); colors = own ? own[1] : colors; }
  // Colored mana that only casts some spells (Cavern of Souls, Pillar of the Paruns) or needs a commander isn't a
  // normal color source; the land still counts as a land.
  const restricted = /Spend this mana only|commander's color identity|in your commander|color identity of your commander/i.test(text);
  if (restricted || /commander/i.test(text)) colors = colors.length >= 5 ? '' : colors;
  // Gemstone Caverns only makes colored mana if it started in your opening hand.
  if (/luck counter/i.test(text)) colors = '';
  // "Choose a basic land type… This land is the chosen type" (Multiversal Passage): one color of your choice, like a Pathway.
  const chooseType = /choose a basic land type/i.test(text) && /is the chosen type/i.test(text);
  if (chooseType) colors = 'WUBRG';
  const anyColor = !chooseType && !choose && !restricted && /mana of any (one )?color|any color|mana of any type/i.test(text) && colors.length >= 5;

  let enters: Enters = 'untapped';
  let needs: string[] | undefined;
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  if (/you may pay 2 life\. If you don't, it enters tapped/i.test(text)) enters = 'shock';
  else if (/enters tapped unless you control two or fewer other lands|enters tapped unless it's your first, second, or third turn/i.test(text)) enters = 'fast';
  else if (/enters tapped unless you control two or more other lands/i.test(text)) enters = 'slow';
  else if (/enters tapped unless you control two or more basic lands/i.test(text)) enters = 'battle';
  else if (/you may reveal an? ([A-Z]\w+)(?: or (?:an? )?([A-Z]\w+))? card from your hand\. If you don't, (it|this land) enters tapped/i.test(text)) {
    enters = 'reveal'; needs = typeList(text.match(/reveal (.*?) card from your hand/i)?.[1] || '');
  } else if (/enters tapped unless you control an? ((?:Plains|Island|Swamp|Mountain|Forest)(?:,? or an? (?:Plains|Island|Swamp|Mountain|Forest))*)/i.test(text)) {
    enters = 'check'; needs = typeList(text.match(/enters tapped unless you control (.*?)\./i)?.[1] || '');
  } else if (lines.some(l => /enters( the battlefield)? tapped( with [^.]*)?\./i.test(l) && !/unless|if you don't/i.test(l))) enters = 'tapped';
  else if (/enters tapped unless/i.test(text)) enters = 'conditional';
  // Pathways: each face is untapped, one color per land.
  if (face.pathway) enters = 'untapped';

  let painPerUse = 0;
  if (/This land deals 1 damage to you|deals 1 damage to you\./i.test(text) && colors) painPerUse = 1;
  if (/\{T\}, Pay 1 life: Add/i.test(text)) painPerUse = 1;
  if (/Add one mana of any color\. .*?lose 1 life|lose 1 life\.?$/im.test(text) && anyColor) painPerUse = 1;

  // Fetch lands: "Search your library for a Plains or Island card" / "a basic land card".
  let fetch: LandInfo['fetch'];
  const fm = text.match(/Sacrifice (?:this land|[^:]+?): Search your library for (?:an? |up to one )?(.*?) cards?,? (?:and )?put (?:it|them) onto the battlefield( tapped)?/i);
  if (fm && !/Add \{/.test(text.split(fm[0])[0])) {
    const what = fm[1];
    const basicOnly = /\bbasic\b/i.test(what);
    const ftypes = /basic land/i.test(what) ? [...TYPES] : typeList(what);
    const untapLater = /untap that land/i.test(text);
    const life = /Pay 1 life/i.test(text.split('Search')[0]) ? 1 : 0;
    if (ftypes.length) fetch = { types: ftypes, basicOnly, tapped: !!fm[2], life, ...(fm[2] && untapLater ? { untapIf4: true } : {}) };
  }

  // What's left after mana abilities and enters text is something else the land does.
  const utility = lines.filter(l =>
    !/^\{T\}(, Pay 1 life)?: Add \{[WUBRGC]\}( or \{[WUBRGC]\})*( or \{[WUBRGC]\})?\.( This land deals 1 damage to you\.)?$/.test(l)
    && !/^\{T\}: Add one mana of any color\.?$/.test(l)
    && !/enters (the battlefield )?tapped/i.test(l)
    && !/^As (this land|it) enters/i.test(l)
    && !/you may pay 2 life/i.test(l)
    && !/^If you don't, it enters tapped/i.test(l)
    && !(fetch && /Search your library/i.test(l))
    && !/^\(/.test(l));

  const nColors = colors.length;
  let category = 'Utility land';
  if (basic) category = 'Basic land';
  else if (face.mdfc) category = 'MDFC';
  else if (face.pathway) category = 'Pathway';
  else if (fetch) category = fetch.basicOnly ? 'Basic fetch' : 'Fetch land';
  else if (enters === 'shock') category = 'Shock land';
  else if (enters === 'fast') category = 'Fast land';
  else if (enters === 'slow') category = 'Slow land';
  else if (enters === 'check') category = 'Check land';
  else if (enters === 'reveal') category = 'Reveal land';
  else if (enters === 'battle') category = 'Battle land';
  else if (nColors >= 3 && types.length >= 3 && enters === 'tapped') category = 'Triome';
  else if (/return a land you control to its owner's hand/i.test(text)) category = 'Bounce land';
  else if (anyColor) category = 'Any-color land';
  else if (choose) category = 'Thriving land';
  else if (/\{T\}, Pay 1 life: Add/i.test(text)) category = 'Horizon land';
  else if (painPerUse && nColors === 2) category = 'Pain land';
  else if (types.length === 2 && enters === 'untapped' && nColors === 2) category = 'Original dual';
  else if (/becomes? an? .*creature/i.test(text)) category = 'Creature land';
  else if (enters === 'tapped' && /you gain 1 life/i.test(text) && nColors === 2) category = 'Gain land';
  else if (enters === 'tapped' && /scry 1/i.test(text)) category = 'Scry land';
  else if (enters === 'tapped' && /surveil 1/i.test(text)) category = 'Surveil land';
  else if (enters === 'tapped' && nColors === 2) category = 'Tapped dual';
  else if (enters === 'conditional' && nColors === 2 && !utility.length) category = 'Conditional dual';
  else if (/^\{T\}: Add \{([WUBRG])\}\.\n\{T\}: Add \{([WUBRG])\}\. Activate only if you control/m.test(text)) category = 'Verge';
  else if (/\{1\}, \{T\}: Add \{[WUBRG]\}\{[WUBRG]\}|\{[WUBRG]\/[WUBRG]\}, \{T\}: Add/i.test(text)) category = 'Filter land';
  else if (!utility.length && nColors === 1) category = 'Mono-color land';
  else if (!utility.length && !nColors && colorless) category = 'Colorless land';
  // Which colors come from just tapping (or tapping and paying life); the rest are gated.
  let free = types.map(t => TYPE_COLOR[t]).join('');
  let gatedValue = 0;
  for (const l of lines) {
    const m = l.match(/^\{T\}(?:, Pay \d+ life)?: Add (.+?)\.(?: (?:This land|It) deals 1 damage to you\.)?$/);
    if (m && !/Activate only|Spend this mana only|opponent controls/i.test(l)) {
      if (/any color|any type/i.test(m[1])) free += 'WUBRG';
      else if (/chosen color/.test(m[1]) && choose) free += colors;
      else free += [...m[1].matchAll(/\{([WUBRG])\}/g)].map(x => x[1]).join('');
    } else if (/: Add /.test(l)) {
      // A filter or {1}-cost ability is half a source; anything harder (counters, sacrifice, conditions) a quarter.
      const v = /^(?:\{1\}|\{[WUBRG]\/[WUBRG]\}), \{T\}: Add/.test(l) ? 0.5 : 0.25;
      gatedValue = Math.max(gatedValue, v);
    }
  }
  const vm = text.match(/^\{T\}: Add \{([WUBRG])\}\.\n\{T\}: Add \{([WUBRG])\}\. Activate only if you control an? (\w+) or an? (\w+)\./m);
  const verge = vm ? { primary: vm[1], secondary: vm[2], needs: typeList(`${vm[3]} ${vm[4]}`) } : undefined;
  let gated: LandInfo['gated'];
  if (!face.pathway && !chooseType && !verge && !choose && !restricted) {
    const g = colors.split('').filter(c => !free.includes(c)).join('');
    if (g) { gated = { colors: g, value: gatedValue || 0.25 }; colors = colors.split('').filter(c => free.includes(c)).join(''); }
  }
  return { verge, gated, name: face.name, colors, colorless, anyColor: anyColor && colors.length >= 5, types, basic, enters, needs, painPerUse, pathway: face.pathway || chooseType, choose: choose || undefined, restricted: restricted || undefined, artifact: /\bArtifact\b/.test(face.type) || undefined, fetch, utility, category, mdfc: face.mdfc, ...(/\bCreature\b/.test(face.type) ? { creature: true } : {}) };
}

/** Odds-ish weight that this land is untapped on turns 1–3, used to rank lands for fast decks. */
export function earlyUntapped(l: LandInfo, deckTypes: Set<string>, basics: number): number {
  switch (l.enters) {
    case 'untapped': case 'shock': case 'fast': return l.fetch?.tapped ? 0 : 1;
    case 'slow': return 0.35;
    case 'check': case 'reveal': return l.needs?.some(t => deckTypes.has(t)) ? 0.7 : 0.1;
    case 'battle': return basics >= 8 ? 0.45 : 0.2;
    case 'conditional': return 0.5;
    default: return 0;
  }
}
