// IndexNow: tells Bing (and the other engines that share IndexNow) about new pages the moment they're published,
// instead of waiting for the next crawl. Google doesn't use IndexNow; it reads the sitemaps.
// The key is public by design: IndexNow checks that https://the75.gg/<key>.txt (public/) holds it.
import { SITE } from './seo.js';

export const INDEXNOW_KEY = '074e4be68ff220359b4531782dbbf913';

/** Sends up to 10,000 site paths (English and Japanese versions are both listed). Returns IndexNow's HTTP status. */
export async function pingIndexNow(paths, fetchFn = fetch) {
  const urls = [...new Set(paths.flatMap(p => [p, p === '/' ? '/ja' : '/ja' + p]))].slice(0, 10000).map(p => SITE + p);
  if (!urls.length) return null;
  const res = await fetchFn('https://api.indexnow.org/indexnow', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ host: new URL(SITE).host, key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: urls }),
  });
  return res.status;
}
