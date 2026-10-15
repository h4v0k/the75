// Turning decklists from elsewhere (pasted text, tournament results) into deck entries.
import type { DeckEntry, Board } from './types';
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

/** Pasted text (Arena, MTGO, Moxfield...) to deck entries, keeping the exact printings it names. */
export async function fromText(db: Db, text: string): Promise<Converted> {
  const parsed = parseList(text);
  return fromParsed(db, parsed.lines, parsed.title, parsed.skipped);
}
export async function fromParsed(db: Db, lines: ParsedLine[], title?: string, skipped: string[] = []): Promise<Converted> {
  const ids = lines.map(l => findCard(db, l.name)?.i).filter((x): x is string => !!x);
  const printings = lines.some(l => l.set || l.foil) ? await printingsFor(ids) : new Map();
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

/** A tournament list ({ "Card Name": qty } for main and side) to deck entries, using each card's default printing. */
export function fromCounts(db: Db, main: Record<string, number>, side: Record<string, number> = {}): Converted {
  const entries: DeckEntry[] = [], missing: string[] = [];
  const add = (counts: Record<string, number>, b: Board) => {
    for (const [name, q] of Object.entries(counts || {})) {
      const c = findCard(db, name);
      if (!c) { missing.push(name); continue; }
      entries.push({ o: c.i, p: c.d, q: Math.max(1, Math.floor(q)), b, n: c.n });
    }
  };
  add(main, 'main'); add(side, 'side');
  return { entries: merge(entries), missing, skipped: [] };
}
