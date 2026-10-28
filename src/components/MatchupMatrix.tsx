// The matchup matrix as a table (src/lib/matrix.ts): rows are the deck that won or lost, columns its opponents.
// Colours come from the theme's CSS variables, so it follows light/dark; on a phone it scrolls sideways with the deck
// names pinned. The Image button draws the same matrix as a PNG (src/lib/matriximage.ts) in the current theme.
import { useState, type CSSProperties } from 'react';
import { Link } from '../router';
import { toast } from '../state';
import { Icon } from './ui';
import { ColorPips } from './DeckTile';
import { MIN_N, lean, pctText, sourceLine, type Matrix, type MxCell } from '../lib/matrix';
import { renderMatrix } from '../lib/matriximage';

const enc = encodeURIComponent;
const shortDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function Cell({ c, overall }: { c: MxCell | null; overall?: boolean }) {
  const td = overall ? 'mx-overall' : undefined;
  if (!c) return <td className={td}><div className="mx-c mirror" aria-label="Mirror match, left out" /></td>;
  if (!c.n) return <td className={td}><div className="mx-c none">–</div></td>;
  const thin = c.n < MIN_N, s = lean(c.p);
  const k = Math.abs(s) <= 0.04 ? 0 : 0.14 + 0.86 * Math.abs(s);
  const cls = thin ? 'thin' : `${s > 0 ? 'up' : 'dn'}${k > 0.5 ? ' strong' : ''}`;
  const title = `${c.w}–${c.l}${c.d ? `–${c.d}` : ''} in ${c.n + c.d} matches`;
  return <td className={td}><div className={`mx-c ${cls}`} style={{ '--k': `${Math.round(k * 100)}%` } as CSSProperties} title={title}><b>{pctText(c.p)}</b><small>{c.n.toLocaleString()}</small></div></td>;
}

export function MatchupMatrix({ m, title, subtitle, fileName, intro }: { m: Matrix; title: string; subtitle: string; fileName: string; intro: string }) {
  const where = m.events.length === 1 ? 'this event' : 'these events';
  return (
    <section className="panel mx-panel" id="matchups">
      <div className="panel-head"><h2>Matchups</h2><MatrixImage m={m} title={title} subtitle={subtitle} fileName={fileName} /></div>
      <p className="muted small">{intro}</p>
      <div className="mx-legend small">
        <span><i className="mx-sw up" />Row deck won more</span>
        <span><i className="mx-sw dn" />Row deck lost more</span>
        <span><i className="mx-sw thin" />Under {MIN_N} matches</span>
        <span className="mx-sample"><span className="mx-c"><b>54%</b><small>120</small></span><span>win %<br />matches played</span></span>
      </div>
      <div className="mx-scroll">
        <table className="mx">
          <thead><tr>
            <th className="mx-corner" scope="col"><span className="sr-only">Deck</span></th>
            <th className="mx-h overall" scope="col"><span>Overall</span></th>
            {m.decks.map(d => <th key={d.id ?? 'other'} className={`mx-h${d.other ? ' other' : ''}`} scope="col"><span>{d.name}</span>{!d.other && <ColorPips colors={d.colors} />}</th>)}
          </tr></thead>
          <tbody>{m.decks.map((d, i) => (
            <tr key={d.id ?? 'other'} className={d.other ? 'other' : ''}>
              <th className="mx-rh" scope="row">
                {d.id != null ? <Link className="mx-name" to={`/meta/archetype/${d.id}`}>{d.name}</Link> : <span className="mx-name">{d.name}</span>}
                <span className="mx-sub"><span>{Math.round(d.share * 100)}%</span>{!d.other && <ColorPips colors={d.colors} />}</span>
              </th>
              <Cell c={m.overall[i]} overall />
              {m.grid[i].map((c, j) => <Cell key={j} c={c} />)}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="panel-foot">
        Match win % for the row deck, from every round of {where} where both decklists are known · {m.decided.toLocaleString()} decided matches · draws and mirrors left out.
        Share is the deck's share of the decklists. This shows what happened at {where}, not a prediction for the matchup.
      </p>
      {m.events.length > 1 && (
        <p className="panel-foot">Events: {m.events.map((e, i) => <span key={e.id}>{i ? ' · ' : ''}<Link to={`/events/${enc(e.id)}`}>{e.name}</Link> <span className="muted">({shortDate(e.date)}, {e.players})</span></span>)}</p>
      )}
    </section>
  );
}

function MatrixImage({ m, title, subtitle, fileName }: { m: Matrix; title: string; subtitle: string; fileName: string }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const c = document.createElement('canvas');
      const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      await renderMatrix(c, m, { theme, title, subtitle, source: sourceLine(m) });
      const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'));
      if (!blob) throw new Error('no image');
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title }); return; }
        catch (e: any) { if (e?.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10e3);
    } catch { toast('Couldn’t make the image. Try again.', 'bad'); }
    finally { setBusy(false); }
  };
  return <button className="btn" disabled={busy} onClick={go}><Icon name="download" />{busy ? 'Drawing…' : 'Image'}</button>;
}
