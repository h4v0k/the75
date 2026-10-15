import { createRoot } from 'react-dom/client';
import { App } from './App';
import { loadDb } from './lib/data';

// Start downloading the card database right away; nearly every page needs it.
loadDb().catch(() => {});
createRoot(document.getElementById('root')!).render(<App />);
