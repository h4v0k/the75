// Settings: linking to the75, where the game logs are, the overlay and backups.
import { useEffect, useState } from 'react';
import { account, adoptHistory, link, unlink, type Account } from '../lib/account';
import { kv } from '../lib/store';
import { DEFAULT_SETTINGS, saveSettings, settings, type Settings } from '../lib/store';
import { pickFolder, isMac, openLink } from '../lib/platform';
import { reimport, syncNow, toggleOverlay, toggleStream } from '../lib/tracker';
import { ago, toast, useStatus } from './bits';

export function SettingsPage() {
  const st = useStatus();
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  const [acct, setAcct] = useState<Account | null>(null);
  const [linking, setLinking] = useState<{ code: string; url: string } | null>(null);
  const [cancel] = useState({ cancelled: false });
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState<Settings>(DEFAULT_SETTINGS);
  const [foreign, setForeign] = useState(false);
  useEffect(() => { settings().then(x => { setS(x); setSaved(x); }); account().then(setAcct); kv<boolean>('history-foreign', false).then(setForeign); }, [st.sync.linked]);
  // `again`: read every MTGO log again, only when the setting actually changed.
  const save = async (patch: Partial<Settings>, again = false) => {
    const next = { ...s, ...patch }; setS(next);
    const changed = (Object.keys(patch) as (keyof Settings)[]).some(k => patch[k] !== saved[k]);
    if (!changed) return;
    await saveSettings(next); setSaved(next);
    if (again) { toast('Reading your logs again…'); await reimport(); }
  };
  const startLink = async () => {
    setErr(''); cancel.cancelled = false;
    try {
      const name = `${isMac ? 'Mac' : 'Windows PC'}${st.mtgo.user ? ` (${st.mtgo.user})` : ''}`;
      const a = await link(name, (code, url) => setLinking({ code, url }), cancel);
      setAcct(a); setLinking(null); toast(`Linked to ${a.user.username || 'your account'}`); syncNow();
    } catch (e) { setLinking(null); if (!cancel.cancelled) setErr((e as Error).message); }
  };
  return (
    <div className="page settings">
      <h1>Settings</h1>

      <section className="panel">
        <h2>the75 account</h2>
        {acct ? <>
          <p>Linked as <b>{acct.user.username || 'your account'}</b>. Your decks show up under Decks, and tracked matches and drafts are backed up{st.sync.last ? ` (last ${ago(st.sync.last)})` : ''}. Matches you assign to one of your decks also go in that deck’s match log on the75.</p>
          {st.sync.error && <p className="notice warn">{st.sync.error}</p>}
          {foreign && <div className="notice warn"><span>The matches and drafts on this computer were recorded while it was linked to a different account, so they weren’t uploaded to this one.</span> <button className="btn small" onClick={async () => { await adoptHistory(); setForeign(false); syncNow(); toast('Uploading this computer’s history'); }}>Upload them to this account</button></div>}
          <label className="check-row"><input type="checkbox" checked={s.sync} onChange={e => save({ sync: e.target.checked })} /> Back up matches and drafts to the75</label>
          <div className="row-gap">
            <button className="btn" onClick={async () => { await syncNow(); toast('Synced'); }}>Sync now</button>
            <button className="btn danger" onClick={async () => { if (confirm('Unlink this computer from your account? What’s already tracked stays here.')) { await unlink(); setAcct(null); } }}>Unlink</button>
          </div>
        </> : linking ? <>
          <p>Approve this code on the75 (a browser window just opened):</p>
          <p className="code-big">{linking.code}</p>
          <div className="row-gap">
            <button className="btn" onClick={() => openLink(linking.url)}>Open the75 again</button>
            <button className="btn ghost" onClick={() => { cancel.cancelled = true; setLinking(null); }}>Cancel</button>
          </div>
        </> : <>
          <p>Link the app to your the75 account to see your decks here and back up what it tracks. The app gets its own sign-in that can only read your decks and save tracked games; you can remove it any time in the75’s Settings.</p>
          {err && <p className="notice bad">{err}</p>}
          <button className="btn primary" onClick={startLink}>Link account</button>
        </>}
      </section>

      <section className="panel">
        <h2>MTGO</h2>
        <p className="muted small">{st.mtgo.found ? `Reading ${st.mtgo.root}` : 'MTGO’s data folder wasn’t found.'}{st.mtgo.found ? ` · ${st.mtgo.logs} game logs, ${st.mtgo.imported} read` : ''}</p>
        <label className="field"><span>Your MTGO screen name</span>
          <input value={s.mtgoName} placeholder={st.mtgo.user || 'Read from MTGO automatically'} onChange={e => setS({ ...s, mtgoName: e.target.value })} onBlur={() => save({ mtgoName: s.mtgoName.trim() }, true)} />
        </label>
        <p className="muted small">Only needed if your results show the wrong player as you. Usually it’s read from MTGO’s own log.</p>
        <div className="field"><span>MTGO data folder</span>
          <div className="row-gap">
            <code className="path">{s.mtgoDir || (isMac ? 'CrossOver bottles (automatic)' : '%LOCALAPPDATA%\\Apps\\2.0\\Data (automatic)')}</code>
            <button className="btn small" onClick={async () => { const d = await pickFolder('MTGO’s data folder (Apps\\2.0\\Data)'); if (d) save({ mtgoDir: d }, true); }}>Choose…</button>
            {s.mtgoDir && <button className="btn small ghost" onClick={() => save({ mtgoDir: '' }, true)}>Use the usual place</button>}
          </div>
          {isMac && <p className="muted small">On a Mac, MTGO in CrossOver is found automatically. If you play MTGO in Parallels, install the Windows version of the75 Desktop inside Windows instead.</p>}
        </div>
        <button className="btn small" onClick={async () => { toast('Reading every game log again…'); await reimport(); }}>Read all game logs again</button>
      </section>

      <section className="panel">
        <h2>MTG Arena</h2>
        <p className="muted small">{st.arena.found ? `Reading ${st.arena.path}` : 'Arena’s log wasn’t found (it appears once Arena has run).'}</p>
        {st.arena.detailed === false && <p className="notice warn">Arena is writing short logs. In Arena, open Options → Account, turn on <b>Detailed Logs (Plugin Support)</b>, and restart Arena.</p>}
        <div className="field"><span>Arena log folder</span>
          <div className="row-gap">
            <code className="path">{s.arenaDir || 'The usual place (automatic)'}</code>
            <button className="btn small" onClick={async () => { const d = await pickFolder('The folder with Arena’s Player.log'); if (d) save({ arenaDir: d }); }}>Choose…</button>
            {s.arenaDir && <button className="btn small ghost" onClick={() => save({ arenaDir: '' })}>Use the usual place</button>}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Overlay</h2>
        <label className="check-row"><input type="checkbox" checked={s.overlay} onChange={e => save({ overlay: e.target.checked })} /> Show the overlay beside MTGO and Arena games (turn, cards your opponent showed, cards you haven’t drawn)</label>
        <div className="row-gap"><button className="btn small" onClick={() => toggleOverlay(true)}>Show overlay now</button><button className="btn small" onClick={() => toggleOverlay(false)}>Hide overlay</button></div>
      </section>

      <section className="panel">
        <h2>Stream overlay</h2>
        <p className="muted small">A lower-third for your stream: the event (league, challenge…), the round, the game score and your record in the event. In OBS, add a <b>Window Capture</b> of “the75 stream overlay”. Drag it to size; hover it for options. For a clean cut-out, pick its <b>Green</b> background and add OBS’s <b>Chroma Key</b> filter (the most reliable); <b>Clear</b> works where your capture method keeps transparency.</p>
        <div className="row-gap"><button className="btn small" onClick={() => toggleStream(true)}>Show stream overlay</button><button className="btn small" onClick={() => toggleStream(false)}>Hide it</button></div>
      </section>

      <section className="panel">
        <h2>Privacy</h2>
        <p className="muted small">the75 Desktop only reads the log files MTGO and Arena write. It never reads the games’ memory, changes them, or connects to their servers. It talks to the75.gg (your decks, card data, backups), MetaScout (tournament archetypes, to name decks) and Scryfall (card names for brand-new cards and pictures).</p>
      </section>
    </div>
  );
}
