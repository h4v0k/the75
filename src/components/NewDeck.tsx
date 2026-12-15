// "New deck": one deck, from wherever it is. Name it, pick a format, and choose how to start: empty, a pasted
// list, a link (a deck page on another site, or a YouTube video with the list in its description), or a
// screenshot. Whatever was found shows as an editable list before the deck is made. Moving many decks at once
// is a different job, on the Bulk import page.
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Icon, Modal } from './ui';
import { navigate } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { loadDb } from '../lib/data';
import { fromText } from '../lib/convert';
import { parseList } from '../lib/decklist';
import { FORMATS, FORMAT_LABEL, isCommander, type Format } from '../lib/types';
import { readShotDeck } from '../lib/shotflow';
import { SITE_LABEL, mapFormat } from '../lib/importers';
import { t, tn } from '../lib/i18n';

export function NewDeckButton() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn primary new-deck-btn" aria-label={t('New deck')} onClick={() => (user ? setOpen(true) : navigate('/signup'))}><Icon name="plus" /><span className="hide-sm">{t('New deck')}</span></button>
      {open && <NewDeckModal onClose={() => setOpen(false)} />}
    </>
  );
}

type Mode = 'empty' | 'paste' | 'link' | 'shot';
const MODES: { value: Mode; title: string; hint: string }[] = [
  { value: 'empty', title: t('Empty deck'), hint: t('Add cards yourself in the editor.') },
  { value: 'paste', title: t('Paste a list'), hint: t('From Arena, MTGO, Moxfield or anywhere: “4 Lightning Bolt” lines.') },
  { value: 'link', title: t('From a link'), hint: t('A deck on Moxfield, MTGGoldfish, Archidekt, TappedOut, Scryfall or TCGplayer, or a YouTube video with the list in its description.') },
  { value: 'shot', title: t('From a screenshot'), hint: t('Fireshoes posts, MTGO decklist pages, the MTGO client and MTGGoldfish deck images. From Arena, use its Export button and Paste a list instead.') },
];
// Moxfield links only work once Moxfield has approved the75's user agent (see README); until then the hint
// leaves Moxfield out and a pasted Moxfield link gets the copy-and-paste way round before any request.
const LINK_HINT_NO_MOXFIELD = t('A deck on MTGGoldfish, Archidekt, TappedOut, Scryfall or TCGplayer, or a YouTube video with the list in its description.');
const MOXFIELD_STEPS = t('Moxfield doesn’t let other sites read its decks, so this one comes over by copy and paste: open it in Moxfield, choose More → Export, copy the list, and paste it below.');
/** A Moxfield deck link → its canonical deck page, or '' if it isn't one. */
const moxfieldDeck = (v: string) => { const m = v.trim().match(/^(?:https?:\/\/)?(?:www\.)?moxfield\.com\/decks\/([A-Za-z0-9_-]{4,40})/i); return m ? `https://moxfield.com/decks/${m[1]}` : ''; };

const siteOf = (s: string) => {
  const h = s.toLowerCase();
  return /youtu\.?be/.test(h) ? 'youtube' : Object.keys(SITE_LABEL).find(k => h.includes(k)) || '';
};

/** Where the list came from, kept on the deck (source link, note in the description). */
type Origin = { source: string; note: string; label: string; url?: string };

export function NewDeckModal({ onClose, initialText = '', initialFormat }: { onClose: () => void; initialText?: string; initialFormat?: Format }) {
  const [name, setName] = useState('');
  const [format, setFormat] = useState<Format>(initialFormat || (() => { try { return (localStorage.getItem('t75:format') as Format) || 'modern'; } catch { return 'modern'; } }));
  const [mode, setMode] = useState<Mode>(initialText ? 'paste' : 'empty');
  // Each way in keeps its own list, so switching never carries a list over or throws a pasted one away.
  const [texts, setTexts] = useState<Record<Mode, string>>({ empty: '', paste: initialText, link: '', shot: '' });
  const [origins, setOrigins] = useState<Record<Mode, Origin | null>>({ empty: null, paste: null, link: null, shot: null });
  const text = texts[mode], origin = origins[mode];
  const setText = (v: string, m: Mode = mode) => setTexts(t => ({ ...t, [m]: v }));
  const setOrigin = (o: Origin | null, m: Mode = mode) => setOrigins(x => ({ ...x, [m]: o }));
  // Bumped whenever the user moves on, so a read that finishes late is ignored.
  const req = useRef(0);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reading, setReading] = useState('');
  const shotInput = useRef<HTMLInputElement>(null);
  const [moxfieldOn, setMoxfieldOn] = useState(true);
  // A Moxfield deck someone tried to link while Moxfield links are off: the paste box shows how to bring it over.
  const [moxDeck, setMoxDeck] = useState('');
  const toMoxPaste = (url: string) => { req.current++; setReading(''); setErr(''); setText('', 'link'); setOrigin(null, 'link'); setMoxDeck(url); setMode('paste'); };
  useEffect(() => { api.importConfig().then(c => setMoxfieldOn(!!c.moxfield), () => {}); }, []);

  const pick = (m: Mode) => {
    if (m === mode) return;
    req.current++; setReading('');
    setMode(m); setErr('');
  };
  const fill = (m: Mode, list: string, o: Origin | null, deckName?: string, deckFormat?: string) => {
    setText(list, m); setOrigin(o, m);
    if (deckName && !name.trim()) setName(deckName);
    const f = mapFormat(deckFormat);
    if (f && f !== 'other') setFormat(f);
    else if (parseList(list).lines.some(l => l.board === 'cmdr')) setFormat('cedh'); // a list with a commander is a Commander deck
  };

  const readLink = async (value = link) => {
    const url = value.trim();
    if (!url) { setErr(t('Paste a deck or YouTube link first.')); return; }
    const site = siteOf(url);
    if (site === 'moxfield' && !moxfieldOn) { const mx = moxfieldDeck(url); if (mx) { toMoxPaste(mx); return; } }
    const my = ++req.current;
    setErr(''); setText('', 'link'); setOrigin(null, 'link');
    setReading(site === 'youtube' ? t('Reading the video description…') : t('Reading the deck from {site}…', { site: SITE_LABEL[site] || t('that site') }));
    try {
      const d = await api.importDeck(url);
      if (my !== req.current) return;
      if (mapFormat(d.format) === 'other') { setErr(t('{format} isn’t a format here. the75 hosts the 60-card formats and cEDH.', { format: d.format })); return; }
      fill('link', d.text, { source: d.source, note: d.description, label: SITE_LABEL[d.site] || t('that link'), url: /^https:\/\//.test(d.url) ? d.url : undefined }, d.name, d.format);
    // Some site messages were written for Bulk import's file drop; here the way round is pasting the export.
    } catch (e: any) { if (my === req.current) setErr(String(e.message).replace(/,?\s*and drop the file here(?: instead)?\.?/i, t(', then paste it under Paste a list.'))); }
    finally { if (my === req.current) setReading(''); }
  };

  // A decklist screenshot fills in the list, name and format (read on the phone, from tournament results, or by AI).
  const fromShot = async (file: File | undefined) => {
    if (!file) return;
    const my = ++req.current;
    setReading(t('Reading screenshot…')); setErr(''); setText('', 'shot'); setOrigin(null, 'shot');
    try {
      const db = await loadDb();
      const r = await readShotDeck(db, file, format, t => { if (my === req.current) setReading(t); });
      if (my !== req.current) return;
      if (r.kind === 'unsupported') { setErr(r.message); return; }
      const label = r.kind === 'db' ? t('the MTGO event’s published list') : r.kind === 'ai' ? t('the card pictures') : r.kind === 'approx' ? t('a deck approximation') : t('the screenshot');
      fill('shot', r.text, { source: r.kind === 'list' ? '' : r.source, note: r.kind === 'db' || r.kind === 'approx' ? r.description : '', label }, r.name, r.format);
      if (r.kind === 'approx' && r.aiError) setErr(t('Card-picture reader: {error} Showing a deck approximation instead.', { error: r.aiError }));
      else if (r.kind !== 'approx' && r.warn) setErr(r.warn);
    } catch (e: any) { if (my === req.current) setErr(e.message); }
    finally { if (my === req.current) setReading(''); if (shotInput.current) shotInput.current.value = ''; }
  };

  const create = async () => {
    if (mode === 'link' && !text.trim()) { setErr(reading ? t('Still reading that link…') : t('Read a link first, or choose another way to start.')); return; }
    if (mode === 'shot' && !text.trim()) { setErr(reading ? t('Still reading that screenshot…') : t('Choose a screenshot first, or choose another way to start.')); return; }
    setBusy(true); setErr('');
    try {
      try { localStorage.setItem('t75:format', format); } catch {}
      let cards: api.DeckWrite['cards'] = [], title = '';
      if (mode !== 'empty' && text.trim()) {
        const db = await loadDb();
        // A list with a commander is a cEDH deck: ask rather than quietly dropping the commander.
        if (!isCommander(format) && parseList(text).lines.some(l => l.board === 'cmdr')) { setErr(t('This list has a commander. Pick cEDH as the format, or remove its Commander section.')); return; }
        const r = await fromText(db, text, format);
        cards = r.entries; title = r.title || '';
        if (!cards.length) { setErr(t('None of those cards matched. Check the list before creating the deck.')); return; }
        if (r.missing.length) toast(tn(r.missing.length, 'Couldn’t find {n} card: {list}', 'Couldn’t find {n} cards: {list}', { list: r.missing.slice(0, 4).join(', ') + (r.missing.length > 4 ? '…' : '') }), 'bad');
      }
      const keep = mode !== 'empty' && origin?.source;
      const d = await api.createDeck({ name: name.trim() || title || 'Untitled deck', format, cards, ...(keep ? { source: origin!.source.slice(0, 200), ...(origin!.note ? { description: origin!.note.slice(0, 500) } : {}) } : {}) });
      onClose();
      navigate(`/decks/${d.id}?edit=1`);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  // How much was found, so a short read is obvious before the deck is made.
  const counts = (() => {
    if (!text.trim()) return null;
    const lines = parseList(text).lines;
    const n = (b: string) => lines.filter(l => l.board === b).reduce((s, l) => s + l.qty, 0);
    return { main: n('main'), side: n('side'), cmdr: n('cmdr') };
  })();
  const listBox = (
    <label className="field nd-list"><span>{t('The list')}</span>
      <textarea rows={mode === 'paste' ? 8 : 7} value={text} spellCheck={false}
        onChange={e => {
          const v = e.target.value;
          // A lone deck or YouTube link pasted as a "list": read it as the link it is.
          if (mode === 'paste' && !moxfieldOn && moxfieldDeck(v)) { setMoxDeck(moxfieldDeck(v)); return; }
          if (mode === 'paste' && /^(?:https?:\/\/)?(?:www\.|m\.)?(?:moxfield\.com|archidekt\.com|mtggoldfish\.com|tappedout\.net|scryfall\.com|(?:infinite\.)?tcgplayer\.com|youtube\.com|youtu\.be)\/\S+$/i.test(v.trim())) {
            setMode('link'); setLink(v.trim()); readLink(v.trim()); return;
          }
          setText(v);
        }} autoCapitalize="off" autoCorrect="off"
        placeholder={mode === 'paste' ? '4 Lightning Bolt\n4 Ragavan, Nimble Pilferer\n…\n\nSideboard\n2 Surgical Extraction' : ''} />
      {counts && <small className="muted">{counts.cmdr ? <>{tn(counts.cmdr, '{n} commander', '{n} commanders')} · {t('{n} in the deck', { n: counts.main })}</> : <>{t('{n} main deck', { n: counts.main })}{counts.side ? <> · {t('{n} sideboard', { n: counts.side })}</> : null}</>}</small>}
    </label>
  );

  // Progress and problems show inside the chosen option, next to what they're about.
  const notes = <>{reading && <p className="nd-status" role="status"><span className="spinner small" aria-hidden="true" />{reading}</p>}{err && <p className="form-error">{err}</p>}</>;
  const toBulk = (e: MouseEvent) => { e.preventDefault(); onClose(); navigate('/import'); };
  return (
    <Modal title={t('New deck')} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" onClick={create} disabled={busy || !!reading}>{busy ? t('Creating…') : t('Create deck')}</button></>}>
      <form onSubmit={e => { e.preventDefault(); if (mode === 'link' && !text.trim()) readLink(); else create(); }}>
        <label className="field"><span>{t('Name')}</span><input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder={t('e.g. Boros Energy')} /></label>
        <label className="field"><span>{t('Format')}</span>
          <select value={format} onChange={e => setFormat(e.target.value as Format)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select>
        </label>

        <fieldset className="nd-start">
          <legend>{t('Start with')}</legend>
          {MODES.map(m => (
            <div key={m.value} className={`nd-option ${mode === m.value ? 'on' : ''}`}>
              <label className="nd-choice">
                <input type="radio" name="nd-start" value={m.value} checked={mode === m.value} onChange={() => pick(m.value)} />
                <span><b>{m.title}</b><small>{m.value === 'link' && !moxfieldOn ? LINK_HINT_NO_MOXFIELD : m.hint}</small></span>
              </label>
              {mode === m.value && m.value === 'paste' && <div className="nd-body">
                {moxDeck && !text.trim() && <div className="import-note"><p>{MOXFIELD_STEPS}</p><a className="btn" href={moxDeck} target="_blank" rel="noopener noreferrer"><Icon name="external" />{t('Open the deck in Moxfield')}</a></div>}
                {listBox}
              </div>}
              {mode === m.value && m.value === 'link' && (
                <div className="nd-body">
                  <div className="nd-linkrow">
                    <input type="text" inputMode="url" enterKeyHint="go" value={link} aria-label={t('Deck or YouTube link')} placeholder="https://www.mtggoldfish.com/deck/…" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                      onChange={e => { req.current++; setReading(''); setLink(e.target.value); setText('', 'link'); setOrigin(null, 'link'); setErr(''); }}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); readLink(); } }}
                      onPaste={e => { const v = e.clipboardData.getData('text').trim(); if (v) { e.preventDefault(); setLink(v); readLink(v); } }} />
                    <button type="button" className="btn" disabled={!!reading} onClick={() => readLink()}>{t('Read')}</button>
                  </div>
                  {notes}
                  {text && origin && <p className="nd-found"><Icon name="check" size={14} />{origin.url ? <>{t('Found the deck on')} <a href={origin.url} target="_blank" rel="noopener noreferrer">{origin.label}</a>{t('. Check it below.')}</> : t('Found the deck on {label}. Check it below.', { label: origin.label })}</p>}
                  {text && listBox}
                </div>
              )}
              {mode === m.value && m.value === 'shot' && (
                <div className="nd-body">
                  <button type="button" className="btn" disabled={!!reading} onClick={() => shotInput.current?.click()}><Icon name="upload" />{text ? t('Choose a different screenshot') : t('Choose a screenshot')}</button>
                  <input ref={shotInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => fromShot(e.target.files?.[0])} />
                  <p className="muted small">{t('Text lists are read on your phone. Card-picture images (MTGO client, MTGGoldfish) are read by AI, 10 a day, unless the image names an MTGO event we have.')}</p>
                  {notes}
                  {text && origin && <p className="nd-found"><Icon name="check" size={14} />{t('Read from {label}. Check it below.', { label: origin.label })}</p>}
                  {origin?.source.startsWith('approx:') && <p className="approx-note" role="status"><strong>{t('Unsupported screenshot format · deck approximation.')}</strong> {origin.note}</p>}
                  {text && listBox}
                </div>
              )}
            </div>
          ))}
        </fieldset>

        {mode !== 'link' && mode !== 'shot' && notes}
        <p className="muted small nd-bulk">{t('Moving lots of decks from another site at once? Use')} <a href="/import" onClick={toBulk}>{t('Bulk import')}</a>.</p>
      </form>
    </Modal>
  );
}
