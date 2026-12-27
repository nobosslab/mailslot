// Same loopback boundary for the clone and the download. Never load a signer in normal use.
import { createServer } from 'node:http';
import { extname } from 'node:path';

const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };

export function handler({ port, read, once }) {
  const local = (once ? ['127.0.0.1'] : ['127.0.0.1', 'localhost', '[::1]']).map(h => h + ':' + port);
  return async (req, res) => {
    if (!local.includes(req.headers.host)) return res.writeHead(403).end();
    if (once && req.url === '/mailslot/receiver') return once.handle(req, res);
    if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
    let path;
    try { path = new URL(req.url, 'http://x').pathname; } catch { return res.writeHead(400).end(); }
    if (!path.startsWith('/mailslot/')) return res.writeHead(302, { location: '/mailslot/' }).end();
    let name;
    try { name = decodeURIComponent(path.slice('/mailslot/'.length)) || 'index.html'; }
    catch { return res.writeHead(400).end(); }
    // dist is flat. Never read a path supplied by a browser.
    if (!/^[\w-][\w.-]*$/.test(name)) return res.writeHead(400).end();
    try {
      let body = await read(name);
      if (once && name === 'index.html') body = Buffer.from(body.toString('utf8').replace('connect-src ', "connect-src 'self' "));
      const head = { 'content-type': type[extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-store',
        'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' };
      const [, a, b] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '') ?? []; // Safari requests parts of the clip
      if (a === undefined || Number(a) >= body.length || (b && Number(b) < Number(a))) return res.writeHead(200, head).end(body);
      const end = Math.min(b ? Number(b) : Infinity, body.length - 1);
      res.writeHead(206, { ...head, 'content-range': 'bytes ' + a + '-' + end + '/' + body.length }).end(body.subarray(Number(a), end + 1));
    } catch { res.writeHead(404).end('not found'); }
  };
}

// A browser may choose either loopback address for localhost. Only tolerate a missing IPv6 stack.
export function bindLocalhost(server, port, ready, fail) {
  server.once('error', e => {
    if (['EAFNOSUPPORT','EADDRNOTAVAIL'].includes(e.code)) ready();
    else fail(e);
  }).listen(port,'::1',ready);
}

export function serve(read, start, home = '') {
  const port = Number(process.env.PORT ?? 8056);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Choose a valid PORT.');
  const automatic = process.argv[2] === '--receive';
  if (process.argv.length > (automatic ? 3 : 2)) throw Error('Use no options for your wallet, or --receive for the automatic receiver.');
  // Bind before starting the automatic receiver. A busy port must not create a gas wallet.
  const server = createServer();
  function failed(e) {
    console.error('Cannot listen on port ' + port + '. Check the running page before starting another. ' + e.message);
    process.exitCode = 1;
  }
  server.on('error',failed);
  server.listen(port, '127.0.0.1', async () => {
    try {
      const once = automatic ? await start(port) : null;
      const respond = handler({ read, port, once });
      server.on('request', respond);
      if (once) console.log(once.url);
      else bindLocalhost(createServer(respond), port,
        () => console.log('Mailslot page: http://localhost:' + port + '/mailslot/' + home + '  (Ctrl-C to stop)'),
        e => { server.close(); failed(e); });
    } catch (e) {
      server.close();
      console.error('Receiver did not start. ' + e.message);
      process.exitCode = 1;
    }
  });
}
