// The rules assistant's core: answers a rules question from the stored Comprehensive Rules (and, for tournament
// policy, the Infraction Procedure Guide and Tournament Rules at Competitive REL), quoting the rules it relies on.
// The model never answers from memory alone: it gets the passages we found for the question, must quote them, and
// every quote is checked word for word against the stored documents. worker/rulesbot.js serves it (and the policy
// council) at /api/rules/ai; scripts/rules-eval.mjs and Admin → Rules assistant exam score it against the judges' answers.
//
// Answers are cached by question and document versions (rules_answers), so a repeated question is served from the
// cache and a rules update makes every older answer stale.

import { notesText } from './judgenotes.js';

export const PRICES = { // dollars per million tokens: [input, output]
  'claude-opus-5-5': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};

// "expensive": the strongest model answers everything. "hybrid": a cheaper model answers, and the strongest model
// rechecks only when a quote doesn't match the documents or the first model isn't confident.
export const SETUPS = {
  expensive: { label: 'Opus 5.5 answers every question', answer: { model: 'claude-opus-5-5', effort: 'high' } },
  hybrid: {
    label: 'Sonnet 5.5 answers; Opus 5.5 rechecks when a quote fails or confidence is low',
    answer: { model: 'claude-sonnet-5-5', effort: 'medium' },
    check: { model: 'claude-opus-5-5', effort: 'high' },
  },
};

export const ANSWER_TOOL = {
  name: 'answer',
  description: 'Give the ruling, with a quote from each rule or section it relies on.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['answer', 'citations', 'confidence', 'in_scope'],
    properties: {
      answer: { type: 'string', description: 'The ruling in plain English: what happens, and why. Two to six sentences.' },
      citations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['doc', 'ref', 'quote'],
          properties: {
            doc: { type: 'string', enum: ['cr', 'ipg', 'mtr'] },
            ref: { type: 'string', description: 'Rule number ("702.19b"), glossary term ("Glossary: Trample") or section number ("2.1").' },
            quote: { type: 'string', description: 'Words copied exactly from that rule or section.' },
          },
        },
      },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      in_scope: { type: 'boolean', description: 'false if this isn’t a Magic rules question (or, for policy, not about Competitive REL).' },
    },
  },
};

export const SYSTEM = {
  cr: `You answer Magic: The Gathering gameplay rules questions for the75.gg, the way a certified judge would.
Base every answer on Comprehensive Rules text you are given or look up (with look_up and search), not on memory: you may know which rules apply, but look them up and quote them. Quote the rule text that decides the answer, copying the words exactly, and cite each rule by number (or "Glossary: <term>"). If the rules don't settle it, say what is missing and set confidence to low rather than guessing.
Tournament policy (penalties, judges' fixes) is out of scope here; so is anything that isn't a rules question.
Answer by calling the answer tool once. Don't answer in text.`,
  policy: `You answer Magic: The Gathering tournament policy questions for the75.gg, the way a certified judge would, at Competitive Rules Enforcement Level. Regular REL (Friday Night Magic) and Professional REL are out of scope.
Base every answer on the Infraction Procedure Guide (below) and Magic Tournament Rules and Comprehensive Rules text you are given or look up (with look_up and search), not on memory. Name the infraction and penalty, then the fix. Quote the text that decides the answer, copying the words exactly, and cite each passage by document and section or rule number. If the rules don't settle it, say what is missing and set confidence to low rather than guessing.
Answer by calling the answer tool once. Don't answer in text.`,
};

/* ---------------- the documents ---------------- */

// Quotes are compared loosely on punctuation the model may retype (curly quotes, dashes, spacing), never on words.
export const normText = s => String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, '-').replace(/\s+/g, ' ').trim();

/** The documents as passages: { scope, versions, passages: [{ doc, ref, text }], byRef }. */
export function corpus({ cr, policy }) {
  const passages = [];
  for (const r of cr?.rules || []) passages.push({ doc: 'cr', ref: r[0], text: r[1] + (r[2]?.length ? '\nExample: ' + r[2].join('\nExample: ') : '') });
  for (const g of cr?.glossary || []) passages.push({ doc: 'cr', ref: 'Glossary: ' + g[0], text: g[1] });
  for (const d of policy?.docs || []) {
    if (d.unavailable || !['ipg', 'mtr'].includes(d.id)) continue;
    for (const s of d.sections) passages.push({ doc: d.id, ref: s.n, title: s.title, text: (s.penalty ? `Penalty: ${s.penalty}\n` : '') + s.blocks.map(b => b[1]).join('\n') });
  }
  const byRef = new Map(passages.map(p => [`${p.doc}/${p.ref.toLowerCase()}`, p]));
  const pol = id => policy?.docs?.find(d => d.id === id)?.effective || '';
  return { versions: { cr: `cr:${cr?.effective || ''}`, policy: `cr:${cr?.effective || ''}|ipg:${pol('ipg')}|mtr:${pol('mtr')}` }, passages, byRef };
}

const STOP = new Set('the a an and or of to in on at for by with from is are was be it its this that if as do does can i my me you your they their them what when who how which would will not no there then than into out up so'.split(' '));
const words = s => normText(s).replace(/[^a-z0-9.' ]/g, ' ').split(' ').map(w => w.replace(/^'+|'+$/g, '').replace(/'s$/, '')).filter(w => w.length > 2 && !STOP.has(w)).map(w => (w.length > 4 ? w.replace(/(es|s)$/, '') : w));

const indexes = new WeakMap();
function index(c) {
  let ix = indexes.get(c);
  if (ix) return ix;
  const df = new Map();
  const docs = c.passages.map(p => { const set = new Set(words((p.title || '') + ' ' + p.text)); for (const w of set) df.set(w, (df.get(w) || 0) + 1); return set; });
  ix = { df, docs, n: c.passages.length };
  indexes.set(c, ix);
  return ix;
}

/**
 * The passages most likely to decide a question: any rule or section it names ("rule 702.19b", "IPG 2.1"), then the
 * best keyword matches (rarer words count for more). CR rules bring their parent rule along for context.
 */
export function retrieve(c, question, scope = 'cr', { rules = 24, sections = 6, cards = '' } = {}) {
  const docsIn = scope === 'policy' ? ['cr', 'ipg', 'mtr'] : ['cr'];
  const ix = index(c);
  const picked = new Map();
  const add = p => { if (p && docsIn.includes(p.doc)) picked.set(`${p.doc}/${p.ref.toLowerCase()}`, p); };
  const text = question + ' ' + cards;
  for (const m of text.matchAll(/\b(\d{3}\.\d{1,3}[a-z]?)\b/g)) add(c.byRef.get('cr/' + m[1]));
  for (const m of text.matchAll(/\b(IPG|MTR)\s+(?:section\s+)?(\d{1,2}(?:\.\d{1,2})?)\b/gi)) add(c.byRef.get(`${m[1].toLowerCase()}/${m[2]}`));
  // A glossary term named in the question ("mana value", "convoke") brings its entry and the rules it points to.
  const low = ' ' + normText(text).replace(/[^a-z0-9' ]/g, ' ') + ' ';
  for (const g of glossary(c)) {
    if (!low.includes(' ' + g.term + ' ') && !low.includes(' ' + g.term + 's ')) continue;
    add(g.p);
    for (const m of g.p.text.matchAll(/\brules? (\d{3}(?:\.\d{1,3}[a-z]?)?)/g)) for (const p of family(c, m[1], 6)) add(p);
  }
  const q = [...new Set(words(text))];
  const scored = [];
  c.passages.forEach((p, i) => {
    if (!docsIn.includes(p.doc)) return;
    let s = 0;
    for (const w of q) if (ix.docs[i].has(w)) s += Math.log(1 + ix.n / ix.df.get(w));
    if (s > 0) scored.push([s / Math.sqrt(ix.docs[i].size + 8), p]);
  });
  scored.sort((a, b) => b[0] - a[0]);
  let nr = 0, ns = 0;
  for (const [, p] of scored) {
    if (p.doc === 'cr' ? nr >= rules : ns >= sections) continue;
    if (p.doc === 'cr') nr++; else ns++;
    add(p);
  }
  for (const p of [...picked.values()]) if (p.doc === 'cr' && /^\d{3}\.\d+[a-z]$/.test(p.ref)) add(c.byRef.get('cr/' + p.ref.slice(0, -1)));
  return [...picked.values()];
}

const glossaries = new WeakMap();
function glossary(c) {
  let g = glossaries.get(c);
  if (!g) {
    g = c.passages.filter(p => p.ref.startsWith('Glossary: ')).map(p => ({ term: normText(p.ref.slice(10)).replace(/\s*\(.*\)$/, '').replace(/[^a-z0-9' ]/g, ' ').trim(), p }))
      .filter(x => x.term.length > 3);
    glossaries.set(c, g);
  }
  return g;
}

/** A rule and its first subrules: "702.19" → 702.19, 702.19a, 702.19b…; "702" → the chapter's first rules. */
export function family(c, ref, max = 12) {
  const out = [];
  const head = c.byRef.get('cr/' + ref.toLowerCase());
  if (head) out.push(head);
  const pre = ref.toLowerCase() + (/^\d{3}$/.test(ref) ? '.' : '');
  for (const p of c.passages) {
    if (out.length >= max) break;
    if (p.doc === 'cr' && p !== head && p.ref.toLowerCase().startsWith(pre) && (/^\d{3}$/.test(ref) || /^[a-z]$/.test(p.ref.slice(pre.length)))) out.push(p);
  }
  return out;
}

const label = p => (p.doc === 'cr' ? `CR ${p.ref}` : `${p.doc.toUpperCase()} ${p.ref}${p.title ? ' ' + p.title : ''}`);
export const passagesText = ps => ps.map(p => `[${label(p)}]\n${p.text}`).join('\n\n');

/** Every citation checked against the stored text: the rule or section must exist and contain the quote. */
export function verifyCitations(c, citations) {
  const bad = [];
  for (const x of citations || []) {
    const p = c.byRef.get(`${x.doc}/${String(x.ref || '').replace(/^(rule|section)\s+/i, '').trim().toLowerCase()}`);
    const qt = normText(x.quote).replace(/^["']|["']$/g, '').replace(/\.{3}|…/g, '\u0000');
    if (!p) bad.push({ ...x, problem: 'no such rule or section' });
    else if (qt.length < 12) bad.push({ ...x, problem: 'quote too short' });
    else if (!qt.split('\u0000').map(s => s.trim()).filter(Boolean).every(part => normText(p.text).includes(part))) bad.push({ ...x, problem: 'quote not found in that text' });
  }
  return { ok: !bad.length && !!citations?.length, bad, checked: citations?.length || 0 };
}

/* ---------------- calling a model ---------------- */

// The model can look rules up by number and search the documents, so it isn't limited to what we found up front.
export const LOOKUP_TOOL = {
  name: 'look_up',
  description: 'Get the exact text of rules or sections by number. A CR rule number also returns its subrules ("613.8" gives 613.8, 613.8a, 613.8b…).',
  strict: true,
  input_schema: {
    type: 'object', additionalProperties: false, required: ['refs'],
    properties: { refs: { type: 'array', items: { type: 'string' }, description: 'Like "CR 613.8", "CR 702.19b", "CR Glossary: Trample", "IPG 2.1", "MTR 4.2".' } },
  },
};
export const SEARCH_TOOL = {
  name: 'search',
  description: 'Search the documents by keywords and get the best-matching rules or sections.',
  strict: true,
  input_schema: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } },
};
const MAX_ROUNDS = 6;

// Dollars per million tokens for prompt-cache reads; cache writes cost 1.25x the input price.
const CACHE_READ = { 'claude-opus-5-5': 0.2, 'claude-sonnet-5-5': 0.2, 'claude-haiku-5-5': 0.01 };
export const cost = (model, u) => {
  const [i, o] = PRICES[model] || [0, 0];
  return ((u?.input_tokens || 0) * i + (u?.cache_creation_input_tokens || 0) * i * 1.25 + (u?.cache_read_input_tokens || 0) * (CACHE_READ[model] || 0) + (u?.output_tokens || 0) * o) / 1e6;
};
const addUsage = (a, u = {}) => { for (const k of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']) a[k] = (a[k] || 0) + (u[k] || 0); return a; };

function lookUp(c, scope, refs) {
  const docsIn = scope === 'policy' ? ['cr', 'ipg', 'mtr'] : ['cr'];
  const out = [];
  for (const raw of (refs || []).slice(0, 20)) {
    const m = String(raw).trim().match(/^(?:(cr|ipg|mtr)\b\.?\s*)?(?:rule|section)?\s*(.+)$/i);
    const doc = (m?.[1] || 'cr').toLowerCase(), ref = (m?.[2] || '').trim();
    if (!docsIn.includes(doc)) continue;
    if (doc === 'cr' && /^\d{3}(\.\d{1,3})?$/.test(ref)) out.push(...family(c, ref, 30));
    else { const p = c.byRef.get(`${doc}/${ref.toLowerCase()}`) || c.byRef.get(`cr/glossary: ${ref.replace(/^glossary:\s*/i, '').toLowerCase()}`); if (p) out.push(p); }
  }
  return out;
}

/**
 * One conversation with a model that ends when it calls the answer tool. Look-ups and searches are answered from the
 * stored documents. Returns { input, usage, model, ms, seen } or { refused: true, ... }.
 */
export async function converse(c, { key, fetch: f = fetch, model, effort, system, content, scope = 'cr', answerTool = ANSWER_TOOL, tools = [LOOKUP_TOOL, SEARCH_TOOL, answerTool] }) {
  const t0 = Date.now(), usage = {}, seen = [];
  const messages = [{ role: 'user', content }];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await f('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      // Forced tool_choice isn't accepted by the current models; the prompt asks for the tool and strict keeps it valid.
      body: JSON.stringify({ model, max_tokens: 16000, system, tools, tool_choice: { type: 'auto' }, output_config: { effort }, messages }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${model}: ${data?.error?.message || 'HTTP ' + res.status}`);
    addUsage(usage, data.usage);
    if (data.stop_reason === 'refusal') return { refused: true, usage, model, ms: Date.now() - t0, seen };
    const blocks = data.content || [];
    const done = blocks.find(b => b.type === 'tool_use' && b.name === answerTool.name);
    if (done) return { input: typeof done.input === 'string' ? JSON.parse(done.input) : done.input, usage, model, ms: Date.now() - t0, seen };
    const calls = blocks.filter(b => b.type === 'tool_use');
    // The assistant turn goes back unchanged (thinking blocks included), followed by every tool result in one message.
    messages.push({ role: 'assistant', content: blocks });
    if (!calls.length) { messages.push({ role: 'user', content: 'Give your ruling by calling the answer tool.' }); continue; }
    messages.push({
      role: 'user', content: calls.map(b => {
        const ps = b.name === 'look_up' ? lookUp(c, scope, b.input?.refs) : b.name === 'search' ? retrieve(c, String(b.input?.query || ''), scope, { rules: 10, sections: 3 }) : [];
        seen.push(...ps.map(p => `${p.doc}/${p.ref}`));
        return { type: 'tool_result', tool_use_id: b.id, content: ps.length ? passagesText(ps) : 'Nothing found.' };
      }),
    });
  }
  throw new Error(`${model} didn't give a ruling in ${MAX_ROUNDS} rounds`);
}

/** Passages plus the rules that judge notes cite ("715.3" brings its subrules), so the model can quote them. */
export function withCited(c, passages, notes = []) {
  const out = new Map(passages.map(p => [`${p.doc}/${p.ref.toLowerCase()}`, p]));
  for (const n of notes) for (const ref of n.cites || []) {
    const doc = String(ref).match(/^(IPG|MTR) (.+)$/);
    const ps = doc ? [c.byRef.get(`${doc[1].toLowerCase()}/${doc[2]}`)].filter(Boolean)
      : /^\d{3}\.\d+$/.test(ref) ? family(c, ref, 10) : [c.byRef.get('cr/' + String(ref).toLowerCase())].filter(Boolean);
    for (const p of ps) out.set(`${p.doc}/${p.ref.toLowerCase()}`, p);
  }
  return [...out.values()];
}

/** The system prompt. Policy questions get the whole Infraction Procedure Guide, cached between questions. */
export function systemFor(c, scope) {
  if (scope !== 'policy') return SYSTEM.cr;
  const ipg = c.passages.filter(p => p.doc === 'ipg');
  return [{ type: 'text', text: SYSTEM.policy }, { type: 'text', text: 'The Infraction Procedure Guide:\n\n' + passagesText(ipg), cache_control: { type: 'ephemeral' } }];
}

/**
 * Answers a question with one setup. Returns the answer, its citations and whether they verified, plus which models
 * ran, the tokens, the cost in dollars and the time taken.
 */
export async function ask(c, question, { scope = 'cr', setup = 'hybrid', cards = '', notes = [], key, fetch: f } = {}) {
  const s = SETUPS[setup];
  if (!s) throw new Error('unknown setup ' + setup);
  const passages = withCited(c, retrieve(c, question, scope, { cards }), notes).filter(p => scope !== 'policy' || p.doc !== 'ipg');
  const docs = `Passages found for this question (look up or search for any others you need):\n\n${passagesText(passages)}` + (cards ? `\n\nCard texts:\n\n${cards}` : '')
    + (notes.length ? '\n\n' + notesText(notes) : '');
  const system = systemFor(c, scope);
  const steps = [], seen = new Set(passages.map(p => `${p.doc}/${p.ref}`));
  const run = async (step, extra = '') => {
    const r = await converse(c, { key, fetch: f, ...step, system, scope, content: `${docs}\n\nQuestion: ${question}${extra}` });
    r.seen.forEach(x => seen.add(x));
    steps.push({ model: r.model, usage: r.usage, cost: cost(r.model, r.usage), ms: r.ms, refused: !!r.refused, lookups: r.seen.length });
    return r;
  };
  let r = await run(s.answer);
  let v = r.refused ? { ok: false, bad: [], checked: 0 } : verifyCitations(c, r.input.citations);
  let escalated = false;
  if (s.check && (r.refused || !v.ok || r.input.confidence === 'low')) {
    escalated = true;
    const why = r.refused ? 'The first answer was declined.' : [
      `A first answer was:\n${r.input.answer}`,
      v.bad.length ? `These citations didn't check out against the documents: ${v.bad.map(b => `${b.doc.toUpperCase()} ${b.ref} (${b.problem})`).join('; ')}.` : '',
      r.input.confidence === 'low' ? 'It was marked low confidence.' : '',
      'Check it against the rules and give the correct ruling, quoting the rules exactly.',
    ].filter(Boolean).join('\n');
    r = await run(s.check, '\n\n' + why);
    v = r.refused ? { ok: false, bad: [], checked: 0 } : verifyCitations(c, r.input.citations);
  }
  const out = r.refused ? { answer: '', citations: [], confidence: 'low', in_scope: true } : r.input;
  return {
    ...out, refused: !!r.refused, verified: v.ok, bad: v.bad, escalated, setup, scope, passages: [...seen],
    cost: steps.reduce((a, x) => a + x.cost, 0), ms: steps.reduce((a, x) => a + x.ms, 0), steps,
  };
}

/* ---------------- answer cache ---------------- */

/** The same question asked with different spacing, case or a trailing "?" shares one cache entry. */
export const normQuestion = q => normText(q).replace(/[?.!\s]+$/, '');

export async function cacheKey(scope, question) {
  const bytes = new TextEncoder().encode(scope + '\n' + normQuestion(question));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** A cached answer for this question under the current document versions (counting the hit), or null. */
export async function cachedAnswer(db, c, scope, question) {
  const key = await cacheKey(scope, question), version = c.versions[scope];
  const row = await db.prepare('SELECT * FROM rules_answers WHERE key = ? AND version = ?').bind(key, version).first();
  if (!row) return null;
  await db.prepare('UPDATE rules_answers SET hits = hits + 1, last_hit_at = ? WHERE key = ? AND version = ?').bind(new Date().toISOString(), key, version).run();
  return { ...JSON.parse(row.answer), cached: true, hits: row.hits + 1 };
}

/** Stores an answer that verified. Unverified or declined answers aren't cached, so they're asked again next time. */
export async function storeAnswer(db, c, question, result) {
  if (!result.verified || result.refused || !result.in_scope) return false;
  const key = await cacheKey(result.scope, question);
  const keep = { answer: result.answer, citations: result.citations, confidence: result.confidence, in_scope: result.in_scope, verified: true, setup: result.setup, scope: result.scope };
  await db.prepare(`INSERT INTO rules_answers (key, version, scope, question, answer, setup, cost, created_at, hits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
    ON CONFLICT (key, version) DO UPDATE SET answer = excluded.answer, setup = excluded.setup, cost = excluded.cost, created_at = excluded.created_at`)
    .bind(key, c.versions[result.scope], result.scope, question.slice(0, 2000), JSON.stringify(keep), result.setup, result.cost || 0, new Date().toISOString()).run();
  return true;
}

/** A cached answer when there is one; otherwise asks, and caches the answer if it verified. */
export async function answer(db, c, question, opts = {}) {
  const scope = opts.scope || 'cr';
  const hit = await cachedAnswer(db, c, scope, question);
  if (hit) return hit;
  const result = await ask(c, question, opts);
  await storeAnswer(db, c, question, result);
  return result;
}

/** Removes answers made under older versions of the documents. Returns how many were removed. */
export async function pruneAnswers(db, c) {
  const r = await db.prepare('DELETE FROM rules_answers WHERE (scope = ? AND version <> ?) OR (scope = ? AND version <> ?)')
    .bind('cr', c.versions.cr, 'policy', c.versions.policy).run();
  return r.meta?.changes || 0;
}
