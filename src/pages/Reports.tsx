// Weekly meta reports (written by the Worker every Monday, worker/reports.js): the archive and one report.
import { archetypePath } from '../lib/slug';
import { useState } from 'react';
import { Link, navigate } from '../router';
import { toast } from '../state';
import { renderReport, reportImageName } from '../lib/reportimage';
import { Empty, ErrorBox, Icon, Spinner, useAsync } from '../components/ui';
import { ColorPips } from '../components/DeckTile';
import { MatchupMatrix } from '../components/MatchupMatrix';
import { windowMatrix } from '../lib/matrix';
import { Delta, FormatTabs, TableWrap } from './Tournaments';
import { useTitle } from '../hooks';
import * as api from '../lib/api';
import * as ms from '../lib/metascout';
import { FORMAT_LABEL, type Format } from '../lib/types';
import { t, tn, dateLocale } from '../lib/i18n';

const enc = encodeURIComponent;
const shortDate = (d: string, year = false) => new Date(d + 'T00:00:00Z').toLocaleDateString(dateLocale, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
const archLink = (id: number | null | undefined, name: string) => id != null ? <Link to={archetypePath(id, name)}>{name}</Link> : <>{name}</>;

export function ReportsPage({ format }: { format?: string }) {
  const f = format && ms.META_FORMATS.includes(format as Format) ? format as Format : undefined;
  const r = useAsync(() => api.metaReports(f), [f]);
  useTitle(f ? t('{format} meta reports', { format: FORMAT_LABEL[f] }) : t('Weekly meta reports'));
  if (format && !f) return <div className="wrap page"><Empty title={t('No reports for that format')} icon="info"><Link to="/reports" className="btn primary">{t('All reports')}</Link></Empty></div>;
  return (
    <div className="wrap page">
      <div className="page-head">
        <h1>{f ? t('{format} meta reports', { format: FORMAT_LABEL[f] }) : t('Weekly meta reports')}</h1>
        <a className="small" href={`/reports/${f ? f + '/' : ''}feed.xml`}>{t('RSS feed')}</a>
      </div>
      <p className="muted">{t("Every Monday, a report per format on the last week of MTGO and paper results: the top decks, what's rising and falling, new archetypes, new cards and the biggest events.")}</p>
      <FormatTabs value={f || ('' as Format)} onChange={x => navigate(`/reports/${x}`)} />
      {r.loading ? <Spinner /> : r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : !r.data?.length ? (
        <Empty title={t('No reports yet')} icon="info"><p className="muted">{t('The first reports are written on Monday.')}</p></Empty>
      ) : (
        <div className="report-list">
          {r.data.map(x => (
            <Link key={`${x.format}/${x.week}`} to={`/reports/${x.format}/${x.week}`} className="panel report-item">
              <p className="kicker">{FORMAT_LABEL[x.format]} · {t('{from} to {to}', { from: shortDate(x.from), to: shortDate(x.to, true) })}</p>
              <p>{x.summary}</p>
              <span className="report-more">{t('Read full report')} &rarr;</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportPage({ format, week }: { format: string; week: string }) {
  const r = useAsync(() => api.metaReport(format, week), [format, week]);
  const rep = r.data;
  useTitle(rep && t('{format} meta report, {from} to {to}', { format: FORMAT_LABEL[rep.format], from: shortDate(rep.from), to: shortDate(rep.to, true) }));
  if (r.loading) return <Spinner />;
  if (r.error) return <div className="wrap page">{(r.error as api.ApiError).status === 404
    ? <Empty title={t('No report for that week')} icon="info"><Link to="/reports" className="btn primary">{t('All reports')}</Link></Empty>
    : <ErrorBox error={r.error} onRetry={r.reload} />}</div>;
  if (!rep) return null;
  const F = FORMAT_LABEL[rep.format];
  return (
    <div className="wrap page report">
      <p className="small"><Link to={`/reports/${rep.format}`}>&larr; {t('{format} meta reports', { format: F })}</Link></p>
      <div className="page-head">
        <div>
          <p className="kicker">{t('{format} meta report', { format: F })}</p>
          <h1>{t('{from} to {to}', { from: shortDate(rep.from), to: shortDate(rep.to, true) })}</h1>
        </div>
        <div className="report-actions">
          <span className="meta-stats">{t('{decks} decks · {events} events', { decks: rep.decks.toLocaleString(), events: rep.events_count.toLocaleString() })}</span>
          <ShareImage report={rep} />
        </div>
      </div>
      <p className="report-lead">{rep.summary}</p>

      {(rep.challenges || []).some(c => c.winner) && (
        <section className="panel">
          <div className="panel-head"><h2>{t('MTGO Challenge winners')}</h2><span className="small muted">{t('{n} this week', { n: rep.challenges!.filter(c => c.winner).length })}</span></div>
          <TableWrap>
            <thead><tr><th>{t('Date')}</th><th>{t('Event')}</th><th>{t('Winning deck')}</th><th>{t('Player')}</th></tr></thead>
            <tbody>{rep.challenges!.filter(c => c.winner).map(c => (
              <tr key={c.id}><td>{shortDate(c.date)}</td><td><Link to={`/events/${enc(c.id)}`}>{c.name}</Link>{c.players ? <span className="muted"> ({c.players})</span> : null}</td>
                <td>{archLink(c.winner!.archId, c.winner!.archName)}</td><td><Link to={`/lists/${enc(c.winner!.id)}`}>{c.winner!.player}</Link></td></tr>
            ))}</tbody>
          </TableWrap>
        </section>
      )}

      <section className="panel">
        <div className="panel-head"><h2>{t('Top decks')}</h2><Link to={`/meta?format=${rep.format}`} className="small">{t('Live metagame')} &rarr;</Link></div>
        <TableWrap>
          <thead><tr><th>#</th><th>{t('Archetype')}</th><th>{t('Share')}</th><th>{t('Change')}</th><th>{t('Top 8')}</th><th>{t('1st')}</th></tr></thead>
          <tbody>{rep.top.map((a, i) => (
            <tr key={a.id ?? a.name}><td>{i + 1}</td><td>{a.colors && <ColorPips colors={a.colors} />} {archLink(a.id, a.name)}</td><td>{ms.pct(a.share)}</td><td><Delta value={a.delta} /></td><td>{a.top8}</td><td>{a.wins}</td></tr>
          ))}</tbody>
        </TableWrap>
      </section>

      <ReportMatchups rep={rep} />

      <div className="breakout-grid">
        {rep.risers.length > 0 && <section className="panel"><h2>{t('Rising')}</h2><ol>{rep.risers.map(a => <li key={a.id}>{archLink(a.id, a.name)} <span className="muted">{ms.pct(a.share)}</span> <Delta value={a.delta} /></li>)}</ol></section>}
        {rep.fallers.length > 0 && <section className="panel"><h2>{t('Falling')}</h2><ol>{rep.fallers.map(a => <li key={a.id}>{archLink(a.id, a.name)} <span className="muted">{ms.pct(a.share)}</span> <Delta value={a.delta} /></li>)}</ol></section>}
        {rep.newArchetypes.length > 0 && <section className="panel"><h2>{t('New archetypes')}</h2><ul>{rep.newArchetypes.map(a => <li key={a.id}>{archLink(a.id, a.name)} <span className="muted">{t('{n} decks, best {finish}', { n: a.count, finish: ms.finishLabel(a.bestFinish) || '—' })}</span></li>)}</ul></section>}
        {rep.newCards.length > 0 && <section className="panel"><h2>{t('New cards in the meta')}</h2><ul>{rep.newCards.map(c => <li key={c.card}>{c.card} <span className="muted">{t('{n} decks', { n: c.decks })}{c.archetypes.length ? ` · ${c.archetypes.join(', ')}` : ''}</span></li>)}</ul></section>}
      </div>

      {rep.events.length > 0 && (
        <section className="panel">
          <h2>{t('Biggest events')}</h2>
          <ul className="report-events">{rep.events.map(e => (
            <li key={e.id}><Link to={`/events/${enc(e.id)}`}>{e.name}</Link> <span className="muted">{shortDate(e.date)}{e.players ? ` · ${t('{n} players', { n: e.players })}` : ''}</span>
              {e.winner && <> · {t('won by')} <Link to={`/lists/${enc(e.winner.id)}`}>{e.winner.player}</Link> {t('with')} {archLink(e.winner.archId, e.winner.archName)}</>}</li>
          ))}</ul>
        </section>
      )}

      {rep.spicy.length > 0 && (
        <section className="panel">
          <h2>{t('Spicy tech')}</h2>
          <ul>{rep.spicy.map(s => <li key={s.deckId + s.card}><b>{s.card}</b> {t('in')} {archLink(s.archId, s.archName)}, <Link to={`/lists/${enc(s.deckId)}`}>{s.player}</Link> <span className="muted">({t('{finish} at {event}', { finish: ms.finishLabel(s.finish) || t('finished'), event: s.event })})</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

/** The week's matchup matrix: every event in the window with complete pairings and decklists, pooled. */
function ReportMatchups({ rep }: { rep: api.MetaReport }) {
  const r = useAsync(() => windowMatrix(rep.format, rep.from, rep.to).catch(() => null), [rep.format, rep.from, rep.to]);
  if (!r.data) return null;
  const F = FORMAT_LABEL[rep.format], n = r.data.events.length;
  return <MatchupMatrix m={r.data} title={`${F} matchups`} fileName={`the75-${rep.format}-matchups-${rep.week}.png`}
    subtitle={`${shortDate(rep.from)} to ${shortDate(rep.to, true)}  ·  ${n} event${n === 1 ? '' : 's'} with every round known`}
    intro={`${tn(n, "How the week's most-played decks did against each other, pooled from the {n} event with 64+ players where every round's pairings and decklists are published.", "How the week's most-played decks did against each other, pooled from the {n} events with 64+ players where every round's pairings and decklists are published.")} ${t("MTGO Challenges only publish their top 8 matches, so they aren't included.")}`} />;
}

/** "Image": a 4:5 PNG of the report for posting, shared from the phone's share sheet or downloaded. */
function ShareImage({ report }: { report: api.MetaReport }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const c = document.createElement('canvas');
      await renderReport(c, report);
      const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'));
      if (!blob) throw new Error('no image');
      const file = new File([blob], reportImageName(report), { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: t('{format} meta report', { format: FORMAT_LABEL[report.format] }) }); return; }
        catch (e: any) { if (e?.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10e3);
    } catch { toast(t('Couldn’t make the image. Try again.'), 'bad'); }
    finally { setBusy(false); }
  };
  return <button className="btn" disabled={busy} onClick={go}><Icon name="download" />{busy ? t('Drawing…') : t('Image')}</button>;
}
