// The rules assistant as a service: "Ask a judge" on /rules.
//   Game rules: worker/rulesai.js answers from the Comprehensive Rules (Sonnet, with an Opus recheck when a quote doesn't
//     check out or it isn't confident), cached per question.
//   Tournament policy (Competitive REL): a judge's two steps. First intake: what a floor judge would ask before ruling
//     (up to 3 questions, two rounds at most). Then a council: three Sonnet judges rule independently, sharing one cached
//     copy of the IPG; if they agree on the infraction and penalty that ruling stands, and only a split goes to an Opus
//     chief judge, who reads all three and decides.
// Admin → Rules assistant has the on/off switches, the daily budget and the exam: each test question from the judges'
// sets (worker/judgeset*.js) run through the bot and graded by Opus against the judge-reviewed answer.
import { ANSWER_TOOL, LOOKUP_TOOL, SEARCH_TOOL, SYSTEM, ask, cachedAnswer, converse, corpus, cost, passagesText, retrieve, storeAnswer, systemFor, verifyCitations } from './rulesai.js';
import { JUDGE_SETS } from './judgeset.js';
import { loadNotes, notesFor, notesText } from './judgenotes.js';
import { cardContext } from './judgecards.js';

export const CR_SETUP = 'hybrid';
const PANEL = { model: 'claude-sonnet-5-5', effort: 'medium' };
const INTAKE = { model: 'claude-sonnet-5-5', effort: 'low' };
const CHAIR = { model: 'claude-opus-5-5', effort: 'high' };
const GRADER = { model: 'claude-opus-5-5', effort: 'medium' };

/* ---------------- documents ---------------- */

async function asset(env, path) {
  const r = await env.ASSETS.fetch(new Request('https://assets.local' + path));
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) throw new Error(`asset ${path}: ${r.status}`);
  return r.json();
}
let loaded = null;
/** The rules and policy documents as rulesai.js passages, built once per data version. */
export async function loadCorpus(env) {
  const m = await asset(env, '/data/manifest.json');
  if (loaded?.v === m.v) return loaded.c;
  const [cr, policy] = await Promise.all([asset(env, `/data/v/${m.v}/rules.json`), asset(env, `/data/v/${m.v}/policy.json`)]);
  loaded = { v: m.v, c: corpus({ cr, policy }) };
  loaded.c.dataV = m.v;
  return loaded.c;
}

/**
 * What goes to the model with a question besides the rules: the judge notes that apply, and the Oracle text and
 * Wizards' rulings of the cards it names, minus rulings a note says a later rules change overturned (and plus that note).
 */
export async function context(env, c, scope, text) {
  const all = (await loadNotes(env.DB)).filter(n => n.scope === scope && n.status !== 'off');
  const drops = all.flatMap(n => (n.drops || []).map(d => ({ key: n.key, re: new RegExp(d, 'i') })));
  const cards = await cardContext(path => asset(env, path), c.dataV, text, { drops });
  const notes = notesFor(all, scope, text);
  for (const k of cards.dropped) if (!notes.some(n => n.key === k)) notes.push(all.find(n => n.key === k));
  return { notes, cards: cards.text };
}

/* ---------------- settings, budget, log ---------------- */

export const DEFAULTS = { cr_public: '0', policy_public: '0', daily_budget: '5', per_user_daily: '15' };
export async function settings(db) {
  const rows = (await db.prepare('SELECT key, value FROM ai_settings').all()).results;
  return { ...DEFAULTS, ...Object.fromEntries(rows.map(r => [r.key, r.value])) };
}
export async function saveSettings(db, patch) {
  const ok = Object.entries(patch || {}).filter(([k]) => k in DEFAULTS).map(([k, v]) => [k, String(typeof v === 'boolean' ? +v : v).slice(0, 20)]);
  if (ok.length) await db.batch(ok.map(([k, v]) => db.prepare('INSERT INTO ai_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, v)));
  return settings(db);
}
const today = () => new Date().toISOString().slice(0, 10);
// The daily budget covers what people ask. Exams are an admin's back-end checks, so they don't count against it (their
// cost still shows in the usage numbers).
export const spentToday = async db => (await db.prepare("SELECT COALESCE(SUM(cost), 0) AS c FROM rules_log WHERE at >= ? AND kind <> 'exam'").bind(today()).first()).c;
export const logUse = (db, { user, scope, kind, cost: c = 0, cached = false }) =>
  db.prepare('INSERT INTO rules_log (user_id, scope, kind, cost, cached, at) VALUES (?, ?, ?, ?, ?, ?)').bind(user || null, scope, kind, c, cached ? 1 : 0, new Date().toISOString()).run();
/** Holds `est` dollars of today's budget for a call about to run: one conditional INSERT, so parallel calls can't all pass the check.
 *  Returns the row id, or null when the day's budget (spent plus held plus `est`) wouldn't fit. */
export async function reserve(db, { user, scope, est, budget }) {
  const r = await db.prepare("INSERT INTO rules_log (user_id, scope, kind, cost, cached, at) SELECT ?, ?, 'hold', ?, 0, ? WHERE (SELECT COALESCE(SUM(cost), 0) FROM rules_log WHERE at >= ? AND kind <> 'exam') + ? <= ?")
    .bind(user || null, scope, est, new Date().toISOString(), today(), est, budget).run();
  return r.meta.changes ? r.meta.last_row_id : null;
}
/** Replaces a hold with what the call really cost. */
export const settle = (db, id, { kind, cost: c }) => db.prepare('UPDATE rules_log SET kind = ?, cost = ? WHERE id = ?').bind(kind, c, id).run();
/** Drops a hold when the call failed. */
export const release = (db, id) => db.prepare("DELETE FROM rules_log WHERE id = ? AND kind = 'hold'").bind(id).run();
export async function usage(db) {
  const day = await db.prepare("SELECT scope, kind, COUNT(*) AS n, SUM(cached) AS cached, ROUND(SUM(cost), 4) AS cost FROM rules_log WHERE at >= ? GROUP BY scope, kind").bind(today()).all();
  const week = await db.prepare('SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(cost), 0), 4) AS cost FROM rules_log WHERE at >= ?').bind(new Date(Date.now() - 7 * 864e5).toISOString()).first();
  return { today: day.results, week };
}

/* ---------------- game rules ---------------- */

/** A Comprehensive Rules question: the cached answer when there is one, otherwise asked and (if it verified) cached. */
export async function askRules(env, c, question, { setup = CR_SETUP } = {}) {
  const hit = await cachedAnswer(env.DB, c, 'cr', question);
  if (hit) return hit;
  const { notes, cards } = await context(env, c, 'cr', question);
  const r = await ask(c, question, { scope: 'cr', setup, notes, cards, key: env.ANTHROPIC_API_KEY });
  await storeAnswer(env.DB, c, question, r);
  return r;
}

/* ---------------- tournament policy: intake and council ---------------- */

const PENALTIES = ['No penalty', 'Warning', 'Game Loss', 'Match Loss', 'Disqualification'];
const RULING_TOOL = (() => {
  const t = structuredClone(ANSWER_TOOL);
  t.description = 'Give the ruling: the infraction, the penalty, the fix, with a quote from each section or rule it relies on.';
  t.input_schema.required = [...t.input_schema.required, 'infraction', 'penalty'];
  t.input_schema.properties.infraction = { type: 'string', description: 'The infraction exactly as the IPG names it (e.g. "Game Rule Violation", "Looking at Extra Cards", "Communication Policy Violation"), or "No infraction".' };
  t.input_schema.properties.penalty = { type: 'string', enum: PENALTIES };
  t.input_schema.properties.answer.description = 'The ruling in plain English: the infraction and penalty, any upgrade or downgrade, then the fix step by step. Three to eight sentences.';
  return t;
})();
const CLARIFY_TOOL = {
  name: 'clarify', strict: true,
  description: 'Before ruling: either say the facts are enough, or ask the players what a floor judge would need to know.',
  input_schema: {
    type: 'object', additionalProperties: false, required: ['ready', 'questions'],
    properties: {
      ready: { type: 'boolean', description: 'true when the facts are enough to rule (questions empty).' },
      questions: {
        type: 'array', description: 'At most 3, most important first.',
        items: {
          type: 'object', additionalProperties: false, required: ['question', 'why', 'options'],
          properties: {
            question: { type: 'string', description: 'Short and plain, as a judge would ask a player.' },
            why: { type: 'string', description: 'Which part of the ruling depends on it, in a few words.' },
            options: { type: 'array', items: { type: 'string' }, description: '2 to 4 likely answers, short. Empty only if no short answers fit.' },
          },
        },
      },
    },
  },
};
// The same tools (and system prompt) for intake and every council judge, so they share one cached copy of the IPG.
const POLICY_TOOLS = [LOOKUP_TOOL, SEARCH_TOOL, RULING_TOOL, CLARIFY_TOOL];

const INTAKE_ASK = `Don't rule yet. You're the floor judge who has just been called to the table. Decide whether you know enough to give the ruling, then call the clarify tool.
Ask only about facts that would change the infraction, the penalty, an upgrade or downgrade, or the fix, and that the situation doesn't already state: for example when the error was noticed and by whom, how many game actions have happened since, whether the player knew it was wrong or gained from it, what was said, whether it's within the window to fix it. Don't ask about anything already stated, and don't ask more than three. If the facts are enough, set ready to true.`;
const PERSPECTIVES = [
  'Work from the definitions: read the definition of each infraction that could apply and decide which one this situation actually meets, then the penalty and fix it prescribes.',
  'Before settling on an infraction, check the alternatives a careful judge would rule out: could this be Cheating, a communication or shortcut issue, or no infraction at all? Then check for upgrades and downgrades.',
  'Start from what the players need at the table: the fix (backups, partial fixes, what each player does next), then make sure the infraction and penalty behind that fix are right.',
];

const facts = (situation, answers) => situation.trim() + (answers?.length ? '\n\nAnswers to the judge’s questions:\n' + answers.map(a => `- ${a.question} ${a.answer}`).join('\n') : '');
const policyDocs = (c, text, notes = [], cards = '') => `Passages found for this situation (look up or search for any others you need; the IPG is above):\n\n${passagesText(retrieve(c, text, 'policy').filter(p => p.doc !== 'ipg'))}`
  + (cards ? `\n\nCard texts:\n\n${cards}` : '') + (notes.length ? '\n\n' + notesText(notes) : '');
const step = r => ({ model: r.model, cost: cost(r.model, r.usage), ms: r.ms });

/** Intake: { ready, questions, cost, ms }. */
export async function intake(env, c, situation, answers = []) {
  const text = facts(situation, answers);
  const { notes, cards } = await context(env, c, 'policy', text);
  const r = await converse(c, { key: env.ANTHROPIC_API_KEY, ...INTAKE, scope: 'policy', system: systemFor(c, 'policy'), tools: POLICY_TOOLS, answerTool: CLARIFY_TOOL,
    content: `${policyDocs(c, text, notes, cards)}\n\nSituation at Competitive REL:\n${text}\n\n${INTAKE_ASK}` });
  const s = step(r);
  if (r.refused) return { ready: true, questions: [], ...s };
  const qs = (r.input.questions || []).filter(q => q?.question).slice(0, 3).map(q => ({ question: q.question, why: q.why || '', options: (q.options || []).slice(0, 4) }));
  return { ready: !!r.input.ready || !qs.length, questions: r.input.ready ? [] : qs, ...s };
}

const normInfraction = s => String(s || '').toLowerCase().replace(/^(game play error|tournament error|unsporting conduct)\s*[-—–:]\s*/, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const vote = r => `${normInfraction(r.infraction)}|${String(r.penalty || '').toLowerCase()}`;

/** The council: { ...ruling, verified, council: { agreed, votes, chaired }, cost, ms, steps }. */
export async function council(env, c, situation, answers = []) {
  const text = facts(situation, answers);
  const { notes, cards } = await context(env, c, 'policy', text);
  const docs = policyDocs(c, text, notes, cards);
  const system = systemFor(c, 'policy');
  const key = env.ANTHROPIC_API_KEY;
  const steps = [];
  const panel = await Promise.all(PERSPECTIVES.map(async (how, i) => {
    try {
      const r = await converse(c, { key, ...PANEL, scope: 'policy', system, tools: POLICY_TOOLS, answerTool: RULING_TOOL,
        content: `${docs}\n\nSituation at Competitive REL:\n${text}\n\nYou are judge ${i + 1} of 3 on a panel; rule independently. ${how}\nGive your ruling by calling the answer tool.` });
      steps.push(step(r));
      if (r.refused) return null;
      return { ...r.input, check: verifyCitations(c, r.input.citations) };
    } catch (e) { console.error('council judge', e); return null; }
  }));
  const votes = panel.filter(Boolean);
  const tally = new Map();
  for (const v of votes) tally.set(vote(v), [...(tally.get(vote(v)) || []), v]);
  const top = [...tally.values()].sort((a, b) => b.length - a.length)[0] || [];
  const agreed = votes.length === 3 && top.length === 3;
  let final = agreed ? (top.find(v => v.check.ok && v.confidence === 'high') || top.find(v => v.check.ok)) : null;
  let chaired = false;
  if (!final) {
    // A split, a missing judge, or nobody's quotes checking out: the chief judge reads every opinion and decides.
    chaired = true;
    const opinions = votes.map((v, i) => `Judge ${i + 1}: ${v.infraction}, ${v.penalty}.\n${v.answer}\nCited: ${(v.citations || []).map(x => `${x.doc.toUpperCase()} ${x.ref}`).join(', ') || 'nothing'}${v.check.ok ? '' : `\n(Quotes that didn't check out against the documents: ${v.check.bad.map(b => `${b.doc.toUpperCase()} ${b.ref}`).join(', ') || 'none given'})`}`).join('\n\n');
    const r = await converse(c, { key, ...CHAIR, scope: 'policy', system, tools: POLICY_TOOLS, answerTool: RULING_TOOL,
      content: `${docs}\n\nSituation at Competitive REL:\n${text}\n\nA panel of judges ruled on this and ${votes.length < 3 ? 'not every judge could rule' : 'didn’t agree'}:\n\n${opinions || '(no rulings)'}\n\nYou are the head judge. Weigh their reasoning against the IPG and MTR text (look up anything you need), decide the correct ruling, and give it by calling the answer tool. Don't split the difference: pick what the documents support.` });
    steps.push(step(r));
    final = r.refused ? null : { ...r.input, check: verifyCitations(c, r.input.citations) };
  }
  const out = final || { answer: '', citations: [], confidence: 'low', in_scope: true, infraction: '', penalty: '', check: { ok: false, bad: [] } };
  const { check, ...ruling } = out;
  return {
    ...ruling, verified: check.ok, bad: check.bad, scope: 'policy', refused: !final,
    council: { agreed, chaired, votes: votes.map(v => ({ infraction: v.infraction, penalty: v.penalty })) },
    cost: steps.reduce((a, x) => a + x.cost, 0), ms: Math.max(0, ...steps.slice(0, 3).map(x => x.ms)) + (chaired ? steps.at(-1)?.ms || 0 : 0), steps,
  };
}

/* ---------------- the exam ---------------- */

/** The judges' reviews of a set from D1, as references: approved answers, and corrected ones where a judge wrote one. */
export async function references(db, setId) {
  const set = JUDGE_SETS[setId];
  if (!set) return [];
  const rows = (await db.prepare('SELECT a.qid, a.verdict, a.corrected, a.notes FROM judge_answers a JOIN judge_reviews r ON r.id = a.review_id WHERE r.set_id = ? AND a.verdict NOT IN (\'\', \'unsure\')').bind(setId).all()).results;
  const out = [];
  set.questions.forEach((q, i) => {
    const qid = q.id ?? i + 1;
    const marks = rows.filter(r => r.qid === qid);
    // A set marked selfChecked (written from the rules but not yet reviewed) grades against its own answers until a judge reviews it.
    if (!marks.length && set.selfChecked) { out.push({ qid, q, answer: q.answer, judges: [], marks: 0 }); return; }
    if (!marks.length || marks.some(m => (m.verdict === 'wrong' && !m.corrected.trim()) || (m.verdict === 'fix' && !m.corrected.trim() && !m.notes.trim()))) return;
    const replaced = marks.filter(m => m.verdict === 'wrong').map(m => m.corrected.trim()).at(-1);
    const judges = marks.flatMap(m => [m.verdict === 'fix' ? m.corrected.trim() : '', m.notes.trim()].filter(Boolean));
    out.push({ qid, q, answer: replaced || q.answer, judges, marks: marks.length });
  });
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
async function grade(key, ref, got, rulesText = '') {
  const judges = ref.judges?.length ? `\n\nJudges' corrections and notes on that ruling (where they differ from it, these win):\n${ref.judges.map(j => '- ' + j).join('\n')}` : '';
  // The rule text cited by the reference and the answer: a short reference ruling leaves details out, and the grader
  // must check an extra claim against the rules, not mark it wrong from memory.
  const rules = rulesText ? `\n\nThe rules text cited by the reference ruling and the answer (authoritative):\n${rulesText}` : '';
  const source = ref.marks ? 'reviewed by judges' : 'written from the Comprehensive Rules, Wizards’ update bulletins and Oracle text; not yet reviewed by a judge';
  const content = `Question: ${ref.q.question}\n\nReference ruling (${source}):\n${ref.answer}${judges}${rules}\n\nAnswer to grade:\n${got || '(no answer)'}\n\nGrade the answer by calling the grade tool. Judge the ruling, not the wording. The reference ruling can be brief: an extra detail in the answer is fine if the rules text above supports it, and wrong only if the rules contradict it. Mark partial when the answer leaves out something the reference or the judges' notes say a player needs.`;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: GRADER.model, max_tokens: 4000, tools: [GRADE_TOOL], tool_choice: { type: 'auto' }, output_config: { effort: GRADER.effort }, messages: [{ role: 'user', content }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`grader: ${data?.error?.message || 'HTTP ' + res.status}`);
  const b = (data.content || []).find(x => x.type === 'tool_use' && x.name === 'grade');
  if (!b) throw new Error('grader answered without the grade tool');
  return { ...(typeof b.input === 'string' ? JSON.parse(b.input) : b.input), cost: cost(GRADER.model, data.usage) };
}
/** The text of every rule or section the reference and the answer cite (CR rules with their parent), capped. */
function citedText(c, ref, citations) {
  const keys = new Set([...ref.q.rules.map(r => (r.includes('/') ? r : 'cr/' + r).toLowerCase()), ...(citations || []).map(x => `${x.doc}/${String(x.ref).replace(/^(rule|section)\s+/i, '').trim()}`.toLowerCase())]);
  const ps = [];
  for (const k of keys) {
    const p = c.byRef.get(k);
    if (p && !ps.includes(p)) ps.push(p);
    const parent = /^cr\/\d{3}\.\d+[a-z]$/.test(k) && c.byRef.get(k.slice(0, -1));
    if (parent && !ps.includes(parent)) ps.push(parent);
  }
  return passagesText(ps).slice(0, 24000);
}
const recall = (ref, citations) => {
  const want = ref.q.rules.map(r => (r.includes('/') ? r : 'cr/' + r).toLowerCase());
  const have = (citations || []).map(x => `${x.doc}/${x.ref}`.toLowerCase());
  return want.length ? want.filter(w => have.some(h => h === w || h.startsWith(w) || w.startsWith(h))).length / want.length : 1;
};

/** One exam question: the bot answers fresh (no cache, no intake questions), Opus grades it, the result is stored. */
export async function examQuestion(env, c, { run, setId, qid }) {
  const refs = await references(env.DB, setId);
  const ref = refs.find(r => r.qid === qid);
  if (!ref) return null;
  const policy = JUDGE_SETS[setId].kind === 'policy';
  const q = ref.q.question + (ref.q.cards && !/^any /i.test(ref.q.cards) ? `\n(Cards involved: ${ref.q.cards})` : '');
  const got = policy ? await council(env, c, q)
    : await ask(c, q, { scope: 'cr', setup: CR_SETUP, ...(await context(env, c, 'cr', q)), key: env.ANTHROPIC_API_KEY });
  const g = await grade(env.ANTHROPIC_API_KEY, ref, policy ? `${got.infraction}; ${got.penalty}.\n${got.answer}` : got.answer, citedText(c, ref, got.citations));
  const row = { run, set_id: setId, qid, setup: policy ? 'council' : CR_SETUP, verdict: g.verdict, reason: g.reason, verified: got.verified ? 1 : 0,
    recall: recall(ref, got.citations), cost: got.cost, grade_cost: g.cost, ms: got.ms,
    answer: JSON.stringify({ answer: got.answer, infraction: got.infraction, penalty: got.penalty, council: got.council, escalated: got.escalated, citations: (got.citations || []).map(x => `${x.doc.toUpperCase()} ${x.ref}`) }) };
  await env.DB.prepare(`INSERT INTO rules_evals (run, set_id, qid, setup, verdict, reason, verified, recall, cost, grade_cost, ms, answer, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(row.run, row.set_id, row.qid, row.setup, row.verdict, row.reason, row.verified, row.recall, row.cost, row.grade_cost, row.ms, row.answer, new Date().toISOString()).run();
  return { ...row, answer: JSON.parse(row.answer), question: ref.q.question, reference: ref.answer };
}

/** Past exam runs, newest first, with their scores. */
export async function examRuns(db) {
  return (await db.prepare(`SELECT run, set_id, setup, COUNT(*) AS n, SUM(verdict = 'correct') AS correct, SUM(verdict = 'partial') AS partial, SUM(verdict = 'wrong') AS wrong,
    SUM(verified) AS verified, ROUND(AVG(recall), 3) AS recall, ROUND(SUM(cost), 4) AS cost, ROUND(SUM(grade_cost), 4) AS grade_cost, ROUND(AVG(ms)) AS ms, MIN(at) AS at
    FROM rules_evals GROUP BY run ORDER BY MIN(at) DESC LIMIT 20`).all()).results;
}
export const examMisses = async (db, run) => (await db.prepare("SELECT qid, verdict, reason, answer FROM rules_evals WHERE run = ? AND verdict <> 'correct' ORDER BY qid").bind(run).all()).results
  .map(r => ({ ...r, answer: JSON.parse(r.answer) }));
export const SYSTEM_PROMPTS = SYSTEM;

/** The cached answer for a game-rules question, or null (never asks). */
export const cachedOnly = (db, c, question) => cachedAnswer(db, c, 'cr', question);

/* ---------------- queued exams (run by the every-2-minutes cron) ---------------- */
// An exam can be queued without a browser: put {"run":"…","set":1,"limit":N?} in ai_settings under exam_queue (Admin
// or straight into D1). Each cron tick answers a couple of questions, so a whole set finishes over a few ticks.
// Before each question an exam_status row says what started, so a run killed mid-question still leaves a trace.
const setKey = (db, k, v) => db.prepare('INSERT INTO ai_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, v);
/** The Cloudflare data center this code is running in (for the exam log), or '?'. */
async function colo() {
  try { return ((await (await fetch('https://www.cloudflare.com/cdn-cgi/trace')).text()).match(/^colo=(\w+)/m) || [])[1] || '?'; } catch { return '?'; }
}

export async function examTick(env, { perTick = 2 } = {}) {
  if (!env.ANTHROPIC_API_KEY) return { skipped: 'no key' };
  const st = await settings(env.DB);
  if (!st.exam_queue) return { skipped: 'nothing queued' };
  if (st.exam_lock && Date.now() - Number(st.exam_lock) < 6 * 60e3) return { skipped: 'another tick is running' };
  await setKey(env.DB, 'exam_lock', String(Date.now())).run();
  let q;
  try { q = JSON.parse(st.exam_queue); } catch { await env.DB.batch([env.DB.prepare("DELETE FROM ai_settings WHERE key IN ('exam_queue', 'exam_lock')")]); return { skipped: 'bad queue' }; }
  try {
    if (!Array.isArray(q.qids)) q.qids = (await references(env.DB, q.set)).map(r => r.qid).slice(0, q.limit || 999);
    const take = q.qids.splice(0, perTick);
    await env.DB.batch([setKey(env.DB, 'exam_queue', JSON.stringify(q)), setKey(env.DB, 'exam_status', JSON.stringify({ run: q.run, started: take, at: new Date().toISOString() }))]);
    const c = await loadCorpus(env);
    const done = await Promise.all(take.map(async qid => {
      try {
        const r = await examQuestion(env, c, { run: q.run, setId: q.set, qid });
        if (r) await logUse(env.DB, { scope: JUDGE_SETS[q.set].kind === 'policy' ? 'policy' : 'cr', kind: 'exam', cost: r.cost + r.grade_cost });
        return { qid, verdict: r?.verdict };
      } catch (e) {
        const msg = String(e?.message || e);
        // Scheduled runs can land in a Cloudflare data center in a region the Anthropic API doesn't serve, which it refuses
        // with "Request not allowed". Put the question back for a later tick (which usually runs elsewhere), up to 3 tries.
        if (/request not allowed/i.test(msg)) {
          q.tries ||= {};
          q.tries[qid] = (q.tries[qid] || 0) + 1;
          if (q.tries[qid] < 3) { q.qids.push(qid); return { qid, retry: q.tries[qid], colo: await colo() }; }
        }
        await env.DB.prepare('INSERT INTO rules_evals (run, set_id, qid, setup, verdict, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(q.run, q.set, qid, 'error', 'error', `${msg} (${await colo()})`.slice(0, 500), new Date().toISOString()).run();
        return { qid, error: msg };
      }
    }));
    await env.DB.batch(q.qids.length ? [setKey(env.DB, 'exam_queue', JSON.stringify(q)), setKey(env.DB, 'exam_status', JSON.stringify({ run: q.run, finished: take, left: q.qids.length, results: done, at: new Date().toISOString() }))]
      : [env.DB.prepare("DELETE FROM ai_settings WHERE key = 'exam_queue'"), setKey(env.DB, 'exam_status', JSON.stringify({ run: q.run, done: true, at: new Date().toISOString() }))]);
    return { run: q.run, done };
  } finally {
    await env.DB.prepare("DELETE FROM ai_settings WHERE key = 'exam_lock'").run();
  }
}
