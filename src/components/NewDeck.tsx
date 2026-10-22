// "New deck": one deck, from wherever it is. Name it, pick a format, and choose how to start: empty, a pasted
// list, a link (a deck page on another site, or a YouTube video with the list in its description), or a
// screenshot. Whatever was found shows as an editable list before the deck is made. Moving many decks at once
// is a different job, on the Bulk import page.
import { useRef, useState, type MouseEvent } from 'react';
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

export function NewDeckButton() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn primary new-deck-btn" aria-label="New deck" onClick={() => (user ? setOpen(true) : navigate('/signup'))}><Icon name="plus" /><span className="hide-sm">New deck</span></button>
      {open && <NewDeckModal onClose={() => setOpen(false)} />}
    </>
  );
}

type Mode = 'empty' | 'paste' | 'link' | 'shot';
const MODES: { value: Mode; title: string; hint: string }[] = [
  { value: 'empty', title: 'Empty deck', hint: 'Add cards yourself in the editor.' },
  { value: 'paste', title: 'Paste a list', hint: 'From Arena, MTGO, Moxfield or anywhere: “4 Lightning Bolt” lines.' },
  { value: 'link', title: 'From a link', hint: 'A deck on Moxfield, MTGGoldfish, Archidekt, TappedOut, Scryfall or TCGplayer, or a YouTube video with the list in its description.' },
  { value: 'shot', title: 'From a screenshot', hint: 'Fireshoes posts, MTGO decklist pages, the MTGO client and MTGGoldfish deck images.' },
];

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
    if (!url) { setErr('Paste a deck or YouTube link first.'); return; }
    const site = siteOf(url);
    const my = ++req.current;
    setErr(''); setText('', 'link'); setOrigin(null, 'link');
    setReading(site === 'youtube' ? 'Reading the video description…' : `Reading the deck from ${SITE_LABEL[site] || 'that site'}…`);
    try {
      const d = await api.importDeck(url);
      if (my !== req.current) return;
      if (mapFormat(d.format) === 'other') { setErr(`${d.format} isn’t a format here. the75 hosts the 60-card formats and cEDH.`); return; }
      fill('link', d.text, { source: d.source, note: d.description, label: SITE_LABEL[d.site] || 'that link', url: /^https:\/\//.test(d.url) ? d.url : undefined }, d.name, d.format);
    // Some site messages were written for Bulk import's file drop; here the way round is pasting the export.
    } catch (e: any) { if (my === req.current) setErr(String(e.message).replace(/,?\s*and drop the file here(?: instead)?\.?/i, ', then paste it under Paste a list.')); }
    finally { if (my === req.current) setReading(''); }
  };

  // A decklist screenshot fills in the list, name and format (read on the phone, from tournament results, or by AI).
  const fromShot = async (file: File | undefined) => {
    if (!file) return;
    const my = ++req.current;
    setReading('Reading screenshot…'); setErr(''); setText('', 'shot'); setOrigin(null, 'shot');
    try {
      const db = await loadDb();
      const r = await readShotDeck(db, file, format, t => { if (my === req.current) setReading(t); });
      if (my !== req.current) return;
      if (r.kind === 'unsupported') { setErr(r.message); return; }
      const label = r.kind === 'db' ? 'the MTGO event’s published list' : r.kind === 'ai' ? 'the card pictures' : r.kind === 'approx' ? 'a deck approximation' : 'the screenshot';
      fill('shot', r.text, { source: r.kind === 'list' ? '' : r.source, note: r.kind === 'db' || r.kind === 'approx' ? r.description : '', label }, r.name, r.format);
      if (r.kind === 'approx' && r.aiError) setErr(`Card-picture reader: ${r.aiError} Showing a deck approximation instead.`);
      else if (r.kind !== 'approx' && r.warn) setErr(r.warn);
    } catch (e: any) { if (my === req.current) setErr(e.message); }
    finally { if (my === req.current) setReading(''); if (shotInput.current) shotInput.current.value = ''; }
  };

  const create = async () => {
    if (mode === 'link' && !text.trim()) { setErr(reading ? 'Still reading that link…' : 'Read a link first, or choose another way to start.'); return; }
    if (mode === 'shot' && !text.trim()) { setErr(reading ? 'Still reading that screenshot…' : 'Choose a screenshot first, or choose another way to start.'); return; }
    setBusy(true); setErr('');
    try {
      try { localStorage.setItem('t75:format', format); } catch {}
      let cards: api.DeckWrite['cards'] = [], title = '';
      if (mode !== 'empty' && text.trim()) {
        const db = await loadDb();
        // A list with a commander is a cEDH deck: ask rather than quietly dropping the commander.
        if (!isCommander(format) && parseList(text).lines.some(l => l.board === 'cmdr')) { setErr('This list has a commander. Pick cEDH as the format, or remove its Commander section.'); return; }
        const r = await fromText(db, text, format);
        cards = r.entries; title = r.title || '';
        if (!cards.length) { setErr('None of those cards matched. Check the list before creating the deck.'); return; }
        if (r.missing.length) toast(`Couldn’t find ${r.missing.length} card${r.missing.length === 1 ? '' : 's'}: ${r.missing.slice(0, 4).join(', ')}${r.missing.length > 4 ? '…' : ''}`, 'bad');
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
    <label className="field nd-list"><span>The list</span>
      <textarea rows={mode === 'paste' ? 8 : 7} value={text} spellCheck={false}
        onChange={e => {
          const v = e.target.value;
          // A lone deck or YouTube link pasted as a "list": read it as the link it is.
          if (mode === 'paste' && /^(?:https?:\/\/)?(?:www\.|m\.)?(?:moxfield\.com|archidekt\.com|mtggoldfish\.com|tappedout\.net|scryfall\.com|(?:infinite\.)?tcgplayer\.com|youtube\.com|youtu\.be)\/\S+$/i.test(v.trim())) {
            setMode('link'); setLink(v.trim()); readLink(v.trim()); return;
          }
          setText(v);
        }} autoCapitalize="off" autoCorrect="off"
        placeholder={mode === 'paste' ? '4 Lightning Bolt\n4 Ragavan, Nimble Pilferer\n…\n\nSideboard\n2 Surgical Extraction' : ''} />
      {counts && <small className="muted">{counts.cmdr ? `${counts.cmdr} commander${counts.cmdr > 1 ? 's' : ''} · ${counts.main} in the deck` : <>{counts.main} main deck{counts.side ? ` · ${counts.side} sideboard` : ''}</>}</small>}
    </label>
  );

  // Progress and problems show inside the chosen option, next to what they're about.
  const notes = <>{reading && <p className="nd-status" role="status"><span className="spinner small" aria-hidden="true" />{reading}</p>}{err && <p className="form-error">{err}</p>}</>;
  const toBulk = (e: MouseEvent) => { e.preventDefault(); onClose(); navigate('/import'); };
  return (
    <Modal title="New deck" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={create} disabled={busy || !!reading}>{busy ? 'Creating…' : 'Create deck'}</button></>}>
      <form onSubmit={e => { e.preventDefault(); if (mode === 'link' && !text.trim()) readLink(); else create(); }}>
        <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="e.g. Boros Energy" /></label>
        <label className="field"><span>Format</span>
          <select value={format} onChange={e => setFormat(e.target.value as Format)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select>
        </label>

        <fieldset className="nd-start">
          <legend>Start with</legend>
          {MODES.map(m => (
            <div key={m.value} className={`nd-option ${mode === m.value ? 'on' : ''}`}>
              <label className="nd-choice">
                <input type="radio" name="nd-start" value={m.value} checked={mode === m.value} onChange={() => pick(m.value)} />
                <span><b>{m.title}</b><small>{m.hint}</small></span>
              </label>
              {mode === m.value && m.value === 'paste' && <div className="nd-body">{listBox}</div>}
              {mode === m.value && m.value === 'link' && (
                <div className="nd-body">
                  <div className="nd-linkrow">
                    <input type="text" inputMode="url" enterKeyHint="go" value={link} aria-label="Deck or YouTube link" placeholder="https://www.mtggoldfish.com/deck/…" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                      onChange={e => { req.current++; setReading(''); setLink(e.target.value); setText('', 'link'); setOrigin(null, 'link'); setErr(''); }}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); readLink(); } }}
                      onPaste={e => { const v = e.clipboardData.getData('text').trim(); if (v) { e.preventDefault(); setLink(v); readLink(v); } }} />
                    <button type="button" className="btn" disabled={!!reading} onClick={() => readLink()}>Read</button>
                  </div>
                  {notes}
                  {text && origin && <p className="nd-found"><Icon name="check" size={14} />Found the deck on {origin.url ? <a href={origin.url} target="_blank" rel="noopener noreferrer">{origin.label}</a> : origin.label}. Check it below.</p>}
                  {text && listBox}
                </div>
              )}
              {mode === m.value && m.value === 'shot' && (
                <div className="nd-body">
                  <button type="button" className="btn" disabled={!!reading} onClick={() => shotInput.current?.click()}><Icon name="upload" />{text ? 'Choose a different screenshot' : 'Choose a screenshot'}</button>
                  <input ref={shotInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => fromShot(e.target.files?.[0])} />
                  <p className="muted small">Text lists are read on your phone. Card-picture images (MTGO client, MTGGoldfish) are read by AI, 10 a day, unless the image names an MTGO event we have.</p>
                  {notes}
                  {text && origin && <p className="nd-found"><Icon name="check" size={14} />Read from {origin.label}. Check it below.</p>}
                  {origin?.source.startsWith('approx:') && <p className="approx-note" role="status"><strong>Unsupported screenshot format · deck approximation.</strong> {origin.note}</p>}
                  {text && listBox}
                </div>
              )}
            </div>
          ))}
        </fieldset>

        {mode !== 'link' && mode !== 'shot' && notes}
        <p className="muted small nd-bulk">Moving lots of decks from another site at once? Use <a href="/import" onClick={toBulk}>Bulk import</a>.</p>
      </form>
    </Modal>
  );
}
