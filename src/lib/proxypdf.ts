// Proxy sheets: card images at true size (2.5 × 3.5 in), nine to a US Letter page, as a PDF with no libraries.
// The JPEGs from Scryfall go in as they are (DCTDecode), so nothing is re-compressed.

/** Width and height from a JPEG's frame header, or null if it isn't a JPEG we can read. */
export function jpegSize(b: Uint8Array): { w: number; h: number; c: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], c: b[i + 9] };
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

const enc = (s: string) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff; return u; };
const CARD_W = 2.5 * 72, CARD_H = 3.5 * 72, PAGE_W = 612, PAGE_H = 792;
const X0 = (PAGE_W - 3 * CARD_W) / 2, Y0 = (PAGE_H - 3 * CARD_H) / 2;

/** One entry per printed card (repeat an image for more copies). Missing images print as an outlined name box. */
export function proxyPdf(cards: { jpeg: Uint8Array | null; name: string }[], title = 'Proxies'): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const push = (u: Uint8Array) => { chunks.push(u); length += u.length; };
  const obj = (id: number, parts: (string | Uint8Array)[]) => { offsets[id] = length; push(enc(`${id} 0 obj\n`)); for (const p of parts) push(typeof p === 'string' ? enc(p) : p); push(enc('\nendobj\n')); };

  // Distinct images become one XObject each.
  const images = new Map<Uint8Array, number>();
  const pages = Math.max(1, Math.ceil(cards.length / 9));
  // Object ids: 1 catalog, 2 pages, 3 font, 4 info, then images, then page/content pairs.
  let next = 5;
  for (const c of cards) if (c.jpeg && jpegSize(c.jpeg) && !images.has(c.jpeg)) images.set(c.jpeg, next++);
  const pageIds: number[] = [];
  for (let p = 0; p < pages; p++) { pageIds.push(next); next += 2; }

  push(enc('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${pages} >>`]);
  obj(3, ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
  const safe = title.replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  obj(4, [`<< /Title (${safe}) /Producer (the75) >>`]);
  for (const [jpeg, id] of images) {
    const { w, h, c } = jpegSize(jpeg)!;
    const cs = c === 1 ? '/DeviceGray' : c === 4 ? '/DeviceCMYK /Decode [1 0 1 0 1 0 1 0]' : '/DeviceRGB';
    obj(id, [`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream']);
  }
  for (let p = 0; p < pages; p++) {
    const ops: string[] = [];
    const xobjs: string[] = [];
    cards.slice(p * 9, p * 9 + 9).forEach((c, k) => {
      const col = k % 3, row = Math.floor(k / 3);
      const x = X0 + col * CARD_W, y = PAGE_H - Y0 - (row + 1) * CARD_H;
      const id = c.jpeg ? images.get(c.jpeg) : undefined;
      if (id) { ops.push(`q ${CARD_W} 0 0 ${CARD_H} ${x.toFixed(2)} ${y.toFixed(2)} cm /I${id} Do Q`); if (!xobjs.includes(`/I${id} ${id} 0 R`)) xobjs.push(`/I${id} ${id} 0 R`); }
      else {
        const name = c.name.replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, '');
        ops.push(`0.6 G 1 w ${x + 6} ${y + 6} ${CARD_W - 12} ${CARD_H - 12} re S BT /F 11 Tf 0 g ${x + 14} ${y + CARD_H - 30} Td (${name}) Tj ET`);
      }
    });
    // Light cut lines along the grid.
    ops.push('0.75 G 0.25 w');
    const n = Math.min(9, cards.length - p * 9), rows = Math.ceil(n / 3);
    for (let r = 0; r <= rows; r++) { const y = PAGE_H - Y0 - r * CARD_H; ops.push(`${X0 - 18} ${y} m ${X0 - 4} ${y} l S ${X0 + 3 * CARD_W + 4} ${y} m ${X0 + 3 * CARD_W + 18} ${y} l S`); }
    for (let c = 0; c <= 3; c++) { const x = X0 + c * CARD_W; ops.push(`${x} ${PAGE_H - Y0 + 4} m ${x} ${PAGE_H - Y0 + 18} l S ${x} ${PAGE_H - Y0 - rows * CARD_H - 4} m ${x} ${PAGE_H - Y0 - rows * CARD_H - 18} l S`); }
    const content = ops.join('\n');
    const pid = pageIds[p];
    obj(pid, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${pid + 1} 0 R /Resources << /Font << /F 3 0 R >> /XObject << ${xobjs.join(' ')} >> >> >>`]);
    obj(pid + 1, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
  }
  const xref = length;
  let x = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) x += String(offsets[i] ?? 0).padStart(10, '0') + ' 00000 n \n';
  x += `trailer\n<< /Size ${next} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  push(enc(x));
  const out = new Uint8Array(length);
  let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
