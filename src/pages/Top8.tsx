// Toolbox → Top 8 draw calculator. Paste or upload standings (MTG Companion screenshots), pick yourself, and see
// whether an intentional draw locks the cut. The math is in lib/top8.ts; screenshots are read in lib/ocr.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Spinner } from '../components/ui';
import { toast } from '../state';
import { analyze, parseStandings, recommendedRounds, type Player, type Result } from '../lib/top8';
import { ocrAvailable, readScreenshot } from '../lib/ocr';

const ME_KEY = 'the75.top8.me';
const fmtPct = (x: number) => x >= 0.995 && x < 1 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const store = { get: (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

export function Top8Page() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [me, setMe] = useState<number>(-1);
  const [round, setRound] = useState<number | ''>('');
  const [total, setTotal] = useState<number | ''>('');
  const [swiss, setSwiss] = useState<number | ''>('');
  const [cut, setCut] = useState(8);
  const [opp, setOpp] = useState<number | -1>(-1);
  const [winRate, setWinRate] = useState(50);
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [canOcr, setCanOcr] = useState<boolean | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { document.title = 'Top 8 draw calculator · the75'; ocrAvailable().then(setCanOcr); }, []);

  /** Merge new rows (by rank) into the table and pick "me" from the highlighted row or the remembered name. */
  const merge = (rows: Player[], rd: number | null, meHint: string | null) => {
    if (!rows.length) { toast('No standings rows found. Try a clearer screenshot or paste the text.', 'bad'); return; }
    setPlayers(prev => {
      const by = new Map(prev.map(p => [p.rank, p]));
      for (const r of rows) by.set(r.rank, r);
      const next = [...by.values()].sort((a, b) => a.rank - b.rank);
      const hint = meHint ? parseStandings(meHint).players[0] : null;
      const saved = norm(store.get(ME_KEY));
      let i = hint ? next.findIndex(p => p.rank === hint.rank) : -1;
      if (i < 0 && saved) i = next.findIndex(p => norm(p.name).startsWith(saved.slice(0, 8)) || saved.startsWith(norm(p.name).slice(0, 8)));
      setMe(m => i >= 0 ? i : (m >= 0 && m < next.length ? m : -1));
      return next;
    });
    if (rd) setRound(rd);
    toast(`Read ${rows.length} player${rows.length === 1 ? '' : 's'}`, 'ok');
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const [k, f] of [...files].entries()) {
      setBusy(files.length > 1 ? `Reading screenshot ${k + 1} of ${files.length}…` : 'Reading screenshot…');
      try {
        const { text, meLine } = await readScreenshot(f, p => setBusy(`Reading screenshot${files.length > 1 ? ` ${k + 1} of ${files.length}` : ''}… ${Math.round(p * 100)}%`));
        const { players: rows, round: rd } = parseStandings(text);
        merge(rows, rd, meLine);
        if (!rows.length) { setPaste(text); setShowPaste(true); }
      } catch (e: any) {
        toast(e.message || 'Could not read that image', 'bad');
        setShowPaste(true);
        break;
      }
    }
    setBusy(null);
    if (file.current) file.current.value = '';
  };

  // Paste an image straight from the clipboard (desktop) or text (any device).
  useEffect(() => {
    const on = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
      const imgs = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
      if (imgs.length) { e.preventDefault(); const dt = new DataTransfer(); imgs.forEach(f => dt.items.add(f)); onFiles(dt.files); }
    };
    document.addEventListener('paste', on);
    return () => document.removeEventListener('paste', on);
  });

  const roundsPlayed = round === '' ? Math.max(0, ...players.map(p => p.w + p.l + p.d)) : round;
  const totalPlayers = total === '' ? players.length : Math.max(total, players.length);
  // You're asking about the next round, so there is always at least one left unless you say otherwise.
  const swissRounds = swiss === '' ? Math.max(recommendedRounds(totalPlayers), roundsPlayed + 1) : swiss;

  const result: Result | null = useMemo(() => {
    if (me < 0 || !players[me] || !roundsPlayed) return null;
    return analyze({ players, me, totalPlayers, roundsPlayed, totalRounds: swissRounds, cut, opponent: opp >= 0 && opp !== me ? opp : null, winRate: winRate / 100 });
  }, [players, me, totalPlayers, roundsPlayed, swissRounds, cut, opp, winRate]);

  const edit = (i: number, patch: Partial<Player>) => setPlayers(ps => ps.map((p, j) => j === i ? { ...p, ...patch } : p));
  const remove = (i: number) => { setPlayers(ps => ps.filter((_, j) => j !== i)); setMe(m => m === i ? -1 : m > i ? m - 1 : m); setOpp(o => o === i ? -1 : o > i ? o - 1 : o); };
  const pickMe = (i: number) => { setMe(i); store.set(ME_KEY, players[i]?.name || ''); if (opp === i) setOpp(-1); };
  const addRow = () => setPlayers(ps => [...ps, { rank: (ps.at(-1)?.rank || 0) + 1, name: '', points: 0, w: 0, l: 0, d: 0, omw: 0.5, gw: 0.5 }]);
  const clear = () => { setPlayers([]); setMe(-1); setOpp(-1); setRound(''); setTotal(''); setSwiss(''); };

  return (
    <div className="wrap page t8">
      <div className="page-head"><h1>Top 8 draw calculator</h1></div>
      <p className="muted t8-lede">Add the standings after the last round, pick yourself, and see if an intentional draw gets you into the top cut.</p>

      <section className="t8-card">
        <h2>1. Standings</h2>
        <div className="t8-add">
          <button className="btn primary big" disabled={!!busy || canOcr === false} onClick={() => file.current?.click()}><Icon name="image" />{players.length ? 'Add more screenshots' : 'Add screenshots'}</button>
          <button className="btn big" onClick={() => setShowPaste(s => !s)}><Icon name="copy" />Paste text</button>
          {players.length > 0 && <button className="btn ghost big" onClick={clear}><Icon name="trash" />Clear</button>}
          <input ref={file} type="file" accept="image/*" multiple hidden onChange={e => onFiles(e.target.files)} />
        </div>
        {busy && <Spinner label={busy} />}
        {canOcr === false && <p className="t8-note"><Icon name="info" /><span>Screenshot reading isn't available right now. On iPhone, open the screenshot, press and hold the text, tap <b>Select All</b> then <b>Copy</b>, and paste it below.</span></p>}
        <p className="muted t8-small">Companion standings screenshots work best. Scroll and add more so everyone within reach of you is included. Your highlighted row is picked as you; tap a row's circle to change it. Screenshots are read on your device and never uploaded.</p>
        {showPaste && (
          <div className="t8-paste">
            <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={6} placeholder={'1 Milliel Daniard 12 4-0-0 45.8% 80\n2 Carson Wolf 10 3-0-1 70.8% 75\n…'} aria-label="Standings text" />
            <div className="row-end"><button className="btn primary" disabled={!paste.trim()} onClick={() => { const r = parseStandings(paste); merge(r.players, r.round, null); if (r.players.length) { setShowPaste(false); setPaste(''); } }}>Read text</button></div>
          </div>
        )}
        {players.length > 0 && (
          <div className="t8-table-wrap">
            <table className="t8-table">
              <thead><tr><th scope="col" aria-label="You" /><th scope="col">#</th><th scope="col">Name</th><th scope="col">Pts</th><th scope="col">OMW%</th><th scope="col">GW%</th><th scope="col" aria-label="Remove" /></tr></thead>
              <tbody>
                {players.map((p, i) => (
                  <tr key={i} className={i === me ? 'me' : ''}>
                    <td><input type="radio" name="t8-me" checked={i === me} onChange={() => pickMe(i)} aria-label={`I'm ${p.name || 'this player'}`} /></td>
                    <td className="num">{p.rank}</td>
                    <td><input className="t8-name" value={p.name} onChange={e => edit(i, { name: e.target.value })} aria-label="Name" /></td>
                    <td><input className="t8-n" inputMode="numeric" value={p.points} onChange={e => { const v = +e.target.value.replace(/\D/g, '') || 0; edit(i, { points: v }); }} aria-label="Points" /></td>
                    <td><input className="t8-n" inputMode="decimal" defaultValue={(p.omw * 100).toFixed(1)} key={`o${p.rank}-${p.omw}`} onBlur={e => { const v = parseFloat(e.target.value); if (v >= 0 && v <= 100) edit(i, { omw: v / 100 }); }} aria-label="OMW percent" /></td>
                    <td><input className="t8-n" inputMode="decimal" defaultValue={Math.round(p.gw * 100)} key={`g${p.rank}-${p.gw}`} onBlur={e => { const v = parseFloat(e.target.value); if (v >= 0 && v <= 100) edit(i, { gw: v / 100 }); }} aria-label="GW percent" /></td>
                    <td><button className="icon-btn" onClick={() => remove(i)} aria-label={`Remove ${p.name}`}><Icon name="x" size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn small" onClick={addRow}><Icon name="plus" />Add a player</button>
          </div>
        )}
      </section>

      {players.length > 0 && (
        <section className="t8-card">
          <h2>2. Event</h2>
          <div className="t8-fields">
            <label className="field"><span>Players in event</span><input inputMode="numeric" value={total} placeholder={String(players.length)} onChange={e => setTotal(e.target.value === '' ? '' : +e.target.value.replace(/\D/g, ''))} /></label>
            <label className="field"><span>Rounds played</span><input inputMode="numeric" value={round} placeholder={String(roundsPlayed || '')} onChange={e => setRound(e.target.value === '' ? '' : +e.target.value.replace(/\D/g, ''))} /></label>
            <label className="field"><span>Swiss rounds</span><input inputMode="numeric" value={swiss} placeholder={String(swissRounds)} onChange={e => setSwiss(e.target.value === '' ? '' : +e.target.value.replace(/\D/g, ''))} /></label>
            <label className="field"><span>Top cut</span><select value={cut} onChange={e => setCut(+e.target.value)}>{[4, 8, 16, 32, 64].map(n => <option key={n} value={n}>Top {n}</option>)}</select></label>
          </div>
          <div className="t8-fields">
            <label className="field"><span>Your opponent this round</span>
              <select value={opp} onChange={e => setOpp(+e.target.value)}>
                <option value={-1}>Not paired yet</option>
                {players.map((p, i) => i !== me && <option key={i} value={i}>{p.rank}. {p.name} ({p.points})</option>)}
              </select>
            </label>
            <label className="field t8-slider"><span>Your chance to win if you play: {winRate}%</span><input type="range" min={20} max={80} step={5} value={winRate} onChange={e => setWinRate(+e.target.value)} /></label>
          </div>
          <p className="muted t8-small">Next is round {roundsPlayed + 1} of {swissRounds}{swissRounds - roundsPlayed === 1 ? ' (the last Swiss round)' : ''}.{swiss === '' ? ` Swiss rounds default to Wizards' recommendation for ${totalPlayers} players; change it if your event runs a different number.` : ''}</p>
        </section>
      )}

      {players.length > 0 && me < 0 && <p className="t8-note"><Icon name="user" /><span>Pick yourself in the table (the circle on your row).</span></p>}
      {result && <Verdict r={result} me={players[me]} cut={cut} winRate={winRate} />}

      <details className="t8-card t8-how">
        <summary>How this works</summary>
        <ul>
          <li>Wins are worth 3 points, draws 1. If you draw out, you finish on your points plus one per round left.</li>
          <li><b>Locked</b> means fewer than {cut} other players can finish level with or above you, even if every one of them wins out and you lose every tiebreaker. In the final round it also accounts for Swiss pairings: two contenders paired together can't both win.</li>
          <li>When it isn't locked, it plays out the rest of the event thousands of times with Swiss pairings and ranks by points, then OMW%, then GW% (the Magic Tournament Rules order).</li>
          <li>Standings don't show who played whom, so how the last round moves everyone's OMW% is estimated. Bubble answers are odds, not promises.</li>
        </ul>
      </details>
    </div>
  );
}

function Verdict({ r, me, cut, winRate }: { r: Result; me: Player; cut: number; winRate: number }) {
  const draw = r.remaining > 1 ? `Drawing out (${r.remaining} rounds)` : 'A draw';
  const head = r.remaining === 0 ? (r.id ? `You're in the top ${cut}` : `You missed the top ${cut}`)
    : r.verdict === 'locked' ? `${draw} is safe` : r.verdict === 'safe' ? `${draw} is almost certainly safe`
      : r.verdict === 'likely' ? `${draw} is probably safe` : r.verdict === 'risky' ? `${draw} is risky` : `${draw} won't get you in`;
  const sub = r.remaining === 0 ? '' : r.verdict === 'locked'
    ? r.lockedByPoints
      ? `On ${r.myIdPoints} points, at most ${r.threats.length} other player${r.threats.length === 1 ? '' : 's'} can finish level with or above you. You're in even if you lose every tiebreaker.`
      : `Some players could reach ${r.myIdPoints}, but Swiss pairs them against each other, so no more than ${cut - 1} can get there.`
    : `${fmtPct(r.id)} to make top ${cut} on ${r.myIdPoints} points. It comes down to tiebreakers.`;
  return (
    <section className={`t8-card t8-verdict v-${r.verdict}`} aria-live="polite">
      <div className="t8-verdict-head"><Icon name={r.verdict === 'locked' || r.verdict === 'safe' ? 'check' : r.verdict === 'out' ? 'x' : 'warn'} size={26} /><div><h2>{head}</h2>{sub && <p>{sub}</p>}</div></div>
      {r.inWithLoss && r.remaining > 0 && <p className="t8-note ok"><Icon name="check" /><span>You're in even if you lose out. Play or draw for seeding.</span></p>}
      {r.remaining > 0 && (
        <div className="t8-odds">
          <div><span>{r.remaining > 1 ? 'Draw out' : 'Draw'}</span><b>{fmtPct(r.id)}</b></div>
          <div><span>Play ({winRate}%)</span><b>{fmtPct(r.play)}</b></div>
          <div><span>If you win</span><b>{fmtPct(r.win)}</b></div>
          <div><span>If you lose</span><b>{fmtPct(r.loss)}</b></div>
        </div>
      )}
      {r.remaining > 0 && r.threats.length > 0 && (
        <div className="t8-threats">
          <h3>Can still reach {r.myIdPoints}+ points ({r.threats.length})</h3>
          <ul>{r.threats.map((t, i) => <li key={i}><span>{t.name}</span><span className="muted">{t.points} → up to {t.max}</span></li>)}</ul>
        </div>
      )}
      {r.likelyOpponents.length > 0 && r.verdict !== 'locked' && (
        <p className="muted t8-small">Likely opponents: {r.likelyOpponents.map(o => `${o.name} (${fmtPct(o.share)})`).join(', ')}. Pick yours above once pairings are up for a sharper answer.</p>
      )}
      {r.notes.map((n, i) => <p key={i} className={`t8-note ${r.missing && i === 0 ? 'warn' : ''}`}><Icon name="info" /><span>{n}</span></p>)}
      <p className="muted t8-small">You: {me.name}, {me.points} points ({me.w}-{me.l}-{me.d}).</p>
    </section>
  );
}
