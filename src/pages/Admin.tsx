// For admins: site numbers, new sign-ups and the issue reports people send in.
import { useState } from 'react';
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
      <JudgePanel />
      <ReportsPanel />
    </div>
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
      <section className="panel">
        <div className="panel-head"><h2>Recent sign-ups</h2><button className="btn small" onClick={s.reload}><Icon name="refresh" size={14} />Refresh</button></div>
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
      </section>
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
    <section className="panel">
      <div className="panel-head">
        <h2>Reports {r.data && <span className="muted">({all.filter(x => x.status === 'new').length} new)</span>}</h2>
        <button className="btn small" onClick={r.reload}><Icon name="refresh" size={14} />Refresh</button>
      </div>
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
    </section>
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
    <section className="panel">
      <div className="panel-head"><h2>Rules test reviews</h2><button className="btn small" onClick={r.reload}><Icon name="refresh" size={14} />Refresh</button></div>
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
    </section>
  );
}
