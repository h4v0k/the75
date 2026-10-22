// Judge notes: short rulings for situations the rules assistant has gotten wrong or that judges asked it to state a
// certain way. When a question matches a note, the note and the full text of the rules it cites go to the model with the
// question, so a cheaper model gets the hard cases right. Notes live in D1 (rules_notes): the seeds below come from
// the judges' exam reviews; Admin → Rules assistant and the weekly answer review add more.
//
// A note applies when every term of at least one of its `when` groups appears in the question (whole words, any case).

/** @typedef {{ key: string, scope: 'cr' | 'policy', when: string[][], note: string, cites: string[], source: string }} Note */

/** @type {Note[]} */
export const SEED_NOTES = [
  // ---------------- game rules (Comprehensive Rules)
  {
    key: 'saga-without-chapters', scope: 'cr', source: 'judge exam set 1, Q3 (Jackisch); Wizards, Secrets of Strixhaven Update Bulletin (April 15, 2026)',
    when: [['saga', 'blood moon'], ['saga', 'magus of the moon'], ['saga', 'loses all abilities'], ['urza’s saga', 'mountain'], ['saga', 'no chapter abilities']],
    note: 'Settled by Wizards’ Secrets of Strixhaven Update Bulletin (April 15, 2026), which made a Saga’s enters-with-lore-counters ability an intrinsic ability and states: “Urza’s Saga will now enter with zero lore counters instead of one while Blood Moon is on the battlefield.” Follow that, even if 714.3a read alone seems to say otherwise, and say it enters with zero lore counters. The same goes for Magus of the Moon. While the Moon effect lasts it is a Mountain that taps for {R} and is still a Saga (305.7 changes only land types); with no chapter abilities it gets no lore counter in its controller’s precombat main phase (714.3c) and is never sacrificed (714.4). Lore counters already on it and abilities it already gained from chapters that resolved earlier stay (305.7 doesn’t remove abilities granted by other effects). If the Moon effect ends, its chapter abilities return with the counters it has: one that entered under Blood Moon has zero, so at its controller’s next precombat main phase it gets its first lore counter and chapter I triggers, then chapters II and III on the following turns, and it is sacrificed after chapter III. Older rulings (sacrificed right away, or entering with one counter) are out of date.',
    cites: ['305.7', '714.2b', '714.3', '714.4'],
  },
  {
    key: 'equip-timing', scope: 'cr', source: 'judge exam set 1, Q40',
    when: [['equip'], ['equipment', 'attach']],
    note: 'Equip can be activated only as a sorcery: in your main phase while the stack is empty (702.6a). That limits the equip ability, not attaching: other spells and abilities can attach Equipment at other times (701.3a), and some cards let you activate equip abilities at instant speed. Don’t say equip is the only way to attach an Equipment.',
    cites: ['702.6a', '701.3a'],
  },
  {
    key: 'storm-count', scope: 'cr', source: 'judge exam set 1, Q20',
    when: [['storm'], ['grapeshot'], ['tendrils']],
    note: 'Storm copies a spell once for each other spell cast before it this turn by any player, not only its controller (702.40a). Copies aren’t cast (707.10), so storm copies don’t count toward a later storm count.',
    cites: ['702.40a', '707.10'],
  },
  {
    key: 'empty-library-draw', scope: 'cr', source: 'judge exam set 1, Q29',
    when: [['draw', 'empty library'], ['draw', 'no cards', 'library'], ['draw', 'empty', 'deck'], ['decking'], ['decked']],
    note: 'A player who attempted to draw from a library with no cards in it loses the next time state-based actions are checked (704.5b), which is the next time a player would get priority (704.3), not partway through a resolving spell. The failed attempt is what counts: putting cards into the library before that check doesn’t save them.',
    cites: ['704.5b', '704.3'],
  },
  {
    key: 'infect-damage', scope: 'cr', source: 'judge exam set 1, Q47',
    when: [['infect'], ['poison'], ['wither']],
    note: 'Damage from a source with infect: to a player, that many poison counters instead of life loss (120.3b); to a creature, that many -1/-1 counters instead of marked damage, put on by the infect source’s controller (120.3d). A player with ten or more poison counters loses (704.5c). A creature with toughness 0 or less is put into its owner’s graveyard (704.5f): it isn’t destroyed, so regeneration and indestructible don’t save it.',
    cites: ['120.3b', '120.3d', '704.5c', '704.5f'],
  },
  {
    key: 'legend-rule', scope: 'cr', source: 'judge exam set 1, Q48',
    when: [['legend rule'], ['legendary', 'second'], ['legendary', 'two'], ['legendary', 'same name'], ['legendary', 'copy']],
    note: 'Legend rule (704.5j): the player chooses one, and the rest are put into their owners’ graveyards. That isn’t sacrificing, so “whenever you sacrifice” abilities don’t trigger, but the others do die (700.4), so “dies” and leaves-the-battlefield triggers do.',
    cites: ['704.5j', '700.4'],
  },
  {
    key: 'cleanup-step', scope: 'cr', source: 'judge exam set 1, Q54',
    when: [['cleanup'], ['damage', 'wear off'], ['damage', 'wears off'], ['marked damage', 'removed'], ['until end of turn', 'end']],
    note: 'In the cleanup step, first the active player discards down to their maximum hand size (514.1); then, at the same time, all damage is removed from permanents and “until end of turn” and “this turn” effects end (514.2).',
    cites: ['514.1', '514.2'],
  },
  {
    key: 'illegal-targets', scope: 'cr', source: 'judge exam set 1, Q22–23',
    when: [['illegal', 'target'], ['protection', 'in response'], ['fizzle'], ['countered', 'target'], ['target', 'no longer']],
    note: 'Under 608.2b, if every target is illegal on resolution the spell doesn’t resolve: it is removed from the stack and put into the graveyard. That is not countering it (701.6a), so “whenever a spell is countered” abilities don’t trigger; say so plainly. If at least one target is still legal, the spell resolves and doesn’t affect the illegal ones, and any part of the effect that needs information about an illegal target fails to determine it.',
    cites: ['608.2b', '701.6a'],
  },
  {
    key: 'mana-abilities', scope: 'cr', source: 'judge exam set 1, Q36',
    when: [['mana ability'], ['for mana', 'response'], ['tap', 'mana', 'respond']],
    note: 'An activated mana ability doesn’t use the stack and resolves immediately (605.3b), so it can’t be responded to. Players can act only when they have priority (117.1), and nobody gets priority in the middle of a mana ability.',
    cites: ['605.3b', '117.1'],
  },
  {
    key: 'land-play', scope: 'cr', source: 'judge exam set 1, Q35',
    when: [['play', 'land', 'respond'], ['land drop', 'respond'], ['landfall', 'respond']],
    note: 'Playing a land is a special action that doesn’t use the stack (116.2a), so it can’t be responded to. Abilities it triggers (landfall and the like) do use the stack, and players can respond to those.',
    cites: ['116.2a'],
  },
  {
    key: 'token-zone-change', scope: 'cr', source: 'judge exam set 1, Q51',
    when: [['token', 'flicker'], ['token', 'exile', 'return'], ['token', 'blink'], ['token', 'bounce'], ['token', 'hand'], ['token', 'graveyard']],
    note: 'A token that has left the battlefield can’t come back or move to another zone (111.8). It ceases to exist the next time state-based actions are checked (704.5d). Its leaves-the-battlefield and dies triggers still happen.',
    cites: ['111.8', '704.5d'],
  },
  {
    key: 'x-without-mana-cost', scope: 'cr', source: 'judge exam set 1, Q15',
    when: [['cascade', 'x'], ['without paying', 'x'], ['free', 'x']],
    note: 'When an effect lets you cast a spell without paying its mana cost (cascade and the like), the only legal value for X in its mana cost is 0 (107.3b). This doesn’t apply to effects that only reduce a cost.',
    cites: ['107.3b'],
  },
  {
    key: 'dependency', scope: 'cr', source: 'judge exam set 1, Q1 (Mitchell)',
    when: [['blood moon', 'urborg'], ['dependency'], ['depends on'], ['timestamp', 'layer']],
    note: 'When one effect changes whether another exists or what it applies to, in the same layer, that is called a dependency (613.8a): the effect depended on applies first, whatever the timestamps. Use the word “dependency”. Example: with Blood Moon and Urborg, Tomb of Yawgmoth, Urborg’s effect depends on Blood Moon’s, so Blood Moon applies first, Urborg becomes a Mountain and loses its ability, and no land becomes a Swamp.',
    cites: ['613.8'],
  },

  // ---------------- tournament policy (Competitive REL). Judges’ corrections from their review of exam set 2.
  {
    key: 'detrimental-trigger-whole-card', scope: 'policy', source: 'judge exam set 2, Q6–7 and Q43 (Mitchell)',
    when: [['dark confidant'], ['detrimental'], ['beneficial', 'trigger'], ['missed trigger'], ['exalted'], ['trigger', 'forg']],
    note: 'Whether a missed trigger is detrimental depends on the whole card, not just whether the trigger costs life. Dark Confidant’s trigger is non-detrimental: a 2/1 for two with no ability wouldn’t be played, so the trigger is the reason the card is played, and there is no upgrade to a Warning. Use the words “detrimental” and “non-detrimental”, not “beneficial”.',
    cites: [],
  },
  {
    key: 'forgot-to-untap', scope: 'policy', source: 'judge exam set 2, Q10 (Mitchell)',
    when: [['untap'], ['forgot', 'untap']],
    note: 'Forgetting to untap at the start of a turn is in practice not handled as a Game Rule Violation with a Warning: the players fix it when they notice (untap the permanents if it’s still the same turn) and play continues.',
    cites: [],
  },
  {
    key: 'finals-prize-split', scope: 'policy', source: 'judge exam set 2, Q28 (Mitchell)',
    when: [['prize split'], ['split', 'prize'], ['concede', 'prize']],
    note: 'In the finals of a single-elimination event, players may agree to change how the prizes are split, as long as nothing from outside the given prize pool is added. Offering or asking for prizes or anything else in exchange for a concession, a draw or a result is still Bribery.',
    cites: [],
  },
  {
    key: 'hidden-card-known-cards', scope: 'policy', source: 'judge exam set 2, Q46 (Mitchell)',
    when: [['hidden card error'], ['draw', 'instead of'], ['too many cards']],
    note: 'For a Hidden Card Error, first have the players work out which cards were previously known (to both players) before the opponent chooses from the revealed hand.',
    cites: [],
  },
  {
    key: 'deck-problem-extra-copies', scope: 'policy', source: 'judge exam set 2, Q49 (Mitchell)',
    when: [['deck problem'], ['sideboard', 'library'], ['registered', 'sideboard'], ['de-sideboard'], ['desideboard']],
    note: 'Deck Problem upgrade: if the error put more copies of a main-deck card in play than were registered (or than a companion restriction allows), the penalty is a Game Loss unless all copies of that card are still in the random portion of the library. Example: two Shock registered main and two in the sideboard; a search finds two in the library with another already in the graveyard, so the penalty is upgraded.',
    cites: [],
  },
  {
    key: 'head-judge-deviation', scope: 'policy', source: 'judge exam set 2, Q45 (Mitchell)',
    when: [['full backup'], ['deviat'], ['head judge', 'decide'], ['two turns later']],
    note: 'A Head Judge departing from the IPG’s prescribed handling is a deviation. It is for the most significant and exceptional circumstances, or a situation the IPG’s philosophy gives no guidance for (a table flipping over, a fix that makes no sense in the current game state). Deviations are very rare and made by the most experienced judges; a less experienced judge should get advice from a more experienced one first.',
    cites: [],
  },
  {
    key: 'play-draw-default', scope: 'policy', source: 'judge exam set 2, Q40 (Mitchell)',
    when: [['play or draw'], ['on the play'], ['on the draw']],
    note: 'A player who is entitled to choose play or draw and doesn’t choose before drawing their opening hand has chosen to play.',
    cites: [],
  },
  {
    key: 'life-total-tracking', scope: 'policy', source: 'judge exam set 2, Q30 (Mitchell)',
    when: [['life total'], ['life counter'], ['track', 'life']],
    note: 'Digital life counters (a phone app, for example) are allowed as long as they stay face up and visible to the opponent at all times.',
    cites: [],
  },
  {
    key: 'floor-judge-small-backups', scope: 'policy', source: 'judge exam set 2, Q5 (Mitchell)',
    when: [['backup'], ['back up'], ['rewind']],
    note: 'Floor judges are typically allowed to do small backups on their own, for example rewinding a spell that was just cast and put on the stack with the wrong mana. Larger backups are the Head Judge’s call.',
    cites: [],
  },
  {
    key: 'immediate-land-correction', scope: 'policy', source: 'judge exam set 2, Q36 (Mitchell)',
    when: [['meant to play'], ['meant', 'land'], ['sorry', 'meant']],
    note: 'A player who plays a land and immediately corrects it (“sorry, I meant to play a Swamp”) before anything else has happened is always allowed to change it.',
    cites: [],
  },
  {
    key: 'shuffle-opponent-deck', scope: 'policy', source: 'judge exam set 2, Q31 (Mitchell)',
    when: [['shuffle', 'opponent'], ['shuffling', 'opponent']],
    note: 'Players must shuffle their opponent’s presented deck at Competitive REL, but in practice a player who declines to is not typically penalized.',
    cites: [],
  },
  {
    key: 'extra-turns-count', scope: 'policy', source: 'judge exam set 2, Q39 (Mitchell)',
    when: [['time is called'], ['end of round'], ['additional turns'], ['extra turns']],
    note: 'Spell out the turn count after time is called. If time is called during the opponent’s turn: the opponent’s current turn is turn 0, then you take turn 1, the opponent turn 2, you turn 3, the opponent turn 4, and you turn 5.',
    cites: [],
  },
  {
    key: 'bathroom-common-sense', scope: 'policy', source: 'judge exam set 2, Q15 (Mitchell)',
    when: [['bathroom'], ['restroom'], ['emergency']],
    note: 'Judges should be careful about applying a Match Loss for taking too long in the bathroom; this calls for common sense, case by case, especially in an emergency.',
    cites: [],
  },
  {
    key: 'list-check-timing', scope: 'policy', source: 'judge exam set 2, Q3–4 (Mitchell)',
    when: [['decklist', 'counted'], ['lists', 'counted'], ['floor judge', 'told'], ['decklist', 'judge', 'asked']],
    note: 'Decklists, if they are counted at all, are most often counted during round 1. What the Head Judge can do about a decklist problem can depend on when it came up, for example before the tournament compared with the middle of a match.',
    cites: [],
  },
];

/** Lowercase words and spaces only (apostrophes and punctuation dropped), so “Urza’s Saga” matches “urzas saga”. */
export const normTerms = s => ' ' + String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9+-]+/g, ' ').trim() + ' ';

/** Whether a note applies to this text: every term of at least one `when` group appears as whole words. */
export function noteMatches(note, text) {
  const t = typeof text === 'string' && text.startsWith(' ') && text.endsWith(' ') ? text : normTerms(text);
  return (note.when || []).some(g => g.length && g.every(term => {
    const w = normTerms(term).trim();
    // a one-word term of four letters or more also matches longer words it starts ("draw" → "drawing", "deviat" → "deviation")
    return w && (t.includes(' ' + w + ' ') || (!w.includes(' ') && w.length >= 4 && t.includes(' ' + w)));
  }));
}

/** The notes that apply to a question in this scope, best first (the most groups matched), at most `max`. */
export function notesFor(notes, scope, text, max = 4) {
  const t = normTerms(text);
  return (notes || [])
    .filter(n => n.scope === scope && n.status !== 'off' && noteMatches(n, t))
    .map(n => [n, n.when.filter(g => g.every(term => t.includes(' ' + normTerms(term).trim()))).length])
    .sort((a, b) => b[1] - a[1]).slice(0, max).map(([n]) => n);
}

/** The block that goes to the model with the question. */
export function notesText(notes) {
  if (!notes?.length) return '';
  return `Judge notes for situations like this one. They come from certified judges’ reviews and official Wizards of the Coast announcements and are authoritative: follow them, and quote the rules they cite from the passages given.\n${notes.map(n => `- ${n.note}${n.cites?.length ? ` (${n.cites.map(c => (/^\d/.test(c) ? 'CR ' + c : c)).join(', ')})` : ''}`).join('\n')}`;
}

/* ---------------- D1 ---------------- */

const fromRow = r => ({ ...r, when: JSON.parse(r.when_terms || '[]'), cites: JSON.parse(r.cites || '[]') });

let cached = null;
/** Live and proposed notes from D1, read at most once a minute per isolate. Seeds are added the first time. */
export async function loadNotes(db, { fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.notes;
  await seedNotes(db);
  const notes = (await db.prepare('SELECT * FROM rules_notes ORDER BY id').all()).results.map(fromRow);
  cached = { at: Date.now(), notes };
  return notes;
}
export const forgetNotes = () => { cached = null; };

let seeded = false;
/**
 * Adds any seed note that isn't in the table yet (by key), and brings seed notes up to date when their text here changes
 * (unless an admin has edited or switched one off: then the admin's version stays). Drops cached answers they cover.
 */
export async function seedNotes(db) {
  if (seeded) return;
  const have = new Map((await db.prepare('SELECT key, when_terms, note, cites, source, status FROM rules_notes').all()).results.map(r => [r.key, r]));
  const now = new Date().toISOString();
  for (const n of SEED_NOTES) {
    const row = have.get(n.key), when = JSON.stringify(n.when), cites = JSON.stringify(n.cites);
    if (!row) {
      await db.prepare('INSERT OR IGNORE INTO rules_notes (key, scope, when_terms, note, cites, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(n.key, n.scope, when, n.note, cites, n.source, 'live', now, now).run();
    } else if (!row.source.startsWith('admin') && row.status === 'live' && (row.note !== n.note || row.when_terms !== when || row.cites !== cites || row.source !== n.source)) {
      await db.prepare('UPDATE rules_notes SET scope = ?, when_terms = ?, note = ?, cites = ?, source = ?, updated_at = ? WHERE key = ?')
        .bind(n.scope, when, n.note, cites, n.source, now, n.key).run();
    } else continue;
    await dropCoveredAnswers(db, n);
  }
  seeded = true;
}

/** Removes cached answers to questions a note covers, so they're answered again with the note. Returns how many. */
export async function dropCoveredAnswers(db, note) {
  const rows = (await db.prepare('SELECT key, version, question FROM rules_answers WHERE scope = ?').bind(note.scope).all()).results;
  let n = 0;
  for (const r of rows) {
    if (!noteMatches(note, r.question)) continue;
    await db.prepare('DELETE FROM rules_answers WHERE key = ? AND version = ?').bind(r.key, r.version).run();
    n++;
  }
  return n;
}

/** Admin: every note, with any cited rule the current rules don't have (a typo'd or renumbered rule). */
export async function listNotes(db, c) {
  const notes = await loadNotes(db, { fresh: true });
  return notes.map(n => ({ ...n, missing: (n.cites || []).filter(r => !c?.byRef.get('cr/' + String(r).toLowerCase())) }));
}

/** Admin or the weekly review: add or edit a note (by key), then drop the cached answers it covers. */
export async function saveNote(db, b) {
  const key = String(b.key || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{3,60}$/.test(key)) throw new Error('key: 3–60 lowercase letters, digits or dashes');
  if (!['cr', 'policy'].includes(b.scope)) throw new Error('scope must be cr or policy');
  const when = (Array.isArray(b.when) ? b.when : []).map(g => (Array.isArray(g) ? g : String(g).split(',')).map(t => String(t).trim().toLowerCase()).filter(Boolean)).filter(g => g.length);
  if (!when.length) throw new Error('at least one group of trigger terms');
  const note = String(b.note || '').trim();
  if (note.length < 20 || note.length > 2000) throw new Error('note: 20–2000 characters');
  const cites = (Array.isArray(b.cites) ? b.cites : String(b.cites || '').split(',')).map(x => String(x).trim()).filter(Boolean).slice(0, 12);
  const status = ['live', 'off'].includes(b.status) ? b.status : 'live';
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO rules_notes (key, scope, when_terms, note, cites, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET scope = excluded.scope, when_terms = excluded.when_terms, note = excluded.note, cites = excluded.cites,
      source = excluded.source, status = excluded.status, updated_at = excluded.updated_at`)
    .bind(key, b.scope, JSON.stringify(when), note, JSON.stringify(cites), String(b.source || 'admin').slice(0, 200), status, now, now).run();
  forgetNotes();
  const dropped = await dropCoveredAnswers(db, { scope: b.scope, when });
  return { key, dropped };
}
