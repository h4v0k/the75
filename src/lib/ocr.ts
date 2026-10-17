// Reads standings screenshots in the browser with Tesseract (served from /vendor/ocr/, copied in at build time
// by build.mjs). Nothing leaves the phone. Companion draws light text on dark art, and the viewer's own row in
// orange, so each image is reduced to its brightest color channel and inverted before reading; the orange
// row is found separately so the calculator knows which player is you.

declare global { interface Window { Tesseract?: any } }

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
  const bmp = await createImageBitmap(file);
  const scale = bmp.width < 1000 ? 1000 / bmp.width : bmp.width > 1600 ? 1600 / bmp.width : 1;
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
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
  const { data } = await worker.recognize(canvas);
  let meLine: string | null = null;
  if (orangeY !== null && Array.isArray(data?.lines)) {
    const hit = data.lines.find((l: any) => l.bbox && l.bbox.y0 - 6 <= orangeY && orangeY <= l.bbox.y1 + 6);
    meLine = hit?.text?.trim() || null;
  }
  return { text: String(data?.text || ''), meLine };
}

/** Whether this deploy has the reader's files. */
export async function ocrAvailable(): Promise<boolean> {
  // Missing files fall through to the app's index.html, so check that it really is the manifest.
  try { const j = await fetch(`${BASE}/manifest.json`).then(r => r.json()); return !!j?.ok; } catch { return false; }
}
