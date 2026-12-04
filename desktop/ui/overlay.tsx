// The overlay window: a small always-on-top panel beside the game. It shows only public information, sent by the main
// window as the game log grows.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { askForOverlayView, hideSelf, onOverlayView } from './lib/platform';
import type { OverlayView } from '../core/overlay.ts';

function Overlay() {
  const [v, setV] = useState<(OverlayView & { done?: boolean }) | null>(null);
  const [tab, setTab] = useState<'opp' | 'me'>('opp');
  useEffect(() => { const un = onOverlayView<OverlayView>(setV); askForOverlayView(); return () => { un.then(f => f()); }; }, []);
  if (!v) return <div className="ov"><p className="muted small">Waiting for an MTGO game…</p><button className="btn small" onClick={hideSelf}>Hide</button></div>;
  const left = v.unseen.filter(u => u.left > 0);
  return (
    <div className="ov">
      <header>
        <div><b>Game {v.game}</b> · {v.turn ? `Turn ${Math.ceil(v.turn / 2)}${v.active ? (v.active === 'me' ? ', yours' : ', theirs') : ''}` : 'Starting'}</div>
        <button className="btn ghost small" onClick={hideSelf} aria-label="Hide overlay">✕</button>
      </header>
      <div className="ov-opp"><span className="muted small">vs</span> <b>{v.opp}</b>{v.oppArch ? <span className="arch"> {v.oppArch}</span> : null}</div>
      {v.done && <p className="notice info">Match over.</p>}
      <div className="ov-tabs">
        <button className={tab === 'opp' ? 'on' : ''} onClick={() => setTab('opp')}>Their cards ({v.oppCards.reduce((n, c) => n + c.n, 0)})</button>
        <button className={tab === 'me' ? 'on' : ''} onClick={() => setTab('me')}>Not drawn ({v.unseenTotal})</button>
      </div>
      {tab === 'opp' ? (
        v.oppCards.length ? <ul className="ov-list">{v.oppCards.map(c => <li key={c.name}><span className="q">{c.n}</span>{c.name}</li>)}</ul> : <p className="muted small">Nothing shown yet.</p>
      ) : !v.unseen.length ? <p className="muted small">Your list isn’t known for this game. Assign one of your decks to the match, or play with MTGO’s game-status logging on.</p> : (
        <ul className="ov-list">{left.map(u => <li key={u.name}><span className="q">{u.left}</span>{u.name}<span className="pct">{v.unseenTotal ? Math.round((u.left / v.unseenTotal) * 100) : 0}%</span></li>)}</ul>
      )}
      {v.lastLines.length > 0 && <ol className="ov-log">{v.lastLines.map((l, i) => <li key={i}>{l}</li>)}</ol>}
      <p className="muted tiny">“Not drawn” is your list minus the cards you’ve shown, so it includes your hand.</p>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Overlay />);
