// Card search (/cards?q=) and the card page (/cards/:oracleId) with every printing.
import { useEffect, useMemo, useState } from 'react';
import { CardImg, Empty, ErrorBox, Icon, Mana, Modal, RulesText, Spinner, Tag, useDebounced } from '../components/ui';
import { Link, navigate, setQuery, useRoute } from '../router';
import { Rulings } from '../components/Rulings';
import { RuleKeywords } from '../components/RuleKeywords';
import { PriceHistory } from '../components/PriceHistory';
import { toast, useAuth, useDb } from '../state';
import { usePrintings } from '../hooks';
import * as api from '../lib/api';
import { cardByKey, cardPath, cardText, displayName, displayPid, loadText, setIcon } from '../lib/data';
import { searchCards, type CardSort } from '../lib/search';
import { SearchForm } from '../components/SearchForm';
import { LEGAL_LABEL, fmtDate, legality, money, printPrice, RARITY_LABEL } from '../lib/cards';
import { buyUrl } from '../lib/tcgplayer';
import { t, tn } from '../lib/i18n';
import { FINISH_LABEL, FORMATS, FORMAT_LABEL, isCommander, type Board, type Card, type CardText, type DeckRow, type Finish, type Format, type Printing } from '../lib/types';

const PAGE = 60;

export function CardsPage() {
  const { query } = useRoute();
  const { db, error } = useDb();
  const [q, setQ] = useState(query.get('q') || '');
  const dq = useDebounced(q, 250);
  const format = (query.get('format') || '') as Format | '';
  const sort = (query.get('sort') || 'relevance') as CardSort;
  const [shown, setShown] = useState(PAGE);
  const [text, setText] = useState<Record<string, CardText> | null>(null);
  const [textFailed, setTextFailed] = useState(false);
  const [textTries, setTextTries] = useState(0);
  const [help, setHelp] = useState(false);
  const [adv, setAdv] = useState(() => !(query.get('q') || '').trim());
  useEffect(() => { if ((query.get('q') || '') !== dq) setQuery({ q: dq || null }); setShown(PAGE); }, [dq]);
  const res = useMemo(() => (db && dq.trim() ? searchCards(db.cards, dq, text, { format, sort }) : null), [db, dq, format, sort, text]);
  useEffect(() => { if (res?.needsText && !text) { setTextFailed(false); loadText().then(setText, () => setTextFailed(true)); } }, [res?.needsText, textTries]);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  return (
    <div className="wrap page">
      <div className="page-head"><h1>{t('Cards')}</h1>{db && <span className="muted">{t('{cards} cards · {printings} printings · updated {date}', { cards: db.meta.cards.toLocaleString(), printings: db.meta.printings.toLocaleString(), date: fmtDate(db.meta.updated) })}</span>}</div>
      <div className="filters">
        <div className="search-field grow"><Icon name="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Name, or try  t:creature c:r mv<=2 f:modern')} aria-label={t('Search cards')} autoFocus spellCheck={false} /></div>
        <select value={format} onChange={e => setQuery({ format: e.target.value || null })} aria-label={t('Format')}>
          <option value="">{t('Any format')}</option>{FORMATS.map(f => <option key={f} value={f}>{t('Legal in {format}', { format: FORMAT_LABEL[f] })}</option>)}
        </select>
        <select value={sort} onChange={e => setQuery({ sort: e.target.value === 'relevance' ? null : e.target.value })} aria-label={t('Sort')}>
          <option value="relevance">{t('Best match')}</option><option value="name">{t('Name')}</option><option value="mv">{t('Mana value')}</option><option value="color">{t('Color')}</option>
        </select>
        <button type="button" className="btn" aria-expanded={adv} onClick={() => setAdv(a => !a)}><Icon name="list" />{t('Advanced search')}</button>
        <button className="btn ghost" onClick={() => setHelp(true)}><Icon name="info" />{t('Search tips')}</button>
      </div>
      {adv && <SearchForm onSearch={s => { setQ(s); if (s.trim()) setAdv(false); }} onClear={() => setQ('')} />}
      {!db ? <Spinner label={t('Loading cards…')} /> : !dq.trim() ? <SearchIntro onTry={setQ} /> : res?.error ? (
        <Empty title={t('Couldn’t read that search')} icon="warn"><p>{res.error}. <button className="link-btn" onClick={() => setHelp(true)}>{t('See search tips')}</button></p></Empty>
      ) : res && res.needsText && !text ? (textFailed
        ? <Empty title={t('Couldn’t load rules text')} icon="warn"><p>{t('That search needs card rules text, and it didn’t load.')}</p><button className="btn" onClick={() => setTextTries(n => n + 1)}>{t('Try again')}</button></Empty>
        : <Spinner label={t('Loading rules text…')} />) : res && res.total ? (
        <>
          <p className="muted small">{tn(res.total, '{n} card', '{n} cards', { n: res.total.toLocaleString() })}</p>
          <div className="card-grid">
            {res.hits.slice(0, shown).map(c => (
              <Link key={c.i} to={cardPath(c)} className="card-cell" data-preview={displayPid(c)}>
                <CardImg pid={displayPid(c)} alt={c.n} />
              </Link>
            ))}
          </div>
          {shown < res.total && <div className="pager"><button className="btn" onClick={() => setShown(s => s + PAGE)}>{t('Show more')}</button></div>}
        </>
      ) : <Empty title={t('No cards match')} icon="search"><p>{t('Check the spelling or loosen a filter.')}</p></Empty>}
      {help && <SearchHelp onClose={() => setHelp(false)} />}
    </div>
  );
}

function SearchIntro({ onTry }: { onTry: (q: string) => void }) {
  const ex = ['bolt', 't:planeswalker f:pioneer', 'o:"draw a card" c:u mv<=2', 'is:dfc f:standard', 't:creature pow>=5 f:modern', 'banned:modern', 'restricted:vintage', 'id<=wu t:legendary'];
  return (
    <div className="search-intro">
      <p className="muted">{t('Search by name, or combine filters. A few to try:')}</p>
      <div className="row-gap wrap-row">{ex.map(e => <button key={e} className="chip" onClick={() => onTry(e)}>{e}</button>)}</div>
    </div>
  );
}

function SearchHelp({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['bolt', t('Name contains “bolt”')], ['!"Lightning Bolt"', t('Exact name')], ['t:creature', t('Type line contains')], ['o:"draw a card"', t('Rules text contains (~ means the card’s own name)')],
    ['c:rg', t('At least red and green')], ['c=r', t('Exactly mono-red')], ['c<=wu', t('Only white and/or blue')], ['c:m · c:c', t('Multicolored · colorless')], ['id<=wub', t('Color identity fits in Esper')],
    ['mv<=2 · mv=3', t('Mana value')], ['pow>=4 · tou<3 · loy:4', t('Power, toughness, loyalty')], ['f:modern', t('Legal in a format')], ['banned:legacy · restricted:vintage', t('Banned or restricted')],
    ['is:dfc · is:split · is:adventure', t('Card layouts')], ['is:permanent · is:spell · is:basic', t('Card kinds')], ['kw:flying', t('Has a keyword')], ['-t:land', t('A minus excludes')], ['t:goblin or t:elf', t('“or” matches either')],
  ];
  return (
    <Modal title={t('Search tips')} onClose={onClose} wide>
      <table className="help-table"><tbody>{rows.map(([a, b]) => <tr key={a}><td><code>{a}</code></td><td>{b}</td></tr>)}</tbody></table>
      <p className="muted small">{t('Color words work too:')} <code>c:izzet</code>, <code>id:esper</code>, <code>c:red</code>.</p>
    </Modal>
  );
}

/* ---------------- card page ---------------- */
export function CardPage({ id }: { id: string }) {
  const { db, error } = useDb();
  const { user, setUser } = useAuth();
  const card = db ? cardByKey(db, id) : undefined;
  const prints = usePrintings(card?.i);
  // Older links by oracle id (and any other spelling) settle on the card's name in the address bar.
  useEffect(() => { if (card && cardPath(card) !== `/cards/${id}`) navigate(cardPath(card) + location.search, { replace: true }); }, [card?.i, id]);
  const [tx, setTx] = useState<CardText | undefined>();
  const [pid, setPid] = useState<string>('');
  // On the Japanese site the picture starts as a Japanese printing; picking a printing below shows that one.
  const [picked, setPicked] = useState(false);
  const [finish, setFinish] = useState<Finish>('n');
  const [back, setBack] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sortBy, setSortBy] = useState<'new' | 'old' | 'price'>('new');
  useEffect(() => { if (card) cardText(card.i).then(setTx).catch(() => {}); setBack(false); }, [card?.i]);
  useEffect(() => { if (card && prints && !prints.some(p => p.id === pid)) setPid(card.d); }, [card?.i, prints]);
  useEffect(() => setPicked(false), [card?.i]);
  const print = prints?.find(p => p.id === pid);
  useEffect(() => { if (print && !print.f.includes(finish)) setFinish(print.f.includes('n') ? 'n' : (print.f[0] as Finish) || 'n'); }, [print?.id]);
  const sorted = useMemo(() => {
    if (!prints) return [];
    const list = [...prints];
    if (sortBy === 'old') list.reverse();
    if (sortBy === 'price') list.sort((a, b) => (a.u ?? a.uf ?? Infinity) - (b.u ?? b.uf ?? Infinity));
    return list;
  }, [prints, sortBy]);
  if (error) return <div className="wrap page"><ErrorBox error={error} /></div>;
  if (!db) return <Spinner label={t('Loading cards…')} />;
  if (!card) return <div className="wrap page"><Empty title={t('Card not found')} icon="warn"><Link to="/cards" className="btn">{t('Search cards')}</Link></Empty></div>;
  const dfc = !!print?.b;
  const faces = tx?.faces;
  const price = printPrice(print, finish);
  const setAvatar = async () => {
    if (!user) { navigate(`/login?next=/cards/${id}`); return; }
    try { setUser(await api.updateMe({ avatar: pid })); toast(t('Profile picture updated'), 'ok'); } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <div className="wrap page">
      <div className="card-page">
        <div className="card-page-art">
          <CardImg pid={(picked && pid) || displayPid(card)} alt={card.n} size="large" back={back} className={finish !== 'n' ? 'foil-shine' : ''} />
          {dfc && <button className="btn small" onClick={() => setBack(b => !b)}><Icon name="refresh" />{back ? t('Show front') : t('Show back')}</button>}
        </div>
        <div className="card-page-info">
          <h1 className="card-title">{displayName(card)}</h1>{displayName(card) !== card.n && <p className="muted" lang="en">{card.n}</p>}
          {(faces || [{ n: card.n, m: card.m, t: card.t, x: tx?.x || '', p: tx?.p, h: tx?.h, y: tx?.y, df: tx?.df }]).map((f, i) => (
            <section key={i} className="card-face">
              {faces && <h2 className="face-name">{f.n}</h2>}
              <div className="face-line"><span className="face-type">{f.t}</span><Mana cost={f.m} /></div>
              {tx ? <RulesText text={f.x} /> : <p className="muted small">{t('Loading rules text…')}</p>}
              {(f.p != null || f.y != null || f.df != null) && <div className="face-stats">{f.p != null && <b>{f.p}/{f.h}</b>}{f.y != null && <b>{t('Loyalty {n}', { n: f.y })}</b>}{f.df != null && <b>{t('Defense {n}', { n: f.df })}</b>}</div>}
            </section>
          ))}
          <RuleKeywords kw={tx?.kw} />
          <Rulings oid={card.i} />
          <div className="legal-grid">
            {FORMATS.map(f => { const s = legality(card, f); return <div key={f} className={`legal-cell ${s}`}><span>{FORMAT_LABEL[f]}</span><b>{LEGAL_LABEL[s]}</b></div>; })}
          </div>
          {print && (
            <div className="buy-box">
              <div className="buy-print">
                <img className="set-icon" src={setIcon(print.s, db.sets)} alt="" width={18} height={18} />
                <div><b>{db.sets[print.s]?.n || print.s.toUpperCase()}</b><span className="muted small"> · #{print.n} · {RARITY_LABEL[print.r] || ''} · {fmtDate(print.d)}{print.a ? ` · ${print.a}` : ''}</span></div>
              </div>
              <div className="row-gap wrap-row">
                {print.f.length > 1 && <div className="segmented" role="radiogroup" aria-label={t('Finish')}>{(print.f.split('') as Finish[]).map(f => <button key={f} role="radio" aria-checked={finish === f} className={finish === f ? 'on' : ''} onClick={() => setFinish(f)}>{FINISH_LABEL[f]}</button>)}</div>}
                <span className="big-price">{money(price)}</span>
                <a className="btn primary" href={buyUrl(print, finish, card)} target="_blank" rel="noopener noreferrer"><Icon name="cart" />{t('Buy this printing')}</a>
              </div>
            </div>
          )}
          <div className="row-gap wrap-row card-actions">
            <button className="btn" onClick={() => (user ? setAdding(true) : navigate(`/login?next=/cards/${id}`))}><Icon name="plus" />{t('Add to a deck')}</button>
            <Link className="btn" to={`/decks?card=${encodeURIComponent(card.n)}`}><Icon name="search" />{t('Decks with this card')}</Link>
            <button className="btn ghost" onClick={setAvatar}><Icon name="user" />{t('Use as my picture')}</button>
            <a className="btn ghost" href={`https://scryfall.com/card/${print?.s}/${encodeURIComponent(print?.n || '')}`} target="_blank" rel="noopener noreferrer"><Icon name="external" />Scryfall</a>
          </div>
        </div>
      </div>

      {print && <PriceHistory oid={card.i} pid={print.id} finish={finish} />}

      <section className="printings">
        <div className="section-head"><h2>{t('Printings')} <span className="count">{prints?.length ?? ''}</span></h2>
          <select value={sortBy} onChange={e => setSortBy(e.target.value as any)} aria-label={t('Sort printings')}><option value="new">{t('Newest')}</option><option value="old">{t('Oldest')}</option><option value="price">{t('Cheapest')}</option></select>
        </div>
        {!prints ? <Spinner /> : (
          <div className="print-grid">
            {sorted.map(p => <PrintTile key={p.id} p={p} card={card} on={p.id === pid} sets={db.sets} onPick={() => { setPid(p.id); setPicked(true); setBack(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />)}
          </div>
        )}
      </section>
      {adding && <AddToDeck card={card} pid={pid || card.d} finish={finish} onClose={() => setAdding(false)} />}
    </div>
  );
}

export function PrintTile({ p, card, on, sets, onPick }: { p: Printing; card: Card; on: boolean; sets: Record<string, { n: string }>; onPick: () => void }) {
  const tags = (p.x || '').split(' ').filter(x => ['borderless', 'showcase', 'extendedart', 'fullart', 'etched', 'serialized', 'oldframe', 'promo'].includes(x));
  const label: Record<string, string> = { borderless: t('Borderless'), showcase: t('Showcase'), extendedart: t('Extended art'), fullart: t('Full art'), etched: t('Etched'), serialized: t('Serialized'), oldframe: t('Old frame'), promo: t('Promo') };
  return (
    <button className={`print ${on ? 'current' : ''}`} onClick={onPick} aria-pressed={on} title={`${sets[p.s]?.n || p.s} #${p.n}`}>
      <CardImg pid={p.id} alt={t('{card}, {set}', { card: card.n, set: sets[p.s]?.n || p.s })} size="small" />
      <span className="print-set">{p.s.toUpperCase()} <span className="muted">#{p.n}</span></span>
      <span className="print-prices">
        {p.u != null && <span>{money(p.u)}</span>}
        {p.uf != null && <span className="foil-price">{t('{price} foil', { price: money(p.uf) })}</span>}
        {p.ue != null && <span className="foil-price">{t('{price} etched', { price: money(p.ue) })}</span>}
        {p.u == null && p.uf == null && p.ue == null && <span className="muted">{t('No price')}</span>}
      </span>
      {tags.length > 0 && <span className="print-tags">{tags.slice(0, 2).map(x => <Tag key={x}>{label[x]}</Tag>)}</span>}
    </button>
  );
}

function AddToDeck({ card, pid, finish, onClose }: { card: Card; pid: string; finish: Finish; onClose: () => void }) {
  const [decks, setDecks] = useState<DeckRow[] | null>(null);
  const [deckId, setDeckId] = useState('');
  const [qty, setQty] = useState(1);
  const [board, setBoard] = useState<Board>('main');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.listDecks({ mine: true, per: 60 }).then(r => { setDecks(r.decks); if (r.decks[0]) setDeckId(r.decks[0].id); }).catch(e => toast(e.message, 'bad')); }, []);
  const add = async () => {
    setBusy(true);
    try {
      const d = await api.getDeck(deckId);
      const cards = [...(d.cards || [])];
      const f = finish === 'n' ? undefined : finish;
      // cEDH: one of each card (except basics and "any number" cards), no sideboard.
      const cmd = isCommander(d.format);
      if (cmd && board === 'side') { toast(t('cEDH decks have no sideboard. Choose the deck, the commander zone or Considering.'), 'bad'); return; }
      if (cmd && board !== 'maybe' && !card.bl && !card.q && cards.some(e => e.o === card.i && e.b !== 'maybe')) { toast(t('{card} is already in {deck} (one of each card in cEDH)', { card: card.n, deck: d.name }), 'bad'); return; }
      const n = cmd && board !== 'maybe' && !card.bl && !card.q ? 1 : qty;
      const i = cards.findIndex(e => e.o === card.i && e.p === pid && e.b === board && e.f === f);
      if (i >= 0) cards[i] = { ...cards[i], q: cards[i].q + n };
      else cards.push({ o: card.i, p: pid, q: n, b: board, n: card.n, ...(f ? { f } : {}) });
      await api.saveDeck(deckId, { cards });
      toast(t('Added {n}× {card} to {deck}', { n, card: card.n, deck: d.name }), 'ok');
      onClose();
    } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('Add {card}', { card: card.n })} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={!deckId || busy} onClick={add}>{busy ? t('Adding…') : t('Add')}</button></>}>
      {!decks ? <Spinner /> : !decks.length ? <p>{t('You don’t have any decks yet. Use “New deck” at the top first.')}</p> : (
        <>
          <label className="field"><span>{t('Deck')}</span><select value={deckId} onChange={e => setDeckId(e.target.value)}>{decks.map(d => <option key={d.id} value={d.id}>{d.name} ({FORMAT_LABEL[d.format]})</option>)}</select></label>
          <div className="row-gap">
            <label className="field"><span>{t('Copies')}</span><input type="number" min={1} max={99} value={qty} onChange={e => setQty(Math.max(1, Math.min(99, +e.target.value || 1)))} /></label>
            <label className="field"><span>{t('Board')}</span><select value={board} onChange={e => setBoard(e.target.value as Board)}>{isCommander(decks.find(d => d.id === deckId)?.format) ? <><option value="main">{t('Deck')}</option><option value="cmdr">{t('Commander')}</option></> : <><option value="main">{t('Main deck')}</option><option value="side">{t('Sideboard')}</option></>}<option value="maybe">{t('Considering')}</option></select></label>
          </div>
        </>
      )}
    </Modal>
  );
}
