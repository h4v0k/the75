// "New deck": name it, pick a format, optionally paste a list, then open it in the editor.
import { useState } from 'react';
import { Icon, Modal } from './ui';
import { navigate } from '../router';
import { toast, useAuth } from '../state';
import * as api from '../lib/api';
import { loadDb } from '../lib/data';
import { fromText } from '../lib/convert';
import { FORMATS, FORMAT_LABEL, type Format } from '../lib/types';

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

export function NewDeckModal({ onClose, initialText = '', initialFormat }: { onClose: () => void; initialText?: string; initialFormat?: Format }) {
  const [name, setName] = useState('');
  const [format, setFormat] = useState<Format>(initialFormat || (() => { try { return (localStorage.getItem('t75:format') as Format) || 'modern'; } catch { return 'modern'; } }));
  const [text, setText] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const create = async () => {
    setBusy(true); setErr('');
    try {
      try { localStorage.setItem('t75:format', format); } catch {}
      let cards: api.DeckWrite['cards'] = [], title = '';
      if (text.trim()) {
        const db = await loadDb();
        const r = await fromText(db, text);
        cards = r.entries; title = r.title || '';
        if (r.missing.length) toast(`Couldn’t find ${r.missing.length} card${r.missing.length === 1 ? '' : 's'}: ${r.missing.slice(0, 4).join(', ')}${r.missing.length > 4 ? '…' : ''}`, 'bad');
      }
      const d = await api.createDeck({ name: name.trim() || title || 'Untitled deck', format, cards });
      onClose();
      navigate(`/decks/${d.id}?edit=1`);
    } catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="New deck" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create deck'}</button></>}>
      <form onSubmit={e => { e.preventDefault(); create(); }}>
        <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="e.g. Boros Energy" /></label>
        <label className="field"><span>Format</span>
          <select value={format} onChange={e => setFormat(e.target.value as Format)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select>
        </label>
        <label className="field"><span>Paste a list (optional)</span>
          <textarea rows={8} value={text} onChange={e => setText(e.target.value)} placeholder={'4 Lightning Bolt\n4 Ragavan, Nimble Pilferer\n...\n\nSideboard\n2 Surgical Extraction'} spellCheck={false} />
        </label>
        <p className="muted small">Arena, MTGO, Moxfield and plain lists all work. Set codes like “(MH3) 123” keep that exact printing. Moving a whole collection? <a href="/import" onClick={e => { e.preventDefault(); onClose(); navigate('/import'); }}>Import all your decks</a>.</p>
        {err && <p className="form-error">{err}</p>}
      </form>
    </Modal>
  );
}
