// Local preview: serves dist/ like Cloudflare static assets and sends /api/* to the Worker with an in-memory database.
// Run: node --experimental-sqlite tests/serve.mjs  (then open http://localhost:8787)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { d1 } from './d1-shim.mjs';
import worker from '../worker/index.js';

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
async function asset(req) {
  const p = decodeURIComponent(new URL(req.url).pathname);
  let file = path.join('dist', p);
  try { if (p.endsWith('/')) throw 0; return new Response(await readFile(file), { headers: { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' } }); }
  catch { return new Response(await readFile('dist/index.html'), { headers: { 'Content-Type': 'text/html' } }); }
}
const env = { DB: d1(), ASSETS: { fetch: asset } };
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = new Request(`https://localhost:8787${req.url}`, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k !== 'host').map(([k, v]) => [k, k === 'origin' ? String(v).replace('http://', 'https://') : String(v)])), body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const out = await worker.fetch(r, env, { waitUntil: p => p });
  const headers = {}; out.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
  const cookies = out.headers.getSetCookie?.() || [];
  if (cookies.length) headers['set-cookie'] = cookies.map(c => c.replace('; Secure', ''));
  res.writeHead(out.status, headers);
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(8787, () => console.log('http://localhost:8787'));
