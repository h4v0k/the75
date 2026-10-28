// Deck page → Mana: the land count and color sources the deck needs (lib/mana.ts), checked against its lands and against winning lists of the
// matching archetype from MetaScout when there is one. Recommendation only; nothing in the deck changes.
import { useEffect, useMemo, useState } from 'react';
import { Icon, Mana, Modal, Spinner } from '../ui';
import { useDb } from '../../state';
import { findCard, loadText, type Db } from '../../lib/data';
import * as ms from '../../lib/metascout';
import { analyzeMana, archetypeSimilarity, buildPool, X_ASSUMED, type ArchRef, type DeckCard, type ManaReport, type PoolLand, type SimInput } from '../../lib/mana';
import { oddsJobs, queryKey } from '../../lib/castodds';
import { FORMAT_LABEL, type CardText, type Format, type Line } from '../../lib/types';
import { t, tn } from '../../lib/i18n';

const COLOR_NAME: Record<string, string> = { W: t('White'), U: t('Blue'), B: t('Black'), R: t('Red'), G: t('Green'), C: t('Colorless') };
const pipCost = (c: string) => (c === 'C' ? '{C}' : `{${c}}`);
const OPTS = { fetches: true, shocks: true };

/** Finds the archetype whose winning lists look most like this deck (MetaScout formats only). */
async function matchArchetype(db: Db, format: Format, deck: DeckCard[], colors: string): Promise<ArchRef | undefined> {
  if (!ms.META_FORMATS.includes(format)) return undefined;
  const meta = await ms.meta(format).catch(() => null);
  const list = meta?.data.windows['30']?.all.archetypes || [];
  const sameish = (c: string) => { const a = new Set(c.split('')), b = new Set(colors.split('')); let common = 0; a.forEach(x => b.has(x) && common++); return common >= Math.min(a.size, b.size) && Math.abs(a.size - b.size) <= 1; };
  const cands = list.filter(a => a.id != null && (!a.colors || sameish(a.colors))).slice(0, 14);
  const isLand = (n: string) => { const c = findCard(db, n); return !!c && /\bLand\b/.test(c.t.split('//')[0]); };
  const texts = await loadText();
  let best: ArchRef | undefined;
  await Promise.all(cands.map(async a => {
    const snap = await ms.archetype(a.id!).catch(() => null);
    const d = snap?.data; if (!d?.main?.length) return;
    const sim = archetypeSimilarity(deck, d.main, isLand);
    if (best && sim <= best.similarity) return;
    const lands = d.main.filter(s => isLand(s.card));
    best = {
      id: d.id, name: d.name, decks: d.count60, similarity: sim,
      lands: lands.map(s => ({ name: findCard(db, s.card)?.n || s.card, incl: s.incl, avg: s.avg })),
      landCount: lands.reduce((t, s) => t + s.incl * s.avg, 0),
      spells: d.main.filter(s => !isLand(s.card)).map(s => { const c = findCard(db, s.card); return c && { card: c, text: texts[c.i], weight: s.incl * s.avg }; }).filter(Boolean) as ArchRef['spells'],
    };
  }));
  return best;
}

export function ManaModal({ lines, format, onClose }: { lines: Line[]; format: Format; onClose: () => void }) {
  const { db } = useDb();
  // Fetch/shock switches only shaped the suggested lands, which are gone; the analysis itself doesn't use them.
  const opts = OPTS;
  const [texts, setTexts] = useState<Record<string, CardText> | null>(null);
  const [arch, setArch] = useState<ArchRef | undefined | null>(null); // null = still looking
  const [err, setErr] = useState('');

  const deck: DeckCard[] = useMemo(() => !texts ? [] : lines.filter(l => l.b === 'main' && l.card && l.q > 0)
    .map(l => ({ name: l.card!.n, qty: l.q, card: l.card!, text: texts[l.card!.i], rarity: l.print?.r })), [lines, texts]);
  const pool: PoolLand[] | null = useMemo(() => (db && texts ? buildPool(db.cards, texts, format) : null), [db, texts, format]);

  useEffect(() => { loadText().then(setTexts).catch(e => setErr(e.message || t('Card text failed to load.'))); }, []);
  useEffect(() => {
    if (!db || !deck.length) return;
    const colors = [...new Set(deck.flatMap(d => (d.card.m.match(/\{([WUBRG])\}/g) || []).map(x => x[1])))].join('');
    matchArchetype(db, format, deck, colors).then(a => setArch(a)).catch(() => setArch(undefined));
  }, [db, deck.length, format]);

  const report: ManaReport | null = useMemo(() => {
    if (!pool || !deck.length || arch === null) return null;
    try { return analyzeMana(deck, format, pool, opts, arch); } catch (e: any) { console.error(e); setErr(t('Couldn\'t work out this mana base.')); return null; }
  }, [pool, deck, opts, arch, format]);

  const nonland = deck.filter(d => !/\bLand\b/.test(d.card.t.split('//')[0])).reduce((s, d) => s + d.qty, 0);

  return (
    <Modal title={t('Mana base')} onClose={onClose} wide="xl">
      <div className="mana-panel">
        {err && <p className="form-error">{err}</p>}
        {!err && !report && <Spinner label={arch === null && texts ? t('Comparing with winning lists…') : t('Reading the deck…')} />}
        {report && !nonland && <p className="muted">{t('Add some spells first: the mana base is built around what you cast.')}</p>}
        {report && nonland > 0 && <ManaReportView r={report} format={format} />}
      </div>
    </Modal>
  );
}

// Which lands to play isn't suggested: a mana formula can't see why a land is in a deck (Mirrex making a token
// for Indomitable Creativity, Fountainport's tokens, utility lands), and its picks were wrong too often. The
// panel sticks to what can be worked out: how many lands, how many sources of each color, and the odds with
// the deck's own lands. Notes that only explained the land picks are left out.
const PICK_NOTE = /extra weight|^Keeps at least|Not every target can be met/;

function ManaReportView({ r, format }: { r: ManaReport; format: Format }) {
  const delta = r.lands.recommended - r.lands.current;
  const short = r.lands.current > 0 ? r.requirements.filter(q => q.current < q.needed - 0.01) : [];
  const notes = r.notes.filter(n => !PICK_NOTE.test(n));
  return (
    <>
      <section className="mana-head">
        <div className="mana-big">
          <span className="mana-num">{r.lands.recommended}</span>
          <span>{t('lands')}{r.mdfcs.length ? ' + ' + tn(r.mdfcs.reduce((s, m) => s + m.qty, 0), '{n} spell/land card', '{n} spell/land cards') : ''}</span>
        </div>
        <p className="mana-sub">
          {!r.lands.current ? t('No lands in your list yet: plan on about {n}.', { n: r.lands.recommended }) : delta === 0 ? t('You have {n}: that\'s right.', { n: r.lands.current }) : delta > 0 ? t('You have {n}: add {d}.', { n: r.lands.current, d: delta }) : t('You have {n}: cut {d}.', { n: r.lands.current, d: -delta })}
        </p>
        <p className="muted small">
          {r.lands.basis === 'archetype' && r.archetype
            ? <>{t('Winning')} <b>{r.archetype.name}</b> {t('lists run {n} lands', { n: r.archetype.landCount.toFixed(1) })}{r.lands.archAdjust ? <>{t(', moved {d} for how your curve, card draw and MDFCs differ from theirs', { d: (r.lands.archAdjust > 0 ? '+' : '') + r.lands.archAdjust })}</> : null}{t('. Frank Karsten\'s formula alone says {n}.', { n: r.lands.formula })}</>
            : <>{t('Frank Karsten\'s formula: 19.59 + 1.90 × {mv} average mana value − 0.28 × {draw}{credit} = {total}.', { mv: r.avgMv, draw: r.cheapDraw.length ? t('{n} cheap card draw/ramp', { n: r.cheapDraw.length }) : t('no cheap card draw/ramp'), credit: r.lands.mdfcCredit ? t(', minus {n} for spell/land cards', { n: r.lands.mdfcCredit }) : '', total: (r.lands.formula - r.lands.mdfcCredit).toFixed(1) })}</>}
        </p>
      </section>

      <section className="mana-opts" aria-label={t('Compared with')}>
        {r.archetype && <span className="muted small">{t('Compared with {name} ({pct}% match, {n} lists)', { name: r.archetype.name, pct: Math.round(r.archetype.similarity * 100), n: r.archetype.decks })}</span>}
        {!r.archetype && ms.META_FORMATS.includes(format) && <span className="muted small">{t('No close match among recent {format} archetypes, so this is built from the math alone.', { format: FORMAT_LABEL[format] })}</span>}
      </section>

      <section>
        <h3>{t('Color sources')}</h3>
        <div className="mana-table-wrap">
          <table className="mana-table">
            <thead><tr><th>{t('Target')}</th><th className="num">{t('Need')}</th>{r.lands.current > 0 && <th className="num">{t('You')}</th>}</tr></thead>
            <tbody>
              {r.requirements.map((q, i) => (
                <tr key={i}>
                  <td>
                    <span className="mana-target"><Mana cost={q.colors.map(pipCost).join('')} size={14} /> {q.kind === 'untapped' ? t('untapped on turn 1') : q.kind === 'either' ? t('{colors} combined', { colors: q.colors.map(c => COLOR_NAME[c]).join(t(' or ')) }) : COLOR_NAME[q.colors[0]]}</span>
                    <span className="muted small mana-why">{t('for {what}', { what: q.drivenBy })}</span>
                  </td>
                  <td className="num"><b>{q.needed}</b></td>
                  {r.lands.current > 0 && <td className={`num ${q.current >= q.needed - 0.01 ? 'ok-text' : 'bad-text'}`}>{q.current}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.exceptions.length > 0 && <p className="muted small">{t('One-ofs that would ask for more, not built around: {list}.', { list: r.exceptions.join('; ') })}</p>}
        {r.lands.current > 0 && <p className="muted small">{t('Tapped lands: you play {n}; about {limit} is a comfortable limit for this curve.', { n: r.tapped.current, limit: r.tapped.limit })}</p>}
        {short.length > 0 && <p className="small">{(() => { const list = short.map(q => q.kind === 'untapped' ? t('untapped turn-one sources') : q.kind === 'either' ? t('{colors} combined', { colors: q.colors.map(c => COLOR_NAME[c]).join('/') }) : COLOR_NAME[q.colors[0]]).join(', '); return short.length === 1 ? t('Short on {list}: more lands of that color (duals, fetches) would close the gap.', { list }) : t('Short on {list}: more lands of those colors (duals, fetches) would close the gap.', { list }); })()}</p>}
      </section>

      {r.lands.current > 0 && <CastOdds sim={r.sim} />}


      {r.consider.length > 0 && (
        <section>
          <h3>{t('Also seen in {name} lists', { name: r.archetype?.name || '' })}</h3>
          <ul className="mana-consider">{r.consider.map(c => <li key={c.name}><b>{c.name}</b> <span className="muted small">{t('in {n}% of lists', { n: Math.round(c.incl * 100) })} · {c.note.length > 80 ? c.note.slice(0, 77) + '…' : c.note}</span></li>)}</ul>
        </section>
      )}

      {notes.length > 0 && <section className="mana-notes">{notes.map((n, i) => <p key={i} className="small"><Icon name="info" size={14} /> {n}</p>)}</section>}

      <details className="mana-how">
        <summary>{t('How this is worked out')}</summary>
        <ul className="small">
          <li><b>{t('Color targets')}</b> {t('come from Frank Karsten\'s model: the number of sources that lets you cast each spell on curve (89% plus its mana value), counting mulligans and only games where you hit your land drops. It\'s computed exactly for your deck size and land count. The most demanding spell you play 2+ copies of sets each target; one-ofs are listed and get a softer target so their color keeps some sources.')}</li>
          <li>{t('Two-color cards need one more source of each color, plus enough sources of either. Hybrid costs count toward either color when your lands make both. Only lands that can enter untapped count for one-drop permanents on turn one. X spells are planned with X = {x}; delve, affinity and madness cards at what you usually pay; alternative costs like Force of Will\'s at the printed cost.', { x: X_ASSUMED })}</li>
          <li>{t('Fetch lands count for every color they can find, up to twice the lands they can fetch. Pathways count fully unless three or more colors have heavy targets (then two-thirds). A Verge\'s second color counts by the chance you have a land of the right type. Lands whose mana costs something or depends on a condition (Cabal Coffers, filter lands, counter lands) count as a quarter or half. Spell/land cards count 0.4 land and 0.8 of a source (mythics 0.75 and 1). Mana creatures count half a source for spells costing 2+, if you can cast them on turn one.')}</li>
          <li><b>{t('Land count')}</b>: {t('when your deck matches an archetype, it starts from what winning lists run and adjusts for differences using Karsten\'s numbers (1.9 lands per point of average mana value, 0.28 per cheap card draw or ramp spell). Otherwise it uses his formula.')}</li>
          <li><b>{t('Which lands')}</b> {t('isn\'t suggested: a formula can\'t tell why a land is in a deck (a token maker for Indomitable Creativity, a utility land), so it\'s left to you and what winning lists play.')}</li>
          <li><b>{t('Not modeled yet:')}</b> {t('mana rocks, ramp spells, Treasures and cantrips as partial sources, snow mana, and the')} {'{2/W}'}{t('-style pips. Decks leaning on those need a little less than shown.')}</li>
        </ul>
        <p className="muted small">{t('Sources: Frank Karsten, "How Many Sources Do You Need to Consistently Cast Your Spells? A 2022 Update" (TCGplayer) and his MTG-Math code; tournament lists from MetaScout.')}</p>
      </details>
      <p className="muted small">{t('Nothing in your deck is changed.')}</p>
    </>
  );
}

declare const __ODDS_WORKER__: string;
type Odds = { p: number; se: number; exact: boolean; approx?: boolean; n?: number; error?: boolean };
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const ODDS = { budget: 15000, samples: 30000, timeLimitMs: 9000 };

/** Runs the cast-odds questions in a web worker, one at a time, and returns the answers as they come in. */
function useCastOdds(sim: SimInput) {
  // The deck's own lands only (no suggested mana base to compare with).
  const jobs = useMemo(() => oddsJobs(sim.spells, sim.creatureMana.length > 0).filter(j => j.base === 'cur'), [sim]);
  const [state, setState] = useState<{ sim: SimInput; res: Record<string, Odds>; failed: boolean }>({ sim, res: {}, failed: false });
  useEffect(() => {
    setState({ sim, res: {}, failed: false });
    let worker: Worker;
    try { worker = new Worker(__ODDS_WORKER__); } catch { setState({ sim, res: {}, failed: true }); return; }
    let i = 0;
    const next = () => { if (i < jobs.length) { const j = jobs[i++]; worker.postMessage({ id: i - 1, cards: j.base === 'cur' ? sim.current : sim.plan, query: j.query, ...ODDS }); } };
    worker.onmessage = (e: MessageEvent<{ id: number; p: number; se: number; exact: boolean; approx?: boolean; n?: number; error?: string }>) => {
      const j = jobs[e.data.id];
      if (j) setState(st => st.sim !== sim ? st : { ...st, res: { ...st.res, [j.key]: e.data.error ? { p: NaN, se: 0, exact: false, error: true } : { p: e.data.p, se: e.data.se, exact: e.data.exact, approx: e.data.approx, n: e.data.n } } });
      next();
    };
    worker.onerror = () => { worker.terminate(); setState(st => st.sim !== sim ? st : { ...st, failed: true }); };
    next();
    return () => worker.terminate();
  }, [sim, jobs]);
  // Results from a previous deck/options never show against the current one.
  const res = state.sim === sim ? state.res : {};
  return { res, failed: state.sim === sim && state.failed, total: jobs.length };
}

function CastOdds({ sim }: { sim: SimInput }) {
  const { res, failed, total } = useCastOdds(sim);
  const base = 'cur';
  if (!sim.spells.length) return null;
  const dorks = sim.creatureMana.length > 0;
  const get = (s: SimInput['spells'][number], t: number, onDraw: boolean, cr: boolean) => res[`${base}|${queryKey(s.X, t, onDraw, cr)}`];
  const num = (o: Odds | undefined, bar?: number) => !o ? <span className="muted">…</span> : o.error ? <span className="muted">{t('n/a')}</span>
    : <span className={bar === undefined ? '' : o.p >= bar - 0.0005 ? 'ok-text' : 'bad-text'} title={o.exact ? t('Exact') : t('From {n} shuffled games, ±{se} points', { n: o.n ?? ODDS.samples, se: (o.se * 100).toFixed(1) }) + (o.approx ? t('. Heavy deck: quicker play choices, so this can read up to about 2 points low') : '')}>{o.approx ? '≥' : ''}{pct(o.p)}{!o.exact && <span className="muted small"> ±{(o.se * 100).toFixed(1)}</span>}</span>;
  // With mana creatures: their number on top, and below it the number if they all die (lands only).
  const cell = (s: SimInput['spells'][number], onDraw: boolean, bar: number) => (
    <>{num(get(s, s.turn, onDraw, true), bar)}{dorks && <span className="mana-odds-alt muted small">{(() => { const o = get(s, s.turn, onDraw, false); return o && !o.error ? t('{p} if they die', { p: pct(o.p) }) : '…'; })()}</span>}</>
  );
  const done = Object.keys(res).length;
  return (
    <section>
      <h3>{t('Cast on curve')}</h3>
      <p className="muted small">{t('How often you can cast each card on its turn, counting every game: real fetches (what\'s left to find, thinning, Fabled Passage), lands that enter tapped, Dryad Arbor\'s summoning sickness')}{dorks ? t(', and your mana creatures ({list}); the smaller number is the same game if they all die', { list: sim.creatureMana.join(', ') }) : ''}{t('. The best sequencing is found by search. Green meets Frank Karsten\'s bar, adjusted to count the games where you miss land drops too.')}</p>
      {failed && <p className="form-error small">{t('Couldn\'t run the calculation in this browser.')}</p>}
      <div className="mana-table-wrap">
        <table className="mana-table mana-odds">
          <thead><tr><th>{t('Card')}</th><th className="num">{t('Turn')}</th><th className="num">{t('Play')}</th><th className="num">{t('Draw')}</th>{dorks && <th className="num">{t('Turn early')}</th>}</tr></thead>
          <tbody>
            {[...sim.spells].sort((a, b) => a.turn - b.turn || a.name.localeCompare(b.name)).map(s => {
              const bar = { play: s.bar.play, draw: s.bar.draw };
              return (
                <tr key={s.name}>
                  <td><span className="mana-target">{s.qty} {s.name} <Mana cost={s.cost} size={13} /></span><span className="muted small mana-why">{t('bar {a} / {b}', { a: pct(bar.play), b: pct(bar.draw) })}</span></td>
                  <td className="num">{s.turn}</td>
                  <td className="num">{cell(s, false, bar.play)}</td>
                  <td className="num">{cell(s, true, bar.draw)}</td>
                  {dorks && <td className="num">{s.turn >= 2 ? <>{num(get(s, s.turn - 1, false, true))}<span className="mana-odds-alt muted small">{(() => { const o = get(s, s.turn - 1, true, true); return o && !o.error ? t('{p} on the draw', { p: pct(o.p) }) : '…'; })()}</span></> : <span className="muted">–</span>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {done < total && !failed && <Spinner label={t('Working it out… {done} of {total}', { done, total })} />}
    </section>
  );
}
