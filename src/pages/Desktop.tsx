// the75 Desktop: the download page (/desktop) and the page that links the app to an account (/desktop/link?code=…).
import { useEffect, useState } from 'react';
import { Link, navigate, useRoute } from '../router';
import { toast, useAuth } from '../state';
import { Icon, Spinner } from '../components/ui';
import * as api from '../lib/api';
import { t } from '../lib/i18n';

export function DesktopPage() {
  const [dl, setDl] = useState<{ version: string | null; windows: string | null; mac: string | null } | null>(null);
  useEffect(() => { api.desktopLatest().then(setDl, () => setDl({ version: null, windows: null, mac: null })); }, []);
  const features: [string, string][] = [
    [t('Your decks, ready to rent'), t('Every deck in your the75 account, with one-click copies for ManaTraders, Cardhoarder, GoatBots and MTGO.')],
    [t('MTGO match tracker'), t('Results, play or draw, mulligans, your opponent’s deck, sideboarding and every game step by step, read from the logs MTGO writes.')],
    [t('Draft tracker'), t('Every pick and every pack you saw, for MTG Arena and MTGO drafts, with your record in the event.')],
    [t('Overlay'), t('A small window beside the game: the turn, the cards your opponent has shown, and what you haven’t drawn yet.')],
    [t('Stats'), t('Win rates by deck, opponent, play or draw, mulligans and before or after sideboarding, plus a sideboard guide from your own games.')],
  ];
  return (
    <div className="wrap page desktop-page">
      <div className="page-head"><h1>{t('the75 Desktop')}</h1></div>
      <p>{t('Your decks and the75’s deck tools, plus a match and draft tracker for MTGO and MTG Arena, on your computer.')}</p>
      <div className="row-gap">
        {!dl && <Spinner />}
        {dl?.windows && <a className="btn primary" href={dl.windows}><Icon name="download" />{t('Download for Windows')}</a>}
        {dl?.mac && <a className="btn primary" href={dl.mac}><Icon name="download" />{t('Download for Mac')}</a>}
        {dl && !dl.windows && !dl.mac && <p className="notice">{t('Downloads open soon.')}</p>}
        {dl?.version && <span className="muted small">{t('Version {v}', { v: dl.version })}</span>}
      </div>
      <ul className="feature-list">{features.map(([h, p]) => <li key={h}><b>{h}</b><span className="muted">{p}</span></li>)}</ul>
      <h2>{t('What it reads')}</h2>
      <p className="muted">{t('Only the log files the games write on your computer: MTGO’s game logs and mtgo.log, and MTG Arena’s Player.log (turn on “Detailed Logs” in Arena’s account options). It never reads the games’ memory, changes them, or talks to their servers. Your history stays on your computer, and is backed up to your account when you link it.')}</p>
      <p className="muted small">{t('Windows 10 or 11, or macOS 12 or later. MTGO runs on Windows; on a Mac, the tracker reads MTGO in CrossOver (in Parallels, install the Windows version inside Windows).')}</p>
    </div>
  );
}

export function DesktopLinkPage() {
  const { user } = useAuth();
  const { query } = useRoute();
  const code = (query.get('code') || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 9);
  const [info, setInfo] = useState<{ name: string; created_at: string; approved: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'denied'>('ask');
  useEffect(() => {
    if (!user || !code) return;
    api.desktopLinkInfo(code).then(i => { setInfo(i); if (i.approved) setState('done'); }, (e: Error) => setErr(e.message));
  }, [user?.id, code]);
  if (!code) return <div className="wrap page narrow"><h1>{t('Link the75 Desktop')}</h1><p>{t('Open the75 Desktop and choose “Link account” to get a code.')}</p></div>;
  if (!user) {
    return (
      <div className="wrap page narrow">
        <h1>{t('Link the75 Desktop')}</h1>
        <p>{t('Sign in to link the app on your computer to your account.')}</p>
        <button className="btn primary" onClick={() => navigate(`/login?next=${encodeURIComponent(`/desktop/link?code=${code}`)}`)}>{t('Sign in')}</button>
      </div>
    );
  }
  const decide = async (deny: boolean) => {
    setState('busy');
    try { await api.approveDesktopLink(code, deny); setState(deny ? 'denied' : 'done'); if (!deny) toast(t('Linked'), 'ok'); }
    catch (e: any) { setErr(e.message); setState('ask'); }
  };
  return (
    <div className="wrap page narrow">
      <h1>{t('Link the75 Desktop')}</h1>
      {err && <p className="form-error" role="alert">{err}</p>}
      {!err && !info && <Spinner />}
      {info && state === 'done' && <div className="notice info"><p><b>{t('Linked.')}</b> {t('You can go back to the app. It finishes on its own in a few seconds.')}</p></div>}
      {info && state === 'denied' && <p>{t('Not linked. The code can’t be used now.')}</p>}
      {info && (state === 'ask' || state === 'busy') && <>
        <p>{t('A computer called “{name}” wants to use your account {user}.', { name: info.name, user: user.username || user.email || '' })}</p>
        <p className="code-big" aria-label={t('Code')}>{code}</p>
        <p className="muted">{t('Check that this code matches the one the app shows. Only link a computer you just started linking yourself: the app will be able to read your decks and save matches and drafts to your account.')}</p>
        <div className="row-gap">
          <button className="btn primary" disabled={state === 'busy'} onClick={() => decide(false)}>{t('Link this computer')}</button>
          <button className="btn" disabled={state === 'busy'} onClick={() => decide(true)}>{t('Don’t link')}</button>
        </div>
      </>}
      <p className="muted small"><Link to="/settings#desktop">{t('Manage linked computers in Settings')}</Link></p>
    </div>
  );
}
