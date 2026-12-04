// Linking the app to a the75 account, and backing up what it tracks (worker/desktop.js).
// The token is a device token: it can read the account's decks and sync tracked matches and drafts, nothing else.
import type { DraftRec, MatchRec } from '../../core/types.ts';
import { all, get, kv, put, setKv } from './store';
import { openLink } from './platform';

export const SITE = 'https://the75.gg';
export type Account = { token: string; user: { id: string; username: string | null; avatar: string } };
export type DeckEntry = { o: string; p: string; q: number; b: 'main' | 'side' | 'maybe' | 'cmdr'; n: string; f?: string };
export type SiteDeck = { id: string; name: string; format: string; archetype: string; cards: DeckEntry[]; card_count: number; side_count: number; colors: string; updated_at: string };

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  let r: Response;
  try {
    r = await fetch(SITE + '/api/desktop' + path, {
      method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch { throw new ApiError(0, 'Can’t reach the75 right now.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok && !(r.status === 410 && path === '/link/poll')) throw new ApiError(r.status, data.error || `the75 answered ${r.status}`);
  return data as T;
}

export const account = () => kv<Account | null>('account', null);

/** Starts linking: shows a code, opens the75 in the browser to approve it, and waits (up to 10 minutes). */
export async function link(name: string, onCode: (code: string, url: string) => void, signal: { cancelled: boolean }): Promise<Account> {
  const s = await call<{ code: string; poll: string; url: string; expires_in: number; interval: number }>('POST', '/link/start', { name });
  onCode(s.code, s.url);
  await openLink(s.url).catch(() => {});
  const until = Date.now() + s.expires_in * 1000;
  while (Date.now() < until && !signal.cancelled) {
    await new Promise(res => setTimeout(res, Math.max(2, s.interval) * 1000));
    const r = await call<{ status: string; token?: string; user?: Account['user'] }>('POST', '/link/poll', { poll: s.poll });
    if (r.status === 'ok' && r.token && r.user) {
      const a = { token: r.token, user: r.user };
      await setKv('account', a);
      // Everything tracked so far goes up on the next sync.
      await setKv('dirty', { matches: (await all('matches')).map(m => m.id), drafts: (await all('drafts')).map(d => d.id) });
      await setKv('pulled', 0);
      return a;
    }
    if (r.status === 'expired') throw new ApiError(410, 'The code expired or was turned down. Try again.');
  }
  throw new ApiError(0, 'Linking was cancelled.');
}

export async function unlink() {
  const a = await account();
  if (a) await call('DELETE', '/token', undefined, a.token).catch(() => {});
  await setKv('account', null);
}

/** The account's decks, cached for when the75 can't be reached. */
export async function decks(refresh = false): Promise<SiteDeck[]> {
  const cached = await kv<SiteDeck[]>('decks', []);
  const a = await account();
  if (!a || (!refresh && cached.length)) return cached;
  try {
    const r = await call<{ decks: SiteDeck[] }>('GET', '/decks', undefined, a.token);
    await setKv('decks', r.decks);
    return r.decks;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) await setKv('account', null);
    if (cached.length) return cached;
    throw e;
  }
}

/* ---- sync: records changed here go up; records changed on another computer come down ---- */
type Dirty = { matches: string[]; drafts: string[] };
export async function markDirty(kind: 'matches' | 'drafts', id: string) {
  const d = await kv<Dirty>('dirty', { matches: [], drafts: [] });
  if (!d[kind].includes(id)) { d[kind].push(id); await setKv('dirty', d); }
}
export const pending = async () => { const d = await kv<Dirty>('dirty', { matches: [], drafts: [] }); return d.matches.length + d.drafts.length; };

/**
 * Kept light on purpose (the75 runs on free plans): matches go up once they're finished (a match in progress changes
 * every few seconds), and other computers' changes come down only when asked (`pull`): at startup and every half hour.
 */
export async function sync(opts: { pull?: boolean } = {}): Promise<{ sent: number; got: number }> {
  const a = await account();
  if (!a) return { sent: 0, got: 0 };
  let sent = 0, got = 0;
  try {
    // Down first, so a newer copy from another computer isn't overwritten.
    const since = await kv<number>('pulled', 0);
    for (let round = 0, from = since, more = !!opts.pull; more && round < 20; round++) {
      const r = await call<{ matches: MatchRec[]; drafts: DraftRec[]; more: boolean }>('GET', `/sync?since=${from}`, undefined, a.token);
      for (const m of r.matches) { const mine = await get('matches', m.id); if (!mine || mine.updatedAt < m.updatedAt) { await put('matches', m); got++; } from = Math.max(from, m.updatedAt); }
      for (const d of r.drafts) { const mine = await get('drafts', d.id); if (!mine || mine.updatedAt < d.updatedAt) { await put('drafts', d); got++; } from = Math.max(from, d.updatedAt); }
      await setKv('pulled', from);
      more = r.more;
    }
    const todo = await kv<Dirty>('dirty', { matches: [], drafts: [] });
    // Unfinished matches and drafts wait (they stay on the list).
    const finished = await Promise.all(todo.matches.map(async id => !!(await get('matches', id))?.result));
    todo.matches = todo.matches.filter((_, i) => finished[i]);
    const draftsDone = await Promise.all(todo.drafts.map(async id => { const d = await get('drafts', id); return !d || d.done || Date.now() - d.updatedAt > 30 * 60e3; }));
    todo.drafts = todo.drafts.filter((_, i) => draftsDone[i]);
    for (let i = 0, j = 0; i < todo.matches.length || j < todo.drafts.length; i += 100, j += 10) {
      const matches = (await Promise.all(todo.matches.slice(i, i + 100).map(id => get('matches', id)))).filter((x): x is MatchRec => !!x);
      const drafts = (await Promise.all(todo.drafts.slice(j, j + 10).map(id => get('drafts', id)))).filter((x): x is DraftRec => !!x);
      if (matches.length || drafts.length) await call('POST', '/sync', { matches, drafts }, a.token);
      sent += matches.length + drafts.length;
      // Off the list, unless the record changed again while it was being sent.
      const sentAt = new Map<string, number>([...matches, ...drafts].map(x => [x.id, x.updatedAt]));
      const tried = new Set([...todo.matches.slice(i, i + 100), ...todo.drafts.slice(j, j + 10)]);
      const now = await kv<Dirty>('dirty', { matches: [], drafts: [] });
      const keep = async (kind: 'matches' | 'drafts', id: string) => {
        if (!tried.has(id)) return true;
        const cur = await get(kind, id);
        return !!cur && cur.updatedAt > (sentAt.get(id) ?? Infinity);
      };
      const km = await Promise.all(now.matches.map(id => keep('matches', id)));
      const kd = await Promise.all(now.drafts.map(id => keep('drafts', id)));
      await setKv('dirty', { matches: now.matches.filter((_, k) => km[k]), drafts: now.drafts.filter((_, k) => kd[k]) });
    }
    await setKv('synced', Date.now());
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) await setKv('account', null);
    throw e;
  }
  return { sent, got };
}
