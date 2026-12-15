// Reads decklists from card-picture screenshots (MTGO client stacks and grids, MTGGoldfish and other deck
// images) with Claude's vision model. Text lists are still read on the phone; this is only for images whose
// cards and counts are pictures. The image goes to Anthropic for the read and is never stored by the75.
//
// Counting stacks is where models slip (a stack of four read as three), so the model doesn't count: it lists
// every copy it can see, one entry per title bar or per badge count, and we count. It also gets zoomed-in
// sections of the image so small titles are legible. When the page finds the read doesn't match the totals
// printed in the image, it asks once more with the specific mismatches (a recount).

// First reads use Sonnet (it matched Opus on our test images); a recount, which only happens when a read doesn't
// match the image's own totals, uses Opus. SHOT_MODEL and SHOT_MODEL_RECOUNT override them.
const MODEL = 'claude-sonnet-5-5';
const RECOUNT_MODEL = 'claude-opus-5-5';
const MAX_IMAGES = 4_500_000; // base64 characters across all images (~3.3 MB)

const PROMPT = `The first image shows a Magic: The Gathering decklist as card pictures. It may be a screenshot of the MTGO client's deck editor (grid or stack view, often with buttons like "Play Now", "Display", "Sort" and a header like "deckname (2): 60  Lands: 18  Creatures: 26  Other: 17" and "Sideboard: 15"), a deck-builder website, an MTGGoldfish deck image, or a tournament site's visual list. All of these are decklists: ignore the app's buttons and menus and read the cards. Any further images are zoomed-in sections of that same first image, there only to make small card names readable: never count a card twice because it appears in the first image and a zoomed section.

MTG Arena's deck builder is different: its top half is the player's card collection (a search bar, mana-symbol filters and a row of full cards), which is NOT the deck: ignore it completely. The deck is the panel under the deck name and a count like "Grixis Indomitable 60/60 Cards": columns of title bars, each with an "x3"-style badge for its number of copies (a card with no badge is one copy; lands like "Island" may show the count on the right). Treat each title bar there as a grid pile (name + copies), report "60/60" as main_total 60, and set "app" to "arena". Arena's panel scrolls, so if columns run off the bottom edge, set image_problem "cut_off".

Read the whole deck as "piles", in reading order: columns left to right, and top to bottom within a column.
- Stacked layouts (cards overlap so only title bars show, like MTGO's stack view or MTGGoldfish images): a pile is one stack. Write "titles" with one entry for every copy you can see. Every copy shows its own title bar, and the front card shows its title bar and its full picture: list every title bar, front card included. A stack of four Solitude is ["Solitude", "Solitude", "Solitude", "Solitude"].
- Grid layouts (each card shown once with a count badge, like MTGO's grid view, where a small card-stack icon with a number such as "4" sits at the bottom left of the picture): a pile is one card. Write its "name" and "copies" (the badge number; 1 if there is no badge). Read every badge.
- "column" is the 1-based number of the column the pile is in, counting from the left across the whole image, sideboard included, so piles can be checked against numbers printed above columns.
- Read each title carefully, using the zoomed images. Give the exact English card name. For double-faced cards give the front face.
- MTGO and other sites cut long names short on title bars ("The Theorist, Jace B..."). If a title is cut short, copy exactly what is shown, ending with "...", and don't fill in the rest; the site completes it from its card database. Only give a full name you can actually see, for example on the front card of the stack.
- "section" is "side" for the part labelled Sideboard or set apart on the right or bottom, otherwise "main".

Also report totals printed in the image exactly as shown (a number above each column, "Lands: 18", "60", "Sideboard: 15", or per-type counts like "Land 22 Creature 8"), and the deck name, player, event and format if shown. Never invent cards: if a title can't be read, say so in "unreadable".

Set "image_problem" honestly, and only when it stops you reading the deck: "too_small" or "blurry" if card names are too small or fuzzy to read with confidence, "cut_off" if part of the deck is outside the image, "not_a_decklist" only if the image shows no Magic cards at all, otherwise "none". If you set one, say why in a short "image_problem_detail". Still read every card you can.

Answer only by calling the decklist tool once, with the whole deck. Don't answer in text.`;

const TOOL = {
  name: 'decklist',
  description: 'Report the decklist read from the image, pile by pile.',
  input_schema: {
    type: 'object',
    properties: {
      app: { type: 'string', enum: ['mtgo', 'arena', 'mtggoldfish', 'fireshoes', 'other'], description: 'Which app or site the screenshot is from.' },
      deck_name: { type: 'string' }, player: { type: 'string' }, event: { type: 'string' }, format: { type: 'string' },
      piles: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            section: { type: 'string', enum: ['main', 'side'] },
            column: { type: 'integer' },
            titles: { type: 'array', items: { type: 'string' }, description: 'Stacked layouts: one entry per visible copy.' },
            name: { type: 'string', description: 'Grid layouts: the card name.' },
            copies: { type: 'integer', description: 'Grid layouts: the count badge.' },
          },
          required: ['section'],
        },
      },
      image_problem: { type: 'string', enum: ['none', 'too_small', 'blurry', 'cut_off', 'not_a_decklist'] },
      image_problem_detail: { type: 'string' },
      printed: {
        type: 'object',
        description: 'Totals printed in the image, exactly as shown. Leave out what is not shown.',
        properties: {
          main_total: { type: 'integer' }, side_total: { type: 'integer' },
          column_totals: { type: 'array', items: { type: 'integer' } },
          type_totals: { type: 'object', additionalProperties: { type: 'integer' }, description: 'e.g. {"land": 22, "creature": 8}' },
        },
      },
      unreadable: { type: 'array', items: { type: 'string' } },
    },
    required: ['piles'],
  },
};

const int = (v) => (Number.isInteger(v) && v >= 0 && v < 1000 ? v : undefined);
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const b64ok = (s) => typeof s === 'string' && s.length > 0 && /^[A-Za-z0-9+/=]+$/.test(s);

/** Models sometimes hand back an array as a JSON string; take either. */
const asArray = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') { try { const j = JSON.parse(v); return Array.isArray(j) ? j : []; } catch { return []; } }
  return [];
};
/** "4 Badlands", "4x Badlands", "Badlands x4" → [4, "Badlands"]; a plain name is one copy. */
function splitCount(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  let m = s.match(/^(\d{1,2})\s*[x×]?\s+(.+)$/i);
  if (m) return [+m[1], m[2]];
  m = s.match(/^(.+?)\s*[x×]\s*(\d{1,2})$/i) || s.match(/^(.+?)\s*\((\d{1,2})\)$/);
  if (m) return [+m[2], m[1]];
  return [1, s];
}

/** Piles → counted main deck and sideboard, plus how many cards each column holds (for column totals). */
export function countPiles(piles) {
  const tally = { main: new Map(), side: new Map() };
  const columns = new Map();
  for (const p of asArray(piles).slice(0, 120)) {
    if (!p || typeof p !== 'object') continue;
    const t = p.section === 'side' ? tally.side : tally.main;
    const add = (name, q) => {
      name = String(name || '').trim().slice(0, 141);
      if (!name || !(q >= 1)) return;
      t.set(name, (t.get(name) || 0) + q);
      if (Number.isInteger(p.column) && p.column >= 1 && p.column <= 30) columns.set(p.column, (columns.get(p.column) || 0) + q);
    };
    const titles = asArray(p.titles);
    if (titles.length) for (const raw of titles.slice(0, 60)) { const [q, n] = splitCount(raw); add(n, Math.min(q, 60)); }
    else if (p.name) add(p.name, Math.min(60, Math.max(1, Number.isInteger(p.copies) ? p.copies : 1)));
  }
  const out = (m) => [...m].map(([name, qty]) => ({ qty, name })).filter(e => e.qty <= 60).slice(0, 120);
  const cols = [...columns].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
  return { main: out(tally.main), side: out(tally.side), columns: cols };
}

/** The upload is plain text, not JSON, so a megabyte of image data is never parsed or re-encoded (Workers on
 *  the free plan get about 10 ms of CPU per request): a first line of JSON settings, then one base64 image per
 *  line, the whole deck first and zoomed sections after. */
export function splitUpload(text) {
  const lines = String(text || '').split('\n');
  let meta;
  try { meta = JSON.parse(lines[0] || '{}'); } catch { meta = null; }
  const images = lines.slice(1).map(l => l.trim()).filter(Boolean);
  return { meta: meta && typeof meta === 'object' ? meta : null, images };
}

/** Sends one image (plus zoomed sections) to Claude and returns the deck it read. Errors go through `fail`.
 *  `body` is { mediaType, retry?, images: [whole deck, ...zoomed sections] } (see splitUpload). */
export async function readShotWithAI(env, body, fail) {
  if (!env.ANTHROPIC_API_KEY) fail(503, 'Reading card pictures isn’t switched on yet.');
  const mediaType = body?.mediaType;
  const images = Array.isArray(body?.images) ? body.images.slice(0, 5) : [];
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mediaType)) fail(400, 'Send a PNG, JPEG or WebP image.');
  if (!images.length || !images.every(b64ok)) fail(400, 'Send a PNG, JPEG or WebP image under 3 MB.');
  if (images.reduce((n, t) => n + t.length, 0) > MAX_IMAGES) fail(413, 'That image is too big. Try a screenshot instead of a photo.');

  const content = [{ type: 'text', text: PROMPT }];
  // A recount: the page found the first read doesn't match the image's own totals.
  const retry = body?.retry && typeof body.retry === 'object' ? body.retry : null;
  if (retry) {
    const problems = (Array.isArray(retry.problems) ? retry.problems : []).map(s => str(s, 200)).filter(Boolean).slice(0, 12);
    const previous = JSON.stringify(retry.previous ?? {}).slice(0, 8000);
    content.push({ type: 'text', text: `A first read of this image was checked against the totals printed in it and doesn't match:\n- ${problems.join('\n- ')}\n\nThe first read was: ${previous}\n\nRecount the whole deck from the images, pile by pile, listing every title bar (front cards included). Fix the problems above; don't just adjust numbers to fit, read the cards again.` });
  }

  // The images are spliced into the request as text rather than through JSON.stringify, for the same CPU reason.
  const imageParts = images.map(d => `{"type":"image","source":{"type":"base64","media_type":"${mediaType}","data":"${d}"}}`).join(',');
  // Some models (Opus among them) refuse a forced tool_choice, so the model is asked to use the tool and a
  // plain JSON answer in text is accepted too (see below).
  // Only admins get the Opus recount: `retry` comes from the client, so for everyone else a recount stays on Sonnet.
  const model = retry && body?.admin ? (env.SHOT_MODEL_RECOUNT || RECOUNT_MODEL) : (env.SHOT_MODEL || MODEL);
  const head = JSON.stringify({ model, max_tokens: 8000, tools: [TOOL], tool_choice: { type: 'auto' } });
  const request = `${head.slice(0, -1)},"messages":[{"role":"user","content":[${imageParts},${JSON.stringify(content).slice(1, -1)}]}]}`;
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: request,
    });
  } catch { fail(502, 'Couldn’t reach the card-picture reader. Try again in a moment.'); }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('shot ai', res.status, detail.slice(0, 500));
    let why = ''; try { why = JSON.parse(detail)?.error?.message || ''; } catch { /* not JSON */ }
    const msg = res.status === 429 || res.status === 529 ? 'The card-picture reader is busy. Try again in a moment.' : 'The card-picture reader couldn’t read that image.';
    // Admins see Anthropic's own reason, so a bad key, model name or empty balance is obvious.
    fail(res.status === 429 || res.status === 529 ? 503 : 502, body?.admin && why ? `${msg} (Anthropic ${res.status}: ${why.slice(0, 200)})` : msg);
  }
  const data = await res.json().catch(() => null);
  let out = data?.content?.find(c => c.type === 'tool_use' && c.name === 'decklist')?.input;
  if (!out) {
    // No tool call: take a JSON object with "piles" from the text, if there is one.
    const t = (data?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { const j = JSON.parse(t.slice(a, b + 1)); if (asArray(j?.piles).length) out = j; } catch { /* not JSON */ } }
  }
  if (!out) fail(502, 'The card-picture reader didn’t return a decklist.');
  const p = out.printed && typeof out.printed === 'object' ? out.printed : {};
  const types = {};
  if (p.type_totals && typeof p.type_totals === 'object') for (const [k, v] of Object.entries(p.type_totals).slice(0, 12)) if (int(v) !== undefined) types[String(k).toLowerCase().replace(/s$/, '').slice(0, 20)] = v;
  const { main, side, columns } = countPiles(out.piles);
  const problem = ['too_small', 'blurry', 'cut_off', 'not_a_decklist'].includes(out.image_problem) ? out.image_problem : '';
  return {
    app: ['mtgo', 'arena', 'mtggoldfish', 'fireshoes'].includes(out.app) ? out.app : 'other',
    image_problem: problem, image_problem_detail: problem ? str(out.image_problem_detail, 160) : '', columns,
    deck_name: str(out.deck_name, 80), player: str(out.player, 40), event: str(out.event, 120), format: str(out.format, 30).toLowerCase(),
    main, side,
    printed: { main_total: int(p.main_total), side_total: int(p.side_total), column_totals: Array.isArray(p.column_totals) ? p.column_totals.map(int).filter(v => v !== undefined).slice(0, 20) : [], type_totals: types },
    unreadable: (Array.isArray(out.unreadable) ? out.unreadable : []).map(s => str(s, 80)).filter(Boolean).slice(0, 20),
  };
}
