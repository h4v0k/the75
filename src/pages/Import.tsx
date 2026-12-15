// "Bring your decks": moves a whole collection of decks in from Moxfield, Archidekt, MTGGoldfish and others,
// from a profile, a stack of deck links, or exported files. Everything is reviewed before it's saved.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Empty, Icon, Segmented, Spinner, Tag, copyText } from '../components/ui';
import { Link, setQuery, useRoute } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { loadDb, type Db } from '../lib/data';
import { bookmarklet, readGoldfishMessage, MSG_READY } from '../lib/goldfish';
import { SITE_LABEL, buildItem, deckSummary, fileToText, mapFormat, type ImportItem } from '../lib/importers';
import { FORMATS, FORMAT_LABEL, type Format } from '../lib/types';
import { readShotDeck } from '../lib/shotflow';
import { NewDeckModal } from '../components/NewDeck';
import { t, tn } from '../lib/i18n';

type Tab = 'profile' | 'links' | 'files';
const TABS: { value: Tab; label: string }[] = [{ value: 'profile', label: t('Whole profile') }, { value: 'links', label: t('Several links') }, { value: 'files', label: t('Files & screenshots') }];
const FILE_TYPES = '.txt,.dek,.dec,.csv,.mwdeck,text/plain,text/csv,.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
const isImage = (f: File) => /^image\//.test(f.type) || /\.(png|jpe?g|webp)$/i.test(f.name);
const fallbackFormat = (): Format => { try { const f = localStorage.getItem('t75:format') as Format; return FORMATS.includes(f) ? f : 'modern'; } catch { return 'modern'; } };

export function ImportPage() {
  const { user } = useAuth();
  const { query } = useRoute();
  const tab = (TABS.some(x => x.value === query.get('from')) ? query.get('from') : 'profile') as Tab;
  const fromGoldfish = query.get('from') === 'goldfish';
  const [items, setItems] = useState<ImportItem[]>([]);
  const [sources, setSources] = useState<Record<string, string> | null>(null);
  const [moxfieldOn, setMoxfieldOn] = useState(false);
  const [makePublic, setMakePublic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [single, setSingle] = useState(false);
  const dbRef = useRef<Promise<Db> | null>(null);
  const db = () => (dbRef.current ||= loadDb());
  const srcRef = useRef<Record<string, string>>({});
  srcRef.current = sources || {};

  useEffect(() => {
    if (!user) return;
    api.importSources().then(setSources, () => setSources({}));
    api.importConfig().then(c => setMoxfieldOn(c.moxfield), () => {});
  }, [user?.id]);
  // Lists read before we knew what was already imported get checked once we do.
  useEffect(() => { if (sources) setItems(list => list.map(i => (i.existing ? i : withExisting(i)))); }, [sources]);
  // Leaving mid-save would drop the rest of the batch.
  useEffect(() => {
    if (!saving) return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f);
  }, [saving]);

  const patch = (key: string, p: Partial<ImportItem>) => setItems(list => list.map(i => (i.key === key ? { ...i, ...p } : i)));
  /** Marks a list we've already brought in, and leaves it unticked. */
  const withExisting = (i: ImportItem): ImportItem => {
    const id = srcRef.current[i.source];
    return id && i.status === 'ready' ? { ...i, existing: id, selected: false } : i;
  };
  const add = (next: ImportItem[]) => setItems(list => {
    const have = new Set(list.map(i => i.key));
    return [...list, ...next.filter(i => !have.has(i.key))];
  });

  // Remote decks are read a few at a time so a 200-deck profile doesn't flood anyone's API.
  const queue = useRef<ImportItem[]>([]);
  const running = useRef(0);
  const pump = () => {
    while (running.current < 3 && queue.current.length) {
      const it = queue.current.shift()!;
      running.current++;
      patch(it.key, { status: 'loading' });
      (async () => {
        try {
          const d = await api.importDeck(it.url!);
          const built = await buildItem(await db(), { key: it.key, origin: it.origin, site: d.site, label: it.label, url: it.url, source: d.source, name: d.name || it.name, format: d.format || undefined, description: d.description, text: d.text }, fallbackFormat());
          setItems(list => list.map(i => (i.key === it.key ? withExisting(built) : i)));
        } catch (e: any) { patch(it.key, { status: 'error', selected: false, message: e.message }); }
        finally { running.current--; pump(); }
      })();
    }
  };
  const fetchAll = (list: ImportItem[]) => { add(list); queue.current.push(...list.filter(i => i.status === 'waiting')); pump(); };

  const stub = (p: Partial<ImportItem> & Pick<ImportItem, 'key' | 'origin' | 'site' | 'label'>): ImportItem => ({
    source: '', name: '', format: fallbackFormat(), description: '', entries: [], missing: [], main: 0, side: 0, status: 'waiting', selected: false, ...p,
  });

  /* ---------- sources ---------- */
  const loadProfile = async (site: string, username: string) => {
    const decks = await api.importProfile(site, username);
    fetchAll(decks.map(d => {
      const base = stub({ key: `${d.site}:${d.id}`, origin: 'profile', site: d.site, label: d.url, url: d.url, name: d.name, source: `${d.site}:${d.id}` });
      // Formats we don't host (Brawl, Oathbreaker…) are known from the listing alone, so they're never fetched. Commander comes in as cEDH.
      return mapFormat(d.format) === 'other' ? { ...base, status: 'skip' as const, message: t('{format} isn’t a format here. the75 hosts the 60-card formats and cEDH.', { format: d.format }) } : base;
    }));
    return decks.length;
  };
  const loadLinks = (text: string) => {
    const links = [...new Set(text.split(/[\s,]+/).map(s => s.trim()).filter(s => /[a-z0-9]\.[a-z]/i.test(s)))].slice(0, 300);
    fetchAll(links.map(url => stub({ key: `link:${url}`, origin: 'link', site: siteOf(url), label: url, url })));
    return links.length;
  };
  const loadFiles = async (files: File[], status?: (s: string) => void) => {
    const d = await db();
    const built: ImportItem[] = [];
    const shots = files.filter(isImage).length;
    let shotNo = 0;
    for (const f of files.slice(0, 300)) {
      if (isImage(f)) {
        shotNo++;
        const key = `shot:${f.name}:${f.size}:${f.lastModified}`;
        if (f.size > 15_000_000) { built.push(stub({ key, origin: 'file', site: 'screenshot', label: f.name, status: 'error', message: t('That image is too big. Try a screenshot instead of a photo.') })); continue; }
        try {
          const tag = shots > 1 ? t(' ({n} of {total})', { n: shotNo, total: shots }) : '';
          const r = await readShotDeck(d, f, fallbackFormat(), s => status?.(s + tag));
          if (r.kind === 'unsupported') { built.push(stub({ key, origin: 'file', site: 'screenshot', label: f.name, status: 'error', message: r.message })); continue; }
          const it = await buildItem(d, { key, origin: 'file', site: 'screenshot', label: f.name, name: r.name, format: r.format, description: r.description, text: r.text, ...(r.kind === 'ai' || r.kind === 'approx' || r.kind === 'db' ? { source: r.source } : {}) }, fallbackFormat());
          if (it.status !== 'ready') { built.push(withExisting(it)); continue; }
          // Anything that isn't a clean read waits for a look before it's ticked.
          if (r.kind === 'approx') built.push(withExisting({ ...it, message: r.aiError ? t('Card-picture reader: {error} {note}', { error: r.aiError, note: r.note }) : r.note, selected: false, approx: true }));
          else if (r.warn) built.push(withExisting({ ...it, message: r.warn, selected: false }));
          else built.push(withExisting(r.kind === 'ai' ? { ...it, message: t('Read from the card pictures; the totals check out.') } : r.kind === 'db' ? { ...it, message: t('The published list from this MTGO event, matched by the event number in the screenshot.') } : it));
        } catch (e: any) { built.push(stub({ key, origin: 'file', site: 'screenshot', label: f.name, status: 'error', message: e.message })); }
        continue;
      }
      if (f.size > 2_000_000) { built.push(stub({ key: `file:${f.name}:${f.size}`, origin: 'file', site: 'file', label: f.name, status: 'error', message: t('That file is too big to be a decklist.') })); continue; }
      const { name, text } = fileToText(f.name, await f.text());
      built.push(withExisting(await buildItem(d, { key: `file:${f.name}:${f.size}:${f.lastModified}`, origin: 'file', site: 'file', label: f.name, name, text }, fallbackFormat())));
    }
    add(built);
    return built.length;
  };
  // Decks sent by the "Send to the75" bookmark from an MTGGoldfish tab (see lib/goldfish.ts).
  const gotGoldfish = useRef(false);
  useEffect(() => {
    if (!user) return;
    const onMsg = async (e: MessageEvent) => {
      if (e.source !== window.opener) return;
      const decks = readGoldfishMessage(e);
      if (!decks || gotGoldfish.current) return;
      gotGoldfish.current = true;
      const d = await db();
      const built: ImportItem[] = [];
      for (const g of decks) {
        const url = `https://www.mtggoldfish.com/deck/${g.id}`;
        built.push(withExisting(await buildItem(d, { key: `mtggoldfish:${g.id}`, origin: 'profile', site: 'mtggoldfish', label: url, url, source: `mtggoldfish:${g.id}`, name: g.name, text: g.text }, fallbackFormat())));
      }
      add(built);
      toast(built.length ? tn(built.length, 'Got {n} deck from MTGGoldfish', 'Got {n} decks from MTGGoldfish') : t('MTGGoldfish sent no decks'), built.length ? 'ok' : 'bad');
    };
    addEventListener('message', onMsg);
    // The MTGGoldfish tab sends once it's done collecting; keep saying we're ready until it does.
    const opener = window.opener as Window | null;
    const ping = opener ? setInterval(() => { if (gotGoldfish.current) return clearInterval(ping); try { opener.postMessage(MSG_READY, 'https://www.mtggoldfish.com'); } catch {} }, 1000) : 0;
    return () => { removeEventListener('message', onMsg); if (ping) clearInterval(ping); };
  }, [user?.id]);

  const loadPaste = async (text: string, name: string) => {
    const it = withExisting(await buildItem(await db(), { key: `paste:${Date.now()}`, origin: 'file', site: 'file', label: t('Pasted list'), name, text }, fallbackFormat()));
    add([it]);
  };

  /* ---------- saving ---------- */
  const chosen = items.filter(i => i.selected && i.status === 'ready');
  const save = async () => {
    if (!chosen.length) return;
    setSaving(true);
    let done = 0, failed = 0;
    const d = await db();
    for (let i = 0; i < chosen.length; i += 10) {
      const batch = chosen.slice(i, i + 10);
      batch.forEach(it => patch(it.key, { status: 'saving' }));
      try {
        const decks = await Promise.all(batch.map(async it => ({
          name: it.name.trim() || 'Imported deck', format: it.format, description: it.description, source: it.source, is_public: makePublic,
          cards: it.entries, ...(await deckSummary(d, it.entries).catch(() => ({}))),
        })));
        const ids = await api.importSave(decks);
        batch.forEach((it, j) => patch(it.key, { status: 'done', selected: false, deckId: ids[j] }));
        setSources(s => ({ ...(s || {}), ...Object.fromEntries(batch.map((it, j) => [it.source, ids[j]])) }));
        done += batch.length;
      } catch (e: any) {
        batch.forEach(it => patch(it.key, { status: 'ready', message: e.message }));
        failed += batch.length;
        if (e.status === 429) { toast(t('Import limit reached for today. The rest are still here; try again tomorrow.'), 'bad'); break; }
      }
    }
    setSaving(false);
    if (done) toast(tn(done, 'Imported {n} deck', 'Imported {n} decks'), 'ok');
    else if (failed) toast(t('Couldn’t save those decks. Try again.'), 'bad');
  };

  const counts = useMemo(() => {
    const c = { all: items.length, loading: 0, ready: 0, skip: 0, error: 0, done: 0, dupes: 0 };
    for (const i of items) {
      if (i.status === 'waiting' || i.status === 'loading') c.loading++;
      else if (i.status === 'ready' || i.status === 'saving') { c.ready++; if (i.existing) c.dupes++; }
      else c[i.status]++;
    }
    return c;
  }, [items]);

  if (!user) return <div className="wrap page"><Empty title={t('Sign in to bulk import your decks')} icon="upload"><Link to="/login?next=%2Fimport" className="btn primary">{t('Sign in')}</Link></Empty></div>;

  const selectable = items.filter(i => i.status === 'ready');
  const allOn = selectable.length > 0 && selectable.every(i => i.selected);
  return (
    <div className="wrap page narrow-wide import-page">
      <div className="page-head"><h1>{t('Bulk import')}</h1><Link to="/my/decks">{t('My decks')}</Link></div>
      <p className="muted import-lede">{moxfieldOn ? t('Bring many decks over at once: every public deck on your Archidekt, MTGGoldfish or Moxfield profile, a batch of deck links, or a stack of exported files and screenshots. Exact printings and foils come along when the other site records them. You’ll see every deck before anything is saved.') : t('Bring many decks over at once: every public deck on your Archidekt or MTGGoldfish profile, a batch of deck links, or a stack of exported files and screenshots (Moxfield decks come over as exported files). Exact printings and foils come along when the other site records them. You’ll see every deck before anything is saved.')}</p>
      <p className="import-single small">{t('Only adding one deck?')} <button type="button" className="link-btn" onClick={() => setSingle(true)}>{t('Use New deck')}</button> {t('instead: paste a list, a link (including YouTube) or a screenshot.')}</p>
      {single && <NewDeckModal onClose={() => setSingle(false)} />}

      <section className="panel">
        <Segmented label={t('Import from')} value={tab} options={TABS} onChange={v => setQuery({ from: v === 'profile' ? null : v })} />
        <div className="import-source">
          {tab === 'profile' && <ProfileForm onLoad={loadProfile} moxfieldOn={moxfieldOn} toFiles={() => setQuery({ from: 'files' })} initialSite={fromGoldfish ? 'mtggoldfish' : 'archidekt'} waiting={fromGoldfish && !items.length} />}
          {tab === 'links' && <LinksForm onLoad={loadLinks} moxfieldOn={moxfieldOn} />}
          {tab === 'files' && <FilesForm onFiles={loadFiles} onPaste={loadPaste} />}
        </div>
      </section>

      {items.length > 0 && (
        <section className="panel import-review" aria-live="polite">
          <div className="panel-head">
            <h2>{tn(items.length, '{n} deck', '{n} decks')}</h2>
            <div className="row-gap small muted">
              {counts.loading > 0 && <span className="row-gap"><span className="spinner small" aria-hidden="true" />{t('Reading {n}…', { n: counts.loading })}</span>}
              {counts.done > 0 && <Tag tone="ok">{t('{n} imported', { n: counts.done })}</Tag>}
              {counts.dupes > 0 && <Tag tone="warn">{t('{n} already here', { n: counts.dupes })}</Tag>}
              {counts.skip > 0 && <Tag>{t('{n} skipped', { n: counts.skip })}</Tag>}
              {counts.error > 0 && <Tag tone="bad">{t('{n} failed', { n: counts.error })}</Tag>}
            </div>
          </div>
          <div className="import-bar">
            <label className="check-field"><input type="checkbox" checked={allOn} disabled={!selectable.length || saving} onChange={e => setItems(list => list.map(i => (i.status === 'ready' ? { ...i, selected: e.target.checked } : i)))} />{t('Select all ready')}</label>
            <label className="check-field"><input type="checkbox" checked={makePublic} disabled={saving} onChange={e => setMakePublic(e.target.checked)} />{t('Make them public')}</label>
            <span className="grow" />
            <button className="btn ghost" disabled={saving} onClick={() => { queue.current = []; setItems(list => list.filter(i => i.status === 'loading')); }}>{t('Clear')}</button>
            <button className="btn primary" disabled={!chosen.length || saving} onClick={save}>{saving ? t('Saving…') : chosen.length ? tn(chosen.length, 'Import {n} deck', 'Import {n} decks') : t('Import')}</button>
          </div>
          <ul className="import-list">{items.map(it => <ImportRow key={it.key} it={it} disabled={saving} onChange={p => patch(it.key, p)} />)}</ul>
          {counts.done > 0 && !saving && <p className="panel-foot">{t('Imported decks are in')} <Link to="/my/decks">{t('My decks')}</Link>{makePublic ? '' : t(', private until you share them')}{t('. Open one to check its printings and legality.')}</p>}
        </section>
      )}
    </div>
  );
}

function siteOf(url: string): string {
  const h = (() => { try { return new URL(/^https?:/i.test(url) ? url : 'https://' + url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  return Object.keys(SITE_LABEL).find(k => h.includes(k)) || 'link';
}

function ImportRow({ it, onChange, disabled }: { it: ImportItem; onChange: (p: Partial<ImportItem>) => void; disabled: boolean }) {
  const editable = it.status === 'ready' && !disabled;
  const where = it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer">{SITE_LABEL[it.site] || t('Link')}</a> : <span>{it.label}</span>;
  return (
    <li className={`import-row is-${it.status}`}>
      <input type="checkbox" className="import-pick" aria-label={t('Import {name}', { name: it.name || it.label })} checked={it.selected} disabled={!editable} onChange={e => onChange({ selected: e.target.checked })} />
      <div className="import-main">
        <div className="import-fields">
          {it.status === 'ready' || it.status === 'saving'
            ? <input className="import-name" value={it.name} maxLength={80} disabled={!editable} aria-label={t('Deck name')} onChange={e => onChange({ name: e.target.value })} />
            : <span className="import-name-text">{it.name || it.label}</span>}
          {(it.status === 'ready' || it.status === 'saving') && (
            <select value={it.format} disabled={!editable} aria-label={t('Format')} title={it.formatNote} onChange={e => onChange({ format: e.target.value as Format, formatNote: undefined })}>
              {FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
            </select>
          )}
        </div>
        <div className="import-meta small muted">
          {where}
          {it.main > 0 && <span>{t('{count} cards', { count: `${it.main}${it.side ? ` + ${it.side}` : ''}` })}</span>}
          {it.formatNote && it.status === 'ready' && <span>{it.formatNote}</span>}
          {it.status === 'waiting' && <span>{t('Waiting…')}</span>}
          {it.status === 'loading' && <span className="row-gap"><span className="spinner small" aria-hidden="true" />{t('Reading…')}</span>}
          {it.status === 'saving' && <span>{t('Saving…')}</span>}
          {it.status === 'done' && <><Tag tone="ok">{t('Imported')}</Tag>{it.deckId && <Link to={`/decks/${it.deckId}`}>{t('Open')}</Link>}</>}
          {it.existing && it.status === 'ready' && <><Tag tone="warn">{t('Already imported')}</Tag><Link to={`/decks/${it.existing}`}>{t('See it')}</Link></>}
          {it.missing.length > 0 && it.status === 'ready' && <span title={it.missing.join(', ')}><Tag tone="warn">{tn(it.missing.length, '{n} card not found', '{n} cards not found')}</Tag> {it.missing.slice(0, 3).join(', ')}{it.missing.length > 3 ? '…' : ''}</span>}
          {it.approx && it.status === 'ready' && <Tag tone="warn">{t('Unsupported format · approximation')}</Tag>}
          {it.status === 'skip' && <Tag>{t('Skipped')}</Tag>}
          {it.status === 'error' && <Tag tone="bad">{t('Couldn’t import')}</Tag>}
          {it.message && <span className={it.status === 'error' ? 'form-error' : ''}>{it.message}</span>}
        </div>
      </div>
    </li>
  );
}

type ProfileSite = 'archidekt' | 'mtggoldfish' | 'moxfield';
function ProfileForm({ onLoad, moxfieldOn, toFiles, initialSite, waiting }: { onLoad: (site: string, user: string) => Promise<number>; moxfieldOn: boolean; toFiles: () => void; initialSite: ProfileSite; waiting: boolean }) {
  const [site, setSite] = useState<ProfileSite>(initialSite);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const blocked = site === 'moxfield' && !moxfieldOn;
  const go = async () => {
    if (!name.trim()) { setErr(t('Enter your username on that site.')); return; }
    setBusy(true); setErr('');
    try { const n = await onLoad(site, name.trim()); toast(tn(n, 'Found {n} public deck', 'Found {n} public decks'), 'ok'); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={e => { e.preventDefault(); if (!blocked) go(); }}>
      <p className="muted">{t('Every public deck on your account in one go. Commander decks come in as cEDH; Brawl, Oathbreaker and other variants are left out.')}</p>
      <div className="field"><span>{t('Site')}</span><Segmented label={t('Site')} value={site} onChange={v => { setSite(v); setErr(''); }} options={[{ value: 'archidekt', label: 'Archidekt' }, { value: 'mtggoldfish', label: 'MTGGoldfish' }, ...(moxfieldOn ? [{ value: 'moxfield' as const, label: 'Moxfield' }] : [])]} /></div>
      {site === 'mtggoldfish' && waiting ? <GoldfishSetup waiting /> : blocked ? (
        <div className="import-note">
          <p><strong>{t('Moxfield doesn’t let other sites read decks yet.')}</strong> {t('You can still bring them over: on each Moxfield deck, use Export to download the list as a text file, then drop all the files in at once.')}</p>
          <button type="button" className="btn primary" onClick={toFiles}><Icon name="upload" />{t('Import files')}</button>
        </div>
      ) : (
        <>
          <label className="field"><span>{t('Your {site} username', { site: SITE_LABEL[site] })}</span><input value={name} onChange={e => setName(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={40} placeholder={t('e.g. havok')} /></label>
          {err && <p className="form-error">{err}</p>}
          <button className="btn primary" disabled={busy}>{busy ? t('Looking…') : t('Find my decks')}</button>
          {site === 'mtggoldfish' && <details className="import-help"><summary>{t('Private decks on MTGGoldfish?')}</summary><p className="muted small">{t('Username search finds your public decks. To bring private ones too, use this bookmark on your My Decks page.')}</p><GoldfishSetup waiting={false} /></details>}
        </>
      )}
      <p className="muted small">{t('For TappedOut and other sites, paste deck links or drop exported files instead.')}</p>
      {!moxfieldOn && <p className="muted small">{t('Moxfield doesn’t let other sites read its decks. Export each deck from Moxfield (More → Export, download the text file), then')} <button type="button" className="link-btn" onClick={toFiles}>{t('drop the files in here')}</button>.</p>}
    </form>
  );
}

function GoldfishSetup({ waiting }: { waiting: boolean }) {
  const link = useRef<HTMLAnchorElement>(null);
  const code = useMemo(() => bookmarklet(location.origin), []);
  // React won't render a javascript: link, so the bookmark's address is set directly.
  useEffect(() => { link.current?.setAttribute('href', code); }, [code]);
  if (waiting) return <div className="import-note"><Spinner label={t('Waiting for your MTGGoldfish tab…')} /><p className="muted small">{t('Keep the MTGGoldfish tab open until it says your decks were sent. Your decks will show up here to review.')}</p></div>;
  return (
    <div className="import-note goldfish-setup">
            <h3>{t('1. Add the bookmark (once)')}</h3>
      <p className="hide-touch">{t('Drag this button to your bookmarks bar:')} <a ref={link} className="btn primary bookmarklet" onClick={e => { e.preventDefault(); toast(t('Drag the button to your bookmarks bar instead of clicking it')); }}>{t('Send to the75')}</a></p>
      <p className="show-touch">{t('On a phone: copy the bookmark code, bookmark any page, then edit that bookmark, rename it “Send to the75” and paste the code as its address.')}</p>
      <p><button type="button" className="btn" onClick={async () => { await copyText(code); toast(t('Bookmark code copied'), 'ok'); }}><Icon name="copy" />{t('Copy bookmark code')}</button></p>
      <h3>{t('2. Use it on MTGGoldfish')}</h3>
      <p>{t('Sign in at')} <a href="https://www.mtggoldfish.com/decks" target="_blank" rel="noopener noreferrer">mtggoldfish.com/decks</a>{t(', then open the “Send to the75” bookmark. A bar shows its progress, and a the75 tab opens with all your decks ready to review.')}</p>
    </div>
  );
}

function LinksForm({ onLoad, moxfieldOn }: { onLoad: (text: string) => number; moxfieldOn: boolean }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const go = () => {
    const n = onLoad(text);
    if (!n) { setErr(t('Paste at least one deck link.')); return; }
    setErr(''); setText('');
  };
  return (
    <form onSubmit={e => { e.preventDefault(); go(); }}>
      <label className="field"><span>{t('Deck links, one per line')}</span>
        <textarea rows={6} value={text} onChange={e => setText(e.target.value)} spellCheck={false} placeholder={'https://archidekt.com/decks/123456\nhttps://www.mtggoldfish.com/deck/6543210\nhttps://www.youtube.com/watch?v=…'} />
      </label>
      {err && <p className="form-error">{err}</p>}
      <div className="row-gap"><button className="btn primary">{t('Read decks')}</button></div>
      <p className="muted small">{moxfieldOn ? t('Works with Archidekt, MTGGoldfish (deck or archetype pages), TappedOut, Scryfall and TCGplayer, and Moxfield decks that are public, and YouTube videos with the deck linked or listed in the description.') : t('Works with Archidekt, MTGGoldfish (deck or archetype pages), TappedOut, Scryfall and TCGplayer decks that are public, and YouTube videos with the deck linked or listed in the description.')} {moxfieldOn ? '' : t('For Moxfield, export the decks and use Files.') + ' '}{t('If a site turns the75 away, export that deck from the site and drop the file in.')}</p>
    </form>
  );
}

function FilesForm({ onFiles, onPaste }: { onFiles: (f: File[], status?: (s: string) => void) => Promise<number>; onPaste: (text: string, name: string) => Promise<void> }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState('');
  const [paste, setPaste] = useState('');
  const [pasteName, setPasteName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const take = async (list: FileList | null) => {
    const files = [...(list || [])];
    if (!files.length) return;
    setBusy(files.some(isImage) ? t('Reading screenshot…') : t('Reading files…'));
    try { await onFiles(files, setBusy); } catch (e: any) { toast(e.message, 'bad'); }
    finally { setBusy(''); if (input.current) input.current.value = ''; }
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); };
  return (
    <div>
      <div className={`drop-zone ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        {busy ? <Spinner label={busy} /> : (
          <>
            <Icon name="upload" size={28} />
            <p><strong>{t('Drop decklist files or screenshots here')}</strong>{t(', as many as you like.')}</p>
            <button type="button" className="btn primary" onClick={() => input.current?.click()}>{t('Choose files')}</button>
            <input ref={input} type="file" multiple accept={FILE_TYPES} hidden onChange={e => take(e.target.files)} />
          </>
        )}
      </div>
      <details className="import-help">
        <summary>{t('How to export from each site')}</summary>
        <ul>
          <li><strong>Moxfield:</strong> {t('on each deck, use Export and download the text (or CSV) file.')}</li>
          <li><strong>MTGGoldfish:</strong> {t('on each deck, use Download and pick the MTGO or Arena file.')}</li>
          <li><strong>MTGO:</strong> {t('drop the .dek files saved from your deck folder.')}</li>
          <li><strong>Arena:</strong> {t('Export copies a deck to your clipboard; paste it below.')}</li>
          <li><strong>{t('Screenshots:')}</strong> {t('Fireshoes-format top 8 images from')} <a href="https://x.com/fireshoes" target="_blank" rel="noopener noreferrer">@fireshoes</a> {t('on X (MTGO decklist pages) read best, with the player, event and format filled in. Screenshot his post straight from the X app, no cropping needed. Any screenshot of a text list works too. Card-picture images that show an MTGO event number get the tournament’s published list, free. Other card-picture images (MTGO stack or grid views, MTGGoldfish deck images) are read by AI: up to 10 a day, the image is sent to Anthropic (Claude) to read and never stored here. Text lists are read on your device and never uploaded.')}</li>
          <li><strong>Archidekt, Deckstats, Scryfall:</strong> {t('text and CSV exports both work. Archidekt profiles can also be imported in one go from')} <em>{t('A profile')}</em>.</li>
        </ul>
        <p className="muted small">{t('Each file becomes one deck named after the file. Text lists with set codes, like “4 Lightning Bolt (2X2) 117”, keep those exact printings.')}</p>
      </details>
      <form className="import-paste" onSubmit={async e => { e.preventDefault(); if (!paste.trim()) return; await onPaste(paste, pasteName); setPaste(''); setPasteName(''); }}>
        <label className="field"><span>{t('Or paste a list')}</span><textarea rows={5} value={paste} onChange={e => setPaste(e.target.value)} spellCheck={false} placeholder={'Deck\n4 Lightning Bolt (2X2) 117\n...\n\nSideboard\n2 Blood Moon'} /></label>
        <div className="row-gap"><input value={pasteName} onChange={e => setPasteName(e.target.value)} maxLength={80} placeholder={t('Deck name (optional)')} aria-label={t('Deck name for the pasted list')} className="grow" /><button className="btn" disabled={!paste.trim()}>{t('Add list')}</button></div>
      </form>
    </div>
  );
}
