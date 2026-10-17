// Text-only proxies: black and white, 85% of a real card (2.125 × 2.975 in), nine to a US Letter page. Name and mana
// cost (drawn as circled symbols), type line, rules text (symbols like {T} inline), power/toughness or loyalty.
// Split, adventure and double-faced cards show each face. Same no-library PDF writer as the registration sheet.
import { winAnsi, writePdfPages } from './dcipdf';

export type ProxyFace = { name: string; cost: string; type: string; text: string; pt?: string };
const CW = 2.5 * 0.85, CH = 3.5 * 0.85; // inches
const X0 = (8.5 - 3 * CW) / 2, Y0 = (11 - 3 * CH) / 2;
const PAD = 0.07;
const pt = (inch: number) => +(inch * 72).toFixed(2);
const py = (inch: number) => +((11 - inch) * 72).toFixed(2); // inches from the top → PDF y

// Helvetica and Helvetica-Bold advance widths (per 1000 em) for printable ASCII, from the standard font metrics.
const HV = '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584'.split(' ').map(Number);
const HB = '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584'.split(' ').map(Number);
const EXTRA: Record<string, number> = { '’': 222, '‘': 222, '“': 333, '”': 333, '—': 1000, '–': 556, '•': 350, '…': 1000 };
/** Width in em of a string in Helvetica (bold = Helvetica-Bold). */
function hw(s: string, bold = false): number {
  const t = bold ? HB : HV;
  let w = 0;
  for (const ch of s) { const c = ch.charCodeAt(0); w += (c >= 32 && c <= 126 ? t[c - 32] : EXTRA[ch] ?? 556) / 1000; }
  return w;
}
/** Characters the PDF fonts don't have, swapped for ones they do. */
const plain = (s: string) => s.replace(/[−‐‑]/g, '-').replace(/[″]/g, '"').replace(/[′]/g, "'");

type Tok = { sym?: string; word?: string; br?: boolean };
/** Words and {symbols}; newlines become breaks. */
function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  plain(s).split('\n').forEach((para, i) => {
    if (i) out.push({ br: true });
    for (const part of para.split(/(\{[^}]+\})/)) {
      if (!part) continue;
      if (/^\{[^}]+\}$/.test(part)) out.push({ sym: part.slice(1, -1) });
      else for (const w of part.split(/(\s+)/)) if (w && !/^\s+$/.test(w)) out.push({ word: w }); else if (w) out.push({ word: ' ' });
    }
  });
  return out;
}
const symW = (size: number) => size * 0.95 / 72; // inches per symbol
const wordW = (w: string, size: number, bold = false) => hw(w, bold) * size / 72;

class Ops {
  o: string[] = [];
  text(x: number, y: number, size: number, f: string, s: string) { if (s) this.o.push(`BT /${f} ${size.toFixed(2)} Tf ${pt(x)} ${py(y)} Td (${winAnsi(s)}) Tj ET`); }
  line(x1: number, y1: number, x2: number, y2: number, w = 0.5) { this.o.push(`${w} w ${pt(x1)} ${py(y1)} m ${pt(x2)} ${py(y2)} l S`); }
  rect(x: number, y: number, w: number, h: number, lw = 0.75) { this.o.push(`${lw} w ${pt(x)} ${py(y + h)} ${pt(w)} ${pt(h)} re S`); }
  /** A circled mana symbol whose box starts at x, baseline y. */
  sym(x: number, y: number, size: number, s: string) {
    const r = size * 0.43 / 72, cx = x + size * 0.475 / 72, cy = y - size * 0.33 / 72;
    const k = 0.5523 * r;
    const P = (a: number, b: number) => `${pt(a)} ${py(b)}`;
    this.o.push(`0.5 w ${P(cx + r, cy)} m ${P(cx + r, cy - k)} ${P(cx + k, cy - r)} ${P(cx, cy - r)} c ${P(cx - k, cy - r)} ${P(cx - r, cy - k)} ${P(cx - r, cy)} c ${P(cx - r, cy + k)} ${P(cx - k, cy + r)} ${P(cx, cy + r)} c ${P(cx + k, cy + r)} ${P(cx + r, cy + k)} ${P(cx + r, cy)} c S`);
    const label = s.replace(/\//g, '').toUpperCase();
    const ls = label.length >= 3 ? size * 0.42 : label.length === 2 ? size * 0.5 : size * 0.62;
    this.text(cx - hw(label, true) * ls / 72 / 2, cy + ls * 0.36 / 72, ls, 'HB', label);
  }
}

/** Lay out tokens in width w at a font size; returns lines of placed tokens. */
function wrap(toks: Tok[], w: number, size: number) {
  const lines: { t: Tok; x: number }[][] = [[]];
  let x = 0;
  for (const t of toks) {
    if (t.br) { lines.push([]); x = 0; continue; }
    if (t.word === ' ') { if (x > 0) x += wordW(' ', size); continue; }
    const tw = t.sym ? symW(size) : wordW(t.word!, size);
    if (x > 0 && x + tw > w) { lines.push([]); x = 0; }
    lines[lines.length - 1].push({ t, x });
    x += tw;
  }
  return lines;
}

/** Height a face needs at a font size. */
function faceHeight(f: ProxyFace, w: number, size: number) {
  const lh = size * 1.18 / 72;
  const head = size * 1.25 * 1.2 / 72, type = size * 1.15 / 72;
  const body = f.text ? wrap(tokens(f.text), w, size).length * lh : 0;
  return head + 0.04 + type + 0.05 + body + (f.pt ? lh + 0.02 : 0) + 0.04;
}

function drawFace(o: Ops, f: ProxyFace, x: number, y: number, w: number, size: number): number {
  const lh = size * 1.18 / 72, ns = size * 1.25;
  // Name (shrunk to leave room for the cost) and cost.
  const cost = tokens(f.cost).filter(t => t.sym);
  const costW = cost.length * symW(ns);
  let nsz = ns;
  while (nsz > 4 && wordW(f.name, nsz, true) > w - costW - 0.04) nsz -= 0.25;
  let top = y + ns * 1.0 / 72;
  o.text(x, top, nsz, 'HB', plain(f.name));
  cost.forEach((t, i) => o.sym(x + w - costW + i * symW(ns), top, ns, t.sym!));
  top += ns * 0.2 / 72 + 0.03;
  o.line(x, top, x + w, top, 0.4);
  top += size * 1.0 / 72 + 0.02;
  let ts = size;
  while (ts > 4 && wordW(f.type, ts) > w) ts -= 0.25;
  o.text(x, top, ts, 'H', plain(f.type));
  top += size * 0.25 / 72 + 0.02;
  o.line(x, top, x + w, top, 0.4);
  top += 0.03;
  for (const line of wrap(tokens(f.text), w, size)) {
    top += lh;
    // Consecutive words go out as one string (the viewer spaces them exactly); symbols are drawn between runs.
    let run = '', runX = 0;
    const flush = () => { if (run) o.text(x + runX, top, size, 'H', run); run = ''; };
    line.forEach(({ t, x: lx }, i) => {
      if (t.sym) { flush(); o.sym(x + lx, top - size * 0.05 / 72, size, t.sym); return; }
      const prev = line[i - 1];
      if (!run) { runX = lx; run = t.word!; }
      else run += (prev && !prev.t.sym && lx - (prev.x + wordW(prev.t.word!, size)) > 0.0005 ? ' ' : '') + t.word!;
    });
    flush();
  }
  if (f.pt) { top += lh + 0.02; o.text(x + w - wordW(f.pt, size + 1, true), top, size + 1, 'HB', f.pt); }
  return top + 0.04;
}

/** One entry per printed card. */
export function textProxyPdf(cards: ProxyFace[][], title = 'Proxies'): Uint8Array<ArrayBuffer> {
  const pages: string[] = [];
  for (let p = 0; p < Math.max(1, Math.ceil(cards.length / 9)); p++) {
    const o = new Ops();
    o.o.push('0 g 0 G');
    cards.slice(p * 9, p * 9 + 9).forEach((faces, k) => {
      const x = X0 + (k % 3) * CW, y = Y0 + Math.floor(k / 3) * CH;
      o.rect(x + 0.02, y + 0.02, CW - 0.04, CH - 0.04, 0.75);
      const w = CW - 2 * PAD - 0.04, avail = CH - 2 * PAD - 0.04;
      // Largest text size (8pt down to 4pt) at which every face fits.
      let size = 9.5;
      const need = (s: number) => faces.reduce((t, f) => t + faceHeight(f, w, s), 0) + (faces.length - 1) * 0.05;
      while (size > 4 && need(size) > avail) size -= 0.25;
      let top = y + PAD + 0.02;
      faces.forEach((f, i) => {
        if (i) { o.line(x + PAD + 0.02, top, x + CW - PAD - 0.02, top, 0.4); top += 0.05; }
        top = drawFace(o, f, x + PAD + 0.02, top, w, size);
      });
    });
    // Cut marks at the grid corners.
    o.o.push('0.6 G');
    for (let r = 0; r <= 3; r++) { const yy = Y0 + r * CH; o.line(X0 - 0.2, yy, X0 - 0.05, yy, 0.3); o.line(X0 + 3 * CW + 0.05, yy, X0 + 3 * CW + 0.2, yy, 0.3); }
    for (let c = 0; c <= 3; c++) { const xx = X0 + c * CW; o.line(xx, Y0 - 0.2, xx, Y0 - 0.05, 0.3); o.line(xx, Y0 + 3 * CH + 0.05, xx, Y0 + 3 * CH + 0.2, 0.3); }
    pages.push(o.o.join('\n'));
  }
  return writePdfPages(pages, title);
}

/** A card's faces for the proxy, from the card and its rules text (reminder text left out to save room). */
export function proxyFaces(card: { n: string; m: string; t: string }, text?: { x?: string; p?: string; h?: string; y?: string; df?: string; faces?: { n: string; m: string; t: string; x: string; p?: string; h?: string; y?: string; df?: string }[] }): ProxyFace[] {
  const clean = (x?: string) => (x || '').replace(/\s*\([^)]*\)/g, '').replace(/\n{2,}/g, '\n').trim();
  const ptOf = (f: { p?: string; h?: string; y?: string; df?: string }) => f.p != null && f.h != null ? `${f.p}/${f.h}` : f.y ? `Loyalty ${f.y}` : f.df ? `Defense ${f.df}` : undefined;
  if (text?.faces?.length) return text.faces.map(f => ({ name: f.n, cost: f.m || '', type: f.t, text: clean(f.x), pt: ptOf(f) }));
  return [{ name: card.n, cost: card.m || '', type: card.t, text: clean(text?.x), pt: text ? ptOf(text) : undefined }];
}
