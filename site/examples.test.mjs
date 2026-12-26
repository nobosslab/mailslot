// Run after site/build.sh with Playwright and Chromium. No network or wallet.
// A practice transaction must never put one of our addresses in a user's form.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const fields = ['ua', 'backup', 'pay-to', 'pay-refund', 'pay-amount'];
const state = (pg) => pg.evaluate(ids => Object.fromEntries(ids.map(id => [id, document.getElementById(id).value])), fields);
const errors = [];
try {
  for (const host of ['localhost', 'mailslot.test']) {
    const pg = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const origin = 'http://' + host;
    const calls = [];
    pg.on('pageerror', e => errors.push(e.message));
    await pg.route('**/*', async r => {
      const url = new URL(r.request().url());
      if (url.origin === origin && ['/', '/app.js', '/style.css'].includes(url.pathname)) {
        const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        return r.fulfill({ contentType: { 'index.html': 'text/html', 'app.js': 'text/javascript', 'style.css': 'text/css' }[name], body: await readFile(new URL('./dist/' + name, import.meta.url)) });
      }
      const json = (obj) => r.fulfill({ json: obj, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
      if (r.request().method() === 'OPTIONS') return json({});
      if (url.hostname === 'bsc-rpc.publicnode.com') {
        const call = r.request().postDataJSON();
        const result = call.params[0]?.to?.toLowerCase() === '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7' ? '0x' + '0'.repeat(24) + '228Ad8306884C4fE019DcAb68827F283B8909672' : '0x' + '0'.repeat(64);
        return json({ jsonrpc: '2.0', id: call.id, result });
      }
      if (url.pathname === '/v0/quote') {
        const q = r.request().postDataJSON(); calls.push(q);
        if (!q.dry) return r.fulfill({ status: 503, body: '' });
        return json({ timestamp: new Date().toISOString(), quoteRequest: q, quote: { amountIn: '600000', minAmountIn: '590000', amountOut: q.amount, minAmountOut: q.amount, amountInUsd: '5.10', refundFee: '3000', timeEstimate: 120 } });
      }
      return r.abort();
    });
    await pg.goto(origin);
    await pg.waitForFunction(() => document.getElementById('backup-msg').textContent);
    for (const filled of [false, true]) {
      if (filled) for (const id of fields) await pg.fill('#' + id, id === 'pay-amount' ? '9' : 'keep-' + id);
      const before = await state(pg);
      await pg.click('#try-ours');
      await pg.waitForFunction(() => document.getElementById('try-err').textContent);
      if (JSON.stringify(before) !== JSON.stringify(await state(pg))) errors.push(host + ' slot example changed inputs, prefilled=' + filled);
      await pg.click('#pay-example');
      await pg.waitForFunction(() => !document.getElementById('pay-btn').disabled);
      if (JSON.stringify(before) !== JSON.stringify(await state(pg))) errors.push(host + ' pay example changed inputs, prefilled=' + filled);
      if (await pg.isHidden('#pay-out')) errors.push('No example quote ' + await pg.textContent('#pay-err'));
      if (await pg.$('#pay-send')) errors.push(host + ' offered a real payment on an example');
      if (!await pg.$eval('#pay-out', e => {
        const { top } = e.getBoundingClientRect();
        return top >= -1 && top < innerHeight / 3;
      })) errors.push(host + ' payout example result is out of sight, prefilled=' + filled);
      if (await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth)) errors.push('Overflow at 390px');
    }
    assert.equal(calls.filter(q => q.dry && q.amount === '5000000000000000000').length, 2);
    await pg.close();
  }
} finally { await browser.close(); }
assert.deepEqual(errors, []);
console.log('PASS examples leave all five inputs alone and never offer live payment, public and local, blank and filled');
