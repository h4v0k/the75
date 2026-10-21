// Builds the tournament policy documents the site hosts at /policy: Judging at Regular REL (JAR), the Magic
// Tournament Rules (MTR) and the Infraction Procedure Guide (IPG), from copies stored in the repository.
//
//   node scripts/policy.mjs             build data-build/policy.json from the stored copies (no network)
//   node scripts/policy.mjs --refresh   download the current PDFs from wpn.wizards.com, convert them to text with
//                                       pdftotext (poppler), and replace a stored copy when the download is a newer
//                                       version that parses cleanly (the daily workflow runs this)
//
// The stored copies (data-src/policy/<id>.pdf, the original, and <id>.txt, from `pdftotext -layout`) mean the site
// never depends on Wizards' servers. The build never fails because of these documents: one that can't be read is
// left out, and /policy links to Wizards for it.
// Output: data-build/policy.json { docs: [{ id, short, title, effective, source, sections }] }, loaded only by
// the /policy pages. A section is { n, title, level, penalty?, blocks }, and a block is [kind, text] with kind
// p (paragraph), h (subheading), li (list item) or pre (a table, kept as laid out).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = process.env.RULES_OUT || 'data-build';
const DIR = process.env.POLICY_DIR || 'data-src/policy';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; the75/1.0; +https://the75.gg)', Accept: 'text/html,application/pdf,*/*' };
export const INDEX = 'https://wpn.wizards.com/en/rules-documents';

export const DOCS = [
  // The WPN index doesn't link the JAR's PDF; the judge program's page for it does (the file is still on Wizards' server).
  { id: 'jar', short: 'JAR', title: 'Judging at Regular REL', page: 'https://blogs.magicjudges.org/rules/jar/', file: /MTG_JAR_[\w-]+\.pdf/i },
  { id: 'mtr', short: 'MTR', title: 'Magic: The Gathering Tournament Rules', page: 'https://wpn.wizards.com/en/document/magic-gathering-tournament-rules', file: /MTG_MTR_[\w-]+\.pdf/i },
  { id: 'ipg', short: 'IPG', title: 'Magic Infraction Procedure Guide', page: 'https://wpn.wizards.com/en/document/magic-infraction-procedure-guide', file: /MTG_IPG_[\w-]+\.pdf/i },
];

const PUNCT_END = /[.!?:;”"’)]$/;
const norm = s => s.toLowerCase().replace(/\s*[—–-]\s*/g, '-').replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
const isPageNum = l => /^\s*\d{1,3}\s*$/.test(l);
export const slug = s => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 6).join('-');

/** The PDF's link on a WPN page's HTML, or null. The pages are a JavaScript app, so the link may be escaped. */
export function findPdfLink(html, file) {
  const text = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
  const m = [...text.matchAll(/https?:\/\/+media\.wizards\.com\/[^"'<>\s]+?\.pdf/gi)].map(x => x[0].replace(/^(https?:\/\/)\/+/, '$1')).find(u => file.test(u));
  return m || null;
}

/** Contents entries ("1.1 Tournament Types ........ 5"): [{ n, title }] and the line range they take up. */
function contents(lines) {
  const toc = [];
  let first = -1, last = -1;
  lines.forEach((l, i) => {
    const m = l.match(/^\s*(.+?)\s*\.{4,}\s*\d+\s*$/);
    if (!m) return;
    const t = m[1].replace(/\s+/g, ' ');
    let e;
    if ((e = t.match(/^(\d{1,2}(?:\.\d{1,2})?)\.? (.+)$/))) toc.push({ n: e[1], title: e[2], level: e[1].includes('.') ? 2 : 1 });
    else if ((e = t.match(/^Appendix ([A-Z])\s*[—–:-]\s*(.+)$/i))) toc.push({ n: e[1].toUpperCase(), title: e[2], level: 1, appendix: true });
    // Unnumbered entries after an appendix are its parts ("Booster Draft Timing" under Appendix B).
    else toc.push({ n: slug(t), title: t, level: toc.some(x => x.appendix) ? 2 : 1 });
    if (first < 0) first = i;
    last = i;
  });
  if (first > 0 && /^\s*contents\s*$/i.test(lines[first - 1] || '')) first--;
  return { toc, first, last };
}

/** Body lines → blocks. Paragraphs are split at blank lines and at short lines that end a sentence. */
export function toBlocks(body) {
  const blocks = [];
  let cur = null, indent = 0;
  const flush = () => { if (cur) blocks.push(cur); cur = null; };
  for (const grp of groups(body)) {
    const groupMax = Math.max(...grp.map(l => l.trim().length));
    grp.forEach((raw, i) => {
      const l = raw.trim();
      const lead = raw.match(/^ */)[0].length;
      const bullet = l.match(/^[•▪◦●]\s*(.*)$/);
      const item = !bullet && l.match(/^([A-Z]|\d{1,2})\.\s+(\S.*)$/);
      if (bullet || item) { flush(); cur = ['li', bullet ? bullet[1] : `${item[1]}. ${item[2]}`]; indent = lead; return; }
      // A line further out than its bullet or letter ends the list item.
      if (cur && cur[0] === 'li' && lead < indent) flush();
      // Tables: text in columns, separated by wide gaps.
      if (/\S {4,}\S/.test(l) && !(cur && cur[0] === 'li')) {
        if (cur && cur[0] === 'pre') cur[1] += '\n' + raw;
        else { flush(); cur = ['pre', raw]; }
        return;
      }
      // Subheadings: a short line with no closing punctuation that starts a paragraph or stands alone.
      if (i === 0 && !PUNCT_END.test(l) && /^[A-Z]/.test(l) && (grp.length > 1 ? l.length <= 40 && l.split(' ').length <= 5 : l.length <= 30 && l.split(' ').length <= 4)) {
        flush(); blocks.push(['h', l]); return;
      }
      if (cur && (cur[0] === 'p' || cur[0] === 'li')) cur[1] += ' ' + l;
      else { flush(); cur = ['p', l]; }
      if (cur[0] === 'p' && PUNCT_END.test(l) && l.length < groupMax - 15) flush();
    });
    flush();
  }
  return blocks.map(([k, t]) => [k, k === 'pre' ? dedent(t) : t.replace(/\s+/g, ' ').trim()]).filter(b => b[1]);
}

/**
 * Lines → paragraph groups (runs of non-blank lines). Page numbers are dropped, and a page break joins the text
 * either side of it unless the text before it ends a sentence (so does a blank line followed by a lower-case word).
 */
function groups(body) {
  const out = [];
  let g = [];
  for (let i = 0; i < body.length; i++) {
    const l = body[i];
    if (!l.trim() || isPageNum(l)) {
      let j = i;
      let page = false;
      while (j < body.length && (!body[j].trim() || isPageNum(body[j]))) { if (isPageNum(body[j])) page = true; j++; }
      const prev = g[g.length - 1];
      const next = body[j]?.trim() || '';
      const midSentence = prev && !PUNCT_END.test(prev.trim()) && next && (page || /^[a-z]/.test(next));
      if (!midSentence) { if (g.length) out.push(g); g = []; }
      i = j - 1;
      continue;
    }
    g.push(l.replace(/\s+$/, ''));
  }
  if (g.length) out.push(g);
  return out;
}

function dedent(t) {
  const ls = t.split('\n');
  const n = Math.min(...ls.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  return ls.map(l => l.slice(n)).join('\n');
}

/** Judging at Regular REL has no numbering or contents: its headings are centred, and each common issue is a bold line. */
function parseJar(lines) {
  const heads = [];
  lines.forEach((l, i) => {
    const lead = l.match(/^ */)[0].length;
    if (lead >= 20 && l.trim().length < 60 && !/^(Updated|Effective)\b/.test(l.trim()) && !isPageNum(l)) heads.push(i);
  });
  const sections = [];
  const start = lines.findIndex(l => /^\s*(Updated|Effective) /.test(l)) + 1;
  const ranges = [[start, heads[0] ?? lines.length, 'Introduction'], ...heads.map((h, k) => [h + 1, heads[k + 1] ?? lines.length, lines[h].trim()])];
  for (const [a, b, title] of ranges) {
    const body = lines.slice(a, b);
    if (/^common issues$/i.test(title)) {
      sections.push({ n: slug(title), title, level: 1, blocks: [] });
      // Each issue: a title (which may wrap while a parenthesis is open), then its text, then a blank line.
      let i = 0;
      while (i < body.length) {
        while (i < body.length && (!body[i].trim() || isPageNum(body[i]))) i++;
        if (i >= body.length) break;
        let t = body[i++].trim();
        while (i < body.length && (t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t += ' ' + body[i++].trim();
        const s = i;
        // The text runs to a blank line, unless a page break cuts it mid-sentence.
        for (;;) {
          while (i < body.length && body[i].trim() && !isPageNum(body[i])) i++;
          let j = i;
          while (j < body.length && (!body[j].trim() || isPageNum(body[j]))) j++;
          if (j < body.length && i > s && !PUNCT_END.test(body[i - 1].trim())) { i = j; continue; }
          break;
        }
        sections.push({ n: slug(t), title: t, level: 2, blocks: toBlocks(body.slice(s, i)) });
      }
    } else sections.push({ n: slug(title), title, level: 1, blocks: toBlocks(body) });
  }
  return sections;
}

/** Parses one document's `pdftotext -layout` text. Throws if it doesn't look like that document. */
export function parsePolicy(id, text, { min = 3 } = {}) {
  const meta = DOCS.find(d => d.id === id);
  if (!meta) throw new Error('unknown document ' + id);
  const lines = text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n').split('\n').map(l => l.replace(/\s+$/, ''));
  const effective = (text.match(/(?:Effective|Updated)(?: as of)? ([A-Z][a-z]+ \d{1,2}, \d{4})/) || [])[1] || '';
  const head = lines.slice(0, 8).join(' ');
  const expect = { jar: /Regular Rules Enforcement Level/i, mtr: /TOURNAMENT RULES/i, ipg: /INFRACTION PROCEDURE GUIDE/i }[id];
  if (!expect.test(head)) throw new Error(`not the ${meta.short} (title not found)`);
  let sections;
  if (id === 'jar') sections = parseJar(lines);
  else {
    const { toc, first, last } = contents(lines);
    if (toc.length < min) throw new Error(`only ${toc.length} contents entries`);
    const inToc = i => i >= first && i <= last;
    const found = [];
    let at = 0;
    for (const e of toc) {
      const want = e.appendix ? norm(`appendix ${e.n}-${e.title}`) : norm(/^\d/.test(e.n) ? `${e.n}${e.level === 2 && id === 'mtr' ? '' : '.'} ${e.title}` : e.title);
      let hit = -1;
      for (let i = at; i < lines.length; i++) {
        if (inToc(i)) continue;
        const l = norm(lines[i]);
        // Numbers may or may not have a final dot ("1.1 Types", "1.1. TYPES").
        if (l.startsWith(want) || l.replace(/^(\d+(?:\.\d+)?)\. /, '$1 ').startsWith(want.replace(/^(\d+(?:\.\d+)?)\. /, '$1 '))) { hit = i; break; }
      }
      if (hit < 0) { console.warn(`policy: ${meta.short} ${e.n} ${e.title}: heading not found`); continue; }
      const rest = lines[hit].trim().replace(/\s+/g, ' ');
      const penalty = id === 'ipg' && e.level === 2 && /^[234]\./.test(e.n) ? rest.slice(rest.toLowerCase().lastIndexOf(e.title.toLowerCase().split(' ').pop()) + e.title.split(' ').pop().length).trim() : '';
      found.push({ ...e, line: hit, penalty });
      at = hit + 1;
    }
    sections = found.map((e, k) => {
      const end = found[k + 1]?.line ?? lines.length;
      const body = lines.slice(e.line + 1, end).filter((_, j) => !inToc(e.line + 1 + j));
      const s = { n: e.n, title: titleCase(e.title), level: e.level, blocks: toBlocks(body) };
      if (e.penalty) s.penalty = e.penalty;
      return s;
    });
  }
  if (sections.length < min) throw new Error(`only ${sections.length} sections parsed`);
  return { id, short: meta.short, title: meta.title, effective, sections };
}

const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
/** "DEFINITION OF PENALTIES" → "Definition of Penalties"; mixed-case titles are left alone. */
function titleCase(t) {
  if (t !== t.toUpperCase()) return t;
  return t.toLowerCase().split(' ').map((w, i) => (i && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

export const effectiveTime = doc => Date.parse(doc?.effective || '') || 0;

/** --refresh: download each PDF, convert it, and keep it only when it's newer than the stored copy and parses. */
async function refresh() {
  await mkdir(DIR, { recursive: true });
  const sources = existsSync(`${DIR}/sources.json`) ? JSON.parse(await readFile(`${DIR}/sources.json`, 'utf8')) : {};
  for (const d of DOCS) {
    try {
      let url = null;
      for (const page of [d.page, INDEX]) {
        try {
          const res = await fetch(page, { headers: UA });
          if (res.ok) url = findPdfLink(await res.text(), d.file);
        } catch {}
        if (url) break;
      }
      if (!url) throw new Error('no PDF link found');
      const res = await fetch(url, { headers: UA });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const pdf = Buffer.from(await res.arrayBuffer());
      const tmp = join(tmpdir(), `${d.id}-${Date.now()}.pdf`);
      await writeFile(tmp, pdf);
      const text = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', tmp, '-'], { maxBuffer: 64 << 20 }).toString('utf8');
      const doc = parsePolicy(d.id, text);
      let old = null;
      try { old = parsePolicy(d.id, await readFile(`${DIR}/${d.id}.txt`, 'utf8')); } catch {}
      if (old && effectiveTime(doc) <= effectiveTime(old)) { console.log(`policy: ${d.short} stored copy is current (${old.effective})`); continue; }
      await writeFile(`${DIR}/${d.id}.pdf`, pdf);
      await writeFile(`${DIR}/${d.id}.txt`, text);
      sources[d.id] = { url, effective: doc.effective, fetched: new Date().toISOString().slice(0, 10) };
      console.log(`policy: stored ${d.short} ${doc.effective} (was ${old?.effective || 'none'})`);
    } catch (e) { console.warn(`policy: ${d.short} refresh failed: ${e.message}`); }
  }
  await writeFile(`${DIR}/sources.json`, JSON.stringify(sources, null, 2) + '\n');
}

export async function run() {
  if (process.argv.includes('--refresh')) return refresh();
  await mkdir(OUT, { recursive: true });
  const sources = existsSync(`${DIR}/sources.json`) ? JSON.parse(await readFile(`${DIR}/sources.json`, 'utf8')) : {};
  const docs = [];
  for (const d of DOCS) {
    const f = `${DIR}/${d.id}.txt`;
    try {
      if (!existsSync(f)) throw new Error(`${f} is missing`);
      const doc = parsePolicy(d.id, await readFile(f, 'utf8'));
      doc.source = sources[d.id]?.url || INDEX;
      docs.push(doc);
      console.log(`policy: ${d.short} ${doc.sections.length} sections, effective ${doc.effective || '?'}`);
    } catch (e) {
      console.warn(`policy: ${d.short} left out: ${e.message}`);
      docs.push({ id: d.id, short: d.short, title: d.title, unavailable: true, source: INDEX, sections: [] });
    }
  }
  await writeFile(`${OUT}/policy.json`, JSON.stringify({ index: INDEX, docs }));
}

if (import.meta.url === `file://${process.argv[1]}`) run();
