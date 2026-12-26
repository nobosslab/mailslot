// Serves site/dist at http://localhost:8056/mailslot/ (PORT=... for another port), on this computer only.
// On localhost the page offers "Send with my wallet". Needs Node and nothing else: node site/serve.mjs
// (npm run site builds site/dist first).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const port = Number(process.env.PORT ?? 8056);
// The normal server still runs on Node alone. Only --receive loads the gas signer.
const once = process.argv[2] === '--receive' ? (await import('../script/local-receiver.mjs')).start(port) : null;
const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
const handler = async (req, res) => {
  if (once && req.headers.host !== '127.0.0.1:' + port) return res.writeHead(403).end();
  if (once && req.url === '/mailslot/receiver') return once.handle(req, res);
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
  let path; try { path = new URL(req.url, 'http://x').pathname; } catch { res.writeHead(400).end(); return; } // "//" is no address
  if (!path.startsWith('/mailslot/')) { res.writeHead(302, { location: '/mailslot/' }).end(); return; }
  let rel = '..'; try { rel = normalize(decodeURIComponent(path.slice('/mailslot/'.length)) || 'index.html'); } catch { /* broken %-code: 400 below */ }
  if (rel.startsWith('..') || rel.includes('\0')) { res.writeHead(400).end(); return; }
  try {
    let body = await readFile(join(dist, rel));
    if (once && rel === 'index.html') body = Buffer.from(body.toString('utf8').replace('connect-src ', "connect-src 'self' "));
    const head = { 'content-type': type[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'accept-ranges': 'bytes' };
    const [, a, b] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '') ?? []; // Safari plays a video only from a server that answers in parts
    if (a === undefined || Number(a) >= body.length || (b && Number(b) < Number(a))) { res.writeHead(200, head).end(body); return; }
    const end = Math.min(b ? Number(b) : Infinity, body.length - 1);
    res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${end}/${body.length}` }).end(body.subarray(Number(a), end + 1));
  } catch { res.writeHead(404).end('not found'); }
};
// Both loopback addresses, never the network: browsers try either for "localhost".
let up = 0;
for (const host of (once ? ['127.0.0.1'] : ['127.0.0.1', '::1'])) {
  createServer(handler).listen(port, host, () => { if (!up++) console.log(once ? once.url : `Mailslot page: http://localhost:${port}/mailslot/  (Ctrl-C to stop)`); })
    .on('error', (e) => { if (host === '127.0.0.1') { console.error(`Cannot listen on port ${port}: ${e.message}`); process.exit(1); } });
}
