// Card search with a Scryfall-style syntax, run in the browser over the card database.
//   bolt                    name contains "bolt"
//   !"Lightning Bolt"       exact name
//   t:creature  t:"legendary goblin"  t:creature|planeswalker (either)
//   o:"draw a card"  o:~    rules text (~ is the card's own name)
//   c:rg  c=r  c<=wu  c:m  c:c   colors (":" means "at least these")
//   id<=wub                 color identity
//   mv<=2  mv=3  pow>=4  tou<3  loy:4
//   f:modern  banned:legacy  restricted:vintage
//   is:dfc  is:split  is:basic  is:reserved  is:permanent  is:spell
//   -t:land                 a leading minus negates, "or" between terms matches either side
import { t } from './i18n';
import { FORMATS, type Card, type CardText, type Format } from './types';
import { norm } from './data';
import { readingMatcher, wantsReading } from './kana';

/** kanji → readings (kj.json), set by the Japanese site when the card data loads (src/lib/data.ts). */
let kanjiTable: Record<string, string[]> | null = null;
export const setKanjiTable = (t: Record<string, string[]>) => { kanjiTable = t; };

type Pred = (c: Card, tx?: CardText) => boolean;
export type Query = { test: Pred; needsText: boolean; error?: string; empty: boolean };

const COLOR_WORDS: Record<string, string> = {
  white: 'w', blue: 'u', black: 'b', red: 'r', green: 'g', colorless: 'c',
  azorius: 'wu', dimir: 'ub', rakdos: 'br', gruul: 'rg', selesnya: 'gw', orzhov: 'wb', izzet: 'ur', golgari: 'bg', boros: 'rw', simic: 'gu',
  esper: 'wub', grixis: 'ubr', jund: 'brg', naya: 'rgw', bant: 'gwu', abzan: 'wbg', jeskai: 'urw', sultai: 'bgu', mardu: 'rwb', temur: 'gur',
};
const FORMAT_ALIAS: Record<string, Format> = { std: 'standard', pio: 'pioneer', mod: 'modern', leg: 'legacy', vin: 'vintage', pau: 'pauper', pre: 'premodern', edh: 'cedh', cmdr: 'cedh', commander: 'cedh' };

function tokenize(q: string): string[] {
  const out: string[] = [];
  const re = /(-?!?[a-z]+(?::|<=|>=|!=|=|<|>)"[^"]*"?|-?!?"[^"]*"?|\S+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) out.push(m[0]);
  return out;
}
const unquote = (s: string) => s.replace(/^"|"$/g, '');

function cmpNum(op: string, a: number, b: number) {
  switch (op) { case ':': case '=': return a === b; case '!=': return a !== b; case '<': return a < b; case '<=': return a <= b; case '>': return a > b; case '>=': return a >= b; }
  return false;
}
function colorSet(v: string): Set<string> | 'm' | null {
  v = v.toLowerCase();
  if (v === 'm' || v === 'multi' || v === 'multicolor') return 'm';
  const letters = COLOR_WORDS[v] ?? v;
  if (!/^[wubrgc]+$/.test(letters)) return null;
  return new Set(letters.replace('c', '').toUpperCase().split('').filter(Boolean));
}
function colorTest(op: string, have: string, want: Set<string>): boolean {
  const h = new Set(have.split('').filter(Boolean));
  const sub = (a: Set<string>, b: Set<string>) => [...a].every(x => b.has(x));
  const colorless = want.size === 0;
  switch (op) {
    case ':': return colorless ? h.size === 0 : sub(want, h);
    case '>=': return sub(want, h);
    case '=': return h.size === want.size && sub(want, h);
    case '!=': return !(h.size === want.size && sub(want, h));
    case '<=': return sub(h, want);
    case '<': return sub(h, want) && h.size < want.size;
    case '>': return sub(want, h) && h.size > want.size;
  }
  return false;
}
const numOf = (s?: string) => (s == null ? NaN : parseFloat(s.replace(/\*/g, '0')) || 0);

const textOf = (c: Card, tx?: CardText) => (tx?.faces ? tx.faces.map(f => f.x).join('\n') : tx?.x || '').toLowerCase();

function term(raw: string): { pred: Pred; text: boolean } | { error: string } {
  let neg = false, tok = raw;
  if (tok.startsWith('-') && tok.length > 1) { neg = true; tok = tok.slice(1); }
  const wrap = (pred: Pred, text = false) => ({ pred: neg ? ((c: Card, x?: CardText) => !pred(c, x)) : pred, text });
  if (tok.startsWith('!')) { const want = norm(unquote(tok.slice(1))); return wrap(c => norm(c.n) === want || !!c.f?.some(f => norm(f) === want) || (!!c.ja && (norm(c.ja) === want || c.ja.split(' // ').some(f => norm(f) === want)))); }
  const kv = tok.match(/^([a-z]+)(:|<=|>=|!=|=|<|>)(.*)$/i);
  if (!kv) {
    const w = norm(unquote(tok));
    if (!w) return wrap(() => true);
    // Japanese site: Japanese names match too (c.ja is only set there), as written or by reading (渦巻く ↔ 渦まく).
    const raw = unquote(tok), byReading = kanjiTable && wantsReading(raw) ? readingMatcher(raw, kanjiTable) : null;
    return wrap(c => norm(c.n).includes(w) || (!!c.ja && (norm(c.ja).includes(w) || (!!byReading && !!c.jr && byReading(c.jr)))));
  }
  const key = kv[1].toLowerCase(), op = kv[2], val = unquote(kv[3]);
  const v = val.toLowerCase();
  switch (key) {
    case 't': case 'type': {
      // "|" means any of these: t:creature|planeswalker
      const alts = v.split('|').map(a => a.trim()).filter(Boolean);
      if (alts.length < 2) { const one = alts[0] || v.replace(/\|/g, "").trim(); if (!one) return wrap(() => true); return wrap(c => c.t.toLowerCase().includes(one)); }
      return wrap(c => { const tok = c.t.toLowerCase(); return alts.some(a => tok.includes(a)); });
    }
    case 'o': case 'oracle': case 'text':
      return wrap((c, tx) => {
        const names = [c.n, ...(c.f || [])].map(n => n.toLowerCase());
        const body = textOf(c, tx);
        return v.includes('~') ? names.some(n => body.includes(v.replace(/~/g, n))) : body.includes(v);
      }, true);
    case 'kw': case 'keyword': return wrap((c, tx) => !!tx?.kw?.some(k => k.toLowerCase() === v), true);
    case 'c': case 'color': case 'id': case 'ci': case 'identity': {
      const set = colorSet(val);
      if (!set) return { error: t('Unknown color "{val}"', { val }) };
      const field = key === 'c' || key === 'color' ? 'c' : 'ci';
      if (set === 'm') return wrap(c => c[field].length > 1);
      // For identity, ":" means "fits in" (like Scryfall), which is what people mean by id:.
      const o = field === 'ci' && op === ':' ? '<=' : op;
      return wrap(c => colorTest(o, c[field], set));
    }
    case 'mv': case 'cmc': case 'manavalue': {
      if (v === 'even' || v === 'odd') return wrap(c => (c.v % 2 === 0) === (v === 'even'));
      const n = Number(v); if (isNaN(n)) return { error: t('mana value needs a number') };
      return wrap(c => cmpNum(op, c.v, n));
    }
    case 'pow': case 'power': case 'tou': case 'toughness': case 'loy': case 'loyalty': {
      const n = Number(v); if (isNaN(n)) return { error: t('{key} needs a number', { key }) };
      const pick = (c: Card) => key.startsWith('p') ? c.p : key.startsWith('t') ? c.h : c.y;
      return wrap(c => { const x = pick(c); return x != null && cmpNum(op, numOf(x), n); });
    }
    case 'f': case 'format': case 'legal': case 'banned': case 'restricted': {
      const f = (FORMAT_ALIAS[v] || v) as Format;
      const i = FORMATS.indexOf(f);
      if (i < 0) return { error: t('Unknown format "{val}"', { val }) };
      const want = key === 'banned' ? 'b' : key === 'restricted' ? 'r' : 'lr';
      return wrap(c => want.includes(c.l[i]));
    }
    case 'is': case 'has': case 'not': {
      const yes = key !== 'not';
      const test: Pred | null =
        v === 'dfc' || v === 'transform' ? c => ['transform', 'modal_dfc', 'meld', 'reversible_card'].includes(c.k)
          : v === 'mdfc' ? c => c.k === 'modal_dfc'
            : v === 'split' ? c => c.k === 'split' || c.k === 'aftermath'
              : v === 'adventure' ? c => c.k === 'adventure'
                : v === 'basic' ? c => !!c.bl
                  : v === 'reserved' ? c => !!c.rl
                    : v === 'permanent' ? c => !/\b(Instant|Sorcery)\b/.test(c.t.split(' // ')[0])
                      : v === 'spell' ? c => !/\bLand\b/.test(c.t.split(' // ')[0])
                        : v === 'multicolor' ? c => c.c.length > 1
                          : v === 'colorless' ? c => !c.c
                            : null;
      if (!test) return { error: t('Unknown is:{val}', { val }) };
      return wrap(yes ? test : c => !test(c));
    }
  }
  return { error: t('Unknown search key "{key}:"', { key }) };
}

export function parseQuery(q: string): Query {
  const toks = tokenize(q.trim());
  if (!toks.length) return { test: () => true, needsText: false, empty: true };
  // Split on "or" into groups that are each an AND of their terms.
  const groups: Pred[][] = [[]];
  let needsText = false;
  for (const tk of toks) {
    if (/^or$/i.test(tk)) { groups.push([]); continue; }
    if (/^and$/i.test(tk)) continue;
    const r = term(tk);
    if ('error' in r) return { test: () => false, needsText: false, error: r.error, empty: false };
    if (r.text) needsText = true;
    groups[groups.length - 1].push(r.pred);
  }
  const live = groups.filter(g => g.length);
  return { test: (c, tx) => live.some(g => g.every(p => p(c, tx))), needsText, empty: false };
}

export type CardSort = 'name' | 'mv' | 'color' | 'relevance';
export function searchCards(cards: Card[], q: string, text: Record<string, CardText> | null, opts: { sort?: CardSort; format?: Format | ''; limit?: number } = {}) {
  const query = parseQuery(q);
  if (query.error) return { error: query.error, hits: [] as Card[], total: 0 };
  const fi = opts.format ? FORMATS.indexOf(opts.format) : -1;
  let hits = cards.filter(c => (fi < 0 || 'lr'.includes(c.l[fi])) && query.test(c, query.needsText ? text?.[c.i] : undefined));
  const plain = norm(q.trim());
  const sort = opts.sort || 'relevance';
  if (sort === 'mv') hits.sort((a, b) => a.v - b.v || a.n.localeCompare(b.n));
  else if (sort === 'color') hits.sort((a, b) => colorRank(a) - colorRank(b) || a.n.localeCompare(b.n));
  else if (sort === 'relevance' && plain && !/[:<>=!"]/.test(q)) {
    // Names that start with what was typed come first.
    const one = (n: string) => n === plain ? 0 : n.startsWith(plain) ? 1 : n.split(/[ ,'-]/).some(w => w.startsWith(plain)) ? 2 : 3;
    // A card found only through its reading (not its printed name) comes after every name match.
    const score = (c: Card) => { const s = Math.min(one(norm(c.n)), c.ja ? one(norm(c.ja)) : 3); return s < 3 || norm(c.n).includes(plain) || (!!c.ja && norm(c.ja).includes(plain)) ? s : 4; };
    // Japanese site: among equally good name matches, well-known cards come first (popularity rank), so typing 知識 finds
    // Brainstorm among the 37 names containing it. English keeps its alphabetical order.
    const jaSite = hits.some(c => c.ja);
    const pop = (c: Card) => (jaSite ? c.pr ?? 1e9 : 0);
    hits = hits.map(c => [score(c), c] as const).sort((a, b) => a[0] - b[0] || pop(a[1]) - pop(b[1]) || a[1].n.localeCompare(b[1].n)).map(x => x[1]);
  }
  const total = hits.length;
  return { hits: opts.limit ? hits.slice(0, opts.limit) : hits, total, needsText: query.needsText };
}
const colorRank = (c: Card) => (!c.c ? (/\bLand\b/.test(c.t) ? 7 : 6) : c.c.length > 1 ? 5 : 'WUBRG'.indexOf(c.c));

/* ---------- advanced search form -> query string ---------- */
export type CmpField = { op: string; val: string };
export type SearchFormValues = {
  name: string; text: string; type: string; types: string[]; typeMode: 'all' | 'any';
  colors: string[]; colorless: boolean; colorMode: 'exact' | 'include' | 'atmost'; multi: boolean;
  mv: CmpField; pow: CmpField; tou: CmpField; loy: CmpField;
  format: Format | ''; status: 'legal' | 'banned' | 'restricted';
  kind: '' | 'permanent' | 'spell' | 'basic'; layout: '' | 'dfc' | 'split' | 'adventure'; keyword: string;
};
export const emptyForm = (): SearchFormValues => ({
  name: '', text: '', type: '', types: [], typeMode: 'all', colors: [], colorless: false, colorMode: 'include', multi: false,
  mv: { op: '=', val: '' }, pow: { op: '=', val: '' }, tou: { op: '=', val: '' }, loy: { op: '=', val: '' },
  format: '', status: 'legal', kind: '', layout: '', keyword: '',
});
/** Quote a value for the query language only when it needs it. */
const qv = (v: string) => { v = v.replace(/["]/g, '').trim(); return /^[^\s()]+$/.test(v) && !/^(or|and)$/i.test(v) ? v : `"${v}"`; };

export function buildQuery(f: SearchFormValues): string {
  const out: string[] = [];
  const name = f.name.replace(/"/g, '').trim();
  if (name) out.push(/^[^\s()!:<>=-][^\s()]*$/.test(name) && !/^(or|and)$/i.test(name) && !/[:<>=]/.test(name) ? name : `"${name}"`);
  const text = f.text.replace(/"/g, '').trim();
  if (text) out.push(`o:${qv(text)}`);
  const types = f.types.map(t => t.toLowerCase());
  if (types.length) out.push(f.typeMode === 'any' && types.length > 1 ? `t:${types.join('|')}` : types.map(t => `t:${t}`).join(' '));
  const type = f.type.replace(/"/g, '').trim();
  if (type) out.push(`t:${qv(type)}`);
  if (f.colorless) out.push('c:c');
  else if (f.colors.length) {
    const letters = 'WUBRG'.split('').filter(c => f.colors.includes(c)).join('').toLowerCase();
    out.push(`c${f.colorMode === 'exact' ? '=' : f.colorMode === 'atmost' ? '<=' : '>='}${letters}`);
  }
  if (f.multi) out.push('c:m');
  const num = (key: string, c: CmpField) => { const v = c.val.trim(); if (v && !isNaN(Number(v))) out.push(`${key}${c.op === '≠' ? '!=' : c.op === '≤' ? '<=' : c.op === '≥' ? '>=' : c.op}${v}`); };
  num('mv', f.mv); num('pow', f.pow); num('tou', f.tou); num('loy', f.loy);
  if (f.format) out.push(`${f.status === 'legal' ? 'f' : f.status}:${f.format}`);
  if (f.kind) out.push(`is:${f.kind}`);
  if (f.layout) out.push(`is:${f.layout}`);
  const kw = f.keyword.replace(/"/g, "").trim().toLowerCase();
  if (kw) out.push(`kw:${qv(kw)}`);
  return out.join(' ');
}
