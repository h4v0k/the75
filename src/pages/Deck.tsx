import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Empty, ErrorBox, Icon, Menu, MenuItem, Modal, Segmented, Spinner, copyText } from '../components/ui';
import { DeckView, type ViewMode } from '../components/deck/Views';
import { BuyPanel, LegalityPanel, SampleHand, StatsPanel } from '../components/deck/Sidebar';
import { CardModal, ExportModal, ImportModal, SettingsModal, type LinePatch } from '../components/deck/DeckModals';
import { SbGuidePanel } from '../components/deck/SbGuide';
import { MatchLog } from '../components/deck/MatchLog';
import { ProxyModal } from '../components/deck/Proxies';
import { closestArchetype, spicyCards, type ArchMatch } from '../lib/archmatch';
import { CardPicker } from '../components/CardPicker';
import { ColorPips } from '../components/DeckTile';
import { Markdown } from '../components/Markdown';
import { Link, navigate, setQuery, useRoute } from '../router';
import { pref, setPref, toast, useAuth, useDb } from '../state';
import { useLines, useTitle } from '../hooks';
import * as api from '../lib/api';
import { imgUrl, printingsFor } from '../lib/data';
import { NEXT_ROTATION, rotatingNames, rotationDateLabel, rotationUpcoming } from '../lib/rotation';
import { ago, autoCover, deckColors, fmtDate, linePrice, sum, type GroupMode, type SortKey } from '../lib/cards';
import { exportList } from '../lib/decklist';
import { RegSheetModal } from '../components/deck/RegSheet';
import { DeckImageModal } from '../components/deck/DeckImage';
const ManaModal = lazy(() => import('../components/deck/ManaModal').then(m => ({ default: m.ManaModal })));
import type { ImportEntry } from '../lib/convert';
import { cardProblem, isLegal } from '../lib/legality';
import { massEntry } from '../lib/tcgplayer';
import { BOARD_LABEL, FORMAT_LABEL, isCommander, type Board, type Card, type DeckEntry, type DeckRow, type Line } from '../lib/types';
import { sourceLink } from '../lib/importers';
import { APPROX_LABEL, approxSource } from '../lib/deckshot';
import { t, tn } from '../lib/i18n';

const slim = (e: DeckEntry): DeckEntry => ({ o: e.o, p: e.p, q: e.q, b: e.b, n: e.n, ...(e.f ? { f: e.f } : {}) });
const sameLine = (a: DeckEntry, b: DeckEntry) => a.o === b.o && a.p === b.p && a.b === b.b && (a.f || '') === (b.f || '');
function merged(list: DeckEntry[]): DeckEntry[] {
  const out: DeckEntry[] = [];
  for (const e of list) { if (e.q <= 0) continue; const m = out.find(x => sameLine(x, e)); if (m) m.q = Math.min(250, m.q + e.q); else out.push({ ...e }); }
  return out;
}

export function DeckPage({ id }: { id: string }) {
  const { user, ready: authReady } = useAuth();
  const { query } = useRoute();
  const [row, setRow] = useState<DeckRow | null>(null);
  const [entries, setEntries] = useState<DeckEntry[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [tab, setTab] = useState<'deck' | 'primer' | 'guide' | 'log'>('deck');
  const [board, setBoard] = useState<Board>('main');
  const [mode, setMode] = useState<ViewMode>(pref('view', 'text'));
  const [group, setGroup] = useState<GroupMode>(pref('group', 'type'));
  const [sort, setSort] = useState<SortKey>(pref('sort', 'mv'));
  const [highlight, setHighlight] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<null | { kind: 'card'; key: string } | { kind: 'import' | 'bulk' | 'export' | 'image' | 'reg' | 'settings' | 'delete' | 'mana' | 'proxies' }>(null);
  const [editing, setEditing] = useState(query.get('edit') === '1');
  // Follows ?edit=1 when it changes (e.g. after "Copy to my decks" lands on the new deck).
  const editQ = query.get('edit') === '1';
  useEffect(() => { setEditing(editQ); }, [editQ]);
  const isOwner = !!user && !!row && user.id === row.owner;
  const editable = isOwner && editing;
  const { lines, ready, error: linesError, retry: retryLines } = useLines(entries);
  useTitle(row?.name);

  // Spicy picks: compare with the closest archetype's winning lists (only decks that closely match one).
  const { db } = useDb();
  const [arch, setArch] = useState<ArchMatch | null>(null);
  const mainSig = ready ? lines.filter(l => l.b === 'main' || l.b === 'cmdr').map(l => `${l.b === 'cmdr' ? 'C:' : ''}${l.q} ${l.card?.n || l.n}`).sort().join('|') : '';
  useEffect(() => {
    if (!db || !row || !mainSig || user?.hide_spicy) { setArch(null); return; }
    let live = true;
    const deck = lines.filter(l => l.b === 'main').map(l => ({ name: l.card?.n || l.n, qty: l.q }));
    const colors = [...new Set(deck.flatMap(d => ((lines.find(l => (l.card?.n || l.n) === d.name)?.card?.m || '').match(/\{([WUBRG])\}/g) || []).map(x => x[1])))].join('');
    const commanders = lines.filter(l => l.b === 'cmdr').map(l => l.card?.f?.[0] || l.card?.n || l.n);
    const t = setTimeout(() => closestArchetype(db, row.format, deck, colors, commanders).then(a => live && setArch(a)), 600);
    return () => { live = false; clearTimeout(t); };
  }, [db, row?.format, mainSig, user?.hide_spicy]);

  // Standard rotation preview: an opt-in checkbox marks the cards leaving Standard at the next rotation (Standard decks
  // only, until the rotation date). Remembered in the browser.
  const rotationOn = row?.format === 'standard' && rotationUpcoming();
  const [showRot, setShowRot] = useState(pref('rotation', '') === '1');
  const [rotating, setRotating] = useState<Set<string>>(new Set());
  const cardSig = ready ? [...new Set(lines.map(l => l.card?.i || ''))].sort().join('|') : '';
  useEffect(() => {
    if (!db || !rotationOn || !showRot || !cardSig) { setRotating(new Set()); return; }
    let live = true;
    const oids = [...new Set(lines.map(l => l.card?.i).filter((x): x is string => !!x))];
    printingsFor(oids).then(m => live && setRotating(rotatingNames(lines, m, db.sets)), () => {});
    return () => { live = false; };
  }, [db, rotationOn, showRot, cardSig]);

  /* ---------- load ---------- */
  const loadSeq = useRef(0);
  const uid = user?.id;
  const updatedAt = useRef<string | undefined>(undefined);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true); setError(null);
    try {
      const d = await api.getDeck(id);
      if (seq !== loadSeq.current) return;
      updatedAt.current = d.updated_at; setRow(d); setEntries((d.cards || []).filter(e => e && e.o && e.q > 0));
      if (!uid || uid !== d.owner) api.recordView(d.id);
    } catch (e: any) { if (seq === loadSeq.current) { if (e.status === 404) setRow(null); else setError(e); } }
    finally { if (seq === loadSeq.current) setLoading(false); }
  }, [id, uid]);
  // Wait for sign-in to settle, so your own private deck doesn't flash "not found" and your own views aren't counted.
  useEffect(() => { if (authReady) load(); }, [load, authReady]);
  useEffect(() => () => { loadSeq.current++; }, []);
  useEffect(() => { if (query.get('import') === '1' && isOwner) { setEditing(true); setModal({ kind: 'import' }); setQuery({ import: null, edit: '1' }); } }, [isOwner]);

  /* ---------- saving ---------- */
  const pending = useRef<api.DeckWrite>({});
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef<Promise<void>>(Promise.resolve());
  const dead = useRef(false); // set on unmount and after delete: nothing may save or re-arm a timer after that
  const fails = useRef(0); // failures in a row, for the backoff
  const toasted = useRef(false); // one toast per failure streak
  const conflictRef = useRef(false);
  const stuckRef = useRef(false); // last save failed with a 4xx that retrying won't fix
  const stashKey = `the75:unsaved:${id}`;
  const [stashed, setStashed] = useState<api.DeckWrite | null>(null);
  const [conflict, setConflict] = useState(false);
  const flush = useCallback((last = false) => {
    inflight.current = inflight.current.then(async () => {
      if ((dead.current && !last) || conflictRef.current) return;
      const p = pending.current; pending.current = {};
      if (!Object.keys(p).length) return;
      setStatus('Saving…');
      try {
        const r = await api.saveDeck(id, p, updatedAt.current);
        fails.current = 0; toasted.current = false; stuckRef.current = false; try { sessionStorage.removeItem(stashKey); } catch { /* ignore */ }
        if (r.updated_at) { updatedAt.current = r.updated_at; setRow(x => x && { ...x, updated_at: r.updated_at }); }
        if (!Object.keys(pending.current).length) setStatus('Saved');
      } catch (e: any) {
        pending.current = { ...p, ...pending.current };
        if (e.status === 409 && e.body?.conflict) { conflictRef.current = true; clearTimeout(timer.current); setConflict(true); return; }
        setStatus('Not saved');
        stuckRef.current = !!e.status && e.status < 500 && e.status !== 429;
        if (!toasted.current) { toasted.current = true; toast(t('Couldn’t save: {message}', { message: e.message }), 'bad'); }
        // Only a dropped connection or a server error is worth retrying; a 4xx will fail the same way again.
        if ((!e.status || e.status >= 500 || e.status === 429) && !dead.current) {
          const ra = Number(e.body?.retry_after ?? e.body?.retryAfter ?? e.retryAfter);
          // Never retry before the server says the limit clears; otherwise back off 5s, 10s, 20s… up to a minute.
          const wait = Math.max(Math.min(60000, 5000 * 2 ** fails.current++), Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0);
          clearTimeout(timer.current); timer.current = window.setTimeout(() => flushRef.current(), wait);
        }
      }
    });
    return inflight.current;
  }, [id]);
  const flushRef = useRef(flush); flushRef.current = flush;
  const queue = useCallback((patch: api.DeckWrite) => {
    pending.current = { ...pending.current, ...patch };
    if (conflictRef.current) return;
    setStatus('Saving…');
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flush(), 700);
  }, [flush]);
  useEffect(() => {
    const has = () => Object.keys(pending.current).length > 0;
    const stuck = () => has() && (conflictRef.current || stuckRef.current);
    const stash = () => { try { if (stuck()) sessionStorage.setItem(stashKey, JSON.stringify(pending.current)); } catch { /* storage unavailable */ } };
    const warn = (e: BeforeUnloadEvent) => { if (has()) { flush(); if (stuck()) stash(); e.preventDefault(); e.returnValue = ''; } };
    // Phones often skip beforeunload, so also save when the tab is hidden or the page is put away.
    const away = () => { if (has() && !conflictRef.current) { clearTimeout(timer.current); flush(); } stash(); };
    const hidden = () => { if (document.visibilityState === 'hidden') away(); };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('beforeunload', warn); window.removeEventListener('pagehide', away); document.removeEventListener('visibilitychange', hidden);
      stash(); clearTimeout(timer.current); flush(true);
    };
  }, [flush, stashKey]);
  // Unsaved edits stashed by an earlier visit (a conflict or rejected save) are offered back once the deck has loaded.
  useEffect(() => {
    if (!row || !isOwner) return;
    try { const raw = sessionStorage.getItem(stashKey); if (raw) setStashed(JSON.parse(raw)); } catch { /* ignore */ }
  }, [!!row, isOwner, stashKey]);
  const settleStash = (restore: boolean) => {
    const w = stashed; setStashed(null);
    try { sessionStorage.removeItem(stashKey); } catch { /* ignore */ }
    if (restore && w) {
      if (w.cards) setEntries(w.cards);
      const { cards, ...rest } = w; void cards;
      if (Object.keys(rest).length) setRow(r => r && { ...r, ...rest } as DeckRow);
      queue(w);
    }
  };
  useEffect(() => { dead.current = false; return () => { dead.current = true; clearTimeout(timer.current); }; }, []);
  const loadLatest = () => {
    stuckRef.current = false; try { sessionStorage.removeItem(stashKey); } catch { /* ignore */ }
    conflictRef.current = false; setConflict(false); pending.current = {}; fails.current = 0; toasted.current = false; clearTimeout(timer.current);
    lastSummary.current = ''; setStatus(''); load();
  };
  const keepMine = () => { conflictRef.current = false; setConflict(false); updatedAt.current = undefined; flush(); };

  // Price, colors and cover are worked out here (the server only stores them) once printings have loaded.
  const lastSummary = useRef('');
  useEffect(() => {
    if (!isOwner || !ready || !row) return;
    // Never save a price worked out before every card's printing is in (it would read as $0).
    // `ready` means every card's printing file has been tried; a card with no printings is skipped, not waited on.
    const buy = lines.filter(l => l.b !== 'maybe' && l.print);
    const price = Math.round(sum(buy, l => (linePrice(l) || 0) * l.q) * 100) / 100;
    const colors = deckColors(lines);
    const cover = row.cover && lines.some(l => l.p === row.cover) ? row.cover : autoCover(lines);
    const s = `${price}|${colors}|${cover}`;
    if (!lastSummary.current) { lastSummary.current = `${row.price}|${row.colors}|${row.cover}`; }
    if (s !== lastSummary.current) { lastSummary.current = s; queue({ price, colors, cover }); setRow(r => r && { ...r, price, colors, cover }); }
  }, [isOwner, ready, lines]);

  const commit = (next: DeckEntry[]) => { const m = merged(next).map(slim); setEntries(m); queue({ cards: m }); };
  const patchRow = (patch: Partial<DeckRow>) => {
    setRow(r => r && { ...r, ...patch });
    const send = { ...patch } as api.DeckWrite;
    if ('name' in send && !String(send.name || '').trim()) delete send.name;
    if (Object.keys(send).length) queue(send);
  };

  /* ---------- edits ---------- */
  const addCard = (c: Card, opts: { qty?: number; side?: boolean }) => {
    const cmd = isCommander(row?.format);
    const b: Board = opts.side && !cmd ? 'side' : board;
    // cEDH is singleton: one of each card across the deck and the commander zone, except basics and "any number" cards.
    if (cmd && b !== 'maybe' && !c.bl && !c.q && entries.some((e: DeckEntry) => e.o === c.i && e.b !== 'maybe')) { toast(t('{name} is already in the deck (one of each card in cEDH)', { name: c.n }), 'bad'); return; }
    if (cmd && b === 'cmdr' && sum(entries.filter((e: DeckEntry) => e.b === 'cmdr'), (e: DeckEntry) => e.q) >= 2) { toast(t('A deck has at most two commanders'), 'bad'); return; }
    const qty = cmd && b !== 'maybe' && !c.bl && !c.q ? 1 : opts.qty || 1;
    // Adding a card you already have keeps the printing you picked for it.
    const have = entries.find(e => e.o === c.i && e.b === b) || entries.find(e => e.o === c.i);
    commit([...entries, { o: c.i, p: have?.p || c.d, q: qty, b, n: c.n, ...(have?.f ? { f: have.f } : {}) }]);
    toast(b !== 'main' ? t('Added {qty}× {name} to {board}', { qty, name: c.n, board: BOARD_LABEL[b].toLowerCase() }) : t('Added {qty}× {name}', { qty, name: c.n }), 'ok');
  };
  const keyOf = (e: DeckEntry) => `${e.o}|${e.p}|${e.b}|${e.f || ''}`;
  const changeLine = (l: DeckEntry, patch: LinePatch) => {
    let nextKey = '';
    const next = entries.map(e => {
      if (!sameLine(e, l)) return e;
      const n = { ...e };
      if (patch.q !== undefined) n.q = Math.max(0, Math.min(250, patch.q));
      if (patch.b) n.b = patch.b;
      if (patch.p) n.p = patch.p;
      if (patch.f) { if (patch.f === 'n') delete n.f; else n.f = patch.f; }
      nextKey = keyOf(n);
      return n;
    });
    commit(next);
    if (modal?.kind === 'card' && nextKey && (patch.b || patch.p || patch.f)) setModal({ kind: 'card', key: nextKey });
  };
  // A line that didn't name a printing uses the printing already in the deck (and, when replacing, its finish).
  const keepPrinting = (replacing: boolean) => (e: ImportEntry): DeckEntry => {
    const { named, ...rest } = e;
    const old = entries.find(o => o.o === e.o && o.b === e.b) || entries.find(o => o.o === e.o);
    if (!old || named) return rest;
    const f = rest.f || (replacing ? old.f : undefined);
    const offered = lines.find(l => l.o === old.o && l.p === old.p)?.print?.f;
    const out: DeckEntry = { ...rest, p: old.p };
    if (f && (!offered || offered.includes(f))) out.f = f; else delete out.f;
    return out;
  };
  const applyImport = (incoming: ImportEntry[], how: 'add' | 'replace', meta: { title?: string }) => {
    let next: DeckEntry[];
    if (how === 'replace') {
      // A card that stays keeps the printing you'd picked, unless the import names one.
      next = incoming.map(keepPrinting(true));
    } else next = [...entries, ...incoming.map(keepPrinting(false))];
    commit(next);
    if (meta.title && row && /^untitled deck$/i.test(row.name)) patchRow({ name: meta.title.slice(0, 80) });
    setModal(null);
    toast(how === 'replace' ? t('Deck replaced') : tn(sum(incoming, e => e.q), 'Added {n} card', 'Added {n} cards'), 'ok');
  };

  /* ---------- actions ---------- */
  const toggleLike = async () => {
    if (!user?.username) { navigate(`/login?next=/decks/${id}`); return; }
    if (!row) return;
    const on = !row.liked;
    setRow(r => r && { ...r, liked: on, like_count: Math.max(0, r.like_count + (on ? 1 : -1)) });
    try { await api.setLike(row.id, on); } catch (e: any) { setRow(r => r && { ...r, liked: !on, like_count: Math.max(0, r.like_count + (on ? -1 : 1)) }); toast(e.message, 'bad'); }
  };
  const share = async () => { const ok = await copyText(location.origin + `/decks/${id}`); toast(ok ? (row?.is_public ? t('Link copied') : t('Link copied. This deck is private, so only you can open it.')) : t('Couldn’t copy the link'), ok ? 'ok' : 'bad'); };
  const clone = async () => {
    if (!user?.username) { navigate(`/login?next=/decks/${id}`); return; }
    if (!row) return;
    try {
      const d = await api.createDeck({ name: `Copy of ${row.name}`.slice(0, 80), format: row.format, cards: entries.map(slim), cover: row.cover, price: row.price, colors: row.colors, description: row.description, archetype: row.archetype, is_public: false });
      toast(t('Copied to your decks'), 'ok'); navigate(`/decks/${d.id}?edit=1`);
    } catch (e: any) { toast(e.message, 'bad'); }
  };
  const remove = async () => {
    dead.current = true; clearTimeout(timer.current); pending.current = {};
    try { await api.deleteDeck(id); toast(t('Deck deleted')); navigate('/my/decks'); } catch (e: any) { dead.current = false; toast(e.message, 'bad'); }
  };
  const feature = async () => {
    if (!row) return;
    try { await api.setFeatured(row.id, !row.featured); setRow({ ...row, featured: !row.featured }); toast(row.featured ? t('Removed from featured') : t('Featured on the home page'), 'ok'); } catch (e: any) { toast(e.message, 'bad'); }
  };
  const showProblems = (names: string[]) => {
    setHighlight(new Set(names)); setTab('deck');
    setTimeout(() => document.querySelector('.hl')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
    setTimeout(() => setHighlight(new Set()), 4000);
  };

  const boardLines = useMemo(() => lines.filter(l => l.b === board), [lines, board]);
  const sideLines = useMemo(() => lines.filter(l => l.b === 'side'), [lines]);
  const cmdrLines = useMemo(() => lines.filter(l => l.b === 'cmdr'), [lines]);
  const counts = useMemo(() => ({ main: sum(lines.filter(l => l.b === 'main'), l => l.q), side: sum(sideLines, l => l.q), maybe: sum(lines.filter(l => l.b === 'maybe'), l => l.q), cmdr: sum(cmdrLines, l => l.q) }), [lines]);

  // For the deck image: private decks show only the site address, never their link.
  const imgDeck = useMemo(() => ({
    name: row?.name || '', format: row?.format || 'standard', designer: row?.owner_profile?.username || '',
    url: row?.is_public ? `the75.gg/decks/${row.id}` : 'the75.gg',
    cover: (row?.cover && lines.some(l => l.p === row.cover) ? row.cover : autoCover(lines)) || '',
  }), [row?.name, row?.format, row?.owner_profile?.username, row?.is_public, row?.id, row?.cover, lines]);
  if (loading) return <Spinner label={t('Loading deck…')} />;
  if (error) return <div className="wrap page"><ErrorBox error={error} onRetry={load} /></div>;
  if (linesError) return <div className="wrap page"><ErrorBox error={linesError} onRetry={retryLines} /></div>;
  if (!row) return <div className="wrap page"><Empty title={t('Deck not found')} icon="warn"><p>{t('It may have been deleted or made private.')}</p><Link to="/decks" className="btn">{t('Browse decks')}</Link></Empty></div>;

  const cover = imgUrl(row.cover || autoCover(lines), 'art_crop');
  // Scryfall asks that cropped art keeps its artist and copyright credit somewhere on the same screen.
  const coverArtist = (() => { const pid = row.cover || autoCover(lines); return pid ? lines.find(l => l.p === pid)?.print?.a || '' : ''; })();
  const modalLine = modal?.kind === 'card' ? lines.find(l => keyOf(l) === modal.key) : undefined;
  const legal = ready && isLegal(lines, row.format);
  const me = massEntry(lines.filter(l => l.b !== 'maybe'));
  const cardRefs = new Map(lines.filter(l => l.card).map(l => [l.card!.n.toLowerCase(), { name: l.card!.n, image: l.p }]));
  const spicyNames = arch && !user?.hide_spicy ? spicyCards(arch, lines.filter(l => l.b !== 'maybe' && l.b !== 'cmdr').map(l => ({ name: l.card?.n || l.n, board: l.b === 'side' ? 'side' as const : 'main' as const, basic: /\bBasic\b/.test(l.card?.t || '') }))) : new Map<string, number>();
  const viewProps = { format: row.format, group, sort, editable, highlight, spicy: spicyNames, spicyArch: arch?.name, rotating, rotatingDate: rotationDateLabel(), onOpen: (l: Line) => setModal({ kind: 'card', key: keyOf(l) }), onQty: (l: Line, q: number) => changeLine(l, { q }) };
  const rotQty = sum(lines.filter(l => (l.b === 'main' || l.b === 'side') && rotating.has(l.card?.n || l.n)), l => l.q);
  const cmd = isCommander(row.format); // cEDH: commander zone, no sideboard, none of the 60-card tools
  const illegal = ready ? [...new Set(lines.filter(l => l.b !== 'maybe' && cardProblem(l, row.format)?.level === 'bad').map(l => l.card?.n || l.n))] : [];

  return (
    <div className="deck-page">
      <header className="deck-hero" style={cover ? { ['--cover' as any]: `url("${cover}")` } : undefined}>
        <div className="wrap deck-hero-inner">
          <div className="deck-hero-text">
            <div className="deck-badges">
              <span className={`fmt-badge ${row.format}`}>{FORMAT_LABEL[row.format]}</span>
              {ready && <span className={`fmt-badge ${legal ? 'legal' : 'illegal'}`}>{legal ? t('Legal') : t('Not legal')}</span>}
              {!row.is_public && <span className="fmt-badge private" title={user && user.id !== row.owner ? t('Private deck. You can see it because Show private decks is on in your admin settings.') : t('Only you can see this deck')}>{t('Private')}</span>}
              {row.featured && <span className="fmt-badge featured"><Icon name="star" size={11} />{t('Featured')}</span>}
              {row.archetype && <span className="fmt-badge">{row.archetype}</span>}
              <ColorPips colors={row.colors} />
            </div>
            {editable && <h1 className="sr-only">{row.name}</h1>}
            {editable ? (
              <input className="deck-title-input" value={row.name} maxLength={80} aria-label={t('Deck name')} onChange={e => patchRow({ name: e.target.value })} onBlur={e => { if (!e.target.value.trim()) patchRow({ name: 'Untitled deck' }); }} />
            ) : <h1 className="deck-title">{row.name}</h1>}
            <div className="deck-byline">
              {row.owner_profile && <Link to={`/users/${row.owner_profile.username}`} className="author"><Avatar pid={row.owner_profile.avatar} name={row.owner_profile.username} size={22} />{row.owner_profile.username}</Link>}
              <span title={fmtDate(row.updated_at)}>{t('Updated {when}', { when: ago(row.updated_at) })}</span>
              {coverArtist && <span className="art-credit">{t('Cover art: {artist} · © Wizards of the Coast', { artist: coverArtist })}</span>}
              <span className="stat"><Icon name="heart" size={13} />{row.like_count}</span>
              <span className="stat"><Icon name="eye" size={13} />{row.view_count}</span>
              {(() => { const a = approxSource(row.source); return a && <Link to={`/lists/${encodeURIComponent(a.listId)}`} className="stat"><Icon name="link" size={13} />{t('Source list')}</Link>; })()}
              {row.source?.startsWith('metascout:') && <Link to={`/lists/${encodeURIComponent(row.source.slice(10))}`} className="stat"><Icon name="link" size={13} />{t('Tournament list')}</Link>}
              {(() => { const src = sourceLink(row.source); return src && <a href={src.url} target="_blank" rel="noopener noreferrer" className="stat"><Icon name="external" size={13} />{t('From {site}', { site: src.site })}</a>; })()}
            </div>
            {(() => {
              const a = approxSource(row.source);
              if (!a) return null;
              // Shown until the owner dismisses it. Dismissing keeps the link to the tournament list and drops the
              // matching note we wrote into the description, unless they've since changed it.
              const dismiss = () => {
                const auto = /^(Matched to .+ in MTGO’s results|We couldn’t find this exact list)/.test(row.description || '');
                patchRow({ source: `metascout:${a.listId}`, ...(auto ? { description: '' } : {}) });
                toast(t('Got it. The note won’t show on this deck again.'), 'ok');
              };
              return <div className="approx-note" role="note"><Icon name="info" size={14} /> <span className="grow"><strong>{APPROX_LABEL}.</strong> {a.kind === 'player' ? t('Imported from a card-picture screenshot the75 can’t read, so this list was matched from MTGO’s tournament results instead.') : t('Imported from a card-picture screenshot the75 can’t read, so this is the closest list from recent tournament results, not the list in the picture.')}</span>{isOwner && <button type="button" className="btn small ghost approx-dismiss" onClick={dismiss}>{t('Dismiss')}</button>}</div>;
            })()}
            {row.description && <p className="deck-desc">{row.description}</p>}
          </div>
          <div className="deck-actions">
            {isOwner && <button className={`btn ${editing ? 'primary' : ''}`} onClick={() => { setEditing(e => !e); setQuery({ edit: editing ? null : '1' }); }}><Icon name={editing ? 'check' : 'edit'} />{editing ? t('Done') : t('Edit')}</button>}
            {!isOwner && <button className={`btn ${row.liked ? 'liked' : ''}`} onClick={toggleLike} aria-pressed={!!row.liked}><Icon name="heart" />{row.liked ? t('Liked') : t('Like')}</button>}
            <a className="btn" href={me.url} target="_blank" rel="noopener noreferrer"><Icon name="cart" />{t('Buy')}</a>
            <button className="btn" onClick={() => setModal({ kind: 'export' })}><Icon name="download" />{t('Export')}</button>
            {cmd ? null : counts.main > 60
              // Greyed out, but still tappable so phone users get the reason (a disabled button gives no feedback).
              ? <button className="btn" aria-disabled="true" onClick={() => toast(t('Mana suggestions are for 60-card decks. This one has {n} cards in the main deck.', { n: counts.main }), 'bad')} title={t('Mana suggestions are for 60-card decks')}><Icon name="bolt" />{t('Mana')}</button>
              : <button className="btn" onClick={() => setModal({ kind: 'mana' })} title={t('How many lands, and the color sources you need')}><Icon name="bolt" />{t('Mana')}</button>}
            <button className="btn" onClick={() => setModal({ kind: 'image' })} title={t('A picture of the deck to post or share')}><Icon name="image" />{t('Image')}</button>
            {!cmd && <button className="btn" onClick={() => setModal({ kind: 'reg' })} title={t('Wizards deck registration sheet, filled in')}><Icon name="list" />{t('Registration sheet')}</button>}
            <Menu label={<Icon name="dots" />} className="btn" title={t('More')}>
              <MenuItem icon="share" onClick={share}>{t('Copy link')}</MenuItem>
              <MenuItem icon="copy" onClick={async () => toast((await copyText(exportList(lines, 'arena'))) ? t('Copied for MTG Arena') : t('Couldn’t copy'), 'ok')}>{t('Copy for MTG Arena')}</MenuItem>
              <MenuItem icon="copy" onClick={async () => toast((await copyText(exportList(lines, 'mtgo'))) ? t('Copied for MTGO') : t('Couldn’t copy'), 'ok')}>{t('Copy for MTGO')}</MenuItem>
              <MenuItem icon="copy" onClick={clone}>{t('Copy to my decks')}</MenuItem>
              <MenuItem icon="image" onClick={() => setModal({ kind: 'proxies' })}>{t('Print proxies')}</MenuItem>
              {isOwner && <MenuItem icon="upload" onClick={() => { setEditing(true); setModal({ kind: 'import' }); }}>{t('Import cards')}</MenuItem>}
              {isOwner && <MenuItem icon="list" onClick={() => { setEditing(true); setModal({ kind: 'bulk' }); }}>{t('Edit as text')}</MenuItem>}
              {isOwner && <MenuItem icon="edit" onClick={() => setModal({ kind: 'settings' })}>{t('Deck settings')}</MenuItem>}
              {user?.is_admin && row.is_public && <MenuItem icon="star" onClick={feature}>{row.featured ? t('Unfeature') : t('Feature on home page')}</MenuItem>}
              {isOwner && <MenuItem icon="trash" danger onClick={() => setModal({ kind: 'delete' })}>{t('Delete deck')}</MenuItem>}
            </Menu>
          </div>
        </div>
      </header>

      <div className="wrap deck-tabs-bar">
        <nav className="tabs" aria-label={t('Deck sections')}>
          <button className={tab === 'deck' ? 'on' : ''} onClick={() => setTab('deck')}>{t('Deck')} <span className="count">{cmd ? `${counts.main + counts.cmdr}/100` : <>{counts.main}{counts.side ? ` + ${counts.side}` : ''}</>}</span></button>
          <button className={tab === 'primer' ? 'on' : ''} onClick={() => setTab('primer')}>{t('Primer')}</button>
          {!cmd && <button className={tab === 'guide' ? 'on' : ''} onClick={() => setTab('guide')}>{t('Sideboard guide')}</button>}
          {isOwner && <button className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')}>{t('Match log')}</button>}
        </nav>
        {isOwner && <span className={`save-state ${status === 'Not saved' ? 'bad' : ''}`} aria-live="polite">{status === 'Saving…' ? t('Saving…') : status === 'Saved' ? t('Saved') : status === 'Not saved' ? t('Not saved') : status}{status === 'Not saved' && <button className="link-btn" onClick={() => flush()}>{t('Retry')}</button>}</span>}
      </div>

      <div className="wrap deck-layout">
        <div className="deck-main">
          {tab === 'deck' && (
            <>
              {illegal.length > 0 && (
                <div className="notice bad" role="status"><Icon name="warn" size={16} /> {illegal.length === 1 ? t('{names} isn’t legal in {format} anymore (banned or rotated out).', { names: illegal[0], format: FORMAT_LABEL[row.format] }) : illegal.length > 4 ? t('{names} and {n} more aren’t legal in {format} anymore (banned or rotated out).', { names: illegal.slice(0, 4).join(', '), n: illegal.length - 4, format: FORMAT_LABEL[row.format] }) : t('{names} aren’t legal in {format} anymore (banned or rotated out).', { names: illegal.join(', '), format: FORMAT_LABEL[row.format] })}</div>
              )}
              {spicyNames.size > 0 && <p className="muted small spicy-legend"><span className="spicy">{t('Spicy')}</span> {spicyNames.size === 1 ? t('marks a card few recent {archetype} lists play.', { archetype: arch?.name ?? '' }) : t('marks {n} cards few recent {archetype} lists play.', { n: spicyNames.size, archetype: arch?.name ?? '' })} <Link to="/settings">{t('Turn off')}</Link></p>}
              {rotationOn && ready && lines.length > 0 && (
                <div className="rotation-bar">
                  <label className="check-row" title={t('Leaving: {sets}', { sets: NEXT_ROTATION.leaving.join(', ') })}><input type="checkbox" checked={showRot} onChange={e => { setShowRot(e.target.checked); setPref('rotation', e.target.checked ? '1' : ''); }} />{t('Show cards rotating out on {date}', { date: rotationDateLabel() })}</label>
                  {showRot && rotating.size === 0 && <span className="muted">{t('Nothing here rotates. Still legal after rotation.')}</span>}
                  {showRot && rotating.size > 0 && rotQty === 0 && <span className="muted">{t('Only cards in Considering rotate.')}</span>}
                  {showRot && rotQty > 0 && <span className="muted"><span className="rotating rot-key" aria-hidden="true"><span>↻</span></span> {tn(rotQty, '{n} card in the 75 leaves Standard when {set} prereleases.', '{n} cards in the 75 leave Standard when {set} prereleases.', { set: NEXT_ROTATION.newSet })}</span>}
                </div>
              )}
              <div className="deck-toolbar">
                <Segmented label={t('Board')} value={board} onChange={setBoard} options={cmd ? [
                  { value: 'cmdr', label: <>{t('Commander')} <b>{counts.cmdr}</b></> },
                  { value: 'main', label: <>{t('Deck')} <b>{counts.main}</b></> },
                  { value: 'maybe', label: <>{t('Considering')} <b>{counts.maybe}</b></> },
                ] : [
                  { value: 'main', label: <>{t('Main')} <b>{counts.main}</b></> },
                  { value: 'side', label: <>{t('Side')} <b>{counts.side}</b></> },
                  { value: 'maybe', label: <>{t('Considering')} <b>{counts.maybe}</b></> },
                ]} />
                <div className="toolbar-right">
                  <Segmented label={t('View')} value={mode} onChange={v => { setMode(v); setPref('view', v); }} options={[
                    { value: 'text', label: <Icon name="list" />, title: t('Text') },
                    { value: 'visual', label: <Icon name="grid" />, title: t('Visual') },
                    { value: 'stacks', label: <Icon name="stack" />, title: t('Stacks') },
                    { value: 'table', label: <Icon name="table" />, title: t('Table') },
                  ]} />
                  <label className="select-inline"><span>{t('Group')}</span>
                    <select value={group} onChange={e => { setGroup(e.target.value as GroupMode); setPref('group', e.target.value); }}>
                      <option value="type">{t('Type')}</option><option value="color">{t('Color')}</option><option value="mv">{t('Mana value')}</option><option value="rarity">{t('Rarity')}</option><option value="none">{t('None')}</option>
                    </select>
                  </label>
                  <label className="select-inline"><span>{t('Sort')}</span>
                    <select value={sort} onChange={e => { setSort(e.target.value as SortKey); setPref('sort', e.target.value); }}>
                      <option value="mv">{t('Mana value')}</option><option value="name">{t('Name')}</option><option value="qty">{t('Quantity')}</option><option value="price">{t('Price')}</option>
                    </select>
                  </label>
                </div>
              </div>
              {editable && (
                <div className="editor-bar">
                  <CardPicker format={row.format} onPick={addCard} placeholder={cmd ? (board === 'cmdr' ? t('Add your commander') : board === 'maybe' ? t('Add to considering') : t('Add to the deck')) : t('Add to {board} (try “4 bolt” or “sb: 2 duress”)', { board: BOARD_LABEL[board].toLowerCase() })} />
                  <button className="btn" onClick={() => setModal({ kind: 'import' })}><Icon name="upload" />{t('Import')}</button>
                  <button className="btn" onClick={() => setModal({ kind: 'bulk' })}><Icon name="list" />{t('Edit as text')}</button>
                </div>
              )}
              {cmd && board === 'main' && cmdrLines.length > 0 && ready && (
                <section className="cmdr-section">
                  <h2 className="side-head">{counts.cmdr > 1 ? t('Commanders') : t('Commander')}</h2>
                  <DeckView mode={mode} lines={cmdrLines} {...viewProps} group="none" />
                </section>
              )}
              {!ready && entries.length > 0 ? <Spinner label={t('Loading cards…')} /> : boardLines.length ? (
                <>
                  <DeckView mode={mode} lines={boardLines} {...viewProps} />
                  {board === 'main' && sideLines.length > 0 && (
                    <section className="side-section">
                      <h2 className="side-head">{t('Sideboard')} <span className="count">{counts.side}</span></h2>
                      <DeckView mode={mode} lines={sideLines} {...viewProps} group="none" />
                    </section>
                  )}
                </>
              ) : (
                <Empty title={board === 'cmdr' ? t('No commander yet') : board === 'main' ? t('No cards yet') : board === 'side' ? t('No sideboard yet') : t('Nothing in Considering')} icon="grid">
                  {isOwner ? <p>{board === 'maybe' ? t('Park cards you’re thinking about here; they don’t count toward the deck.') : t('Add cards above, or import a list.')}</p> : <p>{t('This board is empty.')}</p>}
                  {isOwner && board === 'main' && <button className="btn primary" onClick={() => { setEditing(true); setModal({ kind: 'import' }); }}><Icon name="upload" />{t('Import a list')}</button>}
                </Empty>
              )}
            </>
          )}
          {tab === 'primer' && <Primer row={row} editable={isOwner} cards={cardRefs} onSave={primer => patchRow({ primer })} />}
          {tab === 'guide' && !cmd && <SbGuidePanel row={row} lines={lines} editable={isOwner} player={user && isOwner ? [user.reg?.first, user.reg?.last].filter(Boolean).join(' ') || user.username || '' : ''} onSave={sbguide => patchRow({ sbguide })} />}
          {tab === 'log' && isOwner && <MatchLog deckId={row.id} format={row.format} matchups={(row.sbguide?.rows || []).map(r => r.name)} />}
        </div>
        <aside className="deck-side">
          {ready ? (
            <>
              <LegalityPanel lines={lines} format={row.format} onHighlight={showProblems} />
              <BuyPanel lines={lines} />
              <StatsPanel lines={lines} commander={cmd} />
              <SampleHand lines={lines} commander={cmd} />
            </>
          ) : <Spinner />}
        </aside>
      </div>

      {conflict && (
        <Modal title={t('This deck was changed on another device or tab.')} onClose={() => {}} footer={<><button className="btn" onClick={keepMine}>{t('Keep mine')}</button><button className="btn primary" onClick={loadLatest}>{t('Load the latest')}</button></>}>
          <p>{t('“Load the latest” drops your unsaved changes and shows the newest version. “Keep mine” saves your version over it.')}</p>
        </Modal>
      )}
      {stashed && !conflict && (
        <Modal title={t('You have unsaved changes from earlier. Restore them?')} onClose={() => settleStash(false)} footer={<><button className="btn" onClick={() => settleStash(false)}>{t('Discard')}</button><button className="btn primary" onClick={() => settleStash(true)}>{t('Restore')}</button></>}>
          <p>{t('These edits couldn’t be saved last time. Restoring puts them back and saves them over the current version.')}</p>
        </Modal>
      )}
      {modal?.kind === 'card' && modalLine && (
        <CardModal line={modalLine} format={row.format} editable={isOwner} isCover={row.cover === modalLine.p}
          onClose={() => setModal(null)} onChange={p => { if (!editing) { setEditing(true); setQuery({ edit: '1' }); } changeLine(modalLine, p); }}
          onCover={() => { patchRow({ cover: modalLine.p }); lastSummary.current = ''; toast(t('Deck cover updated'), 'ok'); }} />
      )}
      {modal?.kind === 'import' && <ImportModal format={row.format} onClose={() => setModal(null)} onApply={applyImport} defaultMode={entries.length ? 'add' : 'replace'} />}
      {modal?.kind === 'bulk' && <ImportModal format={row.format} title={t('Edit as text')} defaultMode="replace" onClose={() => setModal(null)} onApply={applyImport} initialText={exportList(lines, 'moxfield', { maybe: true }).replace('SIDEBOARD:', 'Sideboard')} />}
      {modal?.kind === 'export' && <ExportModal lines={lines} name={row.name} embedId={row.is_public ? row.id : undefined} onClose={() => setModal(null)} />}
      {modal?.kind === 'image' && <DeckImageModal lines={lines} deck={imgDeck} onClose={() => setModal(null)} />}
      {modal?.kind === 'reg' && <RegSheetModal lines={lines} deckName={row.name} designer={row.owner_profile?.username || ''} onClose={() => setModal(null)} />}
      {modal?.kind === 'proxies' && <ProxyModal lines={lines} deckName={row.name} onClose={() => setModal(null)} />}
      {modal?.kind === 'mana' && counts.main <= 60 && <Suspense fallback={null}><ManaModal lines={lines} format={row.format} onClose={() => setModal(null)} /></Suspense>}
      {modal?.kind === 'settings' && <SettingsModal deck={row} onClose={() => setModal(null)} onSave={p => {
        // Moving between cEDH and a 60-card format: nothing is left in a board the new format doesn't show.
        if (p.format && isCommander(p.format) !== isCommander(row.format)) {
          const moved = entries.map((e: DeckEntry) => (isCommander(p.format) ? (e.b === 'side' ? { ...e, b: 'maybe' as const } : e) : (e.b === 'cmdr' ? { ...e, b: 'main' as const } : e)));
          if (moved.some((e: DeckEntry, i: number) => e.b !== entries[i].b)) { commit(moved); toast(isCommander(p.format) ? t('Sideboard cards moved to Considering') : t('Commanders moved to the main deck'), 'ok'); }
          setBoard('main');
        }
        patchRow(p);
      }} />}
      {modal?.kind === 'delete' && (
        <Modal title={t('Delete this deck?')} onClose={() => setModal(null)} footer={<><button className="btn ghost" onClick={() => setModal(null)}>{t('Cancel')}</button><button className="btn danger" onClick={remove}>{t('Delete deck')}</button></>}>
          <p>{t('“{name}” and its comments and likes will be deleted. This can’t be undone.', { name: row.name })}</p>
        </Modal>
      )}
    </div>
  );
}

function Primer({ row, editable, cards, onSave }: { row: DeckRow; editable: boolean; cards: Map<string, { name: string; image?: string }>; onSave: (t: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(row.primer || '');
  if (edit) return (
    <div className="primer-edit">
      <textarea value={text} onChange={e => setText(e.target.value)} rows={18} maxLength={20000} aria-label={t('Primer')}
        placeholder={t('Explain how the deck plays.\n\n## Game plan\nUse **bold**, *italics*, lists, links and [[Card Name]] to link a card.')} />
      <div className="row-end"><span className="muted small">{text.length}/20000</span><button className="btn ghost" onClick={() => { setText(row.primer || ''); setEdit(false); }}>{t('Cancel')}</button><button className="btn primary" onClick={() => { onSave(text); setEdit(false); }}>{t('Save primer')}</button></div>
    </div>
  );
  return (
    <div className="primer">
      {row.primer ? <Markdown text={row.primer} cards={cards} /> : <p className="muted">{editable ? t('No primer yet. Write up how the deck plays, matchups and sideboard plans.') : t('No primer for this deck.')}</p>}
      {editable && <button className="btn" onClick={() => setEdit(true)}><Icon name="edit" />{row.primer ? t('Edit primer') : t('Write a primer')}</button>}
    </div>
  );
}
