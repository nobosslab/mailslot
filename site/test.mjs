// Serve site/dist on a random localhost port. Use all five pages in headless Chromium.
// index.html has the invoice preview, the slot, the dry quote and NoirWallet buttons. checks.html has the earlier receipts and clip.
// Exercise the buttons (missing, and with a stand-in provider in the shape of NoirWallet’s), “Check forwarding quote” and “Pay someone”
// public mode (served as http://mailslot.test, mapped to 127.0.0.1) and in local mode with a stand-in wallet that records
// what it is asked and answers with a fake hash. proof.html: the live statuses and the source line. Last, site/serve.mjs, as a
// stranger starts it.
// "Pay someone" asks 1Click for one real quote per run (nobody pays it, it expires), to see that the page accepts 1Click's real
// signature. In all other cases a dry:false request is caught, asked as dry:true, given a made-up t1 address and signed with
// a key made here, which the page is handed in place of 1Click's. Screenshots go to site/shots/. Sends no transaction.
// PLAYWRIGHT=/path/to/node_modules/playwright [CHROME=/path/to/chrome] node site/test.mjs [U1_ADDRESS BACKUP EXPECTED_SLOT]
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeFunctionData, decodeFunctionResult, decodeFunctionData, parseAbi, keccak256, getAddress, toHex, parseEther, toFunctionSelector } from 'viem';

// Default: our v2 slot. The one-wallet example slot is OURS.
const [ua = 'u1hlexptzsy8fuc73hhr9ynn059gyjjcjfyd72wqpjk5vnkmpnr6r95e4uuem4d7kvf8f0xvh09csq2cpmrmq5j746ky7qzdj4hsa6sm99', backup = '0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3347', expected = '0x891D16318857511FD17EB89D64b08864154cEc72'] = process.argv.slice(2);
const OURS = { ua: 'u17qjvajj92xxqpysr5z0prngalesetqe9mw8yc8zgphsxc3fulmemqqtndw337cuwdckuke8gtpwj6pz8lsrjymmywjvwtwvlguwkm2f850k5r77xjlm74vegmmv6mdasqgdmvcv0jx93u7mc4sngy04787z067f86h99sqhhyc4z7ztf', backup: '0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6', slot: '0x228Ad8306884C4fE019DcAb68827F283B8909672' };
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const shots = fileURLToPath(new URL('./shots/', import.meta.url));
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
// The December 24 transfer, forward, shielded deposit and separate payout.
const TRAIL = ['https://bscscan.com/tx/0x39a51f0f75c7c34394863943edf68175376d64b912eba21829b973c2c449030c', 'https://bscscan.com/tx/0x5985eb152d94837ade3ade3ffc61e2f6352349755156e0e273eb007b7d10e134', 'https://cipherscan.app/tx/c6abd2c027b999b4078ab194f0b55cc8f5c9818d231c5c511212848a762558f9', 'https://bscscan.com/tx/0xd445b43701a8970abc5e7aba6b0d4910e9c159e2329fc7151d1564328cebaeca'];
const RUN_IT = 'git clone https://github.com/nobosslab/mailslot && node mailslot/site/serve.mjs';
// The public key NoirWallet gave in the mainnet rescue test (script/rescue-e2e.mjs, Dec 23) and its BNB address.
const NOIR_KEY = '040905f42755f9d3cffd202a51110057770beb94f07f67f983f5d4e0a6d9785ce13e23a38e9ab23a6feb63ff7a759feeb6e5d55e72d11b5ad91eaf0cf6b1158c59';
const NOIR_BACKUP = '0x0Ad6AE9A09d52dCc7ce161cd1eeFceab70f1D23B';
if (getAddress(`0x${keccak256(`0x${NOIR_KEY.slice(2)}`).slice(-40)}`) !== NOIR_BACKUP) throw new Error('NOIR_KEY and NOIR_BACKUP disagree');
const FACTORY = '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7';
const slotAbi = [{ type: 'function', name: 'slotOf', stateMutability: 'view', inputs: [{ name: 'z', type: 'string' }, { name: 'b', type: 'address' }], outputs: [{ name: '', type: 'address' }] }];
async function slotOf(z, b) {
  const data = encodeFunctionData({ abi: slotAbi, functionName: 'slotOf', args: [z, b] });
  const r = await fetch('https://bsc-rpc.publicnode.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: FACTORY, data }, 'latest'] }) });
  return decodeFunctionResult({ abi: slotAbi, functionName: 'slotOf', data: (await r.json()).result });
}

// Served under a sub-path, like the real site, to prove the relative paths.
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace(/^\/mailslot\//, '/');
  try {
    const body = await readFile(join(dist, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'content-type': type[extname(path) || '.html'] }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/mailslot/`; // as `node mailslot.mjs` prints it. 127.0.0.1 is for the private receiver
await mkdir(shots, { recursive: true });

const part = (n) => !process.env.PART || Number(process.env.PART) === n; // PART=1 to 4: a quarter of it, about half a minute each
const results = [];
const ok = (name, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`); };
// mailslot.test is a public-looking host name for the same server: the page must behave as on the web.
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME || undefined, args: ['--host-resolver-rules=MAP mailslot.test 127.0.0.1'] });
const publicUrl = url.replace('localhost', 'mailslot.test');
// Our server for real payments (live/server.mjs) is always a stand-in here: a test must never start one.
const LIVE = 'https://mailslot.nobosslab.com/run'; const TX = (c) => `0x${c.repeat(64)}`; const T0 = Date.now() - 200e3;
const lastRun = { n: 3, at: T0, pay: { hash: TX('a'), at: T0 + 3e3 }, forwards: [{ hash: TX('b'), deposit: '0xEFA90d20f95B607658f6890104e4f3F19CaeB537', at: T0 + 9e3, own: true, sent: true }], end: { status: 'SUCCESS', at: T0 + 100e3, zcash: 'c'.repeat(64), zec: '0.00215', usd: 1.72 } };
const door = { says: () => ({ open: true, last: lastRun }), posts: [] };
const newPage = browser.newPage.bind(browser);
browser.newPage = async (o) => {
  const page = await newPage(o);
  await page.route(`${LIVE}**`, async (route) => {
    const q = route.request(); if (q.method() === 'POST') door.posts.push(q.postDataJSON());
    const v = door.says(q); return v ? route.fulfill({ status: v.code ?? 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }, contentType: 'application/json', body: JSON.stringify({ now: Date.now(), amount: '2', payer: '0xf7154aD25Bb47B2140c7d0d28AB9a62599a60335', ...v }) }) : route.abort();
  });
  return page;
};
try {
  if (part(1)) {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: width < 500 ? 2 : 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const outside = new Set(); const asked = new Set();
    page.on('request', (r) => { asked.add(r.url()); const h = new URL(r.url()).host; if (!h.startsWith('localhost')) outside.add(h); });
    await page.goto(url, { waitUntil: 'networkidle' });

    // The inbound receipt has three steps. The payout has a separate receipt.
    const payoutLinks = await page.$$eval('.payout a.tx', links => links.map(a=>a.href));
    await page.goto(url + 'checks.html', { waitUntil: 'networkidle' });
    const links = [...await page.$$eval('#paid-example .trail a.tx', as=>as.map(x=>x.href)),...payoutLinks];
    ok(`${width}px recorded transfers link to the right transactions`, links.join(' ') === TRAIL.join(' ') && (await page.$$('.trail li')).length + payoutLinks.length === TRAIL.length, links.map((l) => l.slice(-6)).join(' '));
    const clip = await page.$eval('#clip', (f) => { const v = f.querySelector('video'); const b = v.getBoundingClientRect(); return { top: b.top, w: Math.round(b.width), h: Math.round(b.height), preload: v.preload, controls: v.controls, inline: v.playsInline, auto: v.autoplay, src: v.src, poster: v.poster, text: f.innerText.replace(/\s+/g, ' ') }; });
    ok(`${width}px clip: below the receipts, with controls, loads nothing by itself, wide enough to read`, clip.top > 0 && clip.controls && clip.preload === 'none' && clip.inline && !clip.auto && clip.w >= 300 && Math.abs(clip.h / clip.w - 4 / 3) < 0.02 && ![...asked].some((u) => /\.mp4/.test(u)) && asked.has(clip.poster), `${clip.w}x${clip.h}px, starts at ${Math.round(clip.top)}px`);
    ok(`${width}px clip: says whose wallet, when, and what was cut out`, /On Dec 23 we used one NoirWallet/.test(clip.text) && /waiting is cut out: 12 minutes in the slot/.test(clip.text), clip.text);
    await page.goto(url, { waitUntil: 'networkidle' });
    const bottom = await page.evaluate(() => document.getElementById('once-sample').getBoundingClientRect().bottom);
    ok(`${width}px first screen: free invoice preview is in view at once`, bottom > 0 && bottom <= (width < 500 ? 660 : 720), `ends at ${Math.round(bottom)}px`);
    await page.screenshot({ path: `${shots}${width}-first.png` });

    // Refusals
    await page.fill('#ua', 't1Zz8t3uQ4dJ1zJgmT6G1VvH6Sx6s5b8b4C');
    await page.click('#slot-btn');
    ok(`${width}px refuses a t-address`, /transparent/.test(await page.textContent('#ua-msg')));
    await page.fill('#ua', ua.slice(0, -1) + (ua.endsWith('q') ? 'p' : 'q'));
    await page.click('#slot-btn');
    ok(`${width}px refuses a typo`, /checksum/.test(await page.textContent('#ua-msg')));
    await page.fill('#backup', '');
    ok(`${width}px warns about an empty backup`, /never leave/.test(await page.textContent('#backup-msg')));
    ok(`${width}px but not in the colour of a fault before a slot is computed`, (await page.getAttribute('#backup-msg', 'class')) === 'msg');
    ok(`${width}px says where to get a u1 address`, /Zodl/.test(await page.textContent('#slot-form')) && !!(await page.$('#slot-form a[href="https://zodl.com"]')));

    // The real slot
    await page.fill('#ua', ua);
    await page.fill('#backup', backup);
    await page.click('#slot-btn');
    await page.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 });
    const slot = (await page.textContent('#slot-addr')).trim();
    ok(`${width}px slot address`, slot === expected, slot);
    await page.waitForFunction(() => document.querySelectorAll('#slot-bal tr').length === 3, null, { timeout: 15000 });
    ok(`${width}px slot balances`, true, (await page.textContent('#slot-bal')).replace(/\s+/g, ' '));

    // Dry quote
    await page.fill('#amount', '10');
    await page.click('#quote-btn');
    await page.waitForFunction(() => !document.getElementById('quote-out').hidden || document.getElementById('quote-err').textContent, null, { timeout: 20000 });
    const q = (await page.textContent('#quote-kv'))?.replace(/\s+/g, ' ') ?? '';
    ok(`${width}px dry quote`, /ZEC/.test(q) && /seconds/.test(q), q.slice(0, 200) || await page.textContent('#quote-err'));

    // NoirWallet button without the extension: a short note with a link, nothing else happens
    await page.click('#noir-btn');
    await page.waitForFunction(() => document.getElementById('noir-msg').textContent, null, { timeout: 5000 });
    const noirHref = await page.getAttribute('#noir-msg a', 'href').catch(() => null);
    ok(`${width}px NoirWallet missing: note with link`, /not installed/.test(await page.textContent('#noir-msg')) && noirHref === 'https://zknoir.com', await page.textContent('#noir-msg'));
    const backupBefore = await page.inputValue('#backup');
    await page.click('#noir-backup-btn');
    await page.waitForFunction(() => document.getElementById('noir-backup-msg').textContent, null, { timeout: 5000 });
    const bHref = await page.getAttribute('#noir-backup-msg a', 'href').catch(() => null);
    ok(`${width}px NoirWallet missing, backup button: note with link, backup unchanged`, /not installed/.test(await page.textContent('#noir-backup-msg')) && bHref === 'https://zknoir.com' && (await page.inputValue('#backup')) === backupBefore, await page.textContent('#noir-backup-msg'));

    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 0) console.log('too wide:', await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 5).map((e) => `${e.tagName}.${e.className} ${e.textContent.slice(0, 40)}`).join(' | ')));
    ok(`${width}px no sideways scroll`, wide <= 0, `${wide}px`);
    ok(`${width}px no script errors`, errors.length === 0, errors.join(' | '));
    const allowed = new Set(['bsc-rpc.publicnode.com', '1click.chaindefuser.com', 'mailslot.nobosslab.com']);
    ok(`${width}px talks only to BNB node, 1Click and our server`, [...outside].every((h) => allowed.has(h)), [...outside].join(', '));

    await page.screenshot({ path: `${shots}${width}-full.png`, fullPage: true });
    await page.locator('#quote').screenshot({ path: `${shots}${width}-quote.png` });
    await page.close();

    // Second page: every attempt with its live status, the refusal list, the source line as Sourcify answers it
    const pr = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: width < 500 ? 2 : 1 });
    const prErrs = []; const prHosts = new Set(); let sourcify = null;
    pr.on('pageerror', (e) => prErrs.push(e.message));
    pr.on('console', (m) => { if (m.type() === 'error' && !(m.location().url.startsWith('https://sourcify.dev/') && /404/.test(m.text()))) prErrs.push(m.text()); }); // Sourcify says "unknown contract" with a 404
    pr.on('request', (r) => { const h = new URL(r.url()).host; if (!h.startsWith('localhost')) prHosts.add(h); });
    pr.on('response', async (r) => { if (r.url().startsWith('https://sourcify.dev/')) sourcify = await r.json().catch(() => null); });
    await pr.goto(url, { waitUntil: 'domcontentloaded' });
    await pr.click('a[href="proof.html"]'); await pr.waitForURL('**/mailslot/proof.html');
    await pr.waitForFunction(() => [...document.querySelectorAll('.status')].every((b) => !b.textContent.includes('loading')), null, { timeout: 20000 });
    const statuses = await pr.$$eval('.status', (bs) => Object.fromEntries(bs.map((b) => [b.dataset.deposit, b.textContent.replace(/\s+/g, ' ').trim()])));
    const seven = statuses['0x41DD065997C467152737F308458B977Ca0769A93'];
    const six = statuses['0x5D9f7eFcD5cdad353782673E4B36b9af280e9881'];
    const back = statuses['t1cwu14wR8uidPRrBjPgi1dj5ueETX5gXWh'];
    const attempt = (id) => pr.textContent('#' + id + ' + .card');
    const boughtReport = await attempt('attempt-8');
    const eight = statuses['0x7Ef5e9807a268B6C1a7f680750B4D7c047d936fA'];
    ok(width+'px purchase from a second shop, separate public amounts and seller statement',
      /SUCCESS/.test(eight) && eight.includes('030e5dab') && eight.includes('0.00204465 ZEC') &&
      ['15:00:12', '15:00:29', '15:01:51', '99 seconds after payment', '0.00204465 ZEC', '204,465 zats',
        '211,465 zats', '$1.69 before setup', 'wallet credit remains unverified', 'earned no revenue'].every(t=>boughtReport.includes(t)) &&
      await pr.getAttribute('#attempt-8 + .card a[href="index.html#report"]', 'href')==='index.html#report');
    const automatic = await attempt('attempt-7');
    ok(width+'px automatic invoice, payment through wallet credit',
      /SUCCESS/.test(seven) && /16d2b958/.test(seven) && /0\.00573447 ZEC/.test(seven) &&
      /111 seconds/.test(automatic) && /23:47:12/.test(automatic) && /23:47:27/.test(automatic) &&
      /23:49:03/.test(automatic) && /7,000 zats/.test(automatic) && /\$4\.74/.test(automatic));
    const [shop, old, payout] = await Promise.all(['attempt-6', 'attempt-4', 'way-back'].map(attempt));
    ok(`${width}px proof: December 28 shop invoice and the earlier 86-second leg keep separate block times`,
      /SUCCESS/.test(six) && /ebe7a6a7/.test(six) && /0\.00219116 ZEC/.test(six)
      && /108-second/.test(shop) && /00:01:56/.test(shop) && /00:02:18/.test(shop)
      && /00:03:44/.test(shop) && /01:30:10/.test(old) && !/00:03:44/.test(old));
    ok(`${width}px proof: separate December 24 payout with both block times`,
      /SUCCESS/.test(back) && /d445b437/.test(back) && /23:02:22/.test(payout)
      && /23:04:37/.test(payout) && /135 seconds/.test(payout) && /5 USDT/.test(payout));
    const five = statuses['0xEFA90d20f95B607658f6890104e4f3F19CaeB537'];
    ok(`${width}px proof: live status, attempt 5 (the rounding test)`, /SUCCESS/.test(five) && /c6abd2c0/.test(five) && /Deposited: 8\.09135/.test(five) && (await pr.$$('.status')).length >= 5, five.slice(0, 120));
    ok(`${width}px proof: live status, attempt 4 (NoirWallet)`, /SUCCESS/.test(statuses['0x049107DEfAD350904EC1809Ec2a9bE204Fffa7eE']) && /83d17c00/.test(statuses['0x049107DEfAD350904EC1809Ec2a9bE204Fffa7eE']), statuses['0x049107DEfAD350904EC1809Ec2a9bE204Fffa7eE'].slice(0, 120));
    ok(`${width}px proof: live status, attempt 3 (v2)`, /SUCCESS/.test(statuses['0x45b7aA4D1c38FA1592C246e6C75173aC7513ee89']) && /124bae4e/.test(statuses['0x45b7aA4D1c38FA1592C246e6C75173aC7513ee89']), statuses['0x45b7aA4D1c38FA1592C246e6C75173aC7513ee89'].slice(0, 120));
    ok(`${width}px proof: live status, attempt 1`, /REFUNDED/.test(statuses['0xE5B5055d4ac468EE67d79569ad24A606361E5812']) && /Refund to the slot/.test(statuses['0xE5B5055d4ac468EE67d79569ad24A606361E5812']), statuses['0xE5B5055d4ac468EE67d79569ad24A606361E5812'].slice(0, 120));
    ok(`${width}px proof: live status, attempt 2`, /SUCCESS/.test(statuses['0x9334394a7018F24A3686f23641DC166A1a1c69ba']) && /3706a756/.test(statuses['0x9334394a7018F24A3686f23641DC166A1a1c69ba']), statuses['0x9334394a7018F24A3686f23641DC166A1a1c69ba'].slice(0, 120));
    await pr.waitForFunction(() => !document.getElementById('our-bal').textContent.includes('loading') && !document.getElementById('source-state').textContent.includes('asking'), null, { timeout: 15000 });
    ok(`${width}px proof: our slot balances`, /USDT/.test(await pr.textContent('#our-bal')), await pr.textContent('#our-bal'));
    const src = await pr.textContent('#source-state');
    ok(`${width}px proof: the source line says what Sourcify says`, sourcify && (sourcify.match ? /^Source code verified on Sourcify/ : /^Source code not verified on Sourcify yet/).test(src), `match ${sourcify?.match}: ${src.slice(0, 60)}`);
    ok(`${width}px proof: the refusal list and the review are here`, (await pr.$$('#refuses li')).length === 11 && !!(await pr.$('#review')) && !(await pr.$('#slot-form')));
    const said = (await pr.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
    ok(width+'px proof: payer swap, coins forwarded live, backup, interruption and gas limits', /8.1 USDC swap from Solana paid/.test(said) && /All real forwards used USDT/.test(said) && /Backup and forwarder addresses are public/.test(said) && /interrupted forwarding for 12 minutes/.test(said) && /86 seconds after forward/.test(said) && /Solidity’s transfer and send/.test(said));
    ok(`${width}px proof: every step of the earlier payment is in the list of attempts`, await pr.evaluate((hs) => hs.every((h) => document.querySelector(`main a[href="${h}"]`)), TRAIL) && !!(await pr.$('#attempt-4')) && !!(await pr.$('#attempt-5')));
    const prWide = await pr.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`${width}px proof: no sideways scroll, no script errors, only BNB node, 1Click and Sourcify`, prWide <= 0 && prErrs.length === 0 && [...prHosts].every((h) => [...allowed, 'sourcify.dev'].includes(h)), `${prWide}px ${prErrs.join(' | ')} ${[...prHosts].join(', ')}`);
    await pr.screenshot({ path: `${shots}${width}-proof.png`, fullPage: true });
    await pr.close();
  }

  // NoirWallet button against a stand-in provider shaped like the extension's (window.noirwallet.zcash.request).
  // The first account has a transparent + Sapling address (a ZIP 316 test vector), the second our Orchard one:
  // the page must take the Orchard one and must ask for nothing but zcash_requestAccounts.
  const sapling = 'u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf';
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(([orchard, sap, key]) => {
    window.__asked = [];
    window.__mode = 'ok';
    const zcash = { on() { return zcash; }, removeListener() { return zcash; }, async request({ method, params }) {
      window.__asked.push(params === undefined ? method : `${method} ${JSON.stringify(params)}`);
      if (window.__mode === 'reject') throw Object.assign(new Error('User rejected the request'), { code: 4001 });
      if (method === 'zcash_getPublicKey') return { pubkey: window.__mode === 'badkey' ? `03${key.slice(2, 66)}` : key, address: 't1WRARsX8LJ3kDYwEmk4QSpfBAhD2wtk7Ub', signingMode: params?.[0]?.signingMode ?? 'current' };
      if (method !== 'zcash_requestAccounts') throw new Error(`stand-in does not know ${method}`);
      return { transparent: 't1StandInOnlyNotARealAddress', shielded: sap, accounts: [
        { id: 'a', label: 'Main', walletId: 'w', accountId: '0', addresses: { transparent: 't1StandIn', shielded: sap } },
        { id: 'b', label: 'Fresh', walletId: 'w', accountId: '1', addresses: { transparent: 't1StandIn2', shielded: orchard } }] };
    } };
    Object.defineProperty(window, 'noirwallet', { value: Object.freeze({ isNoirWallet: true, version: 'stand-in', zcash }) });
  }, [ua, sapling, NOIR_KEY]);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.fill('#backup', backup);
  await page.click('#noir-btn');
  await page.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 });
  const noirMsg = await page.textContent('#noir-msg');
  ok('NoirWallet stand-in: takes the Orchard address', (await page.inputValue('#ua')) === ua && /"Fresh"/.test(noirMsg) && /Orchard/.test(noirMsg), noirMsg);
  await page.waitForFunction((e) => document.getElementById('slot-addr').textContent.trim() === e, expected, { timeout: 15000 }).catch(() => {});
  ok('NoirWallet stand-in: slot computed', (await page.textContent('#slot-addr')).trim() === expected, await page.textContent('#slot-addr'));
  await page.evaluate(() => { window.__mode = 'reject'; });
  await page.click('#noir-btn');
  await page.waitForFunction(() => /declined/.test(document.getElementById('noir-msg').textContent), null, { timeout: 5000 }).catch(() => {});
  ok('NoirWallet stand-in: a declined connection is reported', /declined/.test(await page.textContent('#noir-msg')), await page.textContent('#noir-msg'));
  const asked = await page.evaluate(() => window.__asked);
  ok('NoirWallet stand-in: asks only zcash_requestAccounts, no errors', asked.length === 2 && asked.every((m) => m === 'zcash_requestAccounts') && errors.length === 0, `${asked.join(', ')} ${errors.join(' | ')}`);

  // "Use my NoirWallet key as backup": connect, public key (mode current), backup = keccak of the key, slot recomputed.
  await page.evaluate(() => { window.__mode = 'ok'; window.__asked = []; });
  await page.fill('#backup', '');
  await page.click('#noir-backup-btn');
  await page.waitForFunction(() => document.getElementById('noir-backup-msg').textContent, null, { timeout: 5000 }).catch(() => {});
  const bMsg = await page.textContent('#noir-backup-msg');
  ok('NoirWallet stand-in, backup: field filled with the key\'s BNB address', (await page.inputValue('#backup')) === NOIR_BACKUP && /signed by that Zcash wallet/.test(bMsg), `${await page.inputValue('#backup')}; ${bMsg}`);
  const wantSlot = await slotOf(ua, NOIR_BACKUP);
  await page.waitForFunction((e) => document.getElementById('slot-addr').textContent.trim() === e, wantSlot, { timeout: 15000 }).catch(() => {});
  ok('NoirWallet stand-in, backup: slot recomputed, same as a direct eth_call', (await page.textContent('#slot-addr')).trim() === wantSlot, `${(await page.textContent('#slot-addr')).trim()}`);
  ok('NoirWallet stand-in, backup: no warning left on the backup', !(await page.textContent('#backup-msg')), await page.textContent('#backup-msg'));
  await page.locator('#slot').screenshot({ path: `${shots}noirwallet-backup-standin.png` });
  const asked2 = await page.evaluate(() => window.__asked);
  ok('NoirWallet stand-in, backup: asks only zcash_requestAccounts and zcash_getPublicKey (mode current), never to sign', asked2.join(' | ') === 'zcash_requestAccounts | zcash_getPublicKey [{"signingMode":"current"}]', asked2.join(' | '));
  for (const [mode, re] of [['reject', /declined/], ['badkey', /no uncompressed public key/]]) {
    await page.evaluate((m) => { window.__mode = m; }, mode);
    await page.fill('#backup', '0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3347');
    await page.click('#noir-backup-btn');
    await page.waitForFunction((r) => new RegExp(r).test(document.getElementById('noir-backup-msg').textContent), re.source, { timeout: 5000 }).catch(() => {});
    ok(`NoirWallet stand-in, backup: ${mode === 'reject' ? 'a declined connection' : 'a compressed key'} is reported, backup unchanged`, re.test(await page.textContent('#noir-backup-msg')) && (await page.inputValue('#backup')) === '0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3347', await page.textContent('#noir-backup-msg'));
  }
  ok('NoirWallet stand-in, backup: no script errors', errors.length === 0, errors.join(' | '));
  await page.close();
  }

  const fwdAbi = parseAbi(['function openAndForward(string zcashAddress, address backup, address token, (uint256 amount, uint256 amountOut, uint256 minAmountOut, uint256 refundFee, uint256 withdrawFee, uint256 slippageBps, uint256 timeEstimate, address depositAddress, string amountInFormatted, string amountInUsd, string amountOutFormatted, string amountOutUsd, string deadline, string timeWhenInactive, string timestamp, bytes32 r, bytes32 s) q) returns (address)']);
  // ---------- a real payment, started by the visitor ----------
  if (part(2)) for (const width of [390, 1280]) {
    const page = await browser.newPage({ timezoneId: 'Asia/Shanghai', viewport: { width, height: 900 }, deviceScaleFactor: 2 }); const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const text = (id) => page.textContent(id); const at = Date.now(); const base = { n: 4, at, pay: { hash: TX('d') }, forwards: [] };
    const f = { hash: TX('e'), deposit: '0xEFA90d20f95B607658f6890104e4f3F19CaeB537', at: at + 9e3, own: true, sent: true };
    door.posts = []; door.says = () => ({ open: true, last: lastRun });
    await page.goto(`${publicUrl}?for=word`, { waitUntil: 'networkidle' });
    const place = await page.evaluate(() => {
      const shown = [...document.querySelectorAll('button')].filter(b => b.checkVisibility() && b.getBoundingClientRect().top < innerHeight);
      return { shown: shown.map(b => b.id), demo: document.getElementById('live-btn').getBoundingClientRect().top };
    });
    ok(`${width}px live: practice and replay above the separate real demo, payer named, no automatic send`, place.shown.slice(0, 2).join() === 'practice-start,replay-start' && place.shown.every(id => ['practice-start', 'replay-start', 'verify-auto'].includes(id)) && place.demo >= 900 && /our money into our own slot/.test(await text('#mode')) && !door.posts.length && (await text('#live-btn')) === 'Send 2 real USDT through it now' && !(await page.isVisible('#live-hand-row')), JSON.stringify(place));
    await page.screenshot({ path: `${shots}${width}-live-0.png` });
    let step = { ...base }; door.says = (q) => ({ open: false, why: 'busy', run: step, last: lastRun, ...(q.method() === 'POST' ? { code: 202, started: true } : {}) });
    await page.dblclick('#live-btn'); await page.waitForSelector('#live-out:not([hidden])');
    ok(`${width}px live: a double press asks once, with the word of the link, and touches nothing else`, await page.isHidden('#try-out') && door.posts.length === 1 && door.posts[0].for === 'word' && door.posts[0].hand === false, JSON.stringify(door.posts));
    ok(`${width}px live: started by you, waiting for the chain`, /Payment 4, started by you/.test(await text('#live-head')) && /BNB Chain is taking the payment/.test(await text('#live-now')) && (await page.$$('#live-list li.wait')).length === 3, await text('#live-now'));
    ok(`${width}px live: progress updates without another click`, await page.isDisabled('#live-btn') && /updates automatically/.test(await text('#live-btn')) && / UTC$/.test(await text('#live-head')));
    const till = (re) => page.waitForFunction((x) => new RegExp(x).test(document.getElementById('live-now').textContent), re.source, { timeout: 8000 }).then(() => true, () => false);
    step = { ...base, pay: { hash: TX('d'), at: at + 3e3 }, wait: 'price' }; ok(`${width}px live: a quote that is too expensive is explained`, await till(/refused 1Click's quote: too expensive/));
    step = { ...step, wait: '1click' }; ok(`${width}px live: a dead 1Click is explained`, await till(/1Click does not answer\. The money waits/));
    step = { ...step, wait: undefined, forwards: [f] }; ok(`${width}px live: forwarded`, await till(/1Click swaps it into ZEC/) && /by our server, 6 s later/.test(await text('#live-list')) && (await page.$$('#live-list a')).length === 2, await text('#live-list'));
    await page.screenshot({ path: `${shots}${width}-live-1.png` });
    const end = { status: 'SUCCESS', at: at + 99e3, zcash: 'f'.repeat(64), zec: '0.00215', usd: 1.72 }; const done = { ...step, end, refused: 1 };
    door.says = () => ({ open: false, why: 'gap', next: at + 1800e3, last: done }); ok(`${width}px live: provider report distinguishes wallet credit`, await till(/1Click reported success 99 s after the start\. Its estimate was 1\.72 USD for 2 USDT\. The wallet credit can differ\./), await text('#live-now'));
    await page.waitForFunction(() => /SUCCESS/.test(document.getElementById('live-status').textContent), null, { timeout: 15000 }).catch(() => {});
    const links = await page.$$eval('#live-list a', (as) => as.map((a) => a.href));
    ok(`${width}px live: three links, 1Click asked by the page itself, the next time is named`, links.join() === [`https://bscscan.com/tx/${TX('d')}`, `https://bscscan.com/tx/${TX('e')}`, `https://cipherscan.app/tx/${'f'.repeat(64)}`].join() && /SUCCESS/.test(await text('#live-status')) && /Check availability again at/.test(await text('#live-shut')) && (await text('#live-btn')) === 'Show the last real payment', (await text('#live-status')).slice(0, 90));
    await page.locator('#live-out').screenshot({ path: `${shots}${width}-live-2.png` });
    ok(`${width}px live: no sideways scroll, no script errors`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0 && !errs.length, errs.join(' | '));
    await page.reload({ waitUntil: 'networkidle' }); await page.click('#live-btn'); await page.waitForSelector('#live-out:not([hidden])');
    ok(`${width}px live: a refreshed receipt is neutral, in UTC, and starts no second payment`, /^Payment 4 · .* UTC$/.test(await text('#live-head')) && / UTC/.test(await text('#live-shut')) && door.posts.length === 1);
    // A server that lies: nothing of it becomes a link or a tag.
    door.says = () => ({ open: false, why: 'x', last: { n: '<b>9</b>', at, pay: { hash: 'javascript:alert(1)', at }, forwards: [{ hash: '" onclick="x', deposit: 'x', at, own: true }], end: { status: 'SUCCESS', at, zcash: '../../evil', zec: '<img src=x>', usd: 'x' } } });
    await page.goto(publicUrl, { waitUntil: 'networkidle' }); await page.click('#live-btn'); await page.waitForSelector('#live-out:not([hidden])');
    ok(`${width}px live: a lying server gets no link and no tag into the page`, !(await page.$('#live-list a')) && !(await page.$('#live-out b, #live-out img')) && await page.isHidden('#live-status') && !errs.length, `${await text('#live-list')} ${errs.join(' | ')}`);
    // Transition on the server's receipt of POST, before the page can issue its first status poll.
    let slow = false;
    door.says = (q) => {
      if (q.method() === 'POST') { slow = true; return { open: false, run: { ...base, n: 9 }, last: done, started: true }; }
      return slow ? { open: false, why: 'trouble', next: at + 600e3, last: done } : { open: true, last: done };
    };
    await page.goto(publicUrl, { waitUntil: 'networkidle' }); await page.click('#live-btn');
    await page.waitForFunction(() => document.getElementById('live-msg').textContent, null, { timeout: 8000 }).catch(() => {}); ok(`${width}px live: a payment that was put aside is not hidden`, /took too long, so we put it aside/.test(await text('#live-msg')) && /Check availability again at/.test(await text('#live-shut')), await text('#live-msg'));
    door.says = () => null; await page.goto(publicUrl, { waitUntil: 'networkidle' }); ok(`${width}px live: without our server the button is gone, the check stays`, await page.isHidden('#live-btn') && await page.isVisible('a[href="checks.html#try-ours"]') && await page.isVisible('#once-sample') && /unavailable/.test(await text('#live-shut')));
    await page.close();
  }
  if (part(2)) { // the visitor forwards our payment with their own wallet
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); const me = '0x1111111111111111111111111111111111111111'; const at = Date.now();
    await page.addInitScript((account) => { window.__eth = []; window.ethereum = { on() {}, async request({ method, params }) { window.__eth.push({ method, params }); return method === 'eth_requestAccounts' ? [account] : method === 'eth_chainId' ? '0x38' : method === 'eth_sendTransaction' ? `0x${'9'.repeat(64)}` : null; } }; }, me);
    let step = { n: 5, at, hand: true, wait: 'hand', pay: { hash: TX('d'), at }, forwards: [] }; door.posts = []; let begun = false;
    door.says = (q) => (q.method() === 'POST' ? ((begun = true), { code: 202, started: true, why: 'busy', open: false, run: step }) : begun ? { open: false, why: 'busy', run: step } : { open: true });
    const usdtCall = '0x70a08231000000000000000000000000228ad8306884c4fe019dcab68827f283b8909672'; // the slot holds 2 USDT, for this page only
    await page.route('https://bsc-rpc.publicnode.com/**', async (route) => { const b = route.request().postDataJSON(); if (b.method === 'eth_call' && b.params[0].data === usdtCall && /55d3/i.test(b.params[0].to)) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: b.id, result: toHex(2n * 10n ** 18n, { size: 32 }) }) });
      if (b.method === 'eth_call' && b.params[0].from) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: b.id, result: `0x${OURS.slot.slice(2).padStart(64, '0')}` }) }); return route.continue(); });
    let named; await page.route('https://1click.chaindefuser.com/v0/quote', async (route) => { const b = route.request().postDataJSON(); named = b.connectedWallets; const a = await (await fetch(route.request().url(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, dry: true }) })).json(); a.quote.depositAddress = '0x2222222222222222222222222222222222222222'; a.quote.deadline ??= b.deadline; a.quote.timeWhenInactive ??= b.deadline; a.quote.refundFee ??= '0'; a.quote.withdrawFee ??= '0'; a.signature = `ed25519:${'1'.repeat(64)}`; return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(a) }); });
    await page.goto(publicUrl, { waitUntil: 'networkidle' }); await page.check('#live-hand'); await page.click('#live-btn'); await page.waitForSelector('#live-forward:not([hidden])', { timeout: 8000 });
    ok('live, own wallet: the box is asked for, then it is the visitor\'s turn', door.posts[0]?.hand === true && /Your turn/.test(await page.textContent('#live-now')) && !(await page.evaluate(() => window.__eth.length)));
    await page.click('#live-forward'); await page.waitForFunction(() => window.__eth.some((x) => x.method === 'eth_sendTransaction') || document.getElementById('live-msg').textContent, null, { timeout: 60000 });
    const sent = (await page.evaluate(() => window.__eth)).filter((x) => x.method === 'eth_sendTransaction'); const t = sent[0]?.params[0]; const c = t && decodeFunctionData({ abi: fwdAbi, data: t.data });
    ok('live, own wallet: one transaction, no money of the visitor, only our slot, our payer named to 1Click', sent.length === 1 && t.value === '0x0' && t.to.toLowerCase() === FACTORY && c.functionName === 'openAndForward' && c.args[0] === OURS.ua && c.args[1] === OURS.backup && c.args[3].amount === 2n * 10n ** 18n && named?.join() === '0xf7154ad25bb47b2140c7d0d28ab9a62599a60335', `${await page.textContent('#live-msg')} ${named}`);
    step = { ...step, wait: undefined, forwards: [{ hash: `0x${'9'.repeat(64)}`, deposit: '0x2222222222222222222222222222222222222222', at: at + 20e3, own: false, sent: true }] }; await page.waitForFunction(() => /by your wallet, 20 s later/.test(document.getElementById('live-list').textContent), null, { timeout: 8000 }).catch(() => {});
    ok('live, own wallet: it says who forwarded', /by your wallet, 20 s later/.test(await page.textContent('#live-list')), await page.textContent('#live-list')); await page.close(); door.says = () => ({ open: true, last: lastRun });
  }

  // ---------- Check forwarding quote ----------
  const SEL = toFunctionSelector(fwdAbi[0]);
  const ACCOUNT = '0x1111111111111111111111111111111111111111';
  const FAKE_HASH = keccak256(toHex('mailslot test, never sent'));
  const TENTH = toHex(parseEther('0.01'));
  // A stand-in EIP-1193 wallet: records every request, starts on chain 1, does not know BNB Chain until it is added,
  // and answers eth_sendTransaction with a fake hash. It never signs or sends anything.
  const wallet = ([account, hash]) => {
    window.__eth = []; let chain = '0x1'; let known = false;
    window.ethereum = { isStandIn: true, on() {}, removeListener() {}, async request({ method, params }) {
      window.__eth.push({ method, params });
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { if (!known) throw Object.assign(new Error('Unrecognized chain ID'), { code: 4902 }); chain = params[0].chainId; return null; }
      if (method === 'wallet_addEthereumChain') { known = true; chain = params[0].chainId; return null; }
      if (method === 'eth_sendTransaction') return hash;
      if (method === 'eth_getTransactionReceipt') return null; // never mined: it was never sent
      throw Object.assign(new Error(`stand-in does not know ${method}`), { code: 4200 });
    } };
  };
  const quotes = (pg) => { const list = []; pg.on('request', (r) => { if (r.url().endsWith('/v0/quote')) list.push(r.postDataJSON()); }); pg.on('response', async (r) => { if (r.url().endsWith('/v0/quote')) { const j = await r.json().catch(() => ({})); const last = list[list.length - 1]; if (last) last.answer = j; } }); return list; };
  const calls = (pg) => { const list = []; pg.on('request', (r) => { if (r.url().startsWith('https://bsc-rpc.publicnode.com')) { const b = r.postDataJSON(); if (b?.method === 'eth_call' && b.params[0].data?.startsWith(SEL)) list.push(b.params); } }); return list; };
  const setup = async (pg, errs, hosts) => {
    pg.on('pageerror', (e) => errs.push(e.message));
    pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    pg.on('request', (r) => hosts.add(new URL(r.url()).hostname));
  };
  const fwdText = (pg) => pg.evaluate(() => document.getElementById('fwd-out').innerText.replace(/\s+/g, ' '));
  const waitFwd = (pg) => pg.waitForFunction(() => !document.getElementById('fwd-out').hidden || document.getElementById('fwd-err').textContent, null, { timeout: 70000 });
  const answered = async (qs) => { for (let i = 0; i < 50 && qs.length && !qs[qs.length - 1].answer; i++) await new Promise((r) => setTimeout(r, 100)); };
  const quoteLike = (b) => b && b.dry === false && b.swapType === 'EXACT_INPUT' && b.slippageTolerance === 200 && b.recipient === ua && b.refundTo === expected.toLowerCase() && b.recipientType === 'DESTINATION_CHAIN' && b.refundType === 'ORIGIN_CHAIN' && b.depositType === 'ORIGIN_CHAIN' && Math.abs(Date.parse(b.deadline) - Date.now() - 20 * 60e3) < 120e3;

  // Public mode, 390 px: the empty v2 slot is simulated with 0.01 BNB, the contract accepts, nothing is sent, the wallet is asked nothing.
  if (part(2)) {
    const pg = await browser.newPage({ viewport: { width: 390, height: 900 }, deviceScaleFactor: 2 });
    const errs = []; const hosts = new Set(); await setup(pg, errs, hosts);
    const qs = quotes(pg); const cs = calls(pg);
    await pg.addInitScript(wallet, [ACCOUNT, FAKE_HASH]);
    await pg.goto(publicUrl, { waitUntil: 'domcontentloaded' });
    await pg.fill('#ua', ua); await pg.fill('#backup', backup); await pg.click('#slot-btn');
    await pg.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 });
    await pg.click('#fwd-btn'); await waitFwd(pg);
    const t = await fwdText(pg); await answered(qs);
    const lastQ = qs[qs.length - 1]; const dep = lastQ?.answer?.quote?.depositAddress; const again = /Asked again/.test(t) ? qs.length > 1 : qs.length === 1;
    ok('public: the quote button promises no transfer, including after it resets', (await pg.innerText('#fwd-btn')) === 'Check forwarding quote' && /No transfer/.test(await pg.innerText('#slot-out')));
    ok('public: the result says in its title that it is simulated', /^Simulated/.test(await pg.textContent('#fwd-label')), await pg.textContent('#fwd-label'));
    ok('public: Check forwarding quote on the empty slot simulates 0.01 BNB and the contract accepts', /Simulated as if it held 0\.01 BNB/.test(t) && /The contract accepts this quote/.test(t) && /block [\d,]{9,}/.test(t) && dep && t.includes(dep) && /ZEC/.test(t), t.slice(0, 400) || await pg.textContent('#fwd-err'));
    ok('public: a real quote asked like script/quote.mjs (dry false, 2 percent, 20 minutes, refunds to the slot)', again && qs.every((x) => quoteLike(x) && x.originAsset === 'nep141:bnb.omdep.near' && x.amount === parseEther('0.01').toString() && !x.connectedWallets), `${qs.length} asked, ${JSON.stringify(lastQ ?? {}).slice(0, 200)}`);
    const c = cs[cs.length - 1]; const d = c && decodeFunctionData({ abi: fwdAbi, data: c[0].data });
    ok('public: eth_call of openAndForward at a block number, with the slot\'s BNB balance overridden', cs.length === qs.length && /^0x[0-9a-f]+$/.test(c[1]) && c[2]?.[expected]?.balance === TENTH && d.args[0] === ua && d.args[1] === backup && d.args[2] === '0x0000000000000000000000000000000000000000' && d.args[3].depositAddress === dep, JSON.stringify(c?.slice(1) ?? []));
    const asked = await pg.evaluate(() => window.__eth.map((x) => x.method));
    ok('public: no send button, says why it stops, the wallet is asked nothing', !(await pg.$('#send-btn')) && /This page sends nothing, so nobody uses a service of ours/.test(t) && t.includes(RUN_IT) && asked.length === 0, `${asked.join(', ')}`);
    const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('public: 390px no sideways scroll, no script errors, only BNB node and 1Click', wide <= 0 && errs.length === 0 && [...hosts].every((h) => ['mailslot.test', 'mailslot.nobosslab.com', 'bsc-rpc.publicnode.com', '1click.chaindefuser.com'].includes(h)), `${wide}px ${errs.join(' | ')} ${[...hosts].join(', ')}`);
    await pg.locator('#slot').screenshot({ path: `${shots}390-forward-public.png` });
    await pg.close();
  }

  // Local mode (localhost), 390 px, stand-in wallet. The chain is real except for two answers: the slot's BNB balance is
  // reported as 0.01 BNB, and each openAndForward eth_call goes to publicnode with that balance as a state override, so the
  // real contract checks the real quote. eth_sendTransaction is recorded and answered with a fake hash.
  if (part(2)) {
    const pg = await browser.newPage({ viewport: { width: 390, height: 900 }, deviceScaleFactor: 2 });
    const errs = []; const hosts = new Set(); await setup(pg, errs, hosts);
    const qs = quotes(pg); const cs = calls(pg);
    await pg.addInitScript(wallet, [ACCOUNT, FAKE_HASH]);
    let override = true;
    await pg.route('https://bsc-rpc.publicnode.com/**', async (route) => {
      const b = route.request().postDataJSON();
      if (b?.method === 'eth_getBalance' && b.params[0].toLowerCase() === expected.toLowerCase()) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: b.id, result: TENTH }) });
      if (b?.method === 'eth_call' && b.params[0].data?.startsWith(SEL) && b.params.length === 2 && override) {
        const res = await route.fetch({ postData: JSON.stringify({ ...b, params: [...b.params, { [expected]: { balance: TENTH } }] }) });
        return route.fulfill({ response: res });
      }
      return route.continue();
    });
    await pg.goto(url, { waitUntil: 'domcontentloaded' });
    await pg.fill('#ua', ua); await pg.fill('#backup', backup); await pg.click('#slot-btn');
    await pg.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 });
    await pg.click('#fwd-btn'); await waitFwd(pg);
    const t = await fwdText(pg);
    ok('local: Check forwarding quote on 0.01 BNB is accepted and offers "Send with my wallet"', /Slot holds 0\.01 BNB/.test(t) && /The contract accepts this quote/.test(t) && !!(await pg.$('#send-btn')) && (await pg.evaluate(() => window.__eth.length)) === 0, t.slice(0, 300) || await pg.textContent('#fwd-err'));
    await pg.click('#send-btn');
    await pg.waitForFunction(() => /Sent:|Not sent|declined/.test(document.getElementById('send-msg')?.textContent), null, { timeout: 70000 }).catch(() => {});
    const asked = await pg.evaluate(() => window.__eth.filter((x) => x.method !== 'eth_getTransactionReceipt'));
    ok('local: wallet asked eth_requestAccounts, eth_chainId, switch (unknown chain), add 0x38, recheck after adding and before sending, then one eth_sendTransaction (later only receipts)', asked.map((x) => x.method).join(' ') === 'eth_requestAccounts eth_chainId wallet_switchEthereumChain wallet_addEthereumChain eth_chainId eth_chainId eth_sendTransaction' && asked[3].params[0].chainId === '0x38', asked.map((x) => x.method).join(' '));
    await answered(qs);
    const tx = asked.find((x) => x.method === 'eth_sendTransaction')?.params[0];
    const last = qs[qs.length - 1]; const dep = last?.answer?.quote?.depositAddress;
    let d = null; try { d = decodeFunctionData({ abi: fwdAbi, data: tx.data }); } catch {}
    ok('local: the transaction is openAndForward(u1, backup, BNB, quote) to the factory, paying the last quote\'s deposit address', d?.functionName === 'openAndForward' && d.args[0] === ua && d.args[1] === backup && d.args[2] === '0x0000000000000000000000000000000000000000' && d.args[3].depositAddress === dep && d.args[3].amount === parseEther('0.01') && tx.to.toLowerCase() === FACTORY && tx.from === ACCOUNT && BigInt(tx.value) === 0n, `${dep} ${d?.args?.[3]?.depositAddress}`);
    const lastC = cs[cs.length - 1];
    ok('local: that quote was real, named the account in connectedWallets, and was checked from the account first', qs.length >= 2 && quoteLike(last) && JSON.stringify(last.connectedWallets) === JSON.stringify([ACCOUNT]) && cs.length === qs.length && lastC[0].from === ACCOUNT && lastC[0].data === tx.data && lastC.length === 2, JSON.stringify({ cw: last?.connectedWallets, from: lastC?.[0]?.from }));
    await pg.waitForFunction(() => document.querySelector('#send-status .badge'), null, { timeout: 20000 }).catch(() => {});
    const sent = (await pg.textContent('#send-msg')) ?? ''; const st = (await pg.textContent('#send-status')) ?? '';
    const href = await pg.getAttribute('#send-msg a', 'href').catch(() => null);
    ok('local: hash shown with a BscScan link, 1Click status of the deposit address shown', href === `https://bscscan.com/tx/${FAKE_HASH}` && /Sent:/.test(sent) && /PENDING_DEPOSIT|PROCESSING|SUCCESS|REFUNDED|FAILED|INCOMPLETE/.test(st), `${sent} | ${st.slice(0, 100)}`);
    const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('local: 390px no sideways scroll, no script errors, only BNB node and 1Click', wide <= 0 && errs.length === 0 && [...hosts].every((h) => ['localhost', 'bsc-rpc.publicnode.com', '1click.chaindefuser.com'].includes(h)), `${wide}px ${errs.join(' | ')} ${[...hosts].join(', ')}`);
    await pg.locator('#slot').screenshot({ path: `${shots}390-forward-local.png` });
    // Without the override the real chain sees an empty slot: the page must name the contract's error and explain it.
    override = false;
    await pg.click('#fwd-btn');
    await pg.waitForFunction(() => /Refused|The contract accepts/.test(document.getElementById('fwd-out').innerText) && !document.getElementById('fwd-btn').disabled, null, { timeout: 70000 }).catch(() => {});
    const r = await fwdText(pg);
    ok('local: a real revert is decoded: BadAmount with its plain sentence, no send button', /Refused: BadAmount\. The quote is not for the slot's whole balance/.test(r) && /Nothing to send/.test(r) && !(await pg.$('#send-btn')), r.match(/Contract .*/)?.[0]);
    await pg.close();
  }

  // ---------- The first screen on a phone, 402x687 ----------
  if (part(3)) for (const [where, address, scheme] of [['web', publicUrl, 'light'], ['web', publicUrl, 'dark'], ['local', url, 'light']]) {
    const pg = await browser.newPage({ viewport: { width: 402, height: 687 }, deviceScaleFactor: 2, colorScheme: scheme });
    const errs = []; const hosts = new Set(); await setup(pg, errs, hosts);
    await pg.goto(address, { waitUntil: 'networkidle' });
    const end = () => pg.$eval(where==='web'?'#replay-start':'#once-sample', (b) => Math.round(b.getBoundingClientRect().bottom));
    ok(`phone, ${where}, ${scheme}: the button is in view without scrolling`, (await end()) <= 687, `ends at ${await end()} of 687px`);
    await pg.screenshot({ path: `${shots}402-first-${where}-${scheme}.png` });
    if (scheme === 'light' && where === 'web') {
      const text = (await pg.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
      ok('first page: the backup and forwarder are public, use fresh addresses', /backup and forwarder/.test(text) && /Use fresh addresses per slot/.test(text) && !/links to nothing else/.test(text));
      const setupCopy = await readFile(join(dist,'setup.html'),'utf8');
      ok('first page: costs, BNB gas and a link to the local wallet command', /2% on 25 USDT/.test(text) && /Solidity’s transfer and send/.test(text) && !!await pg.$('a[href="setup.html#run"]') && setupCopy.includes(RUN_IT.replace('&&','&amp;&amp;')) && !/npm run site/.test(text));
      // Keep the separate outbound receipt out of the three inbound steps.
      const steps = (await readFile(join(dist,'checks.html'),'utf8')).split('<ol class="trail three">')[1].split('</ol>')[0].match(/<li>/g).length;
      ok('three receipt steps for getting paid and a separate payout', steps === 3 && (await pg.$$('#pay .payout a.tx')).length === 1, `${steps} steps`);
      for (const [w, h] of [[402, 687], [390, 660], [1280, 720]]) {
        await pg.setViewportSize({ width: w, height: h }); await pg.evaluate(() => window.scrollTo(0, 0));
        const first = await pg.evaluate(() => [...document.querySelectorAll('button')].filter(el => el.checkVisibility() && el.getBoundingClientRect().top < innerHeight).map(el => el.id));
        ok(`first page, ${w}x${h}: practice and replay on screen`, first.join() === 'practice-start,replay-start' && (await end()) <= h && (await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)), `${first.join()} ends at ${await end()}px`);
        await pg.screenshot({ path: `${shots}${w}-first-preview.png` });
      }
    }
    await pg.setViewportSize({ width:402, height:687 });
    await pg.click('a[href="checks.html#recording"]');
    await pg.waitForURL('**/checks.html#recording');
    await pg.locator('#clip').scrollIntoViewIfNeeded(); await pg.locator('#clip').screenshot({ path: `${shots}402-clip-${scheme}.png` });
    const box = await pg.$eval('#clip video', (v) => v.getBoundingClientRect().height);
    ok(`phone, ${where}, ${scheme}: the whole clip fits on the screen, the page is not wider than it`, box < 640 && (await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)), `${Math.round(box)}px high`);
    if (where === 'web' && scheme === 'dark') { // the page's own policy must let the clip through
      const wanted = pg.waitForRequest((r) => r.url().endsWith('/clip.mp4'), { timeout: 10000 }).catch(() => null);
      const seen = await pg.$eval('#clip video', async (v) => { try { await v.play(); for (let i = 0; i < 50 && v.currentTime < 0.5; i++) await new Promise((go) => setTimeout(go, 100)); return { at: v.currentTime, secs: v.duration, w: v.videoWidth, h: v.videoHeight }; } catch (e) { return { error: String(e) }; } });
      ok('clip: play loads clip.mp4 past the security policy, and it runs', !!(await wanted) && seen.at >= 0.5 && seen.secs >= 25 && seen.secs <= 30 && seen.w === 600 && seen.h === 800 && errs.length === 0, `${JSON.stringify(seen)} ${errs.join(' | ')}`);
    } else ok(`phone, ${where}, ${scheme}: no script errors, only BNB node and 1Click`, errs.length === 0 && [...hosts].every((h) => ['localhost', 'mailslot.test', 'mailslot.nobosslab.com', 'bsc-rpc.publicnode.com', '1click.chaindefuser.com'].includes(h)), `${errs.join(' | ')} ${[...hosts].join(', ')}`);
    await pg.close();
  }
  if (part(3)) {
    // The clip's file: H.264, no sound, 25 to 30 seconds, under 2 MB, playable from the start (index before the pictures).
    const f = await readFile(join(dist, 'clip.mp4')); const has = (t) => f.indexOf(t) >= 0; const m = f.indexOf('mvhd'); const secs = f.readUInt32BE(m + 20) / f.readUInt32BE(m + 16);
    ok('clip: H.264, no sound track, 25 to 30 seconds, under 2 MB, ready to stream', has('avc1') && !has('mp4a') && !has('soun') && secs >= 25 && secs <= 30 && f.length < 2e6 && f.indexOf('moov') < f.indexOf('mdat'), `${secs} s, ${f.length} bytes`);
    const web = await readFile(join(dist, 'checks.html'), 'utf8');
    ok("clip: the page allows media from itself only", /media-src 'self';/.test(web));
  }

  // ---------- Try it with our address ----------
  if (part(3)) {
    const pg = await browser.newPage({ viewport: { width: 402, height: 687 }, deviceScaleFactor: 2 });
    const errs = []; const hosts = new Set(); await setup(pg, errs, hosts);
    const qs = quotes(pg); const cs = calls(pg); let poor = 1;
    await pg.addInitScript(wallet, [ACCOUNT, FAKE_HASH]);
    // The first answer is made 3 percent worse, as happens on its own when 1Click's price drifts: the contract must refuse it
    // and the page must say so and ask again. The next answers are left as they are.
    await pg.route('https://1click.chaindefuser.com/v0/quote', async (r) => { if (!poor) return r.continue(); poor--; const res = await r.fetch(); const j = await res.json(); j.quote.amountOutUsd = (Number(j.quote.amountOutUsd) * 0.97).toFixed(12); return r.fulfill({ response: res, body: JSON.stringify(j) }); });
    await pg.goto(publicUrl+'checks.html#try-ours', { waitUntil: 'domcontentloaded' });
    await pg.click('#try-ours');
    await pg.waitForFunction(() => document.getElementById('try-end').textContent || document.getElementById('try-err').textContent, null, { timeout: 70000 });
    const said = await pg.$$eval('#try-list li', (ls) => ls.map((l) => l.textContent)); await answered(qs);
    ok('try: the example has no address or backup fields', (await pg.locator('#ua,#backup').count())===0);
    ok('try: on a phone the answer is on the screen without scrolling', await pg.$eval('#try-out', (e) => { const r = e.getBoundingClientRect(); return r.top >= -1 && r.top < 200; }), `card starts at ${await pg.$eval('#try-out', (e) => Math.round(e.getBoundingClientRect().top))}px of 687`);
    ok('try: a quote under the price rule is refused by the contract, the page says so and asks again', qs.length >= 2 && /The contract refused .*\(BadPrice\)/.test(said[1]), said[1]);
    const lines = said.filter((l) => !/BadPrice/.test(l)); cs.splice(0, qs.length - 1);
    const dep = qs[qs.length - 1]?.answer?.quote?.depositAddress; const args = cs.map((c) => decodeFunctionData({ abi: fwdAbi, data: c[0].data }).args);
    ok('try: one press computes our slot, the address the USDT of step 1 went to', (await slotOf(OURS.ua, OURS.backup)) === OURS.slot && lines[0]?.includes(OURS.slot) && /paid to exactly this address/.test(lines[0]), lines[0] || await pg.textContent('#try-err'));
    ok('try: a real quote, accepted by the contract at a named block', qs.every((x) => x.dry === false && x.refundTo === OURS.slot.toLowerCase()) && /signed a real quote/.test(lines[1]) && /block [\d,]{9,}: accepted\.$/.test(lines[2]) && args[0]?.[3].depositAddress === dep, lines[2]);
    ok('try: the same quote with one digit of the deposit address changed is refused, NotSigned', cs.length === 2 && args[1][3].depositAddress !== dep && args[1][3].depositAddress.slice(0, -1).toLowerCase() === dep.slice(0, -1).toLowerCase() && args[1][3].amountOut === args[0][3].amountOut && /refused, NotSigned/.test(lines[3]), lines[3]);
    ok('try: no wallet asked, no send button, says nothing was sent, no script errors', (await pg.evaluate(() => window.__eth.length)) === 0 && !(await pg.$('#send-btn')) && /Nothing was sent/.test(await pg.textContent('#try-end')) && errs.length === 0, errs.join(' | '));
    await pg.screenshot({ path: `${shots}390-try.png` });
    await pg.close();
  }

  // ---------- Pay someone on BNB Chain ----------
  const TO = '0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3347';
  const TXID = createHash('sha256').update('mailslot pay test, never sent').digest('hex');
  // A made-up t1 address with a right checksum, built here and not with the page's code.
  const t1 = (() => { const sha = (b) => createHash('sha256').update(b).digest(); const body = Buffer.concat([Buffer.from('1cb8', 'hex'), Buffer.alloc(20, 7)]); let n = BigInt(`0x${Buffer.concat([body, sha(sha(body)).subarray(0, 4)]).toString('hex')}`); let out = ''; while (n) { out = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + out; n /= 58n; } return out; })();
  // A stand-in NoirWallet with two accounts, the slot's and a second one. It never signs or sends anything.
  const noirStandIn = ([first, second, txid]) => {
    window.__asked = []; window.__mode = 'ok';
    const zcash = { on() { return zcash; }, removeListener() { return zcash; }, async request({ method, params }) {
      window.__asked.push({ method, params });
      if (method === 'zcash_requestAccounts') return { transparent: 't1StandIn', shielded: first, accounts: [{ id: 'a', label: 'Main', walletId: 'w', accountId: '0', addresses: { transparent: 't1StandIn', shielded: first } }, { id: 'b', label: 'Second', walletId: 'w', accountId: '1', addresses: { transparent: 't1StandIn2', shielded: second } }] };
      if (method === 'zcash_getPublicKey') return { pubkey: `04${'11'.repeat(64)}`, address: 't1StandIn', signingMode: 'current' };
      if (method === 'zcash_sendTransaction') { if (window.__mode === 'hold') await new Promise((go) => { window.__release = go; }); if (window.__mode === 'reject') throw new Error('User rejected the transaction'); if (window.__mode.startsWith('say:')) throw Object.assign(new Error(window.__mode.slice(4)), { code: -32603 }); if (window.__mode === 'noid') return undefined; if (window.__mode === 'fail') throw new Error('Broadcast timed out'); if (window.__mode === 'node') throw new Error('transaction rejected by the node: already in mempool'); return txid; }
      throw Object.assign(new Error(`stand-in does not know ${method}`), { code: 4200 });
    } };
    Object.defineProperty(window, 'noirwallet', { value: Object.freeze({ isNoirWallet: true, version: 'stand-in', zcash }) });
  };
  const REFUND = 'u1vt585u0w8mxvfd4844962zv6jtjjt34nr44jp9x930hv3flta890qxr687j660zu9u3vlxzta6herj9rskhwg5jxnw4a86geeu7v88km'; // the refund address of the page's example, no slot's address
  const payLike = (b, dry, amount, refund) => b && b.dry === dry && b.swapType === 'EXACT_OUTPUT' && b.slippageTolerance === 200 && b.originAsset === 'nep141:zec.omft.near' && b.destinationAsset === 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near' && b.amount === String(parseEther(amount)) && b.recipient === TO && b.refundTo === refund && b.depositType === 'ORIGIN_CHAIN' && b.recipientType === 'DESTINATION_CHAIN' && b.refundType === 'ORIGIN_CHAIN' && Math.abs(Date.parse(b.deadline) - Date.now() - 60 * 60e3) < 120e3;
  const payDone = (pg) => pg.waitForFunction(() => !document.getElementById('pay-btn').disabled && (!document.getElementById('pay-out').hidden || document.getElementById('pay-err').textContent), null, { timeout: 30000 });
  const zec = (zat) => (Number(zat) / 1e8).toFixed(8).replace(/0+$/, '');

  // Public mode, 390 px: a live practice quote, the request shown, nobody asked for anything.
  if (part(4)) {
    const pg = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const errs = []; const hosts = new Set(); await setup(pg, errs, hosts);
    const qs = quotes(pg);
    await pg.addInitScript(wallet, [ACCOUNT, FAKE_HASH]); await pg.addInitScript(noirStandIn, [OURS.ua, ua, TXID]);
    await pg.goto(publicUrl, { waitUntil: 'domcontentloaded' });
    for (const [field, value, msg, re] of [['#pay-to', '0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3348', '#pay-to-msg', /not a valid BNB Chain address/], ['#pay-amount', '0.5', '#pay-amount-msg', /about 1 USDT at least/], ['#pay-refund', `${ua.slice(0, -1)}p`, '#pay-refund-msg', /checksum/]]) {
      await pg.fill('#pay-to', TO); await pg.fill('#pay-amount', '5'); await pg.fill('#pay-refund', ua); await pg.fill(field, value); await pg.click('#pay-btn');
      ok(`pay, public: refuses a wrong ${field.slice(5)}, asks no quote`, re.test(await pg.textContent(msg)) && qs.length === 0, await pg.textContent(msg));
    }
    await pg.click('#pay-example'); await payDone(pg); await answered(qs);
    const t = (await pg.evaluate(() => document.getElementById('pay-out').innerText)).replace(/\s+/g, ' '); const q = qs[0]?.answer?.quote;
    ok('pay, public: a live dry EXACT_OUTPUT quote, 5 USDT, refund to the u1 address', qs.length === 1 && payLike(qs[0], true, '5', REFUND) && q?.amountOut === String(parseEther('5')) && q.minAmountOut === q.amountOut && !q.depositAddress, JSON.stringify(qs[0] ?? {}).slice(0, 160));
    ok('pay, public: says what the receiver gets, what it costs at most, and the refund fee', /exactly 5 USDT/.test(t) && t.includes(TO) && t.includes(`${zec(q.amountIn)} ZEC`) && t.includes(`${zec(q.refundFee)} ZEC`) && t.includes(REFUND) && /PancakeSwap says \d+/.test(t), t.slice(0, 220));
    const shown = JSON.parse(await pg.textContent('#pay-request'));
    ok("pay, public: shows the request for NoirWallet: zcash_sendTransaction, shielded, the quoted ZEC", shown.method === 'zcash_sendTransaction' && shown.params.length === 1 && shown.params[0].amount === zec(q.amountIn) && shown.params[0].fundingSource === 'shielded' && Object.keys(shown.params[0]).length === 3, JSON.stringify(shown));
    ok('pay, public: no pay button, says why, no wallet asked', !(await pg.$('#pay-send')) && /no pay button on the web/.test(t) && (await pg.evaluate(() => window.__asked.length + window.__eth.length)) === 0);
    for (const [name, slotField, refund] of [['the address in the slot form', ua, ua], ["our example slot address, with an empty slot form", '', OURS.ua]]) {
      const n = qs.length; await pg.fill('#ua', slotField); await pg.fill('#pay-refund', refund); await pg.click('#pay-btn'); await pg.waitForTimeout(300);
      ok(`pay, public: refuses ${name} for refunds, asks no quote`, /link this payment to that income/.test(await pg.textContent('#pay-refund-msg')) && qs.length === n && await pg.isHidden('#pay-out'));
    }
    await pg.fill('#ua', ua);
    // Only the public receipt checks may contact these services. Nothing does it before.
    const receipts = ['bsc-dataseed.bnbchain.org', 'api.zecblock.com', 'mainnet.api.bridge.nearone.org'];
    ok('public: no receipt lookup before its button is pressed', !receipts.some((h) => hosts.has(h)), [...hosts].join(', '));
    // A visitor presses every button there is, with both wallets installed.
    await pg.fill('#backup', backup); await pg.click('#slot-btn'); await pg.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 });
    const pressed = await pg.$$eval('button', (bs) => bs.map((b) => b.id || b.dataset.copy));
    // The local receiver's consent button stays disabled and hidden on the public page.
    for (const h of await pg.$$('button')) {
      if (!(await h.isVisible().catch(() => false))) continue;
      await h.click({ timeout: 70000 });
      await pg.waitForFunction(() => ![...document.querySelectorAll('button:disabled')].some((b) => b.getClientRects().length), null, { timeout: 70000 });
    }
    ok('public: no receiver watch, gas wallet or consent button after trying every visible action',
      await pg.isHidden('#once-local') && await pg.isHidden('#once-tracking') && await pg.isHidden('#once-arm') && await pg.isDisabled('#once-arm'));
    const asked = await pg.evaluate(() => ({ z: [...new Set(window.__asked.map((x) => x.method))], e: window.__eth.map((x) => x.method) }));
    ok('public: every button pressed, no wallet was asked to sign or send, no send button appeared', pressed.length >= 10 && asked.e.length === 0 && asked.z.every((m) => ['zcash_requestAccounts', 'zcash_getPublicKey'].includes(m)) && !(await pg.$('#send-btn')) && !(await pg.$('#pay-send')), `${pressed.length} buttons; asked ${asked.z.join(', ')}`);
    ok('public: practice quotes for the way back were all dry', qs.filter((x) => x.swapType === 'EXACT_OUTPUT').length >= 3 && qs.filter((x) => x.swapType === 'EXACT_OUTPUT').every((x) => x.dry === true));
    const wide = await pg.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok('pay, public: 390px no sideways scroll, no script errors, only BNB nodes, 1Click and the receipt check', wide <= 0 && errs.length === 0 && [...hosts].every((h) => ['mailslot.test', 'mailslot.nobosslab.com', 'bsc-rpc.publicnode.com', '1click.chaindefuser.com', ...receipts].includes(h)), `${wide}px ${errs.join(' | ')} ${[...hosts].join(', ')}`);
    await pg.locator('#pay').screenshot({ path: `${shots}390-pay-public.png` });
    await pg.close();
  }

  // The slot card never shows an address that does not belong to the form.
  if (part(4)) {
    const pg = await browser.newPage(); await pg.goto(publicUrl, { waitUntil: 'domcontentloaded' });
    await pg.fill('#ua', OURS.ua); await pg.fill('#backup', OURS.backup); await pg.click('#slot-btn'); await pg.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 });
    ok('slot card: our own example is called ours, not "your slot"', /^Our slot .*Do not pay into it/.test(await pg.textContent('#slot-label')));
    await pg.fill('#ua', ua); ok('slot card: goes away when another address is typed', await pg.isHidden('#slot-out'));
    await pg.click('#slot-btn');
    ok('slot card: our backup cannot control a visitor’s rescue', await pg.isHidden('#slot-out') && /example backup/.test(await pg.textContent('#backup-msg')));
    await pg.fill('#backup', backup);
    await pg.route('https://bsc-rpc.publicnode.com/**', (r) => r.fulfill({ status: 503, body: '' })); await pg.click('#slot-btn'); await pg.waitForFunction(() => document.getElementById('slot-err').textContent, null, { timeout: 15000 });
    ok('slot card: stays away when the BNB Chain node fails', await pg.isHidden('#slot-out')); await pg.unroute('https://bsc-rpc.publicnode.com/**');
    await pg.route('https://bsc-rpc.publicnode.com/**', (r) => { const b = r.request().postDataJSON(); return b.method === 'eth_call' && b.params[0].to === FACTORY ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: b.id, result: `0x${'0'.repeat(24)}${ACCOUNT.slice(2)}` }) }) : r.continue(); });
    await pg.click('#slot-btn'); await pg.waitForFunction(() => /another address/.test(document.getElementById('slot-err').textContent), null, { timeout: 15000 }).catch(() => {});
    ok('slot card: a node that names another slot address is caught, nothing is shown', /another address than this page computed/.test(await pg.textContent('#slot-err')) && await pg.isHidden('#slot-out'), await pg.textContent('#slot-err')); await pg.unroute('https://bsc-rpc.publicnode.com/**');
    // The quote and the forward name the slot too: they go with it, also when the answer comes late.
    const mine = async () => { await pg.fill('#ua', OURS.ua); await pg.fill('#backup', OURS.backup); await pg.click('#slot-btn'); await pg.waitForSelector('#slot-out:not([hidden])', { timeout: 15000 }); };
    await mine(); await pg.click('#quote-btn'); await pg.waitForSelector('#quote-out:not([hidden])', { timeout: 20000 }); await pg.fill('#ua', ua);
    ok('slot card: a quote for the old address goes away too', await pg.isHidden('#quote-out'));
    await pg.route('https://1click.chaindefuser.com/v0/quote', async (r) => { await new Promise((go) => setTimeout(go, 900)); await r.continue().catch(() => {}); });
    for (const [what, button, out] of [['quote', '#quote-btn', '#quote-out'], ['forward', '#fwd-btn', '#fwd-out']]) {
      await mine(); await pg.click(button); await pg.waitForFunction((b) => /1Click/.test(document.querySelector(b).textContent), button, { timeout: 15000 }); await pg.fill('#ua', ua);
      await pg.waitForFunction((b) => !document.querySelector(b).disabled, button, { timeout: 70000 }); ok(`slot card: a ${what} that arrives after the address changed is dropped`, await pg.isHidden(out));
    }
    await pg.close();
    const licences = await readFile(join(dist, 'licenses.txt'), 'utf8');
    ok('licences: every package in app.js is named with its licence', ['viem', '@noble/hashes', 'abitype'].every((p) => licences.includes(`---------- ${p} `)) && !/rhea/.test(await readFile(join(dist, 'app.js'), 'utf8')));
  }

  // Local mode with the stand-in NoirWallet, up to the signature. Each case starts from a fresh page.
  // alter changes 1Click's (live, dry) answer to a dry:false request, the way a broken or hostile answer would look.
  const DONE = { status: 'SUCCESS', updatedAt: '2026-12-24T12:00:00.000Z', swapDetails: { depositedAmountFormatted: '0.0068', amountOutFormatted: '5.0', amountOutUsd: '4.99', refundedAmountFormatted: '0', destinationChainTxHashes: [{ hash: FAKE_HASH }] } };
  const keys = generateKeyPairSync('ed25519'); const pub = [...keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)];
  const b58 = (b) => { let n = BigInt(`0x${b.toString('hex')}`); let out = ''; while (n) { out = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + out; n /= 58n; } return '1'.repeat(b.findIndex((x) => x)) + out; };
  // What 1Click signs, written out here and not with the page's code: the fields of src/OneClickQuote.sol in alphabetical order.
  const signed = (j) => {
    const all = { ...j.quoteRequest, ...j.quote, timestamp: j.timestamp };
    const text = JSON.stringify(Object.fromEntries('amount amountIn amountInFormatted amountInUsd amountOut amountOutFormatted amountOutUsd deadline depositAddress depositType destinationAsset dry minAmountIn minAmountOut originAsset recipient recipientType refundFee refundTo refundType slippageTolerance swapType timeEstimate timeWhenInactive timestamp withdrawFee'.split(' ').map((k) => [k, all[k]])));
    return `ed25519:${b58(sign(null, Buffer.from(b58(createHash('sha256').update(text).digest())), keys.privateKey))}`;
  };
  const ourKey = (p) => { const real = SubtleCrypto.prototype.importKey; SubtleCrypto.prototype.importKey = function (format, key, ...rest) { return real.call(this, format, rest[0] === 'Ed25519' ? Uint8Array.from(p) : key, ...rest); }; };
  // live: 1Click's real quote and its real signature. after: changes the answer once it is signed.
  const local = async ({ amount = '5', refund = ua, mode = 'ok', alter = () => {}, after = () => {}, press = true, live = false, status = DONE, context = null, before = async () => {} }) => {
    const pg = await (context ?? await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); if (!live) await pg.addInitScript(ourKey, pub);
    const errs = []; const hosts = new Set(); await setup(pg, errs, hosts); const real = [];
    await pg.addInitScript(noirStandIn, [OURS.ua, ua, TXID]);
    await pg.route('https://1click.chaindefuser.com/v0/status**', (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(status) }));
    await pg.route('https://1click.chaindefuser.com/v0/quote', async (r) => {
      const b = r.request().postDataJSON(); if (b?.dry !== false) return r.continue();
      const res = await r.fetch({ postData: JSON.stringify({ ...b, dry: !live }) }); const j = await res.json();
      if (!live) { j.quoteRequest.dry = false; Object.assign(j.quote, { depositAddress: t1, deadline: new Date(Date.parse(b.deadline) + 3 * 864e5).toISOString() }); j.quote.timeWhenInactive = j.quote.deadline; alter(j); j.signature = signed(j); after(j); }
      real.push({ asked: b, answer: j });
      return r.fulfill({ response: res, body: JSON.stringify(j) });
    });
    await pg.goto(url, { waitUntil: 'domcontentloaded' });
    await pg.fill('#ua', OURS.ua); await pg.fill('#pay-to', TO); await pg.fill('#pay-amount', amount); await pg.fill('#pay-refund', refund);
    await pg.click('#pay-btn'); await payDone(pg);
    await before(pg); const asked0 = await pg.evaluate(() => window.__asked.length); const button = !!(await pg.$('#pay-send'));
    if (press && button) {
      await pg.evaluate((m) => { window.__mode = m; }, mode); await pg.click('#pay-send');
      if (mode === 'hold') await pg.waitForFunction(() => window.__release, null, { timeout: 30000 });
      else await pg.waitForFunction(() => { const b = document.getElementById('pay-send'); return !b || !b.disabled; }, null, { timeout: 30000 }).catch(() => {});
    }
    return { pg, errs, real, before: asked0, button, msg: (await pg.$('#pay-msg')) ? await pg.textContent('#pay-msg') : await pg.textContent('#pay-last'), asked: await pg.evaluate(() => window.__asked) };
  };
  const sends = (r) => r.asked.filter((x) => x.method === 'zcash_sendTransaction');
  if (part(4)) {
    const r = await local({ live: true }); const { pg } = r; const q = r.real[0]?.answer.quote;
    ok('pay, local: the button appears after a practice quote, and no wallet was asked until then', r.button && r.before === 0);
    ok('pay, local: one real quote is asked, its real signature is accepted, same receiver, amount and refund', r.real.length === 1 && payLike(r.real[0].asked, false, '5', ua) && !r.real[0].asked.connectedWallets);
    ok("pay, local: the wallet is asked zcash_requestAccounts, then one zcash_sendTransaction: the quote's t1 address, its ZEC, shielded", r.asked.map((x) => x.method).join(' ') === 'zcash_requestAccounts zcash_sendTransaction' && JSON.stringify(sends(r)[0].params) === JSON.stringify([{ to: q.depositAddress, amount: zec(q.amountIn), fundingSource: 'shielded' }]), JSON.stringify(sends(r)[0]?.params));
    await pg.waitForFunction(() => document.querySelector('#pay-status .badge'), null, { timeout: 15000 }).catch(() => {});
    const st = (await pg.textContent('#pay-status')) ?? '';
    ok('pay, local: shows the Zcash transaction, then 1Click\'s status with the USDT transaction; the button is gone', (await pg.getAttribute('#pay-last-msg a', 'href')) === `https://cipherscan.app/tx/${TXID}` && /SUCCESS/.test(st) && /Paid out: 5\.0 USDT/.test(st) && /USDT to the receiver/.test(st) && (await pg.getAttribute('#pay-status a', 'href')) === `https://bscscan.com/tx/${FAKE_HASH}` && !(await pg.$('#pay-send')), `${r.msg} | ${st}`);
    ok('pay, local: no script errors', r.errs.length === 0, r.errs.join(' | '));
    await pg.locator('#pay').screenshot({ path: `${shots}1280-pay-local.png` });
    await pg.click('#pay-noir'); await pg.waitForFunction(() => document.getElementById('pay-noir-msg').textContent, null, { timeout: 5000 });
    ok("pay, local: \"Take it from NoirWallet\" takes the account that is not the slot's", (await pg.inputValue('#pay-refund')) === ua && /"Second"/.test(await pg.textContent('#pay-noir-msg')), await pg.textContent('#pay-noir-msg'));
    await pg.close();
  }
  if (part(4)) {
    const r = await local({ mode: 'reject' });
    ok('pay, local: declined in the wallet: says nothing was sent, the button stays', /declined\. Nothing was sent/.test(r.msg) && !!(await r.pg.$('#pay-send')), r.msg); await r.pg.close();
    const f = await local({ mode: 'fail' });
    ok('pay, local: an error after the wallet was asked: warns that the ZEC may have left, no second try, status shown', /may have left all the same/.test(f.msg) && f.msg.includes(t1) && !(await f.pg.$('#pay-send')) && await f.pg.isVisible('#pay-status') && sends(f).length === 1, f.msg); await f.pg.close();
    const nd = await local({ mode: 'node' });
    ok('pay, local: "rejected by the node" is not taken for a no of the user', /may have left all the same/.test(nd.msg) && !/Nothing was sent/.test(nd.msg) && !(await nd.pg.$('#pay-send')), nd.msg); await nd.pg.close();
    const o = await local({ refund: 'u10u0yea2tjss4yz2y5wzpdz9mrclsdvqvkm2nkpjmz3m2hpttmm8vlucatg2d50vly2lvf7nyzknh7szutefwp8dltcz0ys649y4acyme' });
    ok('pay, local: a refund address that is not in the wallet: stops before a real quote', /not one of the accounts/.test(o.msg) && o.real.length === 0 && sends(o).length === 0, o.msg); await o.pg.close();
    const th = await local({ amount: '5' }); await th.pg.fill('#pay-amount', '25,000'); await th.pg.click('#pay-btn'); await th.pg.waitForTimeout(300);
    ok('pay, local: "25,000" is not taken for 25', /A thousand or a fraction/.test(await th.pg.textContent('#pay-amount-msg')) && !(await th.pg.$('#pay-send'))); await th.pg.close();
    const big = await local({ amount: '26' });
    ok('pay, local: more than 25 USDT: no pay button', !big.button && /at most 25 USDT/.test(await big.pg.textContent('#pay-next'))); await big.pg.close();
  }
  // While the wallet is open: the form is locked, a reload remembers the payment, and nothing leads to a second one.
  if (part(4)) {
    const WAIT = { status: 'PENDING_DEPOSIT', updatedAt: '2026-12-24T12:00:00.000Z', swapDetails: {} };
    const r = await local({ mode: 'hold', status: WAIT }); const { pg } = r;
    ok('pay, local: while the wallet is open the form is locked', (await pg.$$eval('#pay-form input, #pay-form textarea, #pay-form button, #pay-send', (xs) => xs.every((x) => x.disabled))) && sends(r).length === 1);
    await pg.reload({ waitUntil: 'domcontentloaded' }); await pg.waitForSelector('#pay-last:not([hidden])', { timeout: 5000 });
    ok('pay, local: after a reload the page still shows the payment, its address and a warning', (await pg.textContent('#pay-last')).includes(t1) && /no answer yet.*may have left/.test(await pg.textContent('#pay-last-msg')), await pg.textContent('#pay-last-msg'));
    await pg.fill('#pay-to', TO); await pg.fill('#pay-refund', ua); await pg.click('#pay-btn'); await payDone(pg); await pg.click('#pay-send');
    await pg.waitForFunction(() => /not finished/.test(document.getElementById('pay-msg').textContent), null, { timeout: 15000 }).catch(() => {});
    ok('pay, local: no second payment while the first is open', /not finished/.test(await pg.textContent('#pay-msg')) && (await pg.evaluate(() => window.__asked.filter((x) => x.method === 'zcash_sendTransaction').length)) === 0);
    await pg.click('#pay-forget'); ok('pay, local: the visitor can put it away', await pg.isHidden('#pay-last')); await pg.close();
    const s = await local({ press: false }); await s.pg.route('https://1click.chaindefuser.com/v0/quote', async (x) => { await new Promise((go) => setTimeout(go, 700)); await x.fallback(); });
    await s.pg.click('#pay-btn'); await s.pg.waitForTimeout(150); await s.pg.fill('#pay-to', ACCOUNT); await s.pg.waitForFunction(() => !document.getElementById('pay-btn').disabled, null, { timeout: 30000 });
    ok('pay, local: a receiver changed while the quote was on its way: no quote and no button for the old one', await s.pg.isHidden('#pay-out') && !(await s.pg.$('#pay-send'))); await s.pg.close();
  }
  // What the real extension says (NoirWallet 2.3.0, seen Dec 24), the browser's storage, a second tab, days later.
  if (part(4)) {
    const lastMsg = (r) => r.pg.textContent('#pay-last-msg'); const PENDING = { status: 'PENDING_DEPOSIT', updatedAt: '2026-12-24T12:00:00.000Z', swapDetails: {} };
    for (const [name, mode] of [['no answer for five minutes', 'say:Noir Wallet request timed out.'], ["a hardware wallet's tab closed", 'say:User cancelled the transaction'], ['an answer without a transaction id', 'noid']]) {
      const r = await local({ mode, status: PENDING });
      ok(`pay, local: ${name}: the ZEC may have left, no second try`, /may have left all the same.*window that is still open/.test(await lastMsg(r)) && !/\.\./.test(await lastMsg(r)) && !(await r.pg.$('#pay-send')) && r.errs.length === 0, await lastMsg(r)); await r.pg.close();
    }
    const u = await local({ mode: 'say:User cancelled the unlock request.' });
    ok('pay, local: the wallet was locked and stayed locked: declined, nothing sent, nothing remembered', /declined\. Nothing was sent/.test(u.msg) && await u.pg.isHidden('#pay-last') && !(await u.pg.$eval('#pay-btn', (b) => b.disabled)), u.msg); await u.pg.close();
    const full = (room) => (pg) => pg.evaluate((left) => { let size = 6e6; let s = ''; while (size >= 1) { try { localStorage.setItem('fill', s + 'a'.repeat(size)); s += 'a'.repeat(size); } catch { size = Math.floor(size / 2); } } localStorage.setItem('fill', s.slice(left)); }, room);
    const f = await local({ before: full(0) });
    ok('pay, local: no room in the browser to write the payment down: stops before the wallet is asked, the form is free again', /^Not sent: this browser has no room/.test(f.msg) && sends(f).length === 0 && !(await f.pg.$eval('#pay-to', (b) => b.disabled)) && !(await f.pg.$eval('#pay-send', (b) => b.disabled)) && f.errs.length === 0, f.msg); await f.pg.close();
    const n = await local({ before: full(1100), mode: 'say:Broadcast failed. '.padEnd(230, 'x'), status: PENDING });
    ok('pay, local: storage nearly full: the answer of the wallet still fits', sends(n).length === 1 && JSON.parse(await n.pg.evaluate(() => localStorage.getItem('mailslot-last-payment')))?.state === 'unsure' && n.errs.length === 0, (await lastMsg(n)).slice(0, 90)); await n.pg.close();
    const b = await browser.newContext(); await b.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Access is denied for this document.', 'SecurityError'); } }); });
    const bl = await local({ context: b }); ok('pay, local: storage blocked: stops before the wallet is asked, and says why', /^Not sent: this browser lets the page store nothing/.test(bl.msg) && sends(bl).length === 0 && bl.errs.length === 0, bl.msg); await b.close();

    const both = await browser.newContext(); const two = await local({ context: both, press: false, status: PENDING }); const one = await local({ context: both, mode: 'hold', status: PENDING });
    await two.pg.waitForSelector('#pay-last:not([hidden])', { timeout: 5000 }).catch(() => {}); const shown = await two.pg.isVisible('#pay-last');
    await two.pg.click('#pay-send'); await two.pg.waitForFunction(() => /not finished/.test(document.getElementById('pay-msg').textContent), null, { timeout: 15000 }).catch(() => {});
    ok('pay, local: a second tab with a quote of its own shows the open payment and starts none', shown && (await two.pg.evaluate(() => window.__asked.length)) === 0 && sends(one).length === 1, await two.pg.textContent('#pay-msg'));
    await one.pg.evaluate(() => { window.__mode = 'reject'; window.__release(); }); await two.pg.waitForSelector('#pay-last', { state: 'hidden', timeout: 5000 }).catch(() => {});
    ok('pay, local: declined in the first tab: the second forgets it too', await two.pg.isHidden('#pay-last')); await both.close();

    const old = { deposit: t1, to: TO, amount: '5', zec: '0.0066', at: new Date(Date.now() - 6 * 864e5).toISOString(), state: 'asked' }; const put = (pg) => pg.evaluate((x) => { localStorage.setItem('mailslot-last-payment', JSON.stringify(x)); }, old);
    const d = await local({ before: put, status: PENDING }); ok('pay, local: a payment six days old that nobody closed still blocks', /not finished/.test(d.msg) && sends(d).length === 0, d.msg);
    await d.pg.unroute('https://1click.chaindefuser.com/v0/status**'); await d.pg.route('https://1click.chaindefuser.com/v0/status**', (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(DONE) })); await d.pg.reload({ waitUntil: 'domcontentloaded' });
    await d.pg.waitForFunction(() => /SUCCESS/.test(localStorage.getItem('mailslot-last-payment')), null, { timeout: 10000 }).catch(() => {}); await d.pg.fill('#pay-to', TO); await d.pg.fill('#pay-refund', ua); await d.pg.click('#pay-btn'); await payDone(d.pg); await d.pg.click('#pay-send'); await d.pg.waitForFunction(() => window.__asked.some((x) => x.method === 'zcash_sendTransaction'), null, { timeout: 30000 }).catch(() => {});
    ok('pay, local: once 1Click reports its end, the next payment is free', (await d.pg.evaluate(() => window.__asked.filter((x) => x.method === 'zcash_sendTransaction').length)) === 1); await d.pg.close();

    const sl = await local({ before: (pg) => pg.fill('#ua', ua) }); ok("pay, local: the refund address becomes the slot's after the quote: refused, no wallet asked", /slot form has changed/.test(sl.msg) && sl.asked.length === 0, sl.msg); await sl.pg.close();
    const z = await local({ before: (pg) => pg.route('https://bsc-rpc.publicnode.com/**', (r) => (r.request().postData().includes('0x3850c7bd') ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, result: `0x${'0'.repeat(448)}` }) }) : r.continue())) });
    ok('pay, local: a pool without a price stops the payment instead of waving it through', /cannot serve as a check/.test(z.msg) && sends(z).length === 0, z.msg); await z.pg.close();
  }
  if (part(4)) {
    const r = await local({ after: (j) => { j.quote.depositAddress = 't1cNWxhN6nAu3bX9S2KxqTcDKxgWmRiQtgn'; } });
    ok('pay, local: the t1 address swapped after 1Click signed: refused', /signature does not match/.test(r.msg) && sends(r).length === 0, r.msg); await r.pg.close();
  }
  if (part(4)) {
    // Both quotes ask for 100 times the ZEC and call it 5 dollars, signed: only the price from BNB Chain gives it away.
    const pg = await browser.newPage(); const hundred = (j) => { for (const k of ['amountIn', 'minAmountIn']) j.quote[k] = String(BigInt(j.quote[k]) * 100n); };
    await pg.addInitScript(ourKey, pub); await pg.addInitScript(noirStandIn, [OURS.ua, ua, TXID]);
    await pg.route('https://1click.chaindefuser.com/v0/quote', async (r) => { const b = r.request().postDataJSON(); const res = await r.fetch({ postData: JSON.stringify({ ...b, dry: true }) }); const j = await res.json(); hundred(j); if (!b.dry) { j.quoteRequest.dry = false; Object.assign(j.quote, { depositAddress: t1, deadline: new Date(Date.now() + 3 * 864e5).toISOString() }); j.quote.timeWhenInactive = j.quote.deadline; j.signature = signed(j); } return r.fulfill({ response: res, body: JSON.stringify(j) }); });
    await pg.goto(url, { waitUntil: 'domcontentloaded' }); await pg.fill('#pay-to', TO); await pg.fill('#pay-refund', ua); await pg.click('#pay-btn'); await payDone(pg); await pg.click('#pay-send');
    await pg.waitForFunction(() => /^Not sent/.test(document.getElementById('pay-msg').textContent), null, { timeout: 30000 }).catch(() => {}); const m = await pg.textContent('#pay-msg');
    ok('pay, local: 100 times the ZEC with an honest look and a signature: refused by the price on BNB Chain', /worth .* on PancakeSwap/.test(m) && (await pg.evaluate(() => window.__asked.every((x) => x.method !== 'zcash_sendTransaction'))), m); await pg.close();
  }
  if (part(4)) for (const [name, alter, re] of [
    ['an old quote', (j) => { j.quoteRequest.deadline = j.quote.deadline = '2026-12-24T10:00:00.000Z'; j.timestamp = '2026-12-24T09:00:00.000Z'; }, /deadline/],
    ['an old answer', (j) => { j.timestamp = new Date(Date.now() - 600e3).toISOString(); }, /answer is old/],
    ['another receiver', (j) => { j.quoteRequest.recipient = ACCOUNT; }, /recipient/],
    ['another refund address', (j) => { j.quoteRequest.refundTo = OURS.ua; }, /refundTo/],
    ['less USDT', (j) => { j.quote.amountOut = String(parseEther('4.9')); }, /amountOut/],
    ['a partner fee', (j) => { j.quoteRequest.appFees = [{ recipient: 'x.near', fee: 100 }]; }, /appFees/],
    ['a t1 address with a wrong checksum', (j) => { j.quote.depositAddress = t1.slice(0, -1) + (t1.endsWith('2') ? '3' : '2'); }, /depositAddress/],
    ['4 percent more ZEC than the practice quote', (j) => { j.quote.amountIn = String(BigInt(j.quote.amountIn) * 104n / 100n); }, /more than 3 percent/],
    ['a bad price', (j) => { j.quote.amountInUsd = '6.5'; }, /price is bad/],
    ['a bad price and a lie about both dollar values', (j) => { j.quote.amountInUsd = '51'; j.quote.amountOutUsd = '50'; }, /price is bad/],
  ]) {
    const r = await local({ alter });
    ok(`pay, local: 1Click answers with ${name}: refused before the wallet is asked to pay`, re.test(r.msg) && /^Not sent/.test(r.msg) && r.real.length === 1 && sends(r).length === 0, r.msg); await r.pg.close();
  }

  // ---------- "Run it yourself": site/serve.mjs with Node alone ----------
  if (part(3)) {
    const port = 20000 + (process.pid % 20000);
    const child = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const up = await new Promise((go) => { child.stdout.once('data', (d) => go(String(d))); child.once('exit', () => go('')); setTimeout(() => go(''), 10000); });
      const at = `http://127.0.0.1:${port}/mailslot/`; const src = await readFile(new URL('./serve.mjs', import.meta.url), 'utf8');
      const get = (f, headers = {}) => fetch(at + f, { headers }); const page1 = await get(''); const video = await readFile(join(dist, 'clip.mp4'));
      const loopback = await readFile(new URL('./loopback.mjs', import.meta.url), 'utf8');
      const builtins = code => [...code.matchAll(/from '([^']+)'/g)].every((x) => x[1].startsWith('node:'));
      ok("serve.mjs: starts with Node's own modules alone and serves the built page", up.includes(`http://localhost:${port}/mailslot/`) && page1.status === 200 && (await page1.text()) === await readFile(join(dist, 'index.html'), 'utf8') && builtins(src.replace("from './loopback.mjs'",'')) && builtins(loopback), up.trim());
      const kinds = {}; for (const f of ['proof.html', 'app.js', 'style.css', 'card.png', 'clip.jpg', 'clip.mp4', 'licenses.txt']) { const x = await get(f); kinds[f] = `${x.status} ${x.headers.get('content-type')}`; await x.arrayBuffer(); }
      ok('serve.mjs: every file with its type', kinds['clip.mp4'] === '200 video/mp4' && kinds['clip.jpg'] === '200 image/jpeg' && kinds['card.png'] === '200 image/png' && kinds['app.js'] === '200 text/javascript' && Object.values(kinds).every((k) => k.startsWith('200 ') && !/octet/.test(k)), JSON.stringify(kinds));
      const part = await get('clip.mp4', { range: 'bytes=0-1' }); const rest = await get('clip.mp4', { range: 'bytes=1000-' }); const past = await get('clip.mp4', { range: `bytes=${video.length}-` }); const back = await get('clip.mp4', { range: 'bytes=5-2' });
      ok('serve.mjs: answers in parts, which Safari needs to play the clip', part.status === 206 && part.headers.get('content-range') === `bytes 0-1/${video.length}` && Buffer.from(await part.arrayBuffer()).equals(video.subarray(0, 2)) && rest.status === 206 && Buffer.from(await rest.arrayBuffer()).equals(video.subarray(1000)) && past.status === 200 && back.status === 200);
      ok('serve.mjs: nothing outside site/dist, and an address like // does not stop it', (await get('..%2fserve.mjs')).status === 400 && (await fetch(`http://127.0.0.1:${port}//`)).status === 400 && (await get('nothing.txt')).status === 404);
    } finally { child.kill(); }
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
process.exit(results.every(Boolean) ? 0 : 1);
