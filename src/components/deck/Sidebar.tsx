import { useMemo, useState } from 'react';
import { seeChance } from '../../lib/drawodds';
import { Link } from '../../router';
import { CardImg, Icon, Mana, Tag } from '../ui';
import { atLeast, linePrice, mainType, money, sum, TYPE_ORDER } from '../../lib/cards';
import { validateDeck, type Check } from '../../lib/legality';
import { massEntry, massEntryCheapest } from '../../lib/tcgplayer';
import { FORMAT_LABEL, type Format, type Line } from '../../lib/types';

const ICON: Record<Check['level'], string> = { ok: 'check', bad: 'x', warn: 'warn' };

export function LegalityPanel({ lines, format, onHighlight }: { lines: Line[]; format: Format; onHighlight: (names: string[]) => void }) {
  const checks = useMemo(() => validateDeck(lines, format), [lines, format]);
  const legal = !checks.some(c => c.level === 'bad');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Legality</h3>
        <Tag tone={legal ? 'ok' : 'bad'}>{legal ? `${FORMAT_LABEL[format]} legal` : 'Not legal'}</Tag>
      </div>
      <ul className="checks">
        {checks.map((c, i) => (
          <li key={i} className={`check ${c.level}`}>
            <Icon name={ICON[c.level]} size={15} />
            <div>
              <div className="check-msg">{c.msg}{c.cards?.length ? <button className="link-btn" onClick={() => onHighlight(c.cards!)}>show</button> : null}</div>
              {c.detail && <div className="check-detail">{c.detail}</div>}
            </div>
          </li>
        ))}
      </ul>
      <p className="panel-foot">Legality from Scryfall, updated daily. <Link to={`/formats?format=${format}`}>{FORMAT_LABEL[format]} bans</Link></p>
    </section>
  );
}

export function BuyPanel({ lines }: { lines: Line[] }) {
  const [incSide, setIncSide] = useState(true);
  const buy = lines.filter(l => l.b === 'main' || l.b === 'cmdr' || (incSide && l.b === 'side'));
  const total = sum(buy, l => (linePrice(l) || 0) * l.q);
  const me = massEntry(buy);
  const rest = me.missing.length ? massEntryCheapest(buy.filter(l => me.missing.includes(l.card?.n || l.n) || !l.print?.g)) : null;
  const top = [...buy].sort((a, b) => (linePrice(b) || 0) * b.q - (linePrice(a) || 0) * a.q).slice(0, 5).filter(l => linePrice(l));
  const unpriced = buy.filter(l => linePrice(l) == null).length;
  const hasSide = lines.some(l => l.b === 'side');
  return (
    <section className="panel">
      <div className="panel-head"><h3>Price</h3><span className="big-price">{money(total)}</span></div>
      {hasSide && <label className="check-row"><input type="checkbox" checked={incSide} onChange={e => setIncSide(e.target.checked)} /> Include the sideboard</label>}
      <a className="btn primary block" href={me.url} target="_blank" rel="noopener noreferrer"><Icon name="cart" />Buy these printings on TCGplayer</a>
      <a className="btn block" href={massEntryCheapest(buy)} target="_blank" rel="noopener noreferrer"><Icon name="cart" />Buy the cheapest copies</a>
      <p className="panel-foot">
        {me.exact ? `The first link opens TCGplayer Mass Entry with your exact printings (${me.exact} product${me.exact > 1 ? 's' : ''}). The second lets TCGplayer pick any printing.` : 'Opens TCGplayer Mass Entry by card name.'}
      </p>
      {me.missing.length > 0 && rest && (
        <div className="notice warn">
          <Icon name="warn" size={15} />
          <span>{me.missing.length} card{me.missing.length > 1 ? 's don’t' : ' doesn’t'} have a TCGplayer product for the chosen printing ({me.missing.join(', ')}). <a href={rest} target="_blank" rel="noopener noreferrer">Buy {me.missing.length > 1 ? 'those' : 'it'} by name</a>.</span>
        </div>
      )}
      {top.length > 0 && (
        <ul className="price-top">
          {top.map(l => <li key={l.o + l.b + l.p}><span>{l.q}× {l.card?.n || l.n}</span><span>{money((linePrice(l) || 0) * l.q)}</span></li>)}
        </ul>
      )}
      <p className="panel-foot muted">TCGplayer market prices via Scryfall{unpriced ? ` (${unpriced} line${unpriced > 1 ? 's' : ''} without a price)` : ''}.</p>
    </section>
  );
}

const PIP_COLORS: Record<string, string> = { W: '#f3ecd0', U: '#4f8fd6', B: '#6b5f73', R: '#e0573c', G: '#3fa463', C: '#b8b8b8' };

export function StatsPanel({ lines, commander = false }: { lines: Line[]; commander?: boolean }) {
  const main = lines.filter(l => l.b === 'main');
  const N = sum(main, l => l.q);
  const nonland = main.filter(l => mainType(l.card?.t) !== 'Land');
  const lands = sum(main.filter(l => mainType(l.card?.t) === 'Land'), l => l.q);
  const curve = Array.from({ length: 8 }, (_, i) => sum(nonland.filter(l => Math.min(7, Math.floor(l.card?.v ?? 0)) === i), l => l.q));
  const maxC = Math.max(1, ...curve);
  const avg = sum(nonland, l => (l.card?.v ?? 0) * l.q) / Math.max(1, sum(nonland, l => l.q));
  const types = TYPE_ORDER.map(t => ({ t, n: sum(main.filter(l => mainType(l.card?.t) === t), l => l.q) })).filter(x => x.n);
  // Colored pips in mana costs: how much each color asks of the mana base.
  const pips = new Map<string, number>();
  for (const l of nonland) for (const m of (l.card?.m || '').matchAll(/\{([^}]+)\}/g)) for (const c of 'WUBRG') if (m[1].includes(c)) pips.set(c, (pips.get(c) || 0) + l.q);
  const pipTotal = sum([...pips.values()], x => x);
  const names = [...new Map(main.map(l => [l.card?.n || l.n, sum(main.filter(x => (x.card?.n || x.n) === (l.card?.n || l.n)), x => x.q)])).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const [pick, setPick] = useState('');
  const [onDraw, setOnDraw] = useState(false);
  const [need, setNeed] = useState(1);
  const pickN = names.find(([n]) => n === pick)?.[1] || 0;
  return (
    <section className="panel">
      <div className="panel-head"><h3>Stats</h3><span className="muted">{N} cards · {lands} lands</span></div>
      <div className="curve" aria-label="Mana curve of nonland cards">
        {curve.map((n, i) => (
          <div key={i} className="curve-col" title={`${n} card${n === 1 ? '' : 's'} at ${i}${i === 7 ? '+' : ''} mana`}>
            <span className="curve-n">{n || ''}</span>
            <span className="curve-bar" style={{ height: `${(n / maxC) * 100}%` }} />
            <span className="curve-x">{i}{i === 7 ? '+' : ''}</span>
          </div>
        ))}
      </div>
      <p className="muted small">Average mana value {isFinite(avg) ? avg.toFixed(2) : '—'} (nonland)</p>
      {pipTotal > 0 && (
        <>
          <div className="bar-stack" aria-label="Colored mana symbols">
            {[...pips].map(([c, n]) => <span key={c} className="seg" style={{ flex: n, background: PIP_COLORS[c] }} title={`${n} ${c} symbols`} />)}
          </div>
          <ul className="legend">{[...pips].map(([c, n]) => <li key={c}><Mana cost={`{${c}}`} size={13} /><b>{Math.round((n / pipTotal) * 100)}%</b></li>)}</ul>
        </>
      )}
      <ul className="mini-stats">{types.map(x => <li key={x.t}><span>{x.t}</span><b>{x.n}</b></li>)}</ul>
      <label className="field compact">
        <span>Draw odds for a card</span>
        <select value={pick} onChange={e => setPick(e.target.value)}>
          <option value="">Choose a card…</option>
          {names.map(([n, q]) => <option key={n} value={n}>{q}× {n}</option>)}
        </select>
      </label>
      {pick && N >= 7 && (() => {
        const isLand = main.some(l => (l.card?.n || l.n) === pick && mainType(l.card?.t) === 'Land');
        const turns = [1, 2, 3, 4, 6];
        return (
          <>
            <div className="odds-opts">
              <div className="segmented" role="group" aria-label="Play or draw">
                <button className={!onDraw ? 'on' : ''} onClick={() => setOnDraw(false)}>On the play</button>
                <button className={onDraw ? 'on' : ''} onClick={() => setOnDraw(true)}>On the draw</button>
              </div>
              {pickN >= 2 && <div className="segmented" role="group" aria-label="Copies">
                <button className={need === 1 ? 'on' : ''} onClick={() => setNeed(1)}>1+ copy</button>
                <button className={need === 2 ? 'on' : ''} onClick={() => setNeed(2)}>2+ copies</button>
              </div>}
            </div>
            <div className="odds">
              {turns.map(t => <div key={t}><span>{t === 1 && !onDraw ? 'Opening hand' : `By turn ${t}`}</span><b>{(seeChance(N, pickN, lands, isLand, t, onDraw, Math.min(need, pickN)) * 100).toFixed(1)}%</b></div>)}
            </div>
            <p className="muted small">{commander ? 'Your library is the 99 (the commander is always available). Counts mulligans London-style, keeping 2–5 lands; cEDH’s free first mulligan isn’t counted, so real odds are a little better.' : 'Counts mulligans (London, keeping 2–5 lands) and keeps copies of this card when you bottom cards.'}</p>
          </>
        );
      })()}
      {N >= 7 && lands > 0 && (
        <div className="odds">
          <div><span>2–4 lands in opening 7</span><b>{((atLeast(N, lands, 7, 2) - atLeast(N, lands, 7, 5)) * 100).toFixed(1)}%</b></div>
        </div>
      )}
    </section>
  );
}

// A quick goldfish: shuffle, draw 7, mulligan (London style: draw 7, bottom one per mulligan), draw more.
// cEDH: the library is the 99 and the first mulligan is free (multiplayer).
export function SampleHand({ lines, commander = false }: { lines: Line[]; commander?: boolean }) {
  const deck = useMemo(() => lines.filter(l => l.b === 'main').flatMap(l => Array.from({ length: l.q }, () => l)), [lines]);
  const [state, setState] = useState<{ hand: Line[]; rest: Line[]; mulls: number } | null>(null);
  const shuffle = <T,>(a: T[]) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const deal = (mulls = 0) => { if (deck.length < 7) return; const d = shuffle(deck); setState({ hand: d.slice(0, 7), rest: d.slice(7), mulls }); };
  const draw = () => state && state.rest.length && setState({ ...state, hand: [...state.hand, state.rest[0]], rest: state.rest.slice(1) });
  const lands = state ? state.hand.filter(l => mainType(l.card?.t) === 'Land').length : 0;
  return (
    <section className="panel">
      <div className="panel-head"><h3>Sample hand</h3>
        <div className="row-gap">
          {state && <button className="btn small" onClick={draw} disabled={!state.rest.length}>Draw</button>}
          {state && <button className="btn small" onClick={() => deal(Math.min(6, state.mulls + 1))}>Mulligan</button>}
          <button className="btn small" onClick={() => deal(0)} disabled={deck.length < 7}><Icon name="shuffle" size={14} />{state ? 'New hand' : 'Deal'}</button>
        </div>
      </div>
      {!state ? <p className="muted small">Shuffle and draw an opening 7.</p> : (
        <>
          <p className="muted small">{lands} land{lands === 1 ? '' : 's'} · {state.hand.length} cards{(() => { const bottom = commander ? Math.max(0, state.mulls - 1) : state.mulls; return state.mulls ? (bottom ? ` · mulligan to ${7 - bottom}: put ${bottom} on the bottom` : ' · free mulligan: keep all 7') : ''; })()}</p>
          <div className="hand">{state.hand.map((l, i) => <div key={i} className="hand-card" data-preview={l.p || l.card?.d}><CardImg pid={l.p || l.card?.d} alt={l.n} size="small" /></div>)}</div>
        </>
      )}
    </section>
  );
}
