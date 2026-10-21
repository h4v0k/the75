// Previews (/previews, /previews/:set): the cards officially previewed for upcoming sets, newest first. The Worker copies
// them from Scryfall every hour (worker/previews.js), so the gallery fills in through preview season.
import { useEffect, useMemo, useState } from 'react';
import { Link, setQuery, useRoute } from '../router';
import { Empty, ErrorBox, Mana, Modal, RulesText, Spinner, Tag, useAsync } from '../components/ui';
import { useTitle } from '../hooks';
import * as api from '../lib/api';

const longDate = (d: string, weekday = false) => new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { ...(weekday ? { weekday: 'long' } : {}), month: 'long', day: 'numeric', year: weekday ? undefined : 'numeric', timeZone: 'UTC' });
const daysUntil = (d: string) => Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')) / 864e5);
const releaseLabel = (d: string) => { const n = daysUntil(d); return n > 1 ? `Releases ${longDate(d)} (in ${n} days)` : n === 1 ? 'Releases tomorrow' : n === 0 ? 'Releases today' : `Released ${longDate(d)}`; };

const COLORS: [string, string][] = [['W', 'White'], ['U', 'Blue'], ['B', 'Black'], ['R', 'Red'], ['G', 'Green'], ['M', 'Multicolor'], ['C', 'Colorless']];
const TYPES = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Battle', 'Land'];
const RARITY: Record<string, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', mythic: 'Mythic', special: 'Special', bonus: 'Bonus' };

export function PreviewsPage() {
  const r = useAsync(() => api.previewSets(), []);
  useTitle('Set previews');
  return (
    <div className="wrap page">
      <div className="page-head"><h1>Set previews</h1></div>
      <p className="muted">Every card officially previewed for upcoming sets, in one place, newest first. New previews show up within a few hours.</p>
      {r.loading ? <Spinner /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data?.length ? (
        <Empty title="No previews right now" icon="info"><p className="muted">Galleries open here when preview season starts for the next set.</p></Empty>
      ) : (
        <div className="preview-sets">
          {r.data.map(s => (
            <Link key={s.code} to={`/previews/${s.code}`} className="panel preview-set">
              {s.icon && <img src={s.icon} alt="" width={36} height={36} className="set-icon" />}
              <div>
                <h2>{s.name}</h2>
                <p className="muted small">{releaseLabel(s.released_at)}</p>
                <p className="small">{s.cards.toLocaleString()} card{s.cards === 1 ? '' : 's'} previewed{s.latest ? `, latest ${longDate(s.latest, true)}` : ''}</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

type Card = api.PreviewCard;
const colorKey = (c: Card) => (c.colors.length > 1 ? 'M' : c.colors || 'C');

export function PreviewSetPage({ code }: { code: string }) {
  const r = useAsync(() => api.previewSet(code), [code]);
  const [color, setColor] = useState('');
  const [type, setType] = useState('');
  const [rarity, setRarity] = useState('');
  const [variants, setVariants] = useState(false);
  const [sort, setSort] = useState<'new' | 'number'>('new');
  // ?card= (from the top bar search) opens that card.
  const { query } = useRoute();
  const cardQ = query.get('card');
  const [picked, setPicked] = useState<Card | null>(null);
  const open = picked || (cardQ && r.data?.cards.find(c => c.id === cardQ)) || null;
  const setOpen = (c: Card | null) => { setPicked(c); if (!c && cardQ) setQuery({ card: null }); };
  useEffect(() => { setPicked(null); }, [cardQ]);
  useTitle(r.data && `${r.data.set.name} previews`);
  // Variant printings (borderless, showcase, …) sit behind their card unless asked for, so each card shows once.
  const versions = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const c of r.data?.cards || []) { const k = c.oracle_id || c.id; m.set(k, [...(m.get(k) || []), c]); }
    return m;
  }, [r.data]);
  const shown = useMemo(() => {
    let list = r.data?.cards || [];
    if (!variants) list = [...versions.values()].map(v => [...v].sort((a, b) => (a.variant ? 1 : 0) - (b.variant ? 1 : 0) || a.previewed_at.localeCompare(b.previewed_at))[0]);
    list = list.filter(c => (!color || colorKey(c) === color || (color !== 'M' && color !== 'C' && c.colors.includes(color)))
      && (!type || c.type_line.includes(type)) && (!rarity || c.rarity === rarity));
    const num = (c: Card) => parseInt(c.cn, 10) || 1e6;
    return [...list].sort(sort === 'number' ? (a, b) => num(a) - num(b) || a.cn.localeCompare(b.cn)
      : (a, b) => b.previewed_at.localeCompare(a.previewed_at) || num(a) - num(b));
  }, [r.data, versions, color, type, rarity, variants, sort]);
  const byDay = useMemo(() => {
    if (sort !== 'new') return [['', shown] as [string, Card[]]];
    const g: [string, Card[]][] = [];
    for (const c of shown) { const d = c.previewed_at.slice(0, 10); if (g.at(-1)?.[0] === d) g.at(-1)![1].push(c); else g.push([d, [c]]); }
    return g;
  }, [shown, sort]);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page">{(r.error as api.ApiError).status === 404
    ? <Empty title="No previews for that set" icon="info"><Link to="/previews" className="btn primary">All previews</Link></Empty>
    : <ErrorBox error={r.error} onRetry={r.reload} />}</div>;
  const { set, related, cards } = r.data!;
  return (
    <div className="wrap page">
      <p className="small"><Link to="/previews">&larr; All set previews</Link></p>
      <div className="page-head">
        <div>
          <p className="kicker">Previews</p>
          <h1>{set.name}</h1>
        </div>
        <span className="muted">{releaseLabel(set.released_at)} · {versions.size.toLocaleString()} card{versions.size === 1 ? '' : 's'} previewed</span>
      </div>
      {related.length > 0 && <p className="small">Also previewing: {related.map((s, i) => <span key={s.code}>{i ? ', ' : ''}<Link to={`/previews/${s.code}`}>{s.name}</Link></span>)}</p>}
      <div className="filters">
        <div className="row-gap wrap-row" role="group" aria-label="Color">
          {COLORS.map(([k, label]) => <button key={k} type="button" className={`chip preview-color ${color === k ? '' : 'off'}`} aria-pressed={color === k} title={label} onClick={() => setColor(color === k ? '' : k)}>
            {k === 'M' ? 'Multi' : <Mana cost={`{${k}}`} />}</button>)}
        </div>
        <select value={type} onChange={e => setType(e.target.value)} aria-label="Card type"><option value="">Any type</option>{TYPES.map(t => <option key={t}>{t}</option>)}</select>
        <select value={rarity} onChange={e => setRarity(e.target.value)} aria-label="Rarity"><option value="">Any rarity</option>{Object.entries(RARITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={sort} onChange={e => setSort(e.target.value as 'new' | 'number')} aria-label="Sort"><option value="new">Newest previews</option><option value="number">Collector number</option></select>
        <label className="row-gap small"><input type="checkbox" checked={variants} onChange={e => setVariants(e.target.checked)} />Show variant printings</label>
      </div>
      {!cards.length ? <Empty title="No cards yet" icon="info" /> : !shown.length ? <Empty title="No cards match" icon="search"><p>Loosen a filter.</p></Empty> : byDay.map(([d, list]) => (
        <section key={d || 'all'} className="preview-day">
          {d && <h2 className="preview-day-head">{longDate(d, true)} <span className="muted small">{list.length} card{list.length === 1 ? '' : 's'}</span></h2>}
          <div className="card-grid">
            {list.map(c => (
              <button key={c.id} type="button" className="card-cell preview-cell" onClick={() => setOpen(c)} aria-label={c.name}>
                <img className="card-img" src={c.img[0]} alt={c.name} loading="lazy" decoding="async" />
              </button>
            ))}
          </div>
        </section>
      ))}
      <p className="muted small preview-credit">Card images and preview credits from <a href="https://scryfall.com" target="_blank" rel="noopener noreferrer">Scryfall</a>. Only officially previewed cards are shown.</p>
      {open && <PreviewModal card={open} others={(versions.get(open.oracle_id || open.id) || []).filter(v => v.id !== open.id)} onPick={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PreviewModal({ card, others, onPick, onClose }: { card: Card; others: Card[]; onPick: (c: Card) => void; onClose: () => void }) {
  const faces = card.faces?.length ? card.faces : [{ name: card.name, mana: card.mana, type: card.type_line, text: card.text, pt: card.pt, loyalty: card.loyalty }];
  return (
    <Modal title={card.name} onClose={onClose} wide>
      <div className="preview-detail">
        <div className="preview-images">{card.img.map((src, i) => <img key={src} className="card-img" src={src} alt={i ? `${card.name}, back face` : card.name} />)}</div>
        <div>
          {faces.map(f => (
            <div key={f.name} className="preview-face">
              <h3 className="row-gap">{f.name} <Mana cost={f.mana} /></h3>
              <p className="muted">{f.type}</p>
              <RulesText text={f.text} />
              {(f.pt || f.loyalty) && <p><b>{f.pt || `Loyalty ${f.loyalty}`}</b></p>}
            </div>
          ))}
          <p className="row-gap small">{RARITY[card.rarity] && <Tag>{RARITY[card.rarity]}</Tag>}<span className="muted">#{card.cn}</span>{card.variant?.map(v => <Tag key={v} tone="info">{v.replace(/_/g, ' ')}</Tag>)}</p>
          <p className="small">Previewed {longDate(card.previewed_at, true)}{card.source ? <> by {card.source_uri ? <a href={card.source_uri} target="_blank" rel="noopener noreferrer nofollow">{card.source}</a> : card.source}</> : null}.</p>
          {others.length > 0 && <>
            <p className="small muted">Other versions</p>
            <div className="card-grid small">{others.map(o => <button key={o.id} type="button" className="card-cell preview-cell" onClick={() => onPick(o)} aria-label={`${o.name} #${o.cn}`}><img className="card-img" src={o.img[0]} alt="" loading="lazy" /></button>)}</div>
          </>}
        </div>
      </div>
    </Modal>
  );
}
