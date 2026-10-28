// Sign in and sign up.
import { useEffect, useRef, useState } from 'react';
import { Link, navigate, useRoute } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { Icon } from '../components/ui';
import { autofillSupported, getPasskey, isCancel, passkeysSupported, type AssertionJSON } from '../lib/webauthn';
import type { User } from '../lib/types';
import { t } from '../lib/i18n';

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

// Only the messages the Worker's Google callback can send are shown; anything else gets a generic line.
const GOOGLE_ERRORS: Record<string, string> = {
  'That sign-in link expired. Try again.': t('That sign-in link expired. Try again.'),
  'Google sign-in was cancelled.': t('Google sign-in was cancelled.'),
  'Google sign-in failed. Try again.': t('Google sign-in failed. Try again.'),
};
const GOOGLE_FALLBACK = t('Google sign-in didn’t work. Please try again.');

const PASSKEY_FALLBACK = t('That passkey didn’t work. Try again.');
// Server challenges last 5 minutes; anything older than this is replaced before it can go stale.
const REFRESH_MS = 4 * 60 * 1000;

/** Passkey sign-in two ways: the username field's autofill (a conditional request kept open in the background) and the
 *  button. Both use the same prefetched options, so a page load costs one options request and the button's prompt opens
 *  straight from the click. Errors are only reported once a passkey has been picked; before that, failures retry quietly
 *  with backoff, and only while the page is visible and focused. */
function usePasskeySignIn(enabled: boolean, onSignedIn: (u: User) => void, onError: (msg: string) => void) {
  const [busy, setBusy] = useState<'' | 'wait' | 'verify'>('');
  const cbs = useRef({ onSignedIn, onError });
  cbs.current = { onSignedIn, onError };
  const ctl = useRef<{ pause: () => void; arm: () => void; take: () => api.AuthOptions | null } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    type Opts = api.AuthOptions & { at: number };
    let alive = true, gen = 0, retryTimer = 0, fails = 0, quick = 0;
    let verifying = false, paused = false, halted = false, noAutofill = false;
    let auto: AbortController | null = null;
    let opts: Opts | null = null, loading: Promise<Opts> | null = null;
    const fresh = () => (opts && Date.now() - opts.at < REFRESH_MS ? opts : null);
    const options = (): Promise<Opts> => {
      const f = fresh();
      if (f) return Promise.resolve(f);
      return loading ||= api.passkeyAuthOptions().then(o => (opts = { ...o, at: Date.now() })).finally(() => { loading = null; });
    };
    const shown = () => document.visibilityState === 'visible' && document.hasFocus();
    // Re-arming closes an open autofill list, so not while someone is in the username field.
    const inUsername = () => !!document.activeElement?.getAttribute('autocomplete')?.includes('webauthn');
    // Bumping gen orphans whatever the previous arm() was waiting on.
    const stop = () => { gen++; clearTimeout(retryTimer); auto?.abort(); auto = null; };
    // Backoff 1s, 2s, 4s… up to a minute. A browser that refuses straight away five times running is left alone
    // until the user comes back to the page.
    const failed = (startedAt: number) => {
      fails++;
      quick = Date.now() - startedAt < 1000 ? quick + 1 : 0;
      if (quick >= 5) { halted = true; return; }
      const g = gen;
      retryTimer = window.setTimeout(() => { if (g === gen) arm(); }, Math.min(60000, 1000 * 2 ** (fails - 1)));
    };
    const arm = async () => {
      stop(); paused = false;
      // Keep options ready for the button even where autofill isn't supported (Safari 15), so its prompt opens straight from the click.
      if (alive && !fresh()) options().catch(() => {});
      if (!alive || noAutofill || halted || !shown()) return; // wake() calls back when the page is in front again
      const g = gen;
      if (!(await autofillSupported())) { noAutofill = true; return; }
      if (!alive || g !== gen) return;
      const ctrl = new AbortController();
      auto = ctrl;
      let o: Opts, cred: AssertionJSON;
      const started = Date.now();
      try { o = await options(); } catch { if (g === gen) failed(started); return; }
      if (g !== gen) return;
      const asked = Date.now();
      try { cred = await getPasskey(o.options, { mediation: 'conditional', signal: ctrl.signal }); } catch { if (g === gen) failed(asked); return; }
      if (g !== gen || !alive) return;
      // A passkey was picked: its challenge is spent, and from here on failures are worth telling the user about.
      auto = null; opts = null; fails = quick = 0; verifying = true; setBusy('verify');
      try { cbs.current.onSignedIn(await api.passkeyAuthVerify(cred, o.challengeId)); }
      catch (e) { if (alive) { cbs.current.onError(e instanceof api.ApiError ? e.message : PASSKEY_FALLBACK); verifying = false; arm(); } }
      finally { verifying = false; if (alive) setBusy(''); }
    };
    // The user is looking again: forget past failures and get autofill going if it isn't.
    const wake = () => {
      if (!alive || !shown()) return;
      fails = quick = 0; halted = false;
      if (!verifying && !paused && (!auto || (!fresh() && !inUsername()))) arm();
    };
    // Options are replaced before their challenge expires, unless the user is busy in the username field.
    const tick = () => {
      if (!alive || verifying || paused || inUsername()) return;
      if (auto && !fresh()) arm();
      else if (noAutofill && !fresh() && document.visibilityState === 'visible') options().catch(() => {});
    };
    const onBlur = (e: FocusEvent) => { if (e.target instanceof Element && e.target.getAttribute('autocomplete')?.includes('webauthn')) setTimeout(tick, 0); };
    const timer = window.setInterval(tick, 30000);
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('focusout', onBlur);
    options().catch(() => {});
    arm();
    ctl.current = {
      pause: () => { stop(); paused = true; }, arm,
      // The button takes the shared options: the autofill request using them has just been stopped.
      take: () => { const f = fresh(); opts = null; return f; },
    };
    return () => {
      alive = false; stop(); clearInterval(timer); ctl.current = null;
      window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); document.removeEventListener('focusout', onBlur);
    };
  }, [enabled]);

  const button = async () => {
    const c = ctl.current;
    // Only one WebAuthn request can be open, so the autofill one makes way (and stays away until this one is done).
    c?.pause();
    cbs.current.onError(''); setBusy('wait');
    try {
      const o = c?.take() ?? await api.passkeyAuthOptions();
      const cred = await getPasskey(o.options);
      setBusy('verify');
      cbs.current.onSignedIn(await api.passkeyAuthVerify(cred, o.challengeId));
      return;
    } catch (e) { if (!isCancel(e)) cbs.current.onError(e instanceof api.ApiError ? e.message : PASSKEY_FALLBACK); }
    finally { setBusy(''); }
    c?.arm();
  };
  return { busy, button };
}

// Sign-in pages (and the forgot/reset/confirm pages) are never somewhere to come back to after signing in.
const AUTH_PAGE = /^\/(login|signup|forgot|reset|verify-email)(?=[/?#]|$)/;
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') && !AUTH_PAGE.test(n) ? n : '/');

export function LoginPage({ mode }: { mode: 'signin' | 'signup' }) {
  const { user, setUser } = useAuth();
  const { query } = useRoute();
  const next = safeNext(query.get('next'));
  const rawError = query.get('error');
  const urlError = rawError ? (Object.prototype.hasOwnProperty.call(GOOGLE_ERRORS, rawError) ? GOOGLE_ERRORS[rawError] : GOOGLE_FALLBACK) : '';
  const [login, setLogin] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [google, setGoogle] = useState(false);
  const [emailOn, setEmailOn] = useState(false);
  const passkey = mode === 'signin' && passkeysSupported();
  const pk = usePasskeySignIn(passkey, signedIn, setErr);

  useEffect(() => { let alive = true; api.authConfig().then(c => { if (alive) { setGoogle(!!c.google); setEmailOn(!!c.email); } }, () => {}); return () => { alive = false; }; }, []);
  useEffect(() => { if (user) navigate(next, { replace: true }); }, [user, next]);
  useEffect(() => { setErr(''); }, [mode]);
  if (user) return null;

  function signedIn(u: User) { setUser(u); toast(t('Signed in'), 'ok'); navigate(next); }

  const submit = async () => {
    setErr('');
    if (mode === 'signin') {
      if (!login.trim() || !pw) { setErr(t('Enter your email or username and your password.')); return; }
    } else {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setErr(t('Enter a valid email address.')); return; }
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) { setErr(t('Usernames are 3 to 20 letters, numbers or underscores.')); return; }
      if (pw.length < 8) { setErr(t('Use at least 8 characters for your password.')); return; }
    }
    setBusy(true);
    try {
      const u = mode === 'signin' ? await api.login(login.trim(), pw) : await api.signup(email.trim(), username, pw);
      setUser(u);
      toast(mode === 'signin' ? t('Signed in') : t('Welcome, {name}!', { name: u.username || username }), 'ok');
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
        <h1>{mode === 'signin' ? t('Sign in') : t('Create your account')}</h1>
        <p className="muted">{mode === 'signin' ? t('Welcome back.') : t('Save decks, share them, like and comment on other players’ lists.')}</p>
        {urlError && <p className="form-error" role="alert" id="auth-url-error">{urlError}</p>}

        {(google || passkey) && (
          <>
            <div className="auth-quick">
              {passkey && <button type="button" className="btn block auth-google" onClick={pk.button} disabled={!!pk.busy}><Icon name="key" size={18} />{pk.busy === 'verify' ? t('Signing you in…') : pk.busy === 'wait' ? t('Waiting for your passkey…') : t('Sign in with a passkey')}</button>}
              {google && <a className="btn block auth-google" href={api.googleUrl(next)}><GoogleMark />{t('Continue with Google')}</a>}
            </div>
            <div className="auth-or"><span>{mode === 'signin' ? t('or use your password') : t('or use email')}</span></div>
          </>
        )}

        <form noValidate onSubmit={e => { e.preventDefault(); submit(); }}>
          {mode === 'signin' ? (
            <label className="field"><span>{t('Email or username')}</span><input value={login} onChange={e => setLogin(e.target.value)} autoComplete="username webauthn" autoCapitalize="none" enterKeyHint="next" aria-invalid={bad} aria-describedby={errId} /></label>
          ) : (
            <>
              <label className="field"><span>{t('Email')}</span><input type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" enterKeyHint="next" aria-invalid={bad} aria-describedby={errId} /></label>
              <label className="field"><span>{t('Username')}</span><input value={username} onChange={e => setUsername(e.target.value.trim())} maxLength={20} autoComplete="username" autoCapitalize="none" enterKeyHint="next" aria-invalid={bad} aria-describedby={errId} /></label>
            </>
          )}
          <div className="field"><label htmlFor="auth-pw"><span>{mode === 'signup' ? t('Password (at least 8 characters)') : t('Password')}</span></label>
            <div className="pw-wrap">
              <input id="auth-pw" type={showPw ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} enterKeyHint="go" aria-invalid={bad} aria-describedby={errId} />
              <button type="button" className="icon-btn pw-toggle" aria-label={showPw ? t('Hide password') : t('Show password')} aria-pressed={showPw} onClick={() => setShowPw(v => !v)}><Icon name={showPw ? 'eye-off' : 'eye'} /></button>
            </div>
          </div>
          {mode === 'signin' && emailOn && <p className="small auth-forgot"><Link to="/forgot">{t('Forgot password?')}</Link></p>}
          {err && <p className="form-error" role="alert" id="auth-error">{err}</p>}
          <button className="btn primary block" disabled={busy}>{busy ? t('One moment…') : mode === 'signin' ? t('Sign in') : t('Create account')}</button>
        </form>

        <p className="muted small auth-legal">{mode === 'signup' ? t('By creating an account, including with Google or a passkey, you agree to the') : t('By signing in, including with Google or a passkey, you agree to the')} <Link to="/terms">{t('Terms')}</Link> {t('and')} <Link to="/privacy">{t('Privacy policy')}</Link>{mode === 'signup' ? t(' and confirm you’re at least 13') : ''}.</p>
        <p className="auth-alt">{mode === 'signin' ? <>{t('New here?')} <Link to={other}>{t('Create an account')}</Link></> : <>{t('Already have an account?')} <Link to={other}>{t('Sign in')}</Link></>}</p>
        {mode === 'signin' && !emailOn && <p className="auth-alt muted small">{t('Forgot your password? Use “Report an issue” at the bottom of the page and we’ll help you get back in.')}</p>}
      </div>
    </div>
  );
}
