// Toolbox → Ocelot Pride calculator. The math is in lib/ocelot.ts.
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/ui';
import { ocelot, permanentsShort, BIG } from '../lib/ocelot';

const KINDS = ['Cat', 'Treasure', 'Clue', 'Food', 'Blood', 'Other'];
const fmt = (n: number) => n >= BIG ? n.toExponential(2).replace('e+', ' × 10^') : n.toLocaleString();

function Stepper({ label, value, onChange, min = 0, max = 99 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  return (
    <div className="tl-stepper">
      <span>{label}</span>
      <div>
        <button type="button" className="btn small" aria-label={`Fewer: ${label}`} onClick={() => onChange(Math.max(min, value - 1))}><Icon name="minus" size={14} /></button>
        <input inputMode="numeric" value={value} aria-label={label} onChange={e => onChange(Math.max(min, Math.min(max, +e.target.value.replace(/\D/g, '') || 0)))} />
        <button type="button" className="btn small" aria-label={`More: ${label}`} onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" size={14} /></button>
      </div>
    </div>
  );
}

export function OcelotPage() {
  const [prides, setPrides] = useState(1);
  const [gained, setGained] = useState(true);
  const [blessing, setBlessing] = useState(false);
  const [perms, setPerms] = useState(6);
  const [doublers, setDoublers] = useState(0);
  const [tokens, setTokens] = useState<Record<string, number>>({});
  useEffect(() => { document.title = 'Ocelot Pride calculator · the75'; }, []);

  const tokenList = KINDS.map(name => ({ name, count: tokens[name] || 0 }));
  const enteredNow = tokenList.reduce((s, t) => s + t.count, 0);
  const r = useMemo(() => ocelot({ prides, gainedLife: gained, blessing, permanents: Math.max(perms, enteredNow), tokens: tokenList, doublers }), [prides, gained, blessing, perms, doublers, JSON.stringify(tokens)]);
  const short = permanentsShort({ permanents: Math.max(perms, enteredNow), blessing, gainedLife: gained, doublers, prides });

  return (
    <div className="wrap page t8 tl">
      <div className="page-head"><h1>Ocelot Pride calculator</h1></div>
      <p className="muted t8-lede">How many tokens your end step makes, trigger by trigger. With the city’s blessing, each Pride copies every token that entered this turn, including the ones the Pride before it made.</p>

      <section className="t8-card">
        <h2>Your board as the end step begins</h2>
        <div className="tl-grid">
          <Stepper label="Ocelot Prides" value={prides} onChange={setPrides} max={20} />
          <Stepper label="Permanents (lands and tokens too)" value={Math.max(perms, enteredNow)} onChange={setPerms} max={999} />
          <Stepper label="Token doublers (Parallel Lives…)" value={doublers} onChange={setDoublers} max={6} />
        </div>
        <label className="mana-check"><input type="checkbox" checked={gained} onChange={e => setGained(e.target.checked)} /> I gained life this turn</label>
        <label className="mana-check"><input type="checkbox" checked={blessing} onChange={e => setBlessing(e.target.checked)} /> I already have the city’s blessing</label>
        {!blessing && short > 0 && <p className="muted t8-small">You need {short} more permanent{short === 1 ? '' : 's'} for the city’s blessing (the first Cat counts).</p>}
        {!blessing && short === 0 && prides > 0 && <p className="muted t8-small">You’ll reach ten permanents{gained ? ' with the first Cat' : ''}, so you get the city’s blessing.</p>}
      </section>

      <section className="t8-card">
        <h2>Tokens that entered this turn</h2>
        <p className="muted t8-small tl-top0">Only ones still on the battlefield: a Treasure you already cracked isn’t copied.</p>
        <div className="tl-grid">
          {KINDS.map(k => <Stepper key={k} label={k === 'Other' ? 'Other tokens' : `${k}s`} value={tokens[k] || 0} onChange={n => setTokens(t => ({ ...t, [k]: n }))} max={999} />)}
        </div>
      </section>

      <section className="t8-card t8-verdict" aria-live="polite">
        {!gained || prides === 0
          ? <div className="t8-verdict-head"><Icon name="info" size={26} /><div><h2>No triggers</h2><p>{prides === 0 ? 'Add an Ocelot Pride.' : 'Ocelot Pride only triggers if you gained life this turn.'}</p></div></div>
          : <>
            <div className="t8-verdict-head"><Icon name="check" size={26} /><div><h2>{fmt(r.made)} new token{r.made === 1 ? '' : 's'}</h2><p>{fmt(r.permanents)} permanents after your end step{r.blessing ? ', with the city’s blessing' : ''}.</p></div></div>
            <div className="t8-table-wrap">
              <table className="t8-table tl-table">
                <thead><tr><th scope="col">#</th><th scope="col">Cats</th><th scope="col">Copies</th><th scope="col">Made</th><th scope="col">Total this turn</th></tr></thead>
                <tbody>{r.steps.map(s => (
                  <tr key={s.trigger}><td className="num">{s.trigger}</td><td>{fmt(s.cats)}</td><td>{s.copied ? (s.gotBlessing ? 'Yes, blessing now' : 'Yes') : 'No'}</td><td>{fmt(s.madeThisStep)}</td><td>{fmt(s.enteredThisTurn)}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <h3 className="tl-h3">Tokens that entered this turn, by kind</h3>
            <ul className="tl-chips">{r.tokens.map(t => <li key={t.name}><b>{fmt(t.count)}</b> {t.name === 'Other' ? 'other' : t.name}{t.count === 1 ? '' : 's'}</li>)}</ul>
            {r.capped && <p className="t8-note warn"><Icon name="warn" /><span>That’s more tokens than anyone can track at a table. Consider shortcutting: announce the number and move on.</span></p>}
          </>}
      </section>

      <details className="t8-card t8-how">
        <summary>How this works</summary>
        <ul>
          <li>Each Pride triggers at the beginning of your end step if you gained life this turn. The triggers resolve one at a time.</li>
          <li>Each trigger makes a 1/1 Cat. Then, if you have the city’s blessing, it copies every token you control that entered this turn, so each trigger doubles that number after adding its Cat.</li>
          <li>Ocelot Pride has ascend. If its Cat is your tenth permanent, you get the city’s blessing before the copy check, so that same trigger copies.</li>
          <li>Each token doubler doubles every token created: the Cats and the copies.</li>
          <li>Copies don’t copy counters, Auras, Equipment or whether the original is tapped.</li>
        </ul>
      </details>
    </div>
  );
}
