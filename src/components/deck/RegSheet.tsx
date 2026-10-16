// Deck registration sheet in the layout of the DCI Magic deck registration sheet (US Letter).
// Everything we know is filled in (name and Wizards Account from Settings, deck name, cards, totals);
// event details are typed once and remembered. Printed with the browser's print dialog, which also saves PDFs.
import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Icon, Modal, Segmented } from '../ui';
import { Link } from '../../router';
import { pref, setPref, toast, useAuth } from '../../state';
import * as api from '../../lib/api';
import { listName } from '../../lib/decklist';
import type { Line } from '../../lib/types';

type Sort = 'type' | 'az' | 'deck';
type Row = { q: number; name: string; land: boolean };
type Info = { first: string; last: string; wizards: string; table: string; event: string; location: string; date: string; deck: string; designer: string };

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** Page styles for the print tab: plain white page, the sheet at full size, no site chrome. */
const PRINT_CSS = `@page{size:letter portrait;margin:0}html,body{margin:0;padding:0;background:#fff!important;color:#000;display:block;min-height:0;color-scheme:light}
.dci-page{margin:0 auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.print-bar{display:flex;flex-direction:column;align-items:center;gap:8px;padding:16px;font:16px/1.4 system-ui,sans-serif;color:#333;text-align:center}
.print-bar button{font:700 20px system-ui,sans-serif;padding:14px 28px;border-radius:10px;border:0;background:#121318;color:#fff}
@media print{.print-bar{display:none}}`;

const MAIN_LEFT = 32;   // lines in the "Main Deck" column
const MAIN_RIGHT = 12;  // lines in "Main Deck Continued", above the sideboard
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
  if (main.length > MAIN_LEFT + MAIN_RIGHT) warnings.push(`Only ${MAIN_LEFT + MAIN_RIGHT} different main-deck cards fit on the sheet. ${main.length - MAIN_LEFT - MAIN_RIGHT} won’t print.`);
  if (side.length > SIDE_ROWS) warnings.push(`Only ${SIDE_ROWS} different sideboard cards fit on the sheet.`);

  // The page title becomes the PDF's file name when it's saved from the print dialog.
  const pdfName = ['Decklist', [info.last.trim(), info.first.trim()].filter(Boolean).join(', '), info.deck.trim()].filter(Boolean).join(' - ');
  const previewRef = useRef<HTMLDivElement>(null);

  const print = () => {
    setPref('reg:event', info.event); setPref('reg:location', info.location); setPref('reg:sort', sort);
    // The sheet prints from a tab of its own holding nothing else, so no browser can print the site around it.
    // The tab is opened inside the tap (so it isn't blocked) and prints itself once loaded.
    const w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for the75 to print the sheet', 'bad'); return; }
    const styles = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(l => `<link rel="stylesheet" href="${esc(l.href)}">`).join('');
    w.document.open();
    w.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=816"><title>${esc(pdfName)}</title>${styles}<style>${PRINT_CSS}</style></head><body><div class="print-bar"><button type="button" onclick="print()">Print or save PDF</button><span>Use Share › Print, or Save to Files, if the print screen didn’t open.</span></div>${previewRef.current?.innerHTML || ''}<script>addEventListener('load',function(){setTimeout(function(){print()},400)})</script></body></html>`);
    w.document.close();
    if (nameChanged && remember) {
      api.updateMe({ reg: { first: info.first.trim(), last: info.last.trim(), wizards: info.wizards.trim() } })
        .then(setUser).catch((e: any) => toast(`Couldn’t save your details: ${e.message}`, 'bad'));
    }
  };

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
            <label className="field"><span>DCI # or Wizards Account email</span><input value={info.wizards} onChange={set('wizards')} maxLength={100} autoCapitalize="none" /></label>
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
        <div className="reg-preview" ref={previewRef} aria-label="Preview of the registration sheet">{sheet}</div>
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
