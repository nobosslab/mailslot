// Serves site/dist at http://localhost:8056/mailslot/ (PORT=... for another port), on this computer only.
// On localhost the page offers "Send with my wallet". Run: npm run site (builds first).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const dist = new URL('./dist/', import.meta.url).pathname;
const port = Number(process.env.PORT ?? 8056);
const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const handler = async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (!path.startsWith('/mailslot/')) { res.writeHead(302, { location: '/mailslot/' }).end(); return; }
  let rel = '..'; try { rel = normalize(decodeURIComponent(path.slice('/mailslot/'.length)) || 'index.html'); } catch { /* broken %-code: 400 below */ }
  if (rel.startsWith('..') || rel.includes('\0')) { res.writeHead(400).end(); return; }
  try {
    const body = await readFile(join(dist, rel));
    res.writeHead(200, { 'content-type': type[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
};
// Both loopback addresses, never the network: browsers try either for "localhost".
let up = 0;
for (const host of ['127.0.0.1', '::1']) {
  createServer(handler).listen(port, host, () => { if (!up++) console.log(`Mailslot page: http://localhost:${port}/mailslot/  (Ctrl-C to stop)`); })
    .on('error', (e) => { if (host === '127.0.0.1') { console.error(`Cannot listen on port ${port}: ${e.message}`); process.exit(1); } });
}
