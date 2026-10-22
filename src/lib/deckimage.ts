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
  curve: number[]; mainCount: number; sideCount: number; cmdrCount: number; price: number; colors: string;
};

const CARD_RATIO = 680 / 488;
const PEEK = 0.12;    // how much of a card shows above the next one in a stack: its name bar
const SIDE_PER_COL = 10; // on wide images a typical sideboard stays one column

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
  // cEDH: the commander leads the picture.
  const cmdr = lines.filter(l => l.b === 'cmdr');
  const out: Section[] = cmdr.length ? [{ label: cmdr.length > 1 ? 'Commanders' : 'Commander', count: sum(cmdr, l => l.q), tiles: tilesOf(cmdr), side: false }] : [];
  out.push(...groupLines(main, opt.group === 'none' || opt.group === 'rarity' ? 'type' : opt.group, 'mv')
    .map(g => ({ label: g.name === 'Creature' ? 'Creatures' : g.name === 'Land' ? 'Lands' : pluralType(g.name), count: sum(g.lines, l => l.q), tiles: tilesOf(g.lines), side: false })));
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

/** Spacing for each size, in px. Kept tight so the cards get the room. */
function metrics(size: ImgSize) {
  const S = SIZES[size], u = S.w / 100, tall = size !== 'wide';
  return tall
    ? { u, tall, pad: 2.6 * u, gap: 1.0 * u, headerH: 24 * u, footerH: 4.8 * u, labelH: 3.4 * u }
    : { u, tall, pad: 1.8 * u, gap: 0.7 * u, headerH: 8.4 * u, footerH: 2.8 * u, labelH: 1.8 * u };
}

export function layoutDeck(lines: Line[], opt: ImgOptions): Layout {
  const S = SIZES[opt.size];
  const W = S.w, u = W / 100;
  const tall = opt.size !== 'wide';
  const M = metrics(opt.size);
  const { pad, gap, headerH, footerH, labelH } = M;
  const secs = sections(lines, opt);
  const innerW = W - pad * 2;
  const contentTop = headerH + pad * 0.6;

  // Columns of cards (stacks) or rows of tiles (grid) for a given number of columns across.
  type Built = { items: Placed[]; height: number; cw: number };
  const build = (k: number, perCol: number): Built => {
    const items: Placed[] = [];
    if (opt.layout === 'stacks') {
      // Masonry: k lanes across; each section (split into stacks of at most perCol) drops into the
      // shortest lane, so short sections tuck under others instead of leaving holes. The sideboard
      // gets its own lane(s) on the right, behind a divider.
      // Each section is a block of side-by-side stacks (one per perCol cards).
      type Block = { sec: Section; stacks: Tile[][] };
      const mainB: Block[] = [], sideB: Block[] = [];
      for (const s of secs) (s.side ? sideB : mainB).push({ sec: s, stacks: splitEven(s.tiles, s.side && !tall ? Math.max(perCol, SIDE_PER_COL) : perCol) });
      const widest = Math.max(1, ...mainB.map(b => b.stacks.length));
      const sideLanes = sideB.length ? Math.min(sideB[0].stacks.length, Math.max(1, k - widest)) : 0;
      const mainLanes = Math.max(widest, Math.min(k - sideLanes, sum(mainB, b => b.stacks.length) || 1));
      const lanes = mainLanes + sideLanes;
      const cw = (innerW - gap * (lanes - 1) - (sideLanes ? gap : 0)) / lanes, ch = cw * CARD_RATIO, peek = ch * PEEK;
      const laneX = (i: number) => pad + i * (cw + gap) + (sideLanes && i >= mainLanes ? gap : 0);
      const laneH: number[] = Array(lanes).fill(0);
      // Drop a block where its lanes are lowest, so short sections tuck under others instead of leaving holes.
      const place = (b: Block, from: number, to: number) => {
        let m = Math.min(b.stacks.length, to - from);
        const stacks = m < b.stacks.length ? splitEven(b.sec.tiles, Math.ceil(b.sec.tiles.length / m)) : b.stacks;
        m = stacks.length;
        let bestI = from, bestTop = Infinity;
        for (let i = from; i + m <= to; i++) {
          const top = Math.max(...laneH.slice(i, i + m));
          if (top < bestTop - 0.5) { bestTop = top; bestI = i; }
        }
        let y = contentTop + bestTop + (bestTop ? gap * 1.1 : 0);
        items.push({ k: 'label', x: laneX(bestI), y, w: m * (cw + gap) - gap, text: b.sec.label, count: b.sec.count, side: b.sec.side });
        y += labelH;
        stacks.forEach((tiles, j) => {
          const x = laneX(bestI + j);
          tiles.forEach((t, i) => items.push({ k: 'card', x, y: y + i * peek, w: cw, h: ch, tile: t, badge: true }));
          laneH[bestI + j] = y + (tiles.length - 1) * peek + ch - contentTop;
        });
      };
      for (const b of mainB) place(b, 0, mainLanes);
      for (const b of sideB) place(b, mainLanes, lanes);
      const height = Math.max(...laneH);
      if (sideLanes) items.push({ k: 'divider', x: laneX(mainLanes) - gap, y: contentTop, h: height });
      return { items, height, cw };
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

  const fixed = contentTop + pad * 0.6 + footerH;
  const targetH = W * S.ratio;
  const avail = targetH - fixed;
  const maxCw = tall ? 30 * u : 18 * u; // never let a handful of cards blow up to poster size
  const nTiles = Math.max(1, sum(secs, s => s.tiles.length));
  const tries: [number, number][] = [];
  if (opt.layout === 'stacks') { for (let per = 4; per <= 14; per++) for (let k = 1; k <= nTiles; k++) tries.push([k, per]); }
  else for (let k = 1; k <= nTiles; k++) tries.push([k, 0]);
  let best: Built | null = null, bestScore = Infinity;
  for (const [k, per] of tries) {
    const b = fill(build(k, per));
    if (b.cw > maxCw) continue;
    const H = b.height + fixed;
    // Exact sizes: must fit; prefer the biggest cards. Wide: biggest cards that stay landscape-ish.
    const score = S.exact ? (H <= targetH + 0.5 ? -b.cw : 1e6 + H) : (H / W <= 0.74 ? -b.cw : 1e6 + H / W);
    if (score < bestScore) { bestScore = score; best = b; }
  }
  let b = best || fill(build(nTiles, 14));
  const H = S.exact ? targetH : Math.round(b.height + fixed);
  if (S.exact) {
    // Center the cards in the space between header and footer.
    const dy = (avail - b.height) / 2;
    if (dy > 0.5) b = { ...b, items: b.items.map(it => ({ ...it, y: it.y + dy })) };
  }

  // Grow (or shrink) the cards to use the whole content area: as wide as the canvas and, on exact sizes,
  // as tall as the space between header and footer.
  function fill(b: Built): Built {
    let minX = Infinity, maxX = -Infinity;
    for (const it of b.items) if (it.k !== 'divider') { minX = Math.min(minX, it.x); maxX = Math.max(maxX, it.x + it.w); }
    if (!isFinite(minX) || b.height <= 0) return b;
    const wScale = innerW / (maxX - minX);
    const s = Math.min(wScale, S.exact ? avail / b.height : wScale);
    if (Math.abs(s - 1) < 0.002) return b;
    const ox = pad + (innerW - (maxX - minX) * s) / 2;
    return { height: b.height * s, cw: b.cw * s, items: b.items.map(it => scaleItem(it, s, minX, contentTop, ox)) };
  }

  const main = lines.filter(l => l.b === 'main');
  const curve = [0, 0, 0, 0, 0, 0, 0];
  for (const l of main) if (l.card && mainType(l.card.t) !== 'Land') curve[Math.min(6, Math.max(0, Math.round(l.card.v)))] += l.q;
  const colors = 'WUBRG'.split('').filter(c => main.some(l => l.card && mainType(l.card.t) !== 'Land' && l.card.c.includes(c))).join('');
  return {
    W, H: Math.round(H), u, cw: b.cw, ch: b.cw * CARD_RATIO,
    header: { h: headerH }, footer: { y: Math.round(H) - footerH, h: footerH },
    items: b.items, curve, colors,
    mainCount: sum(main, l => l.q), sideCount: sum(lines.filter(l => l.b === 'side'), l => l.q), cmdrCount: sum(lines.filter(l => l.b === 'cmdr'), l => l.q),
    price: sum(lines.filter(l => l.b !== 'maybe'), l => (linePrice(l) || 0) * l.q),
  };
}

function scaleItem(it: Placed, s: number, x0: number, top: number, ox: number): Placed {
  const x = ox + (it.x - x0) * s, y = top + (it.y - top) * s;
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

  const pad = metrics(opt.size).pad;
  const statsW = tall ? 0 : 30 * u;
  const titleMax = W - pad * 2 - statsW;
  ctx.textBaseline = 'alphabetic';
  // Kicker: the headline if given ("1st · Pioneer Challenge"), else the format.
  const kicker = (opt.headline.trim() || FORMAT_LABEL[deck.format]).toUpperCase();
  const kSize = tall ? 2.4 * u : 1.1 * u, tSize = tall ? 6.2 * u : 3.2 * u, sSize = tall ? 2.5 * u : 1.15 * u;
  const titleY = tall ? 12.6 * u : hh * 0.6;
  ctx.font = `800 ${kSize}px ${MONO}`; ctx.fillStyle = T.accent;
  ctx.fillText(fit(ctx, kicker, titleMax), pad, titleY - tSize * 1.02);
  ctx.font = `800 ${tSize}px ${FONT}`; ctx.fillStyle = T.text;
  ctx.fillText(fit(ctx, deck.name || 'Untitled deck', titleMax), pad, titleY);
  const sub = [deck.designer && `by ${deck.designer}`, opt.headline.trim() && FORMAT_LABEL[deck.format], L.cmdrCount ? `${L.mainCount + L.cmdrCount} cards` : `${L.mainCount} main`, L.sideCount ? `${L.sideCount} side` : '', opt.price && L.price ? `$${L.price.toFixed(2)}` : ''].filter(Boolean).join('  ·  ');
  ctx.font = `500 ${sSize}px ${FONT}`; ctx.fillStyle = T.muted;
  ctx.fillText(fit(ctx, sub, tall && opt.curve ? titleMax - 36 * u : titleMax), pad, titleY + sSize * 1.75);

  // Color pips + mana curve, top right (wide) or under the title (tall).
  const pr = tall ? 1.5 * u : 0.75 * u;
  let px = tall ? pad + pr : W - pad - statsW + pr, py = tall ? hh - 3.2 * u : hh * 0.26;
  for (const c of L.colors.split('')) {
    ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fillStyle = PIP[c]; ctx.fill();
    ctx.lineWidth = u * 0.12; ctx.strokeStyle = opt.theme === 'dark' ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.45)'; ctx.stroke();
    px += pr * 2.5;
  }
  if (opt.curve && L.curve.some(n => n)) {
    const cwid = tall ? 34 * u : 22 * u, chgt = tall ? 7 * u : 4.2 * u;
    const cx = W - pad - cwid, cy = tall ? hh - chgt - 1.2 * u : hh * 0.36;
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
      // Labels scale with the cards, within readable limits.
      const size = Math.max(tall ? 1.8 * u : 0.9 * u, Math.min(tall ? 2.6 * u : 1.3 * u, L.cw * 0.085));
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

    // Copies: in stacks, a pill over the mana cost in the name bar (the part a stack always shows);
    // in the grid, a bigger pill at the bottom center of the card.
    if (c.badge && c.tile.q > 0) {
      const grid = opt.layout === 'grid';
      const bh = c.h * (grid ? 0.105 : 0.072), text = `${c.tile.q}`;
      ctx.font = `800 ${bh * 0.72}px ${MONO}`;
      const tw = ctx.measureText(text).width, bw = Math.max(bh * (grid ? 1.5 : 1.25), tw + bh * 0.8);
      const bx = grid ? c.x + (c.w - bw) / 2 : c.x + c.w - bw - c.w * 0.035;
      const by = grid ? c.y + c.h - bh - c.h * 0.035 : c.y + c.h * 0.032;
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
  const fs = tall ? 2.3 * u : 1.15 * u, base = fy + fh * 0.66;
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
