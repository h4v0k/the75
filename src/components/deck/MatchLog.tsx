// Deck page → Match log (owner only): record rounds played with this deck, and see the record by matchup and by
// whether you were on the play or the draw in game one.
import { useEffect, useMemo, useState } from 'react';
import { Icon, Spinner } from '../ui';
import { toast, pref, setPref } from '../../state';
import * as api from '../../lib/api';
import * as ms from '../../lib/metascout';
import type { Format, Match } from '../../lib/types';
import { t } from '../../lib/i18n';

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
type Draft = { played_on: string; event: string; opponent: string; start: '' | 'play' | 'draw'; gw: number; gl: number; gd: number; notes: string };
const blank = (): Draft => ({ played_on: today(), event: pref('matchlog:event', ''), opponent: '', start: '', gw: 0, gl: 0, gd: 0, notes: '' });
const pct = (w: number, l: number) => (w + l ? `${Math.round((w / (w + l)) * 100)}%` : '–');

function record(ms: Match[]) {
  const r = { w: 0, l: 0, d: 0, gw: 0, gl: 0 };
  for (const m of ms) { if (m.result === 'W') r.w++; else if (m.result === 'L') r.l++; else r.d++; r.gw += m.gw; r.gl += m.gl; }
  return r;
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <label className="ml-step"><span>{label}</span>
      <span className="ml-step-ctl">
        <button type="button" className="mini" onClick={() => onChange(Math.max(0, value - 1))} aria-label={t('Fewer {label}', { label })}>−</button>
        <b>{value}</b>
        <button type="button" className="mini" onClick={() => onChange(Math.min(3, value + 1))} aria-label={t('More {label}', { label })}>+</button>
      </span>
    </label>
  );
}

export function MatchLog({ deckId, format, matchups }: { deckId: string; format: Format; matchups: string[] }) {
  const [list, setList] = useState<Match[] | null>(null);
  const [err, setErr] = useState('');
  const [draft, setDraft] = useState<Draft>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [archs, setArchs] = useState<string[]>([]);

  useEffect(() => { api.listMatches(deckId).then(setList).catch(e => setErr(e.message)); }, [deckId]);
  useEffect(() => {
    if (!ms.META_FORMATS.includes(format)) return;
    ms.meta(format).then(m => setArchs((m?.data.windows['30']?.all.archetypes || []).map(a => a.name).filter(Boolean).slice(0, 40))).catch(() => {});
  }, [format]);
  const suggestions = useMemo(() => [...new Set([...matchups, ...(list || []).map(m => m.opponent), ...archs].filter(Boolean))], [matchups, list, archs]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.opponent.trim()) { toast(t('Who did you play against?'), 'bad'); return; }
    setBusy(true);
    try {
      setPref('matchlog:event', draft.event);
      if (editing) { const m = await api.updateMatch(editing, draft); setList(l => (l || []).map(x => x.id === editing ? { ...x, ...m } : x)); }
      else { const m = await api.addMatch(deckId, draft); setList(l => [m, ...(l || [])]); }
      setDraft({ ...blank(), event: draft.event, played_on: draft.played_on }); setEditing(null);
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  const remove = async (m: Match) => {
    if (!confirm(t('Delete the match against {opponent}?', { opponent: m.opponent }))) return;
    try { await api.deleteMatch(m.id); setList(l => (l || []).filter(x => x.id !== m.id)); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const edit = (m: Match) => { setEditing(m.id); setDraft({ played_on: m.played_on, event: m.event, opponent: m.opponent, start: m.start, gw: m.gw, gl: m.gl, gd: m.gd, notes: m.notes }); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  if (err) return <p className="form-error">{err}</p>;
  if (!list) return <Spinner />;
  const all = record(list);
  const byOpp = [...new Set(list.map(m => m.opponent))].map(o => ({ o, ...record(list.filter(m => m.opponent === o)) })).sort((a, b) => (b.w + b.l + b.d) - (a.w + a.l + a.d));
  const play = record(list.filter(m => m.start === 'play')), draw = record(list.filter(m => m.start === 'draw'));

  return (
    <div className="ml">
      <p className="muted small">{t('Only you can see this log.')}</p>
      <form className="ml-form" onSubmit={submit}>
        <div className="ml-grid">
          <label className="field compact"><span>{t('Opponent\'s deck')}</span>
            <input list="ml-opp" value={draft.opponent} maxLength={60} onChange={e => setDraft({ ...draft, opponent: e.target.value })} placeholder={t('e.g. Boros Energy')} required />
            <datalist id="ml-opp">{suggestions.map(s => <option key={s} value={s} />)}</datalist>
          </label>
          <label className="field compact"><span>{t('Event')}</span><input value={draft.event} maxLength={80} onChange={e => setDraft({ ...draft, event: e.target.value })} placeholder={t('e.g. RCQ at Hairy Tarantula')} /></label>
          <label className="field compact"><span>{t('Date')}</span><input type="date" value={draft.played_on} onChange={e => setDraft({ ...draft, played_on: e.target.value })} /></label>
        </div>
        <div className="ml-row">
          <div className="segmented" role="group" aria-label={t('Game one')}>
            <span className="muted small ml-lbl">{t('Game 1')}</span>
            {(['play', 'draw'] as const).map(s => <button type="button" key={s} className={draft.start === s ? 'on' : ''} onClick={() => setDraft({ ...draft, start: draft.start === s ? '' : s })}>{s === 'play' ? t('On the play') : t('On the draw')}</button>)}
          </div>
          <Stepper label={t('Won')} value={draft.gw} onChange={gw => setDraft({ ...draft, gw })} />
          <Stepper label={t('Lost')} value={draft.gl} onChange={gl => setDraft({ ...draft, gl })} />
          <Stepper label={t('Drawn')} value={draft.gd} onChange={gd => setDraft({ ...draft, gd })} />
          <span className={`ml-result ${draft.gw > draft.gl ? 'ok-text' : draft.gl > draft.gw ? 'bad-text' : ''}`}>{draft.gw > draft.gl ? t('Win') : draft.gl > draft.gw ? t('Loss') : t('Draw')}</span>
        </div>
        <input className="ml-notes" value={draft.notes} maxLength={500} onChange={e => setDraft({ ...draft, notes: e.target.value })} placeholder={t('Notes (optional): what mattered, what to change')} aria-label={t('Notes')} />
        <div className="ml-actions">
          {editing && <button type="button" className="btn ghost" onClick={() => { setEditing(null); setDraft(blank()); }}>{t('Cancel')}</button>}
          <button className="btn primary" disabled={busy}><Icon name={editing ? 'check' : 'plus'} />{editing ? t('Save match') : t('Log match')}</button>
        </div>
      </form>

      {list.length > 0 && (
        <>
          <section className="ml-summary">
            <div><span className="muted small">{t('Matches')}</span><b>{all.w}–{all.l}{all.d ? `–${all.d}` : ''}</b><span className="muted small">{t('{pct} won', { pct: pct(all.w, all.l) })}</span></div>
            <div><span className="muted small">{t('Games')}</span><b>{all.gw}–{all.gl}</b><span className="muted small">{t('{pct} won', { pct: pct(all.gw, all.gl) })}</span></div>
            <div><span className="muted small">{t('On the play')}</span><b>{play.w}–{play.l}{play.d ? `–${play.d}` : ''}</b><span className="muted small">{pct(play.w, play.l)}</span></div>
            <div><span className="muted small">{t('On the draw')}</span><b>{draw.w}–{draw.l}{draw.d ? `–${draw.d}` : ''}</b><span className="muted small">{pct(draw.w, draw.l)}</span></div>
          </section>
          <section>
            <h3>{t('By matchup')}</h3>
            <div className="mana-table-wrap">
              <table className="mana-table">
                <thead><tr><th>{t('Opponent')}</th><th className="num">{t('Matches')}</th><th className="num">{t('Won')}</th><th className="num">{t('Games')}</th></tr></thead>
                <tbody>{byOpp.map(x => <tr key={x.o}><td>{x.o}</td><td className="num">{x.w}–{x.l}{x.d ? `–${x.d}` : ''}</td><td className="num">{pct(x.w, x.l)}</td><td className="num">{x.gw}–{x.gl}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
          <section>
            <h3>{t('Matches')}</h3>
            <ul className="ml-list">
              {list.map(m => (
                <li key={m.id}>
                  <span className={`ml-badge ${m.result === 'W' ? 'win' : m.result === 'L' ? 'loss' : ''}`}>{m.result}</span>
                  <span className="ml-main"><b>{m.opponent}</b> <span className="muted small">{m.gw}–{m.gl}{m.gd ? `–${m.gd}` : ''}{m.start ? ` · ${m.start === 'play' ? t('on the play') : t('on the draw')}` : ''}{m.event ? ` · ${m.event}` : ''}{m.played_on ? ` · ${m.played_on}` : ''}</span>
                    {m.notes && <span className="small ml-note">{m.notes}</span>}</span>
                  <button className="btn small ghost" onClick={() => edit(m)} aria-label={t('Edit match')}><Icon name="edit" size={14} /></button>
                  <button className="btn small ghost" onClick={() => remove(m)} aria-label={t('Delete match')}><Icon name="trash" size={14} /></button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
