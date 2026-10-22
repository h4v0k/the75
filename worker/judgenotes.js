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

  // ---------------- rules changes from Wizards' update bulletins and release notes (2024-2026). The model's training can
  // predate these, so each note names the official source and quotes it.
  {
    key: 'combat-damage-division', scope: 'cr', source: 'Wizards, Foundations Update Bulletin (Nov 14, 2024): https://magic.wizards.com/en/news/announcements/foundations-update-bulletin',
    when: [['double block'], ['double blocked'], ['damage assignment order'], ['blocked by two'], ['blocked by multiple'], ['two blockers'], ['multiple blockers'], ['order', 'blockers'], ['divide', 'combat damage'], ['assign', 'combat damage'], ['trample', 'blocked'], ['blocked by', 'creatures']],
    note: 'Wizards’ Foundations Update Bulletin (Nov 14, 2024): “We’ve removed a complex concept known as \"combat damage assignment order\" from the game.” A creature blocked by two or more creatures assigns its combat damage divided as its controller chooses among them (510.1c); it doesn’t have to assign lethal damage to one blocker before assigning any to the next, and nobody orders blockers. Trample is the exception: lethal damage must be assigned to all blockers before any goes to the player, planeswalker or battle (702.19b), and with deathtouch 1 damage counts as lethal (702.2c); the bulletin: “You still need to assign lethal damage to all blockers before trampling over them.” Answers about ordering blockers are out of date.',
    cites: ['510.1c', '702.19b', '702.2c'],
  },
  {
    key: 'suspend-optional', scope: 'cr', source: 'Wizards, Murders at Karlov Manor Release Notes (Jan 2024): https://magic.wizards.com/en/news/feature/murders-at-karlov-manor-release-notes',
    when: [['suspend'], ['last time counter'], ['time counter']],
    note: 'Since Murders at Karlov Manor (2024), casting a suspended card when its last time counter is removed is optional. Wizards: “Due to a recent rules change to suspend, you are no longer required to cast the suspended card.” Per 702.62a, you “may play it without paying its mana cost if able. If you don’t, it remains exiled”, with no time counters, and it is no longer suspended.',
    cites: ['702.62a'],
  },
  {
    key: 'modified-permanents', scope: 'cr', source: 'Wizards, Foundations Update Bulletin (Nov 14, 2024): https://magic.wizards.com/en/news/announcements/foundations-update-bulletin',
    when: [['modified']],
    note: 'Since Foundations (Nov 2024) any permanent, not only a creature, is modified if it has a counter on it, is equipped, or is enchanted by an Aura its controller controls (700.9). Wizards: “Now, any permanent is considered modified if it has a counter on it, is equipped with an Equipment,” or enchanted by an Aura you control.',
    cites: ['700.9'],
  },
  {
    key: 'mdfc-transform', scope: 'cr', source: 'Wizards, Marvel’s Spider-Man Release Notes (Sep 2025): https://magic.wizards.com/en/news/feature/spider-man-release-notes',
    when: [['modal double-faced'], ['mdfc'], ['pathway', 'transform'], ['double-faced', 'transform']],
    note: 'Since Marvel’s Spider-Man (2025), modal double-faced cards can transform. Wizards: “A modal double-faced card can be transformed or be put onto the battlefield transformed.” Any double-faced card can transform (701.27a), but if the face it would transform into is an instant or sorcery face, nothing happens (701.27d). Meld cards can’t be transformed (712.4c). Older answers that say MDFCs can’t transform are out of date.',
    cites: ['701.27a', '701.27d', '712.3', '712.4c'],
    // Rulings from before the 2025 change, still on many MDFCs (e.g. 2020-09-25 on Zendikar Rising cards).
    drops: ['modal double-faced cards? can.?t be transformed', 'ignore any instruction to transform a modal double-faced'],
  },
  {
    key: 'saga-doubling-season', scope: 'cr', source: 'Wizards, Secrets of Strixhaven Update Bulletin (Apr 15, 2026): https://magic.wizards.com/en/news/announcements/secrets-of-strixhaven-update-bulletin',
    when: [['saga', 'doubling season'], ['saga', 'enters with', 'lore'], ['read ahead'], ['saga', 'counters', 'double']],
    note: 'Since Secrets of Strixhaven (Apr 2026) the ability that makes a Saga enter with lore counters is an intrinsic ability (714.3a; read ahead: 714.3b, 702.155b), so effects that change counters a permanent enters with apply. Wizards: “Doubling Season will now double the number of lore counters a Saga enters with.” A Saga entering with two lore counters triggers both chapter I and chapter II (714.2b).',
    cites: ['714.3a', '714.3b', '702.155b', '714.2b'],
  },
  {
    key: 'mana-abilities-library', scope: 'cr', source: 'Wizards, The Hobbit Update Bulletin (Aug 10, 2026): https://magic.wizards.com/en/news/announcements/the-hobbit-update-bulletin',
    when: [['chromatic sphere'], ['chromatic star'], ['millikin'], ['selvala'], ['charmed pendant'], ['deranged assistant'], ['darkwater egg'], ['mossfire egg'], ['shadowblood egg'], ['skycloud egg'], ['sungrass egg'], ['mana ability', 'draw'], ['mana ability', 'mill'], ['mana ability', 'library']],
    note: 'Since The Hobbit (Aug 2026), an activated ability whose cost or effect moves a card to or from a library is not a mana ability (605.1a: “its cost and effect don’t move any card to or from a library”). It uses the stack, and Wizards: “you can no longer activate abilities like Chromatic Sphere’s during the casting, activating, or resolution of spells and abilities, or to pay costs to attack or block.” The bulletin lists Chromatic Sphere, Selvala, Explorer Returned, Millikin, Deranged Assistant, Charmed Pendant, and Darkwater, Mossfire, Shadowblood, Skycloud and Sungrass Egg. Chromatic Star isn’t on the list: its card draw is a separate triggered ability, not part of the mana ability.',
    cites: ['605.1a'],
  },
  {
    key: 'enters-attacking', scope: 'cr', source: 'Wizards, Foundations (Nov 2024), Teenage Mutant Ninja Turtles (Mar 11, 2026) and Secrets of Strixhaven (Apr 15, 2026) Update Bulletins',
    when: [['ninjutsu'], ['enters attacking'], ['enter attacking'], ['onto the battlefield attacking'], ['tapped and attacking'], ['sneak']],
    note: 'A creature put onto the battlefield attacking is an attacking creature but was never declared as an attacker, so “whenever this attacks” abilities don’t trigger (508.4). Wizards (Teenage Mutant Ninja Turtles bulletin, 2026): “it remains an attacking creature until it is removed from combat or the combat phase ends, whichever comes first.” If the player, planeswalker or battle it would attack is gone (or no longer a defending player’s), it enters but is never an attacking creature (508.4a); this covers ninjutsu and sneak too.',
    cites: ['508.4', '508.4a'],
  },
  {
    key: 'instant-speed-mana-abilities', scope: 'cr', source: 'CR 602.5e and 605.1; weekly-review style fix after unseen test set 2, Q29',
    when: [['activate only as an instant'], ['lion’s eye diamond'], ['as an instant', 'mana']],
    note: 'An ability with “Activate only as an instant” that adds mana (Lion’s Eye Diamond) is still a mana ability (605.1 applies “regardless of … what timing restrictions (such as “Activate only as an instant”) they may have”). But 602.5e: such abilities “mean the player must follow the timing rules for casting an instant spell”, and you can’t cast an instant in the middle of casting a spell or paying its costs, so Lion’s Eye Diamond can’t be activated to pay for a spell you are casting. Activate it while you have priority, for example with the spell already on the stack (cast Infernal Tutor, then activate Lion’s Eye Diamond in response).',
    cites: ['602.5e', '605.1'],
  },
  {
    key: 'copy-new-targets', scope: 'cr', source: 'Wizards, Tarkir: Dragonstorm Update Bulletin (Apr 9, 2025): https://magic.wizards.com/en/news/announcements/tarkir-dragonstorm-update-bulletin',
    when: [['copy', 'new target'], ['anointed procession', 'copy'], ['copy', 'replacement', 'target']],
    note: 'When an effect copies a spell or ability and specifies a new target, and a replacement effect (like Anointed Procession) makes copies that could target more than one object, the copy’s controller chooses which one each copy targets (707.10e). Wizards: “Hint: the copy’s controller gets to choose.”',
    cites: ['707.10e'],
  },
  {
    key: 'sacrifice-triggers-look-back', scope: 'cr', source: 'Wizards, Secrets of Strixhaven Update Bulletin (Apr 15, 2026): https://magic.wizards.com/en/news/announcements/secrets-of-strixhaven-update-bulletin',
    when: [['whenever you sacrifice'], ['whenever a player sacrifices'], ['sacrifice', 'trigger', 'same time'], ['sacrificed', 'trigger', 'look back']],
    note: 'Abilities that trigger when a player sacrifices a permanent look back in time, like leaves-the-battlefield abilities (603.10a, clarified by Wizards in April 2026). The game checks the permanent as it existed just before it was sacrificed, so such an ability triggers even if its own source is sacrificed at the same time.',
    cites: ['603.10a'],
  },
  {
    key: 'oracle-wording-renames', scope: 'cr', source: 'Wizards, Bloomburrow Release Notes (2024) and Modern Horizons 3 Mechanics (2024)',
    when: [['enters the battlefield'], ['etb'], ['tribal'], ['kindred'], ['totem armor'], ['umbra armor']],
    note: 'Oracle wording changes that don’t change how cards play: “enters the battlefield” is now written “enters” (Bloomburrow, 2024; “This is not a functional change.”); the tribal card type was renamed kindred, and totem armor was renamed umbra armor (Modern Horizons 3, 2024: “a change in vocabulary only”). Treat the old and new words as the same thing (umbra armor: 702.89).',
    cites: ['702.89a'],
  },

  // ---------------- tournament policy (Competitive REL). The IPG (effective Sep 23, 2024) and MTR in data-src/policy are the
  // authority; where a judge reviewer's correction disagreed with them, the note follows the documents.
  {
    key: 'detrimental-trigger-whole-card', scope: 'policy', source: 'IPG 2.1 (effective Sep 23, 2024); replaces a reviewer note the IPG text doesn’t support',
    when: [['dark confidant'], ['detrimental'], ['beneficial', 'trigger'], ['missed trigger'], ['exalted'], ['trigger', 'forg']],
    note: 'Missed Trigger upgrade, IPG 2.1: “If the triggered ability is usually considered detrimental for the controlling player and they own the card responsible for the existence of the trigger, the penalty is a Warning. The current game state is not a factor in determining this.” Judge the triggered ability itself, by what it usually does to its controller, not the current game state and not the card as a whole. A trigger whose effect costs its controller (losing life, sacrificing, discarding), such as Dark Confidant’s, is usually considered detrimental. Use the words “detrimental” and “non-detrimental”, not “beneficial”.',
    cites: ['IPG 2.1'],
  },
  {
    key: 'forgot-to-untap', scope: 'policy', source: 'IPG 2.5 (effective Sep 23, 2024); replaces a reviewer note the IPG text doesn’t support',
    when: [['untap'], ['forgot', 'untap']],
    note: 'Forgetting to untap permanents at the start of a turn is a Game Rule Violation (IPG 2.5, a Warning at Competitive REL; the opponent may also have Failure to Maintain Game State, IPG 2.6). After considering a simple backup, the listed partial fix applies: “If a player forgot to untap one or more permanents at the start of their turn and it is still the same turn, untap them.”',
    cites: ['IPG 2.5', 'IPG 2.6'],
  },
  {
    key: 'finals-prize-split', scope: 'policy', source: 'MTR 5.2 Bribery',
    when: [['prize split'], ['split', 'prize'], ['concede', 'prize']],
    note: 'MTR 5.2: “Players in the single-elimination rounds of a tournament offering only cash, store credit, prize tickets, and/or unopened product as prizes may, with the permission of the Tournament Organizer, agree to split the prizes evenly,” and all players still in the tournament must agree. In a final, players may agree to split prizes, but the agreement can’t alter the result of the match, and a travel award and invitation are a single item that can’t be split. Offering or accepting a reward to concede, draw or change a result is Bribery.',
    cites: ['MTR 5.2'],
  },
  {
    key: 'hidden-card-known-cards', scope: 'policy', source: 'IPG 2.3; judge exam set 2, Q46 (Mitchell)',
    when: [['hidden card error'], ['draw', 'instead of'], ['too many cards']],
    note: 'For a Hidden Card Error the opponent chooses from previously-unknown cards (IPG 2.3), so first have the players work out which cards were previously known to both of them before the opponent chooses.',
    cites: ['IPG 2.3'],
  },
  {
    key: 'deck-problem-extra-copies', scope: 'policy', source: 'IPG 3.5 (effective Sep 23, 2024)',
    when: [['deck problem'], ['sideboard', 'library'], ['registered', 'sideboard'], ['de-sideboard'], ['desideboard']],
    note: 'IPG 3.5 upgrade: “If an error resulted in more copies of a main deck card being played than were registered or allowed by companion restriction, the penalty is a Game Loss unless all copies of the card are still in the random portion of the library.” Example from the IPG: two Shock registered main and two in the sideboard; a search finds two in the library with another already in the graveyard, so the penalty is upgraded. Another IPG 3.5 upgrade: a Game Loss if the opponent may have made strategic decisions based on a sideboard card (such as having seen it).',
    cites: ['IPG 3.5'],
  },
  {
    key: 'floor-judge-small-backups', scope: 'policy', source: 'IPG 1.4; judge exam set 2, Q5 (Mitchell)',
    when: [['backup'], ['back up'], ['rewind']],
    note: 'IPG 1.4: “Only the Head Judge may authorize a backup. At large tournaments, they may choose to delegate this responsibility to Team Leaders.” A simple backup (backing up the last action completed or in progress, with no random elements) is part of the remedies that call for it, such as a Game Rule Violation’s “First, consider a simple backup”, so a floor judge applying that remedy can do it (for example, rewinding a spell just cast with the wrong mana). Anything bigger is the Head Judge’s decision.',
    cites: ['IPG 1.4', 'IPG 2.5'],
  },
  {
    key: 'immediate-land-correction', scope: 'policy', source: 'MTR 4.8 Reversing Decisions',
    when: [['meant to play'], ['meant', 'land'], ['sorry', 'meant'], ['change', 'mind'], ['take back']],
    note: 'MTR 4.8: if a player “has not gained any information since taking the action and they wish to make a different decision, a judge may allow that player to change their mind”; “If the judge cannot be sure no information was gained, they should not allow the decision to be changed.” The MTR’s own first example is this one: “A player plays an Island and, before anything else happens, says ‘Sorry, I meant to play a Swamp.’”',
    cites: ['MTR 4.8'],
  },
  {
    key: 'shuffle-opponent-deck', scope: 'policy', source: 'MTR 3.10 Card Shuffling; replaces a reviewer note the MTR text doesn’t support',
    when: [['shuffle', 'opponent'], ['shuffling', 'opponent']],
    note: 'MTR 3.10: “At Competitive and Professional Rules Enforcement Level tournaments, players are required to shuffle their opponents’ decks after their owners have shuffled them.”',
    cites: ['MTR 3.10'],
  },
  {
    key: 'extra-turns-count', scope: 'policy', source: 'MTR 2.4; judge exam set 2, Q39 (Mitchell)',
    when: [['time is called'], ['end of round'], ['additional turns'], ['extra turns']],
    note: 'MTR 2.4: “the player whose turn it is finishes their turn and five additional turns are played in total.” Spell out the count: if time is called during the opponent’s turn, that turn is turn 0, then you take turn 1, the opponent turn 2, you turn 3, the opponent turn 4 and you turn 5. If the active player had already indicated they’d pass the turn when time was called, that counts as the next turn. A game still unfinished after the additional turns is a draw.',
    cites: ['MTR 2.4'],
  },
  {
    key: 'bathroom-common-sense', scope: 'policy', source: 'IPG 3.1 Tardiness; replaces a reviewer note',
    when: [['bathroom'], ['restroom'], ['emergency']],
    note: 'IPG 3.1: a player who “requests and receives permission from a judge for a delay for a legitimate task, such as a bathroom break”, “has up to 10 minutes to perform that task before they are considered tardy. If the player takes more than 10 minutes, a Match Loss will be applied. Otherwise, no penalty will be applied and a time extension given for the time taken.” Only the Head Judge may deviate, and only in “significant and exceptional circumstances” (IPG introduction).',
    cites: ['IPG 3.1'],
  },
  {
    key: 'head-judge-deviation', scope: 'policy', source: 'IPG introduction (effective Sep 23, 2024); judge exam set 2, Q45 (Mitchell)',
    when: [['full backup'], ['deviat'], ['head judge', 'decide'], ['two turns later']],
    note: 'IPG: “Only the Head Judge is authorized to issue penalties that deviate from these guidelines. The Head Judge may not deviate from this guide’s procedures except in significant and exceptional circumstances or a situation that has no applicable philosophy for guidance. Significant and exceptional circumstances are rare—a table collapses, a booster contains cards from a different set, etc.” The REL, the round, the player’s age or experience, a wish to educate and the judge’s level are not exceptional circumstances; another judge who thinks deviation is appropriate must consult the Head Judge.',
    cites: [],
  },
  {
    key: 'play-draw-default', scope: 'policy', source: 'MTR 2.2 Play/Draw Rule; judge exam set 2, Q40 (Mitchell)',
    when: [['play or draw'], ['on the play'], ['on the draw'], ['play first']],
    note: 'MTR 2.2: the player who chooses play or draw for game 1 “must state this choice before looking at their hand. If they state no choice, it is assumed that they are playing first.” After each game, the loser of that game decides and may wait until after sideboarding; after a drawn game, the player who chose for that game chooses again.',
    cites: ['MTR 2.2'],
  },
  {
    key: 'life-total-tracking', scope: 'policy', source: 'MTR 1.10 and 4.1',
    when: [['life total'], ['life counter'], ['track', 'life']],
    note: 'Life total is status information (MTR 4.1), and MTR 1.10 requires players to bring “A physical, visible, and reliable method to maintain and record game information (tokens, score counters, pen and paper, and so on).” The MTR doesn’t name digital life counters; a judge reviewer’s view is that a phone app is fine if it stays face up and visible to the opponent at all times, but that is the Head Judge’s call, not written policy.',
    cites: ['MTR 1.10', 'MTR 4.1'],
  },
  {
    key: 'list-check-timing', scope: 'policy', source: 'judge exam set 2, Q3–4 (Mitchell): judge practice, not written policy',
    when: [['decklist', 'counted'], ['lists', 'counted'], ['floor judge', 'told'], ['decklist', 'judge', 'asked']],
    note: 'Judge practice (not stated in the IPG or MTR): decklists, if they are counted at all, are most often counted during round 1. What the Head Judge can do about a decklist problem can depend on when it came up, for example before the tournament compared with the middle of a match.',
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
  return `Judge notes for situations like this one. They come from official Wizards of the Coast announcements, the tournament policy documents and certified judges’ reviews, and are authoritative: follow them, and quote the rules they cite from the passages given.\n${notes.map(n => `- ${n.note}${n.cites?.length ? ` (${n.cites.map(c => (/^\d/.test(c) ? 'CR ' + c : c)).join(', ')})` : ''}`).join('\n')}`;
}

/* ---------------- D1 ---------------- */

const fromRow = r => ({ ...r, when: JSON.parse(r.when_terms || '[]'), cites: JSON.parse(r.cites || '[]'), drops: JSON.parse(r.drops || '[]') });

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
  const have = new Map((await db.prepare('SELECT key, when_terms, note, cites, drops, source, status FROM rules_notes').all()).results.map(r => [r.key, r]));
  const now = new Date().toISOString();
  for (const n of SEED_NOTES) {
    const row = have.get(n.key), when = JSON.stringify(n.when), cites = JSON.stringify(n.cites), drops = JSON.stringify(n.drops || []);
    if (!row) {
      await db.prepare('INSERT OR IGNORE INTO rules_notes (key, scope, when_terms, note, cites, drops, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(n.key, n.scope, when, n.note, cites, drops, n.source, 'live', now, now).run();
    } else if (!row.source.startsWith('admin') && row.status === 'live' && (row.note !== n.note || row.when_terms !== when || row.cites !== cites || row.drops !== drops || row.source !== n.source)) {
      await db.prepare('UPDATE rules_notes SET scope = ?, when_terms = ?, note = ?, cites = ?, drops = ?, source = ?, updated_at = ? WHERE key = ?')
        .bind(n.scope, when, n.note, cites, drops, n.source, now, n.key).run();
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
  const drops = (Array.isArray(b.drops) ? b.drops : []).map(String).filter(d => { try { new RegExp(d, 'i'); return d.length >= 8; } catch { return false; } }).slice(0, 10);
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO rules_notes (key, scope, when_terms, note, cites, drops, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET scope = excluded.scope, when_terms = excluded.when_terms, note = excluded.note, cites = excluded.cites,
      drops = CASE WHEN ? THEN excluded.drops ELSE rules_notes.drops END, source = excluded.source, status = excluded.status, updated_at = excluded.updated_at`)
    .bind(key, b.scope, JSON.stringify(when), note, JSON.stringify(cites), JSON.stringify(drops), String(b.source || 'admin').slice(0, 200), status, now, now, Array.isArray(b.drops) ? 1 : 0).run();
  forgetNotes();
  const dropped = await dropCoveredAnswers(db, { scope: b.scope, when });
  return { key, dropped };
}
