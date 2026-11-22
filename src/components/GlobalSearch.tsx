// Top bar search. What it searches follows the section you're in:
//   Previews → the previewed cards (this set, or every set on /previews)
//   Tournaments, Meta, Reports, tournament lists, players → players, events, archetypes and cards in tournament results
//   Decks → archetypes, cards and brewers in community decks
//   everywhere else → cards (Enter with nothing picked opens the full card search)
import { archetypePath } from '../lib/slug';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CardImg, Icon, Mana } from './ui';
import { useDb } from '../state';
import { searchCards } from '../lib/search';
import { cardPath, displayName, displayPid } from '../lib/data';
import { match, navigate, useRoute } from '../router';
import * as api from '../lib/api';
import * as ms from '../lib/metascout';
import { FORMAT_LABEL } from '../lib/types';
import type { Db } from '../lib/data';
import { t, tn, dateLocale } from '../lib/i18n';

type Hit = { key: string; group: string; to: string; label: string; sub?: string; thumb?: ReactNode; mana?: string; preview?: string };
type Mode = {
  id: string; placeholder: string;
  /** Instant results (local data). */
  now?: (q: string, db: Db) => Hit[];
  /** Results that need a request; merged in when they arrive. */
  later?: (q: string) => Promise<Hit[]>;
  /** Where Enter goes when nothing is highlighted. */
  enter?: (q: string) => string;
};

const enc = encodeURIComponent;
const icon = (name: string) => <span className="gs-icon" aria-hidden="true"><Icon name={name} size={16} /></span>;
const fmtDate = (d: string) => (d ? new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString(dateLocale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const fmtName = (f: string) => FORMAT_LABEL[f as keyof typeof FORMAT_LABEL] || f;

function cardHits(db: Db, q: string, limit: number, to: (name: string, id: string) => string, sub?: string): Hit[] {
  return searchCards(db.cards, q, null, { format: '', limit }).hits.map(c => ({
    key: `card:${c.i}`, group: 'Cards', to: to(c.n, c.i), label: displayName(c), sub: c.ja ? c.n : (sub || c.t), mana: c.m, preview: displayPid(c),
    thumb: <CardImg pid={displayPid(c)} alt="" size="small" className="picker-thumb" />,
  }));
}

/* ---------- previews ---------- */
const previewCache = new Map<string, Promise<api.PreviewCard[]>>();
const previewCards = (code: string) => {
  if (!previewCache.has(code)) {
    const p = api.previewSet(code).then(r => r.cards);
    p.catch(() => previewCache.delete(code));
    previewCache.set(code, p);
  }
  return previewCache.get(code)!;
};
async function previewHits(q: string, code: string | null): Promise<Hit[]> {
  const sets = code ? [{ code, name: '' }] : (await api.previewSets()).map(s => ({ code: s.code, name: s.name }));
  const all = (await Promise.all(sets.map(async s => (await previewCards(s.code).catch(() => [])).map(c => ({ c, set: s }))))).flat();
  const ql = q.toLowerCase();
  const score = (c: api.PreviewCard) => {
    const n = c.name.toLowerCase();
    if (n === ql) return 0;
    if (n.startsWith(ql)) return 1;
    if (n.split(/[\s,/-]+/).some(w => w.startsWith(ql))) return 2;
    if (n.includes(ql)) return 3;
    if (c.type_line.toLowerCase().includes(ql)) return 4;
    if ((c.text || '').toLowerCase().includes(ql) || c.faces?.some(f => f.text.toLowerCase().includes(ql))) return 5;
    return -1;
  };
  // One row per card: the regular printing over showcase/borderless variants.
  const best = new Map<string, { c: api.PreviewCard; set: { code: string; name: string }; s: number }>();
  for (const { c, set } of all) {
    const s = score(c);
    if (s < 0) continue;
    const k = c.oracle_id || c.id, cur = best.get(k);
    if (!cur || (cur.c.variant && !c.variant)) best.set(k, { c, set, s });
  }
  return [...best.values()].sort((a, b) => a.s - b.s || a.c.name.localeCompare(b.c.name)).slice(0, 12).map(({ c, set }) => ({
    key: `pv:${c.id}`, group: 'Preview cards', to: `/previews/${set.code}?card=${enc(c.id)}`, label: c.name,
    sub: [c.type_line, set.name].filter(Boolean).join(' · '), mana: c.mana,
    thumb: <img className="card-img picker-thumb" src={c.img[0]} alt="" loading="lazy" decoding="async" />,
  }));
}

/* ---------- tournaments ---------- */
async function tournamentHits(q: string): Promise<Hit[]> {
  const [players, events, archs] = await Promise.all([
    q.length >= 3 ? ms.searchPlayers(q, 5).catch(() => []) : Promise.resolve([]),
    ms.searchEvents(q, 5).catch(() => []),
    ms.searchArchetypes(q, 6).catch(() => []),
  ]);
  return [
    ...players.map(p => ({ key: `pl:${p.player}`, group: 'Players', to: `/players/${enc(p.player)}`, label: p.player, thumb: icon('user'),
      sub: (p.lists >= 40 ? t('40+ lists') : tn(p.lists, '{n} list', '{n} lists')) + ' · ' + t('latest {what}', { what: [p.deck_name, fmtName(p.format), fmtDate(p.date)].filter(Boolean).join(', ') }) })),
    ...events.map(e => ({ key: `ev:${e.id}`, group: 'Events', to: `/events/${enc(e.id)}`, label: e.name, thumb: icon('trophy'),
      sub: [fmtName(e.format), fmtDate(e.date), e.players ? t('{n} players', { n: e.players.toLocaleString() }) : '', ms.CATEGORY_SHORT[ms.categorize(e)]].filter(Boolean).join(' · ') })),
    ...archs.map(a => ({ key: `ar:${a.id}`, group: 'Decks', to: archetypePath(a.id, a.name, a.format), label: a.name, sub: t('{format} archetype', { format: fmtName(a.format) }), thumb: icon('list') })),
  ];
}

/* ---------- community decks ---------- */
async function deckHits(q: string): Promise<Hit[]> {
  const [archs, brewers] = await Promise.all([ms.searchArchetypes(q, 12).catch(() => []), api.searchBrewers(q).catch(() => [])]);
  const names = [...new Set(archs.map(a => a.name))].slice(0, 5);
  return [
    ...names.map(n => ({ key: `da:${n}`, group: 'Archetypes', to: `/decks?q=${enc(n)}`, label: n, sub: t('Community decks of this archetype'), thumb: icon('list') })),
    ...brewers.map(b => ({ key: `br:${b.username}`, group: 'Brewers', to: `/users/${enc(b.username)}`, label: b.username, sub: tn(b.decks, '{n} public deck', '{n} public decks'), thumb: icon('user') })),
  ];
}

function modeFor(path: string): Mode {
  if (path === '/previews' || path.startsWith('/previews/')) {
    const code = match('/previews/:code', path)?.code || null;
    return { id: `previews:${code || ''}`, placeholder: code ? t('Search this set’s previews') : t('Search preview cards'), later: q => previewHits(q, code) };
  }
  if (/^\/(events|lists|meta|reports|players)(\/|$)/.test(path)) {
    return {
      id: 'tournaments', placeholder: t('Player, event, deck or card'),
      later: tournamentHits,
      now: (q, db) => cardHits(db, q, 4, n => `/decks?card=${enc(n)}`, t('Tournament lists that play it')),
    };
  }
  if (path === '/decks') {
    return {
      id: 'decks', placeholder: t('Archetype, card or brewer'),
      now: (q, db) => [
        { key: 'dq', group: 'Archetypes', to: `/decks?q=${enc(q)}`, label: t('Decks named “{q}”', { q }), thumb: icon('search') },
        ...cardHits(db, q, 4, n => `/decks?card=${enc(n)}`, t('Decks that play it')),
      ],
      later: deckHits,
      enter: q => `/decks?q=${enc(q)}`,
    };
  }
  return { id: 'cards', placeholder: t('Search cards'), now: (q, db) => cardHits(db, q, 12, (_, id) => cardPath({ i: id })), enter: q => `/cards?q=${enc(q)}` };
}

const GROUP_ORDER = ['Preview cards', 'Players', 'Events', 'Decks', 'Archetypes', 'Cards', 'Brewers'];
// Group names double as sort keys, so they are translated only where shown.
const GROUP_LABEL: Record<string, string> = { 'Preview cards': t('Preview cards'), Players: t('Players'), Events: t('Events'), Decks: t('Decks'), Archetypes: t('Archetypes'), Cards: t('Cards'), Brewers: t('Brewers') };

export function GlobalSearch() {
  const { path } = useRoute();
  const { db } = useDb();
  const mode = useMemo(() => modeFor(path), [path]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [later, setLater] = useState<{ q: string; hits: Hit[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const text = q.trim();

  // A new section starts a fresh search.
  useEffect(() => { setQ(''); setLater(null); setOpen(false); }, [mode.id]);
  useEffect(() => {
    const close = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  useEffect(() => {
    if (!mode.later || text.length < 2) { setLater(null); setBusy(false); return; }
    let alive = true;
    setBusy(true);
    const t = setTimeout(() => {
      mode.later!(text).then(h => { if (alive) setLater({ q: text, hits: h }); }).catch(() => { if (alive) setLater({ q: text, hits: [] }); }).finally(() => { if (alive) setBusy(false); });
    }, 220);
    return () => { alive = false; clearTimeout(t); };
  }, [mode, text]);

  const hits = useMemo(() => {
    if (text.length < 2) return [];
    const all = [...(db && mode.now ? mode.now(text, db) : []), ...(later?.q === text ? later.hits : [])];
    return [...all].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
  }, [db, mode, text, later]);
  useEffect(() => setActive(mode.enter ? -1 : 0), [text, mode]);
  useEffect(() => { if (active >= hits.length) setActive(hits.length ? (mode.enter ? -1 : 0) : -1); }, [hits.length]);

  const go = (to: string) => { navigate(to); setQ(''); setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(hits.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(mode.enter ? -1 : 0, a - 1)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (hits[active]) go(hits[active].to);
      else if (text.length >= 2 && mode.enter) go(mode.enter(text));
      else if (hits[0]) go(hits[0].to);
    }
    else if (e.key === 'Escape') setOpen(false);
  };

  const showList = open && text.length >= 2;
  const placeholder = mode.now && !db ? t('Loading cards…') : mode.placeholder;
  let lastGroup = '';
  return (
    <div className="global-search" ref={box}>
      <div className="picker compact">
        <div className="add-input">
          <Icon name="search" />
          <input value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
            placeholder={placeholder} aria-label={mode.placeholder} autoComplete="off" spellCheck={false}
            role="combobox" aria-expanded={showList && hits.length > 0} aria-controls="global-search-list"
            aria-activedescendant={hits[active] ? `gs-${active}` : undefined} />
        </div>
        {showList && (hits.length > 0 || !busy) && (
          <ul className="picker-list gs-list" id="global-search-list" role="listbox" aria-label={t('Search results')}>
            {hits.map((h, i) => {
              const head = h.group !== lastGroup && hits.some(x => x.group !== h.group) ? h.group : '';
              lastGroup = h.group;
              return (
                <li key={h.key} role="presentation">
                  {head && <div className="gs-group" role="presentation">{GROUP_LABEL[head] || head}</div>}
                  <button type="button" id={`gs-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''}
                    onMouseEnter={() => setActive(i)} onClick={() => go(h.to)} data-preview={h.preview}>
                    {h.thumb || <span className="gs-icon" />}
                    <span className="picker-name">{h.label}</span>
                    {h.mana ? <Mana cost={h.mana} size={13} /> : <span />}
                    {h.sub ? <span className="picker-type muted">{h.sub}</span> : null}
                  </button>
                </li>
              );
            })}
            {busy && <li className="gs-note muted small" role="presentation">{t('Searching…')}</li>}
            {!busy && !hits.length && <li className="gs-note muted small" role="presentation">{t('Nothing matches “{text}”.', { text })}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
