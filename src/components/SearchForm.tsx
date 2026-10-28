// "Advanced search": plain-language fields that build a query in the site's search syntax.
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Icon, Mana } from './ui';
import { buildQuery, emptyForm, type CmpField, type SearchFormValues } from '../lib/search';
import { FORMATS, FORMAT_LABEL } from '../lib/types';
import { t } from '../lib/i18n';

const KEY = 'the75.searchForm';
const TYPES = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Land', 'Battle', 'Legendary'];
const KEYWORDS = ['Flying', 'Trample', 'Haste', 'Lifelink', 'Deathtouch', 'First strike', 'Vigilance', 'Flash', 'Hexproof', 'Ward', 'Menace', 'Reach', 'Prowess', 'Cascade', 'Convoke', 'Delve', 'Flashback', 'Kicker', 'Cycling', 'Evoke', 'Affinity', 'Storm'];
const COLORS: [string, string][] = [['W', t('White')], ['U', t('Blue')], ['B', t('Black')], ['R', t('Red')], ['G', t('Green')]];
// The type words are search terms; these are what shows on the buttons.
const TYPE_LABEL: Record<string, string> = { Creature: t('Creature'), Instant: t('Instant'), Sorcery: t('Sorcery'), Artifact: t('Artifact'), Enchantment: t('Enchantment'), Planeswalker: t('Planeswalker'), Land: t('Land'), Battle: t('Battle'), Legendary: t('Legendary') };
const OPS: [string, string][] = [['=', t('is')], ['<=', t('at most')], ['>=', t('at least')], ['<', t('less than')], ['>', t('more than')], ['!=', t('is not')]];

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
          <select value={c.op} onChange={e => set({ [key]: { ...c, op: e.target.value } })} aria-label={t('{label} comparison', { label })}>
            {OPS.map(([o, name]) => <option key={o} value={o}>{name}</option>)}
          </select>
          <input id={`sf-${id}-v`} value={c.val} inputMode="decimal" placeholder={t('any')} onChange={e => set({ [key]: { ...c, val: e.target.value } })} />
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
    <form className="panel sf" onSubmit={submit} aria-label={t('Advanced search')}>
      <div className="sf-grid">
        {text('name', t('Card name contains'), 'name', t('e.g. lightning'))}
        {text('text', t('Rules text contains'), 'text', t('e.g. draw a card'), t('Use ~ for the card’s own name.'))}
        {text('kw', t('Keyword ability'), 'keyword', t('e.g. flying'), undefined, 'sf-keywords')}
        <datalist id="sf-keywords">{KEYWORDS.map(k => <option key={k} value={k} />)}</datalist>

        <fieldset className="sf-field sf-wide">
          <legend className="sf-label">{t('Card type')}</legend>
          <div className="sf-chips">
            {TYPES.map(x => <button type="button" key={x} className="sf-toggle" aria-pressed={v.types.includes(x)} onClick={() => set({ types: toggle(v.types, x) })}>{TYPE_LABEL[x]}</button>)}
          </div>
          <div className="sf-row">
            <div className="segmented" role="group" aria-label={t('Match types')}>
              <button type="button" className={v.typeMode === 'all' ? 'on' : ''} aria-pressed={v.typeMode === 'all'} onClick={() => set({ typeMode: 'all' })}>{t('All of these')}</button>
              <button type="button" className={v.typeMode === 'any' ? 'on' : ''} aria-pressed={v.typeMode === 'any'} onClick={() => set({ typeMode: 'any' })}>{t('Any of these')}</button>
            </div>
            <input value={v.type} onChange={e => set({ type: e.target.value })} placeholder={t('Other type words, e.g. goblin or “legendary elf”')} aria-label={t('Other type words')} className="sf-grow" spellCheck={false} autoComplete="off" />
          </div>
        </fieldset>

        <fieldset className="sf-field sf-wide">
          <legend className="sf-label">{t('Colors')}</legend>
          <div className="sf-chips">
            {COLORS.map(([c, name]) => (
              <button type="button" key={c} className="sf-toggle sf-color" aria-pressed={v.colors.includes(c) && !v.colorless} aria-label={name} title={name}
                onClick={() => set({ colors: toggle(v.colors, c), colorless: false })}><Mana cost={`{${c}}`} size={22} /></button>
            ))}
            <button type="button" className="sf-toggle" aria-pressed={v.colorless} onClick={() => set({ colorless: !v.colorless, colors: [] })}>{t('Colorless')}</button>
            <button type="button" className="sf-toggle" aria-pressed={v.multi} onClick={() => set({ multi: !v.multi })}>{t('Multicolored only')}</button>
          </div>
          <select value={v.colorMode} onChange={e => set({ colorMode: e.target.value as SearchFormValues['colorMode'] })} aria-label={t('How to match colors')} disabled={v.colorless}>
            <option value="include">{t('Including these colors')}</option>
            <option value="exact">{t('Exactly these colors')}</option>
            <option value="atmost">{t('At most these colors')}</option>
          </select>
        </fieldset>

        {cmp('mv', t('Mana value'), 'mv')}
        {cmp('pow', t('Power'), 'pow')}
        {cmp('tou', t('Toughness'), 'tou')}
        {cmp('loy', t('Loyalty'), 'loy')}

        <div className="sf-field">
          <label htmlFor="sf-format" className="sf-label">{t('Format')}</label>
          <div className="sf-pair">
            <select id="sf-format" value={v.format} onChange={e => set({ format: e.target.value as SearchFormValues['format'] })}>
              <option value="">{t('Any format')}</option>{FORMATS.map(f => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}
            </select>
            <select value={v.status} onChange={e => set({ status: e.target.value as SearchFormValues['status'] })} aria-label={t('Legality')} disabled={!v.format}>
              <option value="legal">{t('Legal')}</option><option value="banned">{t('Banned')}</option><option value="restricted">{t('Restricted')}</option>
            </select>
          </div>
        </div>
        <div className="sf-field">
          <label htmlFor="sf-kind" className="sf-label">{t('Kind of card')}</label>
          <select id="sf-kind" value={v.kind} onChange={e => set({ kind: e.target.value as SearchFormValues['kind'] })}>
            <option value="">{t('Any')}</option><option value="permanent">{t('Permanent')}</option><option value="spell">{t('Spell (not a land)')}</option><option value="basic">{t('Basic land')}</option>
          </select>
        </div>
        <div className="sf-field">
          <label htmlFor="sf-layout" className="sf-label">{t('Card layout')}</label>
          <select id="sf-layout" value={v.layout} onChange={e => set({ layout: e.target.value as SearchFormValues['layout'] })}>
            <option value="">{t('Any')}</option><option value="dfc">{t('Double-faced')}</option><option value="split">{t('Split')}</option><option value="adventure">{t('Adventure')}</option>
          </select>
        </div>
      </div>
      <div className="sf-actions">
        <button type="submit" className="btn primary"><Icon name="search" />{t('Search')}</button>
        <button type="button" className="btn" onClick={clear}>{t('Clear')}</button>
      </div>
      <p className="muted small sf-used">{t('Search used:')} <code>{query || t('(nothing yet)')}</code></p>
    </form>
  );
}
