# Goldfish mana rules (exact) — shared spec

Question: with optimal play, what is the probability that card X can be cast on or before turn t?
Single player, no opponent, no other spells matter. All randomness is the shuffle; every choice is made to maximize
P(X cast by turn t) given what has been seen so far (no peeking at the library order).

## Cards (each card in the deck is exactly one of these)
- blank: does nothing (all other spells, including X itself).
- land: `masks` = list of options; the option is chosen when the land enters and is fixed after (Pathway, Thriving land).
  Normal lands have one option. A mask is a bitmask of colors W=1 U=2 B=4 R=8 G=16 C=32 (colorless); the land taps
  for ONE mana of any single color in the chosen mask. mask 0 = makes no mana.
  `enters`: untapped | tapped | fast (untapped if you control <=2 OTHER lands) | slow (untapped if you control >=2 other
  lands) | check (untapped if you control a land with a basic type in `needs`).
  `types`: basic land types (bitmask Plains=1 Island=2 Swamp=4 Mountain=8 Forest=16). `basic`: is a basic land.
  `creature`: true for Dryad Arbor: it is a creature, so it has summoning sickness (can't tap for mana the turn it comes
  under your control, unless it has haste).
- fetch: a land that makes no mana. At any time you have priority (including the turn it was played, and at the end of
  your turn), you may sacrifice it: search the library (BOTH the random part and the bottomed cards, see mulligans)
  for one land card with a basic type in `find.types` (if `find.basicOnly`, it must also be a basic land) and put it
  onto the battlefield. It enters tapped if `find.tapped`; if `find.untapIf4`, it enters tapped and then untaps if you
  control 4 or more lands. Otherwise it follows its own `enters` rule. Failing to find is allowed. A fetch can be held
  uncracked for any number of turns. Life is ignored.
- dork: creature with cost `cost` = {pips: [masks], generic: n}; taps for one mana of any color in `prod`.
  Summoning sick the turn it enters.
- amp (Badgermole Cub): creature with a cost. When it enters: earthbend 1 = choose a land you control; it becomes a
  creature with haste (it can tap for mana immediately and is a creature from now on). Static: whenever you tap a
  creature for mana, add an additional one mana of color `extra` (G) — per amp you control. The amp itself makes no mana.

Paying a cost {pips, generic}: each pip is a mask of allowed colors and needs one mana of one of them; generic is paid
with any mana. Mana stays in your pool for the whole main phase (only one main phase).

## Turn structure
Turns 1..t. Untap step (everything untaps; creatures you have controlled continuously since the start of this turn can
tap for mana). Draw step: draw one card from the random part of the library, except turn 1 on the play.
Main phase, any order, any number of times: play at most ONE land per turn (land, fetch, or Dryad Arbor), crack fetches,
tap lands/creatures for mana, cast dorks, amps and X. Then end of turn (fetches may still be cracked).
Success = X cast during some turn <= t.

## Opening hand (London mulligan, Karsten's keep rules; "lands" = land + fetch cards)
Shuffle, draw 7. Stage 7: keep if 2-5 lands. Otherwise shuffle, draw 7 again: stage 6: put 1 card on the bottom
(a spell if the hand has more than 3 spells, else a land); keep if 2-4 lands remain. Stage 5: bottom 2 (spells>3: 2
spells; spells==3: 1 land+1 spell; else 2 lands); keep if 2-4 lands. Stage 4: bottom 3 (spells>3: 3 spells;
spells==3: 1 land+2 spells; spells==2: 2 lands+1 spell; else 3 lands); always keep. WHICH land/spell to bottom is
chosen optimally. Bottomed cards are never drawn (they are under ~45 cards) but CAN be fetched. Cracking a fetch (even failing to find) shuffles the library, so bottomed cards rejoin the random part. The random part of the
library is the 7-card-hand's complement (N-7 cards) in uniformly random order.

## Inputs (cases.json: list of cases)
{ "id": str, "onDraw": bool, "t": int,
  "X": {"pips": [mask...], "generic": int},
  "cards": [ {"kind": "blank", "qty": n}
           | {"kind": "land", "qty": n, "masks": [m...], "enters": "...", "needs": typesMask, "types": typesMask,
              "basic": bool, "creature": bool}
           | {"kind": "fetch", "qty": n, "find": {"types": typesMask, "basicOnly": bool, "tapped": bool, "untapIf4": bool}}
           | {"kind": "dork", "qty": n, "cost": {"pips": [..], "generic": g}, "prod": mask}
           | {"kind": "amp", "qty": n, "cost": {"pips": [..], "generic": g}, "extra": mask} ] }
Output: [{ "id": str, "p": float }]
