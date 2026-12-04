// The archetypes to name decks against: each format's most-played archetypes from MetaScout (the same tournament data
// the site uses), with how often each card shows up in their winning lists. Cached for six hours.
import * as ms from '../../../src/lib/metascout';
import type { Format } from '../../../src/lib/types';
import type { ArchCandidate } from '../../core/archetype.ts';
import { kv, setKv } from './store';

const mem = new Map<string, { at: number; list: ArchCandidate[] }>();
const TTL = 6 * 3600e3;

export async function candidates(format: string): Promise<ArchCandidate[]> {
  if (!ms.META_FORMATS.includes(format as Format)) return [];
  const hit = mem.get(format) || await kv<{ at: number; list: ArchCandidate[] } | null>(`meta:${format}`, null);
  if (hit && Date.now() - hit.at < TTL) { mem.set(format, hit); return hit.list; }
  try {
    const m = await ms.meta(format as Format);
    const archs = (m?.data.windows['30']?.all.archetypes || []).filter(a => a.id != null).slice(0, 30);
    const list = (await Promise.all(archs.map(async (a): Promise<ArchCandidate | null> => {
      const snap = await ms.archetype(a.id!).catch(() => null);
      const d = snap?.data;
      return d?.main?.length ? { name: d.name, colors: d.colors, share: a.share, main: d.main.map(c => ({ card: c.card, incl: c.incl })), side: (d.side || []).map(c => ({ card: c.card, incl: c.incl })) } : null;
    }))).filter((x): x is ArchCandidate => !!x);
    const row = { at: Date.now(), list };
    mem.set(format, row);
    await setKv(`meta:${format}`, row);
    return list;
  } catch {
    return hit?.list || [];
  }
}
