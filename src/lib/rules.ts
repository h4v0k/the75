// Helpers for the hosted Comprehensive Rules (/rules): finding rules and linking rule references in text.
// Pure functions, no DOM, so they're unit tested in tests/unit.mjs.
import type { RulesDoc } from './data';

/** A rule number's chapter ("702.21a" → "702") and its top-level rule ("702.21a" → "702.21"). */
export const chapterOf = (n: string) => n.slice(0, 3);
export const parentOf = (n: string) => n.replace(/[a-z]$/, '');

/**
 * Splits text into plain parts and rule references. Full numbers ("702.21", "701.3a") always link; a bare chapter
 * number ("613") links only right after "rule", "rules" or "section".
 */
export function linkRefs(text: string): (string | { ref: string; text: string })[] {
  const out: (string | { ref: string; text: string })[] = [];
  const re = /\b(\d{3}\.\d+[a-z]?)\b|\b((?:rules?|section)\s+)(\d{3})\b(?!\.\d)/gi;
  let at = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const ref = m[1] || m[3];
    const start = m[1] ? m.index : m.index + m[2].length;
    if (+ref.slice(0, 3) < 100) continue;
    if (start > at) out.push(text.slice(at, start));
    out.push({ ref, text: ref });
    at = start + ref.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

export type RuleHit = { kind: 'rule'; n: string; text: string } | { kind: 'term'; term: string; text: string } | { kind: 'chapter'; n: string; text: string };

/** Search: a rule number jumps straight to it; words match glossary terms first, then rule text (all words). */
export function searchRules(doc: RulesDoc, q: string, limit = 60): RuleHit[] {
  const s = q.trim();
  if (!s) return [];
  const num = s.match(/^(\d{3})(?:\.(\d+)([a-z])?)?\.?$/i);
  if (num) {
    const n = s.toLowerCase().replace(/\.$/, '');
    const exact = doc.rules.filter(r => r[0] === n || (!num[2] ? false : r[0].startsWith(n) && /^[a-z]?$/.test(r[0].slice(n.length))));
    const ch = doc.chapters.find(c => c[0] === num[1]);
    return [...(ch && !num[2] ? [{ kind: 'chapter' as const, n: ch[0], text: ch[1] }] : []), ...exact.map(r => ({ kind: 'rule' as const, n: r[0], text: r[1] }))].slice(0, limit);
  }
  const words = s.toLowerCase().split(/\s+/).filter(w => w.length > 1);
  if (!words.length) return [];
  const has = (t: string) => { const l = t.toLowerCase(); return words.every(w => l.includes(w)); };
  const phrase = s.toLowerCase();
  const terms: RuleHit[] = doc.glossary.filter(([t]) => has(t)).sort((a, b) => (a[0].toLowerCase() === phrase ? -1 : 0) - (b[0].toLowerCase() === phrase ? -1 : 0) || a[0].length - b[0].length)
    .map(([term, text]) => ({ kind: 'term', term, text }));
  const chapters: RuleHit[] = doc.chapters.filter(([, t]) => has(t)).map(([n, text]) => ({ kind: 'chapter', n, text }));
  // Rules whose text has the exact phrase come before ones that only have all the words.
  const rules = doc.rules.filter(r => has(r[1])).map(r => ({ r, exact: r[1].toLowerCase().includes(phrase) }))
    .sort((a, b) => Number(b.exact) - Number(a.exact)).map(({ r }) => ({ kind: 'rule' as const, n: r[0], text: r[1] }));
  return [...terms.slice(0, 8), ...chapters.slice(0, 6), ...rules].slice(0, limit);
}
