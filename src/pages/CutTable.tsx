// Toolbox → Rounds and cut table. The math is in lib/swisscut.ts.
import { useEffect, useMemo, useState } from 'react';
import { Link } from '../router';
import { cutTable, recommendedRounds, ROUND_BANDS } from '../lib/swisscut';

const CUTS = [4, 8, 16, 32, 64];
const num = (s: string) => +s.replace(/\D/g, '') || 0;
const record = (w: number, l: number, d: number) => `${w}-${l}${d ? `-${d}` : ''}`;
const players = (x: number) => x >= 10 ? Math.round(x).toLocaleString() : x >= 1 ? x.toFixed(1).replace(/\.0$/, '') : x > 0 ? x.toFixed(2) : '0';

export function CutTablePage() {
  const [n, setN] = useState(64);
  const [rounds, setRounds] = useState<number | ''>('');
  const [cut, setCut] = useState(8);
  const [ids, setIds] = useState(true);
  useEffect(() => { document.title = 'Rounds and cut table · the75'; }, []);
  const R = rounds === '' ? recommendedRounds(n) : rounds;
  const rows = useMemo(() => cutTable(n, R, cut, ids), [n, R, cut, ids]);
  const lastIn = rows.filter(r => r.status === 'in').at(-1);
  const bubble = rows.find(r => r.status === 'bubble');

  return (
    <div className="wrap page t8 tl">
      <div className="page-head"><h1>Rounds and cut table</h1></div>
      <p className="muted t8-lede">How many Swiss rounds an event runs, and which records make the top cut. For live standings on the day, use the <Link to="/tools/top8">Top 8 draw calculator</Link>.</p>

      <section className="t8-card">
        <h2>Event</h2>
        <div className="t8-fields">
          <label className="field"><span>Players</span><input inputMode="numeric" value={n || ''} onChange={e => setN(Math.min(5000, num(e.target.value)))} /></label>
          <label className="field"><span>Swiss rounds</span><input inputMode="numeric" value={rounds} placeholder={String(recommendedRounds(n))} onChange={e => setRounds(e.target.value === '' ? '' : Math.min(18, num(e.target.value)))} /></label>
          <label className="field"><span>Top cut</span><select value={cut} onChange={e => setCut(+e.target.value)}>{CUTS.map(c => <option key={c} value={c}>Top {c}</option>)}</select></label>
        </div>
        <label className="mana-check"><input type="checkbox" checked={ids} onChange={e => setIds(e.target.checked)} /> Players at the top draw in the last round when that’s safe</label>
        {rounds === '' && n >= 2 && <p className="muted t8-small">{R} rounds is the Magic Tournament Rules’ recommendation for {n} players. Type a number if your event runs a different count.</p>}
      </section>

      {n >= 2 && (
        <section className="t8-card t8-verdict" aria-live="polite">
          <h2>{lastIn ? `${record(lastIn.wins, lastIn.losses, lastIn.draws)} or better is in` : `No record is a lock`}{bubble ? `; ${record(bubble.wins, bubble.losses, bubble.draws)} is on the bubble` : ''}</h2>
          <div className="t8-table-wrap">
            <table className="t8-table tl-table">
              <thead><tr><th scope="col">Record</th><th scope="col">Pts</th><th scope="col">Players</th><th scope="col">Ahead</th><th scope="col">Top {cut}?</th></tr></thead>
              <tbody>{rows.filter(r => r.players >= 0.005).map(r => (
                <tr key={`${r.wins}-${r.losses}-${r.draws}`} className={`tl-${r.status}`}>
                  <td>{record(r.wins, r.losses, r.draws)}</td><td className="num">{r.points}</td><td>{players(r.players)}</td><td>{players(r.above)}</td>
                  <td>{r.status === 'in' ? 'Yes' : r.status === 'out' ? 'No' : `~${Math.round(r.chance * 100)}% (breakers)`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted t8-small">Expected counts, assuming every match is 50-50 and nobody draws by accident. Real events move by a player or two.</p>
        </section>
      )}

      <section className="t8-card">
        <h2>Recommended Swiss rounds</h2>
        <div className="t8-table-wrap">
          <table className="t8-table tl-table">
            <thead><tr><th scope="col">Players</th><th scope="col">Rounds</th><th scope="col">Top 8 records</th></tr></thead>
            <tbody>{ROUND_BANDS.filter(b => b.from >= 9).map(b => {
              const size = b.to ?? 800;
              const rs = cutTable(size, b.rounds, 8, true);
              const ok = rs.filter(r => r.status === 'in').at(-1);
              const bub = rs.find(r => r.status === 'bubble');
              return <tr key={b.from}><td>{b.to ? `${b.from}–${b.to}` : `${b.from}+`}</td><td className="num">{b.rounds}</td><td className="wrap">{ok ? `${record(ok.wins, ok.losses, ok.draws)} or better` : '—'}{bub ? `, some ${record(bub.wins, bub.losses, bub.draws)}` : ''}</td></tr>;
            })}</tbody>
          </table>
        </div>
        <p className="muted t8-small">Rounds from the Magic Tournament Rules, Appendix E. The last column is for the largest event in each band (800 players for the last row), with safe last-round draws.</p>
      </section>
    </div>
  );
}
