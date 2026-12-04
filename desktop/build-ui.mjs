// Builds the app's UI (ui/) into dist/, which Tauri packs into the app. `--watch` rebuilds on change and serves
// dist/ on http://localhost:1420 for `tauri dev`.
// The UI uses the site's own code for card data, decklists and tournament data (../src/lib), and its styles.
import * as esbuild from 'esbuild';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = path.join(here, 'dist');
const watch = process.argv.includes('--watch');
// One React for everything, including any site file that imports it.
const mod = name => { for (const dir of [path.join(here, 'node_modules', name), path.join(root, 'node_modules', name)]) if (existsSync(dir)) return dir; return name; };

async function build() {
  await rm(out, { recursive: true, force: true });
  await mkdir(path.join(out, 'assets'), { recursive: true });
  const res = await esbuild.build({
    entryPoints: { main: path.join(here, 'ui/main.tsx'), overlay: path.join(here, 'ui/overlay.tsx'), stream: path.join(here, 'ui/stream.tsx') },
    bundle: true, splitting: true, format: 'esm', minify: !watch, sourcemap: watch, target: ['es2021', 'chrome105', 'safari15'],
    jsx: 'automatic', outdir: path.join(out, 'assets'), entryNames: '[name]-[hash]', chunkNames: 'chunks/[name]-[hash]', metafile: true,
    alias: { react: mod('react'), 'react-dom': mod('react-dom') },
    nodePaths: [path.join(here, 'node_modules'), path.join(root, 'node_modules')],
    define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
    logLevel: 'warning',
  });
  const sheets = [path.join(root, 'src/styles.css')];
  const extra = path.join(root, 'src/styles');
  if (existsSync(extra)) for (const f of (await readdir(extra)).filter(f => f.endsWith('.css')).sort()) sheets.push(path.join(extra, f));
  sheets.push(path.join(here, 'ui/app.css'));
  const css = (await Promise.all(sheets.map(f => readFile(f, 'utf8')))).join('\n');
  const cssOut = watch ? css : (await esbuild.transform(css, { loader: 'css', minify: true })).code;
  const cssName = `app-${createHash('sha1').update(cssOut).digest('hex').slice(0, 8)}.css`;
  await writeFile(path.join(out, 'assets', cssName), cssOut);
  const entry = name => '/' + path.relative(out, Object.entries(res.metafile.outputs).find(([, o]) => o.entryPoint?.endsWith(`ui/${name}.tsx`))[0]).replace(/\\/g, '/');
  for (const [page, js] of [['index', 'main'], ['overlay', 'overlay'], ['stream', 'stream']]) {
    const html = (await readFile(path.join(here, `ui/${page}.html`), 'utf8')).replace('%CSS%', `/assets/${cssName}`).replace('%JS%', entry(js));
    await writeFile(path.join(out, `${page}.html`), html);
  }
  console.log(`desktop ui: built ${entry('main')} and ${entry('overlay')}`);
}

await build();
if (watch) {
  const { watch: fsWatch } = await import('node:fs');
  let t;
  for (const dir of [path.join(here, 'ui'), path.join(here, 'core'), path.join(root, 'src')]) fsWatch(dir, { recursive: true }, () => { clearTimeout(t); t = setTimeout(() => build().catch(e => console.error(e.message)), 150); });
  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.map': 'application/json' };
  http.createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(out, p === '/' ? 'index.html' : p);
    try { const body = await readFile(file); res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); res.end(body); }
    catch { res.writeHead(404); res.end('not found'); }
  }).listen(1420, () => console.log('serving http://localhost:1420'));
}
