// One screenshot in, one deck out: the order every screenshot import goes through (import page and New deck).
// 1. Text lists (Fireshoes posts, MTGO decklist pages, plain lists) are read on the phone, free.
// 2. Card-picture layouts (MTGO client stacks and grids, MTGGoldfish images) are read by Claude's vision model,
//    then checked against our card data and the totals printed in the image.
// 3. If that's unavailable, over the day's limit, or the read doesn't hold up: a labelled deck approximation.
import { t } from './i18n';
import * as api from './api';
import { findCard, norm, type Db } from './data';
import { decodeImage, freeCanvas, readListShot } from './ocr';
import { APPROX_LABEL, cardMatcher, parseDeckShot, shotCheck, shotSupported, shotToText, UNSUPPORTED_SHOT } from './deckshot';
import { approxText, approximate, countsText, exactFromShot } from './shotlookup';
import type { Format } from './types';

export type ShotResult =
  | { kind: 'list'; text: string; name: string; format?: string; description: string; warn?: string }
  | { kind: 'db'; text: string; name: string; format?: string; description: string; source: string; warn?: undefined }
  | { kind: 'ai'; text: string; name: string; format?: string; description: string; warn?: string; source: string }
  | { kind: 'approx'; text: string; name: string; format?: string; description: string; note: string; source: string; aiError?: string }
  | { kind: 'unsupported'; message: string };

let aiOn: Promise<boolean> | null = null;
const aiAvailable = () => (aiOn ||= api.importConfig().then(c => !!c.shotAI, () => false));

/** Last resort when this browser can't draw the image: send the file itself, uncropped and unzoomed. */
async function rawUpload(file: Blob): Promise<{ image: string; mediaType: string; tiles: string[]; pixels: number }> {
  const type = (file.type || '').toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type) || file.size > 3_300_000) throw new BlankImage();
  const url: string = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new BlankImage()); r.readAsDataURL(file); });
  // Pixel count unknown without decoding; pass the size check, the reader will say if it's too small.
  return { image: url.slice(url.indexOf(',') + 1), mediaType: type, tiles: [], pixels: Number.MAX_SAFE_INTEGER };
}

class BlankImage extends Error { constructor() { super('Your browser couldn’t open that image (it came out blank). Try saving it as a PNG or JPEG screenshot and import that.'); } }

/** The image cut down to the deck (dropping a phone's app bars around it) and sized for the vision model. */
export async function forUpload(file: Blob): Promise<{ image: string; mediaType: string; tiles: string[]; pixels: number }> {
  const bmp = await decodeImage(file);
  if (!bmp) return rawUpload(file);
  const W = bmp.width, H = bmp.height;
  // Find the busy part of the image: rows and columns that aren't nearly all black or all white app chrome.
  const k = Math.min(1, 500 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const probe = document.createElement('canvas'); probe.width = w; probe.height = h;
  const pg = probe.getContext('2d', { willReadFrequently: true })!;
  pg.drawImage(bmp.src, 0, 0, w, h);
  const d = pg.getImageData(0, 0, w, h).data;
  freeCanvas(probe);
  // A browser out of canvas memory hands back an all-black picture; don't send that off to be read.
  let peak = 0; for (let i = 0; i < d.length; i += 16) peak = Math.max(peak, d[i], d[i + 1], d[i + 2]);
  if (peak < 12) { bmp.close(); return rawUpload(file); }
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
  // The model works on images of about 1.15 megapixels, shrinking anything bigger, so card titles in a whole-deck
  // image get small. It gets the whole deck at that size, plus zoomed-in sections cut from the full-size image.
  const MP = 1_150_000;
  const draw = (sx: number, sy: number, sw: number, sh: number, scale: number) => {
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(sw * scale)); c.height = Math.max(1, Math.round(sh * scale));
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high';
    g.drawImage(bmp.src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    // Same check on what's actually being sent: a tiny copy of it must have some light in it.
    const t = document.createElement('canvas'); t.width = 24; t.height = 24;
    const tg = t.getContext('2d', { willReadFrequently: true })!; tg.drawImage(c, 0, 0, 24, 24);
    const td = tg.getImageData(0, 0, 24, 24).data; freeCanvas(t);
    let top = 0; for (let i = 0; i < td.length; i += 4) top = Math.max(top, td[i], td[i + 1], td[i + 2]);
    const url = c.toDataURL('image/jpeg', 0.88);
    freeCanvas(c);
    if (top < 12) throw new BlankImage();
    return url.slice(url.indexOf(',') + 1);
  };
  const fit = (w: number, h: number) => Math.min(1, Math.sqrt(MP / (w * h)), 1568 / Math.max(w, h));
  let image: string;
  try { image = draw(box.x, box.y, box.w, box.h, fit(box.w, box.h)); }
  catch (e) { bmp.close(); if (e instanceof BlankImage) return rawUpload(file); throw e; }
  const tiles: string[] = [];
  if (fit(box.w, box.h) < 0.97) {
    // Split along the long side into as many overlapping sections as it takes for each to be read near full size.
    const across = box.w >= box.h;
    const len = across ? box.w : box.h, other = across ? box.h : box.w;
    const n = Math.min(4, Math.max(2, Math.ceil((len * other) / MP)));
    const step = len / n, pad = Math.round(step * 0.08);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, Math.round(i * step) - pad), b = Math.min(len, Math.round((i + 1) * step) + pad);
      const [sx, sy, sw, sh] = across ? [box.x + a, box.y, b - a, box.h] : [box.x, box.y + a, box.w, b - a];
      tiles.push(draw(sx, sy, sw, sh, fit(sw, sh)));
    }
  }
  bmp.close();
  return { image, mediaType: 'image/jpeg', tiles, pixels: box.w * box.h };
}

/** Checks a vision read against our card data and the image's own totals. Names are fixed to real cards. */
/** The one card whose name begins with this text (for titles cut short, "The Theorist, Jace B..."), or ''. */
export function byPrefix(db: Db, prefix: string): string {
  const p = norm(prefix);
  if (p.length < 6) return '';
  const hits = new Set<string>();
  for (const c of db.cards) {
    if (norm(c.n).startsWith(p) || (c.f && c.k !== 'split' && norm(c.f[0]).startsWith(p))) { hits.add(c.n); if (hits.size > 1) return ''; }
  }
  return hits.size === 1 ? [...hits][0] : '';
}

/** A read card name to a real one: exact, then fuzzy, then (for names cut short, or a model's guess at the
 *  hidden rest of one) the unique card starting with what was shown, shortening a word at a time. */
export function resolveName(db: Db, raw: string, match = cardMatcher(db)): string {
  const shown = raw.replace(/\s*(\.{2,}|…)\s*$/, '').trim();
  const cut = shown !== raw.trim();
  if (!cut) { const c = findCard(db, raw); if (c) return c.n; const m = match(raw)?.name; if (m) return m; }
  const exact = byPrefix(db, shown);
  if (exact) return exact;
  // A guessed ending ("Raph & Mikey, Trouble in Tandem"): drop words from the end until one card fits.
  const words = shown.split(/\s+/);
  for (let k = words.length - 1; k >= 2; k--) {
    const p = words.slice(0, k).join(' ');
    if (norm(p).length < 10) break;
    const hit = byPrefix(db, p);
    if (hit) return hit;
  }
  return cut ? (match(shown)?.name || '') : '';
}

export function checkAiRead(db: Db, r: api.ShotRead): { main: { qty: number; name: string }[]; side: { qty: number; name: string }[]; problems: string[] } {
  const match = cardMatcher(db);
  const problems: string[] = [];
  const fix = (list: { qty: number; name: string }[]) => {
    const out = new Map<string, number>();
    for (const e of list) {
      const name = resolveName(db, e.name, match);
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
  const unread = r.unreadable.filter(u => !/truncat|cut (off|short)|\.\.\.|…/i.test(u));
  if (unread.length) problems.push(`couldn’t read ${unread.slice(0, 3).join(', ')}`);
  // Numbers printed above columns (MTGO's stack view) check each column on its own.
  const cols = r.columns || [], want = r.printed.column_totals || [];
  if (want.length && cols.length === want.length) want.forEach((w, i) => { if (cols[i] !== w) problems.push(`column ${i + 1}: the image says ${w}, this read has ${cols[i]}`); });
  problems.push(...typeProblems(db, main, side, r.printed.type_totals));
  return { main, side, problems };
}

/** Compares a read with per-type totals printed in the image. Some sites count the sideboard in them
 *  (MTGGoldfish), some don't (MTGO), so whichever fits better is used. A card with two types counts for both. */
export function typeProblems(db: Db, main: { qty: number; name: string }[], side: { qty: number; name: string }[], printed: Record<string, number>): string[] {
  const keys = Object.keys(printed || {}).map(k => k.toLowerCase().replace(/ies$/, 'y').replace(/s$/, ''));
  if (keys.length < 2) return [];
  const want: Record<string, number> = {};
  for (const [k, v] of Object.entries(printed)) want[k.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '')] = v;
  const count = (lists: { qty: number; name: string }[][]) => {
    const have: Record<string, number> = {};
    for (const l of lists) for (const e of l) {
      const t = (findCard(db, e.name)?.t || '').split('//')[0].toLowerCase();
      if (!t) continue;
      for (const k of keys) if (k !== 'other' && new RegExp(`\\b${k}\\b`).test(t)) have[k] = (have[k] || 0) + e.qty;
      // MTGO's "Other": everything that isn't a land or a creature.
      if (keys.includes('other') && !/\b(land|creature)\b/.test(t)) have.other = (have.other || 0) + e.qty;
    }
    return have;
  };
  const gap = (have: Record<string, number>) => keys.reduce((g, k) => g + Math.abs((have[k] || 0) - want[k]), 0);
  const a = count([main]), b = count([main, side]);
  const have = gap(a) <= gap(b) ? a : b;
  const label = (k: string) => k.charAt(0).toUpperCase() + k.slice(1);
  return keys.filter(k => (have[k] || 0) !== want[k]).map(k => `${label(k)}: the image says ${want[k]}, this read has ${have[k] || 0}`);
}

/** What to tell someone when the picture itself is the problem. */
export const QUALITY_MESSAGE: Record<string, string> = {
  too_small: t('That image is too small to read the card names. Use a full-size screenshot, not a thumbnail or a picture saved from a chat app (those get shrunk).'),
  blurry: t('That image is too blurry to read the card names. Use a sharp, full-size screenshot rather than a photo of a screen or a compressed copy.'),
  cut_off: t('Part of the deck is cut off in that image. Screenshot the whole deck, sideboard included.'),
  not_a_decklist: t('That image doesn’t look like a Magic decklist.'),
};

/** Arena has its own Export button, which beats any screenshot: it copies the whole deck, sideboard included. */
export const ARENA_EXPORT = t('Arena screenshots only show part of a deck. In Arena’s deck builder, click Export (it copies the whole list, sideboard included), then choose Paste a list here.');

/** Reads one screenshot into a deck, trying each way in turn. `status` gets progress text. */
export async function readShotDeck(db: Db, file: File, fallbackFormat: Format, status: (s: string) => void): Promise<ShotResult> {
  if (file.size > 15_000_000) return { kind: 'unsupported', message: t('That image is too big. Try a screenshot instead of a photo.') };
  // 1. Text list, on the phone.
  const text = await readListShot(file, p => status(t('Reading screenshot… {pct}%', { pct: Math.round(p * 100) })));
  const shot = parseDeckShot(text, cardMatcher(db));
  const listWarn = shotSupported(shot) ? shotCheck(shot) : 'unsupported';
  const listResult = (): ShotResult => ({
    kind: 'list', text: shotToText(shot), name: shot.name || file.name.replace(/\.[a-z]+$/i, ''), format: shot.format,
    description: [shot.player && `${shot.player}${shot.finish ? `, ${shot.finish} place` : ''}`, shot.event, shot.date].filter(Boolean).join(' · '),
    warn: [shotCheck(shot), shot.unread.length ? t('Couldn’t read the count for {names}', { names: shot.unread.slice(0, 3).join(', ') }) : ''].filter(Boolean).join('. ') || undefined,
  });
  if (!listWarn) return listResult();

  // 2. Card pictures from a known tournament: the header names an MTGO event, so take the published list from
  //    the tournament database. Exact, free, and no image leaves the phone.
  if (listWarn === 'unsupported') {
    status(t('Looking up the tournament…'));
    const head = await readListShot(file, p => status(t('Reading the header… {pct}%', { pct: Math.round(p * 100) })), { keepPictures: true, sparse: false }).catch(() => '');
    const hit = head ? await exactFromShot(db, head) : null;
    if (hit) return { kind: 'db', text: countsText(hit.main, hit.side), name: hit.name, format: hit.format, description: `${hit.player} · ${hit.record} · ${hit.event}`, source: `metascout:${hit.id}` };
  }

  // 3. Card pictures (or a text list that didn't add up): the vision model.
  let aiProblem = '';
  if (await aiAvailable()) {
    try {
      status(t('Reading the card pictures…'));
      let up;
      try { up = await forUpload(file); }
      catch (e) { if (e instanceof BlankImage) return { kind: 'unsupported', message: e.message }; throw e; }
      // Too few pixels to read title bars: say so now, without spending a read.
      if (up.pixels < 300_000) return { kind: 'unsupported', message: QUALITY_MESSAGE.too_small };
      let r = await api.readShot(up);
      let { main, side, problems } = checkAiRead(db, r);
      // The reader waved the image off ("not a decklist", "too small"): the recount hears that it may be wrong.
      if (r.image_problem) problems = [...problems, `the first read said the image was ${r.image_problem.replace(/_/g, ' ')}${r.image_problem_detail ? ` (“${r.image_problem_detail}”)` : ''}. It is a screenshot of a Magic decklist; read every card you can see`];
      // Doesn't add up: one recount, told exactly what's off. Keep whichever read fits the image better.
      if (problems.length) {
        status(t('Recounting the cards…'));
        try {
          const r2 = await api.readShot({ ...up, retry: { previous: { main: r.main, side: r.side }, problems } });
          const c2 = checkAiRead(db, r2);
          if (c2.main.length && c2.problems.length < problems.length) { r = r2; ({ main, side, problems } = c2); }
        } catch { /* keep the first read */ }
      }
      // The picture is the problem only if the reader says so and could barely read anything; otherwise the read
      // comes in (unticked, with its problems listed) so a slip in the reader's judgement doesn't lose a good read.
      const cards = main.reduce((n, e) => n + e.qty, 0);
      if (r.app === 'arena' && (r.image_problem || cards < 40)) return { kind: 'unsupported', message: ARENA_EXPORT };
      if (r.image_problem && cards < (r.image_problem === 'not_a_decklist' ? 20 : 40)) {
        return { kind: 'unsupported', message: QUALITY_MESSAGE[r.image_problem] + (r.image_problem_detail ? ' ' + t('(The reader said: “{detail}”)', { detail: r.image_problem_detail }) : '') };
      }
      problems = problems.filter(p => !p.startsWith('the first read said the image was'));
      if (main.length && (!problems.length || listWarn === 'unsupported')) {
        const row = (e: { qty: number; name: string }) => `${e.qty} ${e.name}`;
        return {
          kind: 'ai', text: `Deck\n${main.map(row).join('\n')}\n\nSideboard\n${side.map(row).join('\n')}\n`,
          name: [r.deck_name, r.player].filter(Boolean).join(' · ').slice(0, 80) || file.name.replace(/\.[a-z]+$/i, ''),
          format: r.format || undefined, description: [r.player, r.event].filter(Boolean).join(' · '),
          warn: problems.length ? t('Read from the card pictures, but {problems}. Check the list against your screenshot.', { problems: problems.join('; ') }) : undefined,
          source: 'shot:ai',
        };
      }
    } catch (e: any) { aiProblem = e?.message || ''; }
  }
  if (listWarn !== 'unsupported') return listResult();

  // 4. Deck approximation from tournament results.
  status(t('Looking up the deck…'));
  const pic = await readListShot(file, p => status(t('Reading card names… {pct}%', { pct: Math.round(p * 100) })), { keepPictures: true });
  const ap = await approximate(db, pic, fallbackFormat).catch(() => null);
  // If the vision read failed, say so: falling back without a word hides what went wrong.
  if (ap) return { kind: 'approx', text: approxText(ap), name: ap.name, format: ap.format, description: ap.detail, note: ap.note, source: ap.source, aiError: aiProblem || undefined };
  return { kind: 'unsupported', message: aiProblem ? t('Card-picture reader: {error}', { error: aiProblem }) + ' ' + UNSUPPORTED_SHOT : UNSUPPORTED_SHOT };
}

export { APPROX_LABEL };
