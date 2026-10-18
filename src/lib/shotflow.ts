// One screenshot in, one deck out: the order every screenshot import goes through (import page and New deck).
// 1. Text lists (Fireshoes posts, MTGO decklist pages, plain lists) are read on the phone, free.
// 2. Card-picture layouts (MTGO client stacks and grids, MTGGoldfish images) are read by Claude's vision model,
//    then checked against our card data and the totals printed in the image.
// 3. If that's unavailable, over the day's limit, or the read doesn't hold up: a labelled deck approximation.
import * as api from './api';
import { findCard, type Db } from './data';
import { readListShot } from './ocr';
import { APPROX_LABEL, cardMatcher, parseDeckShot, shotCheck, shotSupported, shotToText, UNSUPPORTED_SHOT } from './deckshot';
import { approxText, approximate } from './shotlookup';
import type { Format } from './types';

export type ShotResult =
  | { kind: 'list'; text: string; name: string; format?: string; description: string; warn?: string }
  | { kind: 'ai'; text: string; name: string; format?: string; description: string; warn?: string; source: string }
  | { kind: 'approx'; text: string; name: string; format?: string; description: string; note: string; source: string }
  | { kind: 'unsupported'; message: string };

let aiOn: Promise<boolean> | null = null;
const aiAvailable = () => (aiOn ||= api.importConfig().then(c => !!c.shotAI, () => false));

/** The image cut down to the deck (dropping a phone's app bars around it) and sized for the vision model. */
async function forUpload(file: Blob): Promise<{ image: string; mediaType: string }> {
  const bmp = await createImageBitmap(file);
  const W = bmp.width, H = bmp.height;
  // Find the busy part of the image: rows and columns that aren't nearly all black or all white app chrome.
  const k = Math.min(1, 500 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const probe = document.createElement('canvas'); probe.width = w; probe.height = h;
  const pg = probe.getContext('2d', { willReadFrequently: true })!;
  pg.drawImage(bmp, 0, 0, w, h);
  const d = pg.getImageData(0, 0, w, h).data;
  const busy = (x: number, y: number) => { const i = (y * w + x) * 4, mx = Math.max(d[i], d[i + 1], d[i + 2]); return mx > 45; };
  const run = (v: number[], min: number) => {
    let best: [number, number] = [0, v.length - 1], s = -1, e = -1, miss = 0, bestLen = -1;
    for (let i = 0; i <= v.length + 4; i++) {
      if (i < v.length && v[i] > min) { if (s < 0) s = i; e = i; miss = 0; }
      else if (s >= 0 && ++miss > 4) { if (e - s > bestLen) { bestLen = e - s; best = [s, e]; } s = -1; }
    }
    return best;
  };
  const rows = Array.from({ length: h }, (_, y) => { let n = 0; for (let x = 0; x < w; x++) if (busy(x, y)) n++; return n / w; });
  const [y0, y1] = run(rows, 0.35);
  const cols = Array.from({ length: w }, (_, x) => { let n = 0; for (let y = y0; y <= y1; y++) if (busy(x, y)) n++; return n / Math.max(1, y1 - y0 + 1); });
  const [x0, x1] = run(cols, 0.2);
  let box = { x: Math.floor(x0 / k), y: Math.floor(y0 / k), w: Math.ceil((x1 - x0 + 1) / k), h: Math.ceil((y1 - y0 + 1) / k) };
  if (box.w < W * 0.3 || box.h < H * 0.15) box = { x: 0, y: 0, w: W, h: H };
  // The model reads images at up to about 1568 px on the long side, so there's no point sending more.
  const s = Math.min(1, 1568 / Math.max(box.w, box.h));
  const c = document.createElement('canvas'); c.width = Math.round(box.w * s); c.height = Math.round(box.h * s);
  const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
  bmp.close?.();
  const url = c.toDataURL('image/jpeg', 0.9);
  return { image: url.slice(url.indexOf(',') + 1), mediaType: 'image/jpeg' };
}

/** Checks a vision read against our card data and the image's own totals. Names are fixed to real cards. */
export function checkAiRead(db: Db, r: api.ShotRead): { main: { qty: number; name: string }[]; side: { qty: number; name: string }[]; problems: string[] } {
  const match = cardMatcher(db);
  const problems: string[] = [];
  const fix = (list: { qty: number; name: string }[]) => {
    const out = new Map<string, number>();
    for (const e of list) {
      const c = findCard(db, e.name);
      const name = c ? c.n : match(e.name)?.name;
      if (!name) { problems.push(`couldn’t find “${e.name}”`); continue; }
      out.set(name, (out.get(name) || 0) + e.qty);
    }
    return [...out].map(([name, qty]) => ({ qty, name }));
  };
  const main = fix(r.main), side = fix(r.side);
  const sum = (l: { qty: number }[]) => l.reduce((n, e) => n + e.qty, 0);
  const m = sum(main), sd = sum(side);
  if (r.printed.main_total !== undefined && r.printed.main_total !== m) problems.push(`read ${m} main deck cards, the image says ${r.printed.main_total}`);
  if (r.printed.side_total !== undefined && r.printed.side_total !== sd) problems.push(`read ${sd} sideboard cards, the image says ${r.printed.side_total}`);
  if (r.printed.main_total === undefined && (m < 60 || m > 80)) problems.push(`read ${m} main deck cards`);
  if (r.printed.side_total === undefined && sd > 15) problems.push(`read ${sd} sideboard cards`);
  if (r.unreadable.length) problems.push(`couldn’t read ${r.unreadable.slice(0, 3).join(', ')}`);
  return { main, side, problems };
}

/** Reads one screenshot into a deck, trying each way in turn. `status` gets progress text. */
export async function readShotDeck(db: Db, file: File, fallbackFormat: Format, status: (s: string) => void): Promise<ShotResult> {
  if (file.size > 15_000_000) return { kind: 'unsupported', message: 'That image is too big. Try a screenshot instead of a photo.' };
  // 1. Text list, on the phone.
  const text = await readListShot(file, p => status(`Reading screenshot… ${Math.round(p * 100)}%`));
  const shot = parseDeckShot(text, cardMatcher(db));
  const listWarn = shotSupported(shot) ? shotCheck(shot) : 'unsupported';
  const listResult = (): ShotResult => ({
    kind: 'list', text: shotToText(shot), name: shot.name || file.name.replace(/\.[a-z]+$/i, ''), format: shot.format,
    description: [shot.player && `${shot.player}${shot.finish ? `, ${shot.finish} place` : ''}`, shot.event, shot.date].filter(Boolean).join(' · '),
    warn: [shotCheck(shot), shot.unread.length ? `Couldn’t read the count for ${shot.unread.slice(0, 3).join(', ')}` : ''].filter(Boolean).join('. ') || undefined,
  });
  if (!listWarn) return listResult();

  // 2. Card pictures (or a text list that didn't add up): the vision model.
  let aiProblem = '';
  if (await aiAvailable()) {
    try {
      status('Reading the card pictures…');
      const r = await api.readShot(await forUpload(file));
      const { main, side, problems } = checkAiRead(db, r);
      if (main.length && (!problems.length || listWarn === 'unsupported')) {
        const row = (e: { qty: number; name: string }) => `${e.qty} ${e.name}`;
        return {
          kind: 'ai', text: `Deck\n${main.map(row).join('\n')}\n\nSideboard\n${side.map(row).join('\n')}\n`,
          name: [r.deck_name, r.player].filter(Boolean).join(' · ').slice(0, 80) || file.name.replace(/\.[a-z]+$/i, ''),
          format: r.format || undefined, description: [r.player, r.event].filter(Boolean).join(' · '),
          warn: problems.length ? `Read from the card pictures, but ${problems.join('; ')}. Check the list against your screenshot.` : undefined,
          source: 'shot:ai',
        };
      }
    } catch (e: any) { aiProblem = e?.message || ''; }
  }
  if (listWarn !== 'unsupported') return listResult();

  // 3. Deck approximation from tournament results.
  status('Looking up the deck…');
  const pic = await readListShot(file, p => status(`Reading card names… ${Math.round(p * 100)}%`), { keepPictures: true });
  const ap = await approximate(db, pic, fallbackFormat).catch(() => null);
  if (ap) return { kind: 'approx', text: approxText(ap), name: ap.name, format: ap.format, description: ap.detail, note: ap.note, source: ap.source };
  return { kind: 'unsupported', message: aiProblem && /today|busy/i.test(aiProblem) ? `${aiProblem} ${UNSUPPORTED_SHOT}` : UNSUPPORTED_SHOT };
}

export { APPROX_LABEL };
