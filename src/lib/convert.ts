// Turning decklists from elsewhere (pasted text, tournament results) into deck entries.
import { isCommander, type DeckEntry, type Board, type Format } from './types';
import { findCard, printingsFor, type Db } from './data';
import { parseList, resolveList, type ParsedLine } from './decklist';

/** `named` is true when the list said which printing (set and number); otherwise the default printing was used. */
export type ImportEntry = DeckEntry & { named?: boolean };
export type Converted = { entries: ImportEntry[]; missing: string[]; title?: string; skipped: string[] };

function merge(entries: DeckEntry[]): DeckEntry[] {
  const out = new Map<string, DeckEntry>();
  for (const e of entries) {
    const k = `${e.o}|${e.p}|${e.b}|${e.f || ''}|${(e as ImportEntry).named ? 1 : 0}`;
    const m = out.get(k);
    if (m) m.q += e.q; else out.set(k, { ...e });
  }
  return [...out.values()];
}

/**
 * Pasted text (Arena, MTGO, Moxfield...) to deck entries, keeping the exact printings it names. With `format`, the
 * commander zone is fitted to it: kept for cEDH (and a 1–2 card "sideboard" of commanders, as MTGO writes it, becomes
 * the commander zone); left out for the 60-card formats, as before, and listed in `skipped`.
 */
export async function fromText(db: Db, text: string, format?: Format): Promise<Converted> {
  const parsed = parseList(text);
  const r = await fromParsed(db, parsed.lines, parsed.title, parsed.skipped);
  return format ? fitFormat(db, r, format) : r;
}
export function fitFormat(db: Db, r: Converted, format: Format): Converted {
  if (!isCommander(format)) {
    const cmdr = r.entries.filter(e => e.b === 'cmdr');
    return cmdr.length ? { ...r, entries: r.entries.filter(e => e.b !== 'cmdr'), skipped: [...r.skipped, ...cmdr.map(e => `${e.q} ${e.n} (commander)`)] } : r;
  }
  const side = r.entries.filter(e => e.b === 'side');
  if (!side.length) return r;
  const looksLikeCommanders = !r.entries.some(e => e.b === 'cmdr') && side.reduce((n, e) => n + e.q, 0) <= 2
    && side.every(e => (db.byId.get(e.o)?.cm || '').split('|').some(t => t === 'c' || t === 'B'));
  return { ...r, entries: r.entries.map(e => (e.b === 'side' ? { ...e, b: looksLikeCommanders ? 'cmdr' as const : 'maybe' as const } : e)) };
}
export async function fromParsed(db: Db, lines: ParsedLine[], title?: string, skipped: string[] = []): Promise<Converted> {
  const ids = lines.map(l => findCard(db, l.name)?.i).filter((x): x is string => !!x);
  const printings: Awaited<ReturnType<typeof printingsFor>> = lines.some(l => l.set || l.foil) ? await printingsFor(ids) : new Map();
  const res = resolveList(db, lines, printings);
  const entries: DeckEntry[] = [], missing: string[] = [];
  for (const r of res) {
    if (!r.card) { missing.push(r.line.name); continue; }
    const e: ImportEntry = { o: r.card.i, p: r.printing || r.card.d, q: r.line.qty, b: r.line.board, n: r.card.n, named: !!r.line.set };
    if (r.line.foil) {
      const p = printings.get(r.card.i)?.find(x => x.id === e.p);
      if (p?.f.includes('f')) e.f = 'f'; else if (p?.f.includes('e')) e.f = 'e';
    }
    entries.push(e);
  }
  return { entries: merge(entries) as ImportEntry[], missing, title, skipped };
}

/** A tournament list ({ "Card Name": qty } for main and side; cEDH lists also name their commanders) to deck entries, using each card's default printing. */
export function fromCounts(db: Db, main: Record<string, number>, side: Record<string, number> = {}, commanders: string[] = []): Converted {
  const entries: DeckEntry[] = [], missing: string[] = [];
  const add = (counts: Record<string, number>, b: Board) => {
    for (const [name, q] of Object.entries(counts || {})) {
      const c = findCard(db, name);
      if (!c) { missing.push(name); continue; }
      entries.push({ o: c.i, p: c.d, q: Math.max(1, Math.floor(q)), b, n: c.n });
    }
  };
  add(Object.fromEntries(commanders.map(n => [n, 1])), 'cmdr'); add(main, 'main'); add(side, 'side');
  return { entries: merge(entries), missing, skipped: [] };
}
