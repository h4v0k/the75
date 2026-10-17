// Checks the mana optimizer against real tournament decks: runs it on recent top-8 lists from MetaScout and compares
// its land count and land choices with what those players actually registered. Run in GitHub Actions
// (.github/workflows/mana-validate.yml) after `node scripts/cards.mjs`; writes validation/*.txt.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { analyzeMana, buildPool, archetypeSimilarity, landPrior, type DeckCard, type ArchRef } from '../src/lib/mana';
import type { Card, CardText, Format, Printing } from '../src/lib/types';

const BASE = 'https://lahrijpkftuyfbkartqs.supabase.co/rest/v1/';
const KEY = readFileSync('src/lib/metascout.ts', 'utf8').match(/const KEY = '([^']+)'/)![1];
const rest = async (p: string) => {
  for (let i = 0; ; i++) {
    const r = await fetch(BASE + p, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } }).catch(() => null);
    if (r?.ok) return r.json();
    if (i >= 3) throw new Error(`${r?.status} ${p}`);
    await new Promise(res => setTimeout(res, 3000 * (i + 1))); // the database sometimes times out under load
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
const isLand = (n: string) => { const c = byName.get(n.toLowerCase()); return !!c && /\bLand\b/.test(c.t.split('//')[0]); };

const formats: Format[] = ['standard', 'pioneer', 'modern', 'legacy', 'pauper'];
const since = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
mkdirSync('validation', { recursive: true });
const summary: string[] = [];
// Karsten's rules vs exact odds, over every card with 2+ copies in every pro list.
type Tally = { n: number; agree: number; falsePass: number; falseFail: number; fpGap: number; ffGap: number; gold: number; goldFalse: number; mono: number; monoFalse: number; planMeets: number; curMeets: number; drawGain: number; illegal: number };
const tallyAll: Tally = { n: 0, agree: 0, falsePass: 0, falseFail: 0, fpGap: 0, ffGap: 0, gold: 0, goldFalse: 0, mono: 0, monoFalse: 0, planMeets: 0, curMeets: 0, drawGain: 0, illegal: 0 };
const examples: string[] = [];
const tally = (t: Tally, r: any, deckName: string, format: string, legalOk: (n: string) => boolean) => {
  for (const c of r.cards) {
    const ok = c.play >= c.target - 1e-9;
    t.n++; if (ok === c.karsten) t.agree++;
    if (c.karsten && !ok) { t.falsePass++; t.fpGap += c.target - c.play; if (t === tallyAll && examples.length < 40) examples.push(`FALSE PASS ${format} ${deckName}: ${c.name} ${c.cost} exact ${(c.play * 100).toFixed(1)}% < ${(c.target * 100).toFixed(0)}%`); }
    if (!c.karsten && ok) { t.falseFail++; t.ffGap += c.play - c.target; }
    const gold = new Set((c.cost.match(/\{([WUBRG])\}/g) || [])).size >= 2 || /\{[WUBRG]\/[WUBRG]\}/.test(c.cost);
    if (gold) { t.gold++; if (ok !== c.karsten) t.goldFalse++; } else { t.mono++; if (ok !== c.karsten) t.monoFalse++; }
    if (c.planPlay >= c.target - 1e-9) t.planMeets++; if (ok) t.curMeets++;
    t.drawGain += c.draw - c.play;
  }
  for (const p of r.picks) if (!legalOk(p.name)) t.illegal++;
};
const fmtTally = (label: string, t: Tally) => `${label}: ${t.n} cards | Karsten agrees with exact ${(t.agree / t.n * 100).toFixed(1)}% | false pass ${t.falsePass} (avg ${(t.fpGap / Math.max(1, t.falsePass) * 100).toFixed(1)} pts short) | false fail ${t.falseFail} (avg ${(t.ffGap / Math.max(1, t.falseFail) * 100).toFixed(1)} pts over) | disagreement: gold/hybrid ${(t.goldFalse / Math.max(1, t.gold) * 100).toFixed(1)}% of ${t.gold}, mono ${(t.monoFalse / Math.max(1, t.mono) * 100).toFixed(1)}% of ${t.mono} | meeting target: pro lands ${(t.curMeets / t.n * 100).toFixed(0)}%, our plan ${(t.planMeets / t.n * 100).toFixed(0)}% | on the draw +${(t.drawGain / t.n * 100).toFixed(1)} pts | illegal picks ${t.illegal}`;

for (const format of formats) {
  const pool = buildPool(cards, texts, format);
  const decks: any[] = await rest(`decks?format=eq.${format}&date=gte.${since}&finish=lte.8&select=id,deck_name,main,archetype_id,finish,date&order=date.desc&limit=400`);
  // One list per archetype (its best recent finish) so popular decks don't dominate.
  const seen = new Set<number>(); const pick: any[] = [];
  for (const d of decks.sort((a, b) => (a.finish || 99) - (b.finish || 99))) { const k = d.archetype_id ?? -Math.random(); if (seen.has(k)) continue; seen.add(k); pick.push(d); if (pick.length >= 40) break; }
  // Per-deck land lists for the format-wide prior (each deck's own archetype is left out when it's used).
  const poolInfo = new Map(pool.map(p => [p.card.n, p.info]));
  const deckLists = decks.map((d: any) => {
    const lands = Object.entries(d.main as Record<string, number>).map(([n, q]) => ({ c: byName.get(n.toLowerCase()), q })).filter(x => x.c && /\bLand\b/.test(x.c.t.split('//')[0]));
    const colors = [...new Set(lands.flatMap(x => (poolInfo.get(x.c!.n)?.colors || '').split('')))].join('');
    return { arch: d.archetype_id, colors, weight: 1, lands: lands.map(x => ({ name: x.c!.n, incl: 1 })) };
  });
  const fT: Tally = { n: 0, agree: 0, falsePass: 0, falseFail: 0, fpGap: 0, ffGap: 0, gold: 0, goldFalse: 0, mono: 0, monoFalse: 0, planMeets: 0, curMeets: 0, drawGain: 0, illegal: 0 };
  const legalOk = (n: string) => { const c = byName.get(n.toLowerCase()); const v = c?.l[['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'premodern'].indexOf(format)]; return v === 'l' || v === 'r'; };
  const lines: string[] = [];
  let n = 0, bPro = 0, bArch = 0, bBlind = 0, bFewer = 0, landDiff = 0, absDiff = 0, overlapSum = 0, proMeets = 0, reqTotal = 0, planMeets = 0, consSum = 0, consN = 0, blindAbs = 0, blindOverlap = 0;
  for (const d of pick) {
    const deck: DeckCard[] = [];
    let miss = 0;
    for (const [name, qty] of Object.entries(d.main as Record<string, number>)) { const c = byName.get(name.toLowerCase()); if (!c) { miss++; continue; } deck.push({ name: c.n, qty, card: c, text: texts[c.i], rarity: rarity(c) }); }
    if (miss || deck.reduce((s, x) => s + x.qty, 0) < 60) continue;
    let arch: ArchRef | undefined;
    if (d.archetype_id != null) {
      const snap: any[] = await rest(`snapshots?key=eq.arch:${d.archetype_id}&select=data`);
      const a = snap[0]?.data;
      if (a?.main) {
        const landStats = a.main.filter((s: any) => isLand(s.card));
        arch = { id: a.id, name: a.name, decks: a.count60, similarity: archetypeSimilarity(deck, a.main, isLand), lands: landStats.map((s: any) => ({ name: byName.get(s.card.toLowerCase())?.n || s.card, incl: s.incl, avg: s.avg })), landCount: landStats.reduce((s: number, x: any) => s + x.incl * x.avg, 0),
          spells: a.main.filter((s: any) => !isLand(s.card)).map((s: any) => { const c = byName.get(s.card.toLowerCase()); return c && { card: c, text: texts[c.i], weight: s.incl * s.avg, rarity: rarity(c) }; }).filter(Boolean) };
      }
    }
    const prior = landPrior(deckLists.filter((l: any) => l.arch !== d.archetype_id), pool);
    const blind = analyzeMana(deck, format, pool, { fetches: true, shocks: true, prior });
    const withArch = arch ? analyzeMana(deck, format, pool, { fetches: true, shocks: true, prior }, arch) : blind;
    tally(fT, withArch, d.deck_name || arch?.name || '?', format, legalOk); tally(tallyAll, withArch, d.deck_name || arch?.name || '?', format, legalOk);
    const proLands = blind.lands.current + blind.lands.mdfcCredit;
    const ourLands = withArch.lands.recommended + withArch.lands.mdfcCredit;
    const proLandMap = new Map(deck.filter(x => /\bLand\b/.test(x.card.t.split('//')[0])).map(x => [x.name, x.qty]));
    const overlap = (r: typeof blind) => { let o = 0; for (const p of r.picks) o += Math.min(p.qty, proLandMap.get(p.name) || 0); return o / Math.max(1, blind.lands.current); };
    // Baseline: the archetype's consensus land suite (rounded average copies) against this pro list.
    if (arch) { let o = 0; for (const l of arch.lands) o += Math.min(Math.round(l.incl * l.avg), proLandMap.get(l.name) || 0); consSum += o / Math.max(1, blind.lands.current); consN++; }
    blindAbs += Math.abs(blind.lands.recommended + blind.lands.mdfcCredit - proLands); blindOverlap += overlap(blind);
    n++; landDiff += ourLands - proLands; absDiff += Math.abs(ourLands - proLands); overlapSum += overlap(withArch);
    const nb = (ps: { name: string; qty: number; category: string }[]) => ps.filter(p => p.category === 'Basic land').reduce((t, p) => t + p.qty, 0);
    const proB = deck.filter(x => /\bBasic\b/.test(x.card.t) && /\bLand\b/.test(x.card.t)).reduce((t, x) => t + x.qty, 0);
    bPro += proB; bArch += nb(withArch.picks); bBlind += nb(blind.picks); if (nb(withArch.picks) < proB) bFewer++;
    lines.push(`basics: pro ${proB} | ours(arch) ${nb(withArch.picks)} | ours(blind) ${nb(blind.picks)}`);
    for (const r of withArch.requirements) { reqTotal++; if (r.current >= r.needed - 0.01) proMeets++; if (r.recommended >= r.needed - 0.01) planMeets++; }
    lines.push(`\n### ${d.deck_name || arch?.name || '?'} (${format}, ${d.finish}${['st', 'nd', 'rd'][d.finish - 1] || 'th'}, ${d.date})${arch ? ` — archetype match ${(arch.similarity * 100).toFixed(0)}%` : ''}`);
    lines.push(`lands: pro ${blind.lands.current} | ours(arch) ${withArch.lands.recommended} [${withArch.lands.basis}${withArch.lands.archAdjust ? ' ' + withArch.lands.archAdjust : ''}]${blind.lands.mdfcCredit ? ` (+${blind.lands.mdfcCredit} MDFC)` : ''} | formula ${blind.lands.formula} → recommend ${blind.lands.recommended} | archetype avg ${arch ? arch.landCount.toFixed(1) : '-'} | avg MV ${blind.avgMv}, cheap draw/ramp ${blind.cheapDraw.length ? blind.cheapDraw.join(', ') : 'none'}`);
    lines.push(`tapped: pro ${blind.tapped.current} | ours ${withArch.tapped.recommended} | limit ${blind.tapped.limit}`);
    for (const r of withArch.requirements) lines.push(`  need ${r.kind} ${r.colors.join('/')}: ${r.needed} (${r.drivenBy}) | pro ${r.current} | ours ${r.recommended}`);
    lines.push(`  pro lands: ${[...proLandMap].map(([k, v]) => `${v} ${k}`).join(', ')}`);
    lines.push(`  ours (blind):    ${blind.picks.map(p => `${p.qty} ${p.name}`).join(', ')}`);
    if (arch) lines.push(`  ours (archetype): ${withArch.picks.map(p => `${p.qty} ${p.name}`).join(', ')}  [overlap with pro ${(overlap(withArch) * 100).toFixed(0)}%, blind ${(overlap(blind) * 100).toFixed(0)}%]`);
    if (withArch.consider.length) lines.push(`  consider: ${withArch.consider.map(c => `${c.name} ${(c.incl * 100).toFixed(0)}%`).join(', ')}`);
    if (withArch.notes.length) lines.push(`  notes: ${withArch.notes.join(' / ')}`);
    if (withArch.exceptions.length) lines.push(`  1-of exceptions: ${withArch.exceptions.join('; ')}`);
  }
  const head = `## ${format}: ${n} decks | land count: mean(ours-pro) ${(landDiff / n).toFixed(2)}, mean |diff| ${(absDiff / n).toFixed(2)} | land overlap with pro (archetype mode) ${(overlapSum / n * 100).toFixed(0)}% vs archetype consensus ${(consSum / Math.max(1, consN) * 100).toFixed(0)}% | blind: |diff| ${(blindAbs / n).toFixed(2)}, overlap ${(blindOverlap / n * 100).toFixed(0)}% | pro lists meeting Karsten targets ${(proMeets / reqTotal * 100).toFixed(0)}% | our plans meeting targets ${(planMeets / reqTotal * 100).toFixed(0)}% | basics avg pro ${(bPro / n).toFixed(1)}, ours ${(bArch / n).toFixed(1)}, blind ${(bBlind / n).toFixed(1)}, ours fewer than pro in ${bFewer}/${n}`;
  summary.push(head);
  summary.push('   ' + fmtTally('exact vs Karsten', fT));
  writeFileSync(`validation/${format}.txt`, head + '\n' + lines.join('\n') + '\n');
  console.log(head);
}
summary.push('', fmtTally('ALL FORMATS', tallyAll), '', ...examples);
writeFileSync('validation/summary.txt', summary.join('\n') + '\n');
console.log(fmtTally('ALL FORMATS', tallyAll));
