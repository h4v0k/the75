// Toolbox → Life counter: life, poison and energy for both players, a storm count for the turn, and a history.
// Kept in this browser only (localStorage), so a refresh or a phone lock doesn't lose the game.
import { useEffect, useState } from 'react';
import { Icon } from '../components/ui';
import { t, tn } from '../lib/i18n';

type Side = { name: string; life: number; poison: number; energy: number };
type Game = { start: number; turn: number; storm: number; p: [Side, Side]; log: { t: number; text: string; key?: string; d?: number; at?: number }[] };
const KEY = 't75:life';
const fresh = (start = 20, names: [string, string] = [t('Opponent'), t('You')]): Game => ({ start, turn: 1, storm: 0, p: [{ name: names[0], life: start, poison: 0, energy: 0 }, { name: names[1], life: start, poison: 0, energy: 0 }], log: [] });
const load = (): Game => { try { const g = JSON.parse(localStorage.getItem(KEY) || ''); if (g?.p?.length === 2) return g; } catch {} return fresh(); };
const save = (g: Game) => { try { localStorage.setItem(KEY, JSON.stringify(g)); } catch { /* private mode */ } };

function Counter({ label, value, onAdd, small = false, warn = false }: { label: string; value: number; onAdd: (d: number) => void; small?: boolean; warn?: boolean }) {
  return (
    <div className={`lc-counter ${small ? 'small' : ''} ${warn ? 'warn' : ''}`}>
      <button type="button" className="lc-tap minus" aria-label={t('{label} minus 1', { label })} onClick={() => onAdd(-1)}><Icon name="minus" size={small ? 16 : 22} /></button>
      <div className="lc-value"><span className="lc-label">{label}</span><b aria-live="polite">{value}</b>
        {!small && <div className="lc-five"><button type="button" className="btn small ghost" onClick={() => onAdd(-5)}>−5</button><button type="button" className="btn small ghost" onClick={() => onAdd(5)}>+5</button></div>}
      </div>
      <button type="button" className="lc-tap plus" aria-label={t('{label} plus 1', { label })} onClick={() => onAdd(1)}><Icon name="plus" size={small ? 16 : 22} /></button>
    </div>
  );
}

export function LifeCounterPage() {
  const [g, setG] = useState<Game>(load);
  const [undo, setUndo] = useState<Game[]>([]);
  const [flip, setFlip] = useState(() => { try { return localStorage.getItem('t75:life.flip') !== '0'; } catch { return true; } });
  const [showLog, setShowLog] = useState(false);
  useEffect(() => { document.title = t('Life counter') + ' · the75'; }, []);
  useEffect(() => { save(g); }, [g]);
  // Keep the screen on while the counter is open, where the browser allows it.
  useEffect(() => {
    let lock: any = null;
    const get = () => (navigator as any).wakeLock?.request('screen').then((l: any) => { lock = l; }).catch(() => {});
    get();
    const vis = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release?.().catch?.(() => {}); };
  }, []);

  const change = (fn: (g: Game) => Game) => { setUndo(u => [...u.slice(-49), g]); setG(fn); };
  // Quick taps on the same counter become one history line ("You: life −3").
  const logLine = (key: string, who: string, what: string, d: number, next: Game): Game => {
    const log = [...next.log];
    const last = log.at(-1);
    const now = Date.now();
    const sum = last && last.key === key && now - (last.at || 0) < 1500 ? (last.d || 0) + d : null;
    const entry = (n: number) => ({ t: next.turn, text: t('{who}: {what} {change}', { who, what, change: `${n > 0 ? '+' : '−'}${Math.abs(n)}` }), key, d: n, at: now });
    if (sum !== null) log[log.length - 1] = entry(sum); else log.push(entry(d));
    return { ...next, log: log.slice(-200) };
  };
  const add = (i: 0 | 1, field: 'life' | 'poison' | 'energy', d: number) => change(cur => {
    const p = [...cur.p] as [Side, Side];
    const v = Math.max(field === 'life' ? -999 : 0, Math.min(field === 'poison' ? 99 : 9999, p[i][field] + d));
    if (v === p[i][field]) return cur;
    p[i] = { ...p[i], [field]: v };
    return logLine(`${i}${field}`, p[i].name, field === 'life' ? t('life') : field === 'poison' ? t('poison') : t('energy'), v - cur.p[i][field], { ...cur, p });
  });
  const storm = (d: number) => change(cur => ({ ...cur, storm: Math.max(0, cur.storm + d) }));
  const nextTurn = () => change(cur => ({ ...cur, turn: cur.turn + 1, storm: 0, log: [...cur.log, { t: cur.turn + 1, text: t('Turn {n}', { n: cur.turn + 1 }) }].slice(-200) }));
  const reset = (start = g.start) => change(cur => fresh(start, [cur.p[0].name, cur.p[1].name]));
  const rename = (i: 0 | 1) => { const n = prompt(t('Name'), g.p[i].name)?.trim(); if (n) change(cur => { const p = [...cur.p] as [Side, Side]; p[i] = { ...p[i], name: n.slice(0, 24) }; return { ...cur, p }; }); };
  const doUndo = () => { const prev = undo.at(-1); if (prev) { setG(prev); setUndo(u => u.slice(0, -1)); } };
  const toggleFlip = () => { setFlip(f => { try { localStorage.setItem('t75:life.flip', f ? '0' : '1'); } catch {} return !f; }); };

  const panel = (i: 0 | 1) => {
    const s = g.p[i];
    const dead = s.life <= 0 || s.poison >= 10;
    return (
      <section className={`lc-player ${i === 0 && flip ? 'flipped' : ''} ${dead ? 'dead' : ''}`} aria-label={s.name}>
        <button type="button" className="lc-name link-btn" onClick={() => rename(i)}>{s.name}</button>
        <Counter label={t('Life')} value={s.life} onAdd={d => add(i, 'life', d)} warn={s.life <= 0} />
        <div className="lc-small-row">
          <Counter small label={t('Poison')} value={s.poison} onAdd={d => add(i, 'poison', d)} warn={s.poison >= 10} />
          <Counter small label={t('Energy')} value={s.energy} onAdd={d => add(i, 'energy', d)} />
        </div>
        {dead && <p className="lc-dead">{s.poison >= 10 ? t('10 poison counters') : t('Life at 0 or less')}</p>}
      </section>
    );
  };

  return (
    <div className="wrap page lc">
      <h1 className="sr-only">{t('Life counter')}</h1>
      {panel(0)}
      <section className="lc-mid" aria-label={t('Turn')}>
        <div className="lc-turn">
          <span className="muted">{t('Turn')}</span><b>{g.turn}</b>
          <button type="button" className="btn small" onClick={nextTurn}>{t('Next turn')}</button>
        </div>
        <div className="lc-storm">
          <span className="muted">{t('Storm')}</span>
          <button type="button" className="btn small" aria-label={t('Storm minus 1')} onClick={() => storm(-1)}><Icon name="minus" size={14} /></button>
          <b aria-live="polite">{g.storm}</b>
          <button type="button" className="btn small primary" aria-label={t('Cast a spell: storm plus 1')} onClick={() => storm(1)}><Icon name="plus" size={14} /></button>
          <span className="muted lc-hint">{g.storm > 0 ? tn(g.storm, 'A storm spell now makes {n} copy', 'A storm spell now makes {n} copies') : t('Tap + for each spell cast this turn')}</span>
        </div>
        <div className="lc-tools">
          <button type="button" className="btn small" disabled={!undo.length} onClick={doUndo}><Icon name="back" size={14} />{t('Undo')}</button>
          <button type="button" className="btn small" onClick={() => setShowLog(s => !s)}><Icon name="list" size={14} />{t('History')}</button>
          <button type="button" className="btn small" onClick={toggleFlip} title={t('Turn the top player upside down for playing face to face')}><Icon name="refresh" size={14} />{flip ? t('Unflip') : t('Flip')}</button>
          <select className="btn small" aria-label={t('Starting life')} value={g.start} onChange={e => reset(+e.target.value)}>{[20, 25, 30, 40].map(n => <option key={n} value={n}>{t('{n} life', { n })}</option>)}</select>
          <button type="button" className="btn small" onClick={() => { if (confirm(t('Start a new game?'))) reset(); }}><Icon name="refresh" size={14} />{t('New game')}</button>
        </div>
        {showLog && (
          <ol className="lc-log">
            {g.log.length ? [...g.log].reverse().map((l, k) => <li key={k}><span className="muted">{t('T{n}', { n: l.t })}</span> {l.text}</li>) : <li className="muted">{t('Nothing yet.')}</li>}
          </ol>
        )}
      </section>
      {panel(1)}
    </div>
  );
}
