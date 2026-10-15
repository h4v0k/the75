// App-wide state: the signed-in user, the card database, toasts and the theme.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as api from './lib/api';
import { loadDb, type Db } from './lib/data';
import type { User } from './lib/types';

type AuthState = {
  ready: boolean;
  user: User | null;
  needsUsername: boolean;
  setUser: (u: User | null) => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};
const AuthCtx = createContext<AuthState>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const refresh = useCallback(async () => { try { setUser(await api.me()); } catch { /* offline: keep what we have */ } }, []);
  useEffect(() => {
    // Never hold the page up for long if the API is slow.
    const t = setTimeout(() => setReady(true), 4000);
    api.me().then(setUser).catch(() => {}).finally(() => { clearTimeout(t); setReady(true); });
  }, []);
  const signOut = useCallback(async () => { try { await api.logout(); } finally { setUser(null); } }, []);
  const value = useMemo(() => ({ ready, user, needsUsername: ready && !!user && !user.username, setUser, refresh, signOut }), [ready, user, refresh, signOut]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

/** The card database, loading in the background as soon as anything asks for it. */
export function useDb(): { db: Db | null; error: Error | null } {
  const [db, setDb] = useState<Db | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => { let alive = true; loadDb().then(d => alive && setDb(d), e => alive && setError(e)); return () => { alive = false; }; }, []);
  return { db, error };
}

/* ---------------- toasts ---------------- */
type Toast = { id: number; msg: string; kind: '' | 'ok' | 'bad' };
let pushToast: (msg: string, kind?: Toast['kind']) => void = () => {};
export const toast = (msg: string, kind: Toast['kind'] = '') => pushToast(msg, kind);
export function Toasts() {
  const [list, setList] = useState<Toast[]>([]);
  const n = useRef(0);
  pushToast = (msg, kind = '') => {
    const id = ++n.current;
    setList(l => [...l.slice(-3), { id, msg, kind }]);
    setTimeout(() => setList(l => l.filter(t => t.id !== id)), kind === 'bad' ? 6000 : 3200);
  };
  return <div className="toasts" role="status" aria-live="polite">{list.map(t => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>;
}

/* ---------------- theme ---------------- */
export function useTheme(): [string, (t: string) => void] {
  const [t, set] = useState(() => document.documentElement.dataset.theme || 'dark');
  const apply = (v: string) => { document.documentElement.dataset.theme = v; try { localStorage.setItem('t75:theme', v); } catch {} set(v); };
  return [t, apply];
}

export const pref = <T extends string>(k: string, d: T): T => { try { return (localStorage.getItem('t75:' + k) as T) || d; } catch { return d; } };
export const setPref = (k: string, v: string) => { try { localStorage.setItem('t75:' + k, v); } catch {} };
