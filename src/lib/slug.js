// Readable URLs, shared by the app, the Worker and the build (plain JS so all three can import it; types in slug.d.ts).
//   cards:      /cards/lightning-bolt  (a name two cards share gets the start of the card's id: /cards/name-1a2b3c4d)
//   archetypes: /meta/archetype/295-boros-energy-modern  (the number is what counts, so a renamed archetype keeps working)

/** "Fable of the Mirror-Breaker // Reflection of Kiki-Jiki" -> "fable-of-the-mirror-breaker-reflection-of-kiki-jiki" */
export const slugify = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/['’‘`]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Every card's slug (oracle id -> slug) for the whole card list, so names that collide are told apart the same way everywhere. */
export function cardSlugs(cards) {
  const base = c => slugify(c.n) || 'card';
  const count = new Map();
  for (const c of cards) { const s = base(c); count.set(s, (count.get(s) || 0) + 1); }
  const out = new Map();
  for (const c of cards) { const s = base(c); out.set(c.i, count.get(s) > 1 ? `${s}-${c.i.slice(0, 8)}` : s); }
  return out;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The last part of an archetype's URL: "295-boros-energy-modern", or just "295" without a name. */
export const archetypeSlug = (id, name, format) => { const s = slugify(`${name || ''} ${format || ''}`); return s ? `${id}-${s}` : String(id); };
export const archetypePath = (id, name, format) => `/meta/archetype/${archetypeSlug(id, name, format)}`;
