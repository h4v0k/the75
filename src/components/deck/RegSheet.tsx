// Deck registration sheet in the layout of Wizards of the Coast's Magic decklist form.
// Everything we know is filled in (name and Wizards Account from Settings, deck name, cards, totals);
// event details are typed once and remembered. Printed with the browser's print dialog, which also saves PDFs.
import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Modal, Segmented } from '../ui';
import { Link } from '../../router';
import { pref, setPref, toast, useAuth } from '../../state';
import * as api from '../../lib/api';
import { listName } from '../../lib/decklist';
import type { Line } from '../../lib/types';

type Sort = 'type' | 'az' | 'deck';
type Row = { q: number; name: string; land: boolean };
type Info = { first: string; last: string; wizards: string; table: string; event: string; location: string; date: string; deck: string; designer: string };

const MAIN_LEFT = 32;   // rows in the "Main Deck" column
const MAIN_RIGHT = 17;  // rows in "Main Deck Continued", above the sideboard
const SIDE_ROWS = 15;

const today = () => { const d = new Date(); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };

/** One row per card name per board (two printings of Mountain become one line), sorted. */
function rows(lines: Line[], board: 'main' | 'side', sort: Sort): Row[] {
  const by = new Map<string, Row>();
  for (const l of lines) {
    if (l.b !== board) continue;
    const name = listName(l.card, l.n, 'arena');
    const r = by.get(name);
    if (r) r.q += l.q;
    else by.set(name, { q: l.q, name, land: /\bLand\b/.test(l.card?.t.split('//')[0] || '') });
  }
  const out = [...by.values()];
  const az = (a: Row, b: Row) => a.name.localeCompare(b.name);
  if (sort === 'az') out.sort(az);
  if (sort === 'type') out.sort((a, b) => Number(a.land) - Number(b.land) || az(a, b));
  return out;
}

export function RegSheetModal({ lines, deckName, designer, onClose }: { lines: Line[]; deckName: string; designer: string; onClose: () => void }) {
  const { user, setUser } = useAuth();
  const saved = user?.reg || { first: '', last: '', wizards: '' };
  const [info, setInfo] = useState<Info>({
    first: saved.first, last: saved.last, wizards: saved.wizards, table: '',
    event: pref('reg:event', ''), location: pref('reg:location', ''), date: today(),
    deck: deckName, designer,
  });
  const [sort, setSort] = useState<Sort>(pref('reg:sort', 'type') as Sort);
  const [remember, setRemember] = useState(true);
  const set = (k: keyof Info) => (e: ChangeEvent<HTMLInputElement>) => setInfo(i => ({ ...i, [k]: e.target.value }));

  const main = useMemo(() => rows(lines, 'main', sort), [lines, sort]);
  const side = useMemo(() => rows(lines, 'side', sort), [lines, sort]);
  const mainCount = main.reduce((n, r) => n + r.q, 0), sideCount = side.reduce((n, r) => n + r.q, 0);
  const nameChanged = !!user && (info.first !== saved.first || info.last !== saved.last || info.wizards !== saved.wizards);

  const warnings: string[] = [];
  if (!info.first.trim() || !info.last.trim()) warnings.push('Add your first and last name. Judges match the sheet to your Wizards Account.');
  if (mainCount < 60) warnings.push(`Your main deck has ${mainCount} cards. Constructed decks need at least 60.`);
  if (sideCount > 15) warnings.push(`Your sideboard has ${sideCount} cards. The limit is 15.`);

  const print = async () => {
    setPref('reg:event', info.event); setPref('reg:location', info.location); setPref('reg:sort', sort);
    if (nameChanged && remember) {
      try { setUser(await api.updateMe({ reg: { first: info.first.trim(), last: info.last.trim(), wizards: info.wizards.trim() } })); }
      catch (e: any) { toast(`Couldn’t save your details: ${e.message}`, 'bad'); }
    }
    // The page title becomes the PDF's file name when it's saved from the print dialog.
    const title = document.title;
    document.title = ['Decklist', [info.last, info.first].filter(Boolean).join(', '), info.deck].filter(Boolean).join(' - ');
    document.body.classList.add('reg-printing');
    const done = () => { document.body.classList.remove('reg-printing'); document.title = title; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  };
  useEffect(() => () => document.body.classList.remove('reg-printing'), []);

  const sheet = <Sheet info={info} main={main} side={side} mainCount={mainCount} sideCount={sideCount} />;
  return (
    <Modal title="Deck registration sheet" onClose={onClose} wide="xl" footer={<>
      <button className="btn ghost" onClick={onClose}>Close</button>
      <button className="btn primary" onClick={print}><Icon name="download" />Print or save PDF</button>
    </>}>
      <div className="reg-layout">
        <form className="reg-form" onSubmit={e => { e.preventDefault(); print(); }}>
          <fieldset>
            <legend>You</legend>
            <div className="field-row">
              <label className="field"><span>First name</span><input value={info.first} onChange={set('first')} maxLength={40} autoComplete="given-name" /></label>
              <label className="field"><span>Last name</span><input value={info.last} onChange={set('last')} maxLength={40} autoComplete="family-name" /></label>
            </div>
            <label className="field"><span>Wizards Account email or ID</span><input value={info.wizards} onChange={set('wizards')} maxLength={100} autoCapitalize="none" /></label>
            {user ? (nameChanged && <label className="check-row"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Save these to my settings for next time</label>)
              : <p className="muted small"><Link to="/login">Sign in</Link> to have these filled in every time.</p>}
            {user && !nameChanged && saved.last && <p className="muted small">From your <Link to="/settings#registration">settings</Link>. Only you can see them.</p>}
          </fieldset>
          <fieldset>
            <legend>Event</legend>
            <label className="field"><span>Event</span><input value={info.event} onChange={set('event')} maxLength={80} placeholder="e.g. RCQ, Modern" /></label>
            <label className="field"><span>Location</span><input value={info.location} onChange={set('location')} maxLength={80} placeholder="Store or venue" /></label>
            <div className="field-row">
              <label className="field"><span>Date</span><input value={info.date} onChange={set('date')} maxLength={20} /></label>
              <label className="field"><span>Table # (optional)</span><input value={info.table} onChange={set('table')} maxLength={6} inputMode="numeric" /></label>
            </div>
          </fieldset>
          <fieldset>
            <legend>Deck</legend>
            <label className="field"><span>Deck name</span><input value={info.deck} onChange={set('deck')} maxLength={80} /></label>
            <label className="field"><span>Deck designer</span><input value={info.designer} onChange={set('designer')} maxLength={80} /></label>
            <Segmented label="Card order" value={sort} onChange={setSort} options={[{ value: 'type', label: 'Spells, then lands' }, { value: 'az', label: 'A–Z' }, { value: 'deck', label: 'As in deck' }]} />
          </fieldset>
          {warnings.length > 0 && <ul className="reg-warn" role="status">{warnings.map(w => <li key={w}>{w}</li>)}</ul>}
          <button type="submit" hidden />
        </form>
        <div className="reg-preview" aria-label="Preview of the registration sheet">{sheet}</div>
      </div>
      {createPortal(<div className="reg-print">{sheet}</div>, document.body)}
    </Modal>
  );
}

function Lines({ rows, count }: { rows: Row[]; count: number }) {
  const n = Math.max(count, rows.length);
  return (
    <table className="rs-lines">
      <thead><tr><th className="rs-q"># in deck</th><th>Card name</th></tr></thead>
      <tbody>{Array.from({ length: n }, (_, i) => <tr key={i}><td className="rs-q">{rows[i]?.q ?? ''}</td><td>{rows[i]?.name ?? ''}</td></tr>)}</tbody>
    </table>
  );
}

function Sheet({ info, main, side, mainCount, sideCount }: { info: Info; main: Row[]; side: Row[]; mainCount: number; sideCount: number }) {
  const left = main.slice(0, MAIN_LEFT), right = main.slice(MAIN_LEFT);
  return (
    <div className="reg-sheet">
      <aside className="rs-strip">
        <div className="rs-initial"><span className="rs-label">First letter of last name</span><b>{info.last.trim().charAt(0).toUpperCase()}</b></div>
        <div className="rs-strip-fields">
          <div className="rs-sf"><span className="rs-label">Last name</span><b>{info.last}</b></div>
          <div className="rs-sf"><span className="rs-label">First name</span><b>{info.first}</b></div>
          <div className="rs-sf wide"><span className="rs-label">Wizards Account</span><b>{info.wizards}</b></div>
          <div className="rs-sf narrow"><span className="rs-label">Table #</span><b>{info.table}</b></div>
        </div>
      </aside>
      <div className="rs-body">
        <header className="rs-head">
          <div className="rs-title"><h2>Deck Registration Sheet</h2><p>Print clearly using English card names</p></div>
          <div className="rs-fields">
            <div className="rs-f"><span className="rs-label">Date</span><b>{info.date}</b></div>
            <div className="rs-f grow"><span className="rs-label">Event</span><b>{info.event}</b></div>
            <div className="rs-f grow"><span className="rs-label">Location</span><b>{info.location}</b></div>
            <div className="rs-f grow"><span className="rs-label">Deck name</span><b>{info.deck}</b></div>
            <div className="rs-f grow"><span className="rs-label">Deck designer</span><b>{info.designer}</b></div>
          </div>
        </header>
        <div className="rs-cols">
          <section className="rs-col">
            <h3>Main deck</h3>
            <Lines rows={left} count={MAIN_LEFT} />
            <div className="rs-total"><span>Total number of cards in main deck</span><b>{mainCount}</b></div>
          </section>
          <section className="rs-col">
            <h3>Main deck continued</h3>
            <Lines rows={right} count={MAIN_RIGHT} />
            <h3>Sideboard</h3>
            <Lines rows={side} count={SIDE_ROWS} />
            <div className="rs-total"><span>Total number of cards in sideboard</span><b>{sideCount}</b></div>
          </section>
        </div>
        <footer className="rs-official">
          <span className="rs-label">For official use only</span>
          <div className="rs-off-grid">
            <div><span>Deck check rd #</span><i /></div>
            <div><span>Status</span><i /></div>
            <div><span>Judge</span><i /></div>
            <div><span>Main / SB</span><i /><em>/</em><i /></div>
          </div>
        </footer>
      </div>
    </div>
  );
}
