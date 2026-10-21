// /judge/<link>: a judge reviews a rules test set (worker/judgeset.js). No account needed; the link is the key.
// Each answer saves as it changes, so the judge can stop and come back. Not linked from anywhere or indexed.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Empty, ErrorBox, Icon, Segmented, Spinner, useAsync } from '../components/ui';
import { toast } from '../state';
import * as api from '../lib/api';
import type { JudgeAnswer, JudgeQuestion, JudgeVerdict } from '../lib/api';
import { loadPolicy, type PolicyData, type PolicyDocId } from '../lib/data';
import { citeLabel, sectionUrl } from '../lib/policy';

const VERDICTS: { value: Exclude<JudgeVerdict, ''>; label: string }[] = [
  { value: 'correct', label: 'Correct' }, { value: 'fix', label: 'Needs a fix' }, { value: 'wrong', label: 'Wrong' }, { value: 'unsure', label: 'Not sure' },
];
type Filter = 'all' | 'todo' | 'flagged';
type Status = 'saving' | 'saved' | 'error';
const blank = (qid: number): JudgeAnswer => ({ qid, verdict: '', corrected: '', notes: '' });

export function JudgePage({ id }: { id: string }) {
  const r = useAsync(() => api.judgeReview(id), [id]);
  useEffect(() => {
    document.title = 'Rules review · the75';
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  if (r.loading) return <Spinner label="Loading the questions…" />;
  if (r.error) return <div className="wrap page">{/404|valid/i.test(r.error.message) ? <Empty title="This review link isn’t valid" icon="warn"><p>Ask for a new link.</p></Empty> : <ErrorBox error={r.error} onRetry={r.reload} />}</div>;
  return <Review id={id} data={r.data!} />;
}

function Review({ id, data }: { id: string; data: api.JudgeReview }) {
  const { set } = data;
  const [answers, setAnswers] = useState<Record<number, JudgeAnswer>>(() => Object.fromEntries(data.answers.map(a => [a.qid, a])));
  const [status, setStatus] = useState<Record<number, Status>>({});
  const [filter, setFilter] = useState<Filter>('all');
  const [notes, setNotes] = useState(data.review.notes);
  const [submitted, setSubmitted] = useState(data.review.submitted_at);
  const timers = useRef<Record<number, number>>({});
  const policy = set.kind === 'policy';
  const [docs, setDocs] = useState<PolicyData | null>(null);
  useEffect(() => { if (policy) loadPolicy().then(setDocs, () => {}); }, [policy]);

  const save = async (a: JudgeAnswer) => {
    setStatus(s => ({ ...s, [a.qid]: 'saving' }));
    try { await api.saveJudgeAnswer(id, a); setStatus(s => ({ ...s, [a.qid]: 'saved' })); }
    catch (e: any) { setStatus(s => ({ ...s, [a.qid]: 'error' })); toast(e.message, 'bad'); }
  };
  /** Verdicts save right away; typing saves after a short pause. */
  const change = (qid: number, patch: Partial<JudgeAnswer>, now = false) => {
    const next: JudgeAnswer = { ...blank(qid), ...answers[qid], ...patch };
    setAnswers(a => ({ ...a, [qid]: next }));
    clearTimeout(timers.current[qid]);
    if (now) save(next); else timers.current[qid] = window.setTimeout(() => save(next), 800);
  };

  const done = set.questions.filter(q => answers[q.id]?.verdict).length;
  const list = useMemo(() => set.questions.filter(q => {
    const v = answers[q.id]?.verdict || '';
    return filter === 'all' || (filter === 'todo' ? !v : v === 'fix' || v === 'wrong' || v === 'unsure');
  }), [filter, answers, set]);

  const finish = async (submit: boolean) => {
    try { setSubmitted((await api.updateJudgeReview(id, { notes, submitted: submit })).submitted_at); toast(submit ? 'Sent. Thank you!' : 'Reopened', 'ok'); }
    catch (e: any) { toast(e.message, 'bad'); }
  };

  return (
    <div className="wrap page jr">
      <div className="page-head"><h1>{set.title}</h1></div>
      <p className="muted jr-lede">
        {data.review.name ? <>Thanks for reviewing, {data.review.name}. </> : null}
        {policy
          ? <>Every question is about Competitive REL and has a proposed answer and the sections it relies on (the Infraction Procedure Guide and the Magic Tournament Rules: {set.effective}; each reference opens that section). Regular REL and Professional REL are left out.</>
          : <>Each question has a proposed answer and the rules it relies on (Comprehensive Rules effective {set.effective}; rule numbers open the rule).</>}
        {' '}Pick a verdict, and if the answer needs a fix or is wrong, write the correct answer. Everything saves as you go, so you can stop and come back to this link.
        {policy ? '' : ' Gameplay rules only: no tournament policy.'}
      </p>
      <div className="jr-bar">
        <div className="jr-progress" role="progressbar" aria-valuemin={0} aria-valuemax={set.questions.length} aria-valuenow={done}>
          <span style={{ width: `${(100 * done) / set.questions.length}%` }} />
        </div>
        <span className="small"><b>{done}</b> of {set.questions.length} reviewed</span>
        <Segmented<Filter> label="Show" value={filter} onChange={setFilter}
          options={[{ value: 'all', label: 'All' }, { value: 'todo', label: 'To review' }, { value: 'flagged', label: 'Flagged' }]} />
      </div>

      <ol className="jr-list">{list.map(q => <Question key={q.id} q={q} a={answers[q.id]} status={status[q.id]} refs={policy ? policyRefs(q.rules, docs) : crRefs(q.rules)} onChange={(p, now) => change(q.id, p, now)} />)}</ol>
      {!list.length && <p className="muted">{filter === 'todo' ? 'Nothing left to review.' : 'Nothing flagged.'}</p>}

      <section className="panel jr-final">
        <h2>Anything else?</h2>
        <label className="field"><span>General notes, and any questions you think the bot should be tested on</span>
          <textarea rows={5} value={notes} maxLength={20000} onChange={e => setNotes(e.target.value)}
            onBlur={() => api.updateJudgeReview(id, { notes }).catch((e: any) => toast(e.message, 'bad'))} />
        </label>
        {submitted
          ? <p className="row-gap wrap-row"><span><Icon name="check" size={14} /> Sent. You can still change answers; they keep saving.</span><button className="btn small" onClick={() => finish(false)}>Reopen</button></p>
          : <p className="row-gap wrap-row"><button className="btn primary" onClick={() => finish(true)}>I’m finished</button><span className="muted small">{done < set.questions.length ? `${set.questions.length - done} still without a verdict.` : 'All questions have a verdict.'}</span></p>}
      </section>
    </div>
  );
}

type Ref = { to: string; label: string };
const crRefs = (rules: string[]): Ref[] => rules.map(n => ({ to: `/rules/${n}`, label: n }));
/** "mtr/4.2" → MTR 4.2 at /policy/mtr/4.2; JAR references are labelled with their heading once the documents load. */
function policyRefs(rules: string[], docs: PolicyData | null): Ref[] {
  return rules.map(r => {
    const [d, n] = r.split('/') as [PolicyDocId, string];
    const doc = docs?.docs.find(x => x.id === d), s = doc?.sections.find(x => x.n === n);
    return { to: sectionUrl(d, n), label: doc && s ? citeLabel(doc, s) : `${d.toUpperCase()} ${/^\d|^[A-Z]$/.test(n) ? n : n.replace(/-/g, ' ')}` };
  });
}

function Question({ q, a, status, refs, onChange }: { q: JudgeQuestion; a?: JudgeAnswer; status?: Status; refs: Ref[]; onChange: (p: Partial<JudgeAnswer>, now?: boolean) => void }) {
  const v = a?.verdict || '';
  const open = v === 'fix' || v === 'wrong' || !!a?.corrected;
  return (
    <li className={`jr-q${v ? ' v-' + v : ''}`}>
      <div className="jr-head muted small"><b>#{q.id}</b> · {q.area}{q.cards ? <> · {q.cards}</> : null}
        <span className="jr-status">{status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : status === 'error' ? 'Not saved' : ''}</span></div>
      <p className="jr-question">{q.question}</p>
      <div className="jr-answer"><span className="muted small">Proposed answer</span><p>{q.answer}</p>
        <p className="small">{refs.some(x => x.to.startsWith('/policy')) ? 'Sources' : 'Rules'}: {refs.map((x, i) => <span key={x.to}>{i > 0 && ', '}<a href={x.to} target="_blank" rel="noopener">{x.label}</a></span>)}</p>
      </div>
      <div className="jr-verdict" role="radiogroup" aria-label={`Verdict for question ${q.id}`}>
        {VERDICTS.map(x => <button key={x.value} type="button" role="radio" aria-checked={v === x.value} className={`btn small${v === x.value ? ' on v-' + x.value : ''}`}
          onClick={() => onChange({ verdict: v === x.value ? '' : x.value }, true)}>{x.label}</button>)}
      </div>
      {open && <label className="field"><span>Correct answer</span><textarea rows={3} maxLength={5000} value={a?.corrected || ''} onChange={e => onChange({ corrected: e.target.value })} /></label>}
      <label className="field"><span>Notes (optional)</span><textarea rows={2} maxLength={5000} value={a?.notes || ''} onChange={e => onChange({ notes: e.target.value })} /></label>
    </li>
  );
}
