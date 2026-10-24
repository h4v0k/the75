// Tournament results: the metagame, archetypes, events and individual tournament lists (data from MetaScout).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, navigate, setQuery, useRoute } from '../router';
import { pref, setPref, toast, useAuth, useDb } from '../state';
import { Empty, ErrorBox, Segmented, Spinner, Tag, copyText, useAsync, useDebounced } from '../components/ui';
import { ColorPips } from '../components/DeckTile';
import { DeckView, type ViewMode } from '../components/deck/Views';
import { openCardPreview } from '../components/CardPreview';
import { useLines, useTitle } from '../hooks';
import * as ms from '../lib/metascout';
import * as api from '../lib/api';
import { findCard, type Db } from '../lib/data';
import { fromCounts } from '../lib/convert';
import { ago, fmtDate, linePrice, money, sum } from '../lib/cards';
import { massEntry } from '../lib/tcgplayer';
import { exportList } from '../lib/decklist';
import { FORMAT_LABEL, type Format, type Line } from '../lib/types';

/* ---------------- shared bits ---------------- */

const enc = encodeURIComponent;
const listLink = (id: string) => `/lists/${enc(id)}`;
const eventLink = (id: string) => `/events/${enc(id)}`;
const sourceLabel = (s: string) => ms.SOURCE_LABEL[s] || s;

function useFormat(): [Format, (f: Format) => void] {
  const { query } = useRoute();
  const q = query.get('format') as Format | null;
  const saved = pref<string>('metaFormat', 'modern');
  const f: Format = q && ms.TOURNAMENT_FORMATS.includes(q) ? q : ms.TOURNAMENT_FORMATS.includes(saved as Format) ? (saved as Format) : 'modern';
  return [f, (next: Format) => { setPref('metaFormat', next); setQuery({ format: next }); }];
}

export function FormatTabs({ value, onChange }: { value: Format; onChange: (f: Format) => void }) {
  return (
    <div className="tabs-scroll" role="tablist" aria-label="Format">
      <div className="tabs">
        {ms.TOURNAMENT_FORMATS.map(f => (
          <button key={f} role="tab" aria-selected={value === f} className={value === f ? 'on' : ''} onClick={() => onChange(f)}>{FORMAT_LABEL[f]}</button>
        ))}
      </div>
    </div>
  );
}

const previewLine = (l: Line) => openCardPreview({ name: l.n, card: l.card, pid: l.p || l.card?.d, hasBack: !!l.print?.b });

/** A card name that shows the card image on hover, and opens it in a popup on tap or click. */
function CardName({ name, db }: { name: string; db: Db | null }) {
  const c = db ? findCard(db, name) : undefined;
  return <button type="button" className="card-name link-btn" data-preview={c?.d || undefined} onClick={() => openCardPreview({ name, card: c })}>{name}</button>;
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="tbl-wrap"><table className="data-table">{children}</table></div>;
}

/** Stock-ticker style change: ▲ +1.2 pp in green, ▼ −0.8 pp in red (percentage points vs the period before). */
export function Delta({ value }: { value: number | null | undefined }) {
  if (value == null || !isFinite(value)) return <span className="trend flat">—</span>;
  const pts = value * 100;
  if (Math.abs(pts) < 0.05) return <span className="trend flat" aria-label="no change">▶ 0.0 pp</span>;
  const up = pts > 0;
  return <span className={`trend ${up ? 'up' : 'down'}`} aria-label={`${up ? 'up' : 'down'} ${Math.abs(pts).toFixed(1)} percentage points`}>{up ? '▲ +' : '▼ −'}{Math.abs(pts).toFixed(1)} pp</span>;
}

/** A scrolling band of the top decks, like a stock ticker. Pauses on hover or touch; holds still if the phone asks for less motion. */
function Ticker({ rows }: { rows: ms.ArchShare[] }) {
  const items = rows.filter(r => r.id != null).slice(0, 16);
  if (items.length < 3) return null;
  const strip = (hidden: boolean) => (
    <div className="ticker-strip" aria-hidden={hidden || undefined}>
      {items.map(r => (
        <Link key={r.id} to={`/meta/archetype/${r.id}`} className="tick" tabIndex={hidden ? -1 : undefined}>
          <span className="tick-name">{r.name}</span>
          <span className="tick-share">{ms.pct(r.share)}</span>
          <Delta value={r.delta} />
        </Link>
      ))}
    </div>
  );
  return (
    <div className="ticker" role="region" aria-label="Top decks and their change">
      <div className="ticker-track" style={{ ['--dur' as any]: `${Math.max(30, items.length * 5)}s` }}>{strip(false)}{strip(true)}</div>
    </div>
  );
}

function Sparkline({ points }: { points: { week: string; share: number }[] }) {
  if (points.length < 2) return <span className="muted small">Not enough history yet</span>;
  const w = 220, h = 48, pad = 4;
  const max = Math.max(...points.map(p => p.share)) || 1;
  const x = (i: number) => pad + (i * (w - pad * 2)) / (points.length - 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.share).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Share over time, from ${ms.pct(points[0].share)} to ${ms.pct(last.share)}`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(points.length - 1)} cy={y(last.share)} r="3" fill="currentColor" />
    </svg>
  );
}

/** The biggest gainers and losers, side by side. */
function MoversRow({ rows }: { rows: ms.ArchShare[] }) {
  const named = rows.filter(r => r.id != null && r.delta != null && isFinite(r.delta) && r.count >= 3);
  const up = [...named].sort((a, b) => b.delta - a.delta).filter(r => r.delta > 0.0005).slice(0, 3);
  const down = [...named].sort((a, b) => a.delta - b.delta).filter(r => r.delta < -0.0005).slice(0, 3);
  if (!up.length && !down.length) return null;
  const col = (title: string, list: ms.ArchShare[]) => (
    <div className="movers-col">
      <h3>{title}</h3>
      {list.length ? <ol>{list.map(r => <li key={r.id}><Link to={`/meta/archetype/${r.id}`}>{r.name}</Link><span className="mv-right"><span className="muted">{ms.pct(r.share)}</span> <Delta value={r.delta} /></span></li>)}</ol> : <p className="muted small">None this period.</p>}
    </div>
  );
  return <section className="panel movers">{col('Biggest gainers', up)}{col('Biggest drops', down)}</section>;
}

/* ---------------- /meta ---------------- */

export function MetaPage() {
  const [format, setFormat] = useFormat();
  const { query } = useRoute();
  const win: '7' | '30' = query.get('window') === '7' ? '7' : '30';
  const srcQ = query.get('src');
  const src: 'all' | 'paper' | 'online' = srcQ === 'paper' || srcQ === 'online' ? srcQ : 'all';
  const { db } = useDb();
  const m = useAsync(() => ms.meta(format), [format]);
  const snap = m.data?.data.windows?.[win]?.[src];
  const rows = snap?.archetypes || [];
  const maxShare = Math.max(0.0001, ...rows.map(r => r.share));
  useTitle(`${FORMAT_LABEL[format] || format} metagame`);

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>Metagame</h1>
        {m.data && <span className="meta-stats">Updated {ago(m.data.updated_at)}</span>}
      </div>
      <FormatTabs value={format} onChange={setFormat} />
      <p className="small"><Link to={`/reports/${format}/latest`}>This week's {FORMAT_LABEL[format]} meta report &rarr;</Link></p>
      <div className="filters">
        <Segmented label="Time window" value={win} onChange={v => setQuery({ window: v === '30' ? null : v })}
          options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} />
        <Segmented label="Source" value={src} onChange={v => setQuery({ src: v === 'all' ? null : v })}
          options={[{ value: 'all', label: 'All' }, { value: 'paper', label: 'Paper' }, { value: 'online', label: 'Online' }]} />
      </div>

      {m.loading ? <Spinner /> : m.error ? <ErrorBox error={m.error} onRetry={m.reload} /> : !m.data || !snap || !rows.length ? (
        <Empty title={`No ${FORMAT_LABEL[format]} results yet`} icon="info"><p className="muted">Nothing has been reported for this format and filter lately. Try a longer window or another source.</p></Empty>
      ) : (
        <>
          <Ticker rows={rows} />
          <MoversRow rows={rows} />
          <section className="panel">
            <div className="panel-head">
              <h2>{FORMAT_LABEL[format]} archetypes</h2>
              <span className="meta-stats">{snap.decks.toLocaleString()} decks · {snap.events.toLocaleString()} events</span>
            </div>
            <div className="quote-rows">
              {rows.map((r, i) => {
                const body = (
                  <>
                    <div className="q-top">
                      <span className="q-rank">{i + 1}</span>
                      <ColorPips colors={r.colors} />
                      <span className="q-name">{r.name}</span>
                      <span className="q-share">{ms.pct(r.share)}</span>
                    </div>
                    <div className="q-bar" role="img" aria-label={`Share ${ms.pct(r.share)}`}><i style={{ width: `${Math.max(1.5, (r.share / maxShare) * 100)}%` }} /></div>
                    <div className="q-stats">
                      <Delta value={r.delta} />
                      <span><small>Decks</small><b>{r.count}</b></span>
                      <span><small>Top 8</small><b>{r.top8}</b></span>
                      <span><small>1st</small><b>{r.wins}</b></span>
                    </div>
                  </>
                );
                return r.id != null
                  ? <Link key={r.id} to={`/meta/archetype/${r.id}`} className="quote">{body}</Link>
                  : <div key={`other-${i}`} className="quote other">{body}</div>;
              })}
            </div>
            <p className="panel-foot">▲▼ is the change in metagame share, in percentage points, against the {win === '7' ? '7' : '30'} days before.</p>
          </section>
        </>
      )}

      <BreakoutsSection format={format} db={db} />
    </div>
  );
}

function BreakoutsSection({ format, db }: { format: Format; db: Db | null }) {
  const b = useAsync(() => ms.breakouts(format), [format]);
  if (b.loading) return <Spinner />;
  if (b.error) return <ErrorBox error={b.error} onRetry={b.reload} />;
  const d = b.data?.data;
  if (!d || !(d.newArchetypes?.length || d.rising?.length || d.newCards?.length || d.spicy?.length)) return null;
  return (
    <section className="breakouts">
      <h2>Breakouts</h2>
      <div className="breakout-grid">
        {!!d.newArchetypes?.length && (
          <div className="panel">
            <div className="panel-head"><h3>New archetypes</h3></div>
            <ul className="plain-list">
              {d.newArchetypes.map(a => (
                <li key={a.id}>
                  <Link to={`/meta/archetype/${a.id}`}>{a.name}</Link> <ColorPips colors={a.colors} />
                  <div className="muted small">First seen {fmtDate(a.firstSeen)} · {a.count} deck{a.count === 1 ? '' : 's'} · best finish {ms.finishLabel(a.bestFinish) || '—'} · <Link to={listLink(a.deckId)}>see a list</Link></div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!d.rising?.length && (
          <div className="panel">
            <div className="panel-head"><h3>Rising</h3></div>
            <ul className="plain-list">
              {d.rising.map(a => (
                <li key={a.id}>
                  <Link to={`/meta/archetype/${a.id}`}>{a.name}</Link> <Delta value={a.delta} />
                  <div className="muted small">{ms.pct(a.sharePrev)} to {ms.pct(a.share7)} this week · {a.count7} decks</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!d.newCards?.length && (
          <div className="panel">
            <div className="panel-head"><h3>New cards</h3></div>
            <ul className="plain-list">
              {d.newCards.map(c => (
                <li key={c.card}>
                  <b><CardName name={c.card} db={db} /></b>
                  <div className="muted small">First seen {fmtDate(c.firstSeen)} · {c.decks} deck{c.decks === 1 ? '' : 's'}{c.top8 ? ` · ${c.top8} top 8` : ''}{c.archetypes?.length ? ` · ${c.archetypes.join(', ')}` : ''}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!d.spicy?.length && (
          <div className="panel">
            <div className="panel-head"><h3>Spicy cards</h3></div>
            <ul className="plain-list">
              {d.spicy.map((c, i) => (
                <li key={`${c.card}-${i}`}>
                  <b><CardName name={c.card} db={db} /></b> in <Link to={`/meta/archetype/${c.archId}`}>{c.archName}</Link>
                  <div className="muted small">Only {ms.pct(c.incl, 0)} play it · <Link to={listLink(c.deckId)}>{c.player}</Link>, {ms.finishLabel(c.finish) || 'played'} at {c.event}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/* ---------------- /meta/archetype/:id ---------------- */

export function ArchetypePage({ id }: { id: number }) {
  const { user } = useAuth();
  const { db } = useDb();
  const r = useAsync(() => ms.archetype(id), [id]);
  const ranked = useAsync(() => ms.winningLists(id, 60), [id]);
  const [pick, setPick] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [recentMode, setRecentMode] = useState<'top8' | 'all'>('top8');
  const ad = r.data?.data;
  useTitle(ad && `${ad.name} · ${FORMAT_LABEL[ad.format] || ad.format} deck`);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  const a = r.data?.data;
  if (!a) return <div className="wrap page"><Empty title="Archetype not found" icon="info"><Link to="/meta" className="btn primary">Back to the metagame</Link></Empty></div>;

  const decks = a.decks || [];
  const shown = more ? decks : decks.slice(0, 20);
  return (
    <div className="wrap page">
      <p className="small"><Link to={`/meta?format=${a.format}`}>&larr; {FORMAT_LABEL[a.format] || a.format} metagame</Link></p>
      <div className="page-head">
        <h1>{a.name} <ColorPips colors={a.colors} /></h1>
      </div>

      <div className="arch-summary panel">
        <div><div className="muted small">Metagame share (30 days)</div><div className="big-stat">{ms.pct(a.share30)}</div></div>
        <div><div className="muted small">Decks (60 days)</div><div className="big-stat">{a.count60}</div></div>
        <div className="grow"><div className="muted small">Share by week</div><Sparkline points={a.trend || []} /></div>
      </div>

      {ranked.loading ? <Spinner label="Finding the winningest list…" /> : ranked.error ? <ErrorBox error={ranked.error} onRetry={ranked.reload} /> : ranked.data?.length ? (() => {
        const lists = ranked.data!;
        const cur = lists.find(l => l.id === pick) || lists[0];
        const best = cur === lists[0];
        return (
          <>
            <section className="panel win-list">
              <div className="panel-head">
                <div>
                  <p className="kicker">{best ? 'Best recent list' : 'Selected list'}</p>
                  <h2>{ms.finishLabel(cur.finish)} at <Link to={eventLink(cur.event.id)}>{cur.event.name}</Link></h2>
                  <p className="muted small">{cur.player}{cur.record ? ` · ${cur.record}` : ''} · {cur.event.players ? `${cur.event.players.toLocaleString()} players · ` : ''}{fmtDate(cur.date)} · {ms.CATEGORY_LABEL[cur.category]}</p>
                </div>
                {!best && <button className="btn small" onClick={() => setPick(null)}>Back to the best recent list</button>}
              </div>
              <TournamentList id={cur.id} />
              <p className="muted small">Ranked by finish, field size, event level (Pro events, then RCs, large paper, local paper and MTGO) and how recent it is: a list counts half as much every 10 days.</p>
            </section>
            {lists.length > 1 && (() => {
              // Newest first: a Top 8 from this week says more about the current metagame than an older win.
              const recent = ms.byRecent(lists);
              const top8 = recent.filter(l => ms.isTop8(l.finish));
              const mode = top8.length ? recentMode : 'all';
              const rows = (mode === 'top8' ? top8 : recent).slice(0, 15);
              return (
                <section className="panel">
                  <div className="panel-head">
                    <div>
                      <h2>Recent strong lists</h2>
                      <p className="muted small">Newest first. Top 8 finishes are marked.</p>
                    </div>
                    {!!top8.length && top8.length < recent.length && (
                      <Segmented label="Finishes shown" value={mode} onChange={setRecentMode}
                        options={[{ value: 'top8', label: `Top 8 (${top8.length})` }, { value: 'all', label: `All (${recent.length})` }]} />
                    )}
                  </div>
                  <TableWrap>
                    <thead><tr><th>Date</th><th>Finish</th><th>Event</th><th className="num">Players</th><th>Player</th></tr></thead>
                    <tbody>
                      {rows.map(l => (
                        <tr key={l.id} className={l.id === cur.id ? 'hl' : ''}>
                          <td>{fmtDate(l.date)}</td>
                          <td>{ms.isTop8(l.finish) ? <Tag tone="accent">{ms.finishLabel(l.finish)}</Tag> : ms.finishLabel(l.finish)}</td>
                          <td className="name"><button className="link-btn" onClick={() => { setPick(l.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{l.event.name}</button> <Tag>{ms.CATEGORY_SHORT[l.category]}</Tag></td>
                          <td className="num">{l.event.players ? l.event.players.toLocaleString() : '—'}</td>
                          <td>{l.player}</td>
                        </tr>
                      ))}
                    </tbody>
                  </TableWrap>
                </section>
              );
            })()}
          </>
        );
      })() : null}

      <div className="arch-cards">
        <CardStatsPanel title="Main deck" stats={a.main} db={db} />
        <CardStatsPanel title="Sideboard" stats={a.side} db={db} />
      </div>

      <section className="panel">
        <div className="panel-head"><h2>Recent lists</h2></div>
        {!decks.length ? <p className="muted">No lists yet.</p> : (
          <>
            <TableWrap>
              <thead><tr><th>Player</th><th>Event</th><th>Date</th><th>Finish</th><th>Record</th><th>Source</th></tr></thead>
              <tbody>
                {shown.map(d => (
                  <tr key={d.id}>
                    <td className="name"><Link to={listLink(d.id)}>{d.player}</Link></td>
                    <td>{d.eventId ? <Link to={eventLink(d.eventId)}>{d.event}</Link> : d.event}</td>
                    <td>{fmtDate(d.date)}</td>
                    <td>{ms.finishLabel(d.finish) || <span className="muted">—</span>}</td>
                    <td>{d.record || <span className="muted">—</span>}</td>
                    <td><Tag>{sourceLabel(d.source)}</Tag></td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            {decks.length > 20 && <div className="pager"><button className="btn" onClick={() => setMore(m => !m)}>{more ? 'Show fewer' : `Show all ${decks.length}`}</button></div>}
          </>
        )}
      </section>

      {!!a.spicy?.length && (
        <section className="panel">
          <div className="panel-head"><h2>Spicy cards</h2></div>
          <p className="muted small">Unusual choices that showed up in strong finishes.</p>
          <ul className="plain-list">
            {a.spicy.map((c, i) => (
              <li key={`${c.card}-${i}`}>
                <b><CardName name={c.card} db={db} /></b> <span className="muted">({ms.pct(c.incl, 0)} play it)</span>
                <div className="muted small"><Link to={listLink(c.deckId)}>{c.player}</Link>, {ms.finishLabel(c.finish) || 'played'} at {c.event} · {fmtDate(c.date)}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function CardStatsPanel({ title, stats, db }: { title: string; stats: ms.CardStat[]; db: Db | null }) {
  return (
    <section className="panel">
      <div className="panel-head"><h2>{title}</h2></div>
      {!stats?.length ? <p className="muted">No data.</p> : (
        <TableWrap>
          <thead><tr><th>Card</th><th className="num">In decks</th><th className="num">Avg copies</th></tr></thead>
          <tbody>
            {stats.map(s => (
              <tr key={s.card}>
                <td className="name"><CardName name={s.card} db={db} /></td>
                <td className="num">{ms.pct(s.incl, 0)}</td>
                <td className="num">{s.avg.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </section>
  );
}

/* ---------------- /events ---------------- */

const CATS: ms.EventCategory[] = ['pro', 'rc', 'large', 'online', 'local'];
type EvFormat = Format | 'all';

export function EventsPage() {
  const { query } = useRoute();
  const qf = query.get('format') as EvFormat | null;
  const saved = pref<string>('eventsFormat', 'all');
  const format: EvFormat = qf === 'all' || (qf && ms.TOURNAMENT_FORMATS.includes(qf)) ? qf : saved === 'all' || ms.TOURNAMENT_FORMATS.includes(saved as Format) ? (saved as EvFormat) : 'all';
  const [shown, setShown] = useState(30);
  const setFormat = (f: EvFormat) => { setPref('eventsFormat', f); setShown(30); setQuery({ format: f === 'all' ? null : f, page: null }); };
  const days = (['30', '60', '120'].includes(query.get('days') || '') ? query.get('days') : '60') as '30' | '60' | '120';
  const ev = useAsync(() => ms.recentEvents(format, +days), [format, days]);
  const counts = useMemo(() => {
    const c: Record<ms.EventCategory, ms.TEvent[]> = { pro: [], rc: [], large: [], online: [], local: [] };
    for (const e of ev.data || []) c[ms.categorize(e)].push(e);
    return c;
  }, [ev.data]);
  const qc = query.get('type') as ms.EventCategory | null;
  const cat: ms.EventCategory = qc && CATS.includes(qc) ? qc : (CATS.find(c => counts[c].length) || 'rc');
  const list = counts[cat];
  useEffect(() => setShown(30), [format, days, cat]);
  const page = list.slice(0, shown);
  const ids = page.map(e => e.id).join(',');
  const winners = useAsync(async () => {
    if (!page.length) return { byEvent: new Map<string, { id: string; player: string; finish: number | null; archetype_id: number | null; deck_name: string }[]>(), names: new Map<number, { name: string }>() };
    const rows = await ms.topFinishers(page.map(e => e.id), cat === 'online' || cat === 'local' ? 1 : 8);
    const names = await ms.archetypesById(rows.map(r => r.archetype_id).filter((x): x is number => x != null));
    const byEvent = new Map<string, typeof rows>();
    for (const r of rows) { if (!byEvent.has(r.event_id)) byEvent.set(r.event_id, []); byEvent.get(r.event_id)!.push(r); }
    return { byEvent, names };
  }, [ids]);
  // ?player= comes from the top bar search: fill the player finder and jump to it.
  const playerQ = query.get('player') || '';
  const [q, setQ] = useState(playerQ);
  useEffect(() => {
    if (!playerQ) return;
    setQ(playerQ);
    requestAnimationFrame(() => document.getElementById('find-player')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [playerQ]);
  const dq = useDebounced(q.trim(), 350);
  const search = useAsync(() => (dq.length >= 3 ? ms.playerDecks(dq) : Promise.resolve(null)), [dq]);
  const leagues = useAsync(() => (cat === 'online' && format !== 'all' ? ms.top(format) : Promise.resolve(null)), [cat, format]);

  return (
    <div className="wrap page">
      <div className="page-head"><h1>Tournaments</h1><span className="muted small">MTGO and paper results via MetaScout</span></div>
      <div className="tabs-scroll" role="tablist" aria-label="Format">
        <div className="tabs">
          {(['all', ...ms.TOURNAMENT_FORMATS] as EvFormat[]).map(f => (
            <button key={f} role="tab" aria-selected={format === f} className={format === f ? 'on' : ''} onClick={() => setFormat(f)}>{f === 'all' ? 'All formats' : FORMAT_LABEL[f]}</button>
          ))}
        </div>
      </div>
      <div className="ev-cats" role="tablist" aria-label="Event type">
        {CATS.map(c => (
          <button key={c} role="tab" aria-selected={cat === c} className={`ev-cat ${cat === c ? 'on' : ''}`} onClick={() => { setShown(30); setQuery({ type: c }); }}>
            <span>{ms.CATEGORY_LABEL[c]}</span><b>{ev.data ? counts[c].length : '…'}</b>
          </button>
        ))}
      </div>
      <div className="ev-sub">
        <p className="muted small">{ms.CATEGORY_ABOUT[cat]}</p>
        <Segmented label="Period" value={days} onChange={d => { setShown(30); setQuery({ days: d === '60' ? null : d }); }} options={[{ value: '30', label: '30 days' }, { value: '60', label: '60 days' }, { value: '120', label: '120 days' }]} />
      </div>

      {ev.loading ? <Spinner /> : ev.error ? <ErrorBox error={ev.error} onRetry={ev.reload} /> : !list.length ? (
        <Empty title={`No ${ms.CATEGORY_LABEL[cat].toLowerCase()} in the last ${days} days`} icon="info"><p className="muted">Try a longer period, another event type or another format.</p></Empty>
      ) : (
        <div className="ev-list">
          {page.map(e => {
            const top = winners.data?.byEvent.get(e.id) || [];
            const arch = (d: { archetype_id: number | null; deck_name: string }) => (d.archetype_id != null && winners.data?.names.get(d.archetype_id)?.name) || d.deck_name || 'Unclassified';
            const win = top.find(d => d.finish === 1);
            const rest = top.filter(d => d !== win && (d.finish || 99) <= 8);
            return (
              <article key={e.id} className={`panel ev-card ${cat}`}>
                <div className="ev-head">
                  <h3><Link to={eventLink(e.id)}>{e.name}</Link></h3>
                  <div className="ev-meta">
                    <span>{fmtDate(e.date)}</span>
                    {e.players > 0 && <span>{e.players.toLocaleString()} players</span>}
                    {format === 'all' && <Tag>{FORMAT_LABEL[e.format] || e.format}</Tag>}
                    <Tag tone={cat === 'rc' || cat === 'pro' ? 'accent' : ''}>{ms.CATEGORY_SHORT[cat]}</Tag>
                  </div>
                </div>
                {win && (
                  <p className="ev-winner"><span className="ev-fin">1st</span> <Link to={listLink(win.id)}><b>{arch(win)}</b></Link> <span className="muted">by {win.player}</span></p>
                )}
                {rest.length > 0 && (
                  <ul className="ev-top8">
                    {rest.slice(0, 7).map(d => <li key={d.id}><span className="ev-fin">{ms.finishLabel(d.finish)}</span> <Link to={listLink(d.id)}>{arch(d)}</Link> <span className="muted">· {d.player}</span></li>)}
                  </ul>
                )}
                {!win && !winners.loading && (e.standings_round
                  ? <p className="muted small"><Tag tone="warn">{e.status === 'done' ? 'Lists pending' : 'Live'}</Tag> Standings after round {e.standings_round}; decklists aren’t public yet.</p>
                  : <p className="muted small">Standings not published yet.</p>)}
              </article>
            );
          })}
          {list.length > shown && <div className="pager"><button className="btn" onClick={() => setShown(n => n + 30)}>Show more ({list.length - shown} left)</button></div>}
        </div>
      )}

      {cat === 'online' && leagues.data?.data.leagues?.length ? (
        <section className="panel">
          <div className="panel-head"><h2>5-0 league lists</h2></div>
          <TableWrap>
            <thead><tr><th>Player</th><th>Archetype</th><th>Date</th></tr></thead>
            <tbody>
              {leagues.data.data.leagues.map(l => (
                <tr key={l.id}>
                  <td className="name"><Link to={listLink(l.id)}>{l.player}</Link></td>
                  <td>{l.archId != null ? <Link to={`/meta/archetype/${l.archId}`}>{l.archName}</Link> : l.archName}</td>
                  <td>{fmtDate(l.date)}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </section>
      ) : null}

      <section className="panel" id="find-player">
        <label className="field"><span>Find a player</span>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Type at least 3 letters of a player name" autoComplete="off" />
        </label>
        {dq.length > 0 && dq.length < 3 && <p className="muted small">Keep typing…</p>}
        {dq.length >= 3 && (search.loading ? <Spinner /> : search.error ? <ErrorBox error={search.error} onRetry={search.reload} /> : !search.data?.length ? (
          <p className="muted">No lists found for “{dq}”.</p>
        ) : (
          <TableWrap>
            <thead><tr><th>Player</th><th>Deck</th><th>Format</th><th>Date</th><th>Finish</th><th>Record</th></tr></thead>
            <tbody>
              {search.data.map(d => (
                <tr key={d.id}>
                  <td className="name"><Link to={`/players/${enc(d.player)}`}>{d.player}</Link></td>
                  <td>{d.deck_name ? <Link to={listLink(d.id)}>{d.deck_name}</Link> : <Link to={listLink(d.id)}>List</Link>}</td>
                  <td>{FORMAT_LABEL[d.format] || d.format}</td>
                  <td>{fmtDate(d.date)}</td>
                  <td>{ms.finishLabel(d.finish) || <span className="muted">—</span>}</td>
                  <td>{d.record || <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ))}
      </section>
    </div>
  );
}

/* ---------------- /players/:name ---------------- */

export function PlayerPage({ name }: { name: string }) {
  const r = useAsync(() => ms.playerResults(name), [name]);
  const rows = r.data || [];
  const shown = rows[0]?.player || name;
  useTitle(`${shown}: tournament results`);
  const [fmt, setFmt] = useState<Format | ''>('');
  const [leagues, setLeagues] = useState(false);
  const list = rows.filter(d => (!fmt || d.format === fmt) && (leagues || d.event?.kind !== 'league'));
  const formats = [...new Set(rows.map(d => d.format))];
  const evs = list.filter(d => d.event?.kind !== 'league');
  const wins = list.reduce((a, d) => a + (d.wins || 0), 0), losses = list.reduce((a, d) => a + (d.losses || 0), 0), draws = list.reduce((a, d) => a + (d.draws || 0), 0);
  const top8s = evs.filter(d => d.finish && d.finish <= 8).length;
  const best = evs.filter(d => d.finish).sort((a, b) => a.finish! - b.finish!)[0];
  const decks = [...list.reduce((m, d) => m.set(d.archName + '|' + d.format, { ...(m.get(d.archName + '|' + d.format) || { name: d.archName, format: d.format, id: d.archetype_id, n: 0 }), n: (m.get(d.archName + '|' + d.format)?.n || 0) + 1 }), new Map<string, { name: string; format: Format; id: number | null; n: number }>()).values()].sort((a, b) => b.n - a.n).slice(0, 6);
  return (
    <div className="wrap page">
      <p className="small"><Link to="/events">&larr; Tournaments</Link></p>
      <div className="page-head"><div><p className="kicker">Player</p><h1>{shown}</h1></div><span className="muted small">Results from MTGO and paper events via MetaScout</span></div>
      {r.loading ? <Spinner /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !rows.length ? (
        <Empty title={`No results for “${name}”`} icon="search"><p className="muted">Player names are matched exactly as they appear in event results. Try the player search on <Link to="/events">Tournaments</Link>.</p></Empty>
      ) : (
        <>
          <div className="admin-tiles player-tiles">
            <div className="admin-tile"><b>{evs.length}</b><span className="muted small">Events</span></div>
            <div className="admin-tile"><b>{wins}-{losses}{draws ? `-${draws}` : ''}</b><span className="muted small">Match record</span></div>
            <div className="admin-tile"><b>{top8s}</b><span className="muted small">Top 8s</span></div>
            <div className="admin-tile"><b>{best ? ms.finishLabel(best.finish) : '—'}</b><span className="muted small">Best finish{best?.event ? `, ${fmtDate(best.date)}` : ''}</span></div>
          </div>
          {decks.length > 0 && <p className="small player-decks"><b>Plays:</b> {decks.map((d, i) => <span key={d.name + d.format}>{i ? ' · ' : ''}{d.id != null ? <Link to={`/meta/archetype/${d.id}`}>{d.name}</Link> : d.name} <span className="muted">({FORMAT_LABEL[d.format] || d.format}, {d.n})</span></span>)}</p>}
          <div className="filters">
            {formats.length > 1 && <select value={fmt} onChange={e => setFmt(e.target.value as Format | '')} aria-label="Format"><option value="">All formats</option>{formats.map(f => <option key={f} value={f}>{FORMAT_LABEL[f] || f}</option>)}</select>}
            {rows.some(d => d.event?.kind === 'league') && <label className="row-gap small"><input type="checkbox" checked={leagues} onChange={e => setLeagues(e.target.checked)} />Include MTGO leagues</label>}
          </div>
          <TableWrap>
            <thead><tr><th>Date</th><th>Event</th><th>Deck</th><th>Finish</th><th>Record</th></tr></thead>
            <tbody>
              {list.map(d => (
                <tr key={d.id}>
                  <td>{fmtDate(d.date)}</td>
                  <td className="name">{d.event ? <Link to={eventLink(d.event.id)}>{d.event.name}</Link> : <span className="muted">—</span>} {d.category && <Tag tone={d.category === 'rc' || d.category === 'pro' ? 'accent' : ''}>{ms.CATEGORY_SHORT[d.category]}</Tag>}{!fmt && formats.length > 1 && <span className="muted small"> {FORMAT_LABEL[d.format] || d.format}</span>}</td>
                  <td><Link to={listLink(d.id)}>{d.archName}</Link></td>
                  <td>{ms.finishLabel(d.finish) || <span className="muted">—</span>}</td>
                  <td>{d.record || <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          {!list.length && <p className="muted">Nothing with these filters.</p>}
        </>
      )}
    </div>
  );
}

/* ---------------- /events/:id ---------------- */

/** The local watch party (admins edit it): these players are pinned to the top of tournament pages. */
function useWatch() {
  const w = useAsync(() => api.watchPlayers().catch(() => [] as string[]), []);
  return useMemo(() => new Set((w.data || []).map(n => n.toLowerCase())), [w.data]);
}

/** Standings for an event whose decklists aren't public yet; the full results page replaces this once they are. */
function LiveStandings({ ev }: { ev: ms.TEvent }) {
  const watch = useWatch();
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const rows = ev.meta?.live_standings || [];
  const ql = q.trim().toLowerCase();
  const found = ql ? rows.filter(s => s.n.toLowerCase().includes(ql)) : rows;
  const shown = all || ql ? found : found.slice(0, 64);
  const ours = rows.filter(s => watch.has(s.n.toLowerCase()));
  return (
    <>
    {ours.length > 0 && (
      <section className="panel watch-party">
        <div className="panel-head"><h2>Local watch party</h2></div>
        <TableWrap>
          <thead><tr><th className="num">Rank</th><th>Player</th><th>Record</th><th className="num">Points</th></tr></thead>
          <tbody>
            {ours.map(s => (
              <tr key={s.r + s.n}>
                <td className="num">{s.r}</td>
                <td className="name"><Link to={`/players/${enc(s.n)}`}><b>{s.n}</b></Link></td>
                <td>{s.rec || <span className="muted">—</span>}</td>
                <td className="num">{s.pts ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      </section>
    )}
    <section className="panel">
      <div className="panel-head">
        <h2>Standings after round {ev.meta?.standings_round}</h2>
        {ev.meta?.standings_at && <span className="muted small">Updated {ago(ev.meta.standings_at)}</span>}
      </div>
      <p className="muted small">Decklists for this event aren’t public yet. Standings update after each round, and the decklists replace this table as soon as they’re published.</p>
      <label className="field"><span>Find a player</span>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Player name" autoComplete="off" />
      </label>
      <TableWrap>
        <thead><tr><th className="num">Rank</th><th>Player</th><th>Record</th><th className="num">Points</th></tr></thead>
        <tbody>
          {shown.map(s => (
            <tr key={s.r + s.n}>
              <td className="num">{s.r}</td>
              <td className="name"><Link to={`/players/${enc(s.n)}`}>{s.n}</Link></td>
              <td>{s.rec || <span className="muted">—</span>}</td>
              <td className="num">{s.pts ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      {!shown.length && <p className="muted">No player matches “{q}”.</p>}
      {!all && !ql && found.length > 64 && <div className="pager"><button className="btn" onClick={() => setAll(true)}>Show all {found.length}</button></div>}
    </section>
    </>
  );
}

export function EventPage({ id }: { id: string }) {
  const r = useAsync(async () => {
    const ev = await ms.event(id);
    if (!ev) return null;
    const [decks, names] = await Promise.all([ms.eventDecks(id), ms.archetypeNames(ev.format).catch(() => new Map<number, { id: number; name: string; colors: string }>())]);
    return { ev, decks, names };
  }, [id]);
  const [all, setAll] = useState(false);
  const [archFilter, setArchFilter] = useState<number | null>(null);
  const watch = useWatch();
  useTitle(r.data?.ev && `${r.data.ev.name} results`);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  if (!r.data) return <div className="wrap page"><Empty title="Event not found" icon="info"><Link to="/events" className="btn primary">All tournaments</Link></Empty></div>;
  const { ev, decks, names } = r.data;
  const cat = ms.categorize(ev);
  const archName = (d: ms.TDeck) => (d.archetype_id != null ? names.get(d.archetype_id)?.name : undefined) || d.deck_name || 'Unclassified';
  const top8 = decks.filter(d => d.finish && d.finish <= 8).slice(0, 8);
  // The field: how many players brought each deck, and how far its best pilot went.
  const field = new Map<string, { id: number | null; name: string; colors: string; n: number; best: number; top8: number }>();
  for (const d of decks) {
    const k = d.archetype_id != null ? `a${d.archetype_id}` : `n${archName(d)}`;
    const f = field.get(k) || { id: d.archetype_id, name: archName(d), colors: (d.archetype_id != null && names.get(d.archetype_id)?.colors) || '', n: 0, best: 9999, top8: 0 };
    f.n++; if (d.finish) { f.best = Math.min(f.best, d.finish); if (d.finish <= 8) f.top8++; }
    field.set(k, f);
  }
  const breakdown = [...field.values()].sort((a, b) => b.n - a.n || a.best - b.best);
  const filtered = archFilter == null ? decks : decks.filter(d => d.archetype_id === archFilter);
  const standings = all || archFilter != null ? filtered : filtered.slice(0, 64);
  return (
    <div className="wrap page">
      <p className="small"><Link to={`/events?format=${ev.format}&type=${cat}`}>&larr; {ms.CATEGORY_LABEL[cat]}</Link></p>
      <div className="page-head">
        <h1>{ev.name}</h1>
        {/^https?:\/\//i.test(ev.url || '') && <a className="btn" href={ev.url} target="_blank" rel="noopener noreferrer">View original</a>}
      </div>
      <p className="muted">
        {FORMAT_LABEL[ev.format] || ev.format} · {fmtDate(ev.date)}{ev.players ? ` · ${ev.players.toLocaleString()} players` : ''} · <Tag tone={cat === 'rc' || cat === 'pro' ? 'accent' : ''}>{ms.CATEGORY_LABEL[cat]}</Tag> <Tag>{sourceLabel(ev.source)}</Tag>
      </p>
      {!decks.length && ev.meta?.live_standings?.length ? <LiveStandings ev={ev} /> : !decks.length ? <section className="panel"><p className="muted">No lists have been published for this event.</p></section> : (
        <>
          {(() => {
            const ours = decks.filter(d => d.player && watch.has(d.player.toLowerCase()));
            return ours.length > 0 && (
              <section className="panel watch-party">
                <div className="panel-head"><h2>Local watch party</h2></div>
                <TableWrap>
                  <thead><tr><th>Finish</th><th>Player</th><th>Record</th><th>Deck</th></tr></thead>
                  <tbody>
                    {ours.map(d => (
                      <tr key={d.id}>
                        <td>{d.finish ? (d.finish <= 32 ? ms.finishLabel(d.finish) : `#${d.finish}`) : <span className="muted">—</span>}</td>
                        <td className="name"><Link to={`/players/${enc(d.player)}`}><b>{d.player}</b></Link></td>
                        <td>{d.record || <span className="muted">—</span>}</td>
                        <td><Link to={listLink(d.id)}>{archName(d)}</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              </section>
            );
          })()}
          {top8.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Top {top8.length}</h2></div>
              <ol className="ev-top8 big">
                {top8.map(d => (
                  <li key={d.id}>
                    <span className="ev-fin">{ms.finishLabel(d.finish)}</span>
                    <Link to={listLink(d.id)}><b>{archName(d)}</b></Link>
                    <span className="muted">· {d.player}{d.record ? ` · ${d.record}` : ''}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {decks.length >= 16 && (
            <section className="panel">
              <div className="panel-head"><h2>The field</h2><span className="muted small">{decks.length} lists · tap a deck to filter standings</span></div>
              <TableWrap>
                <thead><tr><th>Deck</th><th className="num">Players</th><th className="num">Share</th><th className="num">Top 8</th><th>Best</th></tr></thead>
                <tbody>
                  {breakdown.slice(0, 40).map(f => (
                    <tr key={f.name} className={f.id != null && archFilter === f.id ? 'hl' : ''}>
                      <td className="name">{f.id != null ? <button className="link-btn" onClick={() => setArchFilter(x => x === f.id ? null : f.id)}>{f.name}</button> : f.name} <ColorPips colors={f.colors} /></td>
                      <td className="num">{f.n}</td>
                      <td className="num">{ms.pct(f.n / decks.length)}</td>
                      <td className="num">{f.top8 || ''}</td>
                      <td>{f.best < 9999 ? ms.finishLabel(f.best) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </section>
          )}
          <section className="panel">
            <div className="panel-head">
              <h2>Standings</h2>
              {archFilter != null && <button className="chip" onClick={() => setArchFilter(null)}>{names.get(archFilter)?.name || 'Deck'} ✕</button>}
            </div>
            <TableWrap>
              <thead><tr><th>Finish</th><th>Player</th><th>Record</th><th>Deck</th></tr></thead>
              <tbody>
                {standings.map(d => (
                  <tr key={d.id}>
                    <td>{d.finish ? (d.finish <= 32 ? ms.finishLabel(d.finish) : `#${d.finish}`) : <span className="muted">—</span>}</td>
                    <td className="name"><Link to={listLink(d.id)}>{d.player}</Link></td>
                    <td>{d.record || <span className="muted">—</span>}</td>
                    <td>{d.archetype_id != null ? <Link to={`/meta/archetype/${d.archetype_id}`}>{archName(d)}</Link> : <span className="muted">{archName(d)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            {!all && archFilter == null && filtered.length > 64 && <div className="pager"><button className="btn" onClick={() => setAll(true)}>Show all {filtered.length}</button></div>}
          </section>
        </>
      )}
    </div>
  );
}

/* ---------------- /lists/:id ---------------- */

/** A tournament list in full with copy, buy and export buttons. Used on list pages and for an archetype's winningest list. */
export function TournamentList({ id, header }: { id: string; header?: (d: { deck: ms.TDeck; ev: ms.TEvent | null; arch?: { id: number; name: string } }) => ReactNode }) {
  const { user } = useAuth();
  const { db } = useDb();
  const r = useAsync(async () => {
    const deck = await ms.deck(id);
    if (!deck) return null;
    const [ev, names] = await Promise.all([
      ms.event(deck.event_id).catch(() => null),
      ms.archetypeNames(deck.format).catch(() => new Map<number, { id: number; name: string; colors: string }>()),
    ]);
    return { deck, ev, arch: deck.archetype_id != null ? names.get(deck.archetype_id) : undefined };
  }, [id]);
  const deck = r.data?.deck;
  const conv = useMemo(() => (db && deck ? fromCounts(db, deck.main || {}, deck.side || {}, deck.commanders || []) : { entries: [], missing: [] as string[] }), [db, deck]);
  const { lines, ready, error: linesError } = useLines(conv.entries);
  const [mode, setMode] = useState<ViewMode>('text');
  const [busy, setBusy] = useState(false);
  const tArch = r.data?.arch?.name || deck?.deck_name;
  useTitle(deck && `${deck.player}'s ${tArch || 'decklist'}`);

  if (r.loading) return <Spinner />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data || !deck) return <Empty title="List not found" icon="info"><Link to="/events" className="btn primary">All tournaments</Link></Empty>;
  const { ev, arch } = r.data;
  const archName = arch?.name || deck.deck_name || 'Deck';
  const mainLines = lines.filter(l => l.b === 'main');
  const sideLines = lines.filter(l => l.b === 'side');
  const mainCount = sum(mainLines, l => l.q), sideCount = sum(sideLines, l => l.q);
  const total = sum(lines, l => (linePrice(l) || 0) * l.q);

  const copyToMine = async () => {
    if (!user) { navigate(`/login?next=${enc(location.pathname)}`); return; }
    if (!conv.entries.length) { toast('Card data is still loading. Try again in a moment.'); return; }
    if (conv.missing.length && !confirm(`${conv.missing.length} card${conv.missing.length > 1 ? 's' : ''} from this list (${conv.missing.join(', ')}) aren't in our card data and will be left out. Copy anyway?`)) return;
    setBusy(true);
    try {
      const created = await api.createDeck({ name: `${deck.player} – ${archName}`.slice(0, 80), format: deck.format, cards: conv.entries, archetype: arch?.name || '', source: `metascout:${deck.id}`, is_public: false });
      navigate(`/decks/${created.id}?edit=1`);
    } catch (e: any) { toast(e.message, 'bad'); setBusy(false); }
  };
  const buy = () => { window.open(massEntry(lines).url, '_blank', 'noopener,noreferrer'); };
  const copyList = async () => { toast((await copyText(exportList(lines, 'arena'))) ? 'List copied' : 'Couldn’t copy. Select the text and copy it by hand.', 'ok'); };

  return (
    <>
      {header?.({ deck, ev, arch })}
      <div className="filters list-actions">
        <button className="btn primary" onClick={copyToMine} disabled={busy || !ready}>{busy ? 'Copying…' : 'Copy to my decks'}</button>
        <button className="btn" onClick={buy} disabled={!ready}>Buy on TCGplayer</button>
        <button className="btn" onClick={copyList} disabled={!ready}>Copy list</button>
        {/^https?:\/\//i.test(deck.url || '') && <a className="btn ghost" href={deck.url} target="_blank" rel="noopener noreferrer">View original</a>}
        <span className="grow" />
        <Segmented label="View" value={mode === 'visual' ? 'visual' : 'text'} onChange={v => setMode(v)} options={[{ value: 'text', label: 'Text' }, { value: 'visual', label: 'Pictures' }]} />
      </div>
      {conv.missing.length > 0 && (
        <div className="notice warn" role="alert"><span>These cards weren’t found in our card data and are left out: {conv.missing.join(', ')}.</span></div>
      )}
      {linesError && <ErrorBox error={linesError} />}
      {!ready && !linesError ? <Spinner label="Loading cards…" /> : (
        <>
          <div className="list-total muted">{mainCount} main · {sideCount} sideboard · <b>{money(total)}</b> on TCGplayer</div>
          <div className="list-boards">
            <section>
              <h3 className="side-head">Main deck <span className="count">{mainCount}</span></h3>
              {mainLines.length ? <DeckView mode={mode} lines={mainLines} format={deck.format} group="type" sort="mv" onOpen={previewLine} /> : <p className="muted">No main deck cards.</p>}
            </section>
            {sideLines.length > 0 && (
              <section>
                <h3 className="side-head">Sideboard <span className="count">{sideCount}</span></h3>
                <DeckView mode={mode} lines={sideLines} format={deck.format} group="none" sort="mv" onOpen={previewLine} />
              </section>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function TournamentDeckPage({ id }: { id: string }) {
  return (
    <div className="wrap page">
      <TournamentList id={id} header={({ deck, ev, arch }) => (
        <>
          <p className="small"><Link to={ev ? `/events/${enc(ev.id)}` : `/events?format=${deck.format}`}>&larr; {ev ? ev.name : 'Tournaments'}</Link></p>
          <div className="page-head">
            <div>
              <h1>{deck.deck_name || arch?.name || 'Tournament list'}</h1>
              <p className="muted list-byline">
                by <b>{deck.player}</b> · {FORMAT_LABEL[deck.format] || deck.format}
                {arch && <> · <Link to={`/meta/archetype/${arch.id}`}>{arch.name}</Link></>}
                {ev && <> · <Link to={eventLink(ev.id)}>{ev.name}</Link></>}
                {' '}· {fmtDate(deck.date)}
                {deck.finish ? <> · {ms.finishLabel(deck.finish)}</> : null}
                {deck.record ? <> · {deck.record}</> : null}
                {' '}· <Tag>{sourceLabel(deck.source)}</Tag>
              </p>
            </div>
          </div>
        </>
      )} />
    </div>
  );
}
