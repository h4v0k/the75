// Card context for the rules assistant: the cards a question names, with their Oracle text and Wizards of the Coast's
// own rulings. scripts/cards.mjs writes the lookup files with the card data:
//   jn.json      simplified card (and face) name → oracle id
//   j/<xx>.json  oracle id → { n, m, t, x | faces, p, h, y, df, r: [[date, ruling]] } (Wizards' rulings only)

/** Lowercase letters, digits and single spaces: "Urza’s Saga" → "urzas saga", "Fable of the Mirror-Breaker" → "fable of the mirror breaker". */
export const judgeName = s => String(s || '').toLowerCase().replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// One-word card names that are also ordinary words at the start of a sentence or rules terms; one-word names otherwise
// need a capital letter in the question to count ("Shock", not "shock").
const STOP = new Set(['when', 'what', 'does', 'then', 'also', 'with', 'from', 'into', 'your', 'their', 'this', 'that', 'there', 'here', 'yes',
  'damage', 'attack', 'block', 'counter', 'draw', 'discard', 'sacrifice', 'exile', 'return', 'copy', 'flash', 'haste', 'protection', 'regenerate',
  'fight', 'scry', 'mill', 'explore', 'proliferate', 'vigilance', 'reach', 'trample', 'flying', 'equip', 'enchant', 'island', 'plains', 'swamp',
  'mountain', 'forest', 'wastes', 'token', 'creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle', 'instant', 'sorcery']);
const MAX_WORDS = 9;

/** The card names in a question, longest match first: [{ oid, name: as written }]. `names` is a Map of jn.json. */
export function findCards(names, question, max = 6) {
  const toks = [...String(question || '').matchAll(/[A-Za-z0-9’'`]+/g)].map(m => ({ w: judgeName(m[0]), raw: m[0] })).filter(t => t.w);
  const out = [], seen = new Set();
  for (let i = 0; i < toks.length && out.length < max;) {
    let hit = 0;
    for (let len = Math.min(MAX_WORDS, toks.length - i); len >= 1; len--) {
      const key = toks.slice(i, i + len).map(t => t.w).join(' ');
      const oid = names.get(key);
      if (!oid) continue;
      if (len === 1 && (!/^[A-Z]/.test(toks[i].raw) || key.length < 4 || STOP.has(key))) continue;
      if (!seen.has(oid)) { seen.add(oid); out.push({ oid, name: toks.slice(i, i + len).map(t => t.raw).join(' ') }); }
      hit = len;
      break;
    }
    i += hit || 1;
  }
  return out;
}

const words = s => new Set(judgeName(s).split(' ').filter(w => w.length > 3));

/**
 * The text block for the model: each card's Oracle text and up to `perCard` official rulings (those closest to the
 * question). `drops` ([{ key, re }]) are rulings a later rules change overturned: they are left out, and the keys of the
 * notes that overturned them come back in `dropped` so those notes go to the model instead. Returns { text, dropped }.
 */
export function cardsText(cards, question = '', perCard = 12, drops = []) {
  const q = words(question);
  const dropped = new Set();
  const text = cards.map(c => {
    const pt = o => (o.p != null ? ` (${o.p}/${o.h})` : o.y != null ? ` (loyalty ${o.y})` : o.df != null ? ` (defense ${o.df})` : '');
    const body = c.faces?.length
      ? c.faces.map(f => `${f.n} ${f.m || ''} — ${f.t}${pt(f)}\n${f.x || ''}`.trim()).join('\n//\n')
      : `${c.n} ${c.m || ''} — ${c.t}${pt(c)}\n${c.x || ''}`.trim();
    let rs = (c.r || []).filter(r => {
      const d = drops.find(x => x.re.test(r[1]));
      if (d) dropped.add(d.key);
      return !d;
    });
    if (rs.length > perCard) {
      const score = r => [...words(r[1])].filter(w => q.has(w)).length;
      const keep = new Set(rs.map((r, i) => [score(r), i]).sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, perCard).map(x => x[1]));
      rs = rs.filter((_, i) => keep.has(i));
    }
    return body + (rs.length ? `\nOfficial rulings (Wizards of the Coast, dated; a later rules update in the judge notes supersedes an older ruling):\n${rs.map(r => `- ${r[0]}: ${r[1]}`).join('\n')}` : '');
  }).join('\n\n');
  return { text, dropped: [...dropped] };
}

let idx = null;
/**
 * The cards named in a question as { text, dropped } (text '' when none). `get(path)` reads a JSON asset; `v` is the data
 * version; `drops` as in cardsText. Never throws: card context is a help, not a requirement.
 */
export async function cardContext(get, v, question, { max = 6, drops = [] } = {}) {
  try {
    if (idx?.v !== v) idx = { v, names: new Map(Object.entries(await get(`/data/v/${v}/jn.json`))), shards: new Map() };
    const found = findCards(idx.names, question, max);
    if (!found.length) return { text: '', dropped: [] };
    const shard = async k => { if (!idx.shards.has(k)) { idx.shards.set(k, get(`/data/v/${v}/j/${k}.json`)); if (idx.shards.size > 64) idx.shards.delete(idx.shards.keys().next().value); } return idx.shards.get(k); };
    const cards = (await Promise.all(found.map(async f => (await shard(f.oid.slice(0, 2)))?.[f.oid]))).filter(Boolean);
    return cardsText(cards, question, 12, drops);
  } catch (e) {
    console.error('card context', e);
    return { text: '', dropped: [] };
  }
}
