import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadDb } from './lib/data';

// The web fonts load after first paint instead of blocking it (a <link> in index.html held up every page, including the
// pre-rendered text search engines time); text shows in the fallback font until they arrive (display=swap).
const fonts = document.createElement('link');
fonts.rel = 'stylesheet';
fonts.href = 'https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700;800&display=swap';
document.head.appendChild(fonts);

// Start downloading the card database right away; nearly every page needs it.
loadDb().catch(() => {});
createRoot(document.getElementById('root')!).render(<App />);
