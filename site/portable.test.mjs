// No packages or network. The optional smoke test runs the built download in a clean directory.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');

test('a shop can get a local page without git, npm or a build', () => {
  const page = read('index.html');
  assert.ok(/<a [^>]*href="mailslot.mjs"[^>]*download/.test(page), 'no standalone download on first page');
  assert.ok(page.includes('node mailslot.mjs --receive'));
  assert.ok(page.includes('mailslot.sha256.txt'));
  assert.ok(read('build.sh').includes('portable.mjs'));
});

test('one file contains only the release assets, including licences', async () => {
  const { pack, unpack, pages } = await import('./package.mjs');
  const requested = [];
  const packed = pack(name => { requested.push(name); return Buffer.from('public:' + name); });
  assert.deepEqual(requested, pages);
  assert.ok(pages.includes('licenses.txt'));
  for (const name of ['index.html','shop.html','proof.html','checks.html','setup.html']) assert.ok(pages.includes(name), name);
  assert.ok(pages.includes('app.js'));
  const get = unpack(packed);
  for (const name of pages) assert.equal(get(name).toString(), 'public:' + name);
  assert.throws(()=>pack(name=>Buffer.from(name==='app.js'?'':'example')),/empty|missing/i);
  const {gzipSync}=await import('node:zlib');
  const partial=gzipSync(JSON.stringify({'index.html':'YQ==','app.js':'YQ=='})).toString('hex');
  assert.throws(()=>unpack(partial),/empty|missing/i);
  for (const name of ['../gas.key', 'forward.json', 'app.js.map', 'constructor', '__proto__'])
    assert.throws(() => get(name));
});

test('only the private local page can speak to the receiver', async () => {
  const { handler } = await import('./loopback.mjs');
  const port = 8056;
  const read = name => Buffer.from(name === 'index.html' ? 'connect-src https://example.test' : 'movie');
  const once = { handle: (req, res) => res.writeHead(204).end() };
  async function request(url, watch = null, host = '127.0.0.1:8056', method = 'GET', range = '') {
    const res = {
      writeHead(status, headers) { Object.assign(this, { status, headers }); return this; },
      end(body) { this.body = body?.toString(); },
    };
    await handler({ read, port, once: watch })({ method, url, headers: { host, range } }, res);
    return res;
  }
  assert.equal((await request('/mailslot/')).body, 'connect-src https://example.test');
  assert.equal((await request('/mailslot/', once)).body, "connect-src 'self' https://example.test");
  assert.equal((await request('/mailslot/', once, 'localhost:8056')).status, 403);
  assert.equal((await request('/mailslot/', null, 'shop.example:8056')).status, 403);
  assert.equal((await request('/mailslot/receiver', null, undefined, 'POST')).status, 405);
  assert.equal((await request('/mailslot/receiver', once, undefined, 'POST')).status, 204);
  assert.equal((await request('/mailslot/..%2fother')).status, 400);
  const clip = await request('/mailslot/clip.mp4', null, undefined, 'GET', 'bytes=1-3');
  assert.equal(clip.status, 206);
  assert.equal(clip.body, 'ovi');
  assert.equal(clip.headers['x-frame-options'], 'DENY');
});

test('a busy second loopback address must not print a misleading localhost link',async()=>{
  const { bindLocalhost } = await import('./loopback.mjs');
  for (const code of ['EADDRINUSE','EACCES','EAFNOSUPPORT','EADDRNOTAVAIL',null]) {
    let callback;
    const calls=[];
    const server={
      once(event,fn){assert.equal(event,'error'); callback=fn; return this;},
      listen(port,host,ready){assert.equal(port,8056);assert.equal(host,'::1'); if(code)callback({code});else ready();}
    };
    bindLocalhost(server,8056,()=>calls.push('ready'),e=>calls.push(e.code));
    assert.deepEqual(calls, ['EADDRINUSE','EACCES'].includes(code)?[code]:['ready']);
  }
});

if (process.env.MAILSLOT_BUILT === '1') test('the built download works alone with no packages or gas wallet', { timeout: 20000 }, async () => {
  const { createHash } = await import('node:crypto');
  const { execFileSync, spawn } = await import('node:child_process');
  const { mkdtempSync, copyFileSync, readdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { once } = await import('node:events');
  const { createServer } = await import('node:net');
  const { pages } = await import('./package.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'single-file-'));
  const name = 'mailslot.mjs';
  const file = new URL('dist/' + name, import.meta.url);
  copyFileSync(file, join(cwd, name));
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal(read('dist/mailslot.sha256.txt').trim(), digest + '  ' + name);
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const config = { cwd, env: { HOME: cwd, PATH: process.env.PATH, PORT: String(port) } };
  assert.match(execFileSync(process.execPath, [name, '--check'], config).toString(), /No gas wallet opened/);
  const proc = spawn(process.execPath, [name], config);
  try {
    let output = '';
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(Error('Local page did not start')), 8000);
      proc.on('exit', () => { clearTimeout(t); reject(Error('Launcher closed')); });
      proc.stderr.on('data', data => process.stderr.write(data));
      proc.stdout.on('data', d => {
        output += d.toString();
        if (output.includes('http://localhost:' + port + '/mailslot/shop.html')) { clearTimeout(t); resolve(); }
      });
    });
    const base = 'http://127.0.0.1:' + port + '/mailslot/';
    for (const asset of pages) {
      const r = await fetch(base + asset);
      assert.equal(r.status, 200);
      assert.deepEqual(Buffer.from(await r.arrayBuffer()), readFileSync(new URL('dist/' + asset, import.meta.url)));
    }
    assert.equal((await fetch(base + 'receiver', { method:'POST' })).status, 405);
    assert.deepEqual(readdirSync(cwd), [name]);
  } finally { proc.kill(); }
});
