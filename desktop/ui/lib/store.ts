// Local storage for the tracker: IndexedDB inside the app (it lives in the app's data folder and survives updates).
// matches and drafts are the records; replays hold each match's game-by-game lines (big, so kept apart and not
// synced); kv holds settings, file positions, the link token and caches.
import type { DraftRec, GameEvent, MatchRec, BoardState } from '../../core/types.ts';

export type Replay = { id: string; games: GameEvent[][]; boards?: BoardState[][]; marks?: Record<string, string> };
type Stores = { matches: MatchRec; drafts: DraftRec; replays: Replay; kv: { k: string; v: unknown } };

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('the75-desktop', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('matches', { keyPath: 'id' });
      d.createObjectStore('drafts', { keyPath: 'id' });
      d.createObjectStore('replays', { keyPath: 'id' });
      d.createObjectStore('kv', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const done = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function get<S extends keyof Stores>(store: S, key: string): Promise<Stores[S] | undefined> {
  return done((await db()).transaction(store).objectStore(store).get(key));
}
export async function all<S extends keyof Stores>(store: S): Promise<Stores[S][]> {
  return done((await db()).transaction(store).objectStore(store).getAll());
}
export async function put<S extends keyof Stores>(store: S, value: Stores[S]): Promise<void> {
  const tx = (await db()).transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
export async function putMany<S extends keyof Stores>(store: S, values: Stores[S][]): Promise<void> {
  if (!values.length) return;
  const tx = (await db()).transaction(store, 'readwrite');
  for (const v of values) tx.objectStore(store).put(v);
  await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
export async function del<S extends keyof Stores>(store: S, key: string): Promise<void> {
  const tx = (await db()).transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}
export async function clear(store: keyof Stores): Promise<void> {
  const tx = (await db()).transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
}

export async function kv<T>(k: string, fallback: T): Promise<T> {
  const row = await get('kv', k);
  return row ? (row.v as T) : fallback;
}
export const setKv = (k: string, v: unknown) => put('kv', { k, v });

/** Settings the player can change. */
export type Settings = {
  mtgoName: string;          // MTGO screen name; blank = read from mtgo.log
  mtgoDir: string;           // blank = the usual place
  arenaDir: string;          // blank = the usual place
  overlay: boolean;          // show the overlay during MTGO games
  sync: boolean;             // back up to the75 when linked
};
export const DEFAULT_SETTINGS: Settings = { mtgoName: '', mtgoDir: '', arenaDir: '', overlay: true, sync: true };
export const settings = async (): Promise<Settings> => ({ ...DEFAULT_SETTINGS, ...(await kv<Partial<Settings>>('settings', {})) });
export const saveSettings = (s: Settings) => setKv('settings', s);

/**
 * One writer at a time for matches, drafts and the sync lists: the 2-second tracker, edits from the UI and sync all
 * read-modify-write the same records, and IndexedDB awaits in between would let one overwrite another.
 */
let chain: Promise<unknown> = Promise.resolve();
export function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}
