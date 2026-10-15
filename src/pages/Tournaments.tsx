// Tournament results: the metagame, archetypes, events and individual tournament lists (data from MetaScout).
import { useMemo, useState, type ReactNode } from 'react';
import { Link, navigate, setQuery, useRoute } from '../router';
import { pref, setPref, toast, useAuth, useDb } from '../state';
import { Empty, ErrorBox, Segmented, Spinner, Tag, copyText, useAsync, useDebounced } from '../components/ui';
import { ColorPips } from '../components/DeckTile';
import { DeckView, type ViewMode } from '../components/deck/Views';
import { useLines } from '../hooks';
import * as ms from '../lib/metascout';
import * as api from '../lib/api';
import { findCard, type Db } from '../lib/data';
import { fromCounts } from '../lib/convert';
import { ago, fmtDate, linePrice, money, sum } from '../lib/cards';
import { massEntry } from '../lib/tcgplayer';
import { exportList } from '../lib/decklist';
import { FORMAT_LABEL, type Format } from '../lib/types';

/* ---------------- shared bits ---------------- */

const enc = encodeURIComponent;
const listLink = (id: string) => `/lists/${enc(id)}`;
const eventLink = (id: string) => `/events/${enc(id)}`;
const sourceLabel = (s: string) => ms.SOURCE_LABEL[s] || s;

function useFormat(): [Format, (f: Format) => void] {
  const { query } = useRoute();
  const q = query.get('format') as Format | null;
  const saved = pref<string>('metaFormat', 'modern');
  const f: Format = q && ms.META_FORMATS.includes(q) ? q : ms.META_FORMATS.includes(saved as Format) ? (saved as Format) : 'modern';
  return [f, (next: Format) => { setPref('metaFormat', next); setQuery({ format: next }); }];
}

function FormatTabs({ value, onChange }: { value: Format; onChange: (f: Format) => void }) {
  return (
    <div className="tabs-scroll" role="tablist" aria-label="Format">
      <div className="tabs">
        {ms.META_FORMATS.map(f => (
          <button key={f} role="tab" aria-selected={value === f} className={value === f ? 'on' : ''} onClick={() => onChange(f)}>{FORMAT_LABEL[f]}</button>
        ))}
      </div>
    </div>
  );
}

/** A card name that shows the card image on hover (and on touch-hold where supported). */
function CardName({ name, db }: { name: string; db: Db | null }) {
  const c = db ? findCard(db, name) : undefined;
  return <span className="card-name" data-preview={c?.d || undefined}>{name}</span>;
}

function TableWrap({ children }: { children: ReactNode }) {
  return <div className="tbl-wrap"><table className="data-table">{children}</table></div>;
}

function Delta({ value }: { value: number }) {
  const pts = value * 100;
  if (Math.abs(pts) < 0.05) return <span className="muted">0.0</span>;
  return <span className={pts > 0 ? 'delta up' : 'delta down'}>{pts > 0 ? '+' : ''}{pts.toFixed(1)}</span>;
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

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>Metagame</h1>
        {m.data && <span className="meta-stats">Updated {ago(m.data.updated_at)}</span>}
      </div>
      <FormatTabs value={format} onChange={setFormat} />
      <div className="filters">
        <Segmented label="Time window" value={win} onChange={v => setQuery({ window: v === '30' ? null : v })}
          options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} />
        <Segmented label="Source" value={src} onChange={v => setQuery({ src: v === 'all' ? null : v })}
          options={[{ value: 'all', label: 'All' }, { value: 'paper', label: 'Paper' }, { value: 'online', label: 'Online' }]} />
      </div>

      {m.loading ? <Spinner /> : m.error ? <ErrorBox error={m.error} onRetry={m.reload} /> : !m.data || !snap || !rows.length ? (
        <Empty title={`No ${FORMAT_LABEL[format]} results yet`} icon="info"><p className="muted">Nothing has been reported for this format and filter lately. Try a longer window or another source.</p></Empty>
      ) : (
        <section className="panel">
          <div className="panel-head">
            <h2>{FORMAT_LABEL[format]} archetypes</h2>
            <span className="meta-stats">{snap.decks.toLocaleString()} decks · {snap.events.toLocaleString()} events</span>
          </div>
          <TableWrap>
            <thead><tr><th>Archetype</th><th>Colors</th><th>Share</th><th className="num">Change</th><th className="num">Decks</th><th className="num">Top 8s</th><th className="num">Wins</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id ?? `other-${i}`}>
                  <td className="name">{r.id != null ? <Link to={`/meta/archetype/${r.id}`}>{r.name}</Link> : <span className="muted">{r.name}</span>}</td>
                  <td><ColorPips colors={r.colors} /></td>
                  <td><span className="share"><span className="share-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, (r.share / maxShare) * 100)}%` }} /></span><b>{ms.pct(r.share)}</b></span></td>
                  <td className="num"><Delta value={r.delta} /></td>
                  <td className="num">{r.count}</td>
                  <td className="num">{r.top8}</td>
                  <td className="num">{r.wins}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <p className="panel-foot">Change is in percentage points compared with the period before.</p>
        </section>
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
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  const a = r.data?.data;
  if (!a) return <div className="wrap page"><Empty title="Archetype not found" icon="info"><Link to="/meta" className="btn primary">Back to the metagame</Link></Empty></div>;

  const build = async () => {
    if (!user) { navigate(`/login?next=${enc(location.pathname)}`); return; }
    if (!db) { toast('Card data is still loading. Try again in a moment.'); return; }
    const main: Record<string, number> = {};
    for (const s of a.main || []) if (s.incl >= 0.5 && Math.round(s.avg) >= 1) main[s.card] = Math.round(s.avg);
    const conv = fromCounts(db, main, {});
    if (!conv.entries.length) { toast('Not enough data to build an average list.', 'bad'); return; }
    setBusy(true);
    try {
      const deck = await api.createDeck({ name: `${a.name} (average)`.slice(0, 80), format: a.format, cards: conv.entries, source: `metascout:arch:${a.id}`, is_public: false });
      navigate(`/decks/${deck.id}?edit=1`);
    } catch (e: any) { toast(e.message, 'bad'); setBusy(false); }
  };

  const decks = a.decks || [];
  const shown = more ? decks : decks.slice(0, 20);
  return (
    <div className="wrap page">
      <p className="small"><Link to={`/meta?format=${a.format}`}>&larr; {FORMAT_LABEL[a.format] || a.format} metagame</Link></p>
      <div className="page-head">
        <h1>{a.name} <ColorPips colors={a.colors} /></h1>
        <button className="btn primary" onClick={build} disabled={busy}>{busy ? 'Building…' : 'Build from the average list'}</button>
      </div>

      <div className="arch-summary panel">
        <div><div className="muted small">Metagame share (30 days)</div><div className="big-stat">{ms.pct(a.share30)}</div></div>
        <div><div className="muted small">Decks (60 days)</div><div className="big-stat">{a.count60}</div></div>
        <div className="grow"><div className="muted small">Share by week</div><Sparkline points={a.trend || []} /></div>
      </div>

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

export function EventsPage() {
  const [format, setFormat] = useFormat();
  const t = useAsync(() => ms.top(format), [format]);
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 350);
  const search = useAsync(() => (dq.length >= 3 ? ms.playerDecks(dq) : Promise.resolve(null)), [dq]);
  const data = t.data?.data;

  return (
    <div className="wrap page">
      <div className="page-head"><h1>Tournaments</h1>{t.data && <span className="meta-stats">Updated {ago(t.data.updated_at)}</span>}</div>
      <FormatTabs value={format} onChange={setFormat} />

      <section className="panel">
        <label className="field"><span>Find a player</span>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Type at least 3 letters of a player name" autoComplete="off" />
        </label>
        {dq.length > 0 && dq.length < 3 && <p className="muted small">Keep typing…</p>}
        {dq.length >= 3 && (search.loading ? <Spinner /> : search.error ? <ErrorBox error={search.error} onRetry={search.reload} /> : !search.data?.length ? (
          <p className="muted">No lists found for “{dq}”.</p>
        ) : (
          <TableWrap>
            <thead><tr><th>Player</th><th>Deck</th><th>Format</th><th>Date</th><th>Finish</th><th>Record</th><th>Source</th></tr></thead>
            <tbody>
              {search.data.map(d => (
                <tr key={d.id}>
                  <td className="name"><Link to={listLink(d.id)}>{d.player}</Link></td>
                  <td>{d.deck_name || <span className="muted">—</span>}</td>
                  <td>{FORMAT_LABEL[d.format] || d.format}</td>
                  <td>{fmtDate(d.date)}</td>
                  <td>{ms.finishLabel(d.finish) || <span className="muted">—</span>}</td>
                  <td>{d.record || <span className="muted">—</span>}</td>
                  <td><Tag>{sourceLabel(d.source)}</Tag></td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ))}
      </section>

      {t.loading ? <Spinner /> : t.error ? <ErrorBox error={t.error} onRetry={t.reload} /> : !data || (!data.events?.length && !data.leagues?.length) ? (
        <Empty title={`No recent ${FORMAT_LABEL[format]} tournaments`} icon="info"><p className="muted">Check back soon or try another format.</p></Empty>
      ) : (
        <>
          <h2>Recent events</h2>
          {!data.events?.length ? <p className="muted">No events in the last two weeks.</p> : data.events.map(e => (
            <section className="panel event-card" key={e.id}>
              <div className="panel-head">
                <h3><Link to={eventLink(e.id)}>{e.name}</Link></h3>
                <span className="muted small">{fmtDate(e.date)} · {e.players} players · <Tag>{sourceLabel(e.source)}</Tag></span>
              </div>
              <ul className="plain-list">
                {e.decks.map(d => (
                  <li key={d.id} className="event-deck">
                    <span className="finish">{ms.finishLabel(d.finish)}</span>
                    {d.archId != null ? <Link to={`/meta/archetype/${d.archId}`}>{d.archName}</Link> : <span>{d.archName}</span>}
                    <span className="muted">played by</span>
                    <Link to={listLink(d.id)}>{d.player}</Link>
                    {d.record && <span className="muted small">{d.record}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <h2>5-0 league lists</h2>
          {!data.leagues?.length ? <p className="muted">No league lists in the last few days.</p> : (
            <section className="panel">
              <TableWrap>
                <thead><tr><th>Player</th><th>Archetype</th><th>Date</th></tr></thead>
                <tbody>
                  {data.leagues.map(l => (
                    <tr key={l.id}>
                      <td className="name"><Link to={listLink(l.id)}>{l.player}</Link></td>
                      <td>{l.archId != null ? <Link to={`/meta/archetype/${l.archId}`}>{l.archName}</Link> : l.archName}</td>
                      <td>{fmtDate(l.date)}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/* ---------------- /events/:id ---------------- */

export function EventPage({ id }: { id: string }) {
  const r = useAsync(async () => {
    const ev = await ms.event(id);
    if (!ev) return null;
    const [decks, names] = await Promise.all([ms.eventDecks(id), ms.archetypeNames(ev.format).catch(() => new Map<number, { id: number; name: string; colors: string }>())]);
    return { ev, decks, names };
  }, [id]);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  if (!r.data) return <div className="wrap page"><Empty title="Event not found" icon="info"><Link to="/events" className="btn primary">All tournaments</Link></Empty></div>;
  const { ev, decks, names } = r.data;
  return (
    <div className="wrap page">
      <p className="small"><Link to={`/events?format=${ev.format}`}>&larr; Tournaments</Link></p>
      <div className="page-head">
        <h1>{ev.name}</h1>
        {/^https?:\/\//i.test(ev.url || '') && <a className="btn" href={ev.url} target="_blank" rel="noopener noreferrer">View original</a>}
      </div>
      <p className="muted">
        {FORMAT_LABEL[ev.format] || ev.format} · {fmtDate(ev.date)} · {ev.players} players · <Tag>{sourceLabel(ev.source)}</Tag>
      </p>
      <section className="panel">
        {!decks.length ? <p className="muted">No lists have been published for this event.</p> : (
          <TableWrap>
            <thead><tr><th>Finish</th><th>Player</th><th>Record</th><th>Archetype</th></tr></thead>
            <tbody>
              {decks.map(d => {
                const a = d.archetype_id != null ? names.get(d.archetype_id) : undefined;
                return (
                  <tr key={d.id}>
                    <td>{d.finish ? ms.finishLabel(d.finish) : <span className="muted">—</span>}</td>
                    <td className="name"><Link to={listLink(d.id)}>{d.player}</Link></td>
                    <td>{d.record || <span className="muted">—</span>}</td>
                    <td>{d.archetype_id != null ? <Link to={`/meta/archetype/${d.archetype_id}`}>{a?.name || d.deck_name || 'Archetype'}</Link> : <span className="muted">{d.deck_name || 'Unclassified'}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </section>
    </div>
  );
}

/* ---------------- /lists/:id ---------------- */

export function TournamentDeckPage({ id }: { id: string }) {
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
  const conv = useMemo(() => (db && deck ? fromCounts(db, deck.main || {}, deck.side || {}) : { entries: [], missing: [] as string[] }), [db, deck]);
  const { lines, ready, error: linesError } = useLines(conv.entries);
  const [mode, setMode] = useState<ViewMode>('text');
  const [busy, setBusy] = useState(false);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  if (!r.data || !deck) return <div className="wrap page"><Empty title="List not found" icon="info"><Link to="/events" className="btn primary">All tournaments</Link></Empty></div>;
  const { ev, arch } = r.data;

  const title = deck.deck_name || arch?.name || 'Tournament list';
  const archName = arch?.name || deck.deck_name || 'Deck';
  const mainLines = lines.filter(l => l.b === 'main');
  const sideLines = lines.filter(l => l.b === 'side');
  const mainCount = sum(mainLines, l => l.q), sideCount = sum(sideLines, l => l.q);
  const total = sum(lines, l => (linePrice(l) || 0) * l.q);

  const copyToMine = async () => {
    if (!user) { navigate(`/login?next=${enc(location.pathname)}`); return; }
    if (!conv.entries.length) return;
    setBusy(true);
    try {
      const created = await api.createDeck({ name: `${deck.player} – ${archName}`.slice(0, 80), format: deck.format, cards: conv.entries, source: `metascout:${deck.id}`, is_public: false });
      navigate(`/decks/${created.id}?edit=1`);
    } catch (e: any) { toast(e.message, 'bad'); setBusy(false); }
  };
  const buy = () => { window.open(massEntry(lines).url, '_blank', 'noopener,noreferrer'); };
  const copyList = async () => { toast((await copyText(exportList(lines, 'arena'))) ? 'List copied' : 'Couldn’t copy. Select the text and copy it by hand.', 'ok'); };

  return (
    <div className="wrap page">
      <p className="small"><Link to={`/meta?format=${deck.format}`}>&larr; {FORMAT_LABEL[deck.format] || deck.format} metagame</Link></p>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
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
          <div className="list-total muted">
            {mainCount} main · {sideCount} sideboard · <b>{money(total)}</b> on TCGplayer
          </div>
          <section className="panel">
            <div className="panel-head"><h2>Main deck <span className="count">{mainCount}</span></h2></div>
            {mainLines.length ? <DeckView mode={mode} lines={mainLines} format={deck.format} group="type" sort="mv" /> : <p className="muted">No main deck cards.</p>}
          </section>
          {sideLines.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>Sideboard <span className="count">{sideCount}</span></h2></div>
              <DeckView mode={mode} lines={sideLines} format={deck.format} group="type" sort="mv" />
            </section>
          )}
        </>
      )}
    </div>
  );
}
