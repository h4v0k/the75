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

/* ---------------- glossary-term links (the hyperlinked one-page rules) ---------------- */
// Like Yawgatog's hyperlinked rules: every glossary term is a link wherever it appears, in any common form
// ("player's", "cards", "abilities", "tapped", "exiling"), longest term first ("keyword ability" beats "ability").

/** The glossary entry's anchor on the page. */
export const glossaryId = (t: string) => 'g-' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Terms that would link most of the text, or aren't words: left plain.
const SKIP_TERMS = new Set(['you', 'your', 'if', 'x', 'y']);
const norm = (w: string) => w.toLowerCase().replace(/[’‘]/g, "'");

/** Base forms a word could be an inflection of. */
export function wordForms(w: string): string[] {
  const out = new Set([w]);
  const add = (s: string) => { if (s.length >= 2) out.add(s); };
  if (w.endsWith('ies')) add(w.slice(0, -3) + 'y');
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
  if (w.endsWith('ied')) add(w.slice(0, -3) + 'y');
  if (w.endsWith('ed')) { add(w.slice(0, -2)); add(w.slice(0, -1)); if (w.at(-3) === w.at(-4)) add(w.slice(0, -3)); }
  if (w.endsWith('ing')) { add(w.slice(0, -3)); add(w.slice(0, -3) + 'e'); if (w.at(-4) === w.at(-5)) add(w.slice(0, -4)); }
  return [...out];
}

export type TermIndex = Map<string, { words: string[]; id: string }[]>;
/** Every linkable name in the glossary (each alias of "Control, Controller"; no obsolete entries), by first word. */
export function termIndex(glossary: [string, string][]): TermIndex {
  const idx: TermIndex = new Map();
  for (const [head] of glossary) {
    if (/\(obsolete\)/i.test(head)) continue;
    const id = glossaryId(head);
    for (const raw of head.replace(/\s*\([^)]*\)/g, '').split(/,\s*/)) {
      const name = norm(raw.replace(/[“”"]/g, '').trim());
      if (!name || name.includes('[') || SKIP_TERMS.has(name)) continue;
      const words = name.split(/\s+/);
      const list = idx.get(words[0]) || [];
      if (!list.some(t => t.words.join(' ') === name)) list.push({ words, id });
      idx.set(words[0], list);
    }
  }
  for (const list of idx.values()) list.sort((a, b) => b.words.length - a.words.length);
  return idx;
}

/** Splits text into plain parts and glossary-term links; terms whose id is in `skip` (a term's own entry) stay plain. */
export function linkTerms(text: string, idx: TermIndex, skip?: string): (string | { id: string; text: string })[] {
  // Words with their positions; a possessive 's stays outside the word ("player's" links "player").
  const words: { w: string; start: number; end: number }[] = [];
  for (const m of text.matchAll(/[A-Za-z]+(?:[-’'][A-Za-z]+)*/g)) {
    let s = m[0];
    if (/[’']s$/i.test(s)) s = s.slice(0, -2);
    words.push({ w: norm(s), start: m.index!, end: m.index! + s.length });
  }
  const out: (string | { id: string; text: string })[] = [];
  let at = 0;
  for (let i = 0; i < words.length; i++) {
    let hit: { id: string; n: number } | null = null;
    for (const first of wordForms(words[i].w)) {
      for (const t of idx.get(first) || []) {
        if (hit && hit.n >= t.words.length) break;
        let ok = i + t.words.length <= words.length;
        for (let k = 1; ok && k < t.words.length; k++) {
          const a = words[i + k - 1], b = words[i + k];
          ok = /^ +$/.test(text.slice(a.end, b.start)) && wordForms(b.w).includes(t.words[k]);
        }
        if (ok) { hit = { id: t.id, n: t.words.length }; break; }
      }
    }
    if (!hit || hit.id === skip) continue;
    const start = words[i].start, end = words[i + hit.n - 1].end;
    if (start > at) out.push(text.slice(at, start));
    out.push({ id: hit.id, text: text.slice(start, end) });
    at = end;
    i += hit.n - 1;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
