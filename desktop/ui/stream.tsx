// The stream overlay: a lower-third for OBS (Window Capture → "the75 stream overlay"). It shows the event, round,
// the game score of the match in progress and the record in the event. Drag it anywhere; hover for options, which
// never show on stream unless the mouse is over it.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { askForStreamView, hideSelf, onStreamView, startDrag } from './lib/platform';
import type { StreamView } from '../core/stream.ts';

type Prefs = { bg: 'card' | 'clear' | 'green'; layout: 'bar' | 'stack'; decks: boolean; opp: boolean };
const DEFAULTS: Prefs = { bg: 'card', layout: 'bar', decks: true, opp: false };
const load = (): Prefs => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('t75:stream') || '{}') }; } catch { return DEFAULTS; } };
const FORMAT: Record<string, string> = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern', limited: 'Limited' };
const rec = (r: { w: number; l: number; d?: number }) => `${r.w}–${r.l}${r.d ? `–${r.d}` : ''}`;

function Stream() {
  const [v, setV] = useState<StreamView | null>(null);
  const [p, setP] = useState<Prefs>(load);
  useEffect(() => { const un = onStreamView<StreamView>(setV); askForStreamView(); return () => { un.then(f => f()); }; }, []);
  const set = (patch: Partial<Prefs>) => { const next = { ...p, ...patch }; setP(next); try { localStorage.setItem('t75:stream', JSON.stringify(next)); } catch { /* kept for this session */ } };
  const view = v || { state: 'idle', kind: 'Today', event: '', round: null, game: null, score: null, record: { w: 0, l: 0, d: 0 } } as StreamView;
  const sub = [view.format && FORMAT[view.format], view.platform === 'arena' ? 'MTG Arena' : view.platform === 'mtgo' ? 'MTGO' : ''].filter(Boolean).join(' · ');
  const decks = p.decks && (view.myDeck || view.oppDeck) ? `${view.myDeck || 'My deck'}  vs  ${view.oppDeck || 'Unknown'}` : '';
  return (
    <div className={`st st-${p.bg} st-${p.layout} st-${view.state}`} onMouseDown={e => { if (!(e.target as HTMLElement).closest('.st-tools')) startDrag(); }}>
      <div className="st-brand" aria-label="the75"><span className="st-mark">[75]</span></div>
      <div className="st-event">
        <span className="st-kind">{view.kind}</span>
        <span className="st-sub">{sub || (view.state === 'idle' ? 'Matches today' : '')}</span>
      </div>
      {view.state !== 'idle' && view.round !== null && <div className="st-cell st-round"><span className="st-label">Round</span><span className="st-num">{view.round}</span></div>}
      {view.state === 'live' && view.score && <div className="st-cell st-score"><span className="st-label">Game {view.game}</span><span className="st-num">{rec(view.score)}</span></div>}
      {view.state === 'between' && view.score && <div className="st-cell st-score"><span className="st-label">Last match</span><span className="st-num">{rec(view.score)}</span></div>}
      <div className="st-cell st-record"><span className="st-label">{view.state === 'idle' ? 'Today' : 'Record'}</span><span className="st-num">{rec(view.record)}</span></div>
      {(decks || (p.opp && view.opp && view.state !== 'idle')) && <div className="st-line">{decks}{p.opp && view.opp && view.state !== 'idle' ? <span className="st-opp">{decks ? ' · ' : ''}vs {view.opp}</span> : null}</div>}
      <span className="st-site">the75.gg</span>
      <div className="st-tools">
        <button onClick={() => set({ bg: p.bg === 'card' ? 'clear' : p.bg === 'clear' ? 'green' : 'card' })} title="Background: card, clear, or green for a chroma key">{p.bg === 'card' ? 'Card' : p.bg === 'clear' ? 'Clear' : 'Green'}</button>
        <button onClick={() => set({ layout: p.layout === 'bar' ? 'stack' : 'bar' })}>{p.layout === 'bar' ? 'Bar' : 'Stacked'}</button>
        <button onClick={() => set({ decks: !p.decks })} className={p.decks ? 'on' : ''}>Decks</button>
        <button onClick={() => set({ opp: !p.opp })} className={p.opp ? 'on' : ''} title="Show your opponent's screen name">Opponent</button>
        <button onClick={hideSelf} aria-label="Hide">✕</button>
      </div>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Stream />);
