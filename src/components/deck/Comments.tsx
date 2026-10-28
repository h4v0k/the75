import { useMemo, useState } from 'react';
import { Avatar, ErrorBox, Icon, Spinner, useAsync } from '../ui';
import { Markdown } from '../Markdown';
import { Link } from '../../router';
import { useAuth, toast } from '../../state';
import * as api from '../../lib/api';
import { ago } from '../../lib/cards';
import type { Comment } from '../../lib/types';
import { t } from '../../lib/i18n';

export function Comments({ deckId, deckOwner, onCount }: { deckId: string; deckOwner: string; onCount: (n: number) => void }) {
  const { user } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api.comments(deckId), [deckId]);
  const [extra, setExtra] = useState<Comment[]>([]);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  // Loaded and newly posted comments merge by id, so a reload that already includes your post doesn't show it twice.
  const list = useMemo(() => {
    const seen = new Set<string>();
    return [...(data?.comments || []), ...extra].filter(c => !gone.has(c.id) && !seen.has(c.id) && !!seen.add(c.id));
  }, [data, extra, gone]);
  const post = async () => {
    const t = body.trim();
    if (!t) return;
    setBusy(true);
    try {
      const r = await api.addComment(deckId, t);
      setExtra(x => [...x, r.comment]); setBody('');
      onCount(r.count ?? (list.some(c => c.id === r.comment.id) ? list.length : list.length + 1));
    }
    catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const del = async (id: string) => {
    setDeleting(d => new Set(d).add(id));
    try { const r = await api.deleteComment(id); setGone(g => new Set(g).add(id)); onCount(r?.count ?? list.length - 1); }
    catch (e: any) { toast(e.message, 'bad'); }
    finally { setDeleting(d => { const n = new Set(d); n.delete(id); return n; }); }
  };
  if (loading) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="comments">
      {!list.length && <p className="muted">{t('No comments yet.')}</p>}
      {list.map(c => (
        <article key={c.id} className="comment">
          <Avatar pid={c.author?.avatar} name={c.author?.username || '?'} size={32} />
          <div className="comment-body">
            <div className="comment-head">
              <Link to={`/users/${c.author.username}`}><b>{c.author.username}</b></Link>
              {c.user_id === deckOwner && <span className="tag accent">{t('Author')}</span>}
              <span className="muted">{ago(c.created_at)}</span>
              {user && (c.user_id === user.id || deckOwner === user.id || user.is_admin) && (
                <button className="link-btn danger" disabled={deleting.has(c.id)} onClick={() => del(c.id)}><Icon name="trash" size={12} />{t('Delete')}</button>
              )}
            </div>
            <Markdown text={c.body} compact />
          </div>
        </article>
      ))}
      {user?.username ? (
        <form className="comment-form" onSubmit={e => { e.preventDefault(); post(); }}>
          <textarea value={body} onChange={e => setBody(e.target.value)} maxLength={2000} rows={3} placeholder={t('Add a comment. **bold**, *italic*, [[Card Name]] and links work.')} aria-label={t('Comment')} />
          <div className="row-end"><span className="muted small">{body.length}/2000</span><button className="btn primary" disabled={busy || !body.trim()}>{t('Post')}</button></div>
        </form>
      ) : <p className="muted"><Link to={`/login?next=/decks/${deckId}`}>{t('Sign in')}</Link> {t('to comment.')}</p>}
    </div>
  );
}
