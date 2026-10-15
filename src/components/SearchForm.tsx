// "Advanced search": plain-language fields that build a query in the site's search syntax.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Icon, Mana } from './ui';
import { buildQuery, emptyForm, type CmpField, type SearchFormValues } from '../lib/search';
import { FORMATS, FORMAT_LABEL } from '../lib/types';

const KEY = 'the75.searchForm';
const TYPES = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Land', 'Battle', 'Legendary'];
const KEYWORDS = ['Flying', 'Trample', 'Haste', 'Lifelink', 'Deathtouch', 'First strike', 'Vigilance', 'Flash', 'Hexproof', 'Ward', 'Menace', 'Reach', 'Prowess', 'Cascade', 'Convoke', 'Delve', 'Flashback', 'Kicker', 'Cycling', 'Evoke', 'Affinity', 'Storm'];
const COLORS: [string, string][] = [['W', 'White'], ['U', 'Blue'], ['B', 'Black'], ['R', 'Red'], ['G', 'Green']];
const OPS: [string, string][] = [['=', 'is'], ['<=', 'at most'], ['>=', 'at least'], ['<', 'less than'], ['>', 'more than'], ['!=', 'is not']];

function load(): SearchFormValues {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return { ...emptyForm(), ...JSON.parse(raw) };
  } catch { /* storage unavailable */ }
  return emptyForm();
}
function save(v: SearchFormValues) { try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch { /* ignore */ } }

export function SearchForm({ onSearch, onClear }: { onSearch: (q: string) => void; onClear: () => void }) {
  const [v, setV] = useState<SearchFormValues>(load);
  const set = (p: Partial<SearchFormValues>) => setV(o => { const n = { ...o, ...p }; save(n); return n; });
  const query = useMemo(() => buildQuery(v), [v]);
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x]);
  const submit = (e: FormEvent) => { e.preventDefault(); onSearch(query); };
  const clear = () => { const e = emptyForm(); setV(e); save(e); onClear(); };
  const cmp = (id: string, label: string, key: 'mv' | 'pow' | 'tou' | 'loy') => {
    const c: CmpField = v[key];
    return (
      <div className="sf-field">
        <label htmlFor={`sf-${id}-v`} className="sf-label">{label}</label>
        <div className="sf-pair">
          <select value={c.op} onChange={e => set({ [key]: { ...c, op: e.target.value } })} aria-label={`${label} comparison`}>
            {OPS.map(([o, t]) => <option key={o} value={o}>{t}</option>)}
          </select>
          <input id={`sf-${id}-v`} value={c.val} inputMode="decimal" placeholder="any" onChange={e => set({ [key]: { ...c, val: e.target.value } })} />
        </div>
      </div>
    );
  };
  const text = (id: string, label: string, key: 'name' | 'text' | 'type' | 'keyword', ph: string, hint?: ReactNode, list?: string) => (
    <div className="sf-field">
      <label htmlFor={`sf-${id}`} className="sf-label">{label}</label>
      <input id={`sf-${id}`} value={v[key]} placeholder={ph} list={list} onChange={e => set({ [key]: e.target.value })} spellCheck={false} autoComplete="off" />
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
  return (
    <form className="panel sf" onSubmit={submit} aria-label="Advanced search">
      <div className="sf-grid">
        {text('name', 'Card name contains', 'name', 'e.g. lightning')}
        {text('text', 'Rules text contains', 'text', 'e.g. draw a card', <>Use <code>~</code> for the card’s own name.</>)}
        {text('kw', 'Keyword ability', 'keyword', 'e.g. flying', undefined, 'sf-keywords')}
        <datalist id="sf-keywords">{KEYWORDS.map(k => <option key={k} value={k} />)}</datalist>

        <fieldset className="sf-field sf-wide">
          <legend className="sf-label">Card type</legend>
          <div className="sf-chips">
            {TYPES.map(t => <button type="button" key={t} className="sf-toggle" aria-pressed={v.types.includes(t)} onClick={() => set({ types: toggle(v.types, t) })}>{t}</button>)}
          </div>
          <div className="sf-row">
            <div className="segmented" role="group" aria-label="Match types">
              <button type="button" className={v.typeMode === 'all' ? 'on' : ''} aria-pressed={v.typeMode === 'all'} onClick={() => set({ typeMode: 'all' })}>All of these</button>
              <button type="button" className={v.typeMode === 'any' ? 'on' : ''} aria-pressed={v.typeMode === 'any'} onClick={() => set({ typeMode: 'any' })}>Any of these</button>
            </div>
            <input value={v.type} onChange={e => set({ type: e.target.value })} placeholder="Other type words, e.g. goblin or “legendary elf”" aria-label="Other type words" className="sf-grow" spellCheck={false} autoComplete="off" />
          </div>
        </fieldset>

        <fieldset className="sf-field sf-wide">
          <legend className="sf-label">Colors</legend>
          <div className="sf-chips">
            {COLORS.map(([c, name]) => (
              <button type="button" key={c} className="sf-toggle sf-color" aria-pressed={v.colors.includes(c) && !v.colorless} aria-label={name} title={name}
                onClick={() => set({ colors: toggle(v.colors, c), colorless: false })}><Mana cost={`{${c}}`} size={22} /></button>
            ))}
            <button type="button" className="sf-toggle" aria-pressed={v.colorless} onClick={() => set({ colorless: !v.colorless, colors: [] })}>Colorless</button>
            <button type="button" className="sf-toggle" aria-pressed={v.multi} onClick={() => set({ multi: !v.multi })}>Multicolored only</button>
          </div>
          <select value={v.colorMode} onChange={e => set({ colorMode: e.target.value as SearchFormValues['colorMode'] })} aria-label="How to match colors" disabled={v.colorless}>
            <option value="include">Including these colors</option>
            <option value="exact">Exactly these colors</option>
            <option value="atmost">At most these colors</option>
          </select>
        </fieldset>

        {cmp('mv', 'Mana value', 'mv')}
        {cmp('pow', 'Power', 'pow')}
        {cmp('tou', 'Toughness', 'tou')}
        {cmp('loy', 'Loyalty', 'loy')}

        <div className="sf-field">
          <label htmlFor="sf-format" className="sf-label">Format</label>
          <div className="sf-pair">
            <select id="sf-format" value={v.format} onChange={e => set({ format: e.target.value as SearchFormValues['format'] })}>
              <option value="">Any format</option>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
            </select>
            <select value={v.status} onChange={e => set({ status: e.target.value as SearchFormValues['status'] })} aria-label="Legality" disabled={!v.format}>
              <option value="legal">Legal</option><option value="banned">Banned</option><option value="restricted">Restricted</option>
            </select>
          </div>
        </div>
        <div className="sf-field">
          <label htmlFor="sf-kind" className="sf-label">Kind of card</label>
          <select id="sf-kind" value={v.kind} onChange={e => set({ kind: e.target.value as SearchFormValues['kind'] })}>
            <option value="">Any</option><option value="permanent">Permanent</option><option value="spell">Spell (not a land)</option><option value="basic">Basic land</option>
          </select>
        </div>
        <div className="sf-field">
          <label htmlFor="sf-layout" className="sf-label">Card layout</label>
          <select id="sf-layout" value={v.layout} onChange={e => set({ layout: e.target.value as SearchFormValues['layout'] })}>
            <option value="">Any</option><option value="dfc">Double-faced</option><option value="split">Split</option><option value="adventure">Adventure</option>
          </select>
        </div>
      </div>
      <div className="sf-actions">
        <button type="submit" className="btn primary"><Icon name="search" />Search</button>
        <button type="button" className="btn" onClick={clear}>Clear</button>
      </div>
      <p className="muted small sf-used">Search used: <code>{query || '(nothing yet)'}</code></p>
    </form>
  );
}
