// Playwright. All payments, RPCs and 1Click responses are simulated. No live balance, key or transfer.
// Use CHROME=/path/to/chrome and PLAYWRIGHT=/path/to/playwright for nonstandard installations.
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256 } from 'viem';
import { receiver } from '../script/receive.mjs';
import { MAX_GAS } from './invoice.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const home = mkdtempSync(join(tmpdir(),'receiver-web-'));
const root = fileURLToPath(new URL('../',import.meta.url));
const shots = process.env.SHOTS || join(root,'site/shots');
mkdirSync(shots,{ recursive:true });
const ua = readFileSync(join(root,'test/ua.txt'),'utf8').trim();
const publicBase = 'https://mailslot.test/mailslot/';
const backup = '0x' + '1'.repeat(40), gas = '0x' + '2'.repeat(40), deposit = '0x' + '3'.repeat(40);
const slot = '0x81951798595cd39994BA24FE2d7D2C35a548772f';
const raw = '0x1234', hash = keccak256(raw);
const word = s => '0x' + s.slice(2).padStart(64,'0');
const quote = () => ({ amountIn:'10000000000000000000', amountOut:'1234500', minAmountOut:'1209810',
  amountInUsd:'10', amountOutUsd:'9.71', refundFee:'10000000000000000', withdrawFee:'32000' });
let funded = false, writes = 0, record;
const w = receiver({ gas, empty: async () => 1n, gasBalance: async () => MAX_GAS, preview: async () => ({ quote:quote() }),
  prepare: async () => funded ? { hash,raw } : null,
  record: x => { record = x; }, send: async bytes => { assert.equal(bytes,raw); writes++; return hash; },
  check: async () => ({ step:'forwarded', cost:'0.000058', deposit, coin:'USDT', paid:'10', minZatoshi:'1209810' }) });
const errors = [], dry = [], actions = [], external = [];
const next = createServer().listen(0,'127.0.0.1');
await once(next,'listening');
const port = next.address().port;
next.close();
await once(next,'close');
const proc = spawn(process.execPath,['site/serve.mjs','--receive'],{ cwd:root,env:{ HOME:home, PORT:String(port), PATH:process.env.PATH } });
const browser = await chromium.launch({ executablePath:process.env.CHROME || undefined });
let url, auth, output = '';
proc.stderr.on('data',d => process.stderr.write(d));
async function start() {
  const match = () => output.match(/http:\/\/127\.0\.0\.1:\d+\/mailslot\/#once=[0-9a-f]{64}/)?.[0];
  const address = await new Promise((resolve,reject) => {
    const timeout = setTimeout(() => reject(Error('Local receiver did not start')),10000);
    proc.on('exit',() => { clearTimeout(timeout); reject(Error('Local receiver closed')); });
    proc.stdout.on('data',d => { output += d.toString(); if (match()) { clearTimeout(timeout); resolve(match()); } });
  });
  url = new URL(address);
  auth = 'Bearer ' + url.hash.slice(6);
  const a = await fetch(url.origin + '/mailslot/receiver',{ method:'POST', headers:{ 'content-type':'application/json',
    origin:url.origin, authorization:auth },body:JSON.stringify({ action:'state' }) });
  assert.equal((await a.json()).step,'idle');
}
async function tab(local, width, outcome = 'SUCCESS') {
  const pg = await browser.newPage({ viewport:{ width,height:800 }, colorScheme:width < 700 ? 'light' : 'dark' });
  pg.setDefaultTimeout(7500);
  pg.on('pageerror',e => errors.push(e.message));
  await pg.route('**/*',async r => {
    const req = r.request(), u = new URL(req.url());
    const reply = json => r.fulfill({ json, headers:{ 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type' } });
    if (u.origin === url.origin && u.pathname === '/mailslot/receiver') {
      assert.ok(local);
      assert.equal(req.headers().authorization,auth);
      const { action,data } = req.postDataJSON();
      actions.push(action);
      try { return await reply(await w[action](data)); }
      catch (e) { return r.fulfill({ status:409,json:{ error:e.message } }); }
    }
    if (u.origin === url.origin && req.method() === 'GET') return r.continue();
    if (u.origin === new URL(publicBase).origin && req.method() === 'GET') {
      const file = u.pathname.slice(10) || 'index.html';
      if (!/^[\w.-]+$/.test(file)) return r.abort();
      return r.fulfill({ path:join(root,'site/dist',file) });
    }
    if (req.method() === 'OPTIONS') return reply({});
    if (u.hostname === 'bsc-rpc.publicnode.com') {
      const q = req.postDataJSON();
      if (q.method === 'eth_getBalance') return reply({ result:'0x0' });
      if (q.method === 'eth_getCode') return reply({ result:'0x' });
      if (q.method === 'eth_call') {
        const data = q.params[0].data;
        if (data.startsWith('0x70a08231')) return reply({ result:word('0x0') });
        const expected = BigInt('0x' + data.slice(74,138)) === 0n ? '0x528eCc714DFEfa71CcA5CDb79032fbdf5De0D69f' : slot;
        return reply({ result:word(expected) });
      }
    }
    if (u.hostname === '1click.chaindefuser.com') {
      if (u.pathname.endsWith('/status')) return reply({ status:outcome, swapDetails:{} });
      const q = req.postDataJSON();
      assert.equal(q.dry,true);
      dry.push(q);
      assert.equal(q.amount, '8091354000000000000');
      return reply({ quote: { ...quote(), amountIn: q.amount, amountInUsd: '8.09', amountOutUsd: '7.82', amountOut: '1006362', minAmountOut: '986235' } });
    }
    if (u.hostname === 'mailslot.nobosslab.com' && req.method() === 'GET') return reply({ open:false,now:Date.now() });
    external.push(u.origin);
    return r.abort();
  });
  await pg.goto(local ? url.href : publicBase + '#receive');
  return pg;
}
async function picture(pg, name) {
  const fits = await pg.evaluate(() => {
    const section = document.getElementById('receive');
    return [document.documentElement.scrollWidth <= innerWidth, [...section.querySelectorAll('*')].every(e => {
      const r = e.getBoundingClientRect();
      return !e.checkVisibility() || r.width === 0 || (r.left >= -1 && r.right <= innerWidth + 1);
    })];
  });
  await pg.locator('#receive').screenshot({ path:join(shots,name+'.png') });
  assert.deepEqual(fits,[true,true],name);
}
try {
  await start();
  for (const width of [360,1280]) {
    const pg = await tab(false,width);
    assert.match(await pg.innerText('#once-setup'), /Try our example.*No gas or fees/);
    assert.match(await pg.innerText('#once-intro'), /To get paid.*swap fees and BNB gas/);
    await pg.click('#once-sample');
    await pg.waitForSelector('#once-terms');
    assert.match(await pg.innerText('#once-table'), /8\.091354 USDT/);
    assert.match(await pg.innerText('#once-table'), /0\.00986235 ZEC/);
    assert.match(await pg.innerText('#once-table'), /0\.27 USD/);
    assert.ok(await pg.isHidden('#once-preview'));
    assert.equal(await pg.locator('#compare a').getAttribute('href'), '#paid-example');
    assert.ok(await pg.$eval('#once-terms', e => e.getBoundingClientRect().top < 80));
    assert.match(await pg.innerText('#once-table'), /0\.00009 BNB/);
    assert.equal(await pg.isVisible('#once-arm'),false);
    assert.equal(await pg.isVisible('#once-local'),false);
    await pg.click('#once-rehearse');
    assert.match(await pg.innerText('#once-play'),/Example only/);
    assert.equal(await pg.innerText('#once-due'), '8.091354 USDT');
    assert.match(await pg.innerText('#once-play'), /Two transfers/);
    assert.match(await pg.innerText('#once-play'), /earlier payment deadline with time zone/);
    assert.match(await pg.innerText('#once-table'), /Receiver minimum[\s\S]*Only the receiver on your computer enforces this.*lower rate/);
    assert.match(await pg.innerText('#paid-example'), /keeper script/);
    assert.match(await pg.innerText('#paid-example'), /8\.091354190617729032 USDT/);
    assert.match(await pg.innerText('#compare'), /rounded.*six decimal places/);
    assert.match(await pg.innerText('#paid-example'), /exceed that invoice and stop it/);
    assert.match(await pg.innerText('#paid-example'), /simulated funds/);
    assert.equal(await pg.locator('#paid-example a[href="#pay"]').count(), 1);
    await pg.click('#once-help summary');
    await picture(pg,'rehearsal-'+width);
    await pg.fill('#once-amount','1');
    assert.ok(await pg.isHidden('#once-terms'));
    await pg.click('#once-sample');
    assert.match(await pg.innerText('#once-error'),/between 2 and 25/);
    await pg.close();
  }
  assert.equal(dry.length,2);
  assert.deepEqual(actions,[]);
  console.log('PASS public site dry quotes only, both widths, invalid amount and sample');
  const pg = await tab(true,390);
  await pg.waitForSelector('#once-local');
  assert.equal(await pg.inputValue('#once-amount'), '10');
  assert.equal(new URL(pg.url()).hash,'#receive');
  assert.equal(await pg.innerText('#once-gas'),gas);
  assert.equal(await pg.isVisible('#once-sample'),false);
  await pg.fill('#ua',ua);
  await pg.click('#slot-btn');
  await pg.waitForSelector('#slot-out');
  await pg.click('#once-preview');
  assert.match(await pg.innerText('#once-error'), /backup/);
  await pg.fill('#backup',backup);
  await pg.click('#slot-btn');
  await pg.waitForSelector('#slot-out');
  assert.equal(await pg.innerText('#slot-addr'),slot);
  const preview = async () => {
    await pg.click('#once-preview');
    await pg.waitForSelector('#once-confirm');
    assert.equal(await pg.isDisabled('#once-arm'),true);
    await pg.check('#once-agree');
  };
  await preview();
  await pg.selectOption('#once-coin','USDC');
  assert.ok(await pg.isHidden('#once-confirm'));
  await pg.selectOption('#once-coin','USDT');
  await preview();
  await picture(pg,'review-phone');
  await pg.click('#once-arm');
  await pg.waitForSelector('#once-tracking');
  assert.match(await pg.innerText('#once-stage'), /Watching/);
  await pg.click('#once-cancel');
  await pg.waitForSelector('#once-inputs');
  assert.equal(w.state().step,'cancelled');
  await preview();
  await pg.click('#once-arm');
  await pg.waitForSelector('#once-tracking');
  assert.ok(await pg.isHidden('#once-local'));
  assert.ok(await pg.isVisible('#once-copy'));
  assert.equal(await pg.getAttribute('#once-copy','data-copy'),'once-target');
  assert.equal(await pg.innerText('#once-target'),slot);
  await pg.context().grantPermissions(['clipboard-write','clipboard-read'], { origin:url.origin });
  await pg.click('#once-copy');
  await pg.waitForFunction(() => document.getElementById('once-copy').textContent === 'Copied');
  assert.equal(await pg.evaluate(() => navigator.clipboard.readText()),slot);
  console.log('PASS the waiting screen copies only the invoice slot');
  await pg.waitForFunction(() => document.getElementById('once-copy').textContent === 'Copy payment address');
  await picture(pg,'waiting-phone');
  await pg.close();
  console.log('PASS local preview, backup required, opt-in invalidation, arm, cancel and arm again');
  await w.tick(); assert.equal(writes,0);
  funded = true;
  await w.tick(); await w.tick();
  assert.equal(writes,1);
  assert.deepEqual(record,{hash,slot});
  for (const [status,text] of [['SUCCESS',/shielded note/],['REFUNDED',/refund in your slot/],['FAILED',/contact 1Click/]]) {
    const next = await tab(true,status === 'SUCCESS' ? 1280 : 360,status);
    await next.waitForSelector('#once-status');
    await next.waitForFunction(() => document.getElementById('once-delivery').textContent.length > 0);
    assert.match(await next.innerText('#once-delivery'),text);
    assert.equal(await next.isVisible('#once-copy'),false);
    assert.equal(await next.isVisible('#once-local'),false);
    assert.equal(await next.isVisible('#once-cancel'),false);
    assert.equal(await next.isVisible('#once-arm'),false);
    assert.equal(await next.getAttribute('#once-tx a','href'),'https://bscscan.com/tx/'+hash);
    const links = await next.locator('#once-delivery a').evaluateAll(all => all.map(a => a.href));
    const at = status === 'REFUNDED' ? slot : await next.getAttribute('#once-status','data-deposit');
    assert.deepEqual(links, status === 'SUCCESS' ? [] : ['https://bscscan.com/address/'+at,
      'https://github.com/nobosslab/mailslot/blob/main/docs/receiver.md#where-the-payment-is']);
    await picture(next,'delivery-'+status);
    await next.close();
  }
  assert.equal(writes,1);
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  console.log('PASS closed browser, simulated payment and gas, reopen for success, refund and failure');
} finally {
  proc.kill();
  await browser.close();
  rmSync(home,{ recursive:true, force:true });
}
