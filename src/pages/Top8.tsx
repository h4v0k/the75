// Toolbox → Top 8 draw calculator. Paste or upload standings (MTG Companion screenshots), pick yourself, and see
// whether an intentional draw locks the cut. The math is in lib/top8.ts; screenshots are read in lib/ocr.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Spinner } from '../components/ui';
import { toast } from '../state';
import { analyze, parseStandings, recommendedRounds, type Player, type Result } from '../lib/top8';
import { ocrAvailable, readScreenshot } from '../lib/ocr';
import { t, tn } from '../lib/i18n';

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
  useEffect(() => { document.title = t('Top 8 draw calculator') + ' · the75'; ocrAvailable().then(setCanOcr); }, []);

  /** Merge new rows (by rank) into the table and pick "me" from the highlighted row or the remembered name. */
  const merge = (rows: Player[], rd: number | null, meHint: string | null) => {
    if (!rows.length) { toast(t('No standings rows found. Try a clearer screenshot or paste the text.'), 'bad'); return; }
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
    toast(tn(rows.length, 'Read {n} player', 'Read {n} players'), 'ok');
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const [k, f] of [...files].entries()) {
      setBusy(files.length > 1 ? t('Reading screenshot {k} of {total}…', { k: k + 1, total: files.length }) : t('Reading screenshot…'));
      try {
        const { text, meLine } = await readScreenshot(f, p => setBusy(files.length > 1 ? t('Reading screenshot {k} of {total}… {pct}%', { k: k + 1, total: files.length, pct: Math.round(p * 100) }) : t('Reading screenshot… {pct}%', { pct: Math.round(p * 100) })));
        const { players: rows, round: rd } = parseStandings(text);
        merge(rows, rd, meLine);
        if (!rows.length) { setPaste(text); setShowPaste(true); }
      } catch (e: any) {
        toast(e.message || t('Could not read that image'), 'bad');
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
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')) return;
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
      <div className="page-head"><h1>{t('Top 8 draw calculator')}</h1></div>
      <p className="muted t8-lede">{t('Add the standings after the last round, pick yourself, and see if an intentional draw gets you into the top cut.')}</p>

      <section className="t8-card">
        <h2>{t('1. Standings')}</h2>
        <div className="t8-add">
          <button className="btn primary big" disabled={!!busy || canOcr === false} onClick={() => file.current?.click()}><Icon name="image" />{players.length ? t('Add more screenshots') : t('Add screenshots')}</button>
          <button className="btn big" onClick={() => setShowPaste(s => !s)}><Icon name="copy" />{t('Paste text')}</button>
          {players.length > 0 && <button className="btn ghost big" onClick={clear}><Icon name="trash" />{t('Clear')}</button>}
          <input ref={file} type="file" accept="image/*" multiple hidden onChange={e => onFiles(e.target.files)} />
        </div>
        {busy && <Spinner label={busy} />}
        {canOcr === false && <p className="t8-note"><Icon name="info" /><span>{t("Screenshot reading isn't available right now. On iPhone, open the screenshot, press and hold the text, tap")} <b>{t('Select All')}</b> {t('then')} <b>{t('Copy')}</b>{t(', and paste it below.')}</span></p>}
        <p className="muted t8-small">{t("Companion standings screenshots work best. Scroll and add more so everyone within reach of you is included. Your highlighted row is picked as you; tap a row's circle to change it. Screenshots are read on your device and never uploaded.")}</p>
        {showPaste && (
          <div className="t8-paste">
            <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={6} placeholder={'1 Milliel Daniard 12 4-0-0 45.8% 80\n2 Carson Wolf 10 3-0-1 70.8% 75\n…'} aria-label={t('Standings text')} />
            <div className="row-end"><button className="btn primary" disabled={!paste.trim()} onClick={() => { const r = parseStandings(paste); merge(r.players, r.round, null); if (r.players.length) { setShowPaste(false); setPaste(''); } }}>{t('Read text')}</button></div>
          </div>
        )}
        {players.length > 0 && (
          <div className="t8-table-wrap">
            <table className="t8-table">
              <thead><tr><th scope="col" aria-label={t('You')} /><th scope="col">#</th><th scope="col">{t('Name')}</th><th scope="col">{t('Pts')}</th><th scope="col">OMW%</th><th scope="col">GW%</th><th scope="col" aria-label={t('Remove')} /></tr></thead>
              <tbody>
                {players.map((p, i) => (
                  <tr key={i} className={i === me ? 'me' : ''}>
                    <td><input type="radio" name="t8-me" checked={i === me} onChange={() => pickMe(i)} aria-label={t("I'm {name}", { name: p.name || t('this player') })} /></td>
                    <td className="num">{p.rank}</td>
                    <td><input className="t8-name" value={p.name} onChange={e => edit(i, { name: e.target.value })} aria-label={t('Name')} /></td>
                    <td><input className="t8-n" inputMode="numeric" value={p.points} onChange={e => { const v = +e.target.value.replace(/\D/g, '') || 0; edit(i, { points: v }); }} aria-label={t('Points')} /></td>
                    <td><input className="t8-n" inputMode="decimal" defaultValue={(p.omw * 100).toFixed(1)} key={`o${p.rank}-${p.omw}`} onBlur={e => { const v = parseFloat(e.target.value); if (v >= 0 && v <= 100) edit(i, { omw: v / 100 }); }} aria-label={t('OMW percent')} /></td>
                    <td><input className="t8-n" inputMode="decimal" defaultValue={Math.round(p.gw * 100)} key={`g${p.rank}-${p.gw}`} onBlur={e => { const v = parseFloat(e.target.value); if (v >= 0 && v <= 100) edit(i, { gw: v / 100 }); }} aria-label={t('GW percent')} /></td>
                    <td><button className="icon-btn" onClick={() => remove(i)} aria-label={t('Remove {name}', { name: p.name })}><Icon name="x" size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn small" onClick={addRow}><Icon name="plus" />{t('Add a player')}</button>
          </div>
        )}
      </section>

      {players.length > 0 && (
        <section className="t8-card">
          <h2>{t('2. Event')}</h2>
          <div className="t8-fields">
            <label className="field"><span>{t('Players in event')}</span><input inputMode="numeric" value={total} placeholder={String(players.length)} onChange={e => setTotal(e.target.value === '' ? '' : +e.target.value.replace(/\D/g, ''))} /></label>
            <label className="field"><span>{t('Rounds played')}</span><input inputMode="numeric" value={round} placeholder={String(roundsPlayed || '')} onChange={e => setRound(e.target.value === '' ? '' : +e.target.value.replace(/\D/g, ''))} /></label>
            <label className="field"><span>{t('Swiss rounds')}</span><input inputMode="numeric" value={swiss} placeholder={String(swissRounds)} onChange={e => setSwiss(e.target.value === '' ? '' : +e.target.value.replace(/\D/g, ''))} /></label>
            <label className="field"><span>{t('Top cut')}</span><select value={cut} onChange={e => setCut(+e.target.value)}>{[4, 8, 16, 32, 64].map(n => <option key={n} value={n}>{t('Top {cut}', { cut: n })}</option>)}</select></label>
          </div>
          <div className="t8-fields">
            <label className="field"><span>{t('Your opponent this round')}</span>
              <select value={opp} onChange={e => setOpp(+e.target.value)}>
                <option value={-1}>{t('Not paired yet')}</option>
                {players.map((p, i) => i !== me && <option key={i} value={i}>{p.rank}. {p.name} ({p.points})</option>)}
              </select>
            </label>
            <label className="field t8-slider"><span>{t('Your chance to win if you play: {pct}%', { pct: winRate })}</span><input type="range" min={20} max={80} step={5} value={winRate} onChange={e => setWinRate(+e.target.value)} /></label>
          </div>
          <p className="muted t8-small">{swissRounds - roundsPlayed === 1 ? t('Next is round {round} of {total} (the last Swiss round).', { round: roundsPlayed + 1, total: swissRounds }) : t('Next is round {round} of {total}.', { round: roundsPlayed + 1, total: swissRounds })}{swiss === '' ? ' ' + t("Swiss rounds default to Wizards' recommendation for {players} players; change it if your event runs a different number.", { players: totalPlayers }) : ''}</p>
        </section>
      )}

      {players.length > 0 && me < 0 && <p className="t8-note"><Icon name="user" /><span>{t('Pick yourself in the table (the circle on your row).')}</span></p>}
      {result && <Verdict r={result} me={players[me]} cut={cut} winRate={winRate} />}

      <details className="t8-card t8-how">
        <summary>{t('How this works')}</summary>
        <ul>
          <li>{t('Wins are worth 3 points, draws 1. If you draw out, you finish on your points plus one per round left.')}</li>
          <li><b>{t('Locked')}</b> {t("means fewer than {cut} other players can finish level with or above you, even if every one of them wins out and you lose every tiebreaker. In the final round it also accounts for Swiss pairings: two contenders paired together can't both win.", { cut })}</li>
          <li>{t("When it isn't locked, it plays out the rest of the event thousands of times with Swiss pairings and ranks by points, then OMW%, then GW% (the Magic Tournament Rules order).")}</li>
          <li>{t("Standings don't show who played whom, so how the last round moves everyone's OMW% is estimated. Bubble answers are odds, not promises.")}</li>
        </ul>
      </details>
    </div>
  );
}

function Verdict({ r, me, cut, winRate }: { r: Result; me: Player; cut: number; winRate: number }) {
  const draw = r.remaining > 1 ? t('Drawing out ({n} rounds)', { n: r.remaining }) : t('A draw');
  const head = r.remaining === 0 ? (r.id ? t("You're in the top {cut}", { cut }) : t('You missed the top {cut}', { cut }))
    : r.verdict === 'locked' ? t('{draw} is safe', { draw }) : r.verdict === 'safe' ? t('{draw} is almost certainly safe', { draw })
      : r.verdict === 'likely' ? t('{draw} is probably safe', { draw }) : r.verdict === 'risky' ? t('{draw} is risky', { draw }) : t("{draw} won't get you in", { draw });
  const sub = r.remaining === 0 ? '' : r.verdict === 'locked'
    ? r.lockedByPoints
      ? tn(r.threats.length, "On {points} points, at most {n} other player can finish level with or above you. You're in even if you lose every tiebreaker.", "On {points} points, at most {n} other players can finish level with or above you. You're in even if you lose every tiebreaker.", { points: r.myIdPoints })
      : t('Some players could reach {points}, but Swiss pairs them against each other, so no more than {max} can get there.', { points: r.myIdPoints, max: cut - 1 })
    : t('{pct} to make top {cut} on {points} points. It comes down to tiebreakers.', { pct: fmtPct(r.id), cut, points: r.myIdPoints });
  return (
    <section className={`t8-card t8-verdict v-${r.verdict}`} aria-live="polite">
      <div className="t8-verdict-head"><Icon name={r.verdict === 'locked' || r.verdict === 'safe' ? 'check' : r.verdict === 'out' ? 'x' : 'warn'} size={26} /><div><h2>{head}</h2>{sub && <p>{sub}</p>}</div></div>
      {r.inWithLoss && r.remaining > 0 && <p className="t8-note ok"><Icon name="check" /><span>{t("You're in even if you lose out. Play or draw for seeding.")}</span></p>}
      {r.remaining > 0 && (
        <div className="t8-odds">
          <div><span>{r.remaining > 1 ? t('Draw out') : t('Draw')}</span><b>{fmtPct(r.id)}</b></div>
          <div><span>{t('Play ({pct}%)', { pct: winRate })}</span><b>{fmtPct(r.play)}</b></div>
          <div><span>{t('If you win')}</span><b>{fmtPct(r.win)}</b></div>
          <div><span>{t('If you lose')}</span><b>{fmtPct(r.loss)}</b></div>
        </div>
      )}
      {r.remaining > 0 && r.threats.length > 0 && (
        <div className="t8-threats">
          <h3>{t('Can still reach {points}+ points ({n})', { points: r.myIdPoints, n: r.threats.length })}</h3>
          <ul>{r.threats.map((th, i) => <li key={i}><span>{th.name}</span><span className="muted">{t('{points} → up to {max}', { points: th.points, max: th.max })}</span></li>)}</ul>
        </div>
      )}
      {r.likelyOpponents.length > 0 && r.verdict !== 'locked' && (
        <p className="muted t8-small">{t('Likely opponents: {list}. Pick yours above once pairings are up for a sharper answer.', { list: r.likelyOpponents.map(o => `${o.name} (${fmtPct(o.share)})`).join(', ') })}</p>
      )}
      {r.notes.map((n, i) => <p key={i} className={`t8-note ${r.missing && i === 0 ? 'warn' : ''}`}><Icon name="info" /><span>{n}</span></p>)}
      <p className="muted t8-small">{t('You: {name}, {points} points ({record}).', { name: me.name, points: me.points, record: `${me.w}-${me.l}-${me.d}` })}</p>
    </section>
  );
}
