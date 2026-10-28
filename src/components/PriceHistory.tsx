// Price history for one printing: a line chart of the daily snapshots kept by worker/prices.js.
// One series at a time (the finish picked on the card page, or MTGO tix), with a hover crosshair and a table view.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Segmented, Spinner } from './ui';
import { fmtDate, money } from '../lib/cards';
import type { Finish } from '../lib/types';
import { t } from '../lib/i18n';

type Point = [string, number | null, number | null, number | null];
type Range = '30' | '90' | 'all';
const cache = new Map<string, Promise<Point[]>>();
function load(oid: string, pid: string): Promise<Point[]> {
  const k = `${oid}/${pid}`;
  if (!cache.has(k)) cache.set(k, fetch(`/api/prices/${k}`).then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status)))).then(d => d.points || []).catch(e => { cache.delete(k); throw e; }));
  return cache.get(k)!;
}

const H = 180, PAD = { l: 52, r: 12, t: 12, b: 26 };

export function PriceHistory({ oid, pid, finish }: { oid: string; pid: string; finish: Finish }) {
  const [points, setPoints] = useState<Point[] | null>(null);
  const [error, setError] = useState(false);
  const [range, setRange] = useState<Range>('90');
  const [unit, setUnit] = useState<'usd' | 'tix'>('usd');
  const [hover, setHover] = useState<number | null>(null);
  const [w, setW] = useState(560);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setPoints(null); setError(false); load(oid, pid).then(setPoints, () => setError(true)); }, [oid, pid]);
  useEffect(() => {
    const el = box.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, [points !== null]);

  const col = unit === 'tix' ? 3 : finish === 'n' ? 1 : 2;
  const series = useMemo(() => {
    if (!points) return [];
    const cutoff = range === 'all' ? '' : new Date(Date.now() - +range * 864e5).toISOString().slice(0, 10);
    return points.filter(p => p[0] >= cutoff && p[col] != null).map(p => ({ day: p[0], v: p[col] as number }));
  }, [points, range, col]);
  const fmtV = (v: number) => unit === 'tix' ? t('{n} tix', { n: v.toFixed(2) }) : money(v);
  const fmtTick = (v: number) => unit === 'tix' ? v.toFixed(2) : money(v);

  if (error) return null;
  if (!points) return <section className="price-history"><Spinner label={t('Loading price history…')} /></section>;
  const hasTix = points.some(p => p[3] != null);
  const label = unit === 'tix' ? t('MTGO price') : finish === 'n' ? t('Price') : finish === 'f' ? t('Foil price') : t('Etched price');

  let chart = null;
  if (series.length >= 2) {
    const vs = series.map(s => s.v);
    let lo = Math.min(...vs), hi = Math.max(...vs);
    if (hi - lo < hi * 0.02 + 0.01) { lo = Math.max(0, lo - (hi * 0.05 + 0.05)); hi = hi + (hi * 0.05 + 0.05); }
    const span = hi - lo;
    lo = Math.max(0, lo - span * 0.08); hi = hi + span * 0.08;
    const t0 = Date.parse(series[0].day), t1 = Date.parse(series[series.length - 1].day);
    const x = (d: string) => PAD.l + (w - PAD.l - PAD.r) * ((Date.parse(d) - t0) / Math.max(1, t1 - t0));
    const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - lo) / (hi - lo || 1));
    const ticks = [lo, (lo + hi) / 2, hi];
    const path = series.map((s, i) => `${i ? 'L' : 'M'}${x(s.day).toFixed(1)},${y(s.v).toFixed(1)}`).join('');
    const pick = (clientX: number, rect: DOMRect) => {
      const px = clientX - rect.left;
      let best = 0, bd = Infinity;
      series.forEach((s, i) => { const d = Math.abs(x(s.day) - px); if (d < bd) { bd = d; best = i; } });
      setHover(best);
    };
    const hp = hover != null ? series[hover] : null;
    chart = (
      <div className="ph-plot">
        <svg width={w} height={H} role="img" aria-label={t('{label} from {from} ({fromValue}) to {to} ({toValue})', { label, from: fmtDate(series[0].day), fromValue: fmtV(series[0].v), to: fmtDate(series.at(-1)!.day), toValue: fmtV(series.at(-1)!.v) })}
          onPointerMove={e => pick(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setHover(null)}>
          {ticks.map((v, i) => <g key={i}><line className="ph-grid" x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} /><text className="ph-axis" x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{fmtTick(v)}</text></g>)}
          <text className="ph-axis" x={PAD.l} y={H - 6}>{fmtDate(series[0].day, { month: 'short', day: 'numeric' })}</text>
          <text className="ph-axis" x={w - PAD.r} y={H - 6} textAnchor="end">{fmtDate(series.at(-1)!.day, { month: 'short', day: 'numeric' })}</text>
          <path className="ph-line" d={path} />
          {hp && <><line className="ph-cross" x1={x(hp.day)} x2={x(hp.day)} y1={PAD.t} y2={H - PAD.b} /><circle className="ph-dot" cx={x(hp.day)} cy={y(hp.v)} r={4.5} /></>}
          <rect x={PAD.l} y={0} width={Math.max(0, w - PAD.l - PAD.r)} height={H} fill="transparent" />
        </svg>
        {hp && <div className="ph-tip" style={{ left: Math.min(Math.max(x(hp.day), 70), w - 70) }}><b>{fmtV(hp.v)}</b><span>{fmtDate(hp.day)}</span></div>}
      </div>
    );
  }
  const first = series[0]?.v, last = series.at(-1)?.v;
  const change = first && last != null && series.length >= 2 ? (last - first) / first : null;

  return (
    <section className="price-history">
      <div className="section-head ph-head">
        <h2>{t('Price history')}</h2>
        <div className="row-gap wrap-row">
          {hasTix && <Segmented label={t('Currency')} value={unit} onChange={v => { setUnit(v); setHover(null); }} options={[{ value: 'usd', label: t('Paper') }, { value: 'tix', label: t('MTGO') }]} />}
          <Segmented label={t('Range')} value={range} onChange={v => { setRange(v); setHover(null); }} options={[{ value: '30', label: t('30 days') }, { value: '90', label: t('90 days') }, { value: 'all', label: t('All') }]} />
        </div>
      </div>
      {series.length >= 2 && last != null && (
        <p className="ph-stat"><b>{fmtV(last)}</b> {change != null && <span className={change > 0.005 ? 'ok-text' : change < -0.005 ? 'bad-text' : 'muted'}>{range === 'all' ? t('{change}% over all recorded days', { change: `${change > 0 ? '+' : ''}${(change * 100).toFixed(1)}` }) : t('{change}% over {n} days', { change: `${change > 0 ? '+' : ''}${(change * 100).toFixed(1)}`, n: range })}</span>}</p>
      )}
      <div ref={box}>
        {chart || <p className="muted small">{points.length ? t('Not enough days recorded for this printing yet. One price is saved each day, so the chart fills in over time.') : t('No price history for this printing yet. One price is saved each day, so the chart fills in over time.')}</p>}
      </div>
      {series.length >= 2 && (
        <details className="ph-table">
          <summary>{t('Show as a table')}</summary>
          <table><thead><tr><th scope="col">{t('Day')}</th><th scope="col">{label}</th></tr></thead>
            <tbody>{[...series].reverse().map(s => <tr key={s.day}><td>{fmtDate(s.day)}</td><td>{fmtV(s.v)}</td></tr>)}</tbody></table>
        </details>
      )}
    </section>
  );
}
