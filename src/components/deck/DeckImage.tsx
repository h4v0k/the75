// "Image" on a deck page: a shareable PNG of the deck with every card in its chosen printing.
import { useEffect, useRef, useState } from 'react';
import { Icon, Modal, Segmented, Spinner, useDebounced } from '../ui';
import { pref, setPref, toast } from '../../state';
import { imageFileName, imageLoader, readable, renderDeck, SIZES, type ImgDeck, type ImgLayout, type ImgOptions, type ImgSize, type ImgTheme } from '../../lib/deckimage';
import type { GroupMode } from '../../lib/cards';
import type { Line } from '../../lib/types';
import { t } from '../../lib/i18n';

const on = (k: string, d: boolean) => pref('img:' + k, d ? '1' : '0') === '1';

export function DeckImageModal({ lines, deck, onClose }: { lines: Line[]; deck: ImgDeck; onClose: () => void }) {
  const [layout, setLayout] = useState<ImgLayout>(pref('img:layout', 'stacks') as ImgLayout);
  const [size, setSize] = useState<ImgSize>(pref('img:size', 'wide') as ImgSize);
  const [theme, setTheme] = useState<ImgTheme>(pref('img:theme', 'dark') as ImgTheme);
  const [group, setGroup] = useState<GroupMode>(pref('img:group', 'type') as GroupMode);
  const [side, setSide] = useState(on('side', true));
  const [price, setPrice] = useState(on('price', false));
  const [curve, setCurve] = useState(on('curve', true));
  const [headline, setHeadline] = useState('');
  const head = useDebounced(headline, 350);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(true);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const loaders = useRef({ direct: imageLoader(false), proxy: imageLoader(true), useProxy: false });
  const hasSide = lines.some(l => l.b === 'side');

  useEffect(() => {
    setPref('img:layout', layout); setPref('img:size', size); setPref('img:theme', theme); setPref('img:group', group);
    setPref('img:side', side ? '1' : '0'); setPref('img:price', price ? '1' : '0'); setPref('img:curve', curve ? '1' : '0');
  }, [layout, size, theme, group, side, price, curve]);

  useEffect(() => {
    let dead = false;
    const opt: ImgOptions = { layout, size, theme, group, side, price, curve, headline: head };
    (async () => {
      setBusy(true);
      try {
        const c = canvas.current || (canvas.current = document.createElement('canvas'));
        const L = loaders.current;
        await renderDeck(c, lines, deck, opt, L.useProxy ? L.proxy : L.direct);
        // An image the browser won't let us read back (no CORS) blocks export: redraw with our own copies.
        if (!readable(c)) { L.useProxy = true; await renderDeck(c, lines, deck, opt, L.proxy); }
        if (dead) return;
        const b = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'));
        if (dead || !b) return;
        setBlob(b);
        setUrl(u => { if (u) URL.revokeObjectURL(u); return URL.createObjectURL(b); });
      } catch (e) { console.error(e); if (!dead) toast(t('Couldn’t draw the image. Try again.'), 'bad'); }
      finally { if (!dead) setBusy(false); }
    })();
    return () => { dead = true; };
  }, [lines, deck, layout, size, theme, group, side, price, curve, head]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const file = () => blob && new File([blob], imageFileName(deck.name), { type: 'image/png' });
  const download = () => {
    if (!url) return;
    const a = document.createElement('a'); a.href = url; a.download = imageFileName(deck.name); a.click();
  };
  const canCopy = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;
  const copy = async () => {
    if (!blob) return;
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast(t('Image copied'), 'ok'); }
    catch { toast(t('Couldn’t copy. Use Download instead.'), 'bad'); }
  };
  const f0 = typeof File !== 'undefined' ? new File([], 'x.png', { type: 'image/png' }) : null;
  const canShare = !!f0 && !!navigator.canShare?.({ files: [f0] });
  const share = async () => {
    const f = file(); if (!f) return;
    try { await navigator.share({ files: [f], title: deck.name }); } catch (e: any) { if (e?.name !== 'AbortError') toast(t('Couldn’t share. Use Download instead.'), 'bad'); }
  };

  return (
    <Modal title={t('Deck image')} onClose={onClose} wide="xl" footer={<>
      {canShare && <button className="btn" disabled={!blob || busy} onClick={share}><Icon name="share" />{t('Share')}</button>}
      {canCopy && <button className="btn" disabled={!blob || busy} onClick={copy}><Icon name="copy" />{t('Copy image')}</button>}
      <button className="btn primary" disabled={!url || busy} onClick={download}><Icon name="download" />{t('Download PNG')}</button>
    </>}>
      <div className="img-layout">
        <div className="img-form">
          <div className="field"><span>{t('Layout')}</span>
            <Segmented label={t('Layout')} value={layout} onChange={setLayout} options={[{ value: 'stacks', label: t('Stacks'), title: t('Cards fanned in columns, like a playmat') }, { value: 'grid', label: t('Grid'), title: t('Every card fully visible') }]} /></div>
          <div className="field"><span>{t('Size')}</span>
            <Segmented label={t('Size')} value={size} onChange={setSize} options={(Object.keys(SIZES) as ImgSize[]).map(k => ({ value: k, label: SIZES[k].label, title: SIZES[k].hint }))} />
            <small className="muted">{SIZES[size].hint}</small></div>
          <div className="field"><span>{t('Theme')}</span>
            <Segmented label={t('Theme')} value={theme} onChange={setTheme} options={[{ value: 'dark', label: t('Dark') }, { value: 'light', label: t('Light') }]} /></div>
          <label className="field"><span>{t('Group main deck by')}</span>
            <select value={group} onChange={e => setGroup(e.target.value as GroupMode)}>
              <option value="type">{t('Card type')}</option><option value="color">{t('Color')}</option><option value="mv">{t('Mana value')}</option>
            </select></label>
          <label className="field"><span>{t('Headline (optional)')}</span>
            <input value={headline} maxLength={70} onChange={e => setHeadline(e.target.value)} placeholder={t('e.g. 1st · MTGO Pioneer Challenge · 7-2')} /></label>
          {hasSide && <label className="check-row"><input type="checkbox" checked={side} onChange={e => setSide(e.target.checked)} /> {t('Sideboard')}</label>}
          <label className="check-row"><input type="checkbox" checked={curve} onChange={e => setCurve(e.target.checked)} /> {t('Mana curve')}</label>
          <label className="check-row"><input type="checkbox" checked={price} onChange={e => setPrice(e.target.checked)} /> {t('Price')}</label>
        </div>
        <div className={`img-preview ${size}`} aria-busy={busy}>
          {url && <img src={url} alt={t('{name}: deck image preview', { name: deck.name })} />}
          {busy && <div className="img-busy"><Spinner label={url ? t('Updating…') : t('Drawing your deck…')} /></div>}
        </div>
      </div>
    </Modal>
  );
}
