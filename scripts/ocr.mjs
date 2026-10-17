// Copies the screenshot reader (Tesseract, run in the browser by the Top 8 calculator) into dist/vendor/ocr/.
// Called from build.mjs. Never fails the build: without these files the calculator still works from pasted text.
import { mkdir, copyFile, readdir, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const dirOf = (pkg) => { try { return path.dirname(require.resolve(`${pkg}/package.json`)); } catch { return null; } };

export async function vendorOcr(out) {
  const dest = `${out}/vendor/ocr`;
  try {
    const js = dirOf('tesseract.js'), core = dirOf('tesseract.js-core');
    if (!js || !core) { console.warn('ocr: tesseract.js not installed, screenshot reading off'); return; }
    await mkdir(dest, { recursive: true });
    for (const f of ['tesseract.min.js', 'worker.min.js']) await copyFile(path.join(js, 'dist', f), path.join(dest, f));
    const cores = (await readdir(core)).filter(f => /^tesseract-core.*\.wasm\.js$/.test(f));
    if (!cores.length) throw new Error('no tesseract-core files');
    for (const f of cores) await copyFile(path.join(core, f), path.join(dest, f));
    // English model: from the npm data package when present, else tessdata_fast on GitHub.
    let gzip = false;
    const data = dirOf('@tesseract.js-data/eng');
    const gz = data && ['4.0.0_best_int', '4.0.0'].map(d => path.join(data, d, 'eng.traineddata.gz')).find(f => existsSync(f));
    if (gz) { await copyFile(gz, path.join(dest, 'eng.traineddata.gz')); gzip = true; }
    else {
      const res = await fetch('https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata');
      if (!res.ok) throw new Error(`model download ${res.status}`);
      await writeFile(path.join(dest, 'eng.traineddata'), Buffer.from(await res.arrayBuffer()));
    }
    const model = path.join(dest, gzip ? 'eng.traineddata.gz' : 'eng.traineddata');
    if ((await stat(model)).size < 500_000) throw new Error('model file too small');
    await writeFile(path.join(dest, 'manifest.json'), JSON.stringify({ ok: true, gzip, cores }));
    console.log(`ocr: vendored ${cores.length} core files, model ${gzip ? 'gz' : 'raw'}`);
  } catch (e) {
    console.warn('ocr: skipped,', e.message);
  }
}
