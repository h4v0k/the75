// Cast odds (lib/castodds.ts) on real tournament decks: for every card with 2+ copies, the new odds (fetches,
// tapped lands, Dryad Arbor, mana creatures, Badgermole Cub) against Frank Karsten's source-count verdict, plus a
// referee check of sampled answers against the exact solver. Run by .github/workflows/castodds-validate.yml, one
// format per job: FORMAT=modern DECKS=10 node castodds-validate.mjs → validation/sim-modern.txt
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { analyzeMana, buildPool, type DeckCard } from '../src/lib/mana';
import { runOdds, type OddsQuery } from '../src/lib/castodds';
import { makeModel } from '../src/lib/castsim';
import type { Card, CardText, Format, Printing } from '../src/lib/types';

const BASE = 'https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/';
const KEY = readFileSync('src/lib/metascout.ts', 'utf8').match(/const KEY = '([^']+)'/)![1];
const rest = async (p: string) => {
  for (let i = 0; ; i++) {
    const r = await fetch(BASE + p, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } }).catch(() => null);
    if (r?.ok) return r.json();
    if (i >= 3) throw new Error(`${r?.status} ${p}`);
    await new Promise(res => setTimeout(res, 3000 * (i + 1)));
  }
};
const cards: Card[] = JSON.parse(readFileSync('data-build/core.json', 'utf8'));
const texts: Record<string, CardText> = JSON.parse(readFileSync('data-build/text.json', 'utf8'));
const byName = new Map<string, Card>();
for (const c of cards) { byName.set(c.n.toLowerCase(), c); const front = c.n.split(' // ')[0].toLowerCase(); if (!byName.has(front)) byName.set(front, c); }
const shardCache = new Map<string, Record<string, Printing[]>>();
const rarity = (c: Card) => {
  const sh = c.i.slice(0, 2);
  if (!shardCache.has(sh)) { const f = `data-build/p/${sh}.json`; shardCache.set(sh, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}); }
  return shardCache.get(sh)![c.i]?.find(p => p.id === c.d)?.r;
};

const format = (process.env.FORMAT || 'modern') as Format;
const DECKS = Number(process.env.DECKS || 10);
const BUDGET = 15000, SAMPLES = 20000;
const since = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
mkdirSync('validation', { recursive: true });
const pool = buildPool(cards, texts, format);
const decks: any[] = await rest(`decks?format=eq.${format}&date=gte.${since}&finish=lte.8&select=id,deck_name,main,archetype_id,finish,date&order=date.desc&limit=150`);
const seen = new Set<number>(); const pick: any[] = [];
// Prefer decks with fetches or mana creatures (that's what changed), then fill with others; one per archetype.
const has = (d: any, re: RegExp) => Object.keys(d.main).some(n => re.test(texts[byName.get(n.toLowerCase())?.i || '']?.x || ''));
const sorted = decks.sort((a, b) => Number(has(b, /Search your library for an? .*(Forest|Island|Swamp|Mountain|Plains)|\{T\}: Add/)) - Number(has(a, /Search your library for an? .*(Forest|Island|Swamp|Mountain|Plains)|\{T\}: Add/)) || (a.finish || 99) - (b.finish || 99));
for (const d of sorted) { const k = d.archetype_id ?? -Math.random(); if (seen.has(k)) continue; seen.add(k); pick.push(d); if (pick.length >= DECKS) break; }

const out: string[] = [];
let n = 0, agree = 0, kPassNewFail = 0, kFailNewPass = 0, exactN = 0, sampledN = 0, totalMs = 0, dorkCards = 0, dorkGain = 0, earlyN = 0, earlySum = 0;
const referee: { deck: string; cards: any; q: OddsQuery; p: number; se: number }[] = [];
for (const d of pick) {
  const deck: DeckCard[] = [];
  let miss = 0;
  for (const [name, qty] of Object.entries(d.main as Record<string, number>)) { const c = byName.get(name.toLowerCase()); if (!c) { miss++; continue; } deck.push({ name: c.n, qty, card: c, text: texts[c.i], rarity: rarity(c) }); }
  if (miss || deck.reduce((s, x) => s + x.qty, 0) < 60) continue;
  const r = analyzeMana(deck, format, pool, { fetches: true, shocks: true });
  const t0 = Date.now();
  out.push(`\n### ${d.deck_name} (${d.finish}${['st', 'nd', 'rd'][d.finish - 1] || 'th'}, ${d.date})${r.sim.creatureMana.length ? ` — mana creatures: ${r.sim.creatureMana.join(', ')}` : ''}`);
  for (const s of r.sim.spells) {
    const k = r.cards.find(c => c.name === s.name);
    const res: Record<string, ReturnType<typeof runOdds>> = {};
    for (const onDraw of [false, true]) {
      const q: OddsQuery = { key: '', X: s.X, t: s.turn, onDraw, creatures: true };
      const a = Date.now(); const o = runOdds(r.sim.current, q, BUDGET, SAMPLES); totalMs += Date.now() - a;
      res[onDraw ? 'draw' : 'play'] = o;
      if (o.exact) exactN++; else { sampledN++; if (referee.length < 3 && !onDraw) referee.push({ deck: d.deck_name, cards: r.sim.current, q, p: o.p, se: o.se }); }
    }
    let note = '';
    if (r.sim.creatureMana.length) {
      const lo = runOdds(r.sim.current, { key: '', X: s.X, t: s.turn, onDraw: false, creatures: false }, BUDGET, SAMPLES);
      dorkCards++; dorkGain += res.play.p - lo.p;
      note += ` | lands only ${(lo.p * 100).toFixed(1)}%`;
      if (s.turn >= 2) { const e = runOdds(r.sim.current, { key: '', X: s.X, t: s.turn - 1, onDraw: false, creatures: true }, BUDGET, SAMPLES); earlyN++; earlySum += e.p; note += ` | turn ${s.turn - 1}: ${(e.p * 100).toFixed(1)}%`; }
    }
    const newPass = res.play.p >= s.bar.play - 0.0005;
    n++; if (k && k.karsten === newPass) agree++;
    if (k?.karsten && !newPass) kPassNewFail++;
    if (k && !k.karsten && newPass) kFailNewPass++;
    const f = (o: { p: number; se: number; exact: boolean }) => `${(o.p * 100).toFixed(1)}%${o.exact ? '' : `±${(o.se * 100).toFixed(1)}`}`;
    out.push(`  ${s.qty} ${s.name} ${s.cost} T${s.turn}: play ${f(res.play)} (bar ${(s.bar.play * 100).toFixed(1)}) draw ${f(res.draw)} (bar ${(s.bar.draw * 100).toFixed(1)}) | Karsten ${k?.karsten ? 'pass' : 'FAIL'}, new ${newPass ? 'pass' : 'FAIL'}${k && k.karsten !== newPass ? '  <-- differs' : ''}${note}`);
  }
  out.push(`  (${((Date.now() - t0) / 1000).toFixed(1)}s for this deck)`);
}
// Referee: re-run a few sampled answers exactly, with no budget.
const ref: string[] = [];
for (const x of referee) {
  const a = Date.now();
  const e = makeModel(x.cards, x.q.X, x.q.t, x.q.onDraw, x.q.creatures).exact(2_000_000);
  ref.push(e ? `referee ${x.deck ?? 'deck'} ${x.q.X.pips.length}c+${x.q.X.generic} T${x.q.t}: sampled ${(x.p * 100).toFixed(2)}±${(x.se * 100).toFixed(2)} vs exact ${(e.p * 100).toFixed(2)} (z ${((x.p - e.p) / x.se).toFixed(2)}, ${((Date.now() - a) / 1000).toFixed(0)}s)` : `referee ${x.deck}: exact over 2M states, skipped`);
}
const head = `## ${format}: ${n} cards in ${pick.length} decks | Karsten verdict agrees with the new odds ${(agree / Math.max(1, n) * 100).toFixed(1)}% | Karsten pass but new fail ${kPassNewFail}, Karsten fail but new pass ${kFailNewPass} | answered exactly ${exactN}, sampled ${sampledN} | avg ${(totalMs / Math.max(1, exactN + sampledN) / 1000).toFixed(2)}s per question | mana creatures add ${(dorkGain / Math.max(1, dorkCards) * 100).toFixed(1)} pts on curve (${dorkCards} cards), cast a turn early ${(earlySum / Math.max(1, earlyN) * 100).toFixed(1)}% (${earlyN} cards)`;
writeFileSync(`validation/sim-${format}.txt`, [head, ...ref, ...out].join('\n') + '\n');
console.log(head); for (const l of ref) console.log(l);
