// Toolbox → Ocelot Pride calculator. The math is in lib/ocelot.ts.
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/ui';
import { ocelot, permanentsShort, BIG } from '../lib/ocelot';
import { t, tn } from '../lib/i18n';

const KINDS = ['Cat', 'Treasure', 'Clue', 'Food', 'Blood', 'Other'];
const KIND_LABEL: Record<string, string> = { Cat: t('Cats'), Treasure: t('Treasures'), Clue: t('Clues'), Food: t('Foods'), Blood: t('Bloods'), Other: t('Other tokens') };
const kindWord = (name: string, count: number) => {
  const one = count === 1;
  switch (name) {
    case 'Cat': return one ? t('Cat') : t('Cats');
    case 'Treasure': return one ? t('Treasure') : t('Treasures');
    case 'Clue': return one ? t('Clue') : t('Clues');
    case 'Food': return one ? t('Food') : t('Foods');
    case 'Blood': return one ? t('Blood') : t('Bloods');
    default: return one ? t('other') : t('others');
  }
};
const fmt = (n: number) => n >= BIG ? n.toExponential(2).replace('e+', ' × 10^') : n.toLocaleString();

function Stepper({ label, value, onChange, min = 0, max = 99 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  return (
    <div className="tl-stepper">
      <span>{label}</span>
      <div>
        <button type="button" className="btn small" aria-label={t('Fewer: {label}', { label })} onClick={() => onChange(Math.max(min, value - 1))}><Icon name="minus" size={14} /></button>
        <input inputMode="numeric" value={value} aria-label={label} onChange={e => onChange(Math.max(min, Math.min(max, +e.target.value.replace(/\D/g, '') || 0)))} />
        <button type="button" className="btn small" aria-label={t('More: {label}', { label })} onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" size={14} /></button>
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
  useEffect(() => { document.title = t('Ocelot Pride calculator') + ' · the75'; }, []);

  const tokenList = KINDS.map(name => ({ name, count: tokens[name] || 0 }));
  const enteredNow = tokenList.reduce((s, tk) => s + tk.count, 0);
  const r = useMemo(() => ocelot({ prides, gainedLife: gained, blessing, permanents: Math.max(perms, enteredNow), tokens: tokenList, doublers }), [prides, gained, blessing, perms, doublers, JSON.stringify(tokens)]);
  const short = permanentsShort({ permanents: Math.max(perms, enteredNow), blessing, gainedLife: gained, doublers, prides });

  return (
    <div className="wrap page t8 tl">
      <div className="page-head"><h1>{t('Ocelot Pride calculator')}</h1></div>
      <p className="muted t8-lede">{t('How many tokens your end step makes, trigger by trigger. With the city’s blessing, each Pride copies every token that entered this turn, including the ones the Pride before it made.')}</p>

      <section className="t8-card">
        <h2>{t('Your board as the end step begins')}</h2>
        <div className="tl-grid">
          <Stepper label={t('Ocelot Prides')} value={prides} onChange={setPrides} max={20} />
          <Stepper label={t('Permanents (lands and tokens too)')} value={Math.max(perms, enteredNow)} onChange={setPerms} max={999} />
          <Stepper label={t('Token doublers (Parallel Lives…)')} value={doublers} onChange={setDoublers} max={6} />
        </div>
        <label className="mana-check"><input type="checkbox" checked={gained} onChange={e => setGained(e.target.checked)} /> {t('I gained life this turn')}</label>
        <label className="mana-check"><input type="checkbox" checked={blessing} onChange={e => setBlessing(e.target.checked)} /> {t('I already have the city’s blessing')}</label>
        {!blessing && short > 0 && <p className="muted t8-small">{tn(short, 'You need {n} more permanent for the city’s blessing (the first Cat counts).', 'You need {n} more permanents for the city’s blessing (the first Cat counts).')}</p>}
        {!blessing && short === 0 && prides > 0 && <p className="muted t8-small">{gained ? t('You’ll reach ten permanents with the first Cat, so you get the city’s blessing.') : t('You’ll reach ten permanents, so you get the city’s blessing.')}</p>}
      </section>

      <section className="t8-card">
        <h2>{t('Tokens that entered this turn')}</h2>
        <p className="muted t8-small tl-top0">{t('Only ones still on the battlefield: a Treasure you already cracked isn’t copied.')}</p>
        <div className="tl-grid">
          {KINDS.map(k => <Stepper key={k} label={KIND_LABEL[k]} value={tokens[k] || 0} onChange={n => setTokens(tk => ({ ...tk, [k]: n }))} max={999} />)}
        </div>
      </section>

      <section className="t8-card t8-verdict" aria-live="polite">
        {!gained || prides === 0
          ? <div className="t8-verdict-head"><Icon name="info" size={26} /><div><h2>{t('No triggers')}</h2><p>{prides === 0 ? t('Add an Ocelot Pride.') : t('Ocelot Pride only triggers if you gained life this turn.')}</p></div></div>
          : <>
            <div className="t8-verdict-head"><Icon name="check" size={26} /><div><h2>{tn(r.made, '{n} new token', '{n} new tokens', { n: fmt(r.made) })}</h2><p>{r.blessing ? t('{n} permanents after your end step, with the city’s blessing.', { n: fmt(r.permanents) }) : t('{n} permanents after your end step.', { n: fmt(r.permanents) })}</p></div></div>
            <div className="t8-table-wrap">
              <table className="t8-table tl-table">
                <thead><tr><th scope="col">#</th><th scope="col">{t('Cats')}</th><th scope="col">{t('Copies')}</th><th scope="col">{t('Made')}</th><th scope="col">{t('Total this turn')}</th></tr></thead>
                <tbody>{r.steps.map(s => (
                  <tr key={s.trigger}><td className="num">{s.trigger}</td><td>{fmt(s.cats)}</td><td>{s.copied ? (s.gotBlessing ? t('Yes, blessing now') : t('Yes')) : t('No')}</td><td>{fmt(s.madeThisStep)}</td><td>{fmt(s.enteredThisTurn)}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <h3 className="tl-h3">{t('Tokens that entered this turn, by kind')}</h3>
            <ul className="tl-chips">{r.tokens.map(tk => <li key={tk.name}><b>{fmt(tk.count)}</b> {kindWord(tk.name, tk.count)}</li>)}</ul>
            {r.capped && <p className="t8-note warn"><Icon name="warn" /><span>{t('That’s more tokens than anyone can track at a table. Consider shortcutting: announce the number and move on.')}</span></p>}
          </>}
      </section>

      <details className="t8-card t8-how">
        <summary>{t('How this works')}</summary>
        <ul>
          <li>{t('Each Pride triggers at the beginning of your end step if you gained life this turn. The triggers resolve one at a time.')}</li>
          <li>{t('Each trigger makes a 1/1 Cat. Then, if you have the city’s blessing, it copies every token you control that entered this turn, so each trigger doubles that number after adding its Cat.')}</li>
          <li>{t('Ocelot Pride has ascend. If its Cat is your tenth permanent, you get the city’s blessing before the copy check, so that same trigger copies.')}</li>
          <li>{t('Each token doubler doubles every token created: the Cats and the copies.')}</li>
          <li>{t('Copies don’t copy counters, Auras, Equipment or whether the original is tapped.')}</li>
        </ul>
      </details>
    </div>
  );
}
