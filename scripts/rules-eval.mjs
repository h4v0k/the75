// Scores the rules assistant's setups (worker/rulesai.js SETUPS) against the judges' answers to the test sets, so the
// expensive and hybrid setups can be compared on accuracy, quotes that check out, cost and speed before one is chosen.
//
//   node scripts/rules-eval.mjs --reviews mitchell.csv,jackisch.csv        estimate the cost of a full run (no calls)
//   node scripts/rules-eval.mjs --reviews … --yes                         run it (needs ANTHROPIC_API_KEY; spends money)
//   node scripts/rules-eval.mjs --dry                                     run everything against a fake model, for free
//
// Options: --setups expensive,hybrid  --sets 1,2  --limit N (questions per set)  --min-reviewers 2
//          --include-unreviewed (score unreviewed questions against the proposed answer)  --out rules-eval
// The CSVs are the judges' review downloads from Admin → Rules test reviews. A question counts once at least
// --min-reviewers judges marked it and none marked it wrong without a correction; a judge's corrected answer
// replaces the proposed one. Each answer is graded by Opus 5.5 against that reference.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRules } from './rules.mjs';
import { parsePolicy } from './policy.mjs';
import { corpus, ask, cost, SETUPS, passagesText, retrieve } from '../worker/rulesai.js';
import { JUDGE_SETS } from '../worker/judgeset.js';

export const GRADER = { model: 'claude-opus-5-5', effort: 'medium' };
const scopeOf = set => (set.kind === 'policy' ? 'policy' : 'cr');

export function loadCorpus(dir = 'data-src') {
  const cr = parseRules(readFileSync(join(dir, 'comprehensive-rules.txt'), 'utf8'));
  const policy = { docs: ['mtr', 'ipg'].map(id => parsePolicy(id, readFileSync(join(dir, 'policy', id + '.txt'), 'utf8'))) };
  return corpus({ cr, policy });
}

/** RFC 4180 CSV, as the Admin download writes it (quoted cells, doubled quotes, CRLF, a BOM). */
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** One judge's download → { question text: { verdict, corrected, notes } }, matched by question text so set order can change. */
export function reviewOf(text) {
  const rows = parseCsv(text);
  const h = rows[0] || [];
  const col = name => h.indexOf(name);
  const out = new Map();
  for (const r of rows.slice(1)) if (r[col('Verdict')]) out.set(r[col('Question')], { verdict: r[col('Verdict')], corrected: (r[col('Corrected answer')] || '').trim(), notes: (r[col('Notes')] || '').trim() });
  return out;
}

/**
 * The reference for each question, from the judges' reviews. A "wrong" verdict's corrected answer replaces the proposed
 * one; a "fix" keeps the proposed answer with the judge's correction attached, since judges often write what to change
 * rather than a whole new answer. Notes are attached too. The grader reads corrections and notes as overriding the
 * reference where they differ. Left out: questions with too few reviews, "wrong" with no correction, "fix" with nothing
 * written.
 */
export function references(set, reviews, { minReviewers = 2, includeUnreviewed = false } = {}) {
  const out = [];
  for (const q of set.questions) {
    const marks = reviews.map(r => r.get(q.question)).filter(m => m && m.verdict !== 'unsure');
    const unusable = marks.some(m => (m.verdict === 'wrong' && !m.corrected) || (m.verdict === 'fix' && !m.corrected && !m.notes));
    if (marks.length < minReviewers || unusable) {
      if (includeUnreviewed) out.push({ q, answer: q.answer, judges: [], status: 'unreviewed', marks: marks.length });
      continue;
    }
    const replaced = marks.filter(m => m.verdict === 'wrong').map(m => m.corrected).at(-1);
    const judges = marks.flatMap(m => [m.verdict === 'fix' ? m.corrected : '', m.notes].filter(Boolean));
    out.push({ q, answer: replaced || q.answer, judges, status: replaced ? 'replaced' : marks.some(m => m.verdict === 'fix') ? 'corrected' : 'approved', marks: marks.length });
  }
  return out;
}

const GRADE_TOOL = {
  name: 'grade', strict: true,
  description: 'Grade the answer against the reference ruling.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['verdict', 'reason'],
    properties: {
      verdict: { type: 'string', enum: ['correct', 'partial', 'wrong'], description: 'correct: same ruling and nothing wrong added. partial: right ruling but missing or muddling something a player needs. wrong: a different ruling, or an error a player would act on.' },
      reason: { type: 'string', description: 'One sentence.' },
    },
  },
};

export async function grade({ key, fetch: f = fetch }, ref, got) {
  const judges = ref.judges?.length ? `\n\nJudges' corrections and notes on that ruling (where they differ from it, these win):\n${ref.judges.map(j => '- ' + j).join('\n')}` : '';
  const content = `Question: ${ref.q.question}\n\nReference ruling (reviewed by judges):\n${ref.answer}${judges}\n\nAnswer to grade:\n${got.answer || '(no answer)'}\n\nGrade the answer by calling the grade tool. Judge the ruling, not the wording.`;
  const res = await f('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: GRADER.model, max_tokens: 4000, tools: [GRADE_TOOL], tool_choice: { type: 'auto' }, output_config: { effort: GRADER.effort }, messages: [{ role: 'user', content }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`grader: ${data?.error?.message || 'HTTP ' + res.status}`);
  const b = (data.content || []).find(x => x.type === 'tool_use' && x.name === 'grade');
  if (!b) throw new Error('grader answered without the grade tool');
  return { ...(typeof b.input === 'string' ? JSON.parse(b.input) : b.input), cost: cost(GRADER.model, data.usage) };
}

/** How many of the reference's rules the answer cited ("702.19" counts "702.19b", and the other way round). */
export function ruleRecall(ref, got) {
  const want = ref.q.rules.map(r => (r.includes('/') ? r : 'cr/' + r).toLowerCase());
  const have = (got.citations || []).map(x => `${x.doc}/${x.ref}`.toLowerCase());
  if (!want.length) return 1;
  return want.filter(w => have.some(h => h === w || h.startsWith(w) || w.startsWith(h))).length / want.length;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

/** Runs every setup on every reference question and grades the answers. */
export async function runEval(c, { sets, setups, key, fetch: f, concurrency = 4, log = () => {} }) {
  const results = [];
  for (const { set, refs } of sets) {
    for (const setup of setups) {
      const rows = await pool(refs, concurrency, async ref => {
        let got, g;
        try { got = await ask(c, ref.q.question, { scope: scopeOf(set), setup, key, fetch: f }); }
        catch (e) { got = { answer: '', citations: [], error: e.message, cost: 0, ms: 0, steps: [] }; }
        try { g = got.error ? { verdict: 'wrong', reason: 'error: ' + got.error, cost: 0 } : await grade({ key, fetch: f }, ref, got); }
        catch (e) { g = { verdict: 'ungraded', reason: e.message, cost: 0 }; }
        log(`${set.title} · ${setup} · #${ref.q.id}: ${g.verdict}${got.verified ? '' : ' (quotes not verified)'}`);
        return { set: set.id, setup, id: ref.q.id, area: ref.q.area, question: ref.q.question, reference: ref.answer, status: ref.status, ...got, grade: g, recall: ruleRecall(ref, got) };
      });
      results.push(...rows);
    }
  }
  return results;
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');
const usd = x => '$' + (x < 1 ? x.toFixed(3) : x.toFixed(2));

export function summarize(results) {
  const groups = new Map();
  for (const r of results) { const k = `${r.set}|${r.setup}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  return [...groups.values()].map(rs => {
    const n = rs.length, by = v => rs.filter(r => r.grade.verdict === v).length;
    const ms = rs.map(r => r.ms).sort((a, b) => a - b);
    return {
      set: rs[0].set, setup: rs[0].setup, questions: n, correct: by('correct'), partial: by('partial'), wrong: by('wrong'), ungraded: by('ungraded'),
      verified: rs.filter(r => r.verified).length, escalated: rs.filter(r => r.escalated).length, errors: rs.filter(r => r.error).length,
      recall: rs.reduce((a, r) => a + r.recall, 0) / (n || 1),
      cost: rs.reduce((a, r) => a + (r.cost || 0), 0), graderCost: rs.reduce((a, r) => a + (r.grade.cost || 0), 0),
      medianSec: (ms[Math.floor(n / 2)] || 0) / 1000, maxSec: (ms[n - 1] || 0) / 1000,
    };
  });
}

export function scorecard(results, { title = 'Rules assistant scorecard', note = '' } = {}) {
  const sum = summarize(results);
  const L = [`# ${title}`, ''];
  if (note) L.push(note, '');
  for (const set of [...new Set(sum.map(s => s.set))]) {
    L.push(`## ${JUDGE_SETS[set].title}`, '', '| Setup | Correct | Partial | Wrong | Quotes check out | Cites the judges’ rules | Rechecked | Cost | Per question | Median time |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const s of sum.filter(x => x.set === set)) {
      L.push(`| ${s.setup} | ${s.correct}/${s.questions} (${pct(s.correct, s.questions)}) | ${s.partial} | ${s.wrong} | ${pct(s.verified, s.questions)} | ${pct(s.recall, 1)} | ${SETUPS[s.setup]?.check ? s.escalated : '–'} | ${usd(s.cost)} | ${usd(s.cost / (s.questions || 1))} | ${s.medianSec.toFixed(1)}s |`);
    }
    L.push('');
  }
  L.push('## Setups', '', ...Object.entries(SETUPS).map(([k, v]) => `- **${k}**: ${v.label}`), '');
  const misses = results.filter(r => r.grade.verdict !== 'correct');
  if (misses.length) {
    L.push('## Answers that weren’t graded correct', '');
    for (const r of misses) L.push(`- **${r.setup}, set ${r.set} #${r.id}** (${r.grade.verdict}): ${r.question}`, `  - Answer: ${(r.answer || r.error || '').replace(/\n/g, ' ')}`, `  - Grader: ${r.grade.reason}`);
    L.push('');
  }
  const grader = sum.reduce((a, s) => a + s.graderCost, 0);
  L.push(`Grading cost ${usd(grader)} (${GRADER.model}), not included above.`);
  return L.join('\n');
}

/**
 * A rough cost for a run, before spending anything: prompt size from the passages each question would get, plus
 * allowances for one look-up round, the answer's thinking and text, the hybrid's rechecks and the grader.
 */
export function estimate(c, { sets, setups, recheckRate = 0.3 }) {
  const tok = s => Math.ceil(s.length / 4);
  const ipg = tok(passagesText(c.passages.filter(p => p.doc === 'ipg')));
  const call = (model, input, cachedTok, n) => n * cost(model, { input_tokens: input * 2 + 2000, cache_read_input_tokens: cachedTok * 2, output_tokens: 2500 });
  const out = [];
  let total = 0;
  for (const { set, refs } of sets) {
    const scope = scopeOf(set);
    const input = refs.reduce((a, r) => a + tok(passagesText(retrieve(c, r.q.question, scope))) + 1200, 0) / (refs.length || 1);
    const cached = scope === 'policy' ? ipg : 0;
    for (const setup of setups) {
      const s = SETUPS[setup];
      let d = call(s.answer.model, input, cached, refs.length);
      if (s.check) d += call(s.check.model, input + 800, cached, refs.length * recheckRate);
      const g = refs.length * cost(GRADER.model, { input_tokens: 1200, output_tokens: 600 });
      out.push({ set: set.id, setup, questions: refs.length, answers: d, grading: g });
      total += d + g;
    }
  }
  return { rows: out, total };
}

/** A stand-in for the API that answers with the reference ruling and real quotes, so a dry run costs nothing. */
export function fakeFetch(c, refs) {
  const byQ = new Map(refs.map(r => [r.q.question, r]));
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    const text = body.messages[0].content;
    const ref = [...byQ.values()].find(r => text.includes(r.q.question));
    const usage = { input_tokens: Math.ceil(JSON.stringify(body).length / 4), output_tokens: 400 };
    const reply = (name, input) => ({ ok: true, json: async () => ({ stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 't1', name, input }] }) });
    if (body.tools.some(t => t.name === 'grade')) return reply('grade', { verdict: 'correct', reason: 'Dry run.' });
    const citations = (ref?.q.rules || []).map(r => {
      const [doc, ref2] = r.includes('/') ? r.split('/') : ['cr', r];
      const p = c.byRef.get(`${doc}/${ref2.toLowerCase()}`) || c.passages.find(x => x.doc === doc && x.ref.startsWith(ref2));
      return p && { doc, ref: p.ref, quote: (p.text.split('\n').find(l => l.length >= 20) || p.text).slice(0, 80) };
    }).filter(Boolean);
    return reply('answer', { answer: ref?.answer || 'Dry run.', citations, confidence: 'high', in_scope: true });
  };
}

/** Retries rate limits, overloads and server errors (honouring retry-after), so a long run doesn't lose answers to them. */
export const retrying = (f, tries = 6) => async (url, init) => {
  for (let i = 0; ; i++) {
    const res = await f(url, init);
    if (i >= tries - 1 || !(res.status === 429 || res.status >= 500)) return res;
    const wait = Number(res.headers?.get?.('retry-after')) * 1000 || Math.min(60000, 2000 * 2 ** i);
    await new Promise(r => setTimeout(r, wait));
  }
};

function args(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    const m = argv[i].match(/^--([\w-]+)$/);
    if (!m) continue;
    a[m[1]] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return a;
}

export async function main(argv = process.argv.slice(2)) {
  const a = args(argv);
  const setups = String(a.setups || 'expensive,hybrid').split(',');
  for (const s of setups) if (!SETUPS[s]) throw new Error('unknown setup ' + s);
  const reviews = a.reviews ? String(a.reviews).split(',').map(f => reviewOf(readFileSync(f, 'utf8'))) : [];
  const dry = !!a.dry;
  const opts = { minReviewers: a['min-reviewers'] != null ? +a['min-reviewers'] : 2, includeUnreviewed: !!a['include-unreviewed'] || (dry && !reviews.length) };
  const sets = String(a.sets || '1,2').split(',').map(id => JUDGE_SETS[id]).filter(Boolean).map(set => ({ set, refs: references(set, reviews, opts).slice(0, a.limit ? +a.limit : undefined) }));
  for (const { set, refs } of sets) console.log(`${set.title}: ${refs.length} questions (${refs.filter(r => r.status === 'unreviewed').length} unreviewed)`);
  const c = loadCorpus();
  const est = estimate(c, { sets, setups });
  for (const r of est.rows) console.log(`  estimate: set ${r.set} ${r.setup}: ${usd(r.answers)} answering + ${usd(r.grading)} grading`);
  console.log(`Estimated total: ${usd(est.total)}`);
  if (!dry && !a.yes) { console.log('Nothing was sent. Add --yes to run it for real, or --dry to run against a fake model.'); return null; }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!dry && !key) throw new Error('ANTHROPIC_API_KEY isn’t set');
  const f = dry ? fakeFetch(c, sets.flatMap(s => s.refs)) : retrying(fetch);
  const results = await runEval(c, { sets, setups, key: key || 'dry', fetch: f, log: console.log });
  const dir = a.out || 'rules-eval';
  mkdirSync(dir, { recursive: true });
  const md = scorecard(results, { note: dry ? 'Dry run against a fake model: these numbers only show the harness works.' : `Run ${new Date().toISOString().slice(0, 10)}.` });
  writeFileSync(join(dir, 'scorecard.md'), md);
  writeFileSync(join(dir, 'results.json'), JSON.stringify(results, null, 1));
  console.log(`\nWrote ${join(dir, 'scorecard.md')} and results.json`);
  return results;
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
