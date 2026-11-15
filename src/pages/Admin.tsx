// For admins: site numbers, new sign-ups and the issue reports people send in.
import { useEffect, useState, type ReactNode } from 'react';
import { Avatar, Empty, ErrorBox, Icon, Segmented, Spinner, Tag, useAsync } from '../components/ui';
import { Link } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { ago, fmtDate } from '../lib/cards';

type Status = 'new' | 'done' | 'ignored';
type Filter = Status | 'all';

export function AdminPage() {
  const { user, setUser } = useAuth();
  if (!user?.is_admin) return <div className="wrap page"><Empty title="Admins only" icon="shield" /></div>;
  return (
    <div className="wrap page">
      <div className="page-head"><h1>Admin</h1></div>
      {/* The same setting as in Settings → Admin. */}
      <label className="mana-check"><input type="checkbox" checked={!!user.admin_private} onChange={async e => {
        try { setUser(await api.updateMe({ admin_private: e.target.checked })); } catch (err: any) { toast(err.message, 'bad'); }
      }} /> Show private decks (everyone’s private decks appear in Decks and on profiles, and open for you)</label>
      <StatsPanel />
      <WatchPanel />
      <DiscordPanel />
      <RulesAiPanel />
      <JudgePanel />
      <ReportsPanel />
    </div>
  );
}

/**
 * A collapsible admin section. Its title bar opens and closes it; buttons in `actions` work without toggling it.
 * Whether it's open is remembered per section in this browser.
 */
function Section({ id, title, actions, children }: { id: string; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const key = 'admin-open:' + id;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  return (
    <details className="panel admin-section" open={open}
      onToggle={e => { const o = e.currentTarget.open; setOpen(o); try { localStorage.setItem(key, o ? '1' : '0'); } catch { /* private mode */ } }}>
      <summary className="panel-head">
        <h2><Icon name="forward" size={14} className="admin-chev" />{title}</h2>
        {actions && <span className="row-gap" onClick={e => e.preventDefault()}>{actions}</span>}
      </summary>
      {children}
    </details>
  );
}

function StatsPanel() {
  const s = useAsync(() => api.adminStats(), []);
  if (s.loading) return <Spinner />;
  if (s.error) return <ErrorBox error={s.error} onRetry={s.reload} />;
  const d = s.data!;
  const tiles: [string, number][] = [['Members', d.users], ['Decks', d.decks], ['Public decks', d.public_decks], ['Comments', d.comments], ['Open reports', d.open_reports]];
  return (
    <>
      <div className="admin-tiles">
        {tiles.map(([label, n]) => <div key={label} className="admin-tile"><b>{n.toLocaleString()}</b><span className="muted small">{label}</span></div>)}
      </div>
      <Section id="signups" title="Recent sign-ups" actions={<button className="btn small" onClick={s.reload}><Icon name="refresh" size={14} />Refresh</button>}>
        {!d.recent_users?.length ? <p className="muted">Nobody yet.</p> : (
          <ul className="admin-users">
            {d.recent_users.map((u, i) => (
              <li key={`${u.email}-${i}`}>
                <Avatar name={u.username || u.email} size={32} />
                <div className="grow">
                  <div>{u.username ? <Link to={`/users/${u.username}`}>{u.username}</Link> : <span className="muted">No username yet</span>}</div>
                  <div className="muted small au-email">{u.email} · joined {fmtDate(u.created_at)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

/** Local watch party: players whose records post to the local Discord after each round, by name as in the results. */
function WatchPanel() {
  const w = useAsync(() => api.watchPlayers(), []);
  const hook = useAsync(() => api.watchHook(), []);
  const [hookUrl, setHookUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<string[]>) => {
    setBusy(true);
    try { await f(); setName(''); w.reload(); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <Section id="watch" title="Local watch party">
      <p className="muted small">Only admins see this list. Use the name exactly as it shows in the results (the player page name).</p>
      {w.loading ? <Spinner /> : w.error ? <ErrorBox error={w.error} onRetry={w.reload} /> : (
        <ul className="plain-list">
          {(w.data || []).map(n => (
            <li key={n} className="row-gap">
              <Link to={`/players/${encodeURIComponent(n)}`}>{n}</Link>
              <button className="btn small" disabled={busy} onClick={() => run(() => api.removeWatch(n))}>Remove</button>
            </li>
          ))}
          {!w.data?.length && <li className="muted">Nobody pinned yet.</li>}
        </ul>
      )}
      <form className="row-gap" onSubmit={e => { e.preventDefault(); if (name.trim()) run(() => api.addWatch(name)); }}>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Player name" aria-label="Player name" autoComplete="off" />
        <button className="btn primary small" disabled={busy || !name.trim()}>Add</button>
      </form>
      <h3>Discord updates</h3>
      <p className="muted small">After each round of a live event, one message to this webhook with the record of every player above who is still in the event, linked to their player page on the75.</p>
      {hook.loading ? <Spinner /> : hook.data ? (
        <p className="row-gap"><Tag tone="ok">Connected</Tag>
          <button className="btn small" disabled={busy} onClick={async () => { setBusy(true); try { await api.clearWatchHook(); hook.reload(); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); } }}>Disconnect</button>
        </p>
      ) : (
        <form className="row-gap" onSubmit={async e => {
          e.preventDefault(); setBusy(true);
          try { await api.setWatchHook(hookUrl); setHookUrl(''); toast('Connected. A test message was posted.', 'ok'); hook.reload(); }
          catch (err: any) { toast(err.message, 'bad'); } finally { setBusy(false); }
        }}>
          <input type="password" value={hookUrl} onChange={e => setHookUrl(e.target.value)} placeholder="https://discord.com/api/webhooks/…" aria-label="Discord webhook URL" autoComplete="off" />
          <button className="btn primary small" disabled={busy || !hookUrl.trim()}>Connect</button>
        </form>
      )}
    </Section>
  );
}

/** Discord /ask: people ask about events, players and formats in plain English; Haiku answers from MetaScout's data. */
function DiscordPanel() {
  const st = useAsync(() => api.discordStatus(), []);
  const [token, setToken] = useState('');
  const [budget, setBudget] = useState('');
  const [home, setHome] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await f(); if (ok) toast(ok, 'ok'); setToken(''); st.reload(); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const s = st.data;
  return (
    <Section id="discord" title="Discord /ask">
      <p className="muted small">Anyone in a server with the app can type <code>/ask</code> and a question, like “What was Nick Odenheimer’s record after round 3 at Worlds?” Answers come from the75’s tournament data, its judge assistant, and Wizards’ and other Magic sites (web search).</p>
      {st.loading ? <Spinner /> : st.error ? <ErrorBox error={st.error} onRetry={st.reload} /> : s?.connected ? (
        <>
          <p className="row-gap"><Tag tone="ok">Connected</Tag>
            {s.install && <a className="btn small" href={s.install} target="_blank" rel="noopener noreferrer">Add to a server</a>}
            <button className="btn small" disabled={busy} onClick={() => run(api.registerDiscord, '/ask registered again.')}>Register /ask</button>
            <button className="btn small" disabled={busy} onClick={() => run(api.disconnectDiscord)}>Switch off</button>
          </p>
          <p className="row-gap small">Model:
            <button className={`btn small${s.model === 'haiku' ? ' primary' : ''}`} disabled={busy} onClick={() => run(() => api.setDiscordModel('haiku'), 'Haiku answers now.')}>Haiku (cheapest)</button>
            <button className={`btn small${s.model === 'sonnet' ? ' primary' : ''}`} disabled={busy} onClick={() => run(() => api.setDiscordModel('sonnet'), 'Sonnet answers now.')}>Sonnet (smarter, ~20× the cost)</button>
          </p>
          <p className="row-gap small">Silly questions:
            <button className={`btn small${s.snark ? ' primary' : ''}`} disabled={busy} onClick={() => run(() => api.setDiscordSnark(true), 'Snark on for silly questions.')}>Snarky</button>
            <button className={`btn small${!s.snark ? ' primary' : ''}`} disabled={busy} onClick={() => run(() => api.setDiscordSnark(false), 'Polite no for silly questions.')}>Polite</button>
            <span className="muted">Real questions always get straight answers.</span>
          </p>
          <form className="row-gap small" onSubmit={e => { e.preventDefault(); if (budget) run(() => api.setDiscordBudget(Number(budget)), 'Daily budget saved.').then(() => setBudget('')); }}>
            <span>Today: {s.asked} question{s.asked === 1 ? '' : 's'}, ${s.spent.toFixed(3)} of ${s.budget} a day.</span>
            <input type="number" min="0.5" max="100" step="0.5" value={budget} onChange={e => setBudget(e.target.value)} placeholder={`$${s.budget}`} aria-label="Daily budget in dollars" style={{ width: '6em' }} />
            <button className="btn small" disabled={busy || !budget}>Set daily budget</button>
          </form>
          <form className="row-gap small" onSubmit={e => { e.preventDefault(); run(() => api.setDiscordHome(home ?? s.home), (home ?? s.home).trim() ? 'Home area saved.' : 'Home area cleared.').then(() => setHome(null)); }}>
            <span>Home area:</span>
            <input value={home ?? s.home} onChange={e => setHome(e.target.value)} placeholder="e.g. Tampa, FL" aria-label="Home area for local events" maxLength={80} style={{ width: '12em' }} />
            <button className="btn small" disabled={busy || home == null}>Save</button>
            <span className="muted">Where “local RCQs” means when nobody names a place.</span>
          </form>
          <DiscordQuestions />
        </>
      ) : (
        <>
          <p className="small">In the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">Discord Developer Portal</a>: New Application → Bot → Reset Token, then paste the token here. Connecting sets the app’s endpoint to <code style={{ overflowWrap: 'anywhere' }}>{s?.endpoint}</code> and registers /ask.</p>
          <form className="row-gap" onSubmit={e => { e.preventDefault(); run(() => api.connectDiscord(token), 'Connected. Now add it to your server.'); }}>
            <input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder="Bot token" aria-label="Discord bot token" autoComplete="off" />
            <button className="btn primary small" disabled={busy || !token.trim()}>Connect</button>
          </form>
        </>
      )}
    </Section>
  );
}

type AskFilter = 'all' | 'answered' | 'errors' | 'refused';
const TOOL_LABEL: Record<string, string> = {
  player_event: 'player at an event', player_results: 'player results', event_standings: 'standings', find_events: 'events', format_meta: 'format meta',
  event_metagame: 'event metagame', card: 'cards', card_usage: 'card usage', archetype: 'archetypes', decklist: 'decklists', breakouts: 'breakouts',
  recent_winners: 'recent winners', meta_report: 'weekly report', local_events: 'local events', previews: 'previews', rules_lookup: 'rules text', rules_question: 'rules questions',
};
/** Every question people asked /ask, newest first, with the answer, what it looked up, cost and time. */
function DiscordQuestions() {
  const [filter, setFilter] = useState<AskFilter>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<api.DiscordLogRow[]>([]);
  const [more, setMore] = useState(false);
  const [week, setWeek] = useState<api.DiscordWeek | undefined>();
  const [loading, setLoading] = useState(false);
  const load = async (before?: number) => {
    setLoading(true);
    try {
      const r = await api.discordLog({ q: query, filter, before });
      setRows(prev => (before ? [...prev, ...r.rows] : r.rows)); setMore(r.more);
      if (r.week) setWeek(r.week);
    } catch (e: any) { toast(e.message, 'bad'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [filter, query]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <h3>What people are asking</h3>
      {week && (
        <p className="small muted">
          Last 7 days: {week.questions} question{week.questions === 1 ? '' : 's'} from {week.people} {week.people === 1 ? 'person' : 'people'}
          {week.servers > 1 ? ` in ${week.servers} servers` : ''}, ${week.spent.toFixed(2)}
          {week.refused ? `, ${week.refused} turned away by limits` : ''}{week.errors ? `, ${week.errors} with errors` : ''}.
          {week.tools.length > 0 && <> Most looked up: {week.tools.slice(0, 6).map(t => `${TOOL_LABEL[t.tool] || t.tool} (${t.n})`).join(', ')}.</>}
        </p>
      )}
      <div className="row-gap">
        <Segmented<AskFilter> label="Which questions" value={filter} onChange={setFilter}
          options={[{ value: 'all', label: 'All' }, { value: 'answered', label: 'Answered' }, { value: 'errors', label: 'Errors' }, { value: 'refused', label: 'Turned away' }]} />
        <form className="row-gap" onSubmit={e => { e.preventDefault(); setQuery(q.trim()); }}>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search questions, answers, names" aria-label="Search questions" />
          <button className="btn small">Search</button>
        </form>
      </div>
      {loading && !rows.length ? <Spinner /> : !rows.length ? <p className="muted small">{query || filter !== 'all' ? 'Nothing matches.' : 'Nobody has asked anything yet.'}</p> : (
        <ul className="plain-list small">
          {rows.map(r => (
            <li key={r.id} style={{ padding: '.5em 0', borderBottom: '1px solid var(--line, #8883)' }}>
              <div><b>{r.question}</b></div>
              <div className="muted">
                {r.user_name || 'someone'} · {fmtDate(r.at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                {r.tools ? ` · looked up ${Array.from(new Set<string>(r.tools.split(','))).map(t => TOOL_LABEL[t] || t).join(', ')}` : ''}
                {r.cost ? ` · $${r.cost.toFixed(3)}` : ''}{r.ms ? ` · ${(r.ms / 1000).toFixed(1)}s` : ''}
              </div>
              {r.error && /^Refused:/.test(r.error) ? <div><Tag tone="warn">Turned away</Tag> {r.error.replace(/^Refused:\s*/, '')}</div>
                : r.error ? <div><Tag tone="warn">Error</Tag> <span style={{ overflowWrap: 'anywhere' }}>{r.error}</span></div> : null}
              {r.answer && !/^Refused:/.test(r.error || '') && (
                <details><summary>Answer</summary><div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.answer}</div></details>
              )}
              {!r.answer && !r.error && <div className="muted">Still answering…</div>}
            </li>
          ))}
        </ul>
      )}
      {more && <button className="btn small" disabled={loading} onClick={() => load(rows[rows.length - 1].id)}>Show older</button>}
    </>
  );
}

const TONE: Record<string, '' | 'ok' | 'warn' | 'info'> = { new: 'info', done: 'ok', ignored: '' };

function ReportsPanel() {
  const r = useAsync(() => api.reports(), []);
  const [filter, setFilter] = useState<Filter>('new');
  const [busy, setBusy] = useState<number | null>(null);
  const mark = async (id: number, status: Status) => {
    setBusy(id);
    try { await api.setReport(id, status); r.reload(); } catch (e: any) { toast(e.message, 'bad'); }
    finally { setBusy(null); }
  };
  const all = r.data || [];
  const list = filter === 'all' ? all : all.filter(x => x.status === filter);
  return (
    <Section id="reports" title={<>Reports {r.data && <span className="muted">({all.filter(x => x.status === 'new').length} new)</span>}</>}
      actions={<button className="btn small" onClick={r.reload}><Icon name="refresh" size={14} />Refresh</button>}>
      <div className="filters">
        <Segmented<Filter> label="Report status" value={filter} onChange={setFilter}
          options={[{ value: 'new', label: 'New' }, { value: 'done', label: 'Done' }, { value: 'ignored', label: 'Ignored' }, { value: 'all', label: 'All' }]} />
      </div>
      {r.loading ? <Spinner /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !list.length ? <p className="muted">No {filter === 'all' ? '' : filter + ' '}reports.</p> : (
        <ul className="report-list">
          {list.map(x => (
            <li key={x.id} className={x.status === 'new' ? '' : 'done'}>
              <div className="muted small">#{x.id} · {ago(x.created_at)} · <Tag tone={TONE[x.status] ?? ''}>{x.status}</Tag>{x.username ? <> · from {x.username}</> : null}</div>
              <p className="report-msg">{x.message}</p>
              <div className="small report-meta">
                {x.email ? <a href={`mailto:${x.email}`}>{x.email}</a> : <span className="muted">no email</span>}
                {x.page && (/^(\/(?![\/\\])|https?:\/\/)/.test(x.page) ? <> · <a href={x.page}>{x.page}</a></> : <> · {x.page}</>)}
              </div>
              {x.agent && <div className="muted small report-meta">{x.agent}</div>}
              <div className="row-gap report-actions">
                {x.status !== 'done' && <button className="btn small" disabled={busy === x.id} onClick={() => mark(x.id, 'done')}><Icon name="check" size={14} />Mark done</button>}
                {x.status !== 'ignored' && <button className="btn small" disabled={busy === x.id} onClick={() => mark(x.id, 'ignored')}>Ignore</button>}
                {x.status !== 'new' && <button className="btn small" disabled={busy === x.id} onClick={() => mark(x.id, 'new')}>Mark new</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Private review links for the rules assistant's test sets (pages/Judge.tsx). */
function JudgePanel() {
  const r = useAsync(() => api.judgeLinks(), []);
  const [name, setName] = useState('');
  const [setId, setSetId] = useState(1);
  const [busy, setBusy] = useState(false);
  const linkOf = (id: string) => `${location.origin}/judge/${id}`;
  const copy = (id: string) => navigator.clipboard.writeText(linkOf(id)).then(() => toast('Link copied', 'ok'), () => toast(linkOf(id)));
  const create = async () => {
    setBusy(true);
    try { const { id } = await api.createJudgeLink(name.trim(), setId); setName(''); r.reload(); copy(id); } catch (e: any) { toast(e.message, 'bad'); }
    finally { setBusy(false); }
  };
  const remove = async (id: string, who: string) => {
    if (!confirm(`Delete ${who || 'this'} review and all its answers?`)) return;
    try { await api.deleteJudgeLink(id); r.reload(); } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <Section id="judge-reviews" title="Rules test reviews" actions={<button className="btn small" onClick={r.reload}><Icon name="refresh" size={14} />Refresh</button>}>
      <p className="muted small">A private link a judge uses to review the rules assistant’s test questions. No account needed; anyone with the link can answer, so send it only to the judge.</p>
      <form className="row-gap wrap-row" onSubmit={e => { e.preventDefault(); create(); }}>
        <label className="field grow"><span>Judge’s name</span><input value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>Test set</span>
          <select value={setId} onChange={e => setSetId(+e.target.value)}>
            {(r.data?.sets || [{ id: 1, title: 'Rules test set 1', total: 0 }]).map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
        <button className="btn" disabled={busy}><Icon name="plus" size={14} />New review link</button>
      </form>
      {r.loading ? <Spinner /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data!.reviews.length ? <p className="muted">No review links yet.</p> : (
        <ul className="report-list">
          {r.data!.reviews.map(x => (
            <li key={x.id}>
              <div><b>{x.name || 'Unnamed'}</b> <span className="muted small">· {r.data!.sets.find(s => s.id === x.set_id)?.title || `set ${x.set_id}`} · created {fmtDate(x.created_at)}</span> {x.submitted_at ? <Tag tone="ok">finished</Tag> : <Tag tone="info">in progress</Tag>}</div>
              <div className="small">{x.answered} of {x.total} reviewed · {x.correct} marked correct</div>
              <div className="row-gap wrap-row report-actions">
                <button className="btn small" onClick={() => copy(x.id)}><Icon name="link" size={14} />Copy link</button>
                <a className="btn small" href={`/api/admin/judge/${x.id}.csv`} download><Icon name="download" size={14} />Download answers</a>
                <button className="btn small" onClick={() => remove(x.id, x.name)}><Icon name="trash" size={14} />Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/* ---------------- Ask a judge: switches, budget and the exam ---------------- */
// Rough per-question costs for the estimate shown before an exam (answer + Opus grading).
const EST = { cr: 0.09, policy: 0.2 };
function RulesAiPanel() {
  const d = useAsync(() => api.rulesAiAdmin(), []);
  const [saving, setSaving] = useState(false);
  const [set, setSet] = useState(1);
  const [run, setRun] = useState<{ id: string; set: number; total: number; done: api.ExamResult[]; errors: number; running: boolean } | null>(null);
  if (d.loading) return <Spinner />;
  if (d.error) return <ErrorBox error={d.error} onRetry={d.reload} />;
  const x = d.data!;
  const save = async (patch: Partial<api.AiSettings>) => {
    setSaving(true);
    try { await api.saveRulesAi(patch); d.reload(); toast('Saved', 'ok'); } catch (e: any) { toast(e.message, 'bad'); } finally { setSaving(false); }
  };
  const chosen = x.sets.find(s => s.id === set);
  const start = async () => {
    if (!chosen?.reviewed.length) return;
    const id = `s${set}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
    const state = { id, set, total: chosen.reviewed.length, done: [] as api.ExamResult[], errors: 0, running: true };
    setRun({ ...state });
    const queue = [...chosen.reviewed];
    // Two at a time: quick enough, and gentle on the API rate limit.
    await Promise.all([0, 1].map(async () => {
      while (queue.length) {
        const qid = queue.shift()!;
        try { state.done.push(await api.examQuestion(id, set, qid)); } catch { state.errors++; }
        setRun({ ...state, done: [...state.done] });
      }
    }));
    setRun({ ...state, done: [...state.done], running: false });
    d.reload();
  };
  const tally = (rs: api.ExamResult[]) => ({ correct: rs.filter(r => r.verdict === 'correct').length, partial: rs.filter(r => r.verdict === 'partial').length, wrong: rs.filter(r => r.verdict === 'wrong').length, verified: rs.filter(r => r.verified).length, cost: rs.reduce((a, r) => a + r.cost + r.grade_cost, 0) });
  const t = run ? tally(run.done) : null;
  const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '—');
  return (
    <Section id="ask-a-judge" title="Ask a judge" actions={<button className="btn small" onClick={d.reload}><Icon name="refresh" size={14} />Refresh</button>}>
      {!x.key && <p className="form-error">The Worker has no ANTHROPIC_API_KEY, so nothing here can run.</p>}
      <div className="ai-switches">
        <label className="mana-check"><input type="checkbox" disabled={saving} checked={x.settings.cr_public === '1'} onChange={e => save({ cr_public: e.target.checked ? '1' : '0' })} /> Game rules: open to everyone signed in</label>
        <label className="mana-check"><input type="checkbox" disabled={saving} checked={x.settings.policy_public === '1'} onChange={e => save({ policy_public: e.target.checked ? '1' : '0' })} /> Tournament policy (IPG council): open to everyone signed in</label>
        <p className="muted small">Off means admins only (you can try both at <Link to="/tools/judge">/tools/judge</Link>).</p>
        <div className="row-gap wrap-row">
          <label className="field inline"><span>Daily budget ($)</span><input type="number" min={0} step={0.5} defaultValue={x.settings.daily_budget} onBlur={e => e.target.value !== x.settings.daily_budget && save({ daily_budget: e.target.value })} /></label>
          <label className="field inline"><span>Questions per person per day</span><input type="number" min={1} defaultValue={x.settings.per_user_daily} onBlur={e => e.target.value !== x.settings.per_user_daily && save({ per_user_daily: e.target.value })} /></label>
        </div>
        <p className="small">Spent today on questions: <b>${x.spent.toFixed(2)}</b> of ${Number(x.settings.daily_budget).toFixed(2)} (exams don’t count toward the budget) · last 7 days: {x.usage.week.n} questions, ${x.usage.week.cost.toFixed(2)}{x.usage.today.length ? ' · today: ' + x.usage.today.map(u => `${u.scope} ${u.kind} ${u.n}${u.cached ? ` (${u.cached} cached)` : ''}`).join(', ') : ''}</p>
      </div>

      <h3>Exam</h3>
      <p className="muted small">Runs the bot on every judge-reviewed question in a test set (fresh, no cache; the policy council skips its questions because test questions give the facts) and has Opus grade each answer against the judge-approved one.</p>
      <div className="row-gap wrap-row">
        <select value={set} onChange={e => setSet(+e.target.value)} aria-label="Test set" disabled={!!run?.running}>
          {x.sets.map(s => <option key={s.id} value={s.id}>{s.title}: {s.reviewed.length} of {s.total} reviewed</option>)}
        </select>
        <button className="btn primary" disabled={!x.key || !chosen?.reviewed.length || !!run?.running} onClick={() => { if (confirm(`Run ${chosen!.reviewed.length} questions? About $${(chosen!.reviewed.length * EST[chosen!.kind === 'policy' ? 'policy' : 'cr']).toFixed(2)} of API credit.`)) start(); }}>
          {run?.running ? 'Running…' : 'Run exam'}</button>
        {chosen && <span className="muted small">≈ ${(chosen.reviewed.length * EST[chosen.kind === 'policy' ? 'policy' : 'cr']).toFixed(2)}</span>}
      </div>
      {run && t && (
        <div className="ai-exam">
          <p><b>{run.done.length + run.errors} / {run.total}</b> {run.running ? 'done so far' : 'done'} · correct {t.correct} ({pct(t.correct, run.done.length)}) · partial {t.partial} · wrong {t.wrong} · quotes verified {pct(t.verified, run.done.length)} · ${t.cost.toFixed(2)}{run.errors ? ` · ${run.errors} failed to run` : ''}</p>
          {run.done.filter(r => r.verdict !== 'correct').sort((a, b) => a.qid - b.qid).map(r => (
            <details key={r.qid} className="ai-miss">
              <summary><Tag tone={r.verdict === 'wrong' ? 'bad' : 'warn'}>{r.verdict}</Tag> Q{r.qid}: {r.question}</summary>
              <p className="small"><b>Grader:</b> {r.reason}</p>
              <p className="small"><b>Bot:</b> {r.answer.infraction ? `${r.answer.infraction}; ${r.answer.penalty}. ` : ''}{r.answer.answer}</p>
              <p className="small"><b>Judges:</b> {r.reference}</p>
            </details>
          ))}
        </div>
      )}
      {x.runs.length > 0 && (
        <div className="tbl-wrap ai-runs"><table className="data-table small">
          <thead><tr><th>Run</th><th>Set</th><th>Correct</th><th>Partial</th><th>Wrong</th><th>Quotes ok</th><th>Bot cost / q</th><th>Avg time</th></tr></thead>
          <tbody>{x.runs.map(r => <tr key={r.run}><td>{fmtDate(r.at)}</td><td>{r.set_id} ({r.setup})</td><td><b>{pct(r.correct, r.n)}</b> ({r.correct}/{r.n})</td><td>{r.partial}</td><td>{r.wrong}</td><td>{pct(r.verified, r.n)}</td><td>${(r.cost / r.n).toFixed(3)}</td><td>{Math.round(r.ms / 1000)}s</td></tr>)}</tbody>
        </table></div>
      )}
      <JudgeNotes />
    </Section>
  );
}

const BLANK_NOTE: Pick<api.JudgeNote, 'key' | 'scope' | 'when' | 'note' | 'cites' | 'status'> = { key: '', scope: 'cr', when: [], note: '', cites: [], status: 'live' };
const whenText = (w: string[][]) => w.map(g => g.join(', ')).join('\n');

/** Judge notes: rulings the bot gets with any question that matches their trigger terms. */
function JudgeNotes() {
  const d = useAsync(() => api.judgeNotes(), []);
  const [edit, setEdit] = useState<(typeof BLANK_NOTE & { whenText: string; citesText: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (n: typeof BLANK_NOTE) => setEdit({ ...n, whenText: whenText(n.when), citesText: n.cites.join(', ') });
  const save = async (n: typeof BLANK_NOTE) => {
    setBusy(true);
    try {
      const r = await api.saveJudgeNote(n);
      toast(r.dropped ? `Saved; ${r.dropped} cached answer${r.dropped === 1 ? '' : 's'} will be re-asked` : 'Saved', 'ok');
      setEdit(null); d.reload();
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <details className="ai-notes">
      <summary><h3>Judge notes{d.data ? ` (${d.data.notes.filter(n => n.status === 'live').length} on)` : ''}</h3></summary>
      <p className="muted small">Short rulings the bot gets with every question that matches one of a note’s trigger lines (every term on the line, as whole words; a word of four letters or more also matches longer words it starts). The rules a note cites go along so the bot can quote them. Saving a note clears the cached answers it covers.</p>
      <div className="row-gap wrap-row"><button className="btn small" onClick={() => open(BLANK_NOTE)}><Icon name="plus" size={14} />Add a note</button></div>
      {edit && (
        <div className="ai-note-edit">
          <div className="row-gap wrap-row">
            <label className="field inline"><span>Key</span><input value={edit.key} onChange={e => setEdit({ ...edit, key: e.target.value })} placeholder="saga-without-chapters" /></label>
            <label className="field inline"><span>Scope</span><select value={edit.scope} onChange={e => setEdit({ ...edit, scope: e.target.value as 'cr' | 'policy' })}><option value="cr">Game rules</option><option value="policy">Tournament policy</option></select></label>
            <label className="mana-check"><input type="checkbox" checked={edit.status === 'live'} onChange={e => setEdit({ ...edit, status: e.target.checked ? 'live' : 'off' })} /> On</label>
          </div>
          <label className="field"><span>Trigger terms (one line per group, terms separated by commas)</span><textarea rows={3} value={edit.whenText} onChange={e => setEdit({ ...edit, whenText: e.target.value })} placeholder={'saga, blood moon\nurza’s saga, mountain'} /></label>
          <label className="field"><span>Note</span><textarea rows={4} value={edit.note} onChange={e => setEdit({ ...edit, note: e.target.value })} /></label>
          <label className="field"><span>Rules cited (comma separated, like 714.3, 704.5j)</span><input value={edit.citesText} onChange={e => setEdit({ ...edit, citesText: e.target.value })} /></label>
          <div className="row-gap">
            <button className="btn primary small" disabled={busy} onClick={() => save({ ...edit, when: edit.whenText.split('\n').map(l => l.split(',').map(t => t.trim()).filter(Boolean)).filter(g => g.length), cites: edit.citesText.split(',').map(t => t.trim()).filter(Boolean) })}>Save</button>
            <button className="btn small" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      {d.loading ? <Spinner /> : d.error ? <ErrorBox error={d.error} onRetry={d.reload} /> : (
        <div className="tbl-wrap"><table className="data-table small">
          <thead><tr><th>On</th><th>Note</th><th>Triggers</th><th>Source</th><th></th></tr></thead>
          <tbody>{d.data!.notes.map(n => (
            <tr key={n.key} className={n.status === 'off' ? 'muted' : ''}>
              <td><input type="checkbox" aria-label={`Note ${n.key} on`} checked={n.status === 'live'} disabled={busy} onChange={e => save({ ...n, status: e.target.checked ? 'live' : 'off' })} /></td>
              <td><b>{n.key}</b> <Tag>{n.scope === 'cr' ? 'rules' : 'policy'}</Tag><br />{n.note}{n.cites.length > 0 && <span className="muted"> ({n.cites.join(', ')})</span>}
                {n.missing.length > 0 && <span className="form-error"> No such rule: {n.missing.join(', ')}</span>}</td>
              <td>{n.when.map((g, i) => <div key={i}>{g.join(' + ')}</div>)}</td>
              <td className="muted">{n.source}<br />{ago(n.updated_at)}</td>
              <td><button className="btn small" onClick={() => open(n)}>Edit</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </details>
  );
}
