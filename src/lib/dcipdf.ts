// Builds the DCI deck registration sheet as a one-page US Letter PDF, with no libraries.
// Uses the PDF standard fonts (Times, Helvetica), which every viewer has, so nothing is embedded.
// A real PDF prints at true size: browsers can't add their own margins, headers or scaling around it.
// Coordinates are inches from the top-left of the page, measured from the DCI form.

export type DciRow = { q: number; name: string };
export type DciInfo = {
  first: string; last: string; dci: string; table: string;
  event: string; location: string; date: string; deck: string; designer: string;
};

export const MAIN_LEFT = 32, MAIN_RIGHT = 12, SIDE_ROWS = 15;

type Font = 'TB' | 'TR' | 'TI' | 'H' | 'HB';
const FONTS: Record<Font, string> = { TB: 'Times-Bold', TR: 'Times-Roman', TI: 'Times-Italic', H: 'Helvetica', HB: 'Helvetica-Bold' };

// Windows-1252 bytes for the characters outside Latin-1 that card names use.
const CP1252: Record<string, number> = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
export function winAnsi(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    const b = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : CP1252[ch] ?? 0x3f;
    const k = String.fromCharCode(b);
    out += k === '(' || k === ')' || k === '\\' ? '\\' + k : k;
  }
  return out;
}

/** Rough Helvetica/Times advance widths (em) for fitting text; digits are exact. */
export function em(s: string): number {
  let w = 0;
  for (const ch of s) w += /[0-9]/.test(ch) ? 0.556 : ch === ' ' ? 0.278 : /[iljtfI.,:;'’!|]/.test(ch) ? 0.28 : /[mwMW]/.test(ch) ? 0.83 : /[A-Z]/.test(ch) ? 0.67 : 0.52;
  return w;
}

const P = (inch: number) => +(inch * 72).toFixed(2);
const Y = (inch: number) => +((11 - inch) * 72).toFixed(2);

export class Page {
  ops: string[] = [];
  /** Gray level for following text and lines (0 = black). */
  gray(g: number) { this.ops.push(`${g} g ${g} G`); }
  text(x: number, y: number, size: number, f: Font, s: string) {
    if (s) this.ops.push(`BT /${f} ${size} Tf ${P(x)} ${Y(y)} Td (${winAnsi(s)}) Tj ET`);
  }
  /** Text read bottom to top, starting at (x, y) with its baseline running up the page. */
  up(x: number, y: number, size: number, f: Font, s: string) {
    if (s) this.ops.push(`BT /${f} ${size} Tf 0 1 -1 0 ${P(x)} ${Y(y)} Tm (${winAnsi(s)}) Tj ET`);
  }
  /** Text shrunk (down to `min` pt) and then cut with an ellipsis so it fits `w` inches. */
  fit(x: number, y: number, size: number, f: Font, s: string, w: number, min = 7, rotate = false) {
    let t = s.trim(); if (!t) return;
    let sz = size;
    const width = (str: string, z: number) => em(str) * z / 72;
    if (width(t, sz) > w) sz = Math.max(min, sz * w / width(t, sz));
    while (t.length > 1 && width(t, sz) > w) t = t.slice(0, -2) + '…';
    rotate ? this.up(x, y, sz, f, t) : this.text(x, y, sz, f, t);
  }
  centered(cx: number, y: number, size: number, f: Font, s: string) {
    this.text(cx - em(s) * size / 72 / 2, y, size, f, s);
  }
  line(x1: number, y1: number, x2: number, y2: number, lw = 0.75) {
    this.ops.push(`${lw} w ${P(x1)} ${Y(y1)} m ${P(x2)} ${Y(y2)} l S`);
  }
  rect(x: number, y: number, w: number, h: number, lw = 1) {
    this.ops.push(`${lw} w ${P(x)} ${Y(y + h)} ${P(w)} ${P(h)} re S`);
  }
}

function cardLines(pg: Page, x: number, y: number, n: number, rows: DciRow[]) {
  for (let i = 0; i < n; i++) {
    const ly = y + i * 0.25, r = rows[i];
    pg.line(x, ly, x + 0.61, ly);
    pg.line(x + 0.76, ly, x + 3.39, ly);
    if (r) {
      pg.centered(x + 0.305, ly - 0.05, 10, 'H', String(r.q));
      pg.fit(x + 0.8, ly - 0.05, 10, 'H', r.name, 2.55);
    }
  }
}

export function dciPdf(info: DciInfo, main: DciRow[], side: DciRow[], title = 'Deck Registration Sheet'): Uint8Array<ArrayBuffer> {
  const pg = new Page();
  const mainCount = main.reduce((n, r) => n + r.q, 0), sideCount = side.reduce((n, r) => n + r.q, 0);

  // Title, table number and first letter of last name
  pg.text(1.88, 0.57, 14.5, 'TB', 'DECK REGISTRATION SHEET');
  pg.text(5.85, 0.505, 6.5, 'TR', 'Table'); pg.text(5.8, 0.6, 6.5, 'TR', 'Number');
  pg.rect(6.18, 0.41, 0.76, 0.345, 1);
  pg.centered(6.56, 0.655, 13, 'HB', info.table.trim());
  pg.text(7.05, 0.505, 6.5, 'TR', 'First Letter of'); pg.text(7.2, 0.6, 6.5, 'TR', 'Last Name');
  pg.rect(7.67, 0.41, 0.33, 0.345, 1);
  pg.centered(7.835, 0.655, 13, 'HB', info.last.trim().charAt(0).toUpperCase());

  // Header tables: Date / Location on the left, Event / Deck Name / Deck Designer on the right
  pg.rect(1.87, 0.755, 3.28, 0.67, 1.25); pg.line(1.87, 1.09, 5.15, 1.09, 1); pg.line(2.63, 0.755, 2.63, 1.425, 1);
  pg.rect(5.15, 0.755, 2.85, 1.005, 1.25); pg.line(5.15, 1.09, 8.0, 1.09, 1); pg.line(5.15, 1.425, 8.0, 1.425, 1); pg.line(5.89, 0.755, 5.89, 1.76, 1);
  const label = (right: number, y: number, s: string) => pg.text(right - em(s) * 6.5 / 72 * 0.86, y, 6.5, 'TR', s);
  label(2.6, 0.95, 'Date:'); label(2.6, 1.285, 'Location:');
  label(5.86, 0.95, 'Event:'); label(5.86, 1.285, 'Deck Name:'); label(5.86, 1.62, 'Deck Designer:');
  pg.fit(2.71, 0.965, 10, 'H', info.date, 2.36);
  pg.fit(2.71, 1.3, 10, 'H', info.location, 2.36);
  pg.fit(5.97, 0.965, 10, 'H', info.event, 1.95);
  pg.fit(5.97, 1.3, 10, 'H', info.deck, 1.95);
  pg.fit(5.97, 1.635, 10, 'H', info.designer, 1.95);
  pg.text(0.5, 1.68, 12.5, 'TB', 'PRINT CLEARLY USING ENGLISH CARD NAMES');

  // Left strip, read bottom to top: Last Name, First Name, DCI # (one box per digit)
  pg.rect(0.37, 1.94, 0.34, 8.73, 1.25);
  for (let i = 1; i <= 10; i++) pg.line(0.37, 1.94 + i * 0.335, 0.71, 1.94 + i * 0.335, 0.75);
  pg.line(0.37, 5.69, 0.71, 5.69, 1.25); pg.line(0.37, 8.18, 0.71, 8.18, 1.25);
  pg.up(0.62, 5.64, 6.5, 'TI', 'DCI #:');
  pg.up(0.62, 8.13, 6.5, 'TI', 'First Name:');
  pg.up(0.62, 10.62, 6.5, 'TI', 'Last Name:');
  pg.fit(0.6, 7.5, 12, 'HB', info.first, 1.8, 7, true);
  pg.fit(0.6, 9.99, 12, 'HB', info.last, 1.8, 7, true);
  const dci = info.dci.trim();
  if (/^\d{1,10}$/.test(dci)) {
    // First digit in the bottom box, reading upward like the names.
    [...dci].forEach((d, k) => { const cy = 1.94 + (9 - k) * 0.335 + 0.1675; pg.up(0.595, cy + 0.042, 11, 'HB', d); });
  } else if (dci) pg.fit(0.6, 5.22, 8, 'HB', dci, 3.2, 5, true);

  // Main deck, main deck continued, sideboard
  pg.text(0.86, 2.07, 12, 'TB', 'Main Deck:');
  pg.text(0.86, 2.32, 10, 'TB', '# in deck:'); pg.text(1.69, 2.32, 10, 'TB', 'Card Name:');
  cardLines(pg, 0.86, 2.585, MAIN_LEFT, main.slice(0, MAIN_LEFT));
  pg.text(4.67, 2.07, 12, 'TB', 'Main Deck Continued:');
  pg.text(4.67, 2.32, 10, 'TB', '# in deck:'); pg.text(5.5, 2.32, 10, 'TB', 'Card Name:');
  cardLines(pg, 4.67, 2.585, MAIN_RIGHT, main.slice(MAIN_LEFT, MAIN_LEFT + MAIN_RIGHT));
  pg.text(4.67, 5.615, 12, 'TB', 'Sideboard:');
  pg.text(4.67, 5.85, 10, 'TB', '# in deck:'); pg.text(5.5, 5.85, 10, 'TB', 'Card Name:');
  cardLines(pg, 4.67, 6.08, SIDE_ROWS, side.slice(0, SIDE_ROWS));

  // Totals
  pg.text(4.67, 9.92, 10, 'TB', 'Total Number of Cards in Sideboard:');
  pg.rect(7.28, 9.64, 0.77, 0.3, 1);
  if (sideCount) pg.centered(7.665, 9.865, 13, 'HB', String(sideCount));
  pg.text(0.86, 10.67, 10, 'TB', 'Total Number of Cards in Main Deck:');
  pg.rect(3.48, 10.39, 0.77, 0.31, 1);
  if (mainCount) pg.centered(3.865, 10.62, 13, 'HB', String(mainCount));

  // For official use only
  pg.rect(4.44, 10.03, 3.61, 0.67, 1.25);
  for (let k = 1; k <= 3; k++) pg.line(4.44, 10.03 + k * 0.1675, 8.05, 10.03 + k * 0.1675, 0.75);
  pg.line(6.25, 10.03, 6.25, 10.7, 0.75);
  const rowY = (k: number) => 10.03 + k * 0.1675 + 0.11;
  pg.text(4.48, rowY(0), 5.5, 'TB', 'FOR OFFICAL USE ONLY'); pg.text(6.29, rowY(0), 5.5, 'TR', 'Main/SB:'); pg.text(7.4, rowY(0), 5.5, 'TR', '/');
  ['Deck Check Rd #:', 'Status:', 'Judge:'].forEach((s, k) => { pg.text(4.48, rowY(k + 1), 5.5, 'TR', s); pg.text(6.29, rowY(k + 1), 5.5, 'TR', s); });

  return writePdf(pg.ops.join('\n'), title);
}

/** Several pages, same fonts. */
export function writePdfPages(contents: string[], title: string): Uint8Array<ArrayBuffer> {
  const fontKeys = Object.keys(FONTS) as Font[];
  const n = contents.length;
  // 1 catalog, 2 pages, 3 info, 4.. fonts, then page/content pairs.
  const fontId = (i: number) => 4 + i;
  const first = 4 + fontKeys.length;
  const objs: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${contents.map((_, i) => `${first + 2 * i} 0 R`).join(' ')}] /Count ${n} >>`,
    `<< /Title (${winAnsi(title)}) /Producer (the75) >>`,
    ...fontKeys.map(k => `<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[k]} /Encoding /WinAnsiEncoding >>`),
  ];
  contents.forEach((c, i) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${first + 2 * i + 1} 0 R /Resources << /Font << ${fontKeys.map((k, j) => `/${k} ${fontId(j)} 0 R`).join(' ')} >> >> >>`);
    objs.push(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`);
  });
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

export function writePdf(content: string, title: string): Uint8Array<ArrayBuffer> {
  const fontKeys = Object.keys(FONTS) as Font[];
  const objs: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << ${fontKeys.map((k, i) => `/${k} ${6 + i} 0 R`).join(' ')} >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Title (${winAnsi(title)}) /Producer (the75) >>`,
    ...fontKeys.map(k => `<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[k]} /Encoding /WinAnsiEncoding >>`),
  ];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}
