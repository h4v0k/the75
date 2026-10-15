// "Send to the75": a bookmark that runs on the person's own MTGGoldfish My Decks page, collects every deck
// listed there (signed in, so private decks too), downloads each list from MTGGoldfish itself and hands
// them to the75's import page in the tab it opens. MTGGoldfish has no public profiles, so this is the only
// way to bring a whole account over at once.
//
// The two tabs talk with postMessage, each checking the other's origin: the import page only accepts
// decklists from mtggoldfish.com, and the bookmark only sends to the75's own origin.

export const GOLDFISH_ORIGIN = /^https:\/\/(www\.)?mtggoldfish\.com$/;
export const MSG_READY = 't75-ready';
export const MSG_DECKS = 't75-goldfish';

/** The code that runs on mtggoldfish.com. Kept dependency-free and small: it becomes a javascript: bookmark. */
function collect(T: string) {
  if (!/(^|\.)mtggoldfish\.com$/.test(location.hostname)) { alert('Open your MTGGoldfish “My Decks” page (mtggoldfish.com/decks) while signed in, then use this bookmark again.'); return; }
  const w = window.open(T + '/import?from=goldfish', 't75import');
  const seen = new Map<string, string>();
  const grab = (doc: Document) => {
    for (const a of Array.from(doc.querySelectorAll('a[href*="/deck/"]'))) {
      const m = (a.getAttribute('href') || '').match(/^(?:https?:\/\/(?:www\.)?mtggoldfish\.com)?\/deck\/(\d{1,12})(?:[/?#]|$)/);
      if (!m) continue;
      const name = (a.textContent || '').replace(/\s+/g, ' ').trim();
      if (!seen.get(m[1])) seen.set(m[1], name);
    }
  };
  let decks: { id: string; name: string; text: string }[] | null = null;
  const send = () => { if (w && decks) w.postMessage({ type: 't75-goldfish', decks }, T); };
  addEventListener('message', e => { if (e.origin === T && e.data === 't75-ready') send(); });
  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;background:#e8673c;color:#fff;font:600 16px/1.4 system-ui,sans-serif;padding:12px 14px;border-radius:10px;box-shadow:0 4px 20px rgba(0,0,0,.4)';
  const say = (s: string) => { bar.textContent = 'the75: ' + s; };
  document.body.appendChild(bar);
  (async () => {
    say('Finding your decks…');
    grab(document);
    // Later pages of the deck list, on this same page only.
    const pages = new Set<string>();
    for (const a of Array.from(document.querySelectorAll('a[href*="page="]'))) {
      const u = new URL((a as HTMLAnchorElement).href, location.href);
      if (u.origin === location.origin && u.pathname === location.pathname) pages.add(u.href);
    }
    for (const p of Array.from(pages).slice(0, 30)) {
      try { grab(new DOMParser().parseFromString(await (await fetch(p, { credentials: 'include' })).text(), 'text/html')); } catch {}
    }
    const ids = Array.from(seen.keys()).slice(0, 300), got: { id: string; name: string; text: string }[] = [];
    for (let i = 0; i < ids.length; i++) {
      say(`Copying deck ${i + 1} of ${ids.length}…`);
      try {
        const r = await fetch('/deck/download/' + ids[i], { credentials: 'include' });
        const text = r.ok ? await r.text() : '';
        if (/^\s*\d/m.test(text) && !/<html|<!doctype/i.test(text.slice(0, 300))) got.push({ id: ids[i], name: (seen.get(ids[i]) || '').slice(0, 80), text: text.slice(0, 60000) });
      } catch {}
      await new Promise(r => setTimeout(r, 150)); // gentle on MTGGoldfish
    }
    decks = got;
    send();
    say(got.length ? `Sent ${got.length} deck${got.length === 1 ? '' : 's'}. Switch to the the75 tab to review and import them.` : 'No decks found here. Open mtggoldfish.com/decks while signed in and try again.');
    setTimeout(() => bar.remove(), 15000);
  })();
}

/** The bookmark's address for this site. */
export const bookmarklet = (origin: string) => `javascript:(${collect.toString()})(${JSON.stringify(origin)});void 0`;

export type GoldfishDeck = { id: string; name: string; text: string };
/** Checks a message from the bookmark: only decklists from mtggoldfish.com, in the expected shape. */
export function readGoldfishMessage(e: { origin: string; data: unknown }): GoldfishDeck[] | null {
  if (!GOLDFISH_ORIGIN.test(e.origin)) return null;
  const d = e.data as { type?: unknown; decks?: unknown };
  if (!d || d.type !== MSG_DECKS || !Array.isArray(d.decks)) return null;
  return d.decks.slice(0, 300).flatMap((x: any) => (x && /^\d{1,12}$/.test(String(x.id)) && typeof x.text === 'string')
    ? [{ id: String(x.id), name: typeof x.name === 'string' ? x.name.slice(0, 80) : '', text: x.text.slice(0, 60000) }] : []);
}
