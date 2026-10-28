// Toolbox → Rounds and cut table. The math is in lib/swisscut.ts.
import { useEffect, useMemo, useState } from 'react';
import { Link } from '../router';
import { cutTable, recommendedRounds, ROUND_BANDS } from '../lib/swisscut';
import { t } from '../lib/i18n';

const CUTS = [4, 8, 16, 32, 64];
const num = (s: string) => +s.replace(/\D/g, '') || 0;
const record = (w: number, l: number, d: number) => `${w}-${l}${d ? `-${d}` : ''}`;
const players = (x: number) => x >= 10 ? Math.round(x).toLocaleString() : x >= 1 ? x.toFixed(1).replace(/\.0$/, '') : x > 0 ? x.toFixed(2) : '0';

export function CutTablePage() {
  const [n, setN] = useState(64);
  const [rounds, setRounds] = useState<number | ''>('');
  const [cut, setCut] = useState(8);
  const [ids, setIds] = useState(true);
  useEffect(() => { document.title = t('Rounds and cut table') + ' · the75'; }, []);
  const R = rounds === '' ? recommendedRounds(n) : rounds;
  const rows = useMemo(() => cutTable(n, R, cut, ids), [n, R, cut, ids]);
  const lastIn = rows.filter(r => r.status === 'in').at(-1);
  const bubble = rows.find(r => r.status === 'bubble');

  return (
    <div className="wrap page t8 tl">
      <div className="page-head"><h1>{t('Rounds and cut table')}</h1></div>
      <p className="muted t8-lede">{t('How many Swiss rounds an event runs, and which records make the top cut.')} {t('For live standings on the day, use the')} <Link to="/tools/top8">{t('Top 8 draw calculator')}</Link>.</p>

      <section className="t8-card">
        <h2>{t('Event')}</h2>
        <div className="t8-fields">
          <label className="field"><span>{t('Players')}</span><input inputMode="numeric" value={n || ''} onChange={e => setN(Math.min(5000, num(e.target.value)))} /></label>
          <label className="field"><span>{t('Swiss rounds')}</span><input inputMode="numeric" value={rounds} placeholder={String(recommendedRounds(n))} onChange={e => setRounds(e.target.value === '' ? '' : Math.min(18, num(e.target.value)))} /></label>
          <label className="field"><span>{t('Top cut')}</span><select value={cut} onChange={e => setCut(+e.target.value)}>{CUTS.map(c => <option key={c} value={c}>{t('Top {cut}', { cut: c })}</option>)}</select></label>
        </div>
        <label className="mana-check"><input type="checkbox" checked={ids} onChange={e => setIds(e.target.checked)} /> {t('Players at the top draw in the last round when that’s safe')}</label>
        {rounds === '' && n >= 2 && <p className="muted t8-small">{t('{rounds} rounds is the Magic Tournament Rules’ recommendation for {players} players. Type a number if your event runs a different count.', { rounds: R, players: n })}</p>}
      </section>

      {n >= 2 && (
        <section className="t8-card t8-verdict" aria-live="polite">
          <h2>{lastIn ? t('{record} or better is in', { record: record(lastIn.wins, lastIn.losses, lastIn.draws) }) : t('No record is a lock')}{bubble ? t('; {record} is on the bubble', { record: record(bubble.wins, bubble.losses, bubble.draws) }) : ''}</h2>
          <div className="t8-table-wrap">
            <table className="t8-table tl-table">
              <thead><tr><th scope="col">{t('Record')}</th><th scope="col">{t('Pts')}</th><th scope="col">{t('Players')}</th><th scope="col">{t('Ahead')}</th><th scope="col">{t('Top {cut}?', { cut })}</th></tr></thead>
              <tbody>{rows.filter(r => r.players >= 0.005).map(r => (
                <tr key={`${r.wins}-${r.losses}-${r.draws}`} className={`tl-${r.status}`}>
                  <td>{record(r.wins, r.losses, r.draws)}</td><td className="num">{r.points}</td><td>{players(r.players)}</td><td>{players(r.above)}</td>
                  <td>{r.status === 'in' ? t('Yes') : r.status === 'out' ? t('No') : t('~{pct}% (breakers)', { pct: Math.round(r.chance * 100) })}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted t8-small">{t('Expected counts, assuming every match is 50-50 and nobody draws by accident. Real events move by a player or two.')}</p>
        </section>
      )}

      <section className="t8-card">
        <h2>{t('Recommended Swiss rounds')}</h2>
        <div className="t8-table-wrap">
          <table className="t8-table tl-table">
            <thead><tr><th scope="col">{t('Players')}</th><th scope="col">{t('Rounds')}</th><th scope="col">{t('Top 8 records')}</th></tr></thead>
            <tbody>{ROUND_BANDS.filter(b => b.from >= 9).map(b => {
              const size = b.to ?? 800;
              const rs = cutTable(size, b.rounds, 8, true);
              const ok = rs.filter(r => r.status === 'in').at(-1);
              const bub = rs.find(r => r.status === 'bubble');
              return <tr key={b.from}><td>{b.to ? `${b.from}–${b.to}` : `${b.from}+`}</td><td className="num">{b.rounds}</td><td className="wrap">{ok ? t('{record} or better', { record: record(ok.wins, ok.losses, ok.draws) }) : '—'}{bub ? t(', some {record}', { record: record(bub.wins, bub.losses, bub.draws) }) : ''}</td></tr>;
            })}</tbody>
          </table>
        </div>
        <p className="muted t8-small">{t('Rounds from the Magic Tournament Rules, Appendix E. The last column is for the largest event in each band (800 players for the last row), with safe last-round draws.')}</p>
      </section>
    </div>
  );
}
