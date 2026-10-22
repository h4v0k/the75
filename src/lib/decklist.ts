// Reading and writing text decklists: MTG Arena, MTGO, Moxfield and plain "4 Card Name" lists.
import type { Board, Card, Line, Printing } from './types';
import { findCard, type Db } from './data';

export type ParsedLine = { qty: number; name: string; set?: string; num?: string; foil?: boolean; board: Board; raw: string; block?: number };
// A "Commander" heading or *CMDR* marker puts cards in the commander zone ('cmdr'); fromText keeps them only for cEDH.
export type Parsed = { lines: ParsedLine[]; title?: string; skipped: string[] };

const HEAD: [RegExp, Board | 'skip' | 'title'][] = [
  [/^about\s*:?$/i, 'main'],
  [/^(deck|main ?deck|main ?board|main)\s*:?\s*(\(\d+\))?$/i, 'main'],
  [/^(sideboard|side ?board|side|sb)\s*:?\s*(\(\d+\))?$/i, 'side'],
  [/^companion\s*:?$/i, 'side'],
  [/^(maybeboard|maybe|considering)\s*:?\s*(\(\d+\))?$/i, 'maybe'],
  [/^commanders?\s*:?\s*(\(\d+\))?$/i, 'cmdr'],
  [/^(tokens?|attractions|stickers|planes)\s*:?$/i, 'skip'],
];

export function parseList(text: string): Parsed {
  const out: ParsedLine[] = [];
  const skipped: string[] = [];
  let title: string | undefined;
  let board: Board | 'skip' = 'main';
  let sawHeader = false, block = 0, afterBlank = false;
  const rows = text.replace(/\r/g, '').split('\n');
  for (const rawLine of rows) {
    let line = rawLine.trim();
    if (!line) { if (out.length) afterBlank = true; continue; }
    if (/^(\/\/|#)/.test(line)) continue;
    const name = line.match(/^name\s+(.+)$/i);
    if (name && !/^\d/.test(line)) { title = name[1].trim(); continue; }
    const head = HEAD.find(([re]) => re.test(line));
    if (head) { board = head[1] as Board | 'skip'; sawHeader = true; afterBlank = false; continue; }
    let b: Board = board === 'skip' ? 'main' : board;
    if (board === 'skip') continue;
    const sb = line.match(/^SB:\s*(.+)$/i);
    if (sb) { line = sb[1]; b = 'side'; }
    let qty: number, rest: string;
    const a = line.match(/^(\d{1,3})\s*[xX]?\s+(.+)$/);
    if (a) { qty = +a[1]; rest = a[2]; }
    else { const z = line.match(/^(.+?)\s+[xX]\s?(\d{1,3})$/); if (!z) { skipped.push(rawLine.trim()); continue; } qty = +z[2]; rest = z[1]; }
    if (!qty) continue;
    if (afterBlank) { block++; afterBlank = false; }
    let foil = false;
    rest = rest.replace(/\s+\*(F|E|CMDR|f|e)\*\s*$/, (_, f) => { if (/^cmdr$/i.test(f)) b = 'cmdr'; else if (/f|e/i.test(f)) foil = true; return ''; }).trim();
    rest = rest.replace(/\s+#\S.*$/, '').trim();
    let set: string | undefined, num: string | undefined;
    const ps = rest.match(/^(.+?)\s+[([]([A-Za-z0-9]{2,6})[)\]](?:\s+([A-Za-z0-9★†-]+))?\s*$/);
    if (ps) { rest = ps[1].trim(); set = ps[2].toLowerCase(); num = ps[3]; }
    out.push({ qty, name: rest, set, num, foil, board: b, raw: rawLine.trim(), block });
  }
  // MTGO and many sites list the sideboard after a blank line, with no heading.
  if (!sawHeader && block > 0) {
    const last = out.filter(l => l.block === block), rest = out.filter(l => l.block !== block);
    const lastN = last.reduce((n, l) => n + l.qty, 0), restN = rest.reduce((n, l) => n + l.qty, 0);
    // Only when what comes before is a full 60+ deck; a list grouped by section (creatures, spells, 12 lands) is all main.
    if (lastN <= 15 && restN >= 60) for (const l of last) if (l.board === 'main') l.board = 'side';
  }
  for (const l of out) delete l.block;
  return { lines: out, title, skipped };
}

export type Resolved = { line: ParsedLine; card?: Card; printing?: string };
/** Matches parsed lines to cards, and to the exact printing when the list names a set and number. */
export function resolveList(db: Db, parsed: ParsedLine[], printings: Map<string, Printing[]>): Resolved[] {
  return parsed.map(line => {
    const card = findCard(db, line.name);
    if (!card) return { line };
    let printing = card.d;
    if (line.set) {
      const list = printings.get(card.i) || [];
      const hit = list.find(p => p.s === line.set && (!line.num || p.n.toLowerCase() === line.num.toLowerCase())) || list.find(p => p.s === line.set);
      if (hit) printing = hit.id;
    }
    return { line, card, printing };
  });
}

/** The name a client expects: front face only for transforming and modal cards, both halves for split cards. */
export function listName(c: Card | undefined, fallback: string, style: 'arena' | 'mtgo' | 'full' = 'full'): string {
  if (!c) return fallback;
  if (!c.f || style === 'full') return c.n;
  if (c.k === 'split' || c.k === 'aftermath') return style === 'mtgo' ? c.f.join('/') : c.n;
  return c.f[0];
}

export type ExportStyle = 'arena' | 'mtgo' | 'moxfield' | 'plain' | 'csv' | 'tcgplayer' | 'cockatrice' | 'forge';
/** File extension and type for downloading each style. */
export const EXPORT_FILE: Record<ExportStyle, { ext: string; type: string }> = {
  arena: { ext: 'txt', type: 'text/plain' }, mtgo: { ext: 'txt', type: 'text/plain' }, moxfield: { ext: 'txt', type: 'text/plain' }, plain: { ext: 'txt', type: 'text/plain' },
  csv: { ext: 'csv', type: 'text/csv' }, tcgplayer: { ext: 'txt', type: 'text/plain' }, cockatrice: { ext: 'cod', type: 'application/xml' }, forge: { ext: 'dck', type: 'text/plain' },
};
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const csvCell = (v: string | number) => { const t = String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const boardLabel = (b: Line['b']) => (b === 'main' ? 'Main' : b === 'side' ? 'Sideboard' : b === 'cmdr' ? 'Commander' : 'Considering');

export function exportList(lines: Line[], style: ExportStyle, opts: { maybe?: boolean; name?: string } = {}): string {
  const fmt = (l: Line) => {
    const name = listName(l.card, l.n, style === 'mtgo' ? 'mtgo' : style === 'arena' || style === 'tcgplayer' ? 'arena' : 'full');
    if (style === 'arena' && l.print) return `${l.q} ${name} (${l.print.s.toUpperCase()}) ${l.print.n}`;
    if (style === 'moxfield' && l.print) return `${l.q} ${name} (${l.print.s.toUpperCase()}) ${l.print.n}${l.f ? ` *${l.f.toUpperCase()}*` : ''}`;
    if (style === 'tcgplayer' && l.print) return `${l.q} ${name} [${l.print.s.toUpperCase()}]`;
    if (style === 'forge') return `${l.q} ${name}${l.print ? `|${l.print.s.toUpperCase()}` : ''}`;
    return `${l.q} ${name}`;
  };
  const main = lines.filter(l => l.b === 'main'), side = lines.filter(l => l.b === 'side'), maybe = lines.filter(l => l.b === 'maybe');
  // The commander zone (cEDH decks only): its own section in every style that has one, listed first.
  const cmdr = lines.filter(l => l.b === 'cmdr');
  const withMaybe = opts.maybe ? [...cmdr, ...main, ...side, ...maybe] : [...cmdr, ...main, ...side];
  if (style === 'csv') {
    const rows = [['Count', 'Name', 'Set', 'Collector number', 'Finish', 'Board', 'Price (USD)'].join(',')];
    for (const l of withMaybe) {
      const price = l.print ? (l.f === 'f' ? l.print.uf : l.f === 'e' ? l.print.ue : l.print.u) : undefined;
      rows.push([l.q, listName(l.card, l.n), l.print?.s.toUpperCase() || '', l.print?.n || '', l.f === 'f' ? 'Foil' : l.f === 'e' ? 'Etched' : 'Nonfoil', boardLabel(l.b), price != null ? price.toFixed(2) : ''].map(csvCell).join(','));
    }
    return rows.join('\n') + '\n';
  }
  if (style === 'cockatrice') {
    const zone = (z: string, ls: Line[]) => ls.length ? `  <zone name="${z}">\n${ls.map(l => `    <card number="${l.q}" name="${xml(listName(l.card, l.n, 'arena'))}"/>`).join('\n')}\n  </zone>\n` : '';
    // Cockatrice keeps the commander in the sideboard zone.
    return `<?xml version="1.0" encoding="UTF-8"?>\n<cockatrice_deck version="1">\n  <deckname>${xml(opts.name || 'Deck')}</deckname>\n  <comments>Exported from the75.gg</comments>\n${zone('main', main)}${zone('side', [...cmdr, ...side])}</cockatrice_deck>\n`;
  }
  const parts: string[] = [];
  if (style === 'forge') {
    parts.push(`[metadata]\nName=${(opts.name || 'Deck').replace(/[\r\n]/g, ' ')}`);
    if (cmdr.length) parts.push('[Commander]\n' + cmdr.map(fmt).join('\n'));
    parts.push('[Main]\n' + main.map(fmt).join('\n'));
    if (side.length) parts.push('[Sideboard]\n' + side.map(fmt).join('\n'));
    return parts.join('\n') + '\n';
  }
  if (style === 'tcgplayer') return withMaybe.map(fmt).join('\n') + '\n';
  if (style === 'arena') {
    if (cmdr.length) parts.push('Commander\n' + cmdr.map(fmt).join('\n'));
    parts.push('Deck\n' + main.map(fmt).join('\n'));
    if (side.length) parts.push('Sideboard\n' + side.map(fmt).join('\n'));
  } else if (style === 'mtgo') {
    // MTGO lists the commander as the sideboard.
    parts.push(main.map(fmt).join('\n'));
    if (side.length || cmdr.length) parts.push([...cmdr, ...side].map(fmt).join('\n'));
  } else if (style === 'plain') {
    if (cmdr.length) parts.push('Commander\n' + cmdr.map(fmt).join('\n'));
    parts.push((cmdr.length ? 'Deck\n' : '') + main.map(fmt).join('\n'));
    if (side.length) parts.push('Sideboard\n' + side.map(fmt).join('\n'));
  } else {
    if (cmdr.length) parts.push('Commander\n' + cmdr.map(fmt).join('\n'));
    parts.push((cmdr.length ? 'Deck\n' : '') + main.map(fmt).join('\n'));
    if (side.length) parts.push('SIDEBOARD:\n' + side.map(fmt).join('\n'));
  }
  if (opts.maybe && maybe.length) parts.push('Considering\n' + maybe.map(fmt).join('\n'));
  return parts.join('\n\n') + '\n';
}
