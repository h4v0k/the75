import { useEffect, useRef, useState, type ReactNode, useId } from 'react';
import { createPortal } from 'react-dom';
import { imgUrl } from '../lib/data';
import { t } from '../lib/i18n';

/* ---------------- icons (inline, 16px, stroke) ---------------- */
const P: Record<string, string> = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4.3-4.3',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  x: 'M6 6l12 12M18 6 6 18',
  heart: 'M12 20s-7-4.4-9.3-9C1.2 7.9 3 4.5 6.4 4.5c2 0 3.4 1.1 4.1 2.3h3c.7-1.2 2.1-2.3 4.1-2.3C21 4.5 22.8 7.9 21.3 11 19 15.6 12 20 12 20z',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  'eye-off': 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 4l16 16',
  chat: 'M4 5h16v11H8l-4 4z',
  cart: 'M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2M9 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm9 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13',
  download: 'M12 3v12m0 0-4-4m4 4 4-4M4 19h16',
  upload: 'M12 15V3m0 0L8 7m4-4 4 4M4 19h16',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  check: 'M5 12l5 5L20 7',
  warn: 'M12 3 2 20h20zM12 10v4m0 3v.01',
  info: 'M12 8v.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  stack: 'M7 3h10v4H7zM7 9h10v4H7zM7 15h10v6H7z',
  table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14',
  image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0',
  folder: 'M3 6h6l2 2h10v11H3z',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.5 2.9 1-6.1L3.2 9.5l6.1-.9z',
  shuffle: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9M12 3c-2.5 2.7-3.8 5.7-3.8 9s1.3 6.3 3.8 9',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  xlogo: 'M4 4h4.6L20 20h-4.6zM19.6 4l-6.5 7.1M4.4 20l6.5-7.1',
  youtube: 'M3 7.5C3 6 4 5 5.5 5h13C20 5 21 6 21 7.5v9c0 1.5-1 2.5-2.5 2.5h-13C4 19 3 18 3 16.5zM10 9v6l5-3z',
  sun: 'M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7 1.4-1.4M4.9 19.1l1.4-1.4m0-11.4L4.9 4.9m14.2 14.2-1.4-1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z',
  key: 'M14.5 3a6.5 6.5 0 0 0-6.2 8.4L3 16.7V21h4.3v-2.2h2.2v-2.2h2.2l1-1A6.5 6.5 0 1 0 14.5 3zm2 4.5h.01',
  shield: 'M12 3 4 6v6c0 5 3.4 8.5 8 9 4.6-.5 8-4 8-9V6z',
  refresh: 'M20 11a8 8 0 0 0-14.5-4.5L4 8m0-4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16m0 4v-4h-4',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  chevron: 'M6 9l6 6 6-6',
  back: 'M15 18l-6-6 6-6',
  forward: 'M9 6l6 6-6 6',
  paw: 'M8.5 9.5a1.8 2.3 0 1 0 0-.1zM15.5 9.5a1.8 2.3 0 1 0 0-.1zM5 13.5a1.6 2 0 1 0 0-.1zM19 13.5a1.6 2 0 1 0 0-.1zM12 13c-2.8 0-5 3.2-5 5.2 0 1.6 1.4 2.3 2.8 1.8 1-.4 1.5-.6 2.2-.6s1.2.2 2.2.6c1.4.5 2.8-.2 2.8-1.8 0-2-2.2-5.2-5-5.2z',
  toolbox: 'M3 9h18v10H3zM8 9V6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M3 13h18M10 13v2h4v-2',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8M9 17h6v3H9z',
  target: 'M12 2v3M12 19v3M2 12h3M19 12h3M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 4a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zm0-14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  external: 'M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5',
};
export function Icon({ name, size = 16, className = '' }: { name: keyof typeof P | string; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] || ''} />
    </svg>
  );
}

export const Spinner = ({ label = t('Loading…') }: { label?: string }) => <div className="spinner-wrap" role="status"><span className="spinner" aria-hidden="true" />{label}</div>;

export function Empty({ title, children, icon = 'info' }: { title: string; children?: ReactNode; icon?: string }) {
  return <div className="empty"><Icon name={icon} size={28} /><h2>{title}</h2>{children}</div>;
}

/* ---------------- modal ---------------- */
export function Modal({ title, onClose, children, wide = false, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean | 'xl'; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      // Keep Tab / Shift+Tab inside the dialog.
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,[tabindex]'))
        .filter(el => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); ref.current.focus(); return; }
      const first = items[0], last = items[items.length - 1], cur = document.activeElement;
      if (!ref.current.contains(cur)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.classList.add('modal-open');
    setTimeout(() => (ref.current?.querySelector('input,textarea,select,button.primary') as HTMLElement | null)?.focus(), 30);
    return () => { document.removeEventListener('keydown', onKey, true); document.body.classList.remove('modal-open'); prev?.focus?.(); };
  }, []);
  // Rendered at the page root: a parent with a blur or transform (like the top bar) would
  // otherwise trap the popup inside its own box.
  return createPortal(
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide === 'xl' ? 'xl' : wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
        <div className="modal-head"><h2 id={titleId}>{title}</h2><button className="icon-btn" onClick={onClose} aria-label={t('Close')}><Icon name="x" /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------- menus ---------------- */
export function Menu({ label, children, align = 'right', className = 'btn', title }: { label: ReactNode; children: ReactNode; align?: 'left' | 'right'; className?: string; title?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number; sheet: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const sheet = innerWidth <= 640;
    setPos(align === 'left' ? { top: r.bottom + 6, left: Math.max(8, r.left), sheet } : { top: r.bottom + 6, right: Math.max(8, innerWidth - r.right), sheet });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const close = (e: Event) => { const t = e.target as Node; if (!ref.current?.contains(t) && !pop.current?.contains(t)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const away = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc);
    window.addEventListener('resize', place); window.addEventListener('scroll', away, true);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); window.removeEventListener('resize', place); window.removeEventListener('scroll', away, true); };
  }, [open]);
  // The menu is drawn at the page root so a parent that clips its contents (like the deck header) can't hide it.
  // On phones it opens as a sheet along the bottom of the screen.
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={className} aria-haspopup="menu" aria-expanded={open} title={title} aria-label={typeof title === 'string' ? title : undefined} onClick={() => setOpen(o => !o)}>{label}</button>
      {open && pos && createPortal(
        <>
          {pos.sheet && <div className="menu-scrim" onClick={() => setOpen(false)} />}
          <div ref={pop} className={`menu ${pos.sheet ? 'sheet' : ''}`} role="menu"
            style={pos.sheet ? undefined : { position: 'fixed', top: pos.top, left: pos.left, right: pos.right }}
            onClick={e => { if ((e.target as HTMLElement).closest('[data-close]')) setOpen(false); }}>{children}</div>
        </>, document.body)}
    </div>
  );
}
export const MenuItem = ({ children, onClick, href, danger, icon }: { children: ReactNode; onClick?: () => void; href?: string; danger?: boolean; icon?: string }) =>
  href
    ? <a className={`menu-item ${danger ? 'danger' : ''}`} role="menuitem" href={href} target="_blank" rel="noopener noreferrer" data-close>{icon && <Icon name={icon} />}{children}</a>
    : <button className={`menu-item ${danger ? 'danger' : ''}`} role="menuitem" onClick={onClick} data-close>{icon && <Icon name={icon} />}{children}</button>;

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}
      onKeyDown={e => {
        const i = options.findIndex(o => o.value === value);
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step || i < 0) return;
        e.preventDefault();
        const group = e.currentTarget;  // React clears currentTarget after the handler returns
        const next = options[(i + step + options.length) % options.length];
        onChange(next.value);
        requestAnimationFrame(() => (group.querySelector(`[data-v="${CSS.escape(next.value)}"]`) as HTMLElement | null)?.focus());
      }}>
      {options.map(o => <button key={o.value} type="button" role="radio" data-v={o.value} aria-checked={value === o.value} tabIndex={value === o.value || (!options.some(x => x.value === value) && o === options[0]) ? 0 : -1}
        title={o.title} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

/* ---------------- card art ---------------- */
/** A printing's picture from Scryfall. `pid` is the printing id; `back` shows a double-faced card's other side. */
export function CardImg({ pid, alt, size = 'normal', back = false, className = '' }: { pid?: string; alt: string; size?: 'small' | 'normal' | 'large'; back?: boolean; className?: string }) {
  const [bad, setBad] = useState(false);
  const src = imgUrl(pid, size, back);
  useEffect(() => setBad(false), [src]);
  if (!src || bad) return <div className={`card-img placeholder ${className}`} role="img" aria-label={alt}><span>{alt}</span></div>;
  return <img className={`card-img ${className}`} src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBad(true)} />;
}
/** `pid` is a printing id (users.avatar). Shows the middle of the art, cropped round. */
export function Avatar({ pid, name, size = 28 }: { pid?: string; name: string; size?: number }) {
  const letters = (name || '?').slice(0, 1).toUpperCase();
  const src = imgUrl(pid, 'art_crop');
  if (!src) return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden="true">{letters}</span>;
  return <span className="avatar art" style={{ width: size, height: size, backgroundImage: `url("${src}")` }} aria-hidden="true" />;
}

/** Mana costs and symbols in text ("{2}{R}", "{T}") drawn with Scryfall's symbol images. */
export function Mana({ cost, size = 15 }: { cost: string | undefined; size?: number }) {
  if (!cost) return null;
  const parts = cost.split(/(\{[^}]+\})/).filter(Boolean);
  return (
    <span className="mana" aria-label={cost.replace(/[{}]/g, ' ').replace(/\s+/g, ' ').trim()}>
      {parts.map((p, i) => {
        const m = p.match(/^\{([^}]+)\}$/);
        if (!m) return <span key={i} className="mana-text">{p}</span>;
        const code = m[1].replace(/\//g, '').toUpperCase();
        return <img key={i} className="ms" src={`https://svgs.scryfall.io/card-symbols/${encodeURIComponent(code)}.svg`} alt={`{${m[1]}}`} width={size} height={size} loading="lazy" />;
      })}
    </span>
  );
}
/** Rules text with symbols, keeping line breaks and reminder text in italics. */
export function RulesText({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <div className="rules-text">
      {text.split('\n').map((para, i) => (
        <p key={i}>{para.split(/(\([^)]*\))/).map((seg, j) => seg.startsWith('(') ? <i key={j} className="muted"><Mana cost={seg} size={13} /></i> : <Mana key={j} cost={seg} size={13} />)}</p>
      ))}
    </div>
  );
}

/* ---------------- hover preview (desktop) ---------------- */
const canHover = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;
export function HoverPreview() {
  const [state, setState] = useState<{ src: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!canHover) return;
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest('[data-preview]') as HTMLElement | null;
      if (!el) { setState(null); return; }
      const src = el.dataset.preview!;
      if (!/^[0-9a-f]{8}-/.test(src)) return;
      setState({ src, x: e.clientX, y: e.clientY });
    };
    const leave = () => setState(null);
    document.addEventListener('mousemove', over);
    document.addEventListener('scroll', leave, true);
    document.addEventListener('mousedown', leave);
    return () => { document.removeEventListener('mousemove', over); document.removeEventListener('scroll', leave, true); document.removeEventListener('mousedown', leave); };
  }, []);
  if (!state) return null;
  const w = 250, h = 349;
  let left = state.x + 24, top = state.y - h / 2;
  if (left + w > innerWidth - 8) left = state.x - w - 24;
  top = Math.max(8, Math.min(innerHeight - h - 8, top));
  return <div className="hover-preview" style={{ left, top }}><img src={imgUrl(state.src, 'normal')} alt="" /></div>;
}

export function Tag({ children, tone = '' }: { children: ReactNode; tone?: '' | 'ok' | 'bad' | 'warn' | 'info' | 'accent' }) {
  return <span className={`tag ${tone}`}>{children}</span>;
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: Error | null; loading: boolean; reload: () => void } {
  const [state, set] = useState<{ data: T | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    set(s => ({ ...s, loading: true, error: null }));
    fn().then(d => alive && set({ data: d, error: null, loading: false }), e => alive && set({ data: undefined, error: e, loading: false }));
    return () => { alive = false; };
  }, [...deps, n]);
  return { ...state, reload: () => setN(x => x + 1) };
}

export function ErrorBox({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return <div className="empty error"><Icon name="warn" size={28} /><h2>{t('Couldn\'t load this')}</h2><p>{error.message}</p>{onRetry && <button className="btn" onClick={onRetry}>{t('Try again')}</button>}</div>;
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    // Fallback (older iOS): an off-screen, read-only box selected in full, so nothing scrolls or zooms.
    const t = document.createElement('textarea'); t.value = text; t.readOnly = true;
    t.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;font-size:16px';
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
    let ok = false; try { ok = document.execCommand('copy'); } catch {} t.remove(); return ok;
  }
}

/* ---------------- brand ---------------- */
/** The [the75] wordmark, set in live text so it stays crisp at any size. */
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`wordmark ${className}`} aria-hidden="true">
      <span className="wm-br">[</span><span className="wm-the">the</span><span className="wm-75">75</span><span className="wm-br">]</span>
    </span>
  );
}

/** "60 main · 15 side · 0 excuses" */
export function Slogan({ className = '' }: { className?: string }) {
  return (
    <p className={`slogan ${className}`}>
      {/* The brand slogan stays English in every language. */}<span><b>60</b> main</span><span><b>15</b> side</span><span><b className="wm-br">0</b> excuses</span>
    </p>
  );
}
