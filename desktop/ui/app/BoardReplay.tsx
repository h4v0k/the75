// The Arena board replay: the whole table at every step of a game, in tournament layout (MTR 4.7: lands nearest
// each player, other permanents, then creatures toward the middle; library, graveyard and exile to one side), with the
// play-by-play beside it. Steps are the play-by-play's lines; each line points at the board it left behind.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardCard, BoardSide, BoardState, GameEvent, MatchRec, PileCard } from '../../core/types.ts';
import { cardImage, idImage, isLand } from '../lib/cards';
import { CardName } from './bits';

type Props = {
  m: MatchRec; games: GameEvent[][]; boards: BoardState[][]; marks: Record<string, string>; start: number;
  onMark: (key: string, note: string | null) => void; onClose: () => void;
};

const PHASES: [string, string][] = [['Beginning', 'Beginning'], ['Main1', 'Main 1'], ['Combat', 'Combat'], ['Main2', 'Main 2'], ['Ending', 'End']];
const STEP_NAMES: Record<string, string> = { Upkeep: 'upkeep', Draw: 'draw step', BeginCombat: 'beginning of combat', DeclareAttack: 'declare attackers', DeclareBlock: 'declare blockers', FirstStrikeDamage: 'first-strike damage', CombatDamage: 'combat damage', EndCombat: 'end of combat', End: 'end step', Cleanup: 'cleanup' };
const handKey = 'replay-show-hand';

export function BoardReplay({ m, games, boards, marks, start, onMark, onClose }: Props) {
  const [g, setG] = useState(start);
  const events = games[g] || [];
  const gBoards = boards[g] || [];
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [keyOnly, setKeyOnly] = useState(false);
  const [local, setLocal] = useState(marks);
  const [pile, setPile] = useState<{ title: string; cards: PileCard[] } | null>(null);
  const [showHand, setShowHand] = useState(() => { try { return localStorage.getItem(handKey) !== '0'; } catch { return true; } });
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => { setI(0); setPlaying(false); }, [g]);

  // The board each line shows: its own, else the last one before it.
  const boardAt = useMemo(() => { let last = -1; return events.map(e => (last = e.b ?? last)); }, [events]);
  const board: BoardState | undefined = gBoards[boardAt[i]] ?? gBoards[0];
  const ev = events[i];
  const turnStarts = useMemo(() => events.map((e, k) => e.kind === 'turn' ? k : -1).filter(k => k >= 0), [events]);
  const turnOf = (k: number) => events[k]?.turn || 0;
  const key = (k: number) => `${g + 1}:${k}`;

  const go = (k: number) => setI(Math.max(0, Math.min(events.length - 1, k)));
  const nextTurn = (dir: 1 | -1) => {
    const t = turnOf(i);
    const k = dir > 0 ? turnStarts.find(s => turnOf(s) > t) : [...turnStarts].reverse().find(s => turnOf(s) < t);
    go(k ?? (dir > 0 ? events.length - 1 : 0));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? nextTurn(1) : go(i + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? nextTurn(-1) : go(i - 1); }
      else if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); }
      else if (e.key === 'Escape') { if (pile) setPile(null); else onClose(); }
    };
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (!playing) return;
    if (i >= events.length - 1) { setPlaying(false); return; }
    const t = setTimeout(() => setI(i + 1), 900); return () => clearTimeout(t);
  }, [playing, i, events.length]);
  useEffect(() => { listRef.current?.querySelector('.cur')?.scrollIntoView({ block: 'nearest' }); }, [i, g]);

  // Summary: opening hand, life by turn, land drops and mana, draws.
  const sum = useMemo(() => {
    const firstTurn = turnStarts[0] ?? 0;
    const opening = gBoards[boardAt[firstTurn]]?.me.handCards || [];
    const life: { turn: number; me: number; opp: number }[] = [];
    for (const k of turnStarts) { const b = gBoards[boardAt[k]]; if (b) life.push({ turn: events[k].turn, me: b.me.life, opp: b.opp.life }); }
    const last = gBoards[gBoards.length - 1]; if (last) life.push({ turn: (events[events.length - 1]?.turn || 0) + 1, me: last.me.life, opp: last.opp.life });
    return { opening, life };
  }, [events, gBoards, boardAt, turnStarts]);
  const upTo = events.slice(0, i + 1);
  const myTurnsSoFar = new Set(upTo.filter(e => e.kind === 'turn' && e.active === 'me').map(e => e.turn));
  const myLandTurns = new Set(upTo.filter(e => e.kind === 'play' && e.actor === 'me').map(e => e.turn));
  const manaByTurn = new Map<number, number>();
  upTo.forEach((e, k) => { const b = gBoards[boardAt[k]]; if (b && e.active === 'me') manaByTurn.set(e.turn, Math.max(manaByTurn.get(e.turn) || 0, b.me.mana)); });
  const manaTotal = [...manaByTurn.values()].reduce((a, b) => a + b, 0);
  const myDraws = upTo.filter(e => e.kind === 'draw' && e.actor === 'me' && e.cards[0]?.name);
  const drawnThisTurn = new Set(myDraws.filter(e => e.turn === turnOf(i)).map(e => e.cards[0].name));
  const drawLands = myDraws.filter(e => isLand(e.cards[0].name)).length;
  const targets = new Set(/targeting \[([^\]]+)\]/.exec(ev?.text || '')?.slice(1) || []);

  const game = m.games[g];
  const keyTurns = new Set(Object.keys(local).filter(k => k.startsWith(`${g + 1}:`)).map(k => turnOf(+k.split(':')[1])));
  const setNote = (note: string) => { const k = key(i); const next = { ...local }; if (note) next[k] = note; else delete next[k]; setLocal(next); onMark(k, note || null); };
  const lines = events.map((e, k) => ({ e, k })).filter(x => !keyOnly || local[key(x.k)] !== undefined);
  const turnLabel = ev ? (ev.turn ? `Turn ${Math.ceil(ev.turn / 2)} · ${ev.active === 'me' ? 'yours' : 'theirs'}` : 'Before the game') : '';

  return (
    <div className="br" role="dialog" aria-label={`Replay, game ${g + 1} vs ${m.opp}`}>
      <header className="br-head">
        <div className="br-title">
          <h2>Game {g + 1} vs {m.opp}</h2>
          <span className="muted">{[m.format, m.event, game?.onPlay == null ? '' : game.onPlay ? 'on the play' : 'on the draw', game?.turns ? `${game.won === true ? 'won' : game.won === false ? 'lost' : 'ended'} on turn ${game.turns}` : ''].filter(Boolean).join(' · ')}</span>
          {game?.won != null && <span className={`res ${game.won ? 'win' : 'loss'}`}>{game.won ? 'W' : 'L'}</span>}
        </div>
        <div className="br-games" role="group" aria-label="Game">
          {games.map((_, k) => boards[k]?.length ? <button key={k} className={`btn small ${k === g ? 'on' : ''}`} onClick={() => setG(k)}>Game {k + 1}{m.games[k]?.won != null ? ` · ${m.games[k].won ? 'W' : 'L'}` : ''}</button> : null)}
          <button className="btn small ghost" onClick={onClose} aria-label="Close replay">✕</button>
        </div>
      </header>

      <div className="br-tiles">
        <div className="tile"><span className="tile-label">Opening hand · kept {game?.myHand ?? sum.opening.length}</span>
          <span className="br-names">{sum.opening.length ? sum.opening.map((c, k) => <span key={k}><CardName name={c.n} />{k < sum.opening.length - 1 ? ', ' : ''}</span>) : <span className="muted">Not in the log</span>}</span>
          <span className="muted small">{game?.oppHand != null ? (game.oppHand < 7 ? `Opponent mulliganed to ${game.oppHand}` : 'Opponent kept 7') : ''}</span></div>
        <div className="tile"><span className="tile-label">Life by turn</span><LifeChart points={sum.life} at={ev?.turn || 0} />
          <span className="small"><b className="ok-text">You {board?.me.life ?? 20}</b> · <b className="bad-text">Opp {board?.opp.life ?? 20}</b> at this step</span></div>
        <div className="tile"><span className="tile-label">Lands &amp; mana</span>
          <span className="small">Land drops <b>{myLandTurns.size} of {myTurnsSoFar.size}</b> turns{myTurnsSoFar.size > myLandTurns.size ? ` · missed ${myTurnsSoFar.size - myLandTurns.size}` : ''}</span>
          <span className="small">Mana spent this turn <b>{ev?.active === 'me' ? board?.me.mana ?? 0 : 0}</b> · game <b>{manaTotal}</b></span></div>
        <div className="tile"><span className="tile-label">Draws</span>
          <span className="small">{drawnThisTurn.size ? <>This turn: {[...drawnThisTurn].map((n, k) => <span key={k}><CardName name={n} />{k < drawnThisTurn.size - 1 ? ', ' : ''}</span>)}</> : <span className="muted">Nothing drawn this turn yet</span>}</span>
          <span className="muted small">{myDraws.length} drawn · {drawLands} lands · {myDraws.length - drawLands} spells</span></div>
      </div>

      <div className="br-bar">
        <div className="br-controls">
          <button className="btn small" onClick={() => nextTurn(-1)} aria-label="Previous turn" title="Previous turn (Shift+←)">«</button>
          <button className="btn small" onClick={() => go(i - 1)} aria-label="Previous step" title="Previous step (←)">‹</button>
          <button className="btn small primary" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">{playing ? '❚❚' : '▶'}</button>
          <button className="btn small" onClick={() => go(i + 1)} aria-label="Next step" title="Next step (→)">›</button>
          <button className="btn small" onClick={() => nextTurn(1)} aria-label="Next turn" title="Next turn (Shift+→)">»</button>
          <b>{turnLabel}</b>
          <span className="br-phases">{PHASES.map(([k, label]) => <span key={k} className={board?.phase === k ? 'on' : ''}>{label}</span>)}</span>
          {board?.step && STEP_NAMES[board.step] ? <span className="muted small">{STEP_NAMES[board.step]}</span> : null}
          <span className="muted small grow-right">Step {i + 1} of {events.length} · ← → steps, Shift for turns, Space plays</span>
        </div>
        <div className="br-turns" aria-label="Turns">
          {turnStarts.map(k => { const e = events[k]; const n = Math.ceil(e.turn / 2); const cur = turnOf(i) === e.turn;
            return <button key={k} className={`${e.active === 'me' ? 'me' : 'opp'} ${cur ? 'cur' : ''} ${keyTurns.has(e.turn) ? 'key' : ''}`} onClick={() => go(k)} title={`${e.active === 'me' ? 'Your' : 'Their'} turn ${n}${keyTurns.has(e.turn) ? ' · key moment' : ''}`}>{e.active === 'me' ? 'Y' : 'O'}{n}</button>; })}
        </div>
      </div>

      <div className="br-main">
        <section className="br-board" aria-label="Board">
          {board ? <>
            <SideStrip who="Opponent" side={board.opp} extra={<span className="muted">{m.oppArch || ''}</span>} />
            <Field side={board.opp} far targets={targets} onPile={setPile} label="Opponent’s" />
            <div className="br-stack"><span className="rule" /><span className="muted">Stack</span>
              {board.stack.length ? board.stack.slice().reverse().map((s, k) => <span key={k} className={`stack-item ${s.by}`}><CardName name={s.n} />{s.ability ? ' (ability)' : ''} <span className="muted small">{s.by === 'me' ? 'you' : 'opponent'}</span></span>) : <span className="muted small">empty</span>}
              <span className="rule" /></div>
            <Field side={board.me} targets={targets} onPile={setPile} label="Your" />
            <SideStrip who="You" side={board.me} mine extra={<label className="muted small br-toggle"><input type="checkbox" checked={showHand} onChange={e => { setShowHand(e.target.checked); try { localStorage.setItem(handKey, e.target.checked ? '1' : '0'); } catch { /* not kept */ } }} /> Show my hand</label>} />
            {showHand && <div className="br-hand">{board.me.handCards.length ? board.me.handCards.map((c, k) => <Tile key={k} c={{ ...c, row: 'o' }} fresh={drawnThisTurn.has(c.n)} />) : <span className="muted small">Empty hand</span>}</div>}
          </> : <p className="muted">No board for this game.</p>}
        </section>

        <aside className="br-log" aria-label="Play-by-play">
          <div className="br-log-head"><h3>Play-by-play</h3><label className="muted small br-toggle"><input type="checkbox" checked={keyOnly} onChange={e => setKeyOnly(e.target.checked)} /> Key moments only</label></div>
          <ol ref={listRef}>
            {lines.map(({ e, k }) => (
              <li key={k} className={`${k === i ? 'cur' : ''} ${k > i ? 'later' : ''} ${e.kind}`}>
                <button className="br-line" onClick={() => go(k)}>
                  <span className="when">{e.turn ? `${e.active === 'me' ? 'Y' : 'O'}${Math.ceil(e.turn / 2)}` : '—'}</span>
                  <span>{renderLine(e)}{local[key(k)] ? <em className="muted"> — {local[key(k)]}</em> : null}</span>
                </button>
                <button className={`star ${local[key(k)] !== undefined ? 'on' : ''}`} aria-label="Mark as a key moment" title="Mark as a key moment" onClick={() => { const k2 = key(k); const next = { ...local }; if (next[k2] !== undefined) { delete next[k2]; onMark(k2, null); } else { next[k2] = ''; onMark(k2, ''); } setLocal(next); }}>★</button>
              </li>
            ))}
          </ol>
          <label className="field br-note"><span>Note on this moment (a note marks it as a key moment)</span>
            <textarea rows={3} key={key(i)} defaultValue={local[key(i)] || ''} onBlur={e => { if ((local[key(i)] || '') !== e.target.value.trim()) setNote(e.target.value.trim()); }} placeholder="What you’d do differently" /></label>
          <p className="muted small">Arena shows this computer your own hand and draws; your opponent’s hand stays hidden unless a card revealed it.</p>
        </aside>
      </div>

      {pile && <div className="br-pile" role="dialog" aria-label={pile.title}>
        <header><b>{pile.title}</b> <span className="muted">{pile.cards.length}</span><button className="btn ghost small" onClick={() => setPile(null)} aria-label="Close">✕</button></header>
        {pile.cards.length ? <div className="br-pile-cards">{pile.cards.map((c, k) => <Tile key={k} c={{ ...c, row: 'o' }} />)}</div> : <p className="muted small">Empty.</p>}
      </div>}
    </div>
  );
}

function SideStrip({ who, side, mine, extra }: { who: string; side: BoardSide; mine?: boolean; extra?: React.ReactNode }) {
  return (
    <div className="br-strip">
      <b>{who}</b>
      <span className={`life ${mine ? 'me' : 'opp'}`}>{side.life}</span><span className="muted small">life</span>
      {!mine && <span className="muted small">Hand <b>{side.hand}</b>{side.handCards.length ? <> · known: {side.handCards.map((c, k) => <span key={k}><CardName name={c.n} />{k < side.handCards.length - 1 ? ', ' : ''}</span>)}</> : null}</span>}
      {mine && <span className="muted small">Hand <b>{side.hand}</b> · drawn this turn outlined</span>}
      <span className="grow-right">{extra}</span>
    </div>
  );
}

/** One player's half: rows in tournament order, piles to the right. `far` is the opponent's half (lands at the top). */
function Field({ side, far, targets, onPile, label }: { side: BoardSide; far?: boolean; targets: Set<string>; onPile: (p: { title: string; cards: PileCard[] }) => void; label: string }) {
  const row = (r: BoardCard['row']) => side.bf.filter(c => c.row === r);
  const rows: [BoardCard['row'], string][] = far ? [['l', 'Lands'], ['o', 'Other permanents'], ['c', 'Creatures']] : [['c', 'Creatures'], ['o', 'Other permanents'], ['l', 'Lands']];
  const piles: [string, PileCard[] | number][] = [['Library', side.library], ['Graveyard', side.gy], ['Exile', side.exile]];
  return (
    <div className={`br-field ${far ? 'far' : 'near'}`}>
      <div className="br-rows">
        {rows.map(([r, name]) => { const cs = row(r); return (
          <div key={r} className={`br-row row-${r}`}>
            <span className="br-row-label">{name}</span>
            <div className="br-cards">{cs.length ? cs.map((c, k) => <Tile key={k} c={c} target={targets.has(c.n)} />) : <span className="br-empty" />}</div>
          </div>); })}
      </div>
      <div className="br-piles">
        {(far ? piles : [...piles].reverse()).map(([name, v]) => typeof v === 'number'
          ? <div key={name} className="br-pile-btn static"><span className="muted">{name}</span><b>{v}</b></div>
          : <button key={name} className="br-pile-btn" onClick={() => onPile({ title: `${label} ${name.toLowerCase()}`, cards: v })}><span className="muted">{name}</span><b>{v.length}</b></button>)}
      </div>
    </div>
  );
}

function Tile({ c, fresh, target }: { c: BoardCard; fresh?: boolean; target?: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = cardImage(c.n, 'small') || (c.id ? idImage('a', c.id) : '');
  const badge = target ? ['TARGET', 'b-target'] : c.atk ? ['ATTACKING', 'b-atk'] : c.blk ? ['BLOCKING', 'b-blk'] : c.sick ? ['NEW', 'b-new'] : c.tok ? ['TOKEN', 'b-tok'] : null;
  const state = [c.t && 'tapped', c.atk && 'attacking', c.blk && 'blocking', c.sick && 'summoning sick', c.tok && 'token', c.ctr && `${c.ctr} counter${c.ctr > 1 ? 's' : ''}`, c.dmg && `${c.dmg} damage`].filter(Boolean).join(', ');
  return (
    <CardName name={c.n}>
      <span className={`br-tile ${c.t ? 'tapped' : ''} ${fresh ? 'fresh' : ''} ${target ? 'target' : ''} ${c.tok ? 'token' : ''}`} title={state ? `${c.n} (${state})` : c.n}>
        {src && !broken ? <img src={src} alt={c.n} loading="lazy" onError={() => setBroken(true)} /> : <span className="br-tile-name">{c.n}</span>}
        {c.pt ? <span className="br-pt">{c.pt}</span> : c.loy != null ? <span className="br-pt loy">{c.loy}</span> : null}
        {c.ctr ? <span className="br-ctr">{c.ctrType === 1 ? `+${c.ctr}` : `${c.ctr}●`}</span> : null}
        {c.dmg ? <span className="br-dmg">{c.dmg} dmg</span> : null}
        {badge ? <span className={`br-badge ${badge[1]}`}>{badge[0]}</span> : null}
      </span>
    </CardName>
  );
}

function LifeChart({ points, at }: { points: { turn: number; me: number; opp: number }[]; at: number }) {
  if (points.length < 2) return <span className="muted small">Not enough turns yet</span>;
  const max = Math.max(20, ...points.flatMap(p => [p.me, p.opp])), w = 200, h = 56;
  const x = (k: number) => (k / (points.length - 1)) * w, y = (v: number) => h - 2 - (Math.max(0, v) / max) * (h - 4);
  const line = (f: (p: typeof points[number]) => number) => points.map((p, k) => `${x(k)},${y(f(p))}`).join(' ');
  const cur = Math.max(0, points.findIndex(p => p.turn > at) - 1);
  const last = points[points.length - 1];
  return (
    <svg role="img" aria-label={`Life by turn: you ${points[0].me} to ${last.me}, opponent ${points[0].opp} to ${last.opp}`} viewBox={`0 0 ${w} ${h}`} className="br-life" preserveAspectRatio="none">
      <line x1={x(cur)} x2={x(cur)} y1={0} y2={h} className="now" />
      <polyline points={line(p => p.me)} className="me" />
      <polyline points={line(p => p.opp)} className="opp" />
    </svg>
  );
}

function renderLine(e: GameEvent) {
  return e.text.split(/(\[[^\]]+\])/g).map((p, k) => /^\[.+\]$/.test(p) ? <CardName key={k} name={p.slice(1, -1)} /> : <span key={k}>{p}</span>);
}
