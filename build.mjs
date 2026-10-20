// Builds the site into dist/. `node build.mjs --serve` rebuilds on change and serves on :5173.
import * as esbuild from 'esbuild';
import { mkdir, readFile, readdir, writeFile, cp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { vendorOcr } from './scripts/ocr.mjs';
import { writeCardSeo } from './scripts/seo-cards.mjs';

const serve = process.argv.includes('--serve');
const out = 'dist';

/** A short hash of every file under dir (names and contents, in a fixed order), skipping `skip`. */
async function hashDir(dir, skip = []) {
  const h = createHash('sha1');
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)))
    .filter(f => !skip.includes(f)).sort();
  for (const f of files) h.update(f + '\0').update(await readFile(path.join(dir, f))).update('\0');
  return h.digest('hex').slice(0, 10);
}

async function build() {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  // The cast-odds web worker is its own file; the app gets its hashed name through a define.
  const wres = await esbuild.build({
    entryPoints: ['src/workers/odds.ts'],
    bundle: true, minify: !serve, format: 'iife', target: ['es2020', 'safari15'],
    outdir: `${out}/assets`, entryNames: 'odds-worker-[hash]', metafile: true, logLevel: 'warning',
  });
  const workerFile = '/' + path.relative(out, Object.keys(wres.metafile.outputs).find(f => f.endsWith('.js')));
  const result = await esbuild.build({
    entryPoints: ['src/main.tsx'],
    bundle: true,
    minify: !serve,
    splitting: true,
    sourcemap: serve,
    format: 'esm',
    target: ['es2020', 'safari15'],
    jsx: 'automatic',
    outdir: `${out}/assets`,
    entryNames: '[name]-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    metafile: true,
    define: { 'process.env.NODE_ENV': JSON.stringify(serve ? 'development' : 'production'), __ODDS_WORKER__: JSON.stringify(workerFile) },
    logLevel: 'warning',
  });
  // src/styles.css first, then any extra sheets in src/styles/ (alphabetical).
  const extra = existsSync('src/styles') ? (await readdir('src/styles')).filter(f => f.endsWith('.css')).sort() : [];
  const css = [await readFile('src/styles.css', 'utf8'), ...(await Promise.all(extra.map(f => readFile(`src/styles/${f}`, 'utf8'))))].join('\n');
  const cssOut = serve ? css : (await esbuild.transform(css, { loader: 'css', minify: true })).code;
  const cssName = `styles-${createHash('sha1').update(cssOut).digest('hex').slice(0, 8)}.css`;
  await writeFile(`${out}/assets/${cssName}`, cssOut);
  const js = Object.entries(result.metafile.outputs).find(([f, o]) => o.entryPoint === 'src/main.tsx')[0];
  const html = (await readFile('index.html', 'utf8'))
    .replace('%CSS%', `/assets/${cssName}`)
    .replaceAll('%JS%', '/' + path.relative(out, js));
  // Card data from scripts/cards.mjs goes in a folder named after its build time, so browsers can cache it forever.
  let dataVer = 'none';
  if (existsSync('data-build/meta.json')) {
    const meta = JSON.parse(await readFile('data-build/meta.json', 'utf8'));
    // Named after the data itself (not the build time), so deploys that don't change the cards keep the same
    // folder and pages already open in someone's browser keep working.
    dataVer = await hashDir('data-build', ['meta.json']);
    await cp('data-build', `${out}/data/v/${dataVer}`, { recursive: true });
    await writeFile(`${out}/data/manifest.json`, JSON.stringify({ v: dataVer, ...meta }));
  } else console.warn('no card data: run `node scripts/cards.mjs` first');
  const page = html.replace('%DATA%', dataVer);
  await writeFile(`${out}/index.html`, page);
  await cp('public', out, { recursive: true });
  if (!serve) await vendorOcr(out);
  // Card pages for search engines (worker/seo.js) and their sitemap; asks MetaScout who plays each card.
  if (!serve) await writeCardSeo(out);
  // The CSP allows only the one inline script (theme + data version) by hash, and its text changes with each build.
  const inline = page.match(/<script>([\s\S]*?)<\/script>/);
  if (!inline) throw new Error('index.html has no inline <script> to hash for the CSP');
  const headersFile = `${out}/_headers`;
  await writeFile(headersFile, (await readFile(headersFile, 'utf8')).replaceAll('%CSP_SCRIPT_HASH%', `'sha256-${createHash('sha256').update(inline[1]).digest('base64')}'`));
  console.log(`built ${js} (${(result.metafile.outputs[js].bytes / 1024).toFixed(0)} KB)`);
}

await build();

if (serve) {
  const { watch } = await import('node:fs');
  let t; watch('src', { recursive: true }, () => { clearTimeout(t); t = setTimeout(() => build().catch(e => console.error(e.message)), 100); });
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.map': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
  http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(out, p);
    try { await readFile(file); } catch { file = path.join(out, 'index.html'); }
    if (p === '/') file = path.join(out, 'index.html');
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end('not found'); }
  }).listen(5173, () => console.log('serving http://localhost:5173'));
}
