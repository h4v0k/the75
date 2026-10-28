// Lists every string passed to t() / tn() in src/ and checks each has a translation in src/i18n/<lang>.ts.
//   node scripts/i18n-check.mjs            report missing (exit 1 if any)
//   node scripts/i18n-check.mjs --missing  print the missing English strings as JSON, for translating
// tests/unit.mjs runs the same check, so a new UI string can't ship untranslated.
import { readFile, readdir } from 'node:fs/promises';
import { build } from 'esbuild';

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...await walk(p));
    else if (/\.(tsx?|jsx?)$/.test(e.name) && !p.includes('/i18n/')) out.push(p);
  }
  return out;
}

const STR = String.raw`'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"`;
const ESC = { n: '\n', t: '\t', r: '\r' };
const unq = (a, b) => (a ?? b).replace(/\\(.)/g, (_, c) => ESC[c] ?? c);

/** Every English string given to t() or tn() in the source text. */
export function extract(src) {
  const out = new Set();
  for (const m of src.matchAll(new RegExp(String.raw`\bt\(\s*(?:${STR})`, 'g'))) out.add(unq(m[1], m[2]));
  for (const m of src.matchAll(new RegExp(String.raw`\btn\(\s*[^,]+?,\s*(?:${STR})\s*,\s*(?:${STR})`, 'g'))) { out.add(unq(m[1], m[2])); out.add(unq(m[3], m[4])); }
  return out;
}

export async function allStrings(root = 'src') {
  const all = new Map();
  for (const f of await walk(root)) {
    const src = await readFile(f, 'utf8');
    if (!/from '(\.\.?\/)+(lib\/)?i18n'/.test(src) && !f.endsWith('lib/i18n.ts')) continue;
    for (const s of extract(src)) { if (!all.has(s)) all.set(s, []); all.get(s).push(f); }
  }
  return all;
}

export async function loadDict(lang) {
  const r = await build({ entryPoints: [`src/i18n/${lang}.ts`], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error' });
  return (await import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].text).toString('base64'))).default;
}

export async function missing(lang = 'ja') {
  const [all, dict] = await Promise.all([allStrings(), loadDict(lang)]);
  return [...all.keys()].filter(s => !(s in dict)).sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = await missing('ja');
  if (process.argv.includes('--missing')) console.log(JSON.stringify(m, null, 1));
  else { console.log(m.length ? `${m.length} strings have no Japanese translation:\n` + m.map(s => '  ' + s).join('\n') : 'All strings translated.'); process.exit(m.length ? 1 : 0); }
}
