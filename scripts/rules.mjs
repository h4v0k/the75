// Builds the Comprehensive Rules the site hosts at /rules, from the plain-text file Wizards publishes.
//
//   node scripts/rules.mjs                  download the current file (found on magic.wizards.com/en/rules) and
//                                           build from it, or from the stored copy when that is newer or the
//                                           download fails
//   node scripts/rules.mjs --refresh        download only, and replace the stored copy when the download is a
//                                           newer version that parses cleanly (the daily workflow runs this)
//   node scripts/rules.mjs --file cr.txt    build from a local file instead
//   CR_URL=https://… node scripts/rules.mjs download that file
//
// The stored copy (data-src/comprehensive-rules.txt) is in the repository, so the site never depends on Wizards'
// servers being up during a build.
// Output (data-build/, so it ships with the card data):
//   rules.json      { effective, source, sections, chapters, rules, glossary }, loaded only by the /rules pages
//   rules-kw.json   keyword and keyword-action names → rule number (702.x and 701.x), for card pages
// The build never fails because of the rules: if neither copy can be read, rules.json says so and /rules links to
// Wizards instead.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const OUT = process.env.RULES_OUT || 'data-build';
const STORED = 'data-src/comprehensive-rules.txt';
// Wizards' CDN turns away some bot user agents, so this looks like a browser and still names the site.
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; the75/1.0; +https://the75.gg)', Accept: 'text/html,text/plain,*/*' };
const RULES_PAGE = 'https://magic.wizards.com/en/rules';
// Used when the rules page can't be read. Update it when a new version comes out; the build log says which file it used.
const LAST_KNOWN = 'https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt';

/** Bytes → text: UTF-8 normally, Windows-1252 for the older files that use it. */
export function decode(buf) {
  let t = new TextDecoder('utf-8').decode(buf);
  if ((t.match(/�/g) || []).length > 5) t = new TextDecoder('windows-1252').decode(buf);
  return t.replace(/^﻿/, '');
}

/**
 * The current .txt's URL from the rules page HTML, or null. The file names have a space in them
 * ("MagicCompRules 20260619.txt"), and the page may only link the PDF and Word files, which share the .txt's
 * name, so those are turned into the .txt link.
 */
export function findTxtLink(html) {
  const text = html.replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const links = [...text.matchAll(/https?:\/\/media\.wizards\.com\/[^"'<>]+?\.(txt|pdf|docx)\b/gi)].map(m => m[0]);
  const pick = links.find(l => /\.txt$/i.test(l)) || links.find(l => /MagicCompRules/i.test(l))?.replace(/\.(pdf|docx)$/i, '.txt');
  if (!pick) return null;
  try { return encodeURI(decodeURI(pick)); } catch { return encodeURI(pick); }
}

/** Parses the Comprehensive Rules text. Throws if it doesn't look like the rules. */
export function parseRules(text, source = '', { min = 50 } = {}) {
  const lines = text.replace(/\r\n?/g, '\n').split(/[\n\u2028\u2029]/).map(l => l.replace(/\s+$/, ''));
  const effective = (text.match(/effective as of ([A-Z][a-z]+ \d{1,2}, \d{4})/) || [])[1] || '';
  // The contents list repeats every heading, so the body starts at the second "1. Game Concepts"
  // and the glossary at the last "Glossary" before the last "Credits".
  const firstHeads = lines.reduce((a, l, i) => (/^1\. Game Concepts$/.test(l) ? [...a, i] : a), []);
  const start = firstHeads[1] ?? firstHeads[0];
  let credits = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i] === 'Credits') { credits = i; break; }
  let gloss = -1;
  for (let i = (credits > 0 ? credits : lines.length) - 1; i > start; i--) if (lines[i] === 'Glossary') { gloss = i; break; }
  if (start == null || gloss < 0) throw new Error('not the Comprehensive Rules (no body or glossary found)');

  const sections = [], chapters = [], rules = [];
  let last = null;
  for (let i = start; i < gloss; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    let m;
    if ((m = l.match(/^(\d)\. (.+)$/))) { sections.push([m[1], m[2]]); last = null; continue; }
    if ((m = l.match(/^(\d{3})\. (.+)$/))) { chapters.push([m[1], m[2]]); last = null; continue; }
    if ((m = l.match(/^(\d{3}\.\d+[a-z]?)\.? (.+)$/))) { last = [m[1], m[2], []]; rules.push(last); continue; }
    if (!last) continue;
    if (/^Example:/.test(l)) last[2].push(l.replace(/^Example:\s*/, ''));
    else if (last[2].length) last[2][last[2].length - 1] += '\n' + l;
    else last[1] += '\n' + l;
  }
  const glossary = [];
  let block = [];
  const flush = () => { if (block.length >= 2) glossary.push([block[0], block.slice(1).join('\n')]); block = []; };
  for (let i = gloss + 1; i < (credits > gloss ? credits : lines.length); i++) {
    const l = lines[i].trim();
    if (!l) flush(); else block.push(l);
  }
  flush();
  if (rules.length < min) throw new Error(`only ${rules.length} rules parsed`);
  return { effective, source, sections, chapters, rules: rules.map(r => (r[2].length ? r : [r[0], r[1]])), glossary };
}

/** Keyword abilities (702) and keyword actions (701): their name → rule number. */
export function keywordIndex(doc) {
  const out = {};
  for (const [n, t] of doc.rules) {
    if (!/^70[12]\.\d+$/.test(n) || t.includes('\n') || t.length > 40) continue;
    out[t.toLowerCase()] = n;
  }
  return out;
}

async function download() {
  const i = process.argv.indexOf('--file');
  if (i > 0) return { text: decode(await readFile(process.argv[i + 1])), source: '' };
  const urls = [];
  if (process.env.CR_URL) urls.push(process.env.CR_URL);
  else {
    try {
      const page = await fetch(RULES_PAGE, { headers: UA });
      if (!page.ok) throw new Error(`HTTP ${page.status}`);
      const found = findTxtLink(await page.text());
      if (!found) throw new Error('no rules file link on it');
      urls.push(found);
    } catch (e) { console.warn(`rules: couldn't read ${RULES_PAGE} (${e.message}), trying the last known file`); }
    if (!urls.includes(LAST_KNOWN)) urls.push(LAST_KNOWN);
  }
  const errors = [];
  for (const url of urls) {
    console.log('rules: downloading ' + url);
    try {
      const res = await fetch(url, { headers: UA });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { text: decode(new Uint8Array(await res.arrayBuffer())), source: url };
    } catch (e) { errors.push(`${url}: ${e.message}`); }
  }
  throw new Error(errors.join('; '));
}

/** The effective date as a number, for picking the newer of two versions (0 when it has none). */
export const effectiveTime = doc => Date.parse(doc?.effective || '') || 0;

async function tryDownload() {
  try {
    const { text, source } = await download();
    return { text, doc: parseRules(text, source, { min: process.argv.includes('--file') ? 1 : 50 }) };
  } catch (e) { console.warn('rules: download failed: ' + e.message); return null; }
}

async function stored() {
  if (!existsSync(STORED)) return null;
  try {
    const text = decode(await readFile(STORED));
    return { text, doc: parseRules(text, RULES_PAGE) };
  } catch (e) { console.warn(`rules: ${STORED} doesn't parse: ${e.message}`); return null; }
}

/** --refresh: keep the stored copy current. Only a newer version that parses replaces it. */
async function refresh() {
  const got = await tryDownload();
  const old = await stored();
  if (!got) return;
  if (old && effectiveTime(got.doc) <= effectiveTime(old.doc)) { console.log(`rules: stored copy is current (${old.doc.effective})`); return; }
  await mkdir('data-src', { recursive: true });
  await writeFile(STORED, got.text);
  console.log(`rules: stored ${got.doc.effective} (was ${old?.doc.effective || 'none'})`);
}

export async function run() {
  if (process.argv.includes('--refresh')) return refresh();
  await mkdir(OUT, { recursive: true });
  const got = await tryDownload();
  const old = process.argv.includes('--file') ? null : await stored();
  const pick = [got, old].filter(Boolean).sort((a, b) => effectiveTime(b.doc) - effectiveTime(a.doc))[0];
  if (pick) {
    const { doc } = pick;
    await writeFile(`${OUT}/rules.json`, JSON.stringify(doc));
    await writeFile(`${OUT}/rules-kw.json`, JSON.stringify(keywordIndex(doc)));
    console.log(`rules: ${doc.rules.length} rules, ${doc.glossary.length} glossary terms, effective ${doc.effective || '?'}${pick === old ? ` (from ${STORED})` : ''}`);
  } else {
    console.warn('rules: no copy of the rules could be read; /rules will link to Wizards instead');
    await writeFile(`${OUT}/rules.json`, JSON.stringify({ unavailable: true, source: RULES_PAGE }));
    await writeFile(`${OUT}/rules-kw.json`, '{}');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) run();
