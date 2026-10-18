// "New deck": name it, pick a format, and optionally start from something: a pasted list, a deck link (Moxfield,
// MTGGoldfish, Archidekt, TappedOut, Scryfall, TCGplayer), a YouTube video with the list in its description, or a
// screenshot. One box takes lists and links; screenshots have their own button. Then it opens in the editor.
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Icon, Modal } from './ui';
import { navigate } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { loadDb } from '../lib/data';
import { fromText } from '../lib/convert';
import { FORMATS, FORMAT_LABEL, type Format } from '../lib/types';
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

/** The box holds a single link rather than a list. */
const LINK = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:moxfield\.com|archidekt\.com|mtggoldfish\.com|tappedout\.net|scryfall\.com|(?:infinite\.)?tcgplayer\.com|youtube\.com|youtu\.be)\/\S+$/i;
const isLink = (s: string) => LINK.test(s.trim()) && !/\s/.test(s.trim());
const siteOf = (s: string) => {
  const h = s.toLowerCase();
  return h.includes('youtu') ? 'youtube' : Object.keys(SITE_LABEL).find(k => h.includes(k)) || '';
};

/** Where the list came from, kept on the deck (source link, note in the description). */
type Origin = { source: string; note: string; label?: string; url?: string };

export function NewDeckModal({ onClose, initialText = '', initialFormat }: { onClose: () => void; initialText?: string; initialFormat?: Format }) {
  const [name, setName] = useState('');
  const [format, setFormat] = useState<Format>(initialFormat || (() => { try { return (localStorage.getItem('t75:format') as Format) || 'modern'; } catch { return 'modern'; } }));
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reading, setReading] = useState('');
  const [origin, setOrigin] = useState<Origin | null>(null);
  const shotInput = useRef<HTMLInputElement>(null);

  const fill = (list: string, o: Origin | null, deckName?: string, deckFormat?: string) => {
    setText(list); setOrigin(o);
    if (deckName && !name.trim()) setName(deckName);
    const f = mapFormat(deckFormat);
    if (f && f !== 'other') setFormat(f);
  };

  // A pasted link is read right away: the box fills with the deck, and the deck remembers where it came from.
  const lastLink = useRef('');
  useEffect(() => {
    const url = text.trim();
    if (!isLink(url) || url === lastLink.current) return;
    const t = setTimeout(async () => {
      lastLink.current = url;
      const site = siteOf(url);
      setErr(''); setReading(site === 'youtube' ? 'Reading the video description…' : `Reading the deck from ${SITE_LABEL[site] || 'that site'}…`);
      try {
        const d = await api.importDeck(url);
        if (mapFormat(d.format) === 'other') { setErr('That’s a Commander deck. the75 is for 60-card formats.'); return; }
        fill(d.text, { source: d.source, note: d.description, label: SITE_LABEL[d.site] || 'the link', url: d.url }, d.name, d.format);
        toast(site === 'youtube' ? 'Found the list from that video' : `Got the deck from ${SITE_LABEL[d.site] || 'that site'}`, 'ok');
      } catch (e: any) { setErr(e.message); }
      finally { setReading(''); }
    }, 350);
    return () => clearTimeout(t);
  }, [text]);

  // A decklist screenshot (Fireshoes format, MTGO, MTGGoldfish…) fills in the list, name and format.
  const fromShot = async (file: File | undefined) => {
    if (!file) return;
    setReading('Reading screenshot…'); setErr('');
    try {
      const db = await loadDb();
      const r = await readShotDeck(db, file, format, setReading);
      if (r.kind === 'unsupported') { setErr(r.message); return; }
      fill(r.text, r.kind === 'approx' ? { source: r.source, note: r.description } : r.kind === 'ai' || r.kind === 'db' ? { source: r.source, note: r.kind === 'db' ? r.description : '' } : null, r.name, r.format);
      lastLink.current = '';
      if (r.kind === 'approx') toast(r.aiError ? `Card-picture reader: ${r.aiError} Filled in a deck approximation instead.` : 'Unsupported screenshot format: filled in a deck approximation', 'bad');
      else toast(r.warn || (r.kind === 'db' ? 'Found the published list for this MTGO event.' : r.kind === 'ai' ? 'Read from the card pictures. Check the list before creating the deck.' : 'Screenshot read. Check the list before creating the deck.'), r.warn ? 'bad' : 'ok');
    } catch (e: any) { setErr(e.message); }
    finally { setReading(''); if (shotInput.current) shotInput.current.value = ''; }
  };

  const create = async () => {
    if (isLink(text)) { setErr(reading ? 'Still reading that link…' : 'That link didn’t give a list yet. Check the link, or paste the list itself.'); return; }
    setBusy(true); setErr('');
    try {
      try { localStorage.setItem('t75:format', format); } catch {}
      let cards: api.DeckWrite['cards'] = [], title = '';
      if (text.trim()) {
        const db = await loadDb();
        const r = await fromText(db, text);
        cards = r.entries; title = r.title || '';
        if (!cards.length) { setErr('None of those cards matched. Check the list before creating the deck.'); return; }
        if (r.missing.length) toast(`Couldn’t find ${r.missing.length} card${r.missing.length === 1 ? '' : 's'}: ${r.missing.slice(0, 4).join(', ')}${r.missing.length > 4 ? '…' : ''}`, 'bad');
      }
      const d = await api.createDeck({ name: name.trim() || title || 'Untitled deck', format, cards, ...(origin ? { source: origin.source, ...(origin.note ? { description: origin.note.slice(0, 500) } : {}) } : {}) });
      onClose();
      navigate(`/decks/${d.id}?edit=1`);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const toImport = (e: MouseEvent) => { e.preventDefault(); onClose(); navigate('/import'); };
  return (
    <Modal title="New deck" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={create} disabled={busy || !!reading}>{busy ? 'Creating…' : 'Create deck'}</button></>}>
      <form onSubmit={e => { e.preventDefault(); create(); }}>
        <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="e.g. Boros Energy" /></label>
        <label className="field"><span>Format</span>
          <select value={format} onChange={e => setFormat(e.target.value as Format)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select>
        </label>
        <label className="field"><span>Start from a list or a link (optional)</span>
          <textarea rows={7} value={text} onChange={e => { setText(e.target.value); if (!e.target.value.trim()) setOrigin(null); }} spellCheck={false} autoCapitalize="off" autoCorrect="off"
            placeholder={'A deck or YouTube link, or a list:\n\n4 Lightning Bolt\n4 Ragavan, Nimble Pilferer\nSideboard\n2 Surgical Extraction'} />
        </label>
        {reading && <p className="new-deck-status" role="status"><span className="spinner small" aria-hidden="true" />{reading}</p>}
        {!reading && origin?.label && <p className="new-deck-status" role="status"><Icon name="check" size={14} />Got the list from {origin.url ? <a href={origin.url} target="_blank" rel="noopener noreferrer">{origin.label}</a> : origin.label}</p>}
        {origin?.source.startsWith('approx:') && <p className="approx-note" role="status"><strong>Unsupported screenshot format · deck approximation.</strong> {origin.note}</p>}
        {err && <p className="form-error">{err}</p>}
        <div className="new-deck-more">
          <button type="button" className="btn" disabled={!!reading} onClick={() => shotInput.current?.click()}><Icon name="upload" />From a screenshot</button>
          <a href="/import" className="btn ghost" onClick={toImport}>Import all my decks</a>
          <input ref={shotInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => fromShot(e.target.files?.[0])} />
        </div>
        <details className="new-deck-help">
          <summary>What can I paste?</summary>
          <ul>
            <li><b>Lists</b> from Arena, MTGO, Moxfield or anywhere: “4 Lightning Bolt” lines. Set codes like “(MH3) 123” keep that exact printing.</li>
            <li><b>Deck links</b> from Moxfield, MTGGoldfish (decks or archetypes), Archidekt, TappedOut, Scryfall or TCGplayer.</li>
            <li><b>YouTube videos</b> with the deck linked or listed in the description.</li>
            <li><b>Screenshots</b>: Fireshoes posts and MTGO decklist pages are read on your phone; MTGO client and MTGGoldfish card pictures are read by AI (10 a day).</li>
          </ul>
          <p className="muted small">Moving a whole collection from another site? <a href="/import" onClick={toImport}>Import all your decks at once</a>.</p>
        </details>
      </form>
    </Modal>
  );
}
