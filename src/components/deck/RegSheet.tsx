// Deck registration sheet in the layout of the DCI Magic deck registration sheet (US Letter).
// Everything we know is filled in (name and Wizards Account from Settings, deck name, cards, totals);
// event details are typed once and remembered. The printout is a real PDF (lib/dcipdf.ts) so it prints at true size.
import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import { Icon, Modal, Segmented } from '../ui';
import { Link } from '../../router';
import { pref, setPref, toast, useAuth } from '../../state';
import * as api from '../../lib/api';
import { listName } from '../../lib/decklist';
import { dciPdf, MAIN_LEFT, MAIN_RIGHT, SIDE_ROWS } from '../../lib/dcipdf';
import type { Line } from '../../lib/types';
import { t } from '../../lib/i18n';

type Sort = 'type' | 'az' | 'deck';
type Row = { q: number; name: string; land: boolean };
type Info = { first: string; last: string; wizards: string; table: string; event: string; location: string; date: string; deck: string; designer: string };

// Line counts come from the PDF so the preview and the printout always agree.

/** Today as YYYY-MM-DD in local time, the value a date input uses. */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** YYYY-MM-DD → M/D/YYYY, as written on the sheet. */
const usDate = (iso: string) => { const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${+m[2]}/${+m[3]}/${m[1]}` : iso; };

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
  if (!info.first.trim() || !info.last.trim()) warnings.push(t('Add your first and last name. Judges match the sheet to your Wizards Account.'));
  if (mainCount < 60) warnings.push(t('Your main deck has {n} cards. Constructed decks need at least 60.', { n: mainCount }));
  if (sideCount > 15) warnings.push(t('Your sideboard has {n} cards. The limit is 15.', { n: sideCount }));
  if (main.length > MAIN_LEFT + MAIN_RIGHT) warnings.push(t('Only {fit} different main-deck cards fit on the sheet. {over} won’t print.', { fit: MAIN_LEFT + MAIN_RIGHT, over: main.length - MAIN_LEFT - MAIN_RIGHT }));
  if (side.length > SIDE_ROWS) warnings.push(t('Only {n} different sideboard cards fit on the sheet.', { n: SIDE_ROWS }));

  // The page title becomes the PDF's file name when it's saved from the print dialog.
  const pdfName = ['Decklist', [info.last.trim(), info.first.trim()].filter(Boolean).join(', '), info.deck.trim()].filter(Boolean).join(' - ');

  const makePdf = () => {
    setPref('reg:event', info.event); setPref('reg:location', info.location); setPref('reg:sort', sort);
    if (nameChanged && remember) {
      api.updateMe({ reg: { first: info.first.trim(), last: info.last.trim(), wizards: info.wizards.trim() } })
        .then(setUser).catch((e: any) => toast(t('Couldn’t save your details: {error}', { error: e.message }), 'bad'));
    }
    const bytes = dciPdf({ ...info, date: usDate(info.date), dci: info.wizards }, main, side, pdfName);
    return new File([bytes], `${pdfName.replace(/[\\/:*?"<>|]+/g, '')}.pdf`, { type: 'application/pdf' });
  };
  // Opens the PDF in a new tab, where the browser's own viewer prints or saves it at full size.
  const print = () => {
    const url = URL.createObjectURL(makePdf());
    if (!window.open(url, '_blank')) location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const download = () => {
    const file = makePdf();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };

  const sheet = <Sheet info={{ ...info, date: usDate(info.date) }} main={main} side={side} mainCount={mainCount} sideCount={sideCount} />;
  return (
    <Modal title={t('Deck registration sheet')} onClose={onClose} wide="xl" footer={<>
      <button className="btn ghost" onClick={onClose}>{t('Close')}</button>
      <button className="btn" onClick={download}><Icon name="download" />{t('Download PDF')}</button>
      <button className="btn primary" onClick={print}><Icon name="list" />{t('Open PDF to print')}</button>
    </>}>
      <div className="reg-layout">
        <form className="reg-form" onSubmit={e => { e.preventDefault(); print(); }}>
          <fieldset>
            <legend>{t('You')}</legend>
            <div className="field-row">
              <label className="field"><span>{t('First name')}</span><input value={info.first} onChange={set('first')} maxLength={40} autoComplete="given-name" /></label>
              <label className="field"><span>{t('Last name')}</span><input value={info.last} onChange={set('last')} maxLength={40} autoComplete="family-name" /></label>
            </div>
            <label className="field"><span>{t('DCI # or Wizards Account email')}</span><input value={info.wizards} onChange={set('wizards')} maxLength={100} autoCapitalize="none" /></label>
            {user ? (nameChanged && <label className="check-row"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> {t('Save these to my settings for next time')}</label>)
              : <p className="muted small"><Link to="/login">{t('Sign in')}</Link> {t('to have these filled in every time.')}</p>}
            {user && !nameChanged && saved.last && <p className="muted small">{t('From your')} <Link to="/settings#registration">{t('settings')}</Link>{t('. Only you can see them.')}</p>}
          </fieldset>
          <fieldset>
            <legend>{t('Event')}</legend>
            <label className="field"><span>{t('Event')}</span><input value={info.event} onChange={set('event')} maxLength={80} placeholder={t('e.g. RCQ, Modern')} /></label>
            <label className="field"><span>{t('Location')}</span><input value={info.location} onChange={set('location')} maxLength={80} placeholder={t('Store or venue')} /></label>
            <div className="field-row">
              <label className="field"><span>{t('Date')}</span><input type="date" value={info.date} onChange={set('date')} required /></label>
              <label className="field"><span>{t('Table # (optional)')}</span><input value={info.table} onChange={set('table')} maxLength={6} inputMode="numeric" /></label>
            </div>
          </fieldset>
          <fieldset>
            <legend>{t('Deck')}</legend>
            <label className="field"><span>{t('Deck name')}</span><input value={info.deck} onChange={set('deck')} maxLength={80} /></label>
            <label className="field"><span>{t('Deck designer')}</span><input value={info.designer} onChange={set('designer')} maxLength={80} /></label>
            <Segmented label={t('Card order')} value={sort} onChange={setSort} options={[{ value: 'type', label: t('Spells, then lands') }, { value: 'az', label: t('A–Z') }, { value: 'deck', label: t('As in deck') }]} />
          </fieldset>
          {warnings.length > 0 && <ul className="reg-warn" role="status">{warnings.map(w => <li key={w}>{w}</li>)}</ul>}
          <button type="submit" hidden />
        </form>
        <div className="reg-preview" aria-label={t('Preview of the registration sheet')}>{sheet}</div>
      </div>
    </Modal>
  );
}

// Positions below are inches on the page, measured from the DCI sheet. Text sits on its line (y = the line).
const LINE = 0.25;
const at = (x: number, y: number, w?: number) => ({ left: `${x}in`, top: `${y}in`, ...(w != null ? { width: `${w}in` } : {}) });

/** A label (or filled-in value) whose baseline sits at y. */
function T({ x, y, w, size, bold, className = '', children }: { x: number; y: number; w?: number; size: number; bold?: boolean; className?: string; children: ReactNode }) {
  return <span className={`dci-t ${bold ? 'b' : ''} ${className}`} style={{ ...at(x, y, w), fontSize: `${size}pt` }}>{children}</span>;
}

/** Blank card lines: a short # line and a long name line, filled from rows. */
function CardLines({ x, y, n, rows }: { x: number; y: number; n: number; rows: Row[] }) {
  return <>{Array.from({ length: n }, (_, i) => {
    const ly = y + i * LINE, r = rows[i];
    return (
      <div key={i}>
        <i className="dci-line" style={at(x, ly, 0.61)} />
        <i className="dci-line" style={at(x + 0.76, ly, 2.63)} />
        {r && <T x={x} y={ly - 0.04} w={0.61} size={10} className="v c">{r.q}</T>}
        {r && <T x={x + 0.8} y={ly - 0.04} w={2.58} size={10} className="v">{r.name}</T>}
      </div>
    );
  })}</>;
}

/** A box on the page; children are its contents. */
function Box({ x, y, w, h, className = '', children }: { x: number; y: number; w: number; h: number; className?: string; children?: ReactNode }) {
  return <div className={`dci-box ${className}`} style={{ ...at(x, y, w), height: `${h}in` }}>{children}</div>;
}

/** A labelled cell in the header tables: right-aligned label, value after the divider. */
function Cell({ x, y, labelW, w, label, value }: { x: number; y: number; labelW: number; w: number; label: string; value: string }) {
  return (
    <Box x={x} y={y} w={w} h={0.335} className="dci-cell">
      <span className="dci-cl" style={{ width: `${labelW}in` }}>{label}</span>
      <span className="dci-cv">{value}</span>
    </Box>
  );
}

function Sheet({ info, main, side, mainCount, sideCount }: { info: Info; main: Row[]; side: Row[]; mainCount: number; sideCount: number }) {
  const left = main.slice(0, MAIN_LEFT), right = main.slice(MAIN_LEFT, MAIN_LEFT + MAIN_RIGHT);
  const dci = info.wizards.trim();
  const digits = /^\d{1,10}$/.test(dci) ? dci.split('') : null;
  return (
    <div className="dci-page">
      <T x={1.88} y={0.57} size={14.5} bold className="serif">DECK REGISTRATION SHEET</T>

      <T x={5.62} y={0.52} w={0.56} size={6.5} className="serif c">Table<br />Number</T>
      <Box x={6.18} y={0.41} w={0.76} h={0.35} className="dci-big">{info.table}</Box>
      <T x={6.97} y={0.52} w={0.68} size={6.5} className="serif r">First Letter of<br />Last Name</T>
      <Box x={7.67} y={0.41} w={0.33} h={0.35} className="dci-big">{info.last.trim().charAt(0).toUpperCase()}</Box>

      <Cell x={1.87} y={0.755} w={3.28} labelW={0.76} label="Date:" value={info.date} />
      <Cell x={1.87} y={1.09} w={3.28} labelW={0.76} label="Location:" value={info.location} />
      <Cell x={5.15} y={0.755} w={2.85} labelW={0.74} label="Event:" value={info.event} />
      <Cell x={5.15} y={1.09} w={2.85} labelW={0.74} label="Deck Name:" value={info.deck} />
      <Cell x={5.15} y={1.425} w={2.85} labelW={0.74} label="Deck Designer:" value={info.designer} />
      <T x={0.5} y={1.68} size={12.5} bold className="serif">PRINT CLEARLY USING ENGLISH CARD NAMES</T>

      {/* Left strip, read bottom to top: Last Name, First Name, DCI # with one box per digit. */}
      <Box x={0.37} y={1.94} w={0.34} h={8.73} className="dci-strip" />
      {Array.from({ length: 10 }, (_, i) => <Box key={i} x={0.37} y={1.94 + i * 0.335} w={0.34} h={0.335} className="dci-digit">{digits ? digits[9 - i] ?? '' : ''}</Box>)}
      {digits === null && dci && <div className="dci-rot dci-rot-val" style={{ ...at(0.37, 1.94, 0.34), height: '3.35in' }}>{dci}</div>}
      <div className="dci-rot" style={{ ...at(0.37, 5.29, 0.34), height: '0.4in' }}><span className="dci-rl">DCI #:</span></div>
      <Box x={0.37} y={5.69} w={0.34} h={2.49} className="dci-rot"><span className="dci-rl">First Name:</span><b>{info.first}</b></Box>
      <Box x={0.37} y={8.18} w={0.34} h={2.49} className="dci-rot"><span className="dci-rl">Last Name:</span><b>{info.last}</b></Box>

      <T x={0.86} y={2.07} size={12} bold className="serif">Main Deck:</T>
      <T x={0.86} y={2.32} size={10} bold className="serif"># in deck:</T>
      <T x={1.69} y={2.32} size={10} bold className="serif">Card Name:</T>
      <CardLines x={0.86} y={2.585} n={MAIN_LEFT} rows={left} />

      <T x={4.67} y={2.07} size={12} bold className="serif">Main Deck Continued:</T>
      <T x={4.67} y={2.32} size={10} bold className="serif"># in deck:</T>
      <T x={5.5} y={2.32} size={10} bold className="serif">Card Name:</T>
      <CardLines x={4.67} y={2.585} n={MAIN_RIGHT} rows={right} />

      <T x={4.67} y={5.615} size={12} bold className="serif">Sideboard:</T>
      <T x={4.67} y={5.85} size={10} bold className="serif"># in deck:</T>
      <T x={5.5} y={5.85} size={10} bold className="serif">Card Name:</T>
      <CardLines x={4.67} y={6.08} n={SIDE_ROWS} rows={side} />

      <T x={4.67} y={9.92} size={10} bold className="serif">Total Number of Cards in Sideboard:</T>
      <Box x={7.28} y={9.64} w={0.77} h={0.3} className="dci-big">{sideCount || ''}</Box>
      <T x={0.86} y={10.67} size={10} bold className="serif">Total Number of Cards in Main Deck:</T>
      <Box x={3.48} y={10.39} w={0.77} h={0.31} className="dci-big">{mainCount || ''}</Box>

      <Box x={4.44} y={10.03} w={3.61} h={0.67} className="dci-official">
        <table>
          <tbody>
            <tr><td className="b">FOR OFFICAL USE ONLY</td><td>Main/SB:<span className="dci-slash">/</span></td></tr>
            <tr><td>Deck Check Rd #:</td><td>Deck Check Rd #:</td></tr>
            <tr><td>Status:</td><td>Status:</td></tr>
            <tr><td>Judge:</td><td>Judge:</td></tr>
          </tbody>
        </table>
      </Box>
    </div>
  );
}
