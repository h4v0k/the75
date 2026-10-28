// Deck → Print proxies: tick the cards you need (basics start unticked), choose how many, and get a true-size PDF.
import { useMemo, useState } from 'react';
import { Icon, Modal } from '../ui';
import { toast } from '../../state';
import { jpegSize, proxyPdf } from '../../lib/proxypdf';
import { openPdf } from '../../lib/openpdf';
import { proxyFaces, textProxyPdf } from '../../lib/textproxy';
import { loadText } from '../../lib/data';
import { pref, setPref } from '../../state';
import type { Line } from '../../lib/types';
import { t, tn } from '../../lib/i18n';

type Pick = { key: string; name: string; pid: string; have: number; n: number; on: boolean; board: string; line: Line };

export function ProxyModal({ lines, deckName, onClose }: { lines: Line[]; deckName: string; onClose: () => void }) {
  const [picks, setPicks] = useState<Pick[]>(() => {
    const m = new Map<string, Pick>();
    for (const l of lines) {
      if (l.b === 'maybe') continue;
      const name = l.card?.n || l.n, pid = l.p || l.card?.d || '';
      const key = `${name}|${pid}`;
      const basic = /\bBasic\b/.test(l.card?.t || '');
      const cur = m.get(key);
      if (cur) { cur.have += l.q; cur.n += l.q; } else m.set(key, { key, name, pid, have: l.q, n: l.q, on: !basic, board: l.b === 'side' ? 'Sideboard' : l.b === 'cmdr' ? 'Commander' : 'Main', line: l });
    }
    return [...m.values()].sort((a, b) => a.board.localeCompare(b.board) || a.name.localeCompare(b.name));
  });
  const [busy, setBusy] = useState(false);
  const [style, setStyle] = useState<'text' | 'image'>(pref<'text' | 'image'>('proxy:style', 'text') === 'image' ? 'image' : 'text');
  const chosen = useMemo(() => picks.filter(p => p.on && p.n > 0), [picks]);
  const count = chosen.reduce((t, p) => t + p.n, 0);
  const set = (key: string, patch: Partial<Pick>) => setPicks(ps => ps.map(p => p.key === key ? { ...p, ...patch } : p));
  const all = (on: boolean, filter?: (p: Pick) => boolean) => setPicks(ps => ps.map(p => (!filter || filter(p)) ? { ...p, on } : p));

  const make = async () => {
    if (!count) return;
    setBusy(true);
    setPref('proxy:style', style);
    if (style === 'text') {
      try {
        const texts = await loadText();
        const cards = chosen.flatMap(p => { const c = p.line.card; const faces = c ? proxyFaces(c, texts[c.i]) : [{ name: p.name, cost: '', type: '', text: '' }]; return Array.from({ length: p.n }, () => faces); });
        openPdf(textProxyPdf(cards, `${deckName} - Proxies`), `${deckName} - Proxies.pdf`);
      } catch (e: any) { toast(e.message || t('Couldn’t make the PDF'), 'bad'); }
      finally { setBusy(false); }
      return;
    }
    try {
      const got = new Map<string, Uint8Array | null>();
      await Promise.all(chosen.map(async p => {
        if (!/^[0-9a-f-]{36}$/.test(p.pid)) { got.set(p.pid, null); return; }
        const r = await fetch(`/api/img/large/${p.pid}`).catch(() => null);
        const b = r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
        got.set(p.pid, b && jpegSize(b) ? b : null);
      }));
      const cards = chosen.flatMap(p => Array.from({ length: p.n }, () => ({ jpeg: got.get(p.pid) || null, name: p.name })));
      const missing = chosen.filter(p => !got.get(p.pid)).length;
      const pdf = proxyPdf(cards, `${deckName} - Proxies`);
      openPdf(pdf, `${deckName} - Proxies.pdf`);
      if (missing) toast(tn(missing, '{n} card image couldn’t load and prints as a name box.', '{n} card images couldn’t load and print as a name box.'), 'bad');
    } catch (e: any) { toast(e.message || t('Couldn’t make the PDF'), 'bad'); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={t('Print proxies')} onClose={onClose} wide footer={<>
      <span className="muted small">{tn(count, '{n} card', '{n} cards')} · {tn(Math.ceil(count / 9) || 0, '{n} page', '{n} pages')}</span>
      <button className="btn ghost" onClick={onClose}>{t('Close')}</button>
      <button className="btn primary" onClick={make} disabled={!count || busy}><Icon name="download" />{busy ? t('Making PDF…') : t('Open PDF to print')}</button>
    </>}>
      <div className="segmented" role="group" aria-label={t('Proxy style')}>
        <button className={style === 'text' ? 'on' : ''} onClick={() => setStyle('text')}>{t('Text only')}</button>
        <button className={style === 'image' ? 'on' : ''} onClick={() => setStyle('image')}>{t('Card images')}</button>
      </div>
      <p className="muted small">{style === 'text'
        ? t('Black and white, 85% of card size: name, mana cost, type, rules text and power/toughness, nine to a Letter page with cut marks. Sleeve it in front of any card.')
        : t('Card images at real card size, nine to a Letter page, with cut lines.')} {t('Print at 100% (“Actual size”), not “Fit to page”. For playtesting only.')}</p>
      <div className="row-gap px-tools">
        <button className="btn small" onClick={() => all(true)}>{t('All')}</button>
        <button className="btn small" onClick={() => all(false)}>{t('None')}</button>
        <button className="btn small" onClick={() => all(false, p => p.board === 'Sideboard')}>{t('No sideboard')}</button>
      </div>
      <ul className="px-list">
        {picks.map(p => (
          <li key={p.key} className={p.on ? '' : 'off'}>
            <label className="px-check"><input type="checkbox" checked={p.on} onChange={e => set(p.key, { on: e.target.checked })} /> <span>{p.name}</span> <span className="muted small">{p.board === 'Sideboard' ? t('Sideboard') : p.board === 'Commander' ? t('Commander') : t('Main')}</span></label>
            <span className="px-qty">
              <button className="mini" onClick={() => set(p.key, { n: Math.max(0, p.n - 1), on: true })} aria-label={t('Fewer {name}', { name: p.name })}>−</button>
              <b>{p.n}</b>
              <button className="mini" onClick={() => set(p.key, { n: Math.min(99, p.n + 1), on: true })} aria-label={t('More {name}', { name: p.name })}>+</button>
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
