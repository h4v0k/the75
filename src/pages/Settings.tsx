// Account settings: profile, picture, password, passkeys, the75 Desktop and deleting the account.
import { useEffect, useRef, useState } from 'react';
import { Link, navigate } from '../router';
import { toast, useAuth } from '../state';
import { Avatar, Empty, Icon, Modal } from '../components/ui';
import * as api from '../lib/api';
import { fmtDate } from '../lib/cards';
import type { Passkey } from '../lib/types';
import { createPasskey, guessDeviceName, isCancel, passkeysSupported, type CreationOptionsJSON } from '../lib/webauthn';
import { t, tn } from '../lib/i18n';

export function SettingsPage() {
  const { user, setUser } = useAuth();
  const [username, setUsername] = useState(user?.username || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [saving, setSaving] = useState(false);
  const [profileErr, setProfileErr] = useState('');
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwErr, setPwErr] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwReauth, setPwReauth] = useState(false);
  const [del, setDel] = useState(false);
  useEffect(() => { setUsername(user?.username || ''); setBio(user?.bio || ''); }, [user?.id]);

  if (!user) return <div className="wrap page"><Empty title={t('Sign in to change your settings')} icon="user"><Link to="/login?next=%2Fsettings" className="btn primary">{t('Sign in')}</Link></Empty></div>;

  const saveProfile = async () => {
    setProfileErr('');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) { setProfileErr(t('Usernames are 3 to 20 letters, numbers or underscores.')); return; }
    if (bio.length > 300) { setProfileErr(t('Keep your bio to 300 characters or fewer.')); return; }
    setSaving(true);
    try {
      const patch: { username?: string; bio?: string } = { bio };
      if (username !== user.username) patch.username = username;
      setUser(await api.updateMe(patch));
      toast(t('Profile saved'), 'ok');
    } catch (e: any) { setProfileErr(e.message); }
    finally { setSaving(false); }
  };
  const removeAvatar = async () => {
    try { setUser(await api.updateMe({ avatar: '' })); toast(t('Picture removed'), 'ok'); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const savePassword = async () => {
    setPwErr(''); setPwMsg(''); setPwReauth(false);
    if (user.has_password && !cur) { setPwErr(t('Enter your current password.')); return; }
    if (pw.length < 8) { setPwErr(t('Use at least 8 characters for the new password.')); return; }
    if (pw !== pw2) { setPwErr(t('The two new passwords don’t match.')); return; }
    setPwBusy(true);
    try {
      const r = await api.changePassword(user.has_password ? cur : '', pw);
      setCur(''); setPw(''); setPw2('');
      // Passkeys outlive a password change, so an intruder's would too: point them out.
      const n = r.passkeys || 0;
      setPwMsg((user.has_password ? t('Password changed.') : t('Password set.')) + (n > 0 ? ' ' + tn(n, 'You have {n} passkey. Remove any you don’t recognise below.', 'You have {n} passkeys. Remove any you don’t recognise below.') : ''));
      setUser({ ...user, has_password: true });
      toast(user.has_password ? t('Password changed') : t('Password set'), 'ok');
    } catch (e: any) { setPwErr(e.message); setPwReauth(isReauth(e)); }
    finally { setPwBusy(false); }
  };

  return (
    <div className="wrap page narrow">
      <div className="page-head"><h1>{t('Settings')}</h1>{user.username && <Link to={`/users/${user.username}`}>{t('View profile')}</Link>}</div>

      <section className="panel">
        <h2>{t('Profile')}</h2>
        <EmailStatus />
        <form onSubmit={e => { e.preventDefault(); saveProfile(); }}>
          <label className="field"><span>{t('Username')}</span><input value={username} onChange={e => setUsername(e.target.value.trim())} maxLength={20} autoComplete="username" autoCapitalize="none" /></label>
          <label className="field"><span>{t('Bio')}</span><textarea value={bio} onChange={e => setBio(e.target.value)} maxLength={300} rows={4} placeholder={t('What you play, what you’re brewing…')} /></label>
          {profileErr && <p className="form-error" role="alert">{profileErr}</p>}
          <div className="row-end"><span className="muted small">{bio.length}/300</span><button className="btn primary" disabled={saving}>{saving ? t('Saving…') : t('Save profile')}</button></div>
        </form>
      </section>

      <RegPanel />

      <section className="panel">
        <h2>{t('Picture')}</h2>
        <div className="avatar-pick">
          <Avatar pid={user.avatar} name={user.username || user.email || '?'} size={64} />
          <div className="grow">
            <p className="muted">{t('To change it, open any card and choose “Use as my picture”. The card’s art becomes your avatar.')}</p>
            {user.avatar ? <button className="btn small" onClick={removeAvatar}>{t('Remove')}</button> : <p className="muted small">{t('You haven’t picked one yet.')}</p>}
          </div>
        </div>
      </section>

      {user.is_admin && <section className="panel">
        <h2>{t('Admin')}</h2>
        <label className="mana-check"><input type="checkbox" checked={!!user.admin_private} onChange={async e => {
          try { setUser(await api.updateMe({ admin_private: e.target.checked })); } catch (err: any) { toast(err.message, 'bad'); }
        }} /> {t('Show private decks (everyone’s private decks appear in Decks and on profiles, and open for you)')}</label>
      </section>}

      <section className="panel">
        <h2>{t('Password')}</h2>
        <p className="muted">{user.has_password ? t('Change the password you use to sign in.') : t('You sign in with Google. You can also set a password if you’d like to sign in with your email.')}</p>
        <form onSubmit={e => { e.preventDefault(); savePassword(); }}>
          {user.has_password && <label className="field"><span>{t('Current password')}</span><input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" /></label>}
          <label className="field"><span>{t('New password (at least 8 characters)')}</span><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></label>
          <label className="field"><span>{t('New password again')}</span><input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" /></label>
          {pwErr && <p className="form-error" role="alert">{pwErr}</p>}
          {pwMsg && <p className="muted" role="status">{pwMsg}</p>}
          {pwReauth && <div className="row-end"><button type="button" className="btn" onClick={() => signInAgain(setUser, '/login?next=/settings')}>{t('Sign in again')}</button></div>}
          <div className="row-end"><button className="btn primary" disabled={pwBusy}>{pwBusy ? t('Saving…') : user.has_password ? t('Change password') : t('Set password')}</button></div>
        </form>
      </section>

      <PasskeysPanel />

      <DesktopPanel />

      <section className="panel">
        <h2>{t('Your data')}</h2>
        <p className="muted small">{t('Everything stored about your account (profile, decks including private ones, match log, likes, follows, passkeys and registration details) as one file. See the')} <Link to="/privacy">{t('privacy policy')}</Link> {t('for what we keep and why.')}</p>
        <div className="row-gap">
          <a className="btn" href="/api/me/export" download><Icon name="download" />{t('Download my data')}</a>
          <button className="btn" onClick={async () => {
            if (!confirm(t('Sign out on every device, including this one?'))) return;
            try { await api.logoutEverywhere(); setUser(null); toast(t('Signed out everywhere'), 'ok'); navigate('/login'); } catch (e: any) { toast(e.message, 'bad'); }
          }}>{t('Sign out everywhere')}</button>
        </div>
      </section>

      <section className="panel danger-zone">
        <h2>{t('Delete account')}</h2>
        <p className="muted">{t('This permanently removes your account and everything in it: decks, match log, likes, follows, comments and passkeys. It can’t be undone. Download your data first if you want a copy.')}</p>
        <button className="btn danger" onClick={() => setDel(true)}>{t('Delete my account…')}</button>
      </section>

      {del && <DeleteModal name={user.username || user.email || ''} onClose={() => setDel(false)} onDone={() => { setUser(null); toast(t('Your account was deleted')); navigate('/'); }} />}
    </div>
  );
}

/** The account's email, and a way to confirm it when mail is set up and it isn't confirmed yet. */
function EmailStatus() {
  const { user } = useAuth();
  const [mailOn, setMailOn] = useState(false);
  const [state, setState] = useState<'' | 'sending' | 'sent'>('');
  const [err, setErr] = useState('');
  useEffect(() => { let alive = true; api.authConfig().then(c => alive && setMailOn(!!c.email), () => {}); return () => { alive = false; }; }, []);
  // After sending, the button rests for a minute: the server allows three a hour.
  useEffect(() => { if (state !== 'sent') return; const timer = window.setTimeout(() => setState(''), 60000); return () => clearTimeout(timer); }, [state]);
  if (!user?.email) return null;
  const send = async () => {
    setErr(''); setState('sending');
    try { await api.resendConfirmation(); setState('sent'); }
    catch (e) { setErr(e instanceof Error ? e.message : t('Couldn’t send it. Try again.')); setState(''); }
  };
  return (
    <>
      <p className="email-status">
        <span className="muted">{t('Email:')}</span> <span className="addr">{user.email}</span>
        {!user.email_verified && mailOn && <>
          <span className="muted">{t('Not confirmed —')}</span>
          <button type="button" className="btn small" onClick={send} disabled={state !== ''}>{state === 'sending' ? t('Sending…') : state === 'sent' ? t('Sent. Check your inbox') : t('Send confirmation email')}</button>
        </>}
      </p>
      {err && <p className="form-error" role="alert">{err}</p>}
    </>
  );
}

/** Real name and Wizards Account for registration sheets. Private: never shown on your profile or decks. */
function RegPanel() {
  const { user, setUser } = useAuth();
  const [first, setFirst] = useState(user?.reg?.first || '');
  const [last, setLast] = useState(user?.reg?.last || '');
  const [wizards, setWizards] = useState(user?.reg?.wizards || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { setFirst(user?.reg?.first || ''); setLast(user?.reg?.last || ''); setWizards(user?.reg?.wizards || ''); }, [user?.id]);
  const save = async () => {
    setBusy(true); setErr('');
    try { setUser(await api.updateMe({ reg: { first, last, wizards } })); toast(t('Registration details saved'), 'ok'); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <section className="panel" id="registration">
      <h2>{t('Tournament registration')}</h2>
      <p className="muted">{t('Filled in for you on deck registration sheets. Use your real name as it appears on your Wizards Account.')} <b>{t('Private:')}</b> {t('only you see this. It never shows on your profile or decks.')}</p>
      <form onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="field-row">
          <label className="field"><span>{t('First name')}</span><input value={first} onChange={e => setFirst(e.target.value)} maxLength={40} autoComplete="given-name" /></label>
          <label className="field"><span>{t('Last name')}</span><input value={last} onChange={e => setLast(e.target.value)} maxLength={40} autoComplete="family-name" /></label>
        </div>
        <label className="field"><span>{t('DCI # or Wizards Account email (optional)')}</span><input value={wizards} onChange={e => setWizards(e.target.value)} maxLength={100} autoComplete="off" autoCapitalize="none" placeholder={t('Digits fill the DCI # boxes, one per box')} /></label>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="row-end"><button className="btn primary" disabled={busy}>{busy ? t('Saving…') : t('Save details')}</button></div>
      </form>
    </section>
  );
}

function DeleteModal({ name, onClose, onDone }: { name: string; onClose: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await api.deleteAccount(); onDone(); } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return (
    <Modal title={t('Delete your account?')} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); if (typed === name) go(); }}>
        <p>{t('This can’t be undone. To confirm, type')} <b>{name}</b> {t('below.')}</p>
        <label className="field"><span>{t('Type “{name}”', { name })}</span><input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" /></label>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="row-end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('Cancel')}</button>
          <button className="btn danger" disabled={busy || typed !== name}>{busy ? t('Deleting…') : t('Delete forever')}</button>
        </div>
      </form>
    </Modal>
  );
}

const REFRESH_MS = 4 * 60 * 1000; // server challenges last 5 minutes
/** For a 403 {reauth}: sign out (first, or the sign-in page would bounce straight back) and come back here after. */
async function signInAgain(setUser: (u: null) => void, to: string) {
  await api.logout().catch(() => {});
  setUser(null);
  navigate(to);
}
const REAUTH_MSG = t('For your security, sign in again to add a passkey.');
const isReauth = (e: unknown) => e instanceof api.ApiError && e.status === 403 && !!e.body?.reauth;

/** Passkeys on this account: add one from this device, rename or remove the rest. */
function PasskeysPanel() {
  const { user, setUser } = useAuth();
  const [list, setList] = useState<Passkey[] | null>(null);
  const [err, setErr] = useState('');
  const [reauth, setReauth] = useState(false);
  const [naming, setNaming] = useState<{ id?: string; name: string } | null>(null);
  const supported = passkeysSupported();
  const adding = !!naming && !naming.id;
  // Creation options fetched as the add form opens, so create() runs straight from the "Continue" click
  // (Safari only shows its prompt close to a user gesture).
  const prepared = useRef<{ options: CreationOptionsJSON; at: number } | null>(null);
  // Each opening of the add form gets a number; a prefetch that lands after its form closed (or a newer one opened) is dropped.
  const opening = useRef(0);
  const needReauth = () => { setNaming(null); setReauth(true); };

  useEffect(() => { api.passkeys().then(setList, (e: Error) => setErr(e.message)); }, [user?.id]);
  // Coming back from "Sign in again" lands on /settings#passkeys.
  useEffect(() => { if (list && location.hash === '#passkeys') document.getElementById('passkeys')?.scrollIntoView(); }, [list === null]);
  // Fetched once as the form opens; if it's left open past REFRESH_MS, save() fetches fresh options at click time instead.
  useEffect(() => {
    if (!adding) return;
    const mine = ++opening.current;
    api.passkeyRegOptions().then(
      options => { if (opening.current === mine) prepared.current = { options, at: Date.now() }; },
      e => { if (opening.current === mine && isReauth(e)) needReauth(); });
    return () => { opening.current++; prepared.current = null; };
  }, [adding]);
  const update = (next: Passkey[]) => { setList(next); if (user) setUser({ ...user, passkeys: next.length }); };

  const save = async (name: string) => {
    if (!list || !naming) return;
    if (naming.id) {
      const id = naming.id;
      await api.renamePasskey(id, name);
      update(list.map(p => (p.id === id ? { ...p, name } : p)));
      toast(t('Passkey renamed'), 'ok');
    } else {
      const ready = prepared.current && Date.now() - prepared.current.at < REFRESH_MS ? prepared.current : null;
      prepared.current = null;
      try {
        const cred = await createPasskey(ready?.options ?? await api.passkeyRegOptions());
        update([...list, await api.passkeyRegVerify(cred, name)]);
        toast(t('Passkey added'), 'ok');
      } catch (e) {
        if (isReauth(e)) { needReauth(); return; }
        // A cancelled prompt never reached the server, so its challenge is still good for another try.
        if (isCancel(e)) { prepared.current = ready; return; }
        if (e instanceof DOMException && e.name === 'InvalidStateError') throw new Error(t('This device already has a passkey for your account.'));
        throw e instanceof api.ApiError ? e : new Error(t('Your device couldn’t make a passkey. Try again.'));
      }
    }
    setNaming(null);
  };
  const remove = async (p: Passkey) => {
    if (!list || !confirm(t('Remove the passkey “{name}”? You won’t be able to sign in with it any more.', { name: p.name }))) return;
    try { await api.deletePasskey(p.id); update(list.filter(x => x.id !== p.id)); toast(t('Passkey removed'), 'ok'); }
    catch (e) { toast(e instanceof Error ? e.message : t('Couldn’t remove it'), 'bad'); }
  };

  return (
    <section className="panel" id="passkeys">
      <h2>{t('Passkeys')}</h2>
      <p className="muted">{t('Sign in with Face ID, Touch ID or your phone instead of a password.')}</p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {!list && !err && <p className="muted small" role="status">{t('Loading…')}</p>}
      {list && list.length > 0 && (
        <ul className="passkey-list">
          {list.map(p => (
            <li key={p.id}>
              <div className="grow">
                <b>{p.name}</b>
                <span className="muted small">{t('Added {date} · {used}', { date: fmtDate(p.created_at), used: p.last_used_at ? t('Last used {date}', { date: fmtDate(p.last_used_at) }) : t('Not used yet') })}</span>
              </div>
              <button className="btn small" onClick={() => setNaming({ id: p.id, name: p.name })}>{t('Rename')}</button>
              <button className="btn small danger" onClick={() => remove(p)}>{t('Remove')}</button>
            </li>
          ))}
        </ul>
      )}
      {!supported && <p className="muted small">{t('This browser can’t make passkeys. Try Safari, Chrome, Edge or Firefox on a recent device.')}</p>}
      {reauth ? (
        <>
          <p className="form-error" role="alert">{REAUTH_MSG}</p>
          <div className="row-end"><button className="btn primary" onClick={() => signInAgain(setUser, '/login?next=/settings%23passkeys')}>{t('Sign in again')}</button></div>
        </>
      ) : (
        <div className="row-end"><button className="btn primary" disabled={!supported || !list || list.length >= 10} onClick={() => setNaming({ name: guessDeviceName() })}>{t('Add a passkey')}</button></div>
      )}
      {naming && <PasskeyNameModal adding={adding} initial={naming.name} onClose={() => setNaming(null)} onSave={save} />}
    </section>
  );
}

function PasskeyNameModal({ adding, initial, onClose, onSave }: { adding: boolean; initial: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    if (!name.trim()) { setErr(t('Give the passkey a name.')); return; }
    setBusy(true); setErr('');
    try { await onSave(name.trim()); } catch (e) { setErr(e instanceof Error ? e.message : t('Something went wrong.')); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={adding ? t('Add a passkey') : t('Rename passkey')} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); go(); }}>
        {adding && <p className="muted">{t('Name it after the device or password manager that keeps it, so you can tell your passkeys apart.')}</p>}
        <label className="field"><span>{t('Name')}</span><input value={name} onChange={e => setName(e.target.value)} maxLength={60} autoComplete="off" /></label>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="row-end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('Cancel')}</button>
          <button className="btn primary" disabled={busy}>{busy ? t('One moment…') : adding ? t('Continue') : t('Save')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Computers linked through the75 Desktop, and what it has synced (worker/desktop.js). */
function DesktopPanel() {
  const [data, setData] = useState<{ devices: api.Device[]; tracked: { matches: number; drafts: number } } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api.devices().then(setData, (e: Error) => setErr(e.message)); }, []);
  // the75 Desktop is in testing and isn't mentioned anywhere until someone has linked it.
  if (!data || (!data.devices.length && !data.tracked.matches && !data.tracked.drafts)) return null;
  const remove = async (d: api.Device) => {
    if (!data || !confirm(t('Unlink “{name}”? The app on that computer will stop syncing until it is linked again.', { name: d.name }))) return;
    try { await api.removeDevice(d.id); setData({ ...data, devices: data.devices.filter(x => x.id !== d.id) }); toast(t('Unlinked'), 'ok'); }
    catch (e) { toast(e instanceof Error ? e.message : t('Couldn’t remove it'), 'bad'); }
  };
  const wipe = async () => {
    if (!data || !confirm(t('Delete every match and draft the75 Desktop has synced to your account? Copies on your computers stay until you delete them there.'))) return;
    try { await api.deleteTracked(); setData({ ...data, tracked: { matches: 0, drafts: 0 } }); toast(t('Deleted'), 'ok'); }
    catch (e) { toast(e instanceof Error ? e.message : t('Couldn’t delete it'), 'bad'); }
  };
  return (
    <section className="panel" id="desktop">
      <h2>{t('the75 Desktop')}</h2>
      <p className="muted">{t('The desktop app tracks your MTGO and MTG Arena matches and drafts and syncs them here.')}</p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {!data && !err && <p className="muted small" role="status">{t('Loading…')}</p>}
      {data && (data.devices.length ? (
        <ul className="passkey-list">
          {data.devices.map(d => (
            <li key={d.id}>
              <div className="grow">
                <b>{d.name}</b>
                <span className="muted small">{t('Linked {date} · {used}', { date: fmtDate(d.created_at), used: d.last_used_at ? t('Last used {date}', { date: fmtDate(d.last_used_at) }) : t('Not used yet') })}</span>
              </div>
              <button className="btn small danger" onClick={() => remove(d)}>{t('Unlink')}</button>
            </li>
          ))}
        </ul>
      ) : <p className="muted small">{t('No computers linked.')}</p>)}
      {data && (data.tracked.matches > 0 || data.tracked.drafts > 0) && (
        <div className="row-end">
          <span className="muted small grow">{t('Synced: {m} matches, {d} drafts', { m: data.tracked.matches, d: data.tracked.drafts })}</span>
          <button className="btn small danger" onClick={wipe}>{t('Delete synced history')}</button>
        </div>
      )}
    </section>
  );
}
