// Type-ahead card search over the local card database: the deck editor's "add a card" box and the top bar search.
import { displayName, displayPid } from '../lib/data';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CardImg, Icon, Mana } from './ui';
import { useDb } from '../state';
import { searchCards } from '../lib/search';
import { legality } from '../lib/cards';
import { FORMAT_LABEL, type Card, type Format } from '../lib/types';
import { t } from '../lib/i18n';

export function CardPicker({ onPick, format, placeholder = t('Add a card…'), autoFocus = false, legalOnly: legalDefault = true, showLegalToggle = true, clearOnPick = true, label = t('Search cards'), compact = false }: {
  onPick: (c: Card, opts: { qty?: number; side?: boolean }) => void;
  format?: Format; placeholder?: string; autoFocus?: boolean; legalOnly?: boolean; showLegalToggle?: boolean; clearOnPick?: boolean; label?: string; compact?: boolean;
}) {
  const { db } = useDb();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [legalOnly, setLegalOnly] = useState(legalDefault);
  const box = useRef<HTMLDivElement>(null);
  // "4 bolt" adds four; "sb: 2 duress" or "2 duress sb" goes to the sideboard.
  const parsed = useMemo(() => {
    let t = q.trim(), side = false, qty: number | undefined;
    if (/^sb:\s*/i.test(t)) { side = true; t = t.replace(/^sb:\s*/i, ''); }
    if (/\s+sb$/i.test(t)) { side = true; t = t.replace(/\s+sb$/i, ''); }
    const m = t.match(/^(\d{1,2})\s*x?\s+(.+)$/i);
    if (m) { qty = +m[1]; t = m[2]; }
    return { text: t, qty, side };
  }, [q]);
  const hits = useMemo(() => {
    if (!db || parsed.text.length < 2) return [];
    const r = searchCards(db.cards, parsed.text, null, { format: legalOnly && format ? format : '', limit: 12 });
    return r.hits;
  }, [db, parsed.text, legalOnly, format]);
  useEffect(() => setActive(0), [parsed.text]);
  useEffect(() => {
    const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const pick = (c: Card) => {
    onPick(c, { qty: parsed.qty, side: parsed.side });
    if (clearOnPick) setQ('');
    setOpen(false);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(hits.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); pick(hits[active]); }
    else if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div className={`picker ${compact ? 'compact' : ''}`} ref={box}>
      <div className="add-input">
        <Icon name={compact ? 'search' : 'plus'} />
        <input value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
          placeholder={db ? placeholder : t('Loading cards…')} aria-label={label} autoFocus={autoFocus} autoComplete="off" spellCheck={false}
          role="combobox" aria-expanded={open && hits.length > 0} aria-controls="picker-list" />
        {parsed.qty && <span className="add-qty">{parsed.qty}×{parsed.side ? ' SB' : ''}</span>}
        {showLegalToggle && format && (
          <button type="button" className={`legal-toggle ${legalOnly ? 'on' : ''}`} onClick={() => setLegalOnly(v => !v)} aria-pressed={legalOnly} title={t('Only show cards legal in {format}', { format: FORMAT_LABEL[format] })}>
            {t('{format} only', { format: FORMAT_LABEL[format] })}
          </button>
        )}
      </div>
      {open && hits.length > 0 && (
        <ul className="picker-list" id="picker-list" role="listbox">
          {hits.map((c, i) => {
            const s = format ? legality(c, format) : 'l';
            return (
              <li key={c.i} role="option" aria-selected={i === active}>
                <button type="button" className={i === active ? 'on' : ''} onMouseEnter={() => setActive(i)} onClick={() => pick(c)} data-preview={displayPid(c)}>
                  <CardImg pid={displayPid(c)} alt="" size="small" className="picker-thumb" />
                  <span className="picker-name" lang={c.ja ? 'ja' : undefined}>{displayName(c)}</span>
                  <Mana cost={c.m} size={13} />
                  {/* Japanese site: the English name stays visible, since decklists and tournament lists use it. */}
                  <span className="picker-type muted">{c.ja ? c.n : c.t}</span>
                  {s !== 'l' && <span className={`tag ${s === 'r' ? 'warn' : 'bad'}`}>{s === 'b' ? t('Banned') : s === 'r' ? t('Restricted') : t('Not legal')}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
