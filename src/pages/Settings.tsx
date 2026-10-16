// Account settings: profile, picture, password, passkeys and deleting the account.
import { useEffect, useState } from 'react';
import { Link, navigate } from '../router';
import { toast, useAuth } from '../state';
import { Avatar, Empty, Modal } from '../components/ui';
import * as api from '../lib/api';
import { fmtDate } from '../lib/cards';
import type { Passkey } from '../lib/types';
import { guessDeviceName, isCancel, passkeysSupported } from '../lib/webauthn';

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
  const [del, setDel] = useState(false);
  useEffect(() => { setUsername(user?.username || ''); setBio(user?.bio || ''); }, [user?.id]);

  if (!user) return <div className="wrap page"><Empty title="Sign in to change your settings" icon="user"><Link to="/login?next=%2Fsettings" className="btn primary">Sign in</Link></Empty></div>;

  const saveProfile = async () => {
    setProfileErr('');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) { setProfileErr('Usernames are 3 to 20 letters, numbers or underscores.'); return; }
    if (bio.length > 300) { setProfileErr('Keep your bio to 300 characters or fewer.'); return; }
    setSaving(true);
    try {
      const patch: { username?: string; bio?: string } = { bio };
      if (username !== user.username) patch.username = username;
      setUser(await api.updateMe(patch));
      toast('Profile saved', 'ok');
    } catch (e: any) { setProfileErr(e.message); }
    finally { setSaving(false); }
  };
  const removeAvatar = async () => {
    try { setUser(await api.updateMe({ avatar: '' })); toast('Picture removed', 'ok'); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const savePassword = async () => {
    setPwErr('');
    if (user.has_password && !cur) { setPwErr('Enter your current password.'); return; }
    if (pw.length < 8) { setPwErr('Use at least 8 characters for the new password.'); return; }
    if (pw !== pw2) { setPwErr('The two new passwords don’t match.'); return; }
    setPwBusy(true);
    try {
      await api.changePassword(user.has_password ? cur : '', pw);
      setCur(''); setPw(''); setPw2('');
      setUser({ ...user, has_password: true });
      toast(user.has_password ? 'Password changed' : 'Password set', 'ok');
    } catch (e: any) { setPwErr(e.message); }
    finally { setPwBusy(false); }
  };

  return (
    <div className="wrap page narrow">
      <div className="page-head"><h1>Settings</h1>{user.username && <Link to={`/users/${user.username}`}>View profile</Link>}</div>

      <section className="panel">
        <h2>Profile</h2>
        <form onSubmit={e => { e.preventDefault(); saveProfile(); }}>
          <label className="field"><span>Username</span><input value={username} onChange={e => setUsername(e.target.value.trim())} maxLength={20} autoComplete="username" autoCapitalize="none" /></label>
          <label className="field"><span>Bio</span><textarea value={bio} onChange={e => setBio(e.target.value)} maxLength={300} rows={4} placeholder="What you play, what you’re brewing…" /></label>
          {profileErr && <p className="form-error" role="alert">{profileErr}</p>}
          <div className="row-end"><span className="muted small">{bio.length}/300</span><button className="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button></div>
        </form>
      </section>

      <RegPanel />

      <section className="panel">
        <h2>Picture</h2>
        <div className="avatar-pick">
          <Avatar pid={user.avatar} name={user.username || user.email || '?'} size={64} />
          <div className="grow">
            <p className="muted">To change it, open any card and choose “Use as my picture”. The card’s art becomes your avatar.</p>
            {user.avatar ? <button className="btn small" onClick={removeAvatar}>Remove</button> : <p className="muted small">You haven’t picked one yet.</p>}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Password</h2>
        <p className="muted">{user.has_password ? 'Change the password you use to sign in.' : 'You sign in with Google. You can also set a password if you’d like to sign in with your email.'}</p>
        <form onSubmit={e => { e.preventDefault(); savePassword(); }}>
          {user.has_password && <label className="field"><span>Current password</span><input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" /></label>}
          <label className="field"><span>New password (at least 8 characters)</span><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" /></label>
          <label className="field"><span>New password again</span><input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" /></label>
          {pwErr && <p className="form-error" role="alert">{pwErr}</p>}
          <div className="row-end"><button className="btn primary" disabled={pwBusy}>{pwBusy ? 'Saving…' : user.has_password ? 'Change password' : 'Set password'}</button></div>
        </form>
      </section>

      <PasskeysPanel />

      <section className="panel danger-zone">
        <h2>Delete account</h2>
        <p className="muted">This permanently removes your account, your decks and your comments. It can’t be undone.</p>
        <button className="btn danger" onClick={() => setDel(true)}>Delete my account…</button>
      </section>

      {del && <DeleteModal name={user.username || user.email || ''} onClose={() => setDel(false)} onDone={() => { setUser(null); toast('Your account was deleted'); navigate('/'); }} />}
    </div>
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
    try { setUser(await api.updateMe({ reg: { first, last, wizards } })); toast('Registration details saved', 'ok'); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <section className="panel" id="registration">
      <h2>Tournament registration</h2>
      <p className="muted">Filled in for you on deck registration sheets. Use your real name as it appears on your Wizards Account. <b>Private:</b> only you see this. It never shows on your profile or decks.</p>
      <form onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="field-row">
          <label className="field"><span>First name</span><input value={first} onChange={e => setFirst(e.target.value)} maxLength={40} autoComplete="given-name" /></label>
          <label className="field"><span>Last name</span><input value={last} onChange={e => setLast(e.target.value)} maxLength={40} autoComplete="family-name" /></label>
        </div>
        <label className="field"><span>DCI # or Wizards Account email (optional)</span><input value={wizards} onChange={e => setWizards(e.target.value)} maxLength={100} autoComplete="off" autoCapitalize="none" placeholder="Digits fill the DCI # boxes, one per box" /></label>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="row-end"><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button></div>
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
    <Modal title="Delete your account?" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); if (typed === name) go(); }}>
        <p>This can’t be undone. To confirm, type <b>{name}</b> below.</p>
        <label className="field"><span>Type “{name}”</span><input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" /></label>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="row-end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn danger" disabled={busy || typed !== name}>{busy ? 'Deleting…' : 'Delete forever'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Passkeys on this account: add one from this device, rename or remove the rest. */
function PasskeysPanel() {
  const { user, setUser } = useAuth();
  const [list, setList] = useState<Passkey[] | null>(null);
  const [err, setErr] = useState('');
  const [naming, setNaming] = useState<{ id?: string; name: string } | null>(null);
  const supported = passkeysSupported();
  useEffect(() => { api.passkeys().then(setList, (e: Error) => setErr(e.message)); }, [user?.id]);
  const update = (next: Passkey[]) => { setList(next); if (user) setUser({ ...user, passkeys: next.length }); };

  const save = async (name: string) => {
    if (!list || !naming) return;
    if (naming.id) {
      const id = naming.id;
      await api.renamePasskey(id, name);
      update(list.map(p => (p.id === id ? { ...p, name } : p)));
      toast('Passkey renamed', 'ok');
    } else {
      try { update([...list, await api.addPasskey(name)]); toast('Passkey added', 'ok'); }
      catch (e) { if (isCancel(e)) return; throw e instanceof api.ApiError ? e : new Error('Your device couldn’t make a passkey. Try again.'); }
    }
    setNaming(null);
  };
  const remove = async (p: Passkey) => {
    if (!list || !confirm(`Remove the passkey “${p.name}”? You won’t be able to sign in with it any more.`)) return;
    try { await api.deletePasskey(p.id); update(list.filter(x => x.id !== p.id)); toast('Passkey removed', 'ok'); }
    catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t remove it', 'bad'); }
  };

  return (
    <section className="panel" id="passkeys">
      <h2>Passkeys</h2>
      <p className="muted">Sign in with Face ID, Touch ID or your phone instead of a password.</p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {list && list.length > 0 && (
        <ul className="passkey-list">
          {list.map(p => (
            <li key={p.id}>
              <div className="grow">
                <b>{p.name}</b>
                <span className="muted small">Added {fmtDate(p.created_at)} · {p.last_used_at ? `Last used ${fmtDate(p.last_used_at)}` : 'Not used yet'}</span>
              </div>
              <button className="btn small" onClick={() => setNaming({ id: p.id, name: p.name })}>Rename</button>
              <button className="btn small danger" onClick={() => remove(p)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {!supported && <p className="muted small">This browser can’t make passkeys. Try Safari, Chrome, Edge or Firefox on a recent device.</p>}
      <div className="row-end"><button className="btn primary" disabled={!supported || !list || list.length >= 10} onClick={() => setNaming({ name: guessDeviceName() })}>Add a passkey</button></div>
      {naming && <PasskeyNameModal adding={!naming.id} initial={naming.name} onClose={() => setNaming(null)} onSave={save} />}
    </section>
  );
}

function PasskeyNameModal({ adding, initial, onClose, onSave }: { adding: boolean; initial: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    if (!name.trim()) { setErr('Give the passkey a name.'); return; }
    setBusy(true); setErr('');
    try { await onSave(name.trim()); } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={adding ? 'Add a passkey' : 'Rename passkey'} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); go(); }}>
        {adding && <p className="muted">Name it after the device or password manager that keeps it, so you can tell your passkeys apart.</p>}
        <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} maxLength={60} autoComplete="off" /></label>
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="row-end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'One moment…' : adding ? 'Continue' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
