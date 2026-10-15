// Fills deck entries in with their cards and printings once the card database (and the needed printing files) load.
import { useEffect, useMemo, useState } from 'react';
import { loadDb, printingsFor, type Db } from './lib/data';
import type { DeckEntry, Line, Printing } from './lib/types';

export function useLines(entries: DeckEntry[]): { lines: Line[]; db: Db | null; ready: boolean; error: Error | null } {
  const [db, setDb] = useState<Db | null>(null);
  const [prints, setPrints] = useState<Map<string, Printing[]>>(new Map());
  const [error, setError] = useState<Error | null>(null);
  const [ready, setReady] = useState(false);
  const want = useMemo(() => [...new Set(entries.map(e => e.o))].sort().join(','), [entries]);
  useEffect(() => { loadDb().then(setDb, setError); }, []);
  useEffect(() => {
    let alive = true;
    const ids = want ? want.split(',') : [];
    const missing = ids.filter(o => !prints.has(o));
    if (!missing.length) { setReady(true); return; }
    printingsFor(missing).then(m => {
      if (!alive) return;
      setPrints(p => { const n = new Map(p); m.forEach((v, k) => n.set(k, v)); return n; });
      setReady(true);
    }, e => alive && setError(e));
    return () => { alive = false; };
  }, [want]);
  const lines = useMemo(() => entries.map(e => {
    const card = db?.byId.get(e.o);
    const list = prints.get(e.o);
    const print = list?.find(p => p.id === e.p) || (card ? list?.find(p => p.id === card.d) : undefined) || list?.[0];
    return { ...e, card, print };
  }), [entries, db, prints]);
  return { lines, db, ready: !!db && ready, error };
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
