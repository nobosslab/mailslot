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
const bundle = read('dist/app.js');
const ua = read('../test/ua.txt').trim();
const bnb = JSON.parse(read('../test/raw-bnb.json'));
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
    this.dataset = {}; this.value = ''; this.listeners = {}; this.children = [];
    this.hidden = false; this.disabled = false;
  }
  setAttribute(name, value) { this[name] = name === 'hidden' ? true : value; }
  get textContent() { return this.children.map((x) => x.textContent ?? x).join(''); }
  set textContent(value) { this.replaceChildren(value); }
  append(...children) { this.children.push(...children); }
  prepend(...children) { this.children.unshift(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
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
  for (const [, attrs, id, text] of html.matchAll(/<[a-z0-9]+\b([^>]*?\bid="([^"]+)"[^>]*)>([^<]*)/g)) {
    const e = new Element(); e.id = id; e.textContent = text.trim();
    e.value = /\bvalue="([^"]*)"/.exec(attrs)?.[1] ?? '';
    e.hidden = /\bhidden\b/.test(attrs); e.disabled = /\bdisabled\b/.test(attrs);
    root.append(e);
  }
  const el = (id) => root.find(id);
  const fire = async (id, event = 'click') => {
    assert.ok(el(id)?.listeners[event], `missing ${event} handler on ${id}`);
    assert.ok(!el(id).disabled, `${id} is disabled`);
    await el(id).listeners[event]({ preventDefault() {} });
    await setImmediate(); // allow async work started by submit handlers to settle
  };
  const type = (id, value) => { el(id).value = value; return fire(id, 'input'); };
  const calls = [], slots = [], quotes = [], wallet = [];
  const zcash = { on() {}, removeListener() {}, async request({ method }) {
    wallet.push(method);
    if (method === 'zcash_requestAccounts') return options.accounts?.() ?? { shielded: ua };
    throw new Error('No wallet operation allowed');
  } };
  async function fetch(url, { body } = {}) {
    if (url.endsWith('/run')) return reply({ now: Date.now() });
    const b = JSON.parse(body);
    if (url.endsWith('/quote')) {
      quotes.push(b);
      if (options.quote) return options.quote(b);
      if (b.swapType === 'EXACT_INPUT') return reply(bnb);
      assert.equal(b.dry, true);
      return reply({ timestamp: new Date().toISOString(), quoteRequest: b, quote: {
        amountOut: b.amount, minAmountOut: b.amount, amountIn: '610000', minAmountIn: '605000',
        amountInUsd: '5.01', refundFee: '1000', timeEstimate: 120,
      } });
    }
    if (b.method === 'eth_getBalance') return reply({ result: '0x0' });
    if (b.method === 'eth_getCode') return reply({ result: '0x' });
    if (b.method === 'eth_blockNumber') return reply({ result: '0x1234567' });
    assert.equal(b.method, 'eth_call');
    const data = b.params[0].data;
    if (data.startsWith('0x70a08231')) return reply({ result: word('0x0') });
    if (data === '0x3850c7bd') return reply({ result: word('0x1') });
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
  const window = { addEventListener() {}, noirwallet: { isNoirWallet: true, zcash } };
  const document = { readyState: 'complete', createElement: () => new Element(), getElementById: el, querySelectorAll: () => [] };
  runInNewContext(bundle, {
    window, document, fetch, location: { hostname: options.host ?? 'localhost', search: '' },
    localStorage: { getItem() { return null; } },
    URLSearchParams, Uint8Array, TextEncoder, TextDecoder, crypto, AbortSignal,
    setTimeout, clearTimeout, setInterval() {}, console,
  }, { filename: 'site/dist/app.js' });
  return { el, type, fire, wallet, quotes, calls, slots };
}

for (const method of ['typing', 'NoirWallet']) {
  test(`after Try, ${method} selects a new recipient without borrowing our rescue address`, async () => {
    const { fire, el, type, slots, wallet } = page();
    await fire('try-ours');
    assert.equal(el('try-err').textContent, '');
    assert.match(el('try-list').textContent, /refused, NotSigned/);
    if (method === 'typing') { await type('ua', ua); await fire('slot-form', 'submit'); }
    else await fire('noir-btn');
    assert.equal(el('slot-out').hidden, false, el('noir-msg').textContent || el('slot-err').textContent);
    assert.equal(el('slot-addr').textContent, noBackup, el('slot-label').textContent);
    assert.deepEqual(slots.at(-1), { recipient: ua, backup: zero });
    assert.deepEqual(wallet, method === 'typing' ? [] : ['zcash_requestAccounts']);
  });
}

test('Try on a public host preserves an existing slot and its chosen backup', async () => {
  const { fire, type, el, slots, quotes, calls, wallet } = page({ host: 'judge.invalid' });
  await type('ua', ua); await type('backup', mine); await fire('slot-form', 'submit');
  assert.equal(el('slot-addr').textContent, ownBackup);
  await fire('try-ours');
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
  const { fire, el } = page({ lookup() { throw new Error('node down'); } });
  await fire('try-ours');
  assert.match(el('try-err').textContent, /node down/);
  assert.equal(el('backup').value, '');
  assert.equal(el('ua').value, '');
  assert.equal(el('slot-out').hidden, true);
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
