// A PNG of a matchup matrix (src/lib/matrix.ts), drawn at 2x. Two shapes:
//  - full: every row and column (top 12 + Other), sized to fit, for the site's Image button;
//  - compact: the top 8 only, 1080 × 1350 (4:5, the size X shows whole), with a "Full breakdown" pointer, for the weekly post.
// Light and dark themes. Text and shapes only, so the canvas never taints and can always be exported.
import { MIN_N, lean, pctText, type Matrix } from './matrix';

export type MatrixImageOpts = { theme: 'light' | 'dark'; compact?: boolean; title: string; subtitle: string; link?: string; source?: string };

type Theme = { bg: string; cell: string; line: string; ink: string; muted: string; faint: string; accent: string; onAccent: string; up: number[]; down: number[]; wEdge: string; b: string };
const THEMES: Record<'light' | 'dark', Theme> = {
  light: { bg: '#fbfaf7', cell: '#efede8', line: '#dedbd3', ink: '#16181d', muted: '#4f5661', faint: '#8e949c', accent: '#14866f', onAccent: '#ffffff', up: [0x25, 0x63, 0xb0], down: [0xc0, 0x58, 0x1a], wEdge: '#8d8a82', b: '#3a3438' },
  dark: { bg: '#1b1e24', cell: '#272b33', line: '#3a3f49', ink: '#f2f3f5', muted: '#b4bac4', faint: '#7c838e', accent: '#45d3b2', onAccent: '#0b1a16', up: [0x2f, 0x6f, 0xc4], down: [0xc2, 0x5e, 0x1f], wEdge: '#9aa0a8', b: '#55505a' },
};
const PIP: Record<string, string> = { W: '#f6efd6', U: '#3d8fd6', R: '#e0533d', G: '#2f9a5c' };
const FONT = 'Archivo, system-ui, sans-serif', MONO = '"JetBrains Mono", ui-monospace, monospace';
const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgb = (c: number[]) => `rgb(${c.map(Math.round).join(',')})`;

/** Cell fill for a win rate, and whether its text should be white. */
function cellFill(p: number | null, t: Theme, dark: boolean): [string, boolean] {
  const s = lean(p);
  if (Math.abs(s) <= 0.04) return [t.cell, false];
  const a = 0.14 + 0.86 * Math.abs(s), base = hex(t.cell), tgt = s > 0 ? t.up : t.down;
  return [rgb(base.map((v, k) => v * (1 - a) + tgt[k] * a)), a > 0.5 || dark];
}

export async function renderMatrix(canvas: HTMLCanvasElement, m: Matrix, o: MatrixImageOpts) {
  const T = THEMES[o.theme], dark = o.theme === 'dark', compact = !!o.compact;
  try { await Promise.all([document.fonts.load(`800 40px Archivo`), document.fonts.load(`500 40px Archivo`), document.fonts.load(`700 40px "JetBrains Mono"`)]); } catch {}
  const cols = m.decks.length, rows = m.decks.length, hasOther = m.decks.some(d => d.other);
  const nC = cols + 1; // Overall first
  let W: number, H: number, LX: number, TOPY: number, CW: number, CH: number;
  const GAP = 6, M = 48;
  const FS = compact ? { pct: 17, n: 13, row: 14 } : { pct: 15.5, n: 12, row: 13.5 };
  if (compact) {
    W = 1080; H = 1350; LX = 330; TOPY = 420;
    CW = (W - 2 * M - LX - 16 - GAP * (nC - 1)) / nC;
    CH = (H - TOPY - 230) / rows - GAP;
  } else {
    LX = 340; TOPY = 400; CW = 84; CH = 70;
    W = 0; H = 0;
  }
  const otherGap = (j: number) => (!compact && hasOther && j === nC - 1 ? 14 : 0);
  const colX = (j: number) => LX + j * (CW + GAP) + (j > 0 ? 16 : 0) + otherGap(j);
  const rowY = (i: number) => TOPY + i * (CH + GAP) + (!compact && hasOther && i === rows - 1 ? 14 : 0);
  if (!compact) { W = colX(nC - 1) + CW + M; H = rowY(rows - 1) + CH + 180; }

  const S = 2;
  canvas.width = Math.round(W * S); canvas.height = Math.round(H * S);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'middle';

  const text = (s: string, x: number, y: number, size: number, color: string, weight = 400, align: CanvasTextAlign = 'left', font = FONT, italic = false) => {
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size * 1.333}px ${font}`; // sizes are in points, like the prototype
    ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  };
  const box = (x: number, y: number, w: number, h: number, fill: string | null, r = 8, stroke?: string) => {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  };
  const hatch = (x: number, y: number, w: number, h: number) => {
    box(x, y, w, h, T.bg, 8, T.line);
    ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.clip();
    ctx.strokeStyle = T.line; ctx.lineWidth = 1;
    for (let k = -h; k < w; k += 9) { ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); ctx.stroke(); }
    ctx.restore();
  };
  const pips = (x: number, y: number, colors: string, r = 7.5) => {
    [...colors].forEach((c, k) => {
      ctx.beginPath(); ctx.arc(x + r + k * (r * 2 + 3), y, r, 0, Math.PI * 2);
      ctx.fillStyle = c === 'B' ? T.b : PIP[c] || T.faint; ctx.fill();
      if (c === 'W') { ctx.strokeStyle = T.wEdge; ctx.lineWidth = 0.8; ctx.stroke(); }
    });
    return colors.length * (r * 2 + 3);
  };

  // Header: wordmark, title, subtitle.
  let wx = M;
  for (const [s, c] of [['[', T.accent], ['the75', T.ink], [']', T.accent]] as const) wx += text(s, wx, 54, 15, c, 700, 'left', MONO);
  text(o.title, M, 106, compact ? 26 : 28, T.ink, 800);
  text(o.subtitle, M, 148, 13, T.muted, 500);

  // Legend: won more, lost more, under MIN_N, and a sample cell naming the two numbers.
  let lx = M; const ly = 196;
  for (const [fill, label] of [[rgb(T.up), 'Row deck won more'], [rgb(T.down), 'Row deck lost more'], [T.cell, `Under ${MIN_N} matches`]] as const) {
    box(lx, ly - 9, 18, 18, fill, 4);
    lx += 26 + text(label, lx + 26, ly, 12, T.muted, 500) + 26;
  }
  let sx = lx, sy = ly;
  if (compact) { sx = M; sy = 238; }
  box(sx, sy - 22, 58, 44, T.cell, 6);
  text('54%', sx + 29, sy - 7, 13, T.ink, 800, 'center');
  ctx.globalAlpha = 0.75; text('120', sx + 29, sy + 11, 10.5, T.ink, 500, 'center'); ctx.globalAlpha = 1;
  text('win %', sx + 68, sy - 7, 12, T.muted, 500);
  text('matches played', sx + 68, sy + 11, 12, T.muted, 500);

  // Column headers: rotated names with colour pips under them.
  const heads = ['Overall', ...m.decks.map(d => d.name)];
  heads.forEach((name, j) => {
    const x = colX(j) + CW / 2, d = j > 0 ? m.decks[j - 1] : null;
    if (d && !d.other) pips(x - d.colors.length * 8 + 1, TOPY - 16, d.colors, 6.5);
    ctx.save(); ctx.translate(x - 6, TOPY - 32); ctx.rotate(-(compact ? 52 : 40) * Math.PI / 180);
    text(name, 0, 0, 12, j === 0 ? T.accent : T.ink, 700, 'left', FONT, !!d?.other);
    ctx.restore();
  });

  // Rows.
  const drawCell = (x: number, y: number, c: { n: number; p: number | null } | null) => {
    const cy = y + CH / 2;
    if (!c) { hatch(x, y, CW, CH); return; }
    if (!c.n) { box(x, y, CW, CH, T.cell); text('–', x + CW / 2, cy, 14, T.faint, 500, 'center'); return; }
    const thin = c.n < MIN_N;
    const [fill, light] = thin ? [T.cell, false] : cellFill(c.p, T, dark);
    const ink = thin ? T.faint : light ? '#ffffff' : T.ink;
    box(x, y, CW, CH, fill);
    text(pctText(c.p), x + CW / 2, cy - CH * 0.15, FS.pct, ink, 800, 'center', FONT, thin);
    ctx.globalAlpha = thin ? 1 : light ? 0.88 : 0.72;
    text(c.n.toLocaleString('en-US'), x + CW / 2, cy + CH * 0.24, FS.n, ink, 600, 'center');
    ctx.globalAlpha = 1;
  };
  m.decks.forEach((d, i) => {
    const y = rowY(i), cy = y + CH / 2;
    text(`${Math.round(d.share * 100)}%`, M, cy, 12.5, T.muted, 500);
    let x0 = 98;
    if (!d.other) x0 += pips(x0, cy, d.colors) + 8;
    let name = d.name; ctx.font = `${d.other ? 'italic ' : ''}700 ${FS.row * 1.333}px ${FONT}`;
    while (ctx.measureText(name).width > LX - x0 - 12 && name.length > 4) name = name.slice(0, -2).trimEnd() + '…';
    text(name, x0, cy, FS.row, T.ink, 700, 'left', FONT, !!d.other);
    drawCell(colX(0), y, m.overall[i]);
    m.decks.forEach((_, j) => drawCell(colX(j + 1), y, m.grid[i][j]));
  });

  // Footer.
  const fy = rowY(rows - 1) + CH + 46;
  ctx.strokeStyle = T.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(M, fy - 20); ctx.lineTo(W - M, fy - 20); ctx.stroke();
  const where = m.events.length === 1 ? 'this event' : 'these events';
  if (compact) {
    text(`Top ${rows} decks by share of the field  ·  ${m.decided.toLocaleString('en-US')} decided matches`, M, fy + 4, 12, T.muted, 500);
    text(`What happened at ${where}, not a prediction for the matchup.`, M, fy + 30, 12, T.muted, 500);
    if (o.link) {
      ctx.font = `700 ${14 * 1.333}px ${FONT}`;
      const label = `Full breakdown  →  ${o.link}`, bw = ctx.measureText(label).width + 40;
      box(M, fy + 62, bw, 48, T.accent, 10);
      text(label, M + 20, fy + 86, 14, T.onAccent, 700);
    }
  } else {
    text(`Match win % for the row deck in every round of ${where} where both decklists are known  ·  ${m.decided.toLocaleString('en-US')} decided matches  ·  draws and mirrors left out`, M, fy + 4, 12, T.muted, 500);
    text(`What happened at ${where}, not a prediction for the matchup.`, M, fy + 30, 12, T.muted, 500);
    text('the75.gg', M, fy + 78, 13, T.accent, 700, 'left', MONO);
    if (o.source) text(o.source, W - M, fy + 78, 11, T.faint, 500, 'right');
  }
}

/** Plain-text description for alt text. */
export function matrixAlt(m: Matrix, title: string) {
  const rows = m.decks.filter(d => !d.other).map((d, i) => `${d.name} ${pctText(m.overall[i].p)} over ${m.overall[i].n} matches`);
  return `${title}: match win rates between the most-played decks. Overall: ${rows.join('; ')}.`.slice(0, 1000);
}
