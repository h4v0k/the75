// Checks for scripts/x-post.mjs: season picking, week ids and caption cleanup. Run: node tests/x-post.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanCaption, hooks, seasonFor, weekOf } from '../scripts/x-post.mjs';

const { rounds } = JSON.parse(readFileSync(new URL('../scripts/rcq-seasons.json', import.meta.url), 'utf8'));
const pick = d => seasonFor(rounds, d);

assert.equal(pick('2026-10-21').round.format, 'standard');
assert.equal(pick('2026-10-21').inRound, true);
assert.equal(pick('2026-05-01').round.format, 'modern');
assert.equal(pick('2026-08-10').round.format, 'modern', 'between rounds keeps the last format');
assert.equal(pick('2026-08-10').inRound, false);
assert.equal(pick('2026-12-15').round.format, 'standard', 'after the table runs out keeps the last format');
assert.equal(pick('2026-12-15').needsNextRound, true);
assert.equal(pick('2026-09-01').needsNextRound, false);
assert.equal(pick('2026-11-10').needsNextRound, true, 'warns 21 days before the last round ends');
assert.equal(pick('2026-01-01').round, null);
assert.throws(() => seasonFor([{ name: 'x', start: '2026-01-01', end: '2026-02-01', format: 'vintage' }], '2026-01-10'));

assert.equal(weekOf(Date.parse('2026-10-26T14:17:00Z')), '2026-10-26', 'Monday maps to itself');
assert.equal(weekOf(Date.parse('2026-10-25T23:00:00Z')), '2026-10-19', 'Sunday maps to the prior Monday');

assert.equal(cleanCaption('"Izzet is back on top. https://example.com"'), 'Izzet is back on top.');
assert.equal(cleanCaption('short'), null);
assert.equal(cleanCaption('x'.repeat(256)), null);
assert.equal(cleanCaption('x'.repeat(255)), 'x'.repeat(255));
assert.equal(cleanCaption('Big week #MTG #Standard #RCQ for the spiciest list around'), 'Big week MTG Standard RCQ for the spiciest list around');
assert.equal(cleanCaption(null), null);

console.log('x-post checks passed');
assert.equal(cleanCaption('Huge week for @someplayer on Domain Ramp'), null, 'never tags accounts');

const sample = {
  format: 'standard', top: [{ name: 'Dimir Midrange', share: 0.117, delta: 0.024 }],
  risers: [{ name: 'Lifegain', share: 0.103, delta: 0.042 }], fallers: [{ name: 'Izzet Spellementals', share: 0.067, delta: -0.036 }],
  newArchetypes: [], spicy: [],
  events: [{ name: 'Sol4r1s Communityturnier 2026', players: 56, source: 'melee', winner: { player: 'X', archName: 'Reanimator' } }],
};
const hs = hooks(sample);
assert.equal(hs[0].kind, 'riser', 'a 4-point riser leads');
assert.ok(!hs.some(h => h.kind === 'event'), 'a 56-player local is not news');
assert.ok(hooks({ ...sample, events: [{ name: 'Standard Challenge 32', players: 40, source: 'mtgo', winner: { player: 'Y', archName: 'Azorius Control' } }] }).some(h => h.kind === 'event'), 'MTGO Challenges count');
assert.equal(cleanCaption('Lifegain gained 4.2 points this week, to 10.3% of the Standard field. Dimir Midrange remains the most-played deck at 11.7%. Full Standard meta report below.\n\nCount check: roughly 215 characters.'),
  'Lifegain gained 4.2 points this week, to 10.3% of the Standard field. Dimir Midrange remains the most-played deck at 11.7%.', 'drops notes and the duplicate pointer');
assert.equal(cleanCaption('Lifegain gained 4.2 points this week (about 200 characters, numbers match the facts).'), null, 'rejects self-commentary');
assert.ok(cleanCaption('Lifegain is on the rise! Up 4.2 points to 10.3% this week. Don\'t be surprised if you see a surge at your RCQ this weekend.'), 'catchy but grounded is allowed');
assert.equal(cleanCaption('Lifegain is the best deck in Standard now, up 4.2 points to 10.3%. Sleeve it up for your RCQ.'), null, 'no big conclusions');
console.log('hook checks passed');
