// Sign in and sign up.
import { useEffect, useRef, useState } from 'react';
import { Link, navigate, useRoute } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { Icon } from '../components/ui';
import { autofillSupported, isCancel, passkeysSupported } from '../lib/webauthn';
import type { User } from '../lib/types';

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

// Only the messages the Worker's Google callback can send are shown; anything else gets a generic line.
const GOOGLE_ERRORS = [
  'That sign-in link expired. Try again.',
  'Google sign-in was cancelled.',
  'Google sign-in failed. Try again.',
];
const GOOGLE_FALLBACK = 'Google sign-in didn’t work. Please try again.';

const PASSKEY_FALLBACK = 'That passkey didn’t work. Try again.';

const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '/');

export function LoginPage({ mode }: { mode: 'signin' | 'signup' }) {
  const { user, setUser } = useAuth();
  const { query } = useRoute();
  const next = safeNext(query.get('next'));
  const rawError = query.get('error');
  const urlError = rawError ? (GOOGLE_ERRORS.includes(rawError) ? rawError : GOOGLE_FALLBACK) : '';
  const [login, setLogin] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [google, setGoogle] = useState(false);
  const [pkBusy, setPkBusy] = useState(false);
  const passkey = mode === 'signin' && passkeysSupported();
  // The autofill request waits in the background until it's used or the page goes; only one can be open at once.
  const autofill = useRef<AbortController | null>(null);

  useEffect(() => { let alive = true; api.authConfig().then(c => alive && setGoogle(!!c.google), () => {}); return () => { alive = false; }; }, []);
  useEffect(() => { if (user) navigate(next, { replace: true }); }, [user, next]);
  useEffect(() => { setErr(''); }, [mode]);
  useEffect(() => {
    if (!passkey) return;
    const ctrl = new AbortController();
    autofill.current = ctrl;
    autofillSupported().then(ok => ok && !ctrl.signal.aborted && api.passkeySignIn('conditional', ctrl.signal).then(signedIn, e => {
      if (!ctrl.signal.aborted && !isCancel(e)) setErr(e instanceof api.ApiError ? e.message : PASSKEY_FALLBACK);
    }));
    return () => ctrl.abort();
  }, [passkey]);
  if (user) return null;

  function signedIn(u: User) { setUser(u); toast('Signed in', 'ok'); navigate(next); }
  const passkeyButton = async () => {
    autofill.current?.abort();
    setErr(''); setPkBusy(true);
    try { signedIn(await api.passkeySignIn()); }
    catch (e) { if (!isCancel(e)) setErr(e instanceof api.ApiError ? e.message : PASSKEY_FALLBACK); }
    finally { setPkBusy(false); }
  };

  const submit = async () => {
    setErr('');
    if (mode === 'signin') {
      if (!login.trim() || !pw) { setErr('Enter your email or username and your password.'); return; }
    } else {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setErr('Enter a valid email address.'); return; }
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) { setErr('Usernames are 3 to 20 letters, numbers or underscores.'); return; }
      if (pw.length < 8) { setErr('Use at least 8 characters for your password.'); return; }
    }
    setBusy(true);
    try {
      const u = mode === 'signin' ? await api.login(login.trim(), pw) : await api.signup(email.trim(), username, pw);
      setUser(u);
      toast(mode === 'signin' ? 'Signed in' : `Welcome, ${u.username || username}!`, 'ok');
      navigate(next);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const errId = err ? 'auth-error' : undefined;
  const bad = err ? true : undefined;
  const other = (mode === 'signin' ? '/signup' : '/login') + (next !== '/' ? `?next=${encodeURIComponent(next)}` : '');
  return (
    <div className="wrap page narrow">
      <div className="auth-card">
        <h1>{mode === 'signin' ? 'Sign in' : 'Create your account'}</h1>
        <p className="muted">{mode === 'signin' ? 'Welcome back.' : 'Save decks, share them, like and comment on other players’ lists.'}</p>
        {urlError && <p className="form-error" role="alert" id="auth-url-error">{urlError}</p>}

        {(google || passkey) && (
          <>
            <div className="auth-quick">
              {passkey && <button type="button" className="btn block auth-google" onClick={passkeyButton} disabled={pkBusy}><Icon name="key" size={18} />{pkBusy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}</button>}
              {google && <a className="btn block auth-google" href={api.googleUrl(next)}><GoogleMark />Continue with Google</a>}
            </div>
            <div className="auth-or"><span>or use {mode === 'signin' ? 'your password' : 'email'}</span></div>
          </>
        )}

        <form noValidate onSubmit={e => { e.preventDefault(); submit(); }}>
          {mode === 'signin' ? (
            <label className="field"><span>Email or username</span><input value={login} onChange={e => setLogin(e.target.value)} autoComplete="username webauthn" autoCapitalize="none" enterKeyHint="next" aria-invalid={bad} aria-describedby={errId} /></label>
          ) : (
            <>
              <label className="field"><span>Email</span><input type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" enterKeyHint="next" aria-invalid={bad} aria-describedby={errId} /></label>
              <label className="field"><span>Username</span><input value={username} onChange={e => setUsername(e.target.value.trim())} maxLength={20} autoComplete="username" autoCapitalize="none" enterKeyHint="next" aria-invalid={bad} aria-describedby={errId} /></label>
            </>
          )}
          <div className="field"><label htmlFor="auth-pw"><span>Password{mode === 'signup' ? ' (at least 8 characters)' : ''}</span></label>
            <div className="pw-wrap">
              <input id="auth-pw" type={showPw ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} enterKeyHint="go" aria-invalid={bad} aria-describedby={errId} />
              <button type="button" className="icon-btn pw-toggle" aria-label={showPw ? 'Hide password' : 'Show password'} aria-pressed={showPw} onClick={() => setShowPw(v => !v)}><Icon name={showPw ? 'eye-off' : 'eye'} /></button>
            </div>
          </div>
          {err && <p className="form-error" role="alert" id="auth-error">{err}</p>}
          <button className="btn primary block" disabled={busy}>{busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : 'Create account'}</button>
        </form>

        <p className="auth-alt">{mode === 'signin' ? <>New here? <Link to={other}>Create an account</Link></> : <>Already have an account? <Link to={other}>Sign in</Link></>}</p>
        {mode === 'signin' && <p className="auth-alt muted small">Forgot your password? Use “Report an issue” at the bottom of the page and we’ll help you get back in.</p>}
      </div>
    </div>
  );
}
