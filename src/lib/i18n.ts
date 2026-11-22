// Site language. Strings are keyed by their English text (t('Save deck')), so anything without a translation simply
// shows in English. The address decides: pages under /ja are Japanese, everything else English (so each address always
// shows one language, which is what search engines index). Someone who chose Japanese, or whose browser is Japanese,
// is sent from an English address to its /ja version once the page loads. Changing language reloads the page.
//
// Translations live in src/i18n/<lang>.ts. tests/unit.mjs fails when a t('...') string in a translated file has no
// entry, so a new button can't ship half-translated.
import ja from '../i18n/ja';

export type Lang = 'en' | 'ja';
export const LANGS: { code: Lang; label: string }[] = [{ code: 'en', label: 'English' }, { code: 'ja', label: '日本語' }];
const DICTS: Record<Lang, Record<string, string> | null> = { en: null, ja };

const onJa = () => /^\/ja(\/|$)/.test(location.pathname);
/** The /ja version of the current address, or the English one. */
function addressIn(l: Lang): string {
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  const bare = onJa() ? u.pathname.slice(3) || '/' : u.pathname;
  u.pathname = l === 'ja' ? (bare === '/' ? '/ja' : '/ja' + bare) : bare;
  return u.toString();
}
function detect(): Lang {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'ja') localStorage.setItem('t75:lang', q);
    // Old ?lang= links, and a saved or browser preference for Japanese on an English address, move to the right address.
    const saved = localStorage.getItem('t75:lang');
    const want = q === 'en' || q === 'ja' ? q : saved === 'en' || saved === 'ja' ? saved : /^ja\b/i.test(navigator.language || '') ? 'ja' : 'en';
    if (q || (want === 'ja' && !onJa())) { const to = addressIn(want); if (to !== location.href) location.replace(to); }
  } catch {}
  return onJa() ? 'ja' : 'en';
}

export const lang: Lang = typeof window === 'undefined' ? 'en' : detect();
if (typeof document !== 'undefined') document.documentElement.lang = lang;

/** Locale for dates and numbers shown on the page (exported images and posts stay English). */
export const dateLocale = lang === 'ja' ? 'ja-JP' : 'en-US';

/** Switches the site language and reloads the page in it. */
export function setLang(l: Lang) {
  try { localStorage.setItem('t75:lang', l); } catch {}
  location.replace(addressIn(l));
}

/** Translates an English UI string. {name} placeholders are filled from vars, in any language. */
export function t(en: string, vars?: Record<string, string | number>): string {
  const s = DICTS[lang]?.[en] ?? en;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Picks the singular or plural English form, then translates it (Japanese has one form for both). */
export const tn = (n: number, one: string, many: string, vars?: Record<string, string | number>) => t(n === 1 ? one : many, { n, ...vars });
