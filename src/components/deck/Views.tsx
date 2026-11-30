// The ways a list can be shown: text, visual grid, stacks and table. Used for decks and tournament lists.
import { useMemo, type ReactNode } from 'react';
import { CardImg, Icon, Mana, Tag } from '../ui';
import { FINISH_LABEL, type Format, type Line } from '../../lib/types';
import { finishOf, groupLines, groupTitle, linePrice, mainType, money, printLabel, RARITY_LABEL, sum, type GroupMode, type SortKey } from '../../lib/cards';
import { cardProblem } from '../../lib/legality';
import { t } from '../../lib/i18n';

export type ViewMode = 'text' | 'visual' | 'stacks' | 'table';

export type ViewProps = {
  lines: Line[];
  format: Format;
  group: GroupMode;
  sort: SortKey;
  editable?: boolean;
  onOpen?: (l: Line) => void;
  onQty?: (l: Line, qty: number) => void;
  highlight?: Set<string>;
  /** Spicy cards (rare in the matched archetype's lists): name → share of lists that play it. */
  spicy?: Map<string, number>;
  spicyArch?: string;
  /** Cards leaving Standard at the next rotation (English names), when the deck page's rotation toggle is on. */
  rotating?: Set<string>;
  rotatingDate?: string;
};

const key = (l: Line) => `${l.o}|${l.p}|${l.b}|${l.f || ''}`;
const isHl = (p: ViewProps, l: Line) => !!p.highlight && (p.highlight.has(l.n) || (!!l.card && p.highlight.has(l.card.n)));

function Spicy({ p, l }: { p: ViewProps; l: Line }) {
  const n = l.card?.n || l.n;
  if (!p.spicy?.has(n)) return null;
  const incl = p.spicy.get(n)!;
  return <span className="spicy" title={t('Spicy: in {share} of recent {archetype} lists', { share: incl ? `${Math.round(incl * 100)}%` : t('none'), archetype: p.spicyArch || t('archetype') })} aria-label={t('Spicy pick')}>{t('Spicy')}</span>;
}

function Rotating({ p, l, compact }: { p: ViewProps; l: Line; compact?: boolean }) {
  const n = l.card?.n || l.n;
  if (!p.rotating?.has(n)) return null;
  const why = t('Rotates out of Standard on {date}. Legal until then.', { date: p.rotatingDate || '' });
  return <span className={`rotating ${compact ? 'compact' : ''}`} title={why} aria-label={why}><span aria-hidden="true">↻</span>{!compact && <span className="rot-label">{t('Rotating')}</span>}</span>;
}

function Problem({ l, format }: { l: Line; format: Format }) {
  const p = cardProblem(l, format);
  if (!p) return null;
  return <span title={p.why}><Tag tone={p.level === 'bad' ? 'bad' : 'warn'}>{p.label}</Tag></span>;
}
const FinishTag = ({ l }: { l: Line }) => {
  const f = finishOf(l);
  return f !== 'n' ? <Tag tone="info">{FINISH_LABEL[f]}</Tag> : null;
};

function QtyControls({ l, onQty }: { l: Line; onQty: (l: Line, q: number) => void }) {
  return (
    <span className="qty-ctl" onClick={e => e.stopPropagation()}>
      <button className="mini" aria-label={t('One fewer {name}', { name: l.n })} onClick={() => onQty(l, l.q - 1)}><Icon name="minus" size={12} /></button>
      <button className="mini" aria-label={t('One more {name}', { name: l.n })} onClick={() => onQty(l, l.q + 1)}><Icon name="plus" size={12} /></button>
    </span>
  );
}

const GroupHead = ({ name, lines, extra }: { name: string; lines: Line[]; extra?: ReactNode }) => (
  <h2 className="group-head"><span>{groupTitle(name)}</span><span className="count">{sum(lines, l => l.q)}</span>{extra}</h2>
);

export function TextView(p: ViewProps) {
  const groups = useMemo(() => groupLines(p.lines, p.group, p.sort), [p.lines, p.group, p.sort]);
  return (
    <div className="text-view">
      {groups.map(g => (
        <section key={g.name} className="group">
          <GroupHead name={g.name} lines={g.lines} extra={<span className="group-price">{money(sum(g.lines, l => (linePrice(l) || 0) * l.q))}</span>} />
          <ul>
            {g.lines.map(l => (
              <li key={key(l)} className={`row ${isHl(p, l) ? 'hl' : ''}`} data-preview={l.p || l.card?.d || undefined}>
                <button className="row-main" onClick={() => p.onOpen?.(l)} disabled={!p.onOpen}>
                  <span className="qty">{l.q}</span>
                  <span className="name">{l.card?.n || l.n}</span>
                  <span className="row-tags"><Rotating p={p} l={l} /><Spicy p={p} l={l} /><FinishTag l={l} /><Problem l={l} format={p.format} /></span>
                  <span className="row-cost"><Mana cost={l.card?.m} size={13} /></span>
                  <span className="price">{money(linePrice(l))}</span>
                </button>
                {p.editable && p.onQty && <QtyControls l={l} onQty={p.onQty} />}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function VisualView(p: ViewProps) {
  const groups = useMemo(() => groupLines(p.lines, p.group, p.sort), [p.lines, p.group, p.sort]);
  return (
    <div className="visual-view">
      {groups.map(g => (
        <section key={g.name} className="group">
          <GroupHead name={g.name} lines={g.lines} />
          <div className="visual-grid">
            {g.lines.map(l => (
              <div key={key(l)} className={`visual-card ${isHl(p, l) ? 'hl' : ''} ${finishOf(l) !== 'n' ? 'foil' : ''}`}>
                <button onClick={() => p.onOpen?.(l)} aria-label={`${l.q} ${l.n}`}>
                  <CardImg pid={l.p || l.card?.d} alt={l.n} />
                  <span className="qty-badge">{l.q}</span>
                  <span className="visual-tags"><Rotating p={p} l={l} /><Spicy p={p} l={l} /><Problem l={l} format={p.format} /></span>
                </button>
                {p.editable && p.onQty && <QtyControls l={l} onQty={p.onQty} />}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function StacksView(p: ViewProps) {
  const groups = useMemo(() => groupLines(p.lines, p.group, p.sort), [p.lines, p.group, p.sort]);
  return (
    <div className="stacks-view">
      {groups.map(g => (
        <section key={g.name} className="stack-col">
          <GroupHead name={g.name} lines={g.lines} />
          <div className="stack">
            {g.lines.map(l => (
              <button key={key(l)} className={`stack-card ${isHl(p, l) ? 'hl' : ''}`} onClick={() => p.onOpen?.(l)} aria-label={`${l.q} ${l.n}`}>
                <CardImg pid={l.p || l.card?.d} alt={l.n} />
                <span className="qty-badge">{l.q}</span>
                <Rotating p={p} l={l} compact />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function TableView(p: ViewProps) {
  const groups = useMemo(() => groupLines(p.lines, p.group, p.sort), [p.lines, p.group, p.sort]);
  const cols = p.editable ? 9 : 8;
  return (
    <div className="table-view">
      <table>
        <thead><tr><th className="num">{t('Qty')}</th><th>{t('Name')}</th><th>{t('Cost')}</th><th>{t('Type')}</th><th>{t('Printing')}</th><th>{t('Rarity')}</th><th>{t('Legality')}</th><th className="num">{t('Total')}</th>{p.editable && <th aria-label={t('Change quantity')} />}</tr></thead>
        {groups.map(g => (
          <tbody key={g.name}>
            {p.group !== 'none' && <tr className="table-group"><td colSpan={cols}>{g.name} · {sum(g.lines, l => l.q)}</td></tr>}
            {g.lines.map(l => (
              <tr key={key(l)} className={isHl(p, l) ? 'hl' : ''} data-preview={l.p || l.card?.d || undefined} onClick={() => p.onOpen?.(l)}>
                <td className="num">{l.q}</td>
                <td className="name">{l.card?.n || l.n} <Rotating p={p} l={l} /> <Spicy p={p} l={l} /></td>
                <td><Mana cost={l.card?.m} size={13} /></td>
                <td>{mainType(l.card?.t)}</td>
                <td>{printLabel(l.print) || '—'}{finishOf(l) !== 'n' && <span className="muted"> · {FINISH_LABEL[finishOf(l)]}</span>}</td>
                <td>{RARITY_LABEL[l.print?.r || ''] || '—'}</td>
                <td>{cardProblem(l, p.format)?.label || <span className="ok-text">{t('Legal')}</span>}</td>
                <td className="num">{money(linePrice(l) == null ? null : (linePrice(l) || 0) * l.q)}</td>
                {p.editable && p.onQty && <td onClick={e => e.stopPropagation()}><QtyControls l={l} onQty={p.onQty} /></td>}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export function DeckView({ mode, ...p }: ViewProps & { mode: ViewMode }) {
  if (mode === 'visual') return <VisualView {...p} />;
  if (mode === 'stacks') return <StacksView {...p} />;
  if (mode === 'table') return <TableView {...p} />;
  return <TextView {...p} />;
}
