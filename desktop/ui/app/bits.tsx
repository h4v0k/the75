// Small shared pieces for the app's pages.
import { useEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { getStatus, getVersion, subscribe } from '../lib/tracker';
import { cardImage } from '../lib/cards';
import type { Rate } from '../../core/stats.ts';

/** Re-renders when the tracker saves something; the number changes with each save. */
export const useVersion = () => useSyncExternalStore(subscribe, getVersion);
export const useStatus = () => useSyncExternalStore(subscribe, getStatus);

/** Loads something again whenever the tracker saves (or `deps` change). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): T | undefined {
  const v = useVersion();
  const [data, setData] = useState<T>();
  useEffect(() => { let live = true; fn().then(d => { if (live) setData(d); }, e => console.error(e)); return () => { live = false; }; }, [v, ...deps]);
  return data;
}

export const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
export const fmtTime = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return fmtDate(t);
}
export const pctText = (r: Rate | null | undefined) => (r?.pct == null ? '—' : `${Math.round(r.pct * 100)}%`);
export const recText = (r: Rate) => `${r.w}–${r.l}${r.d ? '–' + r.d : ''}`;
export const FORMAT_NAMES: Record<string, string> = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', pauper: 'Pauper', premodern: 'Premodern', limited: 'Limited', cedh: 'cEDH', explorer: 'Explorer', historic: 'Historic', alchemy: 'Alchemy', timeless: 'Timeless', brawl: 'Brawl' };
export const fmtName = (f?: string) => (f ? FORMAT_NAMES[f] || f : '—');

/** A match with no result that started more than 6 hours ago isn't being played: its log just ended without one. */
export const noResult = (m: { result: string; startedAt: number }) => !m.result && Date.now() - m.startedAt > 6 * 3600e3;
export function Result({ r, m }: { r: string; m?: { result: string; startedAt: number } }) {
  if (m && noResult(m)) return <span className="res draw" title="The log ended without a result. Open the match to set it.">?</span>;
  const cls = r === 'W' ? 'res win' : r === 'L' ? 'res loss' : r === 'D' ? 'res draw' : 'res live';
  return <span className={cls}>{r || 'Live'}</span>;
}

/** A win rate with its record, coloured only when there are enough games to mean something. */
export function RateCell({ r, min = 5 }: { r: Rate; min?: number }) {
  const n = r.w + r.l;
  const tone = n < min || r.pct == null ? '' : r.pct >= 0.55 ? 'good' : r.pct <= 0.45 ? 'bad' : '';
  return <span className={`rate ${tone}`}><b>{pctText(r)}</b> <span className="muted small">{recText(r)}</span></span>;
}

let hoverEl: HTMLImageElement | null = null;
/** A card name that shows its picture on hover. */
export function CardName({ name, children, count }: { name: string; children?: ReactNode; count?: number }) {
  const show = (e: MouseEvent) => {
    const src = cardImage(name);
    if (!src) return;
    hoverEl ||= Object.assign(document.body.appendChild(document.createElement('img')), { className: 'card-hover' });
    hoverEl.src = src;
    const x = e.clientX + 260 > innerWidth ? e.clientX - 250 : e.clientX + 18;
    Object.assign(hoverEl.style, { display: 'block', left: `${x}px`, top: `${Math.min(e.clientY - 40, innerHeight - 350)}px` });
  };
  const hide = () => { if (hoverEl) hoverEl.style.display = 'none'; };
  return <span className="card-name" onMouseEnter={show} onMouseMove={show} onMouseLeave={hide}>{count != null && <span className="qty">{count}</span>}{children ?? name}</span>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children}</div>;
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <header><h2>{title}</h2><button className="btn ghost small" onClick={onClose} aria-label="Close">✕</button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(msg: string) {
  let el = document.querySelector<HTMLDivElement>('.toast');
  if (!el) { el = document.body.appendChild(document.createElement('div')); el.className = 'toast'; el.setAttribute('role', 'status'); }
  el.textContent = msg; el.style.opacity = '1';
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (el) el.style.opacity = '0'; }, 2600);
}
