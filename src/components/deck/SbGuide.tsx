// Deck page → Sideboard tab: per matchup, which cards come in and go out, on the play and on the draw. The owner picks
// matchups from the format's current archetypes (MetaScout) or types their own. Prints as a one-page PDF.
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../ui';
import { toast } from '../../state';
import * as ms from '../../lib/metascout';
import { sbGuidePdf } from '../../lib/sbpdf';
import { openPdf } from '../../lib/openpdf';
import { t, tn } from '../../lib/i18n';
import { FORMAT_LABEL, type DeckRow, type Line, type SbCard, type SbGuide as Guide, type SbRow } from '../../lib/types';

const emptyRow = (name: string, arch: number | null = null): SbRow => ({ name, arch, play: { in: [], out: [] }, draw: { in: [], out: [] }, same: true, note: '' });
const total = (l: SbCard[]) => l.reduce((t, c) => t + c.q, 0);

/** Cards in a board, by name, with how many copies the deck has. */
function pool(lines: Line[], board: 'main' | 'side') {
  const m = new Map<string, number>();
  for (const l of lines) if (l.b === board) { const n = l.card?.n || l.n; m.set(n, (m.get(n) || 0) + l.q); }
  return [...m].sort((a, b) => a[0].localeCompare(b[0]));
}

function CardList({ value, options, sign, onChange, label }: { value: SbCard[]; options: [string, number][]; sign: '+' | '−'; onChange: (v: SbCard[]) => void; label: string }) {
  const left = options.filter(([n]) => !value.some(c => c.n === n));
  const set = (n: string, q: number) => onChange(q <= 0 ? value.filter(c => c.n !== n) : value.map(c => c.n === n ? { ...c, q } : c));
  return (
    <div className="sbg-list">
      {value.map(c => {
        const max = options.find(([n]) => n === c.n)?.[1] ?? 4;
        return (
          <span key={c.n} className="sbg-chip">
            <button className="mini" aria-label={t('One fewer {name}', { name: c.n })} onClick={() => set(c.n, c.q - 1)}>−</button>
            <b>{sign}{c.q}</b> {c.n}
            <button className="mini" aria-label={t('One more {name}', { name: c.n })} onClick={() => set(c.n, Math.min(max, c.q + 1))} disabled={c.q >= max}>+</button>
          </span>
        );
      })}
      {left.length > 0 && (
        <select aria-label={label} value="" onChange={e => { const n = e.target.value; if (n) onChange([...value, { n, q: 1 }]); }}>
          <option value="">{label}…</option>
          {left.map(([n, q]) => <option key={n} value={n}>{n} ({q})</option>)}
        </select>
      )}
      {!options.length && <span className="muted small">{sign === '+' ? t('No sideboard yet') : t('No main deck yet')}</span>}
    </div>
  );
}

function SideCell({ side }: { side: { in: SbCard[]; out: SbCard[] } }) {
  if (!side.in.length && !side.out.length) return <span className="muted small">{t('No changes')}</span>;
  return (
    <div className="sbg-cell">
      <ul className="sbg-in">{side.in.map(c => <li key={c.n}><b>+{c.q}</b> {c.n}</li>)}</ul>
      <ul className="sbg-out">{side.out.map(c => <li key={c.n}><b>−{c.q}</b> {c.n}</li>)}</ul>
    </div>
  );
}

export function SbGuidePanel({ row, lines, editable, player, onSave }: { row: DeckRow; lines: Line[]; editable: boolean; player?: string; onSave: (g: Guide | null) => void }) {
  const guide = row.sbguide || null;
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<Guide>(guide || { rows: [] });
  const [archs, setArchs] = useState<ms.ArchShare[] | null>(null);
  const [custom, setCustom] = useState('');
  const main = useMemo(() => pool(lines, 'main'), [lines]);
  const side = useMemo(() => pool(lines, 'side'), [lines]);

  useEffect(() => {
    if (!edit || archs || !ms.META_FORMATS.includes(row.format)) return;
    ms.meta(row.format).then(m => setArchs((m?.data.windows['30']?.all.archetypes || []).filter(a => a.name).slice(0, 24))).catch(() => setArchs([]));
  }, [edit, row.format, archs]);

  const startEdit = () => { setDraft(guide ? JSON.parse(JSON.stringify(guide)) : { rows: [] }); setEdit(true); };
  const save = () => { const rows = draft.rows.filter(r => r.name.trim()); onSave(rows.length || draft.note ? { ...draft, rows } : null); setEdit(false); };
  const upd = (i: number, r: Partial<SbRow>) => setDraft(d => ({ ...d, rows: d.rows.map((x, j) => j === i ? { ...x, ...r } : x) }));
  const has = (name: string) => draft.rows.some(r => r.name.toLowerCase() === name.toLowerCase());
  const toggleArch = (a: ms.ArchShare) => setDraft(d => has(a.name) ? { ...d, rows: d.rows.filter(r => r.name.toLowerCase() !== a.name.toLowerCase()) } : { ...d, rows: [...d.rows, emptyRow(a.name, a.id)] });
  const addCustom = () => { const n = custom.trim(); if (n && !has(n)) setDraft(d => ({ ...d, rows: [...d.rows, emptyRow(n)] })); setCustom(''); };
  const move = (i: number, by: number) => setDraft(d => { const rows = d.rows.slice(); const j = i + by; if (j < 0 || j >= rows.length) return d; [rows[i], rows[j]] = [rows[j], rows[i]]; return { ...d, rows }; });

  const print = () => {
    if (!guide?.rows.length) return;
    const { pdf, size, dropped } = sbGuidePdf(guide, { deck: row.name, format: FORMAT_LABEL[row.format], player });
    if (dropped) toast(tn(dropped, '{n} matchup didn\'t fit on one page and was left off. Cut a few to print them all.', '{n} matchups didn\'t fit on one page and were left off. Cut a few to print them all.'), 'bad');
    else if (size < 7) toast(t('Lots of matchups: the printout uses small text to fit one page.'), 'ok');
    openPdf(pdf, `${row.name} - Sideboard guide.pdf`);
  };

  if (edit) return (
    <div className="sbg sbg-edit">
      <section>
        <h3>{t('Matchups')}</h3>
        {archs === null && ms.META_FORMATS.includes(row.format) && <p className="muted small">{t('Loading this format\'s archetypes…')}</p>}
        {archs && archs.length > 0 && (
          <div className="sbg-archs" role="group" aria-label={t('Archetypes')}>
            {archs.map(a => (
              <label key={a.id ?? a.name} className={`sbg-arch ${has(a.name) ? 'on' : ''}`}>
                <input type="checkbox" checked={has(a.name)} onChange={() => toggleArch(a)} /> {a.name} <span className="muted small">{(a.share * 100).toFixed(1)}%</span>
              </label>
            ))}
          </div>
        )}
        <form className="sbg-custom" onSubmit={e => { e.preventDefault(); addCustom(); }}>
          <input value={custom} onChange={e => setCustom(e.target.value)} maxLength={60} placeholder={t('Another matchup (e.g. Mono-Red, or any deck)')} aria-label={t('Custom matchup')} />
          <button className="btn" type="submit" disabled={!custom.trim()}><Icon name="plus" />{t('Add')}</button>
        </form>
        <label className="field compact"><span>{t('Note at the top (optional)')}</span>
          <input value={draft.note || ''} maxLength={300} onChange={e => setDraft(d => ({ ...d, note: e.target.value }))} placeholder={t('e.g. Keep Thoughtseize in against combo')} />
        </label>
      </section>
      {draft.rows.map((r, i) => {
        const pIn = total(r.play.in), pOut = total(r.play.out), dIn = total(r.draw.in), dOut = total(r.draw.out);
        return (
          <section key={i} className="sbg-row-edit">
            <div className="sbg-row-head">
              <input className="sbg-name" value={r.name} maxLength={60} onChange={e => upd(i, { name: e.target.value })} aria-label={t('Matchup name')} />
              <button className="btn small ghost" onClick={() => move(i, -1)} disabled={!i} aria-label={t('Move up')}>↑</button>
              <button className="btn small ghost" onClick={() => move(i, 1)} disabled={i === draft.rows.length - 1} aria-label={t('Move down')}>↓</button>
              <button className="btn small ghost" onClick={() => setDraft(d => ({ ...d, rows: d.rows.filter((_, j) => j !== i) }))} aria-label={t('Remove {name}', { name: r.name })}><Icon name="trash" size={14} /></button>
            </div>
            <input className="sbg-note" value={r.note} maxLength={200} onChange={e => upd(i, { note: e.target.value })} placeholder={t('Short note (optional)')} aria-label={t('Note')} />
            <div className="sbg-sides">
              <div>
                <h4>{t('On the play')} {pIn !== pOut && <span className="bad-text small">{t('in {a}, out {b}', { a: pIn, b: pOut })}</span>}</h4>
                <CardList label={t('Bring in')} sign="+" value={r.play.in} options={side} onChange={v => upd(i, { play: { ...r.play, in: v } })} />
                <CardList label={t('Take out')} sign="−" value={r.play.out} options={main} onChange={v => upd(i, { play: { ...r.play, out: v } })} />
              </div>
              <div>
                <h4>{t('On the draw')} {!r.same && dIn !== dOut && <span className="bad-text small">{t('in {a}, out {b}', { a: dIn, b: dOut })}</span>}</h4>
                <label className="mana-check"><input type="checkbox" checked={r.same} onChange={e => upd(i, { same: e.target.checked, draw: e.target.checked ? r.draw : JSON.parse(JSON.stringify(r.play)) })} /> {t('Same as on the play')}</label>
                {!r.same && <>
                  <CardList label={t('Bring in')} sign="+" value={r.draw.in} options={side} onChange={v => upd(i, { draw: { ...r.draw, in: v } })} />
                  <CardList label={t('Take out')} sign="−" value={r.draw.out} options={main} onChange={v => upd(i, { draw: { ...r.draw, out: v } })} />
                </>}
              </div>
            </div>
          </section>
        );
      })}
      <div className="sbg-actions">
        <button className="btn ghost" onClick={() => setEdit(false)}>{t('Cancel')}</button>
        <button className="btn primary" onClick={save}><Icon name="check" />{t('Save guide')}</button>
      </div>
    </div>
  );

  return (
    <div className="sbg">
      {guide?.rows.length ? (
        <>
          <div className="sbg-toolbar">
            {guide.note && <p className="sbg-topnote">{guide.note}</p>}
            <button className="btn" onClick={print}><Icon name="download" />{t('Print (one page)')}</button>
            {editable && <button className="btn" onClick={startEdit}><Icon name="edit" />{t('Edit guide')}</button>}
          </div>
          <div className="mana-table-wrap">
            <table className="sbg-table">
              <thead><tr><th>{t('Matchup')}</th><th>{t('On the play')}</th><th>{t('On the draw')}</th></tr></thead>
              <tbody>
                {guide.rows.map((r, i) => (
                  <tr key={i}>
                    <td><b>{r.name}</b>{r.note && <span className="muted small sbg-rownote">{r.note}</span>}</td>
                    <td><SideCell side={r.play} /></td>
                    <td>{r.same ? <span className="muted small">{t('Same as on the play')}</span> : <SideCell side={r.draw} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="sbg-empty">
          <p className="muted">{editable ? t('No sideboard guide yet. Pick the matchups you expect and what comes in and out, on the play and on the draw.') : t('No sideboard guide for this deck.')}</p>
          {editable && <button className="btn primary" onClick={startEdit}><Icon name="plus" />{t('Make a sideboard guide')}</button>}
        </div>
      )}
    </div>
  );
}
