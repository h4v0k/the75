// Moving decks in from other deck builders: exported files (text, MTGO .dek, CSV), deck links and whole
// profiles (read by the Worker, see worker/importers.js), each turned into a deck ready to save.
import { FORMATS, type DeckEntry, type Format } from './types';
import { t } from './i18n';
import { autoCover, deckColors, legality, linePrice } from './cards';
import { fitFormat, fromText } from './convert';
import { printingsFor, type Db } from './data';

export const SITE_LABEL: Record<string, string> = {
  moxfield: 'Moxfield', archidekt: 'Archidekt', mtggoldfish: 'MTGGoldfish', tappedout: 'TappedOut', scryfall: 'Scryfall', tcgplayer: 'TCGplayer', file: t('File'), screenshot: t('Screenshot'), youtube: 'YouTube',
};

/* ---------------- files ---------------- */

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1] ?? tag.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i'))?.[1];
const unxml = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** MTGO's .dek XML: <Cards Quantity="4" Sideboard="false" Name="Lightning Bolt" />. */
export function dekToText(xml: string): string {
  const main: string[] = [], side: string[] = [];
  for (const tag of xml.match(/<Cards\b[^>]*>/gi) || []) {
    const q = +(attr(tag, 'Quantity') || 0), name = unxml(attr(tag, 'Name') || '').trim();
    if (!q || !name) continue;
    (/^true$/i.test(attr(tag, 'Sideboard') || '') ? side : main).push(`${q} ${name}`);
  }
  return `Deck\n${main.join('\n')}\n\nSideboard\n${side.join('\n')}\n`;
}

/** Rows of a CSV file (quoted fields, doubled quotes, newlines inside quotes). */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], f = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += ch;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}

/** Deck CSVs from Moxfield, Archidekt, Scryfall, Deckstats and others: finds the columns by their names. */
export function csvToText(text: string): string {
  const rows = csvRows(text);
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex(h => names.includes(h));
  const cQ = col('count', 'quantity', 'qty', 'amount'), cN = col('name', 'card name', 'card'), cS = col('edition', 'set', 'set_code', 'set code', 'edition code');
  const cNum = col('collector number', 'collector_number', 'number', 'cn'), cF = col('foil', 'finish', 'printing'), cB = col('board', 'section', 'category', 'categories', 'zone');
  if (cN < 0) return '';
  const g: Record<'main' | 'side' | 'maybe' | 'commander', string[]> = { commander: [], main: [], side: [], maybe: [] };
  for (const r of rows) {
    const name = (r[cN] || '').trim(), q = Math.floor(+(cQ >= 0 ? r[cQ] : '1') || 0);
    if (!name || q < 1) continue;
    const set = cS >= 0 ? (r[cS] || '').trim() : '', num = cNum >= 0 ? (r[cNum] || '').trim() : '';
    const fin = cF >= 0 ? (r[cF] || '').trim().toLowerCase() : '';
    // Set columns sometimes hold a set name instead of a code; only short codes keep the printing.
    let s = `${q} ${name}`;
    if (/^[a-z0-9]{2,6}$/i.test(set)) s += ` (${set.toUpperCase()})${num ? ' ' + num : ''}`;
    if (fin.includes('etch')) s += ' *E*'; else if (fin === 'foil' || fin === 'true' || fin === 'yes') s += ' *F*';
    const b = cB >= 0 ? (r[cB] || '').toLowerCase() : '';
    (b.includes('command') ? g.commander : b.includes('side') ? g.side : b.includes('maybe') || b.includes('consider') ? g.maybe : g.main).push(s);
  }
  return (['commander', 'main', 'side', 'maybe'] as const)
    .filter(k => g[k].length).map(k => ({ commander: 'Commander', main: 'Deck', side: 'Sideboard', maybe: 'Considering' }[k] + '\n' + g[k].join('\n'))).join('\n\n') + '\n';
}

/** An exported file to a decklist and a deck name taken from the file name. */
export function fileToText(fileName: string, content: string): { name: string; text: string } {
  const ext = (fileName.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  const name = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').replace(/\s*\(\d+\)$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  let text = content;
  if (ext === 'dek' || /^\s*<\?xml|<Deck\b/i.test(content)) text = dekToText(content);
  else if (ext === 'csv') text = csvToText(content);
  return { name, text };
}

/* ---------------- formats ---------------- */

const NOT_75 = /commander|edh|brawl|oathbreaker|duel|gladiator|tiny ?leaders|canlander|highlander|predh|pauper ?edh|planechase|archenemy/;
const FORMAT_ALIASES: Record<string, Format> = {
  standard: 'standard', pioneer: 'pioneer', modern: 'modern', legacy: 'legacy', vintage: 'vintage', pauper: 'pauper', premodern: 'premodern',
  'pre-modern': 'premodern', 'old school premodern': 'premodern',
};
// Plain Commander (EDH) decks come in as cEDH, the Commander format the site hosts; the variants stay 'other'.
const COMMANDER = /^(commander|edh|cedh|c-?edh|competitive (edh|commander)|commander\s*\/\s*edh|edh\s*\/\s*commander)$/;
/** The site's format name as one of ours, 'other' for a format we don't host (Brawl, Oathbreaker and friends), or undefined if unknown. */
export function mapFormat(name: string | undefined): Format | 'other' | undefined {
  const n = (name || '').toLowerCase().trim();
  if (!n) return undefined;
  if (COMMANDER.test(n)) return 'cedh';
  if (NOT_75.test(n)) return 'other';
  return FORMAT_ALIASES[n];
}

// Narrowest first, so a Pioneer deck isn't filed under Modern and a Pauper deck isn't filed under Legacy.
const GUESS_ORDER: Format[] = ['standard', 'pioneer', 'pauper', 'modern', 'premodern', 'legacy', 'vintage'];
/** The narrowest format every card in the main deck and sideboard is legal in. */
export function guessFormat(db: Db, entries: DeckEntry[]): Format | undefined {
  const cards = entries.filter(e => e.b !== 'maybe').map(e => db.byId.get(e.o)).filter(c => !!c);
  if (!cards.length) return undefined;
  return GUESS_ORDER.find(f => cards.every(c => { const s = legality(c!, f); return s === 'l' || s === 'r'; }));
}

/* ---------------- one deck, ready to save ---------------- */

export type ImportStatus = 'waiting' | 'loading' | 'ready' | 'skip' | 'error' | 'saving' | 'done';
export type ImportItem = {
  key: string;
  origin: 'profile' | 'link' | 'file';
  site: string;
  label: string;          // the link or file name it came from
  url?: string;
  source: string;         // what's stored on the deck, e.g. "archidekt:123456"
  name: string;
  format: Format;
  formatNote?: string;    // why we picked that format
  description: string;
  entries: DeckEntry[];
  missing: string[];
  main: number;
  side: number;
  status: ImportStatus;
  message?: string;       // the reason it was skipped or failed
  selected: boolean;
  existing?: string;      // id of the deck already imported from the same place
  deckId?: string;        // id after saving
  approx?: boolean;       // a deck approximation of an unreadable screenshot
};

/** Short, stable hash of a list so the same exported file isn't imported twice. */
export function listHash(entries: DeckEntry[]): string {
  const s = entries.map(e => `${e.b}:${e.q}:${e.o}`).sort().join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Turns a fetched or uploaded list into an import row: cards matched, format chosen, Commander decks set aside. */
export async function buildItem(db: Db, base: Pick<ImportItem, 'key' | 'origin' | 'site' | 'label' | 'url'> & { source?: string; name?: string; format?: string; description?: string; text: string }, fallback: Format): Promise<ImportItem> {
  const mapped = mapFormat(base.format);
  // A Commander deck: said so by the site, or a list with a Commander section. Comes in as cEDH.
  const commander = mapped === 'cedh' || /^\s*commanders?\s*:?\s*(\(\d+\))?\s*$/im.test(base.text) || /\*CMDR\*/.test(base.text);
  const conv = fitFormat(db, await fromText(db, base.text), commander ? 'cedh' : fallback);
  const entries: DeckEntry[] = conv.entries.map(({ named, ...e }) => e);
  const main = entries.filter(e => e.b === 'main' || e.b === 'cmdr').reduce((n, e) => n + e.q, 0), side = entries.filter(e => e.b === 'side').reduce((n, e) => n + e.q, 0);
  const item: ImportItem = {
    key: base.key, origin: base.origin, site: base.site, label: base.label, url: base.url,
    source: base.source || `file:${listHash(entries)}`,
    name: (base.name || conv.title || '').trim().slice(0, 80) || 'Imported deck',
    format: fallback, description: (base.description || '').slice(0, 500),
    entries, missing: conv.missing, main, side, status: 'ready', selected: true,
  };
  if (mapped === 'other') {
    return { ...item, status: 'skip', selected: false, message: t('{format} isn’t a format here. the75 hosts the 60-card formats and cEDH.', { format: base.format ?? '' }) };
  }
  if (!entries.length) return { ...item, status: 'error', selected: false, message: conv.missing.length ? t('None of the cards matched our card database.') : t('No cards found in this list.') };
  if (commander) { item.format = 'cedh'; item.formatNote = mapped ? t('From {site}', { site: SITE_LABEL[base.site] || t('the list') }) : t('It has a commander'); }
  else if (main >= 98) {
    return { ...item, status: 'skip', selected: false, message: t('A 100-card list with no commander. Add a Commander section to bring it in as cEDH.') };
  }
  else if (mapped) { item.format = mapped; item.formatNote = t('From {site}', { site: SITE_LABEL[base.site] || t('the list') }); }
  else {
    const g = guessFormat(db, entries);
    if (g) { item.format = g; item.formatNote = base.format ? t('Guessed: “{format}” isn’t a format here', { format: base.format }) : t('Guessed from the cards'); }
    else item.formatNote = t('Not legal anywhere yet; check the cards');
  }
  return item;
}

/** Whether a format string from another site is one of ours. */
export const isFormat = (f: string): f is Format => (FORMATS as readonly string[]).includes(f);

/** The original deck page for an imported deck's source, when there is one to link to. */
export function sourceLink(source: string | undefined): { site: string; url: string } | null {
  const m = (source || '').match(/^(moxfield|archidekt|mtggoldfish|tappedout|tcgplayer|youtube):([A-Za-z0-9_-]{1,120})$/);
  if (!m) return null;
  const id = m[2];
  const url = { moxfield: `https://moxfield.com/decks/${id}`, archidekt: `https://archidekt.com/decks/${id}`, mtggoldfish: `https://www.mtggoldfish.com/deck/${id}`, tappedout: `https://tappedout.net/mtg-decks/${id}/`, tcgplayer: `https://infinite.tcgplayer.com/magic-the-gathering/deck/deck/${id}`, youtube: `https://www.youtube.com/watch?v=${id}` }[m[1]]!;
  return { site: SITE_LABEL[m[1]], url };
}

/** Price, colors and cover for a list, as the deck page works them out, so imported decks look right in lists. */
export async function deckSummary(db: Db, entries: DeckEntry[]): Promise<{ price: number; colors: string; cover: string }> {
  const prints = await printingsFor([...new Set(entries.map(e => e.o))]);
  const lines = entries.map(e => {
    const card = db.byId.get(e.o), list = prints.get(e.o);
    return { ...e, card, print: list?.find(p => p.id === e.p) || list?.[0] };
  });
  const price = Math.round(lines.filter(l => l.b !== 'maybe').reduce((n, l) => n + (linePrice(l) || 0) * l.q, 0) * 100) / 100;
  return { price, colors: deckColors(lines), cover: autoCover(lines) };
}
