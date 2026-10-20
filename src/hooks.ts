// Fills deck entries in with their cards and printings once the card database (and the needed printing files) load.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadDb, printingsFor, type Db } from './lib/data';
import type { DeckEntry, Line, Printing } from './lib/types';

export function useLines(entries: DeckEntry[]): { lines: Line[]; db: Db | null; ready: boolean; error: Error | null; retry: () => void } {
  const [db, setDb] = useState<Db | null>(null);
  const [prints, setPrints] = useState<Map<string, Printing[]>>(new Map());
  // Cards whose printing file has been read (a card can have none, so `prints` alone can't say).
  const [done, setDone] = useState<Set<string>>(new Set());
  const [error, setError] = useState<Error | null>(null);
  const [tries, setTries] = useState(0);
  const want = useMemo(() => [...new Set(entries.map(e => e.o))].sort().join(','), [entries]);
  useEffect(() => { if (!db) loadDb().then(setDb, setError); }, [tries]);
  useEffect(() => {
    let alive = true;
    const missing = (want ? want.split(',') : []).filter(o => !done.has(o));
    if (!missing.length) return;
    printingsFor(missing).then(m => {
      if (!alive) return;
      setPrints(p => { const n = new Map(p); m.forEach((v, k) => n.set(k, v)); return n; });
      setDone(d => new Set([...d, ...missing]));
    }, e => alive && setError(e));
    return () => { alive = false; };
  }, [want, tries]);
  const retry = useCallback(() => { setError(null); setTries(t => t + 1); }, []);
  const lines = useMemo(() => entries.map(e => {
    const card = db?.byId.get(e.o);
    const list = prints.get(e.o);
    const print = list?.find(p => p.id === e.p) || (card ? list?.find(p => p.id === card.d) : undefined) || list?.[0];
    return { ...e, card, print };
  }), [entries, db, prints]);
  // Ready means the printings for the current cards are in, not just that something loaded once.
  const ready = !!db && (want ? want.split(',') : []).every(o => done.has(o));
  return { lines, db, ready, error, retry };
}

/** Every printing of the cards in a list, for pickers. */
export function usePrintings(oid: string | undefined): Printing[] | null {
  const [list, setList] = useState<Printing[] | null>(null);
  useEffect(() => {
    let alive = true; setList(null);
    if (oid) printingsFor([oid]).then(m => alive && setList(m.get(oid) || []), () => alive && setList([]));
    return () => { alive = false; };
  }, [oid]);
  return list;
}

// index.html's title (not document.title at load, which the Worker sets per page), put back when a titled page goes away.
const SITE_TITLE = 'the75 · 60 main · 15 side · 0 excuses';
/** Sets the tab title to "<title> · the75" while the page is shown (nothing until `title` is known). */
export function useTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · the75`;
    return () => { document.title = SITE_TITLE; };
  }, [title]);
}
