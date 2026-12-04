// the75 Desktop's main window. Card data comes from the75.gg: its version is read first, then the app loads.
import { createRoot } from 'react-dom/client';

const SITE = 'https://the75.gg';
const root = createRoot(document.getElementById('root')!);

async function boot() {
  window.__T75_ORIGIN__ = SITE;
  try {
    const r = await fetch(`${SITE}/data/manifest.json`, { cache: 'no-store' });
    if (r.ok) window.__T75_DATA__ = (await r.json()).v;
  } catch { /* offline: the card data loads when the75 can be reached */ }
  const [{ App }, tracker] = await Promise.all([import('./app/App'), import('./lib/tracker')]);
  root.render(<App />);
  tracker.start().catch(e => console.error(e));
}
boot().catch(e => { document.getElementById('root')!.textContent = 'the75 couldn’t start: ' + (e as Error).message; });
