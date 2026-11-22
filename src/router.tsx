// A small path router: <Link>, navigate(), useRoute().
import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

// The Japanese site lives under /ja (/ja/cards/x is /cards/x in Japanese). Pages and links work with the address
// without /ja; navigate() and <Link> put it back, so the whole visit stays on the Japanese site.
export const BASE = /^\/ja(\/|$)/.test(location.pathname) ? '/ja' : '';
/** The page's address without the /ja prefix. */
export const stripBase = (p: string) => (BASE && (p === BASE || p.startsWith(BASE + '/')) ? p.slice(BASE.length) || '/' : p);
// Files, the API and embeds have one version; anything already on /ja is left alone.
const OWN = /^\/(api|embed|data|assets|brand)\//;
/** A site address with the /ja prefix added on the Japanese site. */
export const withBase = (to: string) => {
  if (!BASE || !to.startsWith('/') || to.startsWith('//') || OWN.test(to) || stripBase(to.split(/[?#]/)[0]) !== to.split(/[?#]/)[0]) return to;
  return BASE + (to === '/' ? '' : to.startsWith('/?') || to.startsWith('/#') ? to.slice(1) : to);
};

type Listener = () => void;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach(f => f());
window.addEventListener('popstate', emit);

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  to = withBase(to);
  if (to === location.pathname + location.search) return;
  opts.replace ? history.replaceState(null, '', to) : history.pushState(null, '', to);
  emit();
  if (!opts.replace) window.scrollTo(0, 0);
}
export const setQuery = (patch: Record<string, string | number | null | undefined>) => {
  const p = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(patch)) v === null || v === undefined || v === '' ? p.delete(k) : p.set(k, String(v));
  const s = p.toString();
  navigate(location.pathname + (s ? '?' + s : ''), { replace: true });
};

export function useRoute() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set(x => x + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  return { path: stripBase(location.pathname), query: new URLSearchParams(location.search) };
}

export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean), b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) { try { out[a[i].slice(1)] = decodeURIComponent(b[i]); } catch { out[a[i].slice(1)] = b[i]; } }
    else if (a[i] !== b[i]) return null;
  }
  return out;
}

export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    rest.onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || rest.target === '_blank') return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={withBase(to)} {...rest} onClick={onClick}>{children}</a>;
}
