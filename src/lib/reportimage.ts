// A shareable 4:5 PNG of a weekly meta report (1080 × 1350, the size Instagram, X and Bluesky show whole): the top
// decks as bars, the biggest riser and the biggest event's winner, and the report's address. Text and shapes only,
// so the canvas never needs images from elsewhere and can always be exported.
import type { MetaReport } from './api';
import { FORMAT_LABEL } from './types';

const W = 1080, H = 1350, PAD = 72;
const C = { bg: '#121318', panel: '#1c1f26', line: '#3a404c', text: '#f2efe8', muted: '#a9a79f', accent: '#3dd6b5', up: '#3dd6b5', down: '#e5674a' };
const PIP: Record<string, string> = { W: '#f8f1d8', U: '#5aa7e6', B: '#3b3438', R: '#e5674a', G: '#3fa368' };
const FONT = 'Archivo, system-ui, sans-serif', MONO = '"JetBrains Mono", ui-monospace, monospace';
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const pts = (x: number) => `${x >= 0 ? '▲ +' : '▼ −'}${Math.abs(x * 100).toFixed(1)}`;
const day = (d: string, year = false) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });

function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

/** Draws the report on `canvas` (resizing it). */
export async function renderReport(canvas: HTMLCanvasElement, r: MetaReport) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  try { await Promise.all([document.fonts.load(`800 40px Archivo`), document.fonts.load(`500 40px Archivo`), document.fonts.load(`800 40px "JetBrains Mono"`)]); } catch {}
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.accent; ctx.fillRect(0, 0, W, 10);
  ctx.textBaseline = 'alphabetic';

  // Wordmark, kicker, dates.
  ctx.font = `800 40px ${MONO}`;
  ctx.fillStyle = C.accent; ctx.fillText('[', PAD, 104);
  let x = PAD + ctx.measureText('[').width;
  ctx.fillStyle = C.text; ctx.fillText('the75', x, 104); x += ctx.measureText('the75').width;
  ctx.fillStyle = C.accent; ctx.fillText(']', x, 104);
  ctx.font = `800 30px ${MONO}`; ctx.fillStyle = C.accent;
  ctx.fillText(`${(FORMAT_LABEL[r.format] || r.format).toUpperCase()} META REPORT`, PAD, 196);
  ctx.font = `800 76px ${FONT}`; ctx.fillStyle = C.text;
  ctx.fillText(`${day(r.from)} – ${day(r.to, true)}`, PAD, 278);
  ctx.font = `500 30px ${FONT}`; ctx.fillStyle = C.muted;
  ctx.fillText(`${r.decks.toLocaleString('en-US')} decks · ${r.events_count.toLocaleString('en-US')} events · MTGO and paper`, PAD, 330);

  // Top decks as bars.
  const rows = r.top.slice(0, 8);
  const max = Math.max(0.0001, ...rows.map(a => a.share));
  const top = 392, rowH = 82, nameW = 560, barX = PAD, barW = W - PAD * 2;
  rows.forEach((a, i) => {
    const y = top + i * rowH;
    ctx.fillStyle = C.panel; ctx.fillRect(barX, y, barW, rowH - 14);
    ctx.fillStyle = 'rgba(61,214,181,.22)'; ctx.fillRect(barX, y, Math.max(8, (a.share / max) * barW), rowH - 14);
    ctx.font = `800 28px ${MONO}`; ctx.fillStyle = C.muted; ctx.fillText(String(i + 1), barX + 22, y + 46);
    let px = barX + 70;
    for (const c of (a.colors || '').split('').filter(c => PIP[c])) {
      ctx.beginPath(); ctx.arc(px + 9, y + 35, 9, 0, Math.PI * 2); ctx.fillStyle = PIP[c]; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.5; ctx.stroke();
      px += 22;
    }
    ctx.font = `700 32px ${FONT}`; ctx.fillStyle = C.text;
    ctx.fillText(fit(ctx, a.name, nameW - (px - barX - 70)), px + 10, y + 46);
    ctx.font = `800 30px ${MONO}`; ctx.fillStyle = C.text; ctx.textAlign = 'right';
    ctx.fillText(pct(a.share), barX + barW - 170, y + 46);
    ctx.font = `800 24px ${MONO}`; ctx.fillStyle = a.delta >= 0 ? C.up : C.down;
    ctx.fillText(pts(a.delta), barX + barW - 20, y + 45);
    ctx.textAlign = 'left';
  });

  // Riser and biggest winner.
  const by = top + rows.length * rowH + 30;
  const boxW = (W - PAD * 2 - 24) / 2;
  const box = (bx: number, label: string, line1: string, line2: string) => {
    ctx.fillStyle = C.panel; ctx.fillRect(bx, by, boxW, 150);
    ctx.fillStyle = C.accent; ctx.fillRect(bx, by, 6, 150);
    ctx.font = `800 22px ${MONO}`; ctx.fillStyle = C.accent; ctx.fillText(label, bx + 30, by + 44);
    ctx.font = `700 32px ${FONT}`; ctx.fillStyle = C.text; ctx.fillText(fit(ctx, line1, boxW - 50), bx + 30, by + 92);
    ctx.font = `500 26px ${FONT}`; ctx.fillStyle = C.muted; ctx.fillText(fit(ctx, line2, boxW - 50), bx + 30, by + 130);
  };
  const up = r.risers[0];
  if (up) box(PAD, 'BIGGEST RISER', up.name, `${pct(up.share)} (${pts(up.delta).replace('▲ ', '')} pts)`);
  // The second box: a real event (64+ players, the site's "large paper" bar, or an MTGO Challenge and up) when there was
  // one, otherwise the biggest drop, a new archetype or a top-8 spicy card. A small local event is not worth the space.
  const right = PAD + boxW + 24;
  const ev = r.events.find(e => e.winner && ((e.players || 0) >= 64 || (e.source === 'mtgo' && /\b(challenge|showcase|qualifier|rcq|regional|pro tour|open|championship|spotlight)\b/i.test(e.name))));
  const down = r.fallers?.[0], na = r.newArchetypes?.[0], sp = r.spicy?.find(s => s.finish && s.finish <= 8);
  if (ev?.winner) box(right, 'BIGGEST EVENT', `${ev.winner.archName}`, `Won ${ev.name} (${ev.players})`);
  else if (down && down.delta <= -0.02) box(right, 'BIGGEST DROP', down.name, `${pct(down.share)} (${pts(down.delta).replace('▼ ', '')} pts)`);
  else if (na) box(right, 'NEW ARCHETYPE', na.name, `${na.count} decks · best finish ${na.bestFinish}`);
  else if (sp) box(right, 'SPICY TECH', sp.card, `${sp.archName} · top ${sp.finish <= 4 ? 4 : 8}`);

  // Footer: where to read the rest.
  ctx.fillStyle = C.line; ctx.fillRect(PAD, H - 118, W - PAD * 2, 2);
  ctx.font = `800 30px ${MONO}`; ctx.fillStyle = C.accent;
  ctx.fillText(`the75.gg/reports/${r.format}`, PAD, H - 62);
  ctx.font = `500 26px ${FONT}`; ctx.fillStyle = C.muted; ctx.textAlign = 'right';
  ctx.fillText('Full report, decklists and more', W - PAD, H - 62);
  ctx.textAlign = 'left';
}

export const reportImageName = (r: MetaReport) => `${r.format}-meta-${r.from}-to-${r.to}-the75.png`;
