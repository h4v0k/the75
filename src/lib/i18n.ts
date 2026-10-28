// Site language. Strings are keyed by their English text (t('Save deck')), so anything without a translation simply
// shows in English. The language is picked once per browser: ?lang=ja|en in the URL, else the saved choice, else the
// browser's language. Changing it reloads the page, so nothing has to re-render live.
//
// Translations live in src/i18n/<lang>.ts. tests/unit.mjs fails when a t('...') string in a translated file has no
// entry, so a new button can't ship half-translated.
import ja from '../i18n/ja';

export type Lang = 'en' | 'ja';
export const LANGS: { code: Lang; label: string }[] = [{ code: 'en', label: 'English' }, { code: 'ja', label: '日本語' }];
const DICTS: Record<Lang, Record<string, string> | null> = { en: null, ja };

function detect(): Lang {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'ja') { localStorage.setItem('t75:lang', q); return q; }
    const saved = localStorage.getItem('t75:lang');
    if (saved === 'en' || saved === 'ja') return saved;
  } catch {}
  return typeof navigator !== 'undefined' && /^ja\b/i.test(navigator.language || '') ? 'ja' : 'en';
}

export const lang: Lang = typeof window === 'undefined' ? 'en' : detect();
if (typeof document !== 'undefined') document.documentElement.lang = lang;

/** Locale for dates and numbers shown on the page (exported images and posts stay English). */
export const dateLocale = lang === 'ja' ? 'ja-JP' : 'en-US';

/** Switches the site language and reloads the page in it. */
export function setLang(l: Lang) {
  try { localStorage.setItem('t75:lang', l); } catch {}
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  location.replace(u.toString());
}

/** Translates an English UI string. {name} placeholders are filled from vars, in any language. */
export function t(en: string, vars?: Record<string, string | number>): string {
  const s = DICTS[lang]?.[en] ?? en;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Picks the singular or plural English form, then translates it (Japanese has one form for both). */
export const tn = (n: number, one: string, many: string, vars?: Record<string, string | number>) => t(n === 1 ? one : many, { n, ...vars });
