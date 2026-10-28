// Pages reached from emailed links: forgot password, reset password, confirm email.
import { useEffect, useRef, useState } from 'react';
import { Link, navigate } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { Icon } from '../components/ui';
import { t } from '../lib/i18n';

/** Reads ?token= once, then takes it out of the address bar so it isn't kept in history, bookmarked or shared.
 *  While the page is open, no-referrer keeps it out of Referer headers too (the site default only sends the origin). */
function useLinkToken() {
  const [token] = useState(() => new URLSearchParams(location.search).get('token') || '');
  useEffect(() => {
    if (location.search) history.replaceState(history.state, '', location.pathname);
    const meta = document.createElement('meta');
    meta.name = 'referrer'; meta.content = 'no-referrer';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  return token;
}

const SENT = t('If there’s an account for that email, we sent a link. Check your inbox and spam folder.');

export function ForgotPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setErr(t('Enter a valid email address.')); return; }
    setBusy(true);
    try { await api.forgotPassword(email.trim()); setDone(true); }
    catch (e) { setErr(e instanceof Error ? e.message : t('Something went wrong. Try again.')); }
    finally { setBusy(false); }
  };
  return (
    <div className="wrap page narrow">
      <div className="auth-card">
        <h1>{t('Forgot your password?')}</h1>
        {done ? (
          <>
            <p role="status">{SENT}</p>
            <p className="auth-alt"><Link to="/login">{t('Back to sign in')}</Link></p>
          </>
        ) : (
          <>
            <p className="muted">{t('Enter the email on your account and we’ll send a link to choose a new password.')}</p>
            <form noValidate onSubmit={e => { e.preventDefault(); submit(); }}>
              <label className="field"><span>{t('Email')}</span><input type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" enterKeyHint="send" aria-invalid={err ? true : undefined} aria-describedby={err ? 'forgot-error' : undefined} /></label>
              {err && <p className="form-error" role="alert" id="forgot-error">{err}</p>}
              <button className="btn primary block" disabled={busy}>{busy ? t('One moment…') : t('Send reset link')}</button>
            </form>
            <p className="auth-alt"><Link to="/login">{t('Back to sign in')}</Link></p>
          </>
        )}
      </div>
    </div>
  );
}

export function ResetPage() {
  const token = useLinkToken();
  const { setUser } = useAuth();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    if (pw.length < 8) { setErr(t('Use at least 8 characters for your password.')); return; }
    if (pw !== pw2) { setErr(t('The two passwords don’t match.')); return; }
    setBusy(true);
    try {
      const r = await api.resetPassword(token, pw);
      setUser(r.user);
      toast(r.removed_passkeys ? t('Password changed. Your passkeys were removed too. Add them again in Settings.') : t('Password changed. You’re signed in.'), 'ok');
      navigate('/my/decks');
    } catch (e) { setErr(e instanceof Error ? e.message : t('Something went wrong. Try again.')); setBusy(false); }
  };
  if (!token) return (
    <div className="wrap page narrow"><div className="auth-card">
      <h1>{t('Choose a new password')}</h1>
      <p>{t('This page needs the link from your reset email. If it has expired, request a new one.')}</p>
      <p className="auth-alt"><Link to="/forgot" className="btn primary">{t('Request a new link')}</Link></p>
    </div></div>
  );
  const errId = err ? 'reset-error' : undefined;
  return (
    <div className="wrap page narrow">
      <div className="auth-card">
        <h1>{t('Choose a new password')}</h1>
        <p className="muted">{t('You’ll be signed out everywhere else and any passkeys on the account will be removed, then you’ll be signed in here.')}</p>
        <form noValidate onSubmit={e => { e.preventDefault(); submit(); }}>
          <div className="field"><label htmlFor="reset-pw"><span>{t('New password (at least 8 characters)')}</span></label>
            <div className="pw-wrap">
              <input id="reset-pw" type={show ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" enterKeyHint="next" aria-invalid={err ? true : undefined} aria-describedby={errId} />
              <button type="button" className="icon-btn pw-toggle" aria-label={show ? t('Hide password') : t('Show password')} aria-pressed={show} onClick={() => setShow(v => !v)}><Icon name={show ? 'eye-off' : 'eye'} /></button>
            </div>
          </div>
          <label className="field"><span>{t('New password again')}</span><input type={show ? 'text' : 'password'} value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" enterKeyHint="go" aria-invalid={err ? true : undefined} aria-describedby={errId} /></label>
          {err && <p className="form-error" role="alert" id="reset-error">{err}</p>}
          <button className="btn primary block" disabled={busy}>{busy ? t('Saving…') : t('Save password and sign in')}</button>
        </form>
        {err && /expired|already used/.test(err) && <p className="auth-alt"><Link to="/forgot">{t('Request a new link')}</Link></p>}
      </div>
    </div>
  );
}

export function VerifyEmailPage() {
  const token = useLinkToken();
  const { ready, user, setUser } = useAuth();
  const [mailOn, setMailOn] = useState(false);
  const [state, setState] = useState<'working' | 'done' | 'failed'>(token ? 'working' : 'failed');
  const [err, setErr] = useState(token ? '' : t('This page needs the link from your confirmation email.'));
  const [resent, setResent] = useState<'' | 'sending' | 'sent'>('');
  // The token is single use: a ref (it survives StrictMode's second effect run) makes sure it's posted only once.
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api.verifyEmail(token).then(() => setState('done'), (e: Error) => { setErr(e.message); setState('failed'); });
  }, [token]);
  useEffect(() => { let alive = true; api.authConfig().then(c => alive && setMailOn(!!c.email), () => {}); return () => { alive = false; }; }, []);
  // Keep the signed-in copy of the account in step.
  useEffect(() => { if (state === 'done' && user && !user.email_verified) setUser({ ...user, email_verified: true }); }, [state, user, setUser]);
  const resend = async () => {
    setResent('sending');
    try { await api.resendConfirmation(); setResent('sent'); }
    catch (e) { setErr(e instanceof Error ? e.message : t('Something went wrong. Try again.')); setResent(''); }
  };
  return (
    <div className="wrap page narrow">
      <div className="auth-card">
        <h1>{t('Confirm your email')}</h1>
        {state === 'working' && <p role="status">{t('Confirming…')}</p>}
        {state === 'done' && (
          <>
            <p role="status">{t('Your email is confirmed. Thanks!')}</p>
            <p className="auth-alt"><Link to="/" className="btn primary">{t('Go to the75')}</Link></p>
          </>
        )}
        {state === 'failed' && (
          <>
            <p className="form-error" role="alert">{err}</p>
            {/* Until auth has loaded, "signed out" might just mean "not known yet". */}
            {!ready || !mailOn ? null
              : resent === 'sent' ? <p role="status">{t('We sent a new link to {email}. Check your inbox and spam folder.', { email: user?.email ?? '' })}</p>
              : user && !user.email_verified ? <button className="btn primary" onClick={resend} disabled={resent === 'sending'}>{resent === 'sending' ? t('Sending…') : t('Send a new link')}</button>
              : !user ? <p className="muted">{t('Sign in and open Settings to get a new link.')}</p> : null}
          </>
        )}
      </div>
    </div>
  );
}
