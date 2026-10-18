// Reads decklists from card-picture screenshots (MTGO client stacks and grids, MTGGoldfish and other deck
// images) with Claude's vision model. Text lists are still read on the phone; this is only for images whose
// cards and counts are pictures. The image goes to Anthropic for the read and is never stored by the75.

const MODEL = 'claude-haiku-5-5';
const MAX_IMAGE = 4_500_000; // base64 characters (~3.3 MB image)

const PROMPT = `This image shows a Magic: The Gathering decklist as card pictures (for example the MTGO client's stack or grid view, an MTGGoldfish deck image, or a tournament site's visual list). Read the whole deck.

How to count copies:
- In stacked layouts every copy shows its own title bar, so count the title bars of the same card in a stack.
- In grid layouts a badge on the card (like "4", "x4" or a number on a card-stack icon) gives the number of copies.
- Some layouts print totals: a number above each column, "Lands: 18", "60", "Sideboard: 15", or per-type totals. Report those exactly as printed in "printed", and make your counts agree with them where you can.

Rules:
- Give each card's exact English name as printed on the card. For double-faced cards give the front face.
- The sideboard is the part labelled "Sideboard" or set apart on the right or bottom. Everything else is the main deck.
- Never invent cards. If a title is too small or hidden to read, add a short description to "unreadable" instead of guessing.
- Also give the deck name, player, event and format if the image shows them.

Report the deck with the decklist tool.`;

const TOOL = {
  name: 'decklist',
  description: 'Report the decklist read from the image.',
  input_schema: {
    type: 'object',
    properties: {
      deck_name: { type: 'string' }, player: { type: 'string' }, event: { type: 'string' }, format: { type: 'string' },
      main: { type: 'array', items: { type: 'object', properties: { qty: { type: 'integer' }, name: { type: 'string' } }, required: ['qty', 'name'] } },
      side: { type: 'array', items: { type: 'object', properties: { qty: { type: 'integer' }, name: { type: 'string' } }, required: ['qty', 'name'] } },
      printed: {
        type: 'object',
        description: 'Totals printed in the image, exactly as shown. Leave out what is not shown.',
        properties: {
          main_total: { type: 'integer' }, side_total: { type: 'integer' },
          column_totals: { type: 'array', items: { type: 'integer' } },
          type_totals: { type: 'object', additionalProperties: { type: 'integer' } },
        },
      },
      unreadable: { type: 'array', items: { type: 'string' } },
    },
    required: ['main', 'side'],
  },
};

const clean = (list) => (Array.isArray(list) ? list : [])
  .map(e => ({ qty: Math.floor(Number(e?.qty)), name: String(e?.name || '').replace(/\s+/g, ' ').trim().slice(0, 141) }))
  .filter(e => e.name && e.qty >= 1 && e.qty <= 60)
  .slice(0, 120);
const int = (v) => (Number.isInteger(v) && v >= 0 && v < 1000 ? v : undefined);

/** Sends one image to Claude and returns the deck it read. Throws { status, message } style errors via `fail`. */
export async function readShotWithAI(env, { image, mediaType }, fail) {
  if (!env.ANTHROPIC_API_KEY) fail(503, 'Reading card pictures isn’t switched on yet.');
  if (typeof image !== 'string' || !image || image.length > MAX_IMAGE || !/^[A-Za-z0-9+/=]+$/.test(image)) fail(400, 'Send a PNG, JPEG or WebP image under 3 MB.');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mediaType)) fail(400, 'Send a PNG, JPEG or WebP image.');
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: env.SHOT_MODEL || MODEL,
        max_tokens: 3000,
        tools: [TOOL],
        tool_choice: { type: 'tool', name: 'decklist' },
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: PROMPT },
        ] }],
      }),
    });
  } catch { fail(502, 'Couldn’t reach the card-picture reader. Try again in a moment.'); }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('shot ai', res.status, detail.slice(0, 500));
    fail(res.status === 429 || res.status === 529 ? 503 : 502, 'The card-picture reader is busy. Try again in a moment.');
  }
  const data = await res.json().catch(() => null);
  const out = data?.content?.find(c => c.type === 'tool_use' && c.name === 'decklist')?.input;
  if (!out) fail(502, 'The card-picture reader didn’t return a decklist.');
  const p = out.printed && typeof out.printed === 'object' ? out.printed : {};
  const types = {};
  if (p.type_totals && typeof p.type_totals === 'object') for (const [k, v] of Object.entries(p.type_totals).slice(0, 12)) if (int(v) !== undefined) types[String(k).toLowerCase().slice(0, 20)] = v;
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  return {
    deck_name: str(out.deck_name, 80), player: str(out.player, 40), event: str(out.event, 120), format: str(out.format, 30).toLowerCase(),
    main: clean(out.main), side: clean(out.side),
    printed: { main_total: int(p.main_total), side_total: int(p.side_total), column_totals: Array.isArray(p.column_totals) ? p.column_totals.map(int).filter(v => v !== undefined).slice(0, 20) : [], type_totals: types },
    unreadable: (Array.isArray(out.unreadable) ? out.unreadable : []).map(s => str(s, 80)).filter(Boolean).slice(0, 20),
  };
}
