// /tools/judge: Ask a judge. Game rules answers come from the Comprehensive Rules with every quote checked word for
// word; tournament policy (Competitive REL) first asks what a floor judge would, then a panel of three rules on it
// (worker/rulesbot.js). Signed in only; each part has a switch in Admin.
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from '../router';
import { Empty, ErrorBox, Icon, Segmented, Spinner, Tag, useAsync } from '../components/ui';
import { useAuth } from '../state';
import { useTitle } from '../hooks';
import { sectionUrl } from '../lib/policy';
import * as api from '../lib/api';
import { t } from '../lib/i18n';

type Scope = 'cr' | 'policy';
const termId = (s: string) => 'g-' + s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function citeLink(c: api.AiCitation) {
  if (c.doc !== 'cr') return { to: sectionUrl(c.doc, c.ref), label: `${c.doc.toUpperCase()} ${c.ref}` };
  if (/^glossary:/i.test(c.ref)) { const term = c.ref.replace(/^glossary:\s*/i, ''); return { to: `/rules/glossary#${termId(term)}`, label: t('Glossary: {term}', { term }) }; }
  return { to: `/rules/${c.ref}`, label: `CR ${c.ref}` };
}

export function AskJudgePage() {
  useTitle(t('Ask a judge'));
  const { user } = useAuth();
  const cfg = useAsync(() => api.aiConfig(), [user?.id]);
  const [scope, setScope] = useState<Scope>('cr');
  useEffect(() => { if (cfg.data && !cfg.data.cr && cfg.data.policy) setScope('policy'); }, [cfg.data]);
  if (cfg.loading) return <Spinner />;
  if (cfg.error) return <div className="wrap page"><ErrorBox error={cfg.error} onRetry={cfg.reload} /></div>;
  const c = cfg.data!;
  return (
    <div className="wrap page cr ask">
      <div className="page-head"><h1>{t('Ask a judge')}</h1><Link className="btn small" to="/rules"><Icon name="search" size={14} />{t('Rules lookup')}</Link></div>
      <div className="ai-disclaimer" role="note">
        <p><Icon name="warn" size={15} /> <b>{t('AI answers, not official rulings.')}</b> {c.policy ? t('Ask a judge uses AI to read the Comprehensive Rules, the Infraction Procedure Guide and the Magic Tournament Rules and checks every quote word for word against them, but its answers and reasoning can still be wrong.') : t('Ask a judge uses AI to read the Comprehensive Rules and checks every quote word for word against them, but its answers and reasoning can still be wrong.')}</p>
        <p>{t('It does not replace a judge. Don’t use it in place of a judge’s review or ruling: at an event, call a judge, and the judges there decide.')}</p>
      </div>
      {!c.signedIn ? (
        <Empty title={t('Sign in to ask')} icon="user"><Link className="btn primary" to={`/login?next=${encodeURIComponent('/tools/judge')}`}>{t('Sign in')}</Link></Empty>
      ) : !c.cr && !c.policy ? (
        <Empty title={t('Not switched on yet')} icon="info"><p className="muted">{t('Ask a judge is still being tested with local judges.')}</p></Empty>
      ) : (
        <>
          {c.cr && c.policy && <Segmented label={t('Kind of question')} value={scope} onChange={v => setScope(v as Scope)} options={[{ value: 'cr', label: t('Game rules') }, { value: 'policy', label: t('Tournament (Competitive REL)') }]} />}
          {scope === 'cr' ? <RulesAsk beta={c.beta.cr} /> : <PolicyAsk beta={c.beta.policy} />}
        </>
      )}
    </div>
  );
}

function RulesAsk({ beta }: { beta: boolean }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<api.AiRuling | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null); setR(null);
    try { setR(await api.askRules(q)); } catch (x: any) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <>
      <form className="ask-form" onSubmit={go}>
        <label className="field"><span>{t('Your rules question')} {beta && <Tag tone="warn">{t('Admin preview')}</Tag>}</span>
          <textarea value={q} onChange={e => setQ(e.target.value)} rows={4} maxLength={2000} placeholder={t('e.g. Blood Moon and Urborg, Tomb of Yawgmoth are both out. Are my lands Swamps?')} /></label>
        <div className="row-end"><button className="btn primary" disabled={busy || q.trim().length < 12}>{busy ? t('Looking it up…') : t('Ask')}</button></div>
      </form>
      {busy && <Spinner label={t('Reading the rules (this can take 20 seconds)…')} />}
      {err && <ErrorBox error={err} />}
      {r && <Ruling r={r} />}
    </>
  );
}

function PolicyAsk({ beta }: { beta: boolean }) {
  const [situation, setSituation] = useState('');
  const [asked, setAsked] = useState<api.AiQuestion[]>([]);
  const [answers, setAnswers] = useState<{ question: string; answer: string }[]>([]);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<api.AiRuling | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const reset = () => { setAsked([]); setAnswers([]); setDraft({}); setRound(0); setR(null); setErr(null); };
  const send = async (next: { question: string; answer: string }[], nextRound: number, skip = false) => {
    setBusy(true); setErr(null);
    try {
      const res = await api.askPolicy(situation, next, nextRound, skip);
      setAnswers(next); setRound(nextRound);
      if (res.questions?.length && !res.answer) { setAsked(res.questions); setDraft({}); setR(null); }
      else { setAsked([]); setR(res); }
    } catch (x: any) { setErr(x); } finally { setBusy(false); }
  };
  const withDraft = () => [...answers, ...asked.map((q, i) => ({ question: q.question, answer: (draft[i] || '').trim() })).filter(a => a.answer)];
  return (
    <>
      <form className="ask-form" onSubmit={e => { e.preventDefault(); reset(); send([], 0); }}>
        <label className="field"><span>{t('What happened?')} {beta && <Tag tone="warn">{t('Admin preview')}</Tag>}</span>
          <textarea value={situation} onChange={e => { setSituation(e.target.value); if (round) reset(); }} rows={5} maxLength={2000}
            placeholder={t('e.g. My opponent cast Consider, then noticed they had drawn two cards instead of one. We called a judge right away.')} /></label>
        <div className="row-end"><button className="btn primary" disabled={busy || situation.trim().length < 12}>{busy && !asked.length ? t('Thinking…') : t('Get a ruling')}</button></div>
      </form>
      {asked.length > 0 && (
        <section className="panel ask-questions">
          <h2>{t('The judge has a few questions')}</h2>
          <p className="muted small">{t('Answering helps get the ruling right. Skip any you don’t know.')}</p>
          {answers.length > 0 && <ul className="muted small">{answers.map((a, i) => <li key={i}>{a.question} <b>{a.answer}</b></li>)}</ul>}
          {asked.map((q, i) => (
            <div key={i} className="ask-q">
              <p><b>{q.question}</b>{q.why && <span className="muted small"> — {q.why}</span>}</p>
              {q.options.length > 0 && <div className="row-gap wrap-row">{q.options.map(o => <button key={o} type="button" className={`chip ${draft[i] === o ? '' : 'off'}`} aria-pressed={draft[i] === o} onClick={() => setDraft(d => ({ ...d, [i]: d[i] === o ? '' : o }))}>{o}</button>)}</div>}
              <input value={q.options.includes(draft[i] || '') ? '' : draft[i] || ''} onChange={e => setDraft(d => ({ ...d, [i]: e.target.value }))} placeholder={q.options.length ? t('Or type your own answer') : t('Your answer')} aria-label={q.question} />
            </div>
          ))}
          <div className="row-end row-gap">
            <button className="btn" disabled={busy} onClick={() => send(withDraft(), 2, true)}>{t('Rule with what I’ve said')}</button>
            <button className="btn primary" disabled={busy || !Object.values(draft as Record<number, string>).some(v => v.trim())} onClick={() => send(withDraft(), round + 1)}>{busy ? t('Thinking…') : t('Continue')}</button>
          </div>
        </section>
      )}
      {busy && <Spinner label={asked.length ? t('The panel is deliberating (up to a minute)…') : t('Reading the situation…')} />}
      {err && <ErrorBox error={err} />}
      {r && <Ruling r={r} />}
    </>
  );
}

function Ruling({ r }: { r: api.AiRuling }) {
  if (r.refused || !r.answer) return <section className="panel ask-ruling"><p>{t('No ruling this time. Try rewording the question.')}</p></section>;
  if (!r.in_scope) return <section className="panel ask-ruling"><p>{r.answer}</p></section>;
  return (
    <section className="panel ask-ruling">
      {r.infraction && <h2>{r.infraction}{r.penalty ? ` · ${r.penalty}` : ''}</h2>}
      <p className="ask-answer">{r.answer}</p>
      <div className="row-gap wrap-row small">
        {r.verified ? <Tag tone="ok">{t('Quotes checked against the rules')}</Tag> : <Tag tone="warn">{t('Some quotes didn’t check out: read the rules below')}</Tag>}
        {r.confidence !== 'high' && <Tag tone="warn">{r.confidence === 'low' ? t('Low confidence') : t('Medium confidence')}</Tag>}
        {r.council && <Tag tone="info">{r.council.agreed ? t('Panel of 3 agreed') : r.council.chaired ? t('Panel split; head judge decided') : t('Panel')}</Tag>}
        {r.cached && <Tag>{t('Answered before')}</Tag>}
        {typeof r.cost === 'number' && <span className="muted">${r.cost.toFixed(3)}</span>}
      </div>
      {r.citations?.length > 0 && (
        <ol className="ask-cites">{r.citations.map((c, i) => { const l = citeLink(c); return <li key={i}><Link to={l.to}><b>{l.label}</b></Link><blockquote>{c.quote}</blockquote></li>; })}</ol>
      )}
      {r.council && !r.council.agreed && r.council.votes.length > 0 && (
        <details className="small"><summary>{t('How the panel ruled')}</summary><ul>{r.council.votes.map((v, i) => <li key={i}>{t('Judge {n}: {infraction}, {penalty}', { n: i + 1, infraction: v.infraction, penalty: v.penalty })}</li>)}</ul></details>
      )}
      <p className="muted small ask-disclaimer">{t('AI answer: it can contain errors. Not an official ruling, and not a substitute for a judge’s review or ruling.')}</p>
    </section>
  );
}
