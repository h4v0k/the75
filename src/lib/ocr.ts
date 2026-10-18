// Reads standings screenshots in the browser with Tesseract (served from /vendor/ocr/, copied in at build time
// by build.mjs). Nothing leaves the phone. Companion draws light text on dark art, and the viewer's own row in
// orange, so each image is reduced to its brightest color channel and inverted before reading; the orange
// row is found separately so the calculator knows which player is you.

declare global { interface Window { Tesseract?: any } }

/** Gives a canvas's memory back. iPhone Safari caps the total canvas memory a page may hold, and once that's
 *  used up new canvases silently come out black, so every canvas here is released as soon as it's read. */
export const freeCanvas = (c: HTMLCanvasElement | null | undefined) => { if (c) { c.width = 0; c.height = 0; } };

/** A decoded image ready to draw. `close` lets go of its memory. */
export type Decoded = { src: CanvasImageSource; width: number; height: number; close: () => void };

/** Whether a decoded image has any light in it (a 24×24 copy is enough to tell). */
function hasLight(src: CanvasImageSource, width: number, height: number): boolean {
  if (!width || !height) return false;
  const c = document.createElement('canvas'); c.width = 24; c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data; freeCanvas(c);
  let top = 0; for (let i = 0; i < d.length; i += 4) top = Math.max(top, d[i], d[i + 1], d[i + 2]);
  return top >= 12;
}

/** Decodes an image file. Safari's fast decoder (createImageBitmap) hands back an all-black picture for some
 *  files, so a blank result is decoded again the way the page shows images (an <img>), which Safari handles for
 *  every format it can display. Returns null if both come out blank. */
export async function decodeImage(file: Blob): Promise<Decoded | null> {
  try {
    const bmp = await createImageBitmap(file);
    if (hasLight(bmp, bmp.width, bmp.height)) return { src: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close?.() };
    bmp.close?.();
  } catch { /* try the other way */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (hasLight(img, img.naturalWidth, img.naturalHeight)) return { src: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch { /* undecodable */ }
  URL.revokeObjectURL(url);
  return null;
}
const BLANK = 'Your browser couldn’t open that image (it came out blank). Try saving it as a PNG or JPEG screenshot and import that.';
async function mustDecode(file: Blob): Promise<Decoded> { const d = await decodeImage(file); if (!d) throw new Error(BLANK); return d; }

const BASE = '/vendor/ocr';
let loading: Promise<any> | null = null;

function loadScript(): Promise<any> {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = `${BASE}/tesseract.min.js`;
    s.onload = () => window.Tesseract ? ok(window.Tesseract) : fail(new Error('Screenshot reader failed to start.'));
    s.onerror = () => fail(new Error('Screenshot reader is not available on this site yet.'));
    document.head.appendChild(s);
  });
}

async function getWorker(onProgress?: (p: number) => void) {
  if (!loading) loading = (async () => {
    const T = await loadScript();
    const info = await fetch(`${BASE}/manifest.json`).then(r => r.json()).catch(() => null);
    if (!info?.ok) throw new Error('Screenshot reader is not available on this site yet.');
    const worker = await T.createWorker('eng', 1, {
      workerPath: `${BASE}/worker.min.js`,
      corePath: BASE,
      langPath: BASE,
      gzip: !!info.gzip,
      workerBlobURL: false,
      logger: (m: any) => { if (m?.status === 'recognizing text' && typeof m.progress === 'number') progressCb?.(m.progress); },
    });
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '0' });
    return worker;
  })().catch(e => { loading = null; throw e; });
  progressCb = onProgress;
  return loading;
}
let progressCb: ((p: number) => void) | undefined;

/** Bright text → black on white; the orange "you" row included. Returns the canvas and the y-centre of the orange row. */
async function prepare(file: Blob): Promise<{ canvas: HTMLCanvasElement; orangeY: number | null }> {
  const bmp = await mustDecode(file);
  const scale = bmp.width < 1000 ? 1000 / bmp.width : bmp.width > 1600 ? 1600 / bmp.width : 1;
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp.src, 0, 0, w, h);
  bmp.close();
  const img = g.getImageData(0, 0, w, h), d = img.data;
  const rowOrange = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = d[i], gg = d[i + 1], b = d[i + 2];
      if (r > 170 && gg > 60 && gg < 150 && b < 100 && r - b > 110) rowOrange[y]++;
      const v = 255 - Math.max(r, gg, b);
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
  g.putImageData(img, 0, 0);
  // The densest band of orange text pixels (ignoring the very top where app icons sit).
  let best = 0, at: number | null = null;
  const win = Math.max(8, Math.round(h / 120));
  let run = 0;
  for (let y = 0; y < h; y++) {
    run += rowOrange[y] - (y >= win ? rowOrange[y - win] : 0);
    if (y > h * 0.12 && run > best) { best = run; at = y - win / 2; }
  }
  return { canvas: c, orangeY: best > w * 0.15 ? at : null };
}

export type OcrOut = { text: string; meLine: string | null };

/** OCR one screenshot. `meLine` is the text of the highlighted (orange) row, if there is one. */
export async function readScreenshot(file: Blob, onProgress?: (p: number) => void): Promise<OcrOut> {
  const [{ canvas, orangeY }, worker] = await Promise.all([prepare(file), getWorker(onProgress)]);
  progressCb = onProgress;
  await worker.setParameters({ tessedit_pageseg_mode: '6' });
  const { data } = await worker.recognize(canvas).finally(() => freeCanvas(canvas));
  let meLine: string | null = null;
  if (orangeY !== null && Array.isArray(data?.lines)) {
    const hit = data.lines.find((l: any) => l.bbox && l.bbox.y0 - 6 <= orangeY && orangeY <= l.bbox.y1 + 6);
    meLine = hit?.text?.trim() || null;
  }
  return { text: String(data?.text || ''), meLine };
}

/** Decklist screenshots (see deckshot.ts): dark text on white, two columns, often a card picture on the side.
 *  Small images are enlarged (OCR misreads small text badly), each pixel becomes its darkest channel so
 *  coloured text stays dark, and pictures are blanked out so their rules text isn't read as cards. */
async function prepareList(file: Blob, blank = true): Promise<HTMLCanvasElement> {
  const bmp = await mustDecode(file);
  // Phone screenshots of a post (X in dark mode, say) are mostly app around a small decklist panel: cut down to
  // the panel, so the dark app doesn't make us treat the list as dark mode and its text is enlarged properly.
  const box = blank ? lightPanel(bmp) : { x: 0, y: 0, w: bmp.width, h: bmp.height };
  // Card-picture layouts: names are tiny title bars, so enlarge more and keep plain brightness (no inverting).
  const scale = !blank ? Math.min(4000 / box.w, box.w < 1300 ? 2600 / box.w : 2) : box.w < 1800 ? 1800 / box.w : box.w > 2600 ? 2600 / box.w : 1;
  const w = Math.round(box.w * scale), h = Math.round(box.h * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp.src, box.x, box.y, box.w, box.h, 0, 0, w, h);
  bmp.close();
  const img = g.getImageData(0, 0, w, h), d = img.data;
  if (!blank) {
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    g.putImageData(img, 0, 0);
    return c;
  }
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) { const v = Math.min(d[i], d[i + 1], d[i + 2]); d[i] = d[i + 1] = d[i + 2] = v; if (v < 110) dark++; }
  // Dark-mode screenshots: flip to dark text on light.
  if (dark > (w * h) / 2) for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255 - d[i];
  if (blank) blankPictures(d, w, h);
  g.putImageData(img, 0, 0);
  return c;
}

/** The biggest light (white-background) panel in an image, or the whole image if there isn't a clear one. */
function lightPanel(bmp: Decoded): { x: number; y: number; w: number; h: number } {
  const W = bmp.width, H = bmp.height, whole = { x: 0, y: 0, w: W, h: H };
  const k = Math.min(1, 600 / W), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp.src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  freeCanvas(c);
  const light = (x: number, y: number) => { const i = (y * w + x) * 4; return Math.min(d[i], d[i + 1], d[i + 2]) > 200; };
  const rows = Array.from({ length: h }, (_, y) => { let n = 0; for (let x = 0; x < w; x++) if (light(x, y)) n++; return n / w; });
  const [y0, y1] = longestRun(rows, 0.5, 3);
  if (y1 - y0 < h * 0.12) return whole;
  const cols = Array.from({ length: w }, (_, x) => { let n = 0; for (let y = y0; y <= y1; y++) if (light(x, y)) n++; return n / (y1 - y0 + 1); });
  const [x0, x1] = longestRun(cols, 0.3, 8);
  if (x1 - x0 < w * 0.3) return whole;
  // A light panel that's nearly the whole image: nothing to cut.
  if ((y1 - y0) > h * 0.9 && (x1 - x0) > w * 0.9) return whole;
  const pad = 4;
  const X0 = Math.max(0, x0 - pad), Y0 = Math.max(0, y0 - pad), X1 = Math.min(w - 1, x1 + pad), Y1 = Math.min(h - 1, y1 + pad);
  return { x: Math.floor(X0 / k), y: Math.floor(Y0 / k), w: Math.min(W, Math.ceil((X1 - X0 + 1) / k)), h: Math.min(H, Math.ceil((Y1 - Y0 + 1) / k)) };
}
/** The longest stretch of values above `min`, allowing short dips of up to `gap`. */
function longestRun(v: number[], min: number, gap: number): [number, number] {
  let best: [number, number] = [0, -1], start = -1, end = -1, miss = 0;
  for (let i = 0; i <= v.length + gap; i++) {
    if (i < v.length && v[i] > min) { if (start < 0) start = i; end = i; miss = 0; }
    else if (start >= 0 && ++miss > gap) { if (end - start > best[1] - best[0]) best = [start, end]; start = -1; }
  }
  return best;
}

/** Whites out large blocks with little white in them: card pictures, avatars, buttons. Text is mostly white. */
function blankPictures(d: Uint8ClampedArray, w: number, h: number) {
  const B = Math.max(12, Math.round(w / 90)), bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const pic = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let tot = 0, white = 0;
    for (let y = by * B; y < Math.min(h, by * B + B); y += 2) for (let x = bx * B; x < Math.min(w, bx * B + B); x += 2) { tot++; if (d[(y * w + x) * 4] > 215) white++; }
    pic[by * bw + bx] = tot && white / tot < 0.45 ? 1 : 0;
  }
  const seen = new Uint8Array(bw * bh);
  for (let s = 0; s < pic.length; s++) {
    if (!pic[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1;
    let n = 0, x0 = bw, y0 = bh, x1 = 0, y1 = 0;
    while (stack.length) {
      const k = stack.pop()!, x = k % bw, y = (k / bw) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const j = ny * bw + nx;
        if (pic[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (n < 40) continue;
    for (let y = y0 * B; y < Math.min(h, (y1 + 1) * B); y++) for (let x = x0 * B; x < Math.min(w, (x1 + 1) * B); x++) { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; }
  }
}

/** OCR a decklist screenshot: the raw text, for parseDeckShot. */
export async function readListShot(file: Blob, onProgress?: (p: number) => void, opts: { keepPictures?: boolean; sparse?: boolean } = {}): Promise<string> {
  // keepPictures: for card-picture layouts, where the names are printed on the pictures themselves.
  const [canvas, worker] = await Promise.all([prepareList(file, !opts.keepPictures), getWorker(onProgress)]);
  progressCb = onProgress;
  // Column-aware reading for lists. Card pictures get a second, sparse-text pass too: their names are scattered
  // title bars, and each pass catches names the other misses.
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '4' });
    const { data } = await worker.recognize(canvas);
    // sparse: false is the quick read used for a picture layout's header (event number, player, record).
    if (!opts.keepPictures || opts.sparse === false) return String(data?.text || '');
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    const sparse = await worker.recognize(canvas);
    return `${data?.text || ''}\n${sparse.data?.text || ''}`;
  } finally { freeCanvas(canvas); }
}

/** Whether this deploy has the reader's files. */
export async function ocrAvailable(): Promise<boolean> {
  // Missing files fall through to the app's index.html, so check that it really is the manifest.
  try { const j = await fetch(`${BASE}/manifest.json`).then(r => r.json()); return !!j?.ok; } catch { return false; }
}
