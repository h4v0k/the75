// Helpers for the hosted tournament policy documents (/policy): finding sections and linking references in text.
// Pure functions, no DOM, so they're unit tested in tests/unit.mjs.
import type { PolicyData, PolicyDoc, PolicyDocId, PolicySection } from './data';
import { linkRefs } from './rules';

export const sectionUrl = (doc: PolicyDocId, n: string) => `/policy/${doc}/${encodeURIComponent(n)}`;
/** How a section is cited: "MTR 4.2", "IPG Appendix A", or a JAR heading (the JAR isn't numbered). */
export function citeLabel(doc: PolicyDoc, s: PolicySection) {
  if (doc.id === 'jar') return `JAR: ${short(s.title)}`;
  if (/^[A-Z]$/.test(s.n)) return `${doc.short} Appendix ${s.n}`;
  return /^\d/.test(s.n) ? `${doc.short} ${s.n}` : `${doc.short}: ${s.title}`;
}
const short = (t: string) => (t.length > 60 ? t.replace(/\s*\(.*$/, '') : t);

/** A section's whole text, for search. */
export const sectionText = (s: PolicySection) => s.blocks.map(b => b[1]).join('\n');

export type PolicyHit = { doc: PolicyDocId; n: string; title: string; text: string };

/**
 * Search: "MTR 4.2", "ipg 2.1" or a bare "4.2" (both documents) jumps to sections; words match section titles
 * first, then sections with the exact phrase, then sections with all the words.
 */
export function searchPolicy(data: PolicyData, q: string, only?: PolicyDocId | '', limit = 60): PolicyHit[] {
  const s = q.trim();
  if (!s) return [];
  const docs = data.docs.filter(d => !d.unavailable && (!only || d.id === only));
  const hit = (d: PolicyDoc, x: PolicySection): PolicyHit => ({ doc: d.id, n: x.n, title: x.title, text: sectionText(x) });
  const num = s.match(/^(?:(jar|mtr|ipg)\s*)?(?:section\s*)?(\d{1,2}(?:\.\d{1,2})?|appendix\s+[a-f])\.?$/i);
  if (num) {
    const n = num[2].replace(/^appendix\s+/i, '').toUpperCase();
    const out = docs.filter(d => !num[1] || d.id === num[1].toLowerCase()).flatMap(d => d.sections.filter(x => x.n === n || (!n.includes('.') && /^\d/.test(n) && x.n.startsWith(n + '.'))).map(x => hit(d, x)));
    if (out.length) return out.slice(0, limit);
  }
  const words = s.toLowerCase().split(/\s+/).filter(w => w.length > 1);
  if (!words.length) return [];
  const phrase = s.toLowerCase();
  const has = (t: string) => { const l = t.toLowerCase(); return words.every(w => l.includes(w)); };
  const all = docs.flatMap(d => d.sections.map(x => ({ d, x, text: sectionText(x) })));
  const titled = all.filter(({ x }) => has(x.title));
  const rest = all.filter(a => !titled.includes(a) && has(a.x.title + '\n' + a.text))
    .map(a => ({ a, exact: a.text.toLowerCase().includes(phrase) }))
    .sort((p, q2) => Number(q2.exact) - Number(p.exact)).map(({ a }) => a);
  return [...titled, ...rest].slice(0, limit).map(({ d, x }) => hit(d, x));
}

export type PolicyPart = string | { to: string; text: string };

/**
 * Splits text into plain parts and links: "section 2.2" and "Appendix F" (in the same document), "MTR 4.2",
 * "MTR section 4.3", "IPG 2.5" or "section 5.2 of the Magic Tournament Rules" (another document), the IPG's infraction names ("Game Play Error — Game Rule Violation"), and Comprehensive
 * Rules numbers ("rule 103.4").
 */
export function linkPolicy(text: string, data: PolicyData | null, here: PolicyDocId): PolicyPart[] {
  const ipg = data?.docs.find(d => d.id === 'ipg');
  const names = (ipg?.sections || []).filter(s => / — /.test(s.title)).map(s => ({ name: s.title, n: s.n }));
  const exists = (doc: PolicyDocId, n: string) => !data || !!data.docs.find(d => d.id === doc)?.sections.some(s => s.n === n);
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ — /g, '\\s*[—–-]\\s*');
  const nameRe = names.length ? '|(' + names.map(x => esc(x.name)).sort((a, b) => b.length - a.length).join('|') + ')' : '';
  const re = new RegExp(`\\b(MTR|IPG)\\s+(?:section\\s+)?(\\d{1,2}\\.\\d{1,2}|Appendix\\s+[A-F])\\b|\\b(sections?)\\s+(\\d{1,2}\\.\\d{1,2})\\b(\\s+of\\s+the\\s+Magic\\s+Tournament\\s+Rules)?|\\b(Appendix)\\s+([A-F])\\b${nameRe}`, 'g');
  const out: PolicyPart[] = [];
  let at = 0, m: RegExpExecArray | null;
  const plain = (t: string) => { for (const p of linkRefs(t)) out.push(typeof p === 'string' ? p : { to: `/rules/${p.ref}`, text: p.text }); };
  while ((m = re.exec(text))) {
    let doc: PolicyDocId = here, n = '', start = m.index, len = m[0].length;
    if (m[1]) { doc = m[1].toLowerCase() as PolicyDocId; n = m[2].replace(/^Appendix\s+/i, ''); }
    else if (m[3]) { n = m[4]; if (m[5]) doc = 'mtr'; start = m.index + m[0].indexOf(m[4]); len = m[4].length; }
    else if (m[6]) { n = m[7]; }
    else if (m[8]) { doc = 'ipg'; n = names.find(x => new RegExp('^' + esc(x.name) + '$').test(m![8]))?.n || ''; }
    if (!n || !exists(doc, n)) continue;
    if (start > at) plain(text.slice(at, start));
    out.push({ to: sectionUrl(doc, n), text: text.slice(start, start + len) });
    at = start + len;
  }
  if (at < text.length) plain(text.slice(at));
  return out;
}
