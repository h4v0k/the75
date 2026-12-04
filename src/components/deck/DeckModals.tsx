// The deck page's popups: one card (printing, finish, quantity, board), import, export and deck settings.
import { useEffect, useMemo, useState } from 'react';
import { CardImg, Icon, Mana, Modal, RulesText, Segmented, copyText } from '../ui';
import { PrintTile } from '../../pages/Cards';
import { Link } from '../../router';
import { toast, useDb } from '../../state';
import { usePrintings } from '../../hooks';
import { cardPath, cardText, loadDb } from '../../lib/data';
import { finishOf, legality, LEGAL_LABEL, linePrice, money } from '../../lib/cards';
import { copyLimit } from '../../lib/legality';
import { EXPORT_FILE, exportList, type ExportStyle } from '../../lib/decklist';
import { Rulings } from '../Rulings';
import { fromText, type ImportEntry } from '../../lib/convert';
import { buyUrl } from '../../lib/tcgplayer';
import { RENTALS } from '../../lib/rentals';
import { BOARD_LABEL, FINISH_LABEL, FORMATS, FORMAT_LABEL, isCommander, type Board, type CardText, type DeckRow, type Finish, type Format, type Line } from '../../lib/types';
import { t, tn } from '../../lib/i18n';

export type LinePatch = { q?: number; b?: Board; p?: string; f?: Finish };

export function CardModal({ line, format, editable, isCover, onClose, onChange, onCover, rotatingDate }: {
  line: Line; format: Format; editable: boolean; isCover: boolean;
  /** Set when the card leaves Standard at the next rotation and the deck page's rotation checkbox is on. */
  rotatingDate?: string;
  onClose: () => void; onChange: (p: LinePatch) => void; onCover: () => void;
}) {
  const { db } = useDb();
  const c = line.card;
  const prints = usePrintings(c?.i);
  const [tx, setTx] = useState<CardText | undefined>();
  const [back, setBack] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { if (c) cardText(c.i).then(setTx).catch(() => {}); }, [c?.i]);
  const f = finishOf(line);
  const max = copyLimit(line, format);
  return (
    <Modal title={c?.n || line.n} onClose={onClose} wide="xl">
      <div className="card-modal">
        <div className="card-modal-art">
          <CardImg pid={line.p || c?.d} alt={line.n} size="normal" back={back} className={f !== 'n' ? 'foil-shine' : ''} />
          {line.print?.b && <button className="btn small" onClick={() => setBack(b => !b)}><Icon name="refresh" />{back ? t('Show front') : t('Show back')}</button>}
        </div>
        <div className="card-modal-info">
          {c && <div className="face-line"><span className="face-type">{c.t}</span><Mana cost={c.m} /></div>}
          {tx?.faces ? tx.faces.map((fc, i) => <div key={i} className="card-face"><b>{fc.n}</b> <Mana cost={fc.m} size={13} /><RulesText text={fc.x} /></div>) : <RulesText text={tx?.x} />}
          {c && <Rulings oid={c.i} />}
          {c && <p className="muted small">{FORMAT_LABEL[format]}: <b className={legality(c, format) === 'l' ? 'ok-text' : 'bad-text'}>{LEGAL_LABEL[legality(c, format)]}</b>{isCommander(format) ? (max === Infinity ? ' · ' + t('any number') : max > 1 ? ' · ' + t('up to {max}', { max }) : ' · ' + t('singleton')) : max !== 4 && max !== Infinity ? ' · ' + t('up to {max}', { max }) : max === Infinity ? ' · ' + t('any number') : ''}{rotatingDate && <> · <span className="rotating" title={t('Rotates out of Standard on {date}. Legal until then.', { date: rotatingDate })}><span aria-hidden="true">↻</span><span className="rot-label">{t('Rotates out {date}', { date: rotatingDate })}</span></span></>}</p>}
          {editable && (
            <div className="card-modal-edit">
              <div className="qty-row">
                <span>{t('Copies')}</span>
                <button className="btn small" onClick={() => onChange({ q: line.q - 1 })} aria-label={t('One fewer')}><Icon name="minus" /></button>
                <b className="qty-big">{line.q}</b>
                <button className="btn small" onClick={() => onChange({ q: line.q + 1 })} aria-label={t('One more')}><Icon name="plus" /></button>
                <button className="btn small danger" onClick={() => { onChange({ q: 0 }); onClose(); }}><Icon name="trash" />{t('Remove')}</button>
              </div>
              <Segmented label={t('Board')} value={line.b} onChange={b => onChange({ b })} options={((isCommander(format) ? ['cmdr', 'main', 'maybe'] : ['main', 'side', 'maybe']) as Board[]).map(b => ({ value: b, label: isCommander(format) && b === 'main' ? t('Deck') : BOARD_LABEL[b] }))} />
              {line.print && line.print.f.length > 1 && (
                <Segmented label={t('Finish')} value={f} onChange={v => onChange({ f: v })} options={(line.print.f.split('') as Finish[]).map(x => ({ value: x, label: FINISH_LABEL[x] }))} />
              )}
            </div>
          )}
          <div className="row-gap wrap-row">
            <span className="big-price">{money(linePrice(line))}<span className="muted small"> {t('each')}</span></span>
            <a className="btn primary" href={buyUrl(line.print, f, c, line.n)} target="_blank" rel="noopener noreferrer"><Icon name="cart" />{t('Buy this printing')}</a>
            {c && <Link className="btn" to={cardPath(c)}>{t('Card page')}</Link>}
            {editable && <button className="btn ghost" onClick={onCover} disabled={isCover}><Icon name="image" />{isCover ? t('Deck cover') : t('Use as deck cover')}</button>}
          </div>
        </div>
      </div>
      {c && db && (
        <section className="printings">
          <div className="section-head"><h3>{editable ? t('Pick a printing') : t('Printings')} <span className="count">{prints?.length ?? ''}</span></h3></div>
          {!prints ? <p className="muted">{t('Loading printings…')}</p> : (
            <>
              <div className="print-grid">
                {(showAll ? prints : prints.slice(0, 24)).map(p => <PrintTile key={p.id} p={p} card={c} on={p.id === line.p} sets={db.sets} onPick={() => editable ? onChange({ p: p.id }) : undefined} />)}
              </div>
              {prints.length > 24 && !showAll && <button className="btn" onClick={() => setShowAll(true)}>{t('Show all {n}', { n: prints.length })}</button>}
            </>
          )}
        </section>
      )}
    </Modal>
  );
}

export function ImportModal({ onClose, onApply, defaultMode, initialText = '', title = t('Import a list'), format }: {
  onClose: () => void; onApply: (entries: ImportEntry[], how: 'add' | 'replace', meta: { title?: string }) => void;
  defaultMode: 'add' | 'replace'; initialText?: string; title?: string; format?: Format;
}) {
  const [text, setText] = useState(initialText);
  const [how, setHow] = useState<'add' | 'replace'>(defaultMode);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  // Replacing the deck with a list that has unrecognized lines waits for a yes, so nothing is dropped silently.
  const [confirm, setConfirm] = useState<{ entries: ImportEntry[]; missing: string[]; title?: string } | null>(null);
  const go = async () => {
    setBusy(true); setMissing([]);
    try {
      const db = await loadDb();
      const r = await fromText(db, text, format);
      if (!r.entries.length) { setMissing(r.missing); toast(t('No cards found in that list'), 'bad'); return; }
      if (r.missing.length && how === 'replace') { setConfirm({ entries: r.entries, missing: r.missing, title: r.title }); return; }
      if (r.missing.length) toast(tn(r.missing.length, 'Skipped {n} card we couldn’t find', 'Skipped {n} cards we couldn’t find'), 'bad');
      onApply(r.entries, how, { title: r.title });
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  if (confirm) return (
    <Modal title={title} onClose={onClose} wide footer={<><button className="btn ghost" onClick={() => setConfirm(null)}>{t('Go back')}</button><button className="btn primary" onClick={() => onApply(confirm.entries, how, { title: confirm.title })}>{t('Apply without them')}</button></>}>
      <p className="form-error">{tn(confirm.missing.length, 'We couldn’t find {n} line. It will be left out of the deck:', 'We couldn’t find {n} lines. They will be left out of the deck:')}</p>
      <ul className="missing-list">{confirm.missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
    </Modal>
  );
  return (
    <Modal title={title} onClose={onClose} wide footer={<><button className="btn ghost" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" onClick={go} disabled={busy || !text.trim()}>{busy ? t('Reading…') : how === 'replace' ? t('Replace deck') : t('Add cards')}</button></>}>
      <textarea className="list-input" rows={16} value={text} onChange={e => setText(e.target.value)} spellCheck={false} autoFocus
        placeholder={'Deck\n4 Ragavan, Nimble Pilferer (MH2) 138\n4 Lightning Bolt\n...\n\nSideboard\n2 Blood Moon'} aria-label={t('Decklist')} />
      <p className="muted small">{t('Paste from MTG Arena, MTGO, Moxfield, MTGGoldfish or any “4 Card Name” list. “Sideboard” headings, “SB:” lines and a blank line before the sideboard all work. Set codes keep that exact printing; *F* marks foil.')}</p>
      <Segmented label={t('How to import')} value={how} onChange={setHow} options={[{ value: 'replace', label: t('Replace the deck') }, { value: 'add', label: t('Add to the deck') }]} />
      {missing.length > 0 && <p className="form-error">{t('Couldn’t find: {names}', { names: missing.join(', ') })}</p>}
    </Modal>
  );
}

export function ExportModal({ lines, name, embedId, onClose }: { lines: Line[]; name: string; embedId?: string; onClose: () => void }) {
  const [style, setStyle] = useState<ExportStyle>('arena');
  const [maybe, setMaybe] = useState(false);
  const text = useMemo(() => exportList(lines, style, { maybe, name }), [lines, style, maybe, name]);
  const download = () => {
    const blob = new Blob([text], { type: EXPORT_FILE[style].type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name.replace(/[^\w\- ]+/g, '').trim() || 'deck'}.${EXPORT_FILE[style].ext}`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const HINT: Record<ExportStyle, string> = {
    arena: t('Paste into MTG Arena with “Import” on the Decks screen. Cards not on Arena are skipped there.'),
    mtgo: t('Save as a .txt file and import it in MTGO, or paste into most deck sites.'),
    moxfield: t('With set codes, numbers and *F* for foils, for Moxfield, Archidekt and similar sites.'),
    plain: t('A simple list with a “Sideboard” heading.'),
    csv: t('A spreadsheet: count, name, set, collector number, finish, board and price.'),
    tcgplayer: t('Paste into TCGplayer’s Mass Entry to buy the deck (set codes keep your printings).'),
    cockatrice: t('A .cod file for Cockatrice: open it from the deck editor.'),
    forge: t('A .dck file for Forge: put it in Forge’s decks/constructed folder.'),
  };
  return (
    <Modal title={t('Export')} onClose={onClose} wide footer={<><button className="btn" onClick={download}><Icon name="download" />{t('Download .{ext}', { ext: EXPORT_FILE[style].ext })}</button><button className="btn primary" onClick={async () => toast((await copyText(text)) ? t('Copied') : t('Couldn’t copy'), 'ok')}><Icon name="copy" />{t('Copy')}</button></>}>
      {!lines.some(l => l.b === 'cmdr') && <div className="rental-row" role="group" aria-label={t('Copy for a rental service')}>
        <span className="label">{t('Renting on MTGO? Copy for:')}</span>
        {RENTALS.map(r => <button key={r.id} className="btn small" onClick={async () => toast((await copyText(exportList(lines, 'mtgo', { name }))) ? t('Copied for {site}. Paste it into their deck import.', { site: r.name }) : t('Couldn’t copy'), 'ok')}><Icon name="copy" />{r.name}</button>)}
      </div>}
      <label className="field"><span>{t('Format')}</span><select value={style} onChange={e => setStyle(e.target.value as ExportStyle)}>
        <option value="arena">MTG Arena</option><option value="mtgo">MTGO (.txt)</option><option value="moxfield">{t('With printings (Moxfield, Archidekt)')}</option><option value="plain">{t('Plain text')}</option>
        <option value="csv">{t('Spreadsheet (.csv)')}</option><option value="tcgplayer">TCGplayer Mass Entry</option><option value="cockatrice">Cockatrice (.cod)</option><option value="forge">Forge (.dck)</option>
      </select></label>
      <p className="muted small">{HINT[style]}</p>
      <textarea className="list-input" rows={16} readOnly value={text} aria-label={t('Exported list')} onFocus={e => e.currentTarget.select()} />
      {lines.some(l => l.b === 'maybe') && <label className="check-row"><input type="checkbox" checked={maybe} onChange={e => setMaybe(e.target.checked)} /> {t('Include “Considering” cards')}</label>}
      {embedId && <EmbedCode src={`/embed/decks/${embedId}`} href={`/decks/${embedId}`} title={`${name} on the75`} />}
    </Modal>
  );
}

export function SettingsModal({ deck, onClose, onSave }: { deck: DeckRow; onClose: () => void; onSave: (p: Partial<DeckRow>) => void }) {
  const [name, setName] = useState(deck.name);
  const [format, setFormat] = useState<Format>(deck.format);
  const [description, setDescription] = useState(deck.description);
  const [archetype, setArchetype] = useState(deck.archetype);
  const [isPublic, setPublic] = useState(deck.is_public);
  const save = () => { onSave({ name: name.trim() || 'Untitled deck', format, description, archetype: archetype.trim(), is_public: isPublic }); onClose(); };
  return (
    <Modal title={t('Deck settings')} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" onClick={save}>{t('Save')}</button></>}>
      <label className="field"><span>{t('Name')}</span><input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
      <label className="field"><span>{t('Format')}</span><select value={format} onChange={e => setFormat(e.target.value as Format)}>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select></label>
      <label className="field"><span>{t('Archetype (optional)')}</span><input value={archetype} maxLength={60} onChange={e => setArchetype(e.target.value)} placeholder={t('e.g. Boros Energy')} /></label>
      <label className="field"><span>{t('Short description')}</span><textarea rows={3} maxLength={500} value={description} onChange={e => setDescription(e.target.value)} /></label>
      <label className="check-row"><input type="checkbox" checked={isPublic} onChange={e => setPublic(e.target.checked)} /> {t('Public: anyone can find and view this deck')}</label>
    </Modal>
  );
}

/** HTML to show a the75 widget (worker/embed.js) on a blog or forum, with a plain link to the page under it. */
export function EmbedCode({ src, href, title, height = 560, note }: { src: string; href: string; title: string; height?: number; note?: string }) {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const code = `<iframe src="https://the75.gg${src}" width="100%" height="${height}" style="border:0;border-radius:8px" title="${esc(title)}" loading="lazy"></iframe>\n<p><a href="https://the75.gg${href}">${esc(title)}</a></p>`;
  return (
    <div className="embed-code">
      <h3>{t('Embed on a website')}</h3>
      <p className="muted small">{note || t('Paste this into a blog post or forum that allows HTML. It shows the list and links back here.')} {t('For light pages, add')} <code>?theme=light</code> {t('to the address.')}</p>
      <textarea className="list-input" rows={4} readOnly value={code} aria-label={t('Embed code')} onFocus={e => e.currentTarget.select()} />
      <button className="btn" onClick={async () => toast((await copyText(code)) ? t('Copied') : t('Couldn’t copy'), 'ok')}><Icon name="copy" />{t('Copy embed code')}</button>
    </div>
  );
}
