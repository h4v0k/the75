// Deck → Print proxies: tick the cards you need (basics start unticked), choose how many, and get a true-size PDF.
import { useMemo, useState } from 'react';
import { Icon, Modal } from '../ui';
import { toast } from '../../state';
import { proxyPdf } from '../../lib/proxypdf';
import type { Line } from '../../lib/types';

type Pick = { key: string; name: string; pid: string; have: number; n: number; on: boolean; board: string };

export function ProxyModal({ lines, deckName, onClose }: { lines: Line[]; deckName: string; onClose: () => void }) {
  const [picks, setPicks] = useState<Pick[]>(() => {
    const m = new Map<string, Pick>();
    for (const l of lines) {
      if (l.b === 'maybe') continue;
      const name = l.card?.n || l.n, pid = l.p || l.card?.d || '';
      const key = `${name}|${pid}`;
      const basic = /\bBasic\b/.test(l.card?.t || '');
      const cur = m.get(key);
      if (cur) { cur.have += l.q; cur.n += l.q; } else m.set(key, { key, name, pid, have: l.q, n: l.q, on: !basic, board: l.b === 'side' ? 'Sideboard' : 'Main' });
    }
    return [...m.values()].sort((a, b) => a.board.localeCompare(b.board) || a.name.localeCompare(b.name));
  });
  const [busy, setBusy] = useState(false);
  const chosen = useMemo(() => picks.filter(p => p.on && p.n > 0), [picks]);
  const count = chosen.reduce((t, p) => t + p.n, 0);
  const set = (key: string, patch: Partial<Pick>) => setPicks(ps => ps.map(p => p.key === key ? { ...p, ...patch } : p));
  const all = (on: boolean, filter?: (p: Pick) => boolean) => setPicks(ps => ps.map(p => (!filter || filter(p)) ? { ...p, on } : p));

  const make = async () => {
    if (!count) return;
    setBusy(true);
    try {
      const got = new Map<string, Uint8Array | null>();
      await Promise.all(chosen.map(async p => {
        if (!/^[0-9a-f-]{36}$/.test(p.pid)) { got.set(p.pid, null); return; }
        const r = await fetch(`/api/img/large/${p.pid}`).catch(() => null);
        got.set(p.pid, r?.ok ? new Uint8Array(await r.arrayBuffer()) : null);
      }));
      const cards = chosen.flatMap(p => Array.from({ length: p.n }, () => ({ jpeg: got.get(p.pid) || null, name: p.name })));
      const missing = chosen.filter(p => !got.get(p.pid)).length;
      const pdf = proxyPdf(cards, `${deckName} - Proxies`);
      const url = URL.createObjectURL(new File([pdf], `${deckName} - Proxies.pdf`, { type: 'application/pdf' }));
      if (!window.open(url, '_blank')) location.assign(url);
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
      if (missing) toast(`${missing} card image${missing === 1 ? '' : 's'} couldn’t load and print as a name box.`, 'bad');
    } catch (e: any) { toast(e.message || 'Couldn’t make the PDF', 'bad'); }
    finally { setBusy(false); }
  };

  return (
    <Modal title="Print proxies" onClose={onClose} wide footer={<>
      <span className="muted small">{count} card{count === 1 ? '' : 's'} · {Math.ceil(count / 9) || 0} page{Math.ceil(count / 9) === 1 ? '' : 's'}</span>
      <button className="btn ghost" onClick={onClose}>Close</button>
      <button className="btn primary" onClick={make} disabled={!count || busy}><Icon name="download" />{busy ? 'Making PDF…' : 'Open PDF to print'}</button>
    </>}>
      <p className="muted small">Real card size, nine to a Letter page, with cut lines. Print at 100% (“Actual size”), not “Fit to page”. For playtesting only.</p>
      <div className="row-gap px-tools">
        <button className="btn small" onClick={() => all(true)}>All</button>
        <button className="btn small" onClick={() => all(false)}>None</button>
        <button className="btn small" onClick={() => all(false, p => p.board === 'Sideboard')}>No sideboard</button>
      </div>
      <ul className="px-list">
        {picks.map(p => (
          <li key={p.key} className={p.on ? '' : 'off'}>
            <label className="px-check"><input type="checkbox" checked={p.on} onChange={e => set(p.key, { on: e.target.checked })} /> <span>{p.name}</span> <span className="muted small">{p.board}</span></label>
            <span className="px-qty">
              <button className="mini" onClick={() => set(p.key, { n: Math.max(0, p.n - 1), on: true })} aria-label={`Fewer ${p.name}`}>−</button>
              <b>{p.n}</b>
              <button className="mini" onClick={() => set(p.key, { n: Math.min(99, p.n + 1), on: true })} aria-label={`More ${p.name}`}>+</button>
            </span>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
