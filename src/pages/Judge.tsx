// /judge/<link>: a judge reviews a rules test set (worker/judgeset.js). No account needed; the link is the key.
// Each answer saves as it changes, so the judge can stop and come back. Not linked from anywhere or indexed.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Empty, ErrorBox, Icon, Segmented, Spinner, useAsync } from '../components/ui';
import { toast } from '../state';
import * as api from '../lib/api';
import type { JudgeAnswer, JudgeQuestion, JudgeVerdict } from '../lib/api';
import { loadPolicy, type PolicyData, type PolicyDocId } from '../lib/data';
import { citeLabel, sectionUrl } from '../lib/policy';
import { t } from '../lib/i18n';

const VERDICTS: { value: Exclude<JudgeVerdict, ''>; label: string }[] = [
  { value: 'correct', label: t('Correct') }, { value: 'fix', label: t('Needs a fix') }, { value: 'wrong', label: t('Wrong') }, { value: 'unsure', label: t('Not sure') },
];
type Filter = 'all' | 'todo' | 'flagged';
type Status = 'saving' | 'saved' | 'error';
const blank = (qid: number): JudgeAnswer => ({ qid, verdict: '', corrected: '', notes: '' });

export function JudgePage({ id }: { id: string }) {
  const r = useAsync(() => api.judgeReview(id), [id]);
  useEffect(() => {
    document.title = t('Rules review') + ' · the75';
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  if (r.loading) return <Spinner label={t('Loading the questions…')} />;
  if (r.error) return <div className="wrap page">{/404|valid/i.test(r.error.message) ? <Empty title={t('This review link isn’t valid')} icon="warn"><p>{t('Ask for a new link.')}</p></Empty> : <ErrorBox error={r.error} onRetry={r.reload} />}</div>;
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
    try { setSubmitted((await api.updateJudgeReview(id, { notes, submitted: submit })).submitted_at); toast(submit ? t('Sent. Thank you!') : t('Reopened'), 'ok'); }
    catch (e: any) { toast(e.message, 'bad'); }
  };

  return (
    <div className="wrap page jr">
      <div className="page-head"><h1>{set.title}</h1></div>
      <p className="muted jr-lede">
        {data.review.name ? <>{t('Thanks for reviewing, {name}.', { name: data.review.name })} </> : null}
        {policy
          ? <>{t('Every question is about Competitive REL and has a proposed answer and the sections it relies on (the Infraction Procedure Guide and the Magic Tournament Rules: {date}; each reference opens that section). Regular REL and Professional REL are left out.', { date: set.effective })}</>
          : <>{t('Each question has a proposed answer and the rules it relies on (Comprehensive Rules effective {date}; rule numbers open the rule).', { date: set.effective })}</>}
        {' '}{t('Pick a verdict, and if the answer needs a fix or is wrong, write the correct answer. Everything saves as you go, so you can stop and come back to this link.')}
        {policy ? '' : ' ' + t('Gameplay rules only: no tournament policy.')}
      </p>
      <div className="jr-bar">
        <div className="jr-progress" role="progressbar" aria-valuemin={0} aria-valuemax={set.questions.length} aria-valuenow={done}>
          <span style={{ width: `${(100 * done) / set.questions.length}%` }} />
        </div>
        <span className="small">{t('{done} of {total} reviewed', { done, total: set.questions.length })}</span>
        <Segmented<Filter> label={t('Show')} value={filter} onChange={setFilter}
          options={[{ value: 'all', label: t('All') }, { value: 'todo', label: t('To review') }, { value: 'flagged', label: t('Flagged') }]} />
      </div>

      <ol className="jr-list">{list.map(q => <Question key={q.id} q={q} a={answers[q.id]} status={status[q.id]} refs={policy ? policyRefs(q.rules, docs) : crRefs(q.rules)} onChange={(p, now) => change(q.id, p, now)} />)}</ol>
      {!list.length && <p className="muted">{filter === 'todo' ? t('Nothing left to review.') : t('Nothing flagged.')}</p>}

      <section className="panel jr-final">
        <h2>{t('Anything else?')}</h2>
        <label className="field"><span>{t('General notes, and any questions you think the bot should be tested on')}</span>
          <textarea rows={5} value={notes} maxLength={20000} onChange={e => setNotes(e.target.value)}
            onBlur={() => api.updateJudgeReview(id, { notes }).catch((e: any) => toast(e.message, 'bad'))} />
        </label>
        {submitted
          ? <p className="row-gap wrap-row"><span><Icon name="check" size={14} /> {t('Sent. You can still change answers; they keep saving.')}</span><button className="btn small" onClick={() => finish(false)}>{t('Reopen')}</button></p>
          : <p className="row-gap wrap-row"><button className="btn primary" onClick={() => finish(true)}>{t('I’m finished')}</button><span className="muted small">{done < set.questions.length ? t('{n} still without a verdict.', { n: set.questions.length - done }) : t('All questions have a verdict.')}</span></p>}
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
        <span className="jr-status">{status === 'saving' ? t('Saving…') : status === 'saved' ? t('Saved') : status === 'error' ? t('Not saved') : ''}</span></div>
      <p className="jr-question">{q.question}</p>
      <div className="jr-answer"><span className="muted small">{t('Proposed answer')}</span><p>{q.answer}</p>
        <p className="small">{refs.some(x => x.to.startsWith('/policy')) ? t('Sources:') : t('Rules:')} {refs.map((x, i) => <span key={x.to}>{i > 0 && ', '}<a href={x.to} target="_blank" rel="noopener">{x.label}</a></span>)}</p>
      </div>
      <div className="jr-verdict" role="radiogroup" aria-label={t('Verdict for question {n}', { n: q.id })}>
        {VERDICTS.map(x => <button key={x.value} type="button" role="radio" aria-checked={v === x.value} className={`btn small${v === x.value ? ' on v-' + x.value : ''}`}
          onClick={() => onChange({ verdict: v === x.value ? '' : x.value }, true)}>{x.label}</button>)}
      </div>
      {open && <label className="field"><span>{t('Correct answer')}</span><textarea rows={3} maxLength={5000} value={a?.corrected || ''} onChange={e => onChange({ corrected: e.target.value })} /></label>}
      <label className="field"><span>{t('Notes (optional)')}</span><textarea rows={2} maxLength={5000} value={a?.notes || ''} onChange={e => onChange({ notes: e.target.value })} /></label>
    </li>
  );
}
