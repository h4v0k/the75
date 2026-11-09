// Judge test sets for the rules assistant: questions with proposed answers and the rules they rely on.
// A judge reviews each one on a private page (/judge/<link>); the reviewed set becomes the bot's exam and its first
// stored answers. Set 1 was checked against the Comprehensive Rules effective September 25, 2026.
import { POLICY_SET } from './judgeset-policy.js';
import { CR_SET_2 } from './judgeset-cr2.js';

export const JUDGE_SETS = {
  1: { id: 1, title: 'Rules test set 1', effective: 'September 25, 2026', questions: [
 {
  "id": 1,
  "area": "Layers",
  "cards": "Blood Moon, Urborg, Tomb of Yawgmoth",
  "question": "Blood Moon and Urborg, Tomb of Yawgmoth are both on the battlefield. Are my lands Swamps?",
  "answer": "No. Urborg's effect depends on Blood Moon's (same layer, and Blood Moon changes whether Urborg's effect exists), so Blood Moon applies first regardless of timestamps. Urborg becomes a Mountain and loses its ability, so nothing becomes a Swamp. Nonbasic lands tap only for {R}; basic lands are unaffected by both.",
  "rules": [
   "613.8a",
   "613.8b",
   "305.7"
  ]
 },
 {
  "id": 2,
  "area": "Layers",
  "cards": "Blood Moon",
  "question": "A legendary nonbasic land is affected by Blood Moon. Is it still legendary, and does it keep its name?",
  "answer": "Yes to both. Setting a land's subtype to Mountain removes its old land types and the abilities from its rules text and gives it \"{T}: Add {R}\", but it doesn't change card types, supertypes (legendary, snow) or its name.",
  "rules": [
   "305.7"
  ]
 },
 {
  "id": 3,
  "area": "Layers",
  "cards": "Blood Moon, Urza's Saga",
  "question": "Blood Moon is on the battlefield and I play Urza's Saga. What happens to it?",
  "answer": "It stays on the battlefield as a Mountain that taps for {R}. It loses its chapter abilities, so it gets no lore counters in your precombat main phase, and the sacrifice rule only applies to Sagas with one or more chapter abilities. (Older rulings said it was sacrificed; the current rules changed that.)",
  "rules": [
   "305.7",
   "715.3c",
   "715.4",
   "715.2d"
  ]
 },
 {
  "id": 4,
  "area": "Layers",
  "cards": "Turn to Frog",
  "question": "My 2/2 has a +1/+1 counter, and I control an anthem giving +1/+1. My opponent casts Turn to Frog on it (base power and toughness 1/1). How big is it?",
  "answer": "3/3. The effect that sets base P/T to 1/1 applies in layer 7b; the counter and the anthem both modify P/T in layer 7c, after it. (Turn to Frog also removes abilities, but the anthem comes from another permanent, so it still applies.)",
  "rules": [
   "613.4b",
   "613.4c"
  ]
 },
 {
  "id": 5,
  "area": "Layers",
  "cards": "Clone",
  "question": "I Clone a creature that has two +1/+1 counters and an Aura giving it flying. What does my Clone copy?",
  "answer": "Only the copiable values: what's printed on the card, as modified by other copy effects. It gets none of the counters and doesn't have flying from the Aura.",
  "rules": [
   "707.2"
  ]
 },
 {
  "id": 6,
  "area": "Layers",
  "cards": "Ocelot Pride (or any token copier)",
  "question": "A creature token copy is made of a token that has a +1/+1 counter on it. Does the copy have the counter?",
  "answer": "No. Counters aren't copied; the copy gets only the copiable values of the original token.",
  "rules": [
   "707.2"
  ]
 },
 {
  "id": 7,
  "area": "Mana value",
  "cards": "Force of Will, Chalice of the Void",
  "question": "Chalice of the Void has 5 charge counters. I cast Force of Will by exiling a blue card and paying 1 life. Is it countered?",
  "answer": "Yes. An alternative cost doesn't change the spell's mana cost, so Force of Will's mana value is still 5 and Chalice's trigger counters it.",
  "rules": [
   "118.9c",
   "202.3"
  ]
 },
 {
  "id": 8,
  "area": "Mana value",
  "cards": "Dismember",
  "question": "What is Dismember's mana value if I pay 4 life instead of {B}{B}?",
  "answer": "3. Each Phyrexian mana symbol contributes 1 to mana value no matter how it's paid.",
  "rules": [
   "202.3g",
   "107.4f"
  ]
 },
 {
  "id": 9,
  "area": "Mana value",
  "cards": "Chalice of the Void",
  "question": "Chalice of the Void was cast with X=2 and has 2 counters. What is its mana value on the battlefield?",
  "answer": "0. X is treated as 0 everywhere except the stack. (The 2 counters are unrelated to its mana value.)",
  "rules": [
   "202.3e",
   "107.3g"
  ]
 },
 {
  "id": 10,
  "area": "Mana value",
  "cards": "Fire // Ice, Chalice of the Void",
  "question": "Chalice of the Void has 2 counters. I cast Fire from Fire // Ice. Is it countered? What about with Chalice on 4?",
  "answer": "With Chalice on 2, yes: on the stack, a split card's mana value is the half you cast, and Fire costs {1}{R} = 2. With Chalice on 4, no. The combined value of 4 applies only when the card isn't on the stack.",
  "rules": [
   "202.3d",
   "709.4"
  ]
 },
 {
  "id": 11,
  "area": "Mana value",
  "cards": "Murktide Regent",
  "question": "I cast Murktide Regent by delving five cards and paying {U}{U}. What is its mana value?",
  "answer": "7. Delve pays for generic mana but doesn't change the mana cost, so the mana value is still {5}{U}{U} = 7.",
  "rules": [
   "702.66a",
   "202.3"
  ]
 },
 {
  "id": 12,
  "area": "Costs",
  "cards": "Any kicker spell",
  "question": "Does kicking a spell increase its mana value?",
  "answer": "No. Kicker is an additional cost. It increases what you pay, but mana value comes only from the mana cost.",
  "rules": [
   "601.2f",
   "202.3"
  ]
 },
 {
  "id": 13,
  "area": "Costs",
  "cards": "Any convoke spell",
  "question": "Can I tap a creature that came into play this turn to help pay for a convoke spell?",
  "answer": "Yes. Convoke taps the creature as part of paying the spell's cost. That isn't an activated ability with {T} in its cost, so the summoning sickness rule doesn't apply.",
  "rules": [
   "702.51a",
   "302.6"
  ]
 },
 {
  "id": 14,
  "area": "Costs",
  "cards": "Fling",
  "question": "I cast Fling, sacrificing a creature pumped to 6 power. Can my opponent kill the creature in response so Fling does nothing?",
  "answer": "No. The sacrifice is a cost, paid while casting, so there's no chance to respond before it happens. Fling uses the creature's power as it last existed on the battlefield: 6.",
  "rules": [
   "601.2h",
   "608.2h"
  ]
 },
 {
  "id": 15,
  "area": "Costs",
  "cards": "Any X spell, cascade",
  "question": "I cascade into a spell with {X} in its mana cost. What is X?",
  "answer": "0. When an effect lets you cast a spell without paying its mana cost, the only legal value for X is 0.",
  "rules": [
   "107.3b",
   "702.85a"
  ]
 },
 {
  "id": 16,
  "area": "Costs",
  "cards": "Energy cards",
  "question": "I have 2 energy. Can I activate an ability that costs {E}{E}{E}?",
  "answer": "No. Paying {E} means removing an energy counter from yourself, and you can't pay a cost you can't fully pay.",
  "rules": [
   "107.14",
   "601.2h"
  ]
 },
 {
  "id": 17,
  "area": "Cascade",
  "cards": "Shardless Agent, Living End",
  "question": "I cascade from a 3-mana spell. Can I hit Living End, which has no mana cost?",
  "answer": "Yes. An object with no mana cost has mana value 0, which is less than 3, so you may cast it without paying its mana cost.",
  "rules": [
   "702.85a",
   "202.3a"
  ]
 },
 {
  "id": 18,
  "area": "Cascade",
  "cards": "Fire // Ice",
  "question": "I cascade from a 3-mana spell and reveal Fire // Ice. Do I stop?",
  "answer": "No. In exile, a split card's mana value is both halves combined: {1}{R} + {1}{U} = 4, which isn't less than 3. Keep exiling. From a 5-mana spell you would stop, and you could cast either half.",
  "rules": [
   "702.85a",
   "202.3d"
  ]
 },
 {
  "id": 19,
  "area": "Cascade",
  "cards": "Chalice of the Void, Living End",
  "question": "Chalice of the Void is on 0. I cascade into Living End. Does Chalice counter it?",
  "answer": "Yes. Cascade casts Living End, and it's a spell with mana value 0, so Chalice's trigger counters it.",
  "rules": [
   "702.85a",
   "202.3a"
  ]
 },
 {
  "id": 20,
  "area": "Storm",
  "cards": "Grapeshot",
  "question": "I cast Grapeshot as my 5th spell this turn. How many copies do I get, and do the copies count as spells cast for my next storm spell?",
  "answer": "4 copies, one for each other spell cast before it this turn by any player. The copies aren't cast, so they don't count toward a later storm count.",
  "rules": [
   "702.40a",
   "707.10"
  ]
 },
 {
  "id": 21,
  "area": "Copies",
  "cards": "Any kicker spell",
  "question": "I copy a spell that was kicked. Is the copy kicked?",
  "answer": "Yes. A copy of a spell copies the decisions made when casting it, including additional or alternative costs like kicker.",
  "rules": [
   "707.10",
   "707.2"
  ]
 },
 {
  "id": 22,
  "area": "Targets",
  "cards": "Lightning Bolt",
  "question": "My opponent gives their creature protection from red in response to my Lightning Bolt. What happens, and was Bolt countered?",
  "answer": "Its only target is now illegal, so Bolt doesn't resolve and goes to the graveyard. Under the current rules that isn't countering it, so \"whenever a spell is countered\" effects don't apply.",
  "rules": [
   "608.2b",
   "702.16b"
  ]
 },
 {
  "id": 23,
  "area": "Targets",
  "cards": "Any two-target spell",
  "question": "One of my spell's two targets becomes illegal. Does the spell still do anything?",
  "answer": "Yes. A spell doesn't resolve only if all of its targets are illegal. Otherwise it resolves and does nothing to the illegal target.",
  "rules": [
   "608.2b"
  ]
 },
 {
  "id": 24,
  "area": "Targets",
  "cards": "Any hexproof creature",
  "question": "Can I target my own hexproof creature with my own spells?",
  "answer": "Yes. Hexproof only stops spells and abilities your opponents control.",
  "rules": [
   "702.11b"
  ]
 },
 {
  "id": 25,
  "area": "Targets",
  "cards": "Any ward creature",
  "question": "My opponent's creature has ward {2}. I target it with a spell and don't pay. What happens? Does ward trigger on my own creature's ward if I target it?",
  "answer": "Ward triggers, and when the trigger resolves your spell is countered unless you pay {2}. Ward only triggers on spells and abilities an opponent controls, so targeting your own ward creature doesn't trigger it.",
  "rules": [
   "702.21a"
  ]
 },
 {
  "id": 26,
  "area": "Abilities",
  "cards": "Ocelot Pride",
  "question": "Ocelot Pride's end-step trigger is on the stack and my opponent destroys Ocelot Pride. Do I still get the Cat?",
  "answer": "Yes. Once triggered, an ability exists on the stack independently of its source, so destroying Ocelot Pride doesn't stop it. Its \"if you gained life this turn\" condition is checked again on resolution, and it's still true.",
  "rules": [
   "113.7a",
   "603.4"
  ]
 },
 {
  "id": 27,
  "area": "Abilities",
  "cards": "Ocelot Pride",
  "question": "I didn't gain life this turn. Does Ocelot Pride's end-step ability trigger at all?",
  "answer": "No. \"If you gained life this turn\" is an intervening-if condition. If it's false when the end step begins, the ability doesn't trigger.",
  "rules": [
   "603.4"
  ]
 },
 {
  "id": 28,
  "area": "Abilities",
  "cards": "Thassa's Oracle",
  "question": "My library is empty and Thassa's Oracle's trigger is on the stack. My opponent bounces Thassa's Oracle in response. Do I still win?",
  "answer": "Yes. Devotion is checked as the ability resolves, so X may be lower without Oracle, but X can't be less than 0. With no cards in your library, X is at least the number of cards in it, and you win.",
  "rules": [
   "700.5",
   "608.2h",
   "113.7a",
   "104.2b"
  ]
 },
 {
  "id": 29,
  "area": "Abilities",
  "cards": "Any player",
  "question": "I have to draw a card with an empty library. Do I lose right away?",
  "answer": "You lose the next time state-based actions are checked, which is the next time a player would get priority, not in the middle of a resolving spell.",
  "rules": [
   "121.4",
   "704.5b"
  ]
 },
 {
  "id": 30,
  "area": "Abilities",
  "cards": "Any two players' triggers",
  "question": "During my upkeep, my trigger and my opponent's trigger both trigger. Which resolves first?",
  "answer": "Your opponent's. The active player puts their triggers on the stack first, then the other player, in APNAP order. The last one on the stack resolves first.",
  "rules": [
   "603.3b",
   "101.4"
  ]
 },
 {
  "id": 31,
  "area": "Abilities",
  "cards": "Blood Artist, Wrath of God",
  "question": "Wrath of God destroys Blood Artist and three other creatures at once. How many times does Blood Artist trigger?",
  "answer": "Four: once for itself and once for each of the other three. Leaves-the-battlefield abilities look back in time, so Blood Artist sees everything that died with it.",
  "rules": [
   "603.10a",
   "700.4"
  ]
 },
 {
  "id": 32,
  "area": "Abilities",
  "cards": "Solitude, Ephemerate",
  "question": "I evoke Solitude. Can Ephemerate keep it on the battlefield?",
  "answer": "Yes. With the evoke sacrifice trigger on the stack, cast Ephemerate. Solitude returns as a new object that wasn't evoked, so the sacrifice trigger can't find it and it stays. Its enters trigger happens again.",
  "rules": [
   "702.74a",
   "400.7",
   "603.6"
  ]
 },
 {
  "id": 33,
  "area": "Abilities",
  "cards": "Grief (evoked)",
  "question": "When I evoke Grief, which happens first: the discard or the sacrifice?",
  "answer": "You choose. Both are your triggers from the same event, so you put them on the stack in any order you like. The last one put on the stack resolves first.",
  "rules": [
   "702.74a",
   "603.3b"
  ]
 },
 {
  "id": 34,
  "area": "Abilities",
  "cards": "Split second spell",
  "question": "My opponent casts a split second spell. Can I still activate mana abilities, turn a morph face up, or have abilities trigger?",
  "answer": "Yes to all three. Split second stops casting spells and activating abilities that aren't mana abilities. Mana abilities and special actions like turning a face-down creature up are still allowed, and triggered abilities trigger as normal.",
  "rules": [
   "702.61a",
   "702.61b",
   "702.37e"
  ]
 },
 {
  "id": 35,
  "area": "Timing",
  "cards": "Any land",
  "question": "Can my opponent respond to me playing a land?",
  "answer": "No. Playing a land is a special action that doesn't use the stack. They can respond to any triggers it causes, though.",
  "rules": [
   "116.2a"
  ]
 },
 {
  "id": 36,
  "area": "Timing",
  "cards": "Birds of Paradise",
  "question": "Can my opponent kill Birds of Paradise in response to me tapping it for mana?",
  "answer": "No. Mana abilities don't use the stack, so there's nothing to respond to; the mana is added immediately.",
  "rules": [
   "605.3b"
  ]
 },
 {
  "id": 37,
  "area": "Timing",
  "cards": "Any spell",
  "question": "My spell just resolved. Who gets priority?",
  "answer": "The active player (whoever's turn it is), not necessarily the player who cast the spell.",
  "rules": [
   "117.3b"
  ]
 },
 {
  "id": 38,
  "area": "Timing",
  "cards": "Any mana",
  "question": "I float mana in my upkeep and don't use it. What happens when the step ends?",
  "answer": "It empties from your mana pool. There's no mana burn: nothing else happens.",
  "rules": [
   "500.5"
  ]
 },
 {
  "id": 39,
  "area": "Timing",
  "cards": "Dryad Arbor",
  "question": "I play Dryad Arbor this turn. Can I tap it for mana?",
  "answer": "No. It's a creature, and a creature's {T} abilities, mana abilities included, can't be activated unless you've controlled it continuously since your most recent turn began.",
  "rules": [
   "302.6"
  ]
 },
 {
  "id": 40,
  "area": "Timing",
  "cards": "Any Equipment",
  "question": "Can I equip during my opponent's turn or in response to removal?",
  "answer": "No. Equip can only be activated as a sorcery: during your main phase, with the stack empty.",
  "rules": [
   "702.6a"
  ]
 },
 {
  "id": 41,
  "area": "Combat",
  "cards": "Deathtouch + trample attacker",
  "question": "My 5/5 with deathtouch and trample is blocked by a 4/4. How much can I assign to the player?",
  "answer": "4. With deathtouch, 1 damage counts as lethal for the blocker, so you assign 1 to the 4/4 and the remaining 4 to the player.",
  "rules": [
   "702.2c",
   "702.19b"
  ]
 },
 {
  "id": 42,
  "area": "Combat",
  "cards": "Double strike attacker",
  "question": "My double striker without trample kills its only blocker with first-strike damage. Does it hit the player in the regular damage step?",
  "answer": "No. It stays blocked even though its blocker is gone, and a blocked creature with no blockers assigns no combat damage. With trample, it would hit the player.",
  "rules": [
   "702.4b",
   "509.1h",
   "510.1c",
   "702.19d"
  ]
 },
 {
  "id": 43,
  "area": "Combat",
  "cards": "Any attacker",
  "question": "My attacker is blocked and the blocker is removed before damage. Does my creature deal damage to the player?",
  "answer": "Not unless it has trample. It remains blocked and assigns no combat damage. With trample, all of its damage is assigned to the player.",
  "rules": [
   "509.1h",
   "510.1c",
   "702.19d"
  ]
 },
 {
  "id": 44,
  "area": "Combat",
  "cards": "Any flyer",
  "question": "Can a creature with reach but not flying block a flyer? Can a flyer block a ground creature?",
  "answer": "Yes to both. Flying only restricts what can block the flyer, and creatures with flying or reach can.",
  "rules": [
   "702.9b",
   "702.17b"
  ]
 },
 {
  "id": 45,
  "area": "Combat",
  "cards": "Any lifelink creature",
  "question": "My creature has lifelink twice. Do I gain double life? Is the life gain a trigger that can be responded to?",
  "answer": "No to both. Multiple instances of lifelink are redundant. Lifelink isn't a trigger: you gain the life at the same time the damage is dealt.",
  "rules": [
   "702.15b",
   "702.15f"
  ]
 },
 {
  "id": 46,
  "area": "Combat",
  "cards": "Toxic creature",
  "question": "My creature with toxic 2 deals 3 combat damage to a player. What happens? What about noncombat damage?",
  "answer": "The player takes 3 damage and also gets 2 poison counters. Toxic only applies to combat damage to a player.",
  "rules": [
   "702.164c"
  ]
 },
 {
  "id": 47,
  "area": "Combat",
  "cards": "Infect creature",
  "question": "An infect creature deals 3 damage to a player and to a creature. What happens?",
  "answer": "The player gets 3 poison counters and loses no life. The creature gets three -1/-1 counters instead of having damage marked on it. A player with 10 or more poison counters loses.",
  "rules": [
   "702.90b",
   "702.90c",
   "704.5c"
  ]
 },
 {
  "id": 48,
  "area": "State-based actions",
  "cards": "Any legendary permanent",
  "question": "I play a second copy of a legendary permanent. Do I sacrifice one?",
  "answer": "You choose one and the other goes to the graveyard, but it isn't sacrificed. \"Whenever you sacrifice\" abilities don't trigger. Dies triggers do.",
  "rules": [
   "704.5j",
   "701.21a"
  ]
 },
 {
  "id": 49,
  "area": "State-based actions",
  "cards": "Any indestructible creature",
  "question": "Does indestructible save a creature from -3/-3 if that makes its toughness 0? From a sacrifice?",
  "answer": "No to both. Indestructible stops destruction (including lethal damage), but a creature with 0 toughness is put into the graveyard by the rules, and sacrifice isn't destruction.",
  "rules": [
   "702.12b",
   "704.5f",
   "701.21a"
  ]
 },
 {
  "id": 50,
  "area": "State-based actions",
  "cards": "Any Aura",
  "question": "My creature with an opponent's red Aura gains protection from red. What happens to the Aura?",
  "answer": "It's put into its owner's graveyard as a state-based action, because a creature with protection can't be enchanted by Auras with that quality.",
  "rules": [
   "702.16c",
   "704.5m"
  ]
 },
 {
  "id": 51,
  "area": "Zones",
  "cards": "Any token, flicker effect",
  "question": "I flicker a token (exile it, then return it). Does it come back?",
  "answer": "No. A token that's left the battlefield can't come back onto the battlefield. It stays in exile and ceases to exist the next time state-based actions are checked. Leaves-the-battlefield triggers still happen.",
  "rules": [
   "111.8",
   "111.7",
   "704.5d"
  ]
 },
 {
  "id": 52,
  "area": "Zones",
  "cards": "Rest in Peace, Blood Artist",
  "question": "Rest in Peace is on the battlefield. When a creature would die, does Blood Artist trigger?",
  "answer": "No. Rest in Peace replaces going to the graveyard with going to exile, so the creature never dies (\"dies\" means put into a graveyard from the battlefield).",
  "rules": [
   "614.6",
   "700.4"
  ]
 },
 {
  "id": 53,
  "area": "Zones",
  "cards": "Bonecrusher Giant",
  "question": "My Stomp (Bonecrusher Giant's Adventure) is countered. Can I cast Bonecrusher Giant from exile later?",
  "answer": "No. A spell cast as an Adventure is exiled only as it resolves. If it's countered or doesn't resolve, it goes to the graveyard.",
  "rules": [
   "716.3d"
  ]
 },
 {
  "id": 54,
  "area": "Turn structure",
  "cards": "Any creature",
  "question": "When does damage wear off, and when do \"until end of turn\" effects end?",
  "answer": "Both in the cleanup step, at the same time, after the active player discards down to their maximum hand size.",
  "rules": [
   "514.1",
   "514.2"
  ]
 },
 {
  "id": 55,
  "area": "Turn structure",
  "cards": "Any game",
  "question": "I mulligan twice. How many cards do I draw and keep?",
  "answer": "You draw 7 each time. When you keep, you put 2 cards (one per mulligan) on the bottom of your library in any order, and keep 5.",
  "rules": [
   "103.5"
  ]
 }
] },
  2: POLICY_SET,
  3: CR_SET_2,
};
export const VERDICTS = ['correct', 'fix', 'wrong', 'unsure'];
