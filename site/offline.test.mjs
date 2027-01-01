// node --test site/offline.test.mjs
// Exercise the prebuilt page and SDK from a clone. No npm, keys, sockets or browser.
// The small DOM below only implements the events and properties these checks use.
// RPC replies are fixtures. Solidity tests cover the actual contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const html = read('dist/index.html');
const checks = read('dist/checks.html');
const bundle = read('dist/app.js');
const ua = read('../test/ua.txt').trim();
// The shape of 1Click's answer, with made-up numbers and no signature that would hold.
const made = { timestamp: '2026-12-22T20:16:29.000Z', signature: `ed25519:${'2'.repeat(86)}`, quote: { amountIn: '50000000000000000', amountInFormatted: '0.05', amountInUsd: '30.000000000000',
  minAmountIn: '50000000000000000', amountOut: '4230000', amountOutFormatted: '0.0423', amountOutUsd: '29.610000000000', minAmountOut: '4145400', timeEstimate: 150, refundFee: '200000000000000', withdrawFee: '32000',
  deadline: '2026-12-25T20:36:29.000Z', timeWhenInactive: '2026-12-25T20:36:29.000Z', depositAddress: '0x4444444444444444444444444444444444444444' } };
const zero = '0x' + '0'.repeat(40);
const mine = '0x' + '1'.repeat(40);
const example = '0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6';
// V2 CREATE2 results for the test UA with three backup choices, and for the demo pair.
const noBackup = '0x528eCc714DFEfa71CcA5CDb79032fbdf5De0D69f';
const ownBackup = '0x81951798595cd39994BA24FE2d7D2C35a548772f';
const mixed = '0x7e2a8226bC636A6B558d247d0644afe654C0e6e3';
const demo = '0x228Ad8306884C4fE019DcAb68827F283B8909672';
const word = (address) => '0x' + address.slice(2).padStart(64, '0');
const reply = (value) => ({ ok: true, json: async () => value });

class Element {
  constructor() {
    this.dataset = {}; this.style = {}; this.value = ''; this.listeners = {}; this.children = [];
    this.hidden = false; this.disabled = false;
    const tokens = new Set();
    this.classList = { add: name => tokens.add(name), remove: name => tokens.delete(name), contains: name => tokens.has(name) };
  }
  setAttribute(name, value) { this[name] = name === 'hidden' ? true : value; }
  get textContent() { return this.children.map((x) => x.textContent ?? x).join(''); }
  set textContent(value) { this.replaceChildren(value); }
  append(...children) { this.children.push(...children); }
  prepend(...children) { this.children.unshift(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(event, fn) { (this.listeners[event] ??= []).push(fn); }
  scrollIntoView() {}
  focus() {}
  find(id) {
    if (this.id === id) return this;
    for (const child of this.children) {
      const el = child.find?.(id);
      if (el) return el;
    }
  }
}

function page(options = {}) {
  const root = new Element();
  for (const [, attrs, id, text] of (options.checks ? checks : html).matchAll(/<[a-z0-9]+\b([^>]*?\bid="([^"]+)"[^>]*)>([^<]*)/g)) {
    const e = new Element(); e.id = id; e.textContent = text.trim();
    e.value = /\bvalue="([^"]*)"/.exec(attrs)?.[1] ?? '';
    e.defaultValue = e.value;
    if (id === 'once-coin') e.value = 'USDT';
    e.hidden = /\bhidden\b/.test(attrs); e.disabled = /\bdisabled\b/.test(attrs);
    // The local page moves the public receipt behind the invoice.
    e.before = node => {
      const i = root.children.indexOf(node);
      assert.ok(i >= 0);
      root.children.splice(i, 1);
      root.children.splice(root.children.indexOf(e), 0, node);
    };
    root.append(e);
  }
  const el = (id) => root.find(id);
  const fire = async (id, event = 'click') => {
    assert.ok(el(id)?.listeners[event], `missing ${event} handler on ${id}`);
    assert.ok(!el(id).disabled, `${id} is disabled`);
    for (const fn of el(id).listeners[event]) await fn({ preventDefault() {} });
    await setImmediate(); // allow async work started by submit handlers to settle
  };
  const type = (id, value) => { el(id).value = value; return fire(id, 'input'); };
  const calls = [], slots = [], quotes = [], wallet = [];
  const zcash = { on() {}, removeListener() {}, async request({ method, params }) {
    wallet.push(method);
    if (method === 'zcash_requestAccounts') return options.accounts?.() ?? { shielded: ua };
    if (method === 'zcash_sendTransaction' && options.send) return options.send(params);
    throw new Error('No wallet operation allowed');
  } };
  async function fetch(url, { body } = {}) {
    if (url.endsWith('/run')) return reply({ now: Date.now(), ...options.live?.(body && JSON.parse(body)) });
    if (url.includes('/status?')) return reply(options.status ?? { status: 'SUCCESS', swapDetails: {} });
    const b = JSON.parse(body);
    if (url.endsWith('/quote')) {
      quotes.push(b);
      if (options.quote) return options.quote(b);
      if (b.swapType === 'EXACT_INPUT') {
        // A shape for ABI encoding only. The simulated node supplies the call result.
        return reply({ ...made, quoteRequest: b, quote: { ...made.quote, amountIn: b.amount } });
      }
      assert.equal(b.dry, true);
      return reply({ timestamp: new Date().toISOString(), quoteRequest: b, quote: {
        amountOut: b.amount, minAmountOut: b.amount, amountIn: '610000', minAmountIn: '605000',
        amountInUsd: '5.01', refundFee: '1000', timeEstimate: 120,
      } });
    }
    if (b.method === 'eth_getBalance') return reply({ result: options.balance ?? '0x0' });
    if (b.method === 'eth_getCode') return reply({ result: '0x' });
    if (b.method === 'eth_blockNumber') return reply({ result: '0x1234567' });
    assert.equal(b.method, 'eth_call');
    const data = b.params[0].data;
    if (data.startsWith('0x70a08231')) return reply({ result: word(b.params[0].to.toLowerCase().startsWith('0x55d3') ? options.usdt ?? '0x0' : '0x0') });
    if (data === '0x3850c7bd') return reply({ result: word(options.pool ?? '0x1') });
    if (data.startsWith('0x41e42535')) {
      const backup = '0x' + data.slice(98, 138).toLowerCase();
      const recipient = Buffer.from(data.slice(202), 'hex').toString().replace(/\0+$/, '');
      slots.push({ recipient, backup });
      if (options.lookup) return options.lookup(recipient, backup);
      const slot = recipient !== ua ? demo : backup === zero ? noBackup : backup === mine ? ownBackup : mixed;
      return reply({ result: word(slot) });
    }
    calls.push(b.params);
    if (options.simulate) return options.simulate(calls.length);
    return calls.length % 2 ? reply({ result: word(demo) }) : reply({ error: { data: '0xa72952d8' } });
  }
  const window = { addEventListener() {}, noirwallet: { isNoirWallet: true, zcash }, ethereum: options.eth };
  const document = { readyState: 'complete', createElement: () => new Element(), getElementById: el,
    querySelectorAll: (selector) => selector.startsWith('#pay-form ')
      ? ['pay-to','pay-refund','pay-amount','pay-noir','pay-btn','pay-example','pay-forget'].map(el) : [] };
  runInNewContext(options.bundle ?? bundle, {
    window, document, fetch, location: { hostname: options.host ?? 'localhost', search: '' },
    localStorage: options.storage ?? { getItem() { return null; } },
    URLSearchParams, Uint8Array, TextEncoder, TextDecoder, crypto: options.crypto ?? crypto, AbortSignal,
    setTimeout: options.timer ?? setTimeout, clearTimeout, setInterval() {}, console,
  }, { filename: 'site/dist/app.js' });
  return { el, type, fire, wallet, quotes, calls, slots, index: id => root.children.indexOf(el(id)) };
}

test('practice edits one draft using the invoice limits, without a wallet, quote or slot', async () => {
  const { fire, el, type, quotes, calls, wallet, slots } = page({ host: 'mailslot.test' });
  assert.equal(page().el('practice-start').hidden, true);
  assert.equal(el('practice-start').hidden, false);
  await fire('practice-start');
  assert.equal(el('practice-line').textContent, '5 USDT');
  await type('once-amount', '25.000001');
  assert.ok(el('practice-line').classList.contains('invalid'));
  assert.match(el('practice-line').textContent, /between 2 and 25/);
  await type('once-amount', '3.500000');
  el('once-coin').value = 'USDC';
  await fire('once-coin', 'change');
  await fire('practice-start');
  assert.equal(el('practice-line').textContent, '3.5 USDC');
  assert.equal(el('practice-line').classList.contains('invalid'), false);
  assert.ok(el('once-arm').disabled && el('once-terms').hidden && el('once-share').hidden);
  assert.deepEqual([quotes, calls, wallet, slots], [[], [], [], []]);
});

test('the public page leads with practice and replay, localhost leads with the invoice', () => {
  const web = page({ host: 'mailslot.test' });
  const local = page();
  for (const { index } of [web, local]) {
    for (const id of ['verify', 'receive', 'live-demo']) assert.ok(index(id) >= 0);
  }
  assert.ok(web.index('verify') < web.index('receive'));
  assert.ok(local.index('receive') < local.index('verify'));
  assert.ok(local.index('verify') < local.index('live-demo'));
});

for (const method of ['typing', 'NoirWallet']) {
  test(`after Try, ${method} selects a new recipient without borrowing our rescue address`, async () => {
    const examplePage = page({ checks: true });
    const { fire, el, type, slots, wallet } = page();
    await examplePage.fire('try-ours');
    assert.equal(examplePage.el('try-err').textContent, '');
    assert.match(examplePage.el('try-list').textContent, /refused, NotSigned/);
    if (method === 'typing') { await type('ua', ua); await fire('slot-form', 'submit'); }
    else await fire('noir-btn');
    assert.equal(el('slot-out').hidden, false, el('noir-msg').textContent || el('slot-err').textContent);
    assert.equal(el('slot-addr').textContent, noBackup, el('slot-label').textContent);
    assert.deepEqual(slots.at(-1), { recipient: ua, backup: zero });
    assert.deepEqual(wallet, method === 'typing' ? [] : ['zcash_requestAccounts']);
  });
}

test('Try on a public host preserves an existing slot and its chosen backup', async () => {
  const { type, fire, el, wallet } = page({ host: 'judge.invalid' });
  const trial = page({ host: 'judge.invalid', checks:true });
  const { slots, quotes, calls } = trial;
  await type('ua', ua); await type('backup', mine); await fire('slot-form', 'submit');
  assert.equal(el('slot-addr').textContent, ownBackup);
  await trial.fire('try-ours');
  assert.equal(slots.at(-1).backup, example.toLowerCase());
  assert.equal(quotes.at(-1).refundTo, demo.toLowerCase());
  assert.equal(calls.length, 2);
  assert.equal(el('backup').value, mine);
  assert.equal(el('ua').value, ua);
  assert.equal(el('slot-addr').textContent, ownBackup);
  assert.equal(el('slot-out').hidden, false);
  assert.deepEqual(wallet, []);
});

test('a failed sample lookup never populates the form', async () => {
  const { fire, el } = page({ checks:true, lookup() { throw new Error('node down'); } });
  await fire('try-ours');
  assert.match(el('try-err').textContent, /node down/);
  assert.equal(el('backup'), undefined);
  assert.equal(el('ua'), undefined);
  assert.equal(el('slot-out'), undefined);
});

test('an old form with our rescue address cannot label a visitor slot as theirs', async () => {
  const { fire, type, el, slots } = page();
  await type('backup', example.toLowerCase()); await type('ua', ua); await fire('slot-form', 'submit');
  assert.equal(el('slot-out').hidden, true);
  assert.match(el('backup-msg').textContent, /example backup/i);
  assert.deepEqual(slots, []);
});

test('a local practice example is never payable, even when the wallet supplies a refund later', async () => {
  const { fire, el, quotes, wallet } = page();
  await fire('pay-example');
  assert.equal(el('pay-out').hidden, false, el('pay-err').textContent);
  assert.match(el('pay-kv').textContent, /exactly 5 USDT/);
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0].recipient, el('ex-to').textContent);
  assert.equal(quotes[0].dry, true);
  assert.ok(!el('pay-send'), 'sample unexpectedly offers a payment');
  assert.equal(el('pay-to').value, '');
  assert.equal(el('pay-refund').value, '');
  await fire('pay-noir'); await fire('pay-form', 'submit');
  assert.equal(el('pay-refund').value, ua);
  assert.equal(quotes.length, 1);
  assert.ok(!el('pay-send'));
  assert.deepEqual(wallet, ['zcash_requestAccounts']);
});

test('Pay example preserves all three inputs and invalidates a prior payment button', async () => {
  const { fire, el, type, quotes } = page();
  await type('pay-to', mine); await type('pay-amount', '6'); await type('pay-refund', ua);
  await fire('pay-form', 'submit');
  assert.ok(el('pay-send'), el('pay-err').textContent);
  await fire('pay-example');
  assert.equal(el('pay-to').value, mine);
  assert.equal(el('pay-amount').value, '6');
  assert.equal(el('pay-refund').value, ua);
  assert.ok(!el('pay-send'));
  assert.match(el('pay-kv').textContent, /example/i);
  await fire('pay-form', 'submit');
  assert.ok(el('pay-send'));
  assert.deepEqual(quotes.map((q) => q.recipient), [mine, el('ex-to').textContent, mine]);
  assert.ok(quotes.every((q) => q.dry));
});

test('a wallet that added BNB Chain but stayed on another network is never asked to send', async () => {
  const asked = [];
  const eth = { async request({ method }) {
    asked.push(method);
    if (method === 'eth_requestAccounts') return [mine];
    if (method === 'eth_chainId') return '0x1';
    if (method === 'wallet_switchEthereumChain') throw Object.assign(new Error('unknown chain'), { code: 4902 });
    if (method === 'wallet_addEthereumChain') return null;
    throw new Error('unexpected ' + method);
  } };
  const { fire, el, type } = page({ eth, balance: '0x1', simulate: () => reply({ result: word(noBackup) }) });
  await type('ua', ua); await fire('slot-form', 'submit'); await fire('fwd-btn');
  await fire('send-btn');
  assert.ok(asked.includes('wallet_addEthereumChain'));
  assert.ok(!asked.includes('eth_sendTransaction'));
  assert.match(el('send-msg').textContent, /BNB Chain/);
});

test('a late connection to a gas wallet cannot forward a previous form', async () => {
  let release;
  const asked = [];
  const eth = { async request({ method }) {
    asked.push(method);
    if (method === 'eth_requestAccounts') return new Promise((ok) => { release = () => ok([mine]); });
    if (method === 'eth_chainId') return '0x38';
    throw new Error('unexpected ' + method);
  } };
  const { fire, el, type } = page({ eth, balance: '0x1', simulate: () => reply({ result: word(noBackup) }) });
  await type('ua', ua); await fire('slot-form', 'submit'); await fire('fwd-btn');
  const pending = fire('send-btn');
  await type('backup', mine);
  release(); await pending;
  assert.equal(el('fwd-out').hidden, true);
  assert.ok(!asked.includes('eth_sendTransaction'));
});

test('demo progress and receipt survive a refresh without attributing the payment or asking twice', async () => {
  const at = Date.parse('2026-12-27T23:55:35Z'), run = { n: 8, at, pay: { at }, forwards: [] };
  let posts = 0, current = { open: true };
  const writes = [];
  const opts = { host: 'judge.invalid', timer() {}, storage: { getItem() { return null; }, setItem(k) { writes.push(k); } },
    live(body) {
      if (!body) return current;
      posts++;
      current = { run };
      return { ...current, started: true };
    } };
  const first = page(opts);
  await setImmediate();
  await first.fire('live-btn');
  assert.equal(first.el('live-head').textContent, 'Payment 8, started by you · 2026-12-27 23:55:35 UTC');
  assert.equal(first.el('live-btn').disabled, true);
  assert.match(first.el('live-btn').textContent, /updates automatically/);

  const again = page(opts);
  await setImmediate();
  assert.equal(again.el('live-btn').textContent, 'Show payment progress');
  await again.fire('live-btn');
  assert.equal(again.el('live-btn').disabled, true);
  assert.equal(again.el('live-head').textContent, 'Payment 8 · 2026-12-27 23:55:35 UTC');

  const done = { ...run, end: { at: at + 100000, status: 'SUCCESS', zec: '0.002', usd: 1.7 },
    forwards: [{ at: at + 2000, deposit: demo, own: true }] };
  current = { last: done, why: 'gap', next: at + 1800000 };
  const last = page({ ...opts, status: { status: 'SUCCESS', updatedAt: '2026-12-27T23:57:15Z' } });
  await setImmediate();
  await last.fire('live-btn');
  assert.equal(last.el('live-btn').disabled, false);
  assert.equal(last.el('live-head').textContent, 'Payment 8 · 2026-12-27 23:55:35 UTC');
  assert.match(last.el('live-list').textContent, /1Click reported.*0[.]002 ZEC, 98 s after forwarding/);
  assert.match(last.el('live-now').textContent, /success 100 s after the start.*1[.]70 USD.*wallet credit can differ/);
  assert.doesNotMatch(last.el('live-now').textContent, /arrived|the same for any amount/);
  assert.match(last.el('live-shut').textContent, /2026-12-28 00:25:35 UTC/);
  assert.match(last.el('live-status').textContent, /2026-12-27 23:57:15 UTC/);
  assert.equal(posts, 1);
  assert.deepEqual(writes, []);
});

test('if status polling stops a visitor can check progress again without starting another payment', async () => {
  const queue = [];
  let offline = false, posts = 0;
  const { fire, el } = page({ host: 'judge.invalid', timer(f) { queue.push(f); }, live(body) {
    if (body) posts++;
    if (offline) throw Error('unreachable');
    return { run: { n: 3, at: Date.now() } };
  } });
  await setImmediate();
  await fire('live-btn');
  offline = true;
  for (let i = 0; i < 45 && queue.length; i++) { queue.shift()(); await setImmediate(); }
  assert.match(el('live-now').textContent, /does not answer/);
  assert.equal(el('live-btn').disabled, false);
  assert.equal(el('live-btn').textContent, 'Show payment progress');
  offline = false;
  await fire('live-btn');
  assert.equal(el('live-btn').disabled, true);
  assert.equal(posts, 0);
});

test('checking a funded slot just previews the quote, with no transfer or wallet request', async () => {
  const { el, fire, type, wallet } = page({ host: 'judge.invalid', balance: '0x1', simulate: () => reply({ result: word(noBackup) }) });
  await type('ua', ua);
  await fire('slot-form', 'submit');
  assert.equal(el('fwd-btn').textContent, 'Check forwarding quote');
  await fire('fwd-btn');
  assert.equal(el('fwd-btn').textContent, 'Check forwarding quote');
  assert.equal(el('fwd-label').textContent, 'Forwarding quote · nothing sent');
  assert.match(el('fwd-kv').textContent, /2026-12-22 20:16:29 UTC/);
  assert.ok(!el('send-btn'));
  await fire('quote-form', 'submit');
  assert.match(el('quote-kv').textContent, /2026-12-22 20:16:29 UTC/);
  assert.deepEqual(wallet, []);
});

test('an expired visitor turn offers no gas payment', async () => {
  const at = Date.now() - 150000, methods = [];
  const eth = { async request({ method }) { methods.push(method); } };
  let started;
  const { fire, el } = page({ host: 'judge.invalid', eth, timer() {}, live(body) {
    if (body) started = body;
    return started ? { started: !!body, run: { n: 9, at, hand: true, wait: 'hand', pay: { at }, forwards: [] } } : { open: true };
  } });
  await setImmediate();
  el('live-hand').checked = true;
  await fire('live-btn');
  assert.equal(started.hand, true);
  assert.equal(el('live-forward').hidden, true);
  assert.deepEqual(methods, []);
});

const hash = '0x' + '9'.repeat(64);
function walletOnBnb() {
  const submitted = [];
  return { submitted, async request({ method, params }) {
    if (method === 'eth_requestAccounts') return [mine];
    if (method === 'eth_chainId') return '0x38';
    if (method === 'eth_sendTransaction') { submitted.push(params[0]); return hash; }
    if (method === 'eth_getTransactionReceipt') return { status: '0x1', blockNumber: '0x1' };
    throw new Error('unexpected ' + method);
  } };
}

test('the public gas step only follows a local opt-in and a matching live turn', async () => {
  for (const optIn of [false, true]) {
    const at = Date.now(), eth = walletOnBnb();
    let posted, tick;
    const run = { n: 6, at, hand: true, wait: 'hand', pay: { at }, forwards: [] };
    const { el, fire, quotes, calls } = page({ host: 'judge.invalid', eth, usdt: '0x1bc16d674ec80000',
      timer(resume, ms) { if (ms === 2500) tick = resume; },
      live(body) {
        if (body) posted = body;
        return posted ? { started: !!body, run, payer: mine } : { open: true };
      } });
    await setImmediate();
    el('live-hand').checked = optIn;
    await fire('live-btn');
    assert.equal(posted.hand, optIn);
    assert.equal(el('live-forward').hidden, !optIn);
    await fire('live-forward');
    assert.equal(eth.submitted.length, Number(optIn), el('live-msg').textContent);
    if (!optIn) continue;
    // After the wallet replies there can still be no server-side forward.
    assert.equal(el('live-msg').textContent, '');
    assert.equal(el('live-forward').hidden, true);
    assert.equal(eth.submitted[0].value, '0x0');
    assert.equal(eth.submitted[0].data, calls[0][0].data);
    assert.equal(eth.submitted[0].to.toLowerCase(), calls[0][0].to.toLowerCase());
    assert.equal(quotes[0].refundTo, demo.toLowerCase());
    assert.deepEqual(quotes[0].connectedWallets, [mine]);
    assert.equal(BigInt(quotes[0].amount), 2n * 10n ** 18n);
    run.wait = undefined;
    run.forwards.push({ hash: '0x' + '1'.repeat(64), at: at + 5000, own: false });
    tick(); await setImmediate();
    assert.match(el('live-list').textContent, /another wallet/);
    run.forwards[0].hash = hash;
    tick(); await setImmediate();
    assert.match(el('live-list').textContent, /your wallet/);
    assert.equal(el('live-forward').hidden, true);
  }
});

test('the local gas request stays with the same coin and balance the user saw', async () => {
  for (const change of ['none', 'coin', 'amount']) {
    const eth = walletOnBnb();
    const opts = { eth, balance: '0x1', simulate: () => reply({ result: word(noBackup) }) };
    const { el, type, fire, calls } = page(opts);
    await type('ua', ua); await fire('slot-form', 'submit'); await fire('fwd-btn');
    if (change === 'coin') { opts.balance = '0x0'; opts.usdt = '0x20'; }
    if (change === 'amount') opts.balance = '0x2';
    await fire('send-btn');
    if (change !== 'none') {
      assert.equal(eth.submitted.length, 0, change);
      assert.match(el('send-msg').textContent, /changed/);
    } else {
      assert.equal(eth.submitted.length, 1, el('send-msg').textContent);
      assert.equal(eth.submitted[0].value, '0x0');
      assert.equal(eth.submitted[0].data, calls.at(-1)[0].data);
      assert.match(el('send-msg').textContent, /Mined/);
    }
  }
});

test('only a reply that names this slot counts as accepted by the contract', async () => {
  const dead = () => ({ ok: false, status: 503, json: async () => ({}) });
  for (const [answer, fine] of [[() => reply({ result: word(noBackup) }), true], [() => reply({ result: '0x' }), false], [() => reply({ result: null }), false], [() => reply({ result: word(demo) }), false], [dead, false]]) {
    const { fire, el, type } = page({ balance: '0x1', simulate: answer });
    await type('ua', ua); await fire('slot-form', 'submit'); await fire('fwd-btn');
    assert.equal(/The contract accepts this quote/.test(el('fwd-kv').textContent), fine);
    assert.equal(/gave no usable answer/.test(el('fwd-err').textContent), !fine);
    assert.doesNotMatch(el('fwd-kv').textContent, /Refused/);
  }
  const { fire, el, type } = page({ balance: '0x1', simulate: () => reply({ error: { message: 'execution reverted', data: '0xa72952d8' } }) });
  await type('ua', ua); await fire('slot-form', 'submit'); await fire('fwd-btn');
  assert.match(el('fwd-kv').textContent, /Refused/);
});
