// A player's public profile and their public decks.
import { useEffect, useState } from 'react';
import { DeckGrid } from '../components/DeckTile';
import { Avatar, Empty, ErrorBox, Icon, Spinner, useAsync } from '../components/ui';
import { Link } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { fmtDate } from '../lib/cards';
import type { DeckRow } from '../lib/types';
import { t, tn } from '../lib/i18n';

const PER = 24;

export function ProfilePage({ username }: { username: string }) {
  const { user: me } = useAuth();
  const p = useAsync(() => api.profile(username), [username]);
  const [decks, setDecks] = useState<DeckRow[]>([]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [followingNow, setFollowingNow] = useState(false);
  const [followers, setFollowers] = useState(0);
  useEffect(() => { if (p.data) { setFollowingNow(!!p.data.is_following); setFollowers(p.data.stats.followers || 0); } }, [p.data]);

  const load = async (pg: number) => {
    const res = await api.listDecks({ owner: username, complete: false, page: pg, per: PER });
    return res;
  };
  const first = () => {
    setLoading(true); setError(null); setDecks([]); setPage(0); setMore(false);
    load(0).then(r => { setDecks(r.decks); setMore(r.more); }, e => setError(e)).finally(() => setLoading(false));
  };
  useEffect(() => { first(); }, [username]);
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const r = await load(page + 1);
      setDecks(d => [...d, ...r.decks.filter(x => !d.some(y => y.id === x.id))]);
      setPage(page + 1); setMore(r.more);
    } catch (e: any) { setError(e); }
    finally { setLoadingMore(false); }
  };

  if (p.loading) return <Spinner />;
  if (p.error) {
    const missing = /not found|404/i.test(p.error.message);
    return <div className="wrap page">{missing ? <Empty title={t('Player not found')} icon="user"><p className="muted">{t('There’s nobody called “{username}”.', { username })}</p></Empty> : <ErrorBox error={p.error} onRetry={p.reload} />}</div>;
  }
  const u = p.data!.user, stats = p.data!.stats;
  const toggleFollow = async () => {
    if (!me) { location.assign(`/login?next=/users/${encodeURIComponent(username)}`); return; }
    const on = !followingNow;
    setFollowingNow(on); setFollowers(f => f + (on ? 1 : -1));
    try { await api.follow(username, on); } catch (e: any) { setFollowingNow(!on); setFollowers(f => f + (on ? -1 : 1)); toast(e.message, 'bad'); }
  };
  const name = u.username || username;
  const isMe = !!me && me.id === u.id;
  return (
    <div className="wrap page">
      <header className="profile-head">
        <Avatar pid={u.avatar} name={name} size={72} />
        <div className="profile-info">
          <h1>{name}</h1>
          <div className="profile-stats">
            <span><b>{stats.decks}</b> {tn(stats.decks, 'public deck', 'public decks')}</span>
            <span><b>{stats.likes}</b> {tn(stats.likes, 'like', 'likes')}</span>
            <span><b>{followers}</b> {tn(followers, 'follower', 'followers')}</span>
            <span className="muted">{t('Member since {date}', { date: fmtDate(u.created_at, { month: 'short', year: 'numeric' }) })}</span>
          </div>
          {u.bio && <p className="profile-bio">{u.bio}</p>}
        </div>
        {isMe ? <div className="profile-actions"><Link to="/settings" className="btn">{t('Edit profile')}</Link></div>
          : <div className="profile-actions"><button className={`btn ${followingNow ? '' : 'primary'}`} onClick={toggleFollow} aria-pressed={followingNow}><Icon name={followingNow ? 'check' : 'plus'} />{followingNow ? t('Following') : t('Follow')}</button></div>}
      </header>

      {loading ? <Spinner /> : error && !decks.length ? <ErrorBox error={error} onRetry={first} /> : decks.length ? (
        <>
          <DeckGrid decks={decks} showAuthor={false} />
          {error && <p className="form-error">{error.message}</p>}
          {more && <div className="pager"><button className="btn" onClick={loadMore} disabled={loadingMore}>{loadingMore ? t('Loading…') : t('Load more')}</button></div>}
        </>
      ) : (
        <Empty title={t('No public decks yet')} icon="grid">{isMe && <p className="muted">{t('Decks you make public show up here.')}</p>}</Empty>
      )}
    </div>
  );
}
