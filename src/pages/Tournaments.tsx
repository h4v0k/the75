// Tournament results: the metagame, archetypes, events and individual tournament lists (data from MetaScout).
import { archetypePath } from '../lib/slug';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, navigate, setQuery, useRoute } from '../router';
import { pref, setPref, toast, useAuth, useDb } from '../state';
import { Empty, ErrorBox, Segmented, Spinner, Tag, copyText, useAsync, useDebounced } from '../components/ui';
import { ColorPips } from '../components/DeckTile';
import { MatchupMatrix } from '../components/MatchupMatrix';
import { EmbedCode } from '../components/deck/DeckModals';
import { eventMatrix } from '../lib/matrix';
import { DeckView, type ViewMode } from '../components/deck/Views';
import { RotationBar, useRotation } from '../components/deck/Rotation';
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
import { t, tn } from '../lib/i18n';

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
    <div className="tabs-scroll" role="tablist" aria-label={t('Format')}>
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

/** `compact`: fits a phone at large text sizes (no minimum width, tight cells, names wrap, records never break). */
export function TableWrap({ children, compact }: { children: ReactNode; compact?: boolean }) {
  return <div className="tbl-wrap"><table className={compact ? 'data-table compact' : 'data-table'}>{children}</table></div>;
}

/** Stock-ticker style change: ▲ +1.2 pp in green, ▼ −0.8 pp in red (percentage points vs the period before). */
export function Delta({ value }: { value: number | null | undefined }) {
  if (value == null || !isFinite(value)) return <span className="trend flat">—</span>;
  const pts = value * 100;
  if (Math.abs(pts) < 0.05) return <span className="trend flat" aria-label={t('no change')}>▶ 0.0 pp</span>;
  const up = pts > 0;
  return <span className={`trend ${up ? 'up' : 'down'}`} aria-label={up ? t('up {n} percentage points', { n: Math.abs(pts).toFixed(1) }) : t('down {n} percentage points', { n: Math.abs(pts).toFixed(1) })}>{up ? '▲ +' : '▼ −'}{Math.abs(pts).toFixed(1)} pp</span>;
}

/** A scrolling band of the top decks, like a stock ticker. Pauses on hover or touch; holds still if the phone asks for less motion. */
function Ticker({ rows }: { rows: ms.ArchShare[] }) {
  const items = rows.filter(r => r.id != null).slice(0, 16);
  if (items.length < 3) return null;
  const strip = (hidden: boolean) => (
    <div className="ticker-strip" aria-hidden={hidden || undefined}>
      {items.map(r => (
        <Link key={r.id} to={archetypePath(r.id, r.name)} className="tick" tabIndex={hidden ? -1 : undefined}>
          <span className="tick-name">{r.name}</span>
          <span className="tick-share">{ms.pct(r.share)}</span>
          <Delta value={r.delta} />
        </Link>
      ))}
    </div>
  );
  return (
    <div className="ticker" role="region" aria-label={t('Top decks and their change')}>
      <div className="ticker-track" style={{ ['--dur' as any]: `${Math.max(30, items.length * 5)}s` }}>{strip(false)}{strip(true)}</div>
    </div>
  );
}

function Sparkline({ points }: { points: { week: string; share: number }[] }) {
  if (points.length < 2) return <span className="muted small">{t('Not enough history yet')}</span>;
  const w = 220, h = 48, pad = 4;
  const max = Math.max(...points.map(p => p.share)) || 1;
  const x = (i: number) => pad + (i * (w - pad * 2)) / (points.length - 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.share).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t('Share over time, from {from} to {to}', { from: ms.pct(points[0].share), to: ms.pct(last.share) })}>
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
      {list.length ? <ol>{list.map(r => <li key={r.id}><Link to={archetypePath(r.id, r.name)}>{r.name}</Link><span className="mv-right"><span className="muted">{ms.pct(r.share)}</span> <Delta value={r.delta} /></span></li>)}</ol> : <p className="muted small">{t('None this period.')}</p>}
    </div>
  );
  return <section className="panel movers">{col(t('Biggest gainers'), up)}{col(t('Biggest drops'), down)}</section>;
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
  useTitle(t('{format} metagame', { format: FORMAT_LABEL[format] || format }));

  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>{t('Metagame')}</h1>
        {m.data && <span className="meta-stats">{t('Updated {when}', { when: ago(m.data.updated_at) })}</span>}
      </div>
      <FormatTabs value={format} onChange={setFormat} />
      <p className="small"><Link to={`/reports/${format}/latest`}>{t("This week's {format} meta report", { format: FORMAT_LABEL[format] })} &rarr;</Link></p>
      <div className="filters">
        <Segmented label={t('Time window')} value={win} onChange={v => setQuery({ window: v === '30' ? null : v })}
          options={[{ value: '7', label: t('Last 7 days') }, { value: '30', label: t('Last 30 days') }]} />
        <Segmented label={t('Source')} value={src} onChange={v => setQuery({ src: v === 'all' ? null : v })}
          options={[{ value: 'all', label: t('All') }, { value: 'paper', label: t('Paper') }, { value: 'online', label: t('Online') }]} />
      </div>

      {m.loading ? <Spinner /> : m.error ? <ErrorBox error={m.error} onRetry={m.reload} /> : !m.data || !snap || !rows.length ? (
        <Empty title={t('No {format} results yet', { format: FORMAT_LABEL[format] })} icon="info"><p className="muted">{t('Nothing has been reported for this format and filter lately. Try a longer window or another source.')}</p></Empty>
      ) : (
        <>
          <Ticker rows={rows} />
          <MoversRow rows={rows} />
          <section className="panel">
            <div className="panel-head">
              <h2>{t('{format} archetypes', { format: FORMAT_LABEL[format] })}</h2>
              <span className="meta-stats">{t('{decks} decks · {events} events', { decks: snap.decks.toLocaleString(), events: snap.events.toLocaleString() })}</span>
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
                    <div className="q-bar" role="img" aria-label={t('Share {pct}', { pct: ms.pct(r.share) })}><i style={{ width: `${Math.max(1.5, (r.share / maxShare) * 100)}%` }} /></div>
                    <div className="q-stats">
                      <Delta value={r.delta} />
                      <span><small>{t('Decks')}</small><b>{r.count}</b></span>
                      <span><small>{t('Top 8')}</small><b>{r.top8}</b></span>
                      <span><small>{t('1st')}</small><b>{r.wins}</b></span>
                    </div>
                  </>
                );
                return r.id != null
                  ? <Link key={r.id} to={archetypePath(r.id, r.name)} className="quote">{body}</Link>
                  : <div key={`other-${i}`} className="quote other">{body}</div>;
              })}
            </div>
            <p className="panel-foot">{t('▲▼ is the change in metagame share, in percentage points, against the {days} days before.', { days: win })}</p>
          </section>
        </>
      )}

      <BreakoutsSection format={format} db={db} />
      <details className="panel meta-embed">
        <summary>{t('Embed on a website')}</summary>
        <EmbedCode src={`/embed/meta/${format}`} href={`/meta?format=${format}`} height={470} title={t('{format} metagame', { format: FORMAT_LABEL[format] || format }) + ' · the75'}
          note={t('Paste this into a blog post, store page or forum that allows HTML. It shows the top 10 decks, kept up to date.')} />
      </details>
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
      <h2>{t('Breakouts')}</h2>
      <div className="breakout-grid">
        {!!d.newArchetypes?.length && (
          <div className="panel">
            <div className="panel-head"><h3>{t('New archetypes')}</h3></div>
            <ul className="plain-list">
              {d.newArchetypes.map(a => (
                <li key={a.id}>
                  <Link to={archetypePath(a.id, a.name)}>{a.name}</Link> <ColorPips colors={a.colors} />
                  <div className="muted small">{t('First seen {date}', { date: fmtDate(a.firstSeen) })} · {tn(a.count, '{n} deck', '{n} decks')} · {t('best finish {finish}', { finish: ms.finishLabel(a.bestFinish) || '—' })} · <Link to={listLink(a.deckId)}>{t('see a list')}</Link></div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!d.rising?.length && (
          <div className="panel">
            <div className="panel-head"><h3>{t('Rising')}</h3></div>
            <ul className="plain-list">
              {d.rising.map(a => (
                <li key={a.id}>
                  <Link to={archetypePath(a.id, a.name)}>{a.name}</Link> <Delta value={a.delta} />
                  <div className="muted small">{t('{from} to {to} this week', { from: ms.pct(a.sharePrev), to: ms.pct(a.share7) })} · {t('{n} decks', { n: a.count7 })}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!d.newCards?.length && (
          <div className="panel">
            <div className="panel-head"><h3>{t('New cards')}</h3></div>
            <ul className="plain-list">
              {d.newCards.map(c => (
                <li key={c.card}>
                  <b><CardName name={c.card} db={db} /></b>
                  <div className="muted small">{t('First seen {date}', { date: fmtDate(c.firstSeen) })} · {tn(c.decks, '{n} deck', '{n} decks')}{c.top8 ? ` · ${t('{n} top 8', { n: c.top8 })}` : ''}{c.archetypes?.length ? ` · ${c.archetypes.join(', ')}` : ''}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!d.spicy?.length && (
          <div className="panel">
            <div className="panel-head"><h3>{t('Spicy cards')}</h3></div>
            <ul className="plain-list">
              {d.spicy.map((c, i) => (
                <li key={`${c.card}-${i}`}>
                  <b><CardName name={c.card} db={db} /></b> {t('in')} <Link to={archetypePath(c.archId, c.archName)}>{c.archName}</Link>
                  <div className="muted small">{t('Only {pct} play it', { pct: ms.pct(c.incl, 0) })} · <Link to={listLink(c.deckId)}>{c.player}</Link>, {t('{finish} at {event}', { finish: ms.finishLabel(c.finish) || t('played'), event: c.event })}</div>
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
  const { db } = useDb();
  const r = useAsync(() => ms.archetype(id), [id]);
  const ranked = useAsync(() => ms.winningLists(id, 60), [id]);
  const [pick, setPick] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [recentMode, setRecentMode] = useState<'top8' | 'all'>('top8');
  const ad = r.data?.data;
  useTitle(ad && t('{name} · {format} deck', { name: ad.name, format: FORMAT_LABEL[ad.format] || ad.format }));
  // /meta/archetype/295 (or a name it had before) settles on its full address, /meta/archetype/295-boros-energy-modern.
  const { path } = useRoute();
  useEffect(() => { if (ad && path !== archetypePath(id, ad.name, ad.format)) navigate(archetypePath(id, ad.name, ad.format) + location.search, { replace: true }); }, [ad?.name, ad?.format, id]);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  const a = r.data?.data;
  if (!a) return <div className="wrap page"><Empty title={t('Archetype not found')} icon="info"><Link to="/meta" className="btn primary">{t('Back to the metagame')}</Link></Empty></div>;

  const decks = a.decks || [];
  const shown = more ? decks : decks.slice(0, 20);
  return (
    <div className="wrap page">
      <p className="small"><Link to={`/meta?format=${a.format}`}>&larr; {t('{format} metagame', { format: FORMAT_LABEL[a.format] || a.format })}</Link></p>
      <div className="page-head">
        <h1>{a.name} <ColorPips colors={a.colors} /></h1>
      </div>

      <div className="arch-summary panel">
        <div><div className="muted small">{t('Metagame share (30 days)')}</div><div className="big-stat">{ms.pct(a.share30)}</div></div>
        <div><div className="muted small">{t('Decks (60 days)')}</div><div className="big-stat">{a.count60}</div></div>
        <div className="grow"><div className="muted small">{t('Share by week')}</div><Sparkline points={a.trend || []} /></div>
      </div>

      {ranked.loading ? <Spinner label={t('Finding the winningest list…')} /> : ranked.error ? <ErrorBox error={ranked.error} onRetry={ranked.reload} /> : ranked.data?.length ? (() => {
        const lists = ranked.data!;
        const cur = lists.find(l => l.id === pick) || lists[0];
        const best = cur === lists[0];
        return (
          <>
            <section className="panel win-list">
              <div className="panel-head">
                <div>
                  <p className="kicker">{best ? t('Best recent list') : t('Selected list')}</p>
                  <h2>{t('{finish} at', { finish: ms.finishLabel(cur.finish) })} <Link to={eventLink(cur.event.id)}>{cur.event.name}</Link></h2>
                  <p className="muted small">{cur.player}{cur.record ? ` · ${cur.record}` : ''} · {cur.event.players ? `${t('{n} players', { n: cur.event.players.toLocaleString() })} · ` : ''}{fmtDate(cur.date)} · {ms.CATEGORY_LABEL[cur.category]}</p>
                </div>
                {!best && <button className="btn small" onClick={() => setPick(null)}>{t('Back to the best recent list')}</button>}
              </div>
              <TournamentList id={cur.id} />
              <p className="muted small">{t('Ranked by finish, field size, event level (Pro events, then RCs, large paper, local paper and MTGO) and how recent it is: a list counts half as much every 10 days.')}</p>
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
                      <h2>{t('Recent strong lists')}</h2>
                      <p className="muted small">{t('Newest first. Top 8 finishes are marked.')}</p>
                    </div>
                    {!!top8.length && top8.length < recent.length && (
                      <Segmented label={t('Finishes shown')} value={mode} onChange={setRecentMode}
                        options={[{ value: 'top8', label: t('Top 8 ({n})', { n: top8.length }) }, { value: 'all', label: t('All ({n})', { n: recent.length }) }]} />
                    )}
                  </div>
                  <TableWrap>
                    <thead><tr><th>{t('Date')}</th><th>{t('Finish')}</th><th>{t('Event')}</th><th className="num">{t('Players')}</th><th>{t('Player')}</th></tr></thead>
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
        <CardStatsPanel title={t('Main deck')} stats={a.main} db={db} />
        <CardStatsPanel title={t('Sideboard')} stats={a.side} db={db} />
      </div>

      <section className="panel">
        <div className="panel-head"><h2>{t('Recent lists')}</h2></div>
        {!decks.length ? <p className="muted">{t('No lists yet.')}</p> : (
          <>
            <TableWrap>
              <thead><tr><th>{t('Player')}</th><th>{t('Event')}</th><th>{t('Date')}</th><th>{t('Finish')}</th><th>{t('Record')}</th><th>{t('Source')}</th></tr></thead>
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
            {decks.length > 20 && <div className="pager"><button className="btn" onClick={() => setMore(m => !m)}>{more ? t('Show fewer') : t('Show all {n}', { n: decks.length })}</button></div>}
          </>
        )}
      </section>

      {!!a.spicy?.length && (
        <section className="panel">
          <div className="panel-head"><h2>{t('Spicy cards')}</h2></div>
          <p className="muted small">{t('Unusual choices that showed up in strong finishes.')}</p>
          <ul className="plain-list">
            {a.spicy.map((c, i) => (
              <li key={`${c.card}-${i}`}>
                <b><CardName name={c.card} db={db} /></b> <span className="muted">({t('{pct} play it', { pct: ms.pct(c.incl, 0) })})</span>
                <div className="muted small"><Link to={listLink(c.deckId)}>{c.player}</Link>, {t('{finish} at {event}', { finish: ms.finishLabel(c.finish) || t('played'), event: c.event })} · {fmtDate(c.date)}</div>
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
      {!stats?.length ? <p className="muted">{t('No data.')}</p> : (
        <TableWrap>
          <thead><tr><th>{t('Card')}</th><th className="num">{t('In decks')}</th><th className="num">{t('Avg copies')}</th></tr></thead>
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
      <div className="page-head"><h1>{t('Tournaments')}</h1><span className="muted small">{t('MTGO and paper results via MetaScout')}</span></div>
      <div className="tabs-scroll" role="tablist" aria-label={t('Format')}>
        <div className="tabs">
          {(['all', ...ms.TOURNAMENT_FORMATS] as EvFormat[]).map(f => (
            <button key={f} role="tab" aria-selected={format === f} className={format === f ? 'on' : ''} onClick={() => setFormat(f)}>{f === 'all' ? t('All formats') : FORMAT_LABEL[f]}</button>
          ))}
        </div>
      </div>
      <div className="ev-cats" role="tablist" aria-label={t('Event type')}>
        {CATS.map(c => (
          <button key={c} role="tab" aria-selected={cat === c} className={`ev-cat ${cat === c ? 'on' : ''}`} onClick={() => { setShown(30); setQuery({ type: c }); }}>
            <span>{ms.CATEGORY_LABEL[c]}</span><b>{ev.data ? counts[c].length : '…'}</b>
          </button>
        ))}
      </div>
      <div className="ev-sub">
        <p className="muted small">{ms.CATEGORY_ABOUT[cat]}</p>
        <Segmented label={t('Period')} value={days} onChange={d => { setShown(30); setQuery({ days: d === '60' ? null : d }); }} options={[{ value: '30', label: t('30 days') }, { value: '60', label: t('60 days') }, { value: '120', label: t('120 days') }]} />
      </div>

      {ev.loading ? <Spinner /> : ev.error ? <ErrorBox error={ev.error} onRetry={ev.reload} /> : !list.length ? (
        <Empty title={t('No {type} in the last {days} days', { type: ms.CATEGORY_LABEL[cat].toLowerCase(), days })} icon="info"><p className="muted">{t('Try a longer period, another event type or another format.')}</p></Empty>
      ) : (
        <div className="ev-list">
          {page.map(e => {
            const top = e.lists_loading ? [] : winners.data?.byEvent.get(e.id) || [];
            const arch = (d: { archetype_id: number | null; deck_name: string }) => (d.archetype_id != null && winners.data?.names.get(d.archetype_id)?.name) || d.deck_name || t('Unclassified');
            const win = top.find(d => d.finish === 1);
            const rest = top.filter(d => d !== win && (d.finish || 99) <= 8);
            return (
              <article key={e.id} className={`panel ev-card ${cat}`}>
                <div className="ev-head">
                  <h3><Link to={eventLink(e.id)}>{e.name}</Link></h3>
                  <div className="ev-meta">
                    <span>{fmtDate(e.date)}</span>
                    {e.players > 0 && <span>{t('{n} players', { n: e.players.toLocaleString() })}</span>}
                    {format === 'all' && <Tag>{FORMAT_LABEL[e.format] || e.format}</Tag>}
                    <Tag tone={cat === 'rc' || cat === 'pro' ? 'accent' : ''}>{ms.CATEGORY_SHORT[cat]}</Tag>
                  </div>
                </div>
                {win && (
                  <p className="ev-winner"><span className="ev-fin">{t('1st')}</span> <Link to={listLink(win.id)}><b>{arch(win)}</b></Link> <span className="muted">{t('by {player}', { player: win.player })}</span></p>
                )}
                {rest.length > 0 && (
                  <ul className="ev-top8">
                    {rest.slice(0, 7).map(d => <li key={d.id}><span className="ev-fin">{ms.finishLabel(d.finish)}</span> <Link to={listLink(d.id)}>{arch(d)}</Link> <span className="muted">· {d.player}</span></li>)}
                  </ul>
                )}
                {!win && !winners.loading && (e.lists_loading
                  ? <p className="muted small"><Tag tone="info">{t('Lists loading')}</Tag> {t('Decklists are out; the results appear here in a few minutes.')}</p>
                  : e.standings_round
                  ? <p className="muted small"><Tag tone="warn">{e.status === 'done' ? t('Lists pending') : t('Live')}</Tag> {t('Standings after round {n}; decklists aren’t public yet.', { n: e.standings_round })}</p>
                  : <p className="muted small">{t('Standings not published yet.')}</p>)}
              </article>
            );
          })}
          {list.length > shown && <div className="pager"><button className="btn" onClick={() => setShown(n => n + 30)}>{t('Show more ({n} left)', { n: list.length - shown })}</button></div>}
        </div>
      )}

      {cat === 'online' && leagues.data?.data.leagues?.length ? (
        <section className="panel">
          <div className="panel-head"><h2>{t('5-0 league lists')}</h2></div>
          <TableWrap>
            <thead><tr><th>{t('Player')}</th><th>{t('Archetype')}</th><th>{t('Date')}</th></tr></thead>
            <tbody>
              {leagues.data.data.leagues.map(l => (
                <tr key={l.id}>
                  <td className="name"><Link to={listLink(l.id)}>{l.player}</Link></td>
                  <td>{l.archId != null ? <Link to={archetypePath(l.archId, l.archName)}>{l.archName}</Link> : l.archName}</td>
                  <td>{fmtDate(l.date)}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </section>
      ) : null}

      <section className="panel" id="find-player">
        <label className="field"><span>{t('Find a player')}</span>
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('Type at least 3 letters of a player name')} autoComplete="off" />
        </label>
        {dq.length > 0 && dq.length < 3 && <p className="muted small">{t('Keep typing…')}</p>}
        {dq.length >= 3 && (search.loading ? <Spinner /> : search.error ? <ErrorBox error={search.error} onRetry={search.reload} /> : !search.data?.length ? (
          <p className="muted">{t('No lists found for “{query}”.', { query: dq })}</p>
        ) : (
          <TableWrap>
            <thead><tr><th>{t('Player')}</th><th>{t('Deck')}</th><th>{t('Format')}</th><th>{t('Date')}</th><th>{t('Finish')}</th><th>{t('Record')}</th></tr></thead>
            <tbody>
              {search.data.map(d => (
                <tr key={d.id}>
                  <td className="name"><Link to={`/players/${enc(d.player)}`}>{d.player}</Link></td>
                  <td>{d.deck_name ? <Link to={listLink(d.id)}>{d.deck_name}</Link> : <Link to={listLink(d.id)}>{t('List')}</Link>}</td>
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
  useTitle(t('{player}: tournament results', { player: shown }));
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
      <p className="small"><Link to="/events">&larr; {t('Tournaments')}</Link></p>
      <div className="page-head"><div><p className="kicker">{t('Player')}</p><h1>{shown}</h1></div><span className="muted small">{t('Results from MTGO and paper events via MetaScout')}</span></div>
      {r.loading ? <Spinner /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !rows.length ? (
        <Empty title={t('No results for “{name}”', { name })} icon="search"><p className="muted">{t('Player names are matched exactly as they appear in event results. Try the player search on')} <Link to="/events">{t('Tournaments')}</Link>.</p></Empty>
      ) : (
        <>
          <div className="admin-tiles player-tiles">
            <div className="admin-tile"><b>{evs.length}</b><span className="muted small">{t('Events')}</span></div>
            <div className="admin-tile"><b>{wins}-{losses}{draws ? `-${draws}` : ''}</b><span className="muted small">{t('Match record')}</span></div>
            <div className="admin-tile"><b>{top8s}</b><span className="muted small">{t('Top 8s')}</span></div>
            <div className="admin-tile"><b>{best ? ms.finishLabel(best.finish) : '—'}</b><span className="muted small">{t('Best finish')}{best?.event ? `, ${fmtDate(best.date)}` : ''}</span></div>
          </div>
          {decks.length > 0 && <p className="small player-decks"><b>{t('Plays:')}</b> {decks.map((d, i) => <span key={d.name + d.format}>{i ? ' · ' : ''}{d.id != null ? <Link to={archetypePath(d.id, d.name)}>{d.name}</Link> : d.name} <span className="muted">({FORMAT_LABEL[d.format] || d.format}, {d.n})</span></span>)}</p>}
          <div className="filters">
            {formats.length > 1 && <select value={fmt} onChange={e => setFmt(e.target.value as Format | '')} aria-label={t('Format')}><option value="">{t('All formats')}</option>{formats.map(f => <option key={f} value={f}>{FORMAT_LABEL[f] || f}</option>)}</select>}
            {rows.some(d => d.event?.kind === 'league') && <label className="row-gap small"><input type="checkbox" checked={leagues} onChange={e => setLeagues(e.target.checked)} />{t('Include MTGO leagues')}</label>}
          </div>
          <TableWrap>
            <thead><tr><th>{t('Date')}</th><th>{t('Event')}</th><th>{t('Deck')}</th><th>{t('Finish')}</th><th>{t('Record')}</th></tr></thead>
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
          {!list.length && <p className="muted">{t('Nothing with these filters.')}</p>}
        </>
      )}
    </div>
  );
}

/* ---------------- /events/:id ---------------- */

/** "Locked" next to a player who can't miss the cut any more (ms.topCutLocks). */
function LockTag({ how, cut }: { how?: 'wins' | 'math' | 'cut'; cut: number }) {
  if (!how) return null;
  return <> <span title={how === 'cut' ? t('In the Top {n}: the Swiss is over', { n: cut }) : how === 'wins' ? t('Reached the win count that locks a Top {n} seat', { n: cut }) : t('Can’t finish outside the Top {n}, even losing every round left', { n: cut })}><Tag tone="ok">{t('Locked')}</Tag></span></>;
}
function LockNote({ locks, ev }: { locks: Map<string, 'wins' | 'math' | 'cut'>; ev: ms.TEvent }) {
  if (!locks.size || [...locks.values()].every(v => v === 'cut')) return null;
  const cut = ms.eventCut(ev), early = ev.meta?.structure?.early_qualify_wins || (/world championship/i.test(ev.name || '') ? 10 : 0);
  return <p className="muted small">{t('Locked = in the Top {n} no matter how the remaining rounds go', { n: cut })}{early ? t(' ({w} wins locks a seat, or no one left can catch them).', { w: early }) : t(' (not enough players left can catch them, counting ties against them).')}</p>;
}

/** Standings for an event whose decklists aren't public yet; the full results page replaces this once they are. */
function LiveStandings({ ev }: { ev: ms.TEvent }) {
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const rows = ev.meta?.live_standings || [];
  const ql = q.trim().toLowerCase();
  const found = ql ? rows.filter(s => s.n.toLowerCase().includes(ql)) : rows;
  const shown = all || ql ? found : found.slice(0, 64);
  const locks = useMemo(() => ms.topCutLocks(ev, rows.map(s => ({ name: s.n, record: s.rec, pts: s.pts, rank: s.r }))), [ev, rows]);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{t('Standings after round {n}', { n: ev.meta?.standings_round ?? '' })}</h2>
        {ev.meta?.standings_at && <span className="muted small">
          {t('Round {n} posted {when}', { n: ev.meta.standings_round ?? '', when: ago(ev.meta.standings_at) })}{ev.meta.checked_at && <> · {t('checked {when}', { when: ago(ev.meta.checked_at) })}</>}
        </span>}
      </div>
      <p className="muted small">{ev.meta?.lists_loading
        ? t('Decklists are out and loading now. The full results with every list replace this table in a few minutes.')
        : (ev.meta?.main ? t('Decklists for this event aren’t public yet. Standings update after each round (checked every couple of minutes), and the decklists replace this table as soon as they’re published.') : t('Decklists for this event aren’t public yet. Standings update after each round, and the decklists replace this table as soon as they’re published.'))}</p>
      <label className="field"><span>{t('Find a player')}</span>
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('Player name')} autoComplete="off" />
      </label>
      <TableWrap compact>
        <thead><tr><th className="num" title={t('Rank')}>#</th><th>{t('Player')}</th><th>{t('Record')}</th><th className="num" title={t('Points')}>{t('Pts')}</th></tr></thead>
        <tbody>
          {shown.map(s => (
            <tr key={s.r + s.n}>
              <td className="num">{s.r}</td>
              <td className="name"><Link to={`/players/${enc(s.n)}`}>{s.n}</Link><LockTag how={locks.get(ms.lockKey(s.n))} cut={ms.eventCut(ev)} /></td>
              <td className="rec num">{s.rec || <span className="muted">—</span>}</td>
              <td className="num">{s.pts ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      <LockNote locks={locks} ev={ev} />
      {!shown.length && <p className="muted">{t('No player matches “{query}”.', { query: q })}</p>}
      {!all && !ql && found.length > 64 && <div className="pager"><button className="btn" onClick={() => setAll(true)}>{t('Show all {n}', { n: found.length })}</button></div>}
    </section>
  );
}

/** The field as published before the lists (meta.declared_meta, e.g. magic.gg's metagame breakdown), shown until the
 *  event's own decklists are in; the usual “The field” table built from the lists takes over then. */
function DeclaredField({ ev }: { ev: ms.TEvent }) {
  const dm = ev.meta?.declared_meta;
  if (!dm?.rows?.length) return null;
  const total = dm.total || dm.rows.reduce((a, r) => a + r.n, 0);
  const top = Math.max(...dm.rows.map(r => r.n));
  return (
    <section className="panel">
      <div className="panel-head"><h2>{t('The field')}</h2><span className="muted small">{t('{n} players · {k} decks', { n: total, k: dm.rows.length })}</span></div>
      <p className="muted small">{t('Metagame breakdown published by {source} from the submitted decklists. The lists replace this once they’re public.', { source: dm.source })}{dm.url && /^https:\/\//.test(dm.url) && <> <a href={dm.url} target="_blank" rel="noopener noreferrer">{t('Source')}</a></>}</p>
      <TableWrap>
        <thead><tr><th>{t('Deck')}</th><th className="num">{t('Players')}</th><th className="num">{t('Share')}</th></tr></thead>
        <tbody>
          {dm.rows.map(r => (
            <tr key={r.name}>
              <td className="name">
                {r.id != null ? <Link to={archetypePath(r.id, r.name)}>{r.name}</Link> : r.name} <ColorPips colors={r.colors || ''} />
                <div className="meta-bar"><span style={{ width: `${(r.n / top) * 100}%` }} /></div>
              </td>
              <td className="num">{r.n}</td>
              <td className="num">{ms.pct(r.n / total)}</td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </section>
  );
}

export function EventPage({ id }: { id: string }) {
  const r = useAsync(async () => {
    const ev = await ms.event(id);
    if (!ev) return null;
    if (ev.id !== id) { navigate(`/events/${enc(ev.id)}`, { replace: true }); return null; } // a duplicate MTGO row: show the real event
    const [decks, names] = await Promise.all([ms.eventDecks(ev.id), ms.archetypeNames(ev.format).catch(() => new Map<number, { id: number; name: string; colors: string }>())]);
    return { ev, decks, names };
  }, [id]);
  const [all, setAll] = useState(false);
  const [archFilter, setArchFilter] = useState<number | null>(null);
  useTitle(r.data?.ev && `${r.data.ev.name} results`);

  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page"><ErrorBox error={r.error} onRetry={r.reload} /></div>;
  if (!r.data) return <div className="wrap page"><Empty title={t('Event not found')} icon="info"><Link to="/events" className="btn primary">{t('All tournaments')}</Link></Empty></div>;
  const { ev, decks, names } = r.data;
  const cat = ms.categorize(ev);
  const archName = (d: ms.TDeck) => (d.archetype_id != null ? names.get(d.archetype_id)?.name : undefined) || d.deck_name || t('Unclassified');
  const cut = ms.eventCut(ev);
  const top8 = decks.filter(d => d.finish && d.finish <= cut).slice(0, cut);
  // The field: how many players brought each deck, and how far its best pilot went.
  const field = new Map<string, { id: number | null; name: string; colors: string; n: number; best: number; top8: number }>();
  for (const d of decks) {
    const k = d.archetype_id != null ? `a${d.archetype_id}` : `n${archName(d)}`;
    const f = field.get(k) || { id: d.archetype_id, name: archName(d), colors: (d.archetype_id != null && names.get(d.archetype_id)?.colors) || '', n: 0, best: 9999, top8: 0 };
    f.n++; if (d.finish) { f.best = Math.min(f.best, d.finish); if (d.finish <= cut) f.top8++; }
    field.set(k, f);
  }
  const breakdown = [...field.values()].sort((a, b) => b.n - a.n || a.best - b.best);
  const filtered = archFilter == null ? decks : decks.filter(d => d.archetype_id === archFilter);
  const standings = all || archFilter != null ? filtered : filtered.slice(0, 64);
  // Live: who's locked for the cut, from the official standings' points when MetaScout has them, else the deck records.
  // Melee's official standings (meta.live_standings) beat records rebuilt from matches, which can miss rounds.
  const official = new Map((ev.meta?.live_standings || []).flatMap(x => [[ms.lockKey(x.n), x], ...(x.u ? [[ms.lockKey(x.u), x] as const] : [])]));
  const offOf = (d: ms.TDeck) => official.get(ms.lockKey(d.player));
  const locks = ms.topCutLocks(ev, official.size ? (ev.meta?.live_standings || []).map(x => ({ name: x.n, record: x.rec, pts: x.pts, rank: x.r }))
    : decks.map(d => ({ name: d.player, record: d.record, rank: d.finish })));
  const live = ms.inProgress(ev);
  const lockOf = (d: ms.TDeck) => locks.get(ms.lockKey(d.player)) || (offOf(d) ? locks.get(ms.lockKey(offOf(d)!.n)) : undefined);
  return (
    <div className="wrap page">
      <p className="small"><Link to={`/events?format=${ev.format}&type=${cat}`}>&larr; {ms.CATEGORY_LABEL[cat]}</Link></p>
      <div className="page-head">
        <h1>{ev.name}</h1>
        {/^https?:\/\//i.test(ev.url || '') && <a className="btn" href={ev.url} target="_blank" rel="noopener noreferrer">{t('View original')}</a>}
      </div>
      <p className="muted">
        {FORMAT_LABEL[ev.format] || ev.format} · {fmtDate(ev.date)}{ev.players ? ` · ${t('{n} players', { n: ev.players.toLocaleString() })}` : ''} · <Tag tone={cat === 'rc' || cat === 'pro' ? 'accent' : ''}>{ms.CATEGORY_LABEL[cat]}</Tag> <Tag>{sourceLabel(ev.source)}</Tag>
      </p>
      {/* While a burst loads the lists (meta.lists_loading), keep the standings so the results appear all at once. */}
      {(decks.length < 16 || ev.meta?.lists_loading) && <DeclaredField ev={ev} />}
      {(!decks.length || ev.meta?.lists_loading) && ev.meta?.live_standings?.length ? <LiveStandings ev={ev} /> :
        ev.meta?.lists_loading ? <section className="panel"><p className="muted">{t('Decklists are out and loading now. The full results appear here in a few minutes.')}</p></section> : !decks.length ? <section className="panel"><p className="muted">{t('No lists have been published for this event.')}</p></section> : (
        <>
          {top8.length > 0 && (
            <section className="panel">
              <div className="panel-head"><h2>{t('Top {n}', { n: top8.length === cut ? cut : top8.length })}</h2></div>
              <ol className="ev-top8 big">
                {top8.map(d => (
                  <li key={d.id}>
                    <span className="ev-fin">{live ? `#${d.finish}` : ms.finishLabel(d.finish, cut)}</span>
                    <Link to={listLink(d.id)}><b>{archName(d)}</b></Link>
                    <span className="muted">· {d.player}{d.record ? ` · ${d.record}` : ''}</span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {decks.length >= 16 && (
            <section className="panel">
              <div className="panel-head"><h2>{t('The field')}</h2><span className="muted small">{t('{n} lists · tap a deck to filter standings', { n: decks.length })}</span></div>
              <TableWrap>
                <thead><tr><th>{t('Deck')}</th><th className="num">{t('Players')}</th><th className="num">{t('Share')}</th><th className="num">{t('Top {n}', { n: cut })}</th><th>{t('Best')}</th></tr></thead>
                <tbody>
                  {breakdown.slice(0, 40).map(f => (
                    <tr key={f.name} className={f.id != null && archFilter === f.id ? 'hl' : ''}>
                      <td className="name">{f.id != null ? <button className="link-btn" onClick={() => setArchFilter(x => x === f.id ? null : f.id)}>{f.name}</button> : f.name} <ColorPips colors={f.colors} /></td>
                      <td className="num">{f.n}</td>
                      <td className="num">{ms.pct(f.n / decks.length)}</td>
                      <td className="num">{f.top8 || ''}</td>
                      <td>{f.best < 9999 ? ms.finishLabel(f.best, cut) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </section>
          )}
          <EventMatchups ev={ev} />
          <section className="panel">
            <div className="panel-head">
              <h2>{t('Standings')}</h2>
              {archFilter != null && <button className="chip" onClick={() => setArchFilter(null)}>{names.get(archFilter)?.name || t('Deck')} ✕</button>}
            </div>
            <TableWrap compact>
              <thead><tr><th>{live ? t('Rank') : t('Finish')}</th><th>{t('Player')}</th><th>{t('Record')}</th><th>{t('Deck')}</th></tr></thead>
              <tbody>
                {standings.map(d => (
                  <tr key={d.id}>
                    {/* In progress: the standing (#3), which sets the playoff seeding; playoff labels (Top 4) only once it's over. */}
                    <td>{(live ? offOf(d)?.r ?? d.finish : d.finish) ? (live ? `#${offOf(d)?.r ?? d.finish}` : d.finish! <= 32 ? ms.finishLabel(d.finish, cut) : `#${d.finish}`) : <span className="muted">—</span>}</td>
                    <td className="name"><Link to={listLink(d.id)}>{d.player}</Link><LockTag how={lockOf(d)} cut={cut} /></td>
                    <td className="rec num">{(live && offOf(d)?.rec) || d.record || <span className="muted">—</span>}</td>
                    <td>{d.archetype_id != null ? <Link to={archetypePath(d.archetype_id, archName(d))}>{archName(d)}</Link> : <span className="muted">{archName(d)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            <LockNote locks={locks} ev={ev} />
            {!all && archFilter == null && filtered.length > 64 && <div className="pager"><button className="btn" onClick={() => setAll(true)}>{t('Show all {n}', { n: filtered.length })}</button></div>}
          </section>
        </>
      )}
    </div>
  );
}

/** The event's matchup matrix, shown only when every round's pairings and decklists are known (src/lib/matrix.ts). */
function EventMatchups({ ev }: { ev: ms.TEvent }) {
  const live = !!ev.meta?.live;
  const [at, setAt] = useState(() => new Date());
  const r = useAsync(() => eventMatrix(ev).catch(() => null).then(m => { setAt(new Date()); return m; }), [ev.id]);
  // Live: this event's matches only, re-read every 2 minutes while the page is open (a new round's results show up
  // without a reload; the old matrix stays up while the new one loads).
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => { if (document.visibilityState === 'visible') r.reload(); }, 120_000);
    return () => clearInterval(id);
  }, [live, ev.id]);
  if (!r.data) return null;
  const F = FORMAT_LABEL[ev.format] || ev.format;
  const when = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <MatchupMatrix m={r.data} title={ev.name} fileName={`the75-matchups-${ev.id.replace(/[^\w-]+/g, '-')}.png`}
    subtitle={`${F}  ·  ${fmtDate(ev.date)}${ev.players ? `  ·  ${ev.players.toLocaleString()} players` : ''}  ·  ${live ? `live, rounds played so far · updated ${when}` : 'every round'}`}
    intro={live ? t('How each of the most-played decks has done against the others at this event only, every round played so far. Updates as rounds finish.')
      : t('How each of the most-played decks did against the others, every round of the event, top cut included.')} />;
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
  const rot = useRotation(deck?.format, lines, ready);
  const tArch = r.data?.arch?.name || deck?.deck_name;
  useTitle(deck && t("{player}'s {deck}", { player: deck.player, deck: tArch || t('decklist') }));

  if (r.loading) return <Spinner />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  if (!r.data || !deck) return <Empty title={t('List not found')} icon="info"><Link to="/events" className="btn primary">{t('All tournaments')}</Link></Empty>;
  const { ev, arch } = r.data;
  const archName = arch?.name || deck.deck_name || 'Deck';
  const mainLines = lines.filter(l => l.b === 'main');
  const sideLines = lines.filter(l => l.b === 'side');
  const mainCount = sum(mainLines, l => l.q), sideCount = sum(sideLines, l => l.q);
  const total = sum(lines, l => (linePrice(l) || 0) * l.q);

  const copyToMine = async () => {
    if (!user) { navigate(`/login?next=${enc(location.pathname)}`); return; }
    if (!conv.entries.length) { toast(t('Card data is still loading. Try again in a moment.')); return; }
    if (conv.missing.length && !confirm(tn(conv.missing.length, "{n} card from this list ({cards}) aren't in our card data and will be left out. Copy anyway?", "{n} cards from this list ({cards}) aren't in our card data and will be left out. Copy anyway?", { cards: conv.missing.join(', ') }))) return;
    setBusy(true);
    try {
      const created = await api.createDeck({ name: `${deck.player} – ${archName}`.slice(0, 80), format: deck.format, cards: conv.entries, archetype: arch?.name || '', source: `metascout:${deck.id}`, is_public: false });
      navigate(`/decks/${created.id}?edit=1`);
    } catch (e: any) { toast(e.message, 'bad'); setBusy(false); }
  };
  const buy = () => { window.open(massEntry(lines).url, '_blank', 'noopener,noreferrer'); };
  const copyList = async () => { toast((await copyText(exportList(lines, 'arena'))) ? t('List copied') : t('Couldn’t copy. Select the text and copy it by hand.'), 'ok'); };

  return (
    <>
      {header?.({ deck, ev, arch })}
      <div className="filters list-actions">
        <button className="btn primary" onClick={copyToMine} disabled={busy || !ready}>{busy ? t('Copying…') : t('Copy to my decks')}</button>
        <button className="btn" onClick={buy} disabled={!ready}>{t('Buy on TCGplayer')}</button>
        <button className="btn" onClick={copyList} disabled={!ready}>{t('Copy list')}</button>
        {/^https?:\/\//i.test(deck.url || '') && <a className="btn ghost" href={deck.url} target="_blank" rel="noopener noreferrer">{t('View original')}</a>}
        <span className="grow" />
        <Segmented label={t('View')} value={mode === 'visual' ? 'visual' : 'text'} onChange={v => setMode(v)} options={[{ value: 'text', label: t('Text') }, { value: 'visual', label: t('Pictures') }]} />
      </div>
      {conv.missing.length > 0 && (
        <div className="notice warn" role="alert"><span>{t('These cards weren’t found in our card data and are left out: {cards}.', { cards: conv.missing.join(', ') })}</span></div>
      )}
      {linesError && <ErrorBox error={linesError} />}
      {!ready && !linesError ? <Spinner label={t('Loading cards…')} /> : (
        <>
          <RotationBar r={rot} />
          <div className="list-total muted">{t('{n} main', { n: mainCount })} · {t('{n} sideboard', { n: sideCount })} · <b>{money(total)}</b> {t('on TCGplayer')}</div>
          <div className="list-boards">
            <section>
              <h3 className="side-head">{t('Main deck')} <span className="count">{mainCount}</span></h3>
              {mainLines.length ? <DeckView mode={mode} lines={mainLines} format={deck.format} group="type" sort="mv" onOpen={previewLine} rotating={rot.rotating} rotatingDate={rot.date} /> : <p className="muted">{t('No main deck cards.')}</p>}
            </section>
            {sideLines.length > 0 && (
              <section>
                <h3 className="side-head">{t('Sideboard')} <span className="count">{sideCount}</span></h3>
                <DeckView mode={mode} lines={sideLines} format={deck.format} group="none" sort="mv" onOpen={previewLine} rotating={rot.rotating} rotatingDate={rot.date} />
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
          <p className="small"><Link to={ev ? `/events/${enc(ev.id)}` : `/events?format=${deck.format}`}>&larr; {ev ? ev.name : t('Tournaments')}</Link></p>
          <div className="page-head">
            <div>
              <h1>{deck.deck_name || arch?.name || t('Tournament list')}</h1>
              <p className="muted list-byline">
                {t('by')} <b>{deck.player}</b> · {FORMAT_LABEL[deck.format] || deck.format}
                {arch && <> · <Link to={archetypePath(arch.id, arch.name)}>{arch.name}</Link></>}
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
