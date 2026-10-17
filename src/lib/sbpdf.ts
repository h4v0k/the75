// The sideboard guide as a one-page US Letter PDF (same no-library writer as the registration sheet), so it prints
// at true size. Text shrinks until every matchup fits; if even the smallest size can't fit, the last rows are left off
// and the caller is told how many.
import { Page, em, writePdf } from './dcipdf';
import type { SbCard, SbGuide } from './types';

const MARGIN = 0.5, W = 8.5 - 2 * MARGIN, TOP = 0.5, BOTTOM = 10.55;
const COL_NAME = 1.55, COL_SIDE = (W - COL_NAME) / 2, COL_HALF = COL_SIDE / 2;

export type SbPdfInfo = { deck: string; format: string; player?: string };

function layout(g: SbGuide, size: number) {
  const lh = size * 1.22 / 72; // line height in inches
  const rows = g.rows.map(r => {
    const draw = r.same ? r.play : r.draw;
    const lines = Math.max(1, r.play.in.length, r.play.out.length, r.same ? 1 : Math.max(draw.in.length, draw.out.length), r.note ? 2 : 1);
    return { r, h: lines * lh + 0.09 };
  });
  return { lh, rows };
}

export function sbGuidePdf(g: SbGuide, info: SbPdfInfo): { pdf: Uint8Array<ArrayBuffer>; size: number; dropped: number } {
  const headH = 0.62 + (g.note ? 0.2 : 0) + 0.32; // title, note, column heads
  let size = 9, L = layout(g, size);
  const total = (l: ReturnType<typeof layout>) => l.rows.reduce((t, x) => t + x.h, 0);
  while (size > 6 && TOP + headH + total(L) > BOTTOM) { size -= 0.25; L = layout(g, size); }
  // Still too tall at 6pt: keep the rows that fit.
  const fit = (reserve: number) => { let used = TOP + headH + reserve, k = 0; for (const x of L.rows) { if (used + x.h > BOTTOM) break; used += x.h; k++; } return k; };
  let keep = fit(0);
  if (keep < L.rows.length) keep = fit(0.25); // room for the "didn't fit" line

  const pg = new Page();
  pg.fit(MARGIN, TOP + 0.22, 15, 'HB', info.deck || 'Sideboard guide', W - 1.8);
  pg.gray(0.35);
  const sub = ['Sideboard guide', info.format, info.player].filter(Boolean).join(' · ');
  pg.text(MARGIN, TOP + 0.45, 9, 'H', sub);
  const brand = 'the75.gg';
  pg.text(8.5 - MARGIN - em(brand) * 8 / 72, TOP + 0.22, 8, 'H', brand);
  pg.gray(0);
  let y = TOP + 0.62;
  if (g.note) { pg.fit(MARGIN, y + 0.12, 8.5, 'H', g.note, W, 6); y += 0.2; }

  // Column heads.
  const xPlay = MARGIN + COL_NAME, xDraw = xPlay + COL_SIDE;
  pg.text(MARGIN, y + 0.14, 8, 'HB', 'MATCHUP');
  pg.text(xPlay, y + 0.14, 8, 'HB', 'ON THE PLAY');
  pg.text(xDraw, y + 0.14, 8, 'HB', 'ON THE DRAW');
  pg.gray(0.35);
  for (const x of [xPlay, xDraw]) { pg.text(x, y + 0.27, 6.5, 'H', 'IN'); pg.text(x + COL_HALF, y + 0.27, 6.5, 'H', 'OUT'); }
  pg.gray(0);
  y += 0.32;
  pg.line(MARGIN, y, 8.5 - MARGIN, y, 1);

  const cards = (x: number, top: number, list: SbCard[], sign: string) => list.forEach((c, i) =>
    pg.fit(x + 0.04, top + (i + 1) * L.lh - 0.02, size, 'H', `${sign}${c.q} ${c.n}`, COL_HALF - 0.1, 5));
  for (const { r, h } of L.rows.slice(0, keep)) {
    const t = y + 0.03;
    pg.fit(MARGIN, t + L.lh - 0.02, size, 'HB', r.name, COL_NAME - 0.08, 5);
    if (r.note) { pg.gray(0.35); pg.fit(MARGIN, t + 2 * L.lh - 0.02, size * 0.85, 'H', r.note, COL_NAME - 0.08, 4.5); pg.gray(0); }
    cards(xPlay, t, r.play.in, '+'); cards(xPlay + COL_HALF, t, r.play.out, '-');
    if (r.same) { pg.gray(0.35); pg.fit(xDraw + 0.04, t + L.lh - 0.02, size, 'H', 'Same as on the play', COL_SIDE - 0.1, 5); pg.gray(0); }
    else { cards(xDraw, t, r.draw.in, '+'); cards(xDraw + COL_HALF, t, r.draw.out, '-'); }
    y += h;
    pg.line(MARGIN, y, 8.5 - MARGIN, y, 0.4);
  }
  if (keep < L.rows.length) { pg.gray(0.35); pg.text(MARGIN, y + 0.18, 7, 'H', `${L.rows.length - keep} more matchup${L.rows.length - keep === 1 ? '' : 's'} didn't fit on this page.`); pg.gray(0); }
  // Vertical rules.
  const top = TOP + headH - 0.32 + (g.note ? 0 : 0);
  for (const x of [xPlay, xDraw]) pg.line(x - 0.02, top, x - 0.02, y, 0.6);
  for (const x of [xPlay + COL_HALF, xDraw + COL_HALF]) pg.line(x - 0.02, top + 0.18, x - 0.02, y, 0.3);
  return { pdf: writePdf(pg.ops.join('\n'), `${info.deck || 'Deck'} - Sideboard guide`), size, dropped: L.rows.length - keep };
}
