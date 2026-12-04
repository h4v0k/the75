// Uploads installers to the75's private R2 bucket and points the download links at them.
//   node desktop/scripts/publish.mjs windows <setup.exe> [<installer.msi>]
//   node desktop/scripts/publish.mjs mac <the75.dmg>
// Uses Wrangler: in CI with CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID; on your own computer after
// `npx wrangler login`. the75.gg/desktop/download/<windows|mac> then serves the new file (worker/desktop.js).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUCKET = 'the75-downloads';
const [platform, main, ...more] = process.argv.slice(2);
if (!['windows', 'mac'].includes(platform) || !main || !existsSync(main)) { console.error('usage: publish.mjs windows|mac <installer> [<msi>]'); process.exit(1); }
const here = path.dirname(fileURLToPath(import.meta.url));
const version = JSON.parse(readFileSync(path.join(here, '../src-tauri/tauri.conf.json'), 'utf8')).version;
const build = process.env.GITHUB_RUN_NUMBER || new Date().toISOString().slice(0, 16).replace(/\D/g, '');
// stderr is captured (to tell "no such file" from a real failure) and then shown, so warnings aren't lost.
const wrangler = (...args) => {
  const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', 'wrangler@4', ...args], { stdio: ['ignore', 'inherit', 'pipe'], shell: process.platform === 'win32', encoding: 'utf8' });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error || r.status !== 0) { const e = new Error(`wrangler ${args.slice(0, 3).join(' ')} failed`); e.stderr = r.stderr || String(r.error || ''); throw e; }
};

const put = file => {
  const name = path.basename(file).replace(/\s+/g, '-');
  const key = `desktop/${version}-${build}/${name}`;
  // Installer names have spaces ("the75 Desktop_…"); upload a copy without, so no shell can split the path.
  const plain = path.join(tmpdir(), name);
  copyFileSync(file, plain);
  wrangler('r2', 'object', 'put', `${BUCKET}/${key}`, '--file', plain, '--content-type', 'application/octet-stream', '--remote');
  return { version, build, key, name, size: statSync(file).size, at: new Date().toISOString() };
};

const tmp = path.join(tmpdir(), `the75-latest-${Date.now()}.json`);
let latest = {};
try { wrangler('r2', 'object', 'get', `${BUCKET}/desktop/latest.json`, '--file', tmp, '--remote'); latest = JSON.parse(readFileSync(tmp, 'utf8')); }
catch (e) {
  // Start a new file only when there truly isn't one; any other failure stops here, so the other platform's
  // download link is never dropped.
  const msg = String(e?.stderr || e?.message || e);
  if (!/specified key does not exist|NoSuchKey/i.test(msg)) { console.error(msg); console.error('Couldn’t read latest.json; nothing was published.'); process.exit(1); }
  console.log('no latest.json yet; starting one');
}
const entry = put(main);
const extra = {};
for (const f of more) if (/\.msi$/i.test(f) && existsSync(f)) extra.msi = put(f); // an unmatched glob arrives as "*.msi"
latest[platform] = Object.keys(extra).length ? { ...entry, extra } : entry;
writeFileSync(tmp, JSON.stringify(latest, null, 2));
wrangler('r2', 'object', 'put', `${BUCKET}/desktop/latest.json`, '--file', tmp, '--content-type', 'application/json', '--remote');
console.log(`published ${platform} ${version} (build ${build}): https://the75.gg/desktop/download/${platform}`);
