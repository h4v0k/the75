// Deck image export: a shareable PNG of a deck with every card in its chosen printing.
// layoutDeck() is pure (unit tested) and places everything; renderDeck() draws that layout on a canvas.
// Card images come straight from Scryfall with CORS, or through our Worker (/api/img/…) if the browser
// won't let them be read back, so the canvas can always be exported.
import { groupLines, linePrice, mainType, sortLines, sum, type GroupMode } from './cards';
import { imgUrl } from './data';
import { FORMAT_LABEL, type Format, type Line } from './types';

export type ImgLayout = 'stacks' | 'grid';
export type ImgSize = 'wide' | 'insta' | 'story';
export type ImgTheme = 'dark' | 'light';

/** Canvas width and target height/width. `exact` sizes always come out at exactly W × W·ratio. */
export const SIZES: Record<ImgSize, { w: number; ratio: number; exact: boolean; label: string; hint: string }> = {
  wide: { w: 2400, ratio: 9 / 16, exact: false, label: 'Wide', hint: 'For X, Reddit, Discord and desktop. Height fits the deck.' },
  insta: { w: 2160, ratio: 5 / 4, exact: true, label: 'Instagram', hint: '4:5 portrait (2160 × 2700), the tallest Instagram feed post.' },
  story: { w: 1440, ratio: 16 / 9, exact: true, label: 'Story', hint: '9:16 (1440 × 2560) for Stories, TikTok and phone wallpapers.' },
};

export type ImgOptions = {
  layout: ImgLayout; size: ImgSize; theme: ImgTheme; group: GroupMode;
  side: boolean; price: boolean; curve: boolean; headline: string;
};

export type ImgDeck = { name: string; format: Format; designer: string; url: string; cover: string };

/** One tile: a printing in a board with its copies added up (foils kept apart, since they look different). */
export type Tile = { pid: string; name: string; q: number; foil: boolean };
type Section = { label: string; count: number; tiles: Tile[]; side: boolean };

export type Placed =
  | { k: 'card'; x: number; y: number; w: number; h: number; tile: Tile; badge: boolean }
  | { k: 'label'; x: number; y: number; w: number; text: string; count: number; side: boolean }
  | { k: 'divider'; x: number; y: number; h: number };

export type Layout = {
  W: number; H: number; u: number; cw: number; ch: number;
  header: { h: number }; footer: { y: number; h: number };
  items: Placed[];
  curve: number[]; mainCount: number; sideCount: number; price: number; colors: string;
};

const CARD_RATIO = 680 / 488;
const PEEK = 0.135;   // how much of a card shows above the next one in a stack: its name bar
const PER_COL = 7;     // most cards in one stack before it splits into another column
const SIDE_PER_COL = 10; // a typical sideboard stays one column

function tilesOf(lines: Line[]): Tile[] {
  const by = new Map<string, Tile>();
  for (const l of lines) {
    const pid = l.p || l.card?.d || '';
    const foil = !!l.f;
    const key = `${pid}|${foil}|${pid ? '' : l.n}`;
    const t = by.get(key);
    if (t) t.q += l.q; else by.set(key, { pid, name: l.card?.n || l.n, q: l.q, foil });
  }
  return [...by.values()];
}

export function sections(lines: Line[], opt: Pick<ImgOptions, 'group' | 'side'>): Section[] {
  const main = lines.filter(l => l.b === 'main');
  const out: Section[] = groupLines(main, opt.group === 'none' || opt.group === 'rarity' ? 'type' : opt.group, 'mv')
    .map(g => ({ label: g.name === 'Creature' ? 'Creatures' : g.name === 'Land' ? 'Lands' : pluralType(g.name), count: sum(g.lines, l => l.q), tiles: tilesOf(g.lines), side: false }));
  const side = sortLines(lines.filter(l => l.b === 'side'), 'mv');
  if (opt.side && side.length) out.push({ label: 'Sideboard', count: sum(side, l => l.q), tiles: tilesOf(side), side: true });
  return out;
}
const pluralType = (t: string) => ({ Planeswalker: 'Planeswalkers', Battle: 'Battles', Instant: 'Instants', Sorcery: 'Sorceries', Artifact: 'Artifacts', Enchantment: 'Enchantments' } as Record<string, string>)[t] || t;

/** Split n cards into the fewest columns of at most `max`, as evenly as possible. */
function splitEven<T>(a: T[], max: number): T[][] {
  const cols = Math.max(1, Math.ceil(a.length / max)), out: T[][] = [];
  let i = 0;
  for (let c = 0; c < cols; c++) { const n = Math.ceil((a.length - i) / (cols - c)); out.push(a.slice(i, i + n)); i += n; }
  return out;
}

export function layoutDeck(lines: Line[], opt: ImgOptions): Layout {
  const S = SIZES[opt.size];
  const W = S.w, u = W / 100;
  const tall = opt.size !== 'wide';
  const pad = tall ? 4 * u : 2.6 * u;
  const gap = tall ? 1.6 * u : 1.1 * u;
  const headerH = tall ? 30 * u : 9.6 * u;
  const footerH = tall ? 6.5 * u : 3.4 * u;
  const labelH = tall ? 4.4 * u : 2.2 * u;
  const secs = sections(lines, opt);
  const innerW = W - pad * 2;
  const contentTop = headerH + pad * 0.8;

  // Columns of cards (stacks) or rows of tiles (grid) for a given number of columns across.
  type Built = { items: Placed[]; height: number; cw: number };
  const build = (k: number): Built => {
    const items: Placed[] = [];
    if (opt.layout === 'stacks') {
      type Col = { tiles: Tile[]; label?: Section; side: boolean; firstSide: boolean };
      const cols: Col[] = [];
      let sawSide = false;
      for (const s of secs) splitEven(s.tiles, s.side ? SIDE_PER_COL : PER_COL).forEach((tiles, i) => {
        cols.push({ tiles, label: i === 0 ? s : undefined, side: s.side, firstSide: s.side && !sawSide });
        if (s.side) sawSide = true;
      });
      k = Math.min(k, cols.length);
      // An extra half gap before the sideboard leaves room for a divider.
      const cw = (innerW - gap * (k - 1) - (sawSide ? gap : 0)) / k, ch = cw * CARD_RATIO, peek = ch * PEEK;
      let y = contentTop, x = 0, inRow = 0, rowH = 0;
      let row: Placed[] = [];
      const rows: Placed[][] = [row];
      for (const c of cols) {
        const sideLeft = c.firstSide ? cols.filter(x => x.side).length : 0;
        if (inRow === k || (c.firstSide && inRow > 0 && inRow + sideLeft > k && sideLeft <= k)) { y += rowH + gap * 1.4; x = 0; inRow = 0; rowH = 0; rows.push(row = []); }
        if (c.firstSide && inRow > 0) { x += gap; const d: Placed = { k: 'divider', x: pad + x - gap, y, h: 0 }; items.push(d); row.push(d); }
        const cx = pad + x;
        if (c.label) { const l: Placed = { k: 'label', x: cx, y, w: cw, text: c.label.label, count: c.label.count, side: c.label.side }; items.push(l); row.push(l); }
        const top = y + labelH;
        c.tiles.forEach((t, i) => { const p: Placed = { k: 'card', x: cx, y: top + i * peek, w: cw, h: ch, tile: t, badge: true }; items.push(p); row.push(p); });
        rowH = Math.max(rowH, labelH + (c.tiles.length - 1) * peek + ch);
        x += cw + gap; inRow++;
      }
      // Dividers run the height of their row; rows narrower than the canvas are centered.
      let ry = contentTop;
      for (const r of rows) {
        let min = Infinity, max = -Infinity, bottom = ry;
        for (const it of r) if (it.k !== 'divider') { min = Math.min(min, it.x); max = Math.max(max, it.x + it.w); if (it.k === 'card') bottom = Math.max(bottom, it.y + it.h); }
        for (const it of r) if (it.k === 'divider') it.h = bottom - it.y;
        const dx = pad + (innerW - (max - min)) / 2 - min;
        if (dx > 0.5 && isFinite(dx)) for (const it of r) it.x += dx;
        ry = bottom + gap * 1.4;
      }
      return { items, height: y + rowH - contentTop, cw };
    }
    // grid: tiles flow on from one section to the next; a section's label sits over its first tile,
    // and the sideboard always starts its own row.
    const cw = (innerW - gap * (k - 1)) / k, ch = cw * CARD_RATIO;
    let y = contentTop;
    const flat: { t: Tile; s: Section; first: boolean }[] = [];
    for (const s of secs) s.tiles.forEach((t, i) => flat.push({ t, s, first: i === 0 }));
    // Pre-pass: which rows start a section (and so need room for a label).
    let rowItems: typeof flat = [];
    const rowsOut: (typeof flat)[] = [];
    for (const f of flat) {
      if (rowItems.length === k || (f.first && f.s.side && rowItems.length)) { rowsOut.push(rowItems); rowItems = []; }
      rowItems.push(f);
    }
    if (rowItems.length) rowsOut.push(rowItems);
    for (const r of rowsOut) {
      const rowLabeled = r.some(f => f.first);
      const top = y + (rowLabeled ? labelH : gap * 0.2);
      r.forEach((f, i) => {
        const x = pad + i * (cw + gap);
        if (f.first) {
          // Label width runs until the next section's first tile in this row.
          const next = r.findIndex((g, j) => j > i && g.first);
          const span = (next < 0 ? r.length : next) - i;
          items.push({ k: 'label', x, y, w: span * (cw + gap) - gap, text: f.s.label, count: f.s.count, side: f.s.side });
        }
        items.push({ k: 'card', x, y: top, w: cw, h: ch, tile: f.t, badge: true });
      });
      y = top + ch + gap;
    }
    return { items, height: y - gap - contentTop, cw };
  };

  const maxK = opt.layout === 'stacks' ? Math.max(1, secs.reduce((n, s) => n + Math.ceil(s.tiles.length / (s.side ? SIDE_PER_COL : PER_COL)), 0)) : Math.max(1, sum(secs, s => s.tiles.length));
  const fixed = headerH + pad * 0.8 + pad * 0.9 + footerH;
  const targetH = W * S.ratio;
  const maxCw = tall ? 28 * u : 14 * u; // never let a handful of cards blow up to poster size
  let best: Built | null = null, bestScore = Infinity;
  for (let k = 1; k <= Math.max(maxK, 2); k++) {
    const b = build(k);
    if (b.cw > maxCw && k < maxK) continue;
    const H = b.height + fixed;
    // Exact sizes: must fit; prefer the biggest cards. Wide: closest to 16:9.
    const score = S.exact ? (H <= targetH ? -b.cw : 1e6 + H) : Math.abs(H / W - S.ratio);
    if (score < bestScore) { bestScore = score; best = b; }
  }
  let b = best!;
  let H = S.exact ? targetH : Math.round(b.height + fixed);
  // Still too tall for an exact size even at the most columns: shrink everything into the content area.
  const avail = H - fixed;
  if (S.exact && b.height > avail) {
    const s = avail / b.height;
    const ox = pad + (innerW - innerW * s) / 2;
    b = { ...b, cw: b.cw * s, items: b.items.map(it => scaleItem(it, s, pad, contentTop, ox)) };
  } else if (S.exact) {
    // Fits: center the cards in the space between header and footer.
    const dy = (avail - b.height) / 2;
    b = { ...b, items: b.items.map(it => ({ ...it, y: it.y + dy })) };
  }

  const main = lines.filter(l => l.b === 'main');
  const curve = [0, 0, 0, 0, 0, 0, 0];
  for (const l of main) if (l.card && mainType(l.card.t) !== 'Land') curve[Math.min(6, Math.max(0, Math.round(l.card.v)))] += l.q;
  const colors = 'WUBRG'.split('').filter(c => main.some(l => l.card && mainType(l.card.t) !== 'Land' && l.card.c.includes(c))).join('');
  return {
    W, H: Math.round(H), u, cw: b.cw, ch: b.cw * CARD_RATIO,
    header: { h: headerH }, footer: { y: Math.round(H) - footerH, h: footerH },
    items: b.items, curve, colors,
    mainCount: sum(main, l => l.q), sideCount: sum(lines.filter(l => l.b === 'side'), l => l.q),
    price: sum(lines.filter(l => l.b !== 'maybe'), l => (linePrice(l) || 0) * l.q),
  };
}

function scaleItem(it: Placed, s: number, pad: number, top: number, ox: number): Placed {
  const x = ox + (it.x - pad) * s, y = top + (it.y - top) * s;
  if (it.k === 'card') return { ...it, x, y, w: it.w * s, h: it.h * s };
  if (it.k === 'label') return { ...it, x, y, w: it.w * s };
  return { ...it, x, y, h: it.h * s };
}

/* ---------------- drawing ---------------- */

const THEME = {
  dark: { bg: '#121318', bg2: '#17191f', panel: '#1c1f26', line: '#3a404c', text: '#f2efe8', muted: '#a9a79f', accent: '#3dd6b5', onAccent: '#0b1a16', shade: 'rgba(0,0,0,.55)' },
  light: { bg: '#f2efe8', bg2: '#eae6dd', panel: '#fbfaf7', line: '#cfc9bc', text: '#121318', muted: '#5e5c56', accent: '#09705c', onAccent: '#ffffff', shade: 'rgba(20,30,50,.28)' },
};
const PIP: Record<string, string> = { W: '#f8f1d8', U: '#5aa7e6', B: '#3b3438', R: '#e5674a', G: '#3fa368' };
const FONT = 'Archivo, system-ui, sans-serif', MONO = '"JetBrains Mono", ui-monospace, monospace';

type Loader = (pid: string, size: 'normal' | 'large' | 'art_crop') => Promise<HTMLImageElement | null>;

/** Loads card images once each. Tries Scryfall directly, then our same-origin copy. */
export function imageLoader(proxyOnly = false): Loader {
  const cache = new Map<string, Promise<HTMLImageElement | null>>();
  const one = (src: string) => new Promise<HTMLImageElement | null>(res => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => res(img); img.onerror = () => res(null);
    img.src = src;
  });
  return (pid, size) => {
    const key = size + pid;
    if (!cache.has(key)) cache.set(key, (async () => {
      if (!/^[0-9a-f-]{36}$/.test(pid)) return null;
      // A distinct query string keeps the browser from reusing a copy cached without CORS headers by the deck page's <img> tags.
      const direct = proxyOnly ? null : await one(imgUrl(pid, size) + '?the75=img');
      return direct || one(`/api/img/${size}/${pid}`);
    })());
    return cache.get(key)!;
  };
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}
function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.max(w / img.width, h / img.height), iw = img.width * s, ih = img.height * s;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) * 0.35, iw, ih);
}

export async function renderDeck(canvas: HTMLCanvasElement, lines: Line[], deck: ImgDeck, opt: ImgOptions, load: Loader): Promise<Layout> {
  const L = layoutDeck(lines, opt);
  const T = THEME[opt.theme];
  const { W, H, u } = L;
  const tall = opt.size !== 'wide';
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  try { await Promise.all([document.fonts.load(`800 40px Archivo`), document.fonts.load(`500 40px Archivo`), document.fonts.load(`800 40px "JetBrains Mono"`), document.fonts.load(`500 40px "JetBrains Mono"`)]); } catch {}

  const cardSize = L.cw > 360 ? 'large' : 'normal';
  const cards = L.items.filter((i): i is Extract<Placed, { k: 'card' }> => i.k === 'card');
  const [art, ...imgs] = await Promise.all([deck.cover ? load(deck.cover, 'art_crop') : Promise.resolve(null), ...cards.map(c => load(c.tile.pid, cardSize))]);

  // Background
  ctx.fillStyle = T.bg; ctx.fillRect(0, 0, W, H);

  // Header: the deck's cover art fading into the background, title and stats over it.
  const hh = L.header.h;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, hh); ctx.clip();
  ctx.fillStyle = T.bg2; ctx.fillRect(0, 0, W, hh);
  if (art) {
    const aw = tall ? W : W * 0.62;
    ctx.globalAlpha = opt.theme === 'dark' ? 0.9 : 0.75;
    cover(ctx, art, W - aw, 0, aw, hh);
    ctx.globalAlpha = 1;
    const g = tall ? ctx.createLinearGradient(0, 0, 0, hh) : ctx.createLinearGradient(W - aw, 0, W, 0);
    const solid = T.bg2, clear = opt.theme === 'dark' ? 'rgba(23,25,31,.25)' : 'rgba(234,230,221,.3)';
    if (tall) { g.addColorStop(0, clear); g.addColorStop(0.55, opt.theme === 'dark' ? 'rgba(23,25,31,.72)' : 'rgba(234,230,221,.78)'); g.addColorStop(1, solid); }
    else { g.addColorStop(0, solid); g.addColorStop(0.45, opt.theme === 'dark' ? 'rgba(23,25,31,.7)' : 'rgba(234,230,221,.75)'); g.addColorStop(1, clear); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, hh);
  }
  ctx.restore();
  ctx.fillStyle = T.accent; ctx.fillRect(0, hh - u * 0.18, W, u * 0.18);

  const pad = tall ? 4 * u : 2.6 * u;
  const statsW = tall ? 0 : 30 * u;
  const titleMax = W - pad * 2 - statsW;
  ctx.textBaseline = 'alphabetic';
  // Kicker: the headline if given ("1st · Pioneer Challenge"), else the format.
  const kicker = (opt.headline.trim() || FORMAT_LABEL[deck.format]).toUpperCase();
  const kSize = tall ? 2.6 * u : 1.15 * u, tSize = tall ? 6.4 * u : 3.4 * u, sSize = tall ? 2.6 * u : 1.2 * u;
  const titleY = tall ? 14 * u : hh * 0.62;
  ctx.font = `800 ${kSize}px ${MONO}`; ctx.fillStyle = T.accent;
  ctx.fillText(fit(ctx, kicker, titleMax), pad, titleY - tSize * 1.02);
  ctx.font = `800 ${tSize}px ${FONT}`; ctx.fillStyle = T.text;
  ctx.fillText(fit(ctx, deck.name || 'Untitled deck', titleMax), pad, titleY);
  const sub = [deck.designer && `by ${deck.designer}`, opt.headline.trim() && FORMAT_LABEL[deck.format], `${L.mainCount} main`, L.sideCount ? `${L.sideCount} side` : '', opt.price && L.price ? `$${L.price.toFixed(2)}` : ''].filter(Boolean).join('  ·  ');
  ctx.font = `500 ${sSize}px ${FONT}`; ctx.fillStyle = T.muted;
  ctx.fillText(fit(ctx, sub, titleMax), pad, titleY + sSize * 1.75);

  // Color pips + mana curve, top right (wide) or under the title (tall).
  const pr = tall ? 1.5 * u : 0.75 * u;
  let px = tall ? pad + pr : W - pad - statsW + pr, py = tall ? hh - 4.6 * u : hh * 0.26;
  for (const c of L.colors.split('')) {
    ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fillStyle = PIP[c]; ctx.fill();
    ctx.lineWidth = u * 0.12; ctx.strokeStyle = opt.theme === 'dark' ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.45)'; ctx.stroke();
    px += pr * 2.5;
  }
  if (opt.curve && L.curve.some(n => n)) {
    const cwid = tall ? 34 * u : 22 * u, chgt = tall ? 7 * u : 4.2 * u;
    const cx = W - pad - cwid, cy = tall ? hh - chgt - 1.4 * u : hh * 0.36;
    const max = Math.max(...L.curve), bw = cwid / 7;
    ctx.textAlign = 'center';
    L.curve.forEach((n, i) => {
      const bh = n ? Math.max(u * 0.3, (chgt - u * 1.6) * n / max) : 0;
      const bx = cx + i * bw + bw * 0.14, by = cy + chgt - u * 1.5 - bh;
      ctx.fillStyle = T.accent; ctx.globalAlpha = 0.9; rr(ctx, bx, by, bw * 0.72, bh, Math.min(u * 0.25, bh / 2)); if (bh) ctx.fill(); ctx.globalAlpha = 1;
      ctx.font = `700 ${(tall ? 1.6 : 0.85) * u}px ${MONO}`; ctx.fillStyle = T.muted;
      ctx.fillText(i === 6 ? '6+' : String(i), bx + bw * 0.36, cy + chgt - u * 0.2);
      if (n) { ctx.fillStyle = T.text; ctx.fillText(String(n), bx + bw * 0.36, by - u * 0.35); }
    });
    ctx.textAlign = 'left';
  }

  // Section labels and dividers
  for (const it of L.items) {
    if (it.k === 'label') {
      const ls = (tall ? 2.3 : 1.05) * L.cw / (tall ? 28 * u : 14 * u) * u * (tall ? 1.5 : 1.6);
      const size = Math.max(tall ? 1.8 * u : 0.95 * u, Math.min(tall ? 2.6 * u : 1.25 * u, ls));
      const label = it.text.toUpperCase(), count = String(it.count);
      ctx.font = `800 ${size}px ${MONO}`;
      const full = ctx.measureText(label + '  ' + count).width;
      const fs = full > it.w ? Math.max(size * 0.62, size * it.w / full) : size;
      ctx.font = `800 ${fs}px ${MONO}`; ctx.fillStyle = it.side ? T.accent : T.text;
      const shown = fit(ctx, label, it.w - ctx.measureText('  ' + count).width);
      ctx.fillText(shown, it.x, it.y + size * 1.15);
      const lw = ctx.measureText(shown).width;
      ctx.font = `700 ${fs}px ${MONO}`; ctx.fillStyle = T.muted;
      ctx.fillText(count, it.x + lw + fs * 0.55, it.y + size * 1.15);
    } else if (it.k === 'divider') {
      ctx.fillStyle = T.line; ctx.fillRect(it.x - u * 0.06, it.y, u * 0.12, it.h);
    }
  }

  // Cards, top to bottom so each one in a stack covers the one above it.
  cards.forEach((c, i) => {
    const img = imgs[i];
    const r = c.w * 0.047;
    ctx.save();
    ctx.shadowColor = T.shade; ctx.shadowBlur = c.w * 0.06; ctx.shadowOffsetY = -c.w * 0.012;
    rr(ctx, c.x, c.y, c.w, c.h, r); ctx.fillStyle = '#111'; ctx.fill();
    ctx.restore();
    ctx.save();
    rr(ctx, c.x, c.y, c.w, c.h, r); ctx.clip();
    if (img) ctx.drawImage(img, c.x, c.y, c.w, c.h);
    else {
      ctx.fillStyle = T.panel; ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.font = `700 ${c.w * 0.075}px ${FONT}`; ctx.fillStyle = T.text;
      ctx.fillText(fit(ctx, c.tile.name, c.w * 0.86), c.x + c.w * 0.07, c.y + c.h * 0.085);
    }
    if (c.tile.foil) {
      // A rainbow sheen, like holding a foil to the light.
      const g = ctx.createLinearGradient(c.x, c.y, c.x + c.w, c.y + c.h);
      ['#ff5f6d', '#ffc371', '#fff59d', '#7ee8c4', '#6aa8ff', '#c38bff', '#ff5f6d'].forEach((col, j, a) => g.addColorStop(j / (a.length - 1), col));
      ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = 0.55;
      ctx.fillStyle = g; ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
    ctx.restore();
    ctx.lineWidth = Math.max(1, c.w * 0.006); ctx.strokeStyle = 'rgba(0,0,0,.6)';
    rr(ctx, c.x, c.y, c.w, c.h, r); ctx.stroke();

    // Copies: a pill over the mana cost in the name bar, the part of the card a stack always shows.
    if (c.badge && c.tile.q > 0) {
      const bh = c.h * 0.072, text = `${c.tile.q}`;
      ctx.font = `800 ${bh * 0.72}px ${MONO}`;
      const tw = ctx.measureText(text).width, bw = Math.max(bh * 1.25, tw + bh * 0.8);
      const bx = c.x + c.w - bw - c.w * 0.035, by = c.y + c.h * 0.032;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = bh * 0.3;
      rr(ctx, bx, by, bw, bh, bh / 2); ctx.fillStyle = T.accent; ctx.fill();
      ctx.restore();
      ctx.lineWidth = bh * 0.08; ctx.strokeStyle = 'rgba(0,0,0,.55)'; rr(ctx, bx, by, bw, bh, bh / 2); ctx.stroke();
      ctx.fillStyle = T.onAccent; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + bw / 2, by + bh / 2 + bh * 0.04);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      if (c.tile.foil) {
        ctx.font = `800 ${bh * 0.5}px ${MONO}`;
        const fw = ctx.measureText('FOIL').width + bh * 0.6, fx = bx - fw - bh * 0.2;
        rr(ctx, fx, by + bh * 0.12, fw, bh * 0.76, bh * 0.38); ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('FOIL', fx + fw / 2, by + bh / 2 + bh * 0.03);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      }
    }
  });

  // Footer: the75 wordmark and where to find the deck.
  const fy = L.footer.y, fh = L.footer.h;
  ctx.fillStyle = T.line; ctx.fillRect(pad, fy, W - pad * 2, Math.max(1, u * 0.06));
  const fs = tall ? 2.6 * u : 1.3 * u, base = fy + fh * 0.62;
  ctx.font = `800 ${fs}px ${MONO}`;
  let x = pad;
  for (const [t, col, w] of [['[', T.accent, 800], ['the', T.text, 500], ['75', T.text, 800], [']', T.accent, 800]] as const) {
    ctx.font = `${w} ${fs}px ${MONO}`; ctx.fillStyle = col; ctx.fillText(t, x, base); x += ctx.measureText(t).width - fs * 0.04;
  }
  ctx.font = `500 ${fs * 0.72}px ${MONO}`; ctx.fillStyle = T.muted; ctx.textAlign = 'right';
  ctx.fillText(deck.url, W - pad, base);
  if (!tall) { ctx.textAlign = 'center'; ctx.fillText('60 main · 15 side · 0 excuses', W / 2, base); }
  ctx.textAlign = 'left';
  return L;
}

/** True if the canvas can be exported (no image drawn on it without CORS). */
export function readable(canvas: HTMLCanvasElement) {
  try { canvas.getContext('2d')!.getImageData(0, 0, 1, 1); return true; } catch { return false; }
}

export const imageFileName = (name: string) => `${name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'deck'}-the75.png`;
