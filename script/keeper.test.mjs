// node --experimental-vm-modules --test script/keeper.test.mjs
// Run the actual CLI, quote builder and log reader with fake viem, clock and HTTP.
// No real key, signer, ABI, socket, sleep or transfer. Node 20+.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as vm from 'node:vm';
import { ASSET, TOKEN } from './quote.mjs';

const address = (c) => '0x' + c.repeat(40);
const factory = address('f'), slot = address('e'), alice = address('a'), bob = address('b');
const coinOf = (map, token) => Object.keys(map).find((k) => map[k] === token);
const transfer = (from, value, blockNumber = 10000n, logIndex = 0, to = slot) =>
    ({ blockNumber, logIndex, args: { from, to, value } });
const files = Object.fromEntries(['keeper', 'slot', 'quote', 'history'].map((name) =>
    ['./' + name + '.mjs', readFileSync(new URL(name + '.mjs', import.meta.url), 'utf8')]));

async function run({ balances = {}, logs, outgoing, env = {}, failQuote, readError, receipt, passes = 1, simulated = slot,
    head = 10000n, submitError = false } = {}) {
    const quotes = [], writes = [], reads = [], ranges = [], outgoingRanges = [], messages = [], timers = [];
    const end = new Error('test completed');
    let pass = 1;
    const process = { env, argv: ['node', '/keeper.mjs', factory, 'test-recipient', bob], exitCode: 0 };
    const log = (...args) => messages.push(args.join(' '));
    const pub = {
        async getBlockNumber() { return head; },
        async getBalance() { return balances.BNB || 0n; },
        async readContract({ functionName, address, blockNumber }) {
            if (functionName === 'slotOf') return slot;
            assert.equal(functionName, 'balanceOf');
            const coin = coinOf(TOKEN, address);
            reads.push({ coin, blockNumber });
            if (readError === coin) throw new Error('balance read failed');
            return balances[coin] || 0n;
        },
        async getLogs({ address, fromBlock, toBlock, args }) {
            const out = args.from === slot;
            (out ? outgoingRanges : ranges).push([fromBlock, toBlock]);
            if (ranges.length + outgoingRanges.length > 20) throw new Error('too many reads');
            const coin = coinOf(TOKEN, address), fn = out ? outgoing : logs;
            const items = fn ? await fn({ fromBlock, toBlock, coin, pass }) : out ? [] : [transfer(alice, balances[coin], head)];
            return items.map((x) => ({ address, ...x }));
        },
        async simulateContract({ args }) {
            return { result: simulated, request: { coin: coinOf(TOKEN, args[2]) } };
        },
        async waitForTransactionReceipt({ hash }) {
            const state = typeof receipt === 'function' ? receipt(writes.at(-1)) : receipt;
            if (state === 'timeout') throw new Error('receipt timeout');
            if (state === 'absent') return null;
            const replacement = state === 'replacement';
            return { status: replacement ? 'success' : state ?? 'success', gasUsed: 1n, effectiveGasPrice: 1n,
                transactionHash: replacement ? '0x' + '9'.repeat(64) : hash };
        },
    };
    const wallet = { async writeContract({ coin }) {
        writes.push(coin);
        if (submitError) throw new Error('transport disconnected');
        return '0x' + '1'.repeat(64);
    } };
    const viem = {
        createPublicClient: () => pub, createWalletClient: () => wallet, http: () => ({}),
        erc20Abi: [], formatUnits: String, formatEther: String, parseAbiItem: String,
        isAddress: (a) => /^0x[0-9a-f]{40}$/i.test(a),
    };
    const context = vm.createContext({
        URL, AbortSignal, process, console: { log, warn: log, error: log },
        setTimeout(done, ms) { timers.push(ms); if (pass++ >= passes) throw end; done(); },
        async fetch(url, { body, signal }) {
            const q = JSON.parse(body);
            const coin = coinOf(ASSET, q.originAsset);
            quotes.push({ ...q, coin, signal });
            if (coin === failQuote) return { ok: false, json: async () => ({ message: 'amount too small' }) };
            const quote = { amountIn: q.amount, amountOutFormatted: '1', amountInUsd: '1', amountOutUsd: '1', depositAddress: address('d') };
            return { ok: true, json: async () => ({ quoteRequest: q, quote, signature: 'ed25519:1' }) };
        },
    });
    const stubs = {
        viem, 'viem/chains': { bsc: { id: 56 } }, 'viem/accounts': { privateKeyToAccount: () => ({ address: bob }) },
        'node:fs': { readFileSync: () => '{"abi":[]}' }, 'node:crypto': { createHash: null },
    };
    const cache = new Map();
    function module(id) {
        if (cache.has(id)) return cache.get(id);
        const values = stubs[id];
        const m = values
            ? new vm.SyntheticModule(Object.keys(values), function () {
                for (const [k, v] of Object.entries(values)) this.setExport(k, v);
            }, { context })
            : new vm.SourceTextModule(files[id], { context, identifier: id,
                initializeImportMeta(meta) { meta.url = new URL(id, 'file:///').href; } });
        cache.set(id, m);
        return m;
    }
    const main = module('./keeper.mjs');
    await main.link(module);
    let error = null;
    try { await main.evaluate(); } catch (e) { if (e !== end) { error = e; log(e.message); } }
    return { quotes, writes, reads, ranges, outgoingRanges, messages: messages.join('\n'), timers, failed: !!(error || process.exitCode) };
}

test('one shot tries the next balance after a refused quote and reports partial failure', async () => {
    const r = await run({ balances: { BNB: 1n, USDT: 20n }, env: { PAYERS: alice }, failQuote: 'BNB' });
    assert.deepEqual(r.writes, ['USDT'], r.messages);
    assert.equal(r.failed, true);
    assert.match(r.messages, /BNB.*amount too small/);
});

test('two WATCH passes with a bad USDT quote can still forward USDC', async () => {
    const r = await run({ balances: { USDT: 1n, USDC: 25n }, failQuote: 'USDT', passes: 2, env: { WATCH: '60' } });
    assert.deepEqual(r.writes, ['USDC', 'USDC'], r.messages); // fixture restores the balance each pass
    assert.deepEqual(r.timers, [60000, 60000]);
});

test('one failed balance read does not stop another token', async () => {
    const r = await run({ balances: { USDC: 25n }, readError: 'USDT' });
    assert.deepEqual(r.writes, ['USDC'], r.messages);
    assert.equal(r.failed, true);
});

test('no quote for unnamed BNB, an unreadable history, or a partial payer list', async () => {
    const r = await run({ balances: { BNB: 7n, USDT: 25n, USDC: 30n }, logs({ coin, toBlock }) {
        if (coin === 'USDT' && toBlock === 10000n) return [transfer(alice, 20n)];
        throw new Error('logs unavailable');
    } });
    assert.equal(r.quotes.length, 0, r.messages);
    assert.deepEqual(r.writes, []);
    assert.equal(r.failed, true);
    assert.match(r.messages, /PAYERS/);
});

test('only positive transfers for the current balance, on the same block as the balance', async () => {
    const r = await run({ balances: { USDT: 25n }, logs: () => [
        transfer(address('c'), 500n, 9998n), transfer(bob, 20n, 9999n),
        transfer(alice, 5n, 10000n, 1), transfer(address('d'), 0n, 10000n, 2),
    ] });
    assert.deepEqual(r.writes, ['USDT'], r.messages);
    assert.deepEqual(r.quotes[0].connectedWallets.sort(), [alice, bob]);
    assert.equal(r.reads.find((x) => x.coin === 'USDT').blockNumber, 10000n);
    assert.equal(r.ranges.length, 1);
    assert.ok(r.quotes[0].signal instanceof AbortSignal);
});

test('LOOKBACK stops at its boundary, including the last partial chunk', async () => {
    const r = await run({ balances: { USDT: 3n }, env: { CHUNK: '3', LOOKBACK: '5' },
        logs: ({ toBlock }) => [transfer(alice, 1n, toBlock)] });
    assert.deepEqual(r.ranges, [[9998n, 10000n], [9996n, 9997n]]);
    assert.deepEqual(r.writes, []);
    assert.equal(r.failed, true);
});

test('a manually named BNB payer and fee go in the actual request', async () => {
    const env = { PAYERS: alice + ',' + alice, FEE_TO: 'test.near', FEE_BPS: '30' };
    const r = await run({ balances: { BNB: 12n }, env });
    assert.deepEqual(r.writes, ['BNB'], r.messages);
    assert.equal(r.failed, false);
    assert.deepEqual(r.quotes[0].connectedWallets, [alice]);
    assert.deepEqual(r.quotes[0].appFees, [{ recipient: 'test.near', fee: 30 }]);
    assert.equal(r.quotes[0].amount, '12');
    assert.equal(r.quotes[0].refundTo, slot);
    assert.equal(r.quotes[0].recipient, 'test-recipient');
    assert.equal(r.quotes[0].dry, false);
});

test('skip invalid settings before doing work or scheduling another pass', async () => {
    for (const env of [{ WATCH: 'NaN' }, { WATCH: 'Infinity' }, { WATCH: '2147484' },
        { CHUNK: '0' }, { LOOKBACK: '-1' }, { PAYERS: 'typo' }, { FEE_TO: 'test.near', FEE_BPS: '101' }]) {
        const r = await run({ env, balances: { USDT: 5n } });
        assert.ok(r.failed && !r.quotes.length && !r.writes.length && !r.timers.length, JSON.stringify(env));
    }
});

test('a reverted receipt is a failure, an uncertain receipt stops further writes', async () => {
    const reverted = await run({ balances: { USDT: 10n }, receipt: 'reverted' });
    assert.equal(reverted.failed, true, reverted.messages);
    const unsure = await run({ balances: { USDT: 10n, USDC: 10n }, receipt: 'timeout', passes: 2, env: { WATCH: '60' } });
    assert.deepEqual(unsure.writes, ['USDT']);
    assert.equal(unsure.failed, true);
});

test('an unexpected slot returned by the simulation blocks the write', async () => {
    const r = await run({ balances: { USDT: 15n }, simulated: address('3') });
    assert.deepEqual(r.writes, [], r.messages);
    assert.equal(r.failed, true);
});

test('a missing newest transfer cannot be replaced by an equal amount already forwarded', async () => {
    const r = await run({ balances: { USDT: 5n },
        logs: () => [transfer(alice, 5n, 9997n)],
        outgoing: () => [transfer(slot, 5n, 9998n, 0, address('3'))] });
    assert.deepEqual(r.writes, [], r.messages);
    assert.equal(r.quotes.length, 0);
    assert.equal(r.failed, true);
});

test('within one block, ignore old funds, self transfers and zeroes, and deduplicate senders', async () => {
    const self = transfer(slot, 99n, 10000n, 7);
    const r = await run({ balances: { USDT: 10n }, logs: () => [
        transfer(bob, 12n), transfer(alice, 6n, 10000n, 3), self,
        transfer(bob, 0n, 10000n, 4), transfer(alice, 4n, 10000n, 2),
    ], outgoing: () => [self, transfer(slot, 12n, 10000n, 1, bob)] });
    assert.deepEqual(r.writes, ['USDT'], r.messages);
    assert.deepEqual(r.quotes[0].connectedWallets, [alice]);
    assert.deepEqual(r.outgoingRanges, r.ranges);
});

test('an absent log page, wrong coin, duplicate, reordered boundary or missing log position fails closed', async () => {
    const a = transfer(alice, 5n);
    for (const lines of [
        [{ ...a, removed: true }], [{ ...a, address: TOKEN.USDC }], [a, a],
        [{ ...a, blockNumber: null }], [{ ...a, logIndex: null }], [{ ...a, logIndex: -1 }],
        [transfer(alice, 5n, 10001n)], [transfer(TOKEN.BNB, 5n)],
        [transfer(alice, 5n, 10000n, 1, bob)], [transfer(alice, 6n)],
    ]) {
        const r = await run({ balances: { USDT: 5n }, logs: () => lines.map((x) => ({ ...x })) });
        assert.ok(!r.writes.length && !r.quotes.length && r.failed, r.messages);
    }
    const noBoundary = await run({ balances: { USDT: 5n }, outgoing() { throw new Error('logs unavailable'); } });
    assert.ok(noBoundary.failed && noBoundary.quotes.length === 0);
});

test('both directions scan multiple pages and clamp the last one at genesis', async () => {
    const r = await run({ balances: { USDC: 7n }, head: 5n, env: { LOOKBACK: '12', CHUNK: '4' },
        logs: ({ toBlock }) => toBlock === 5n ? [transfer(bob, 4n, 5n)] : [transfer(alice, 3n, 0n)] });
    assert.deepEqual(r.ranges, [[2n, 5n], [0n, 1n]]);
    assert.deepEqual(r.outgoingRanges, r.ranges);
    assert.deepEqual(r.writes, ['USDC'], r.messages);
    assert.deepEqual(r.quotes[0].connectedWallets, [bob, alice]);
});

test('coin-specific lists take precedence and shared PAYERS is only a fallback', async () => {
    const r = await run({ balances: { BNB: 3n, USDT: 8n, USDC: 30n },
        env: { PAYERS: address('c'), PAYERS_BNB: alice, PAYERS_USDT: bob + ', ' + bob } });
    assert.deepEqual(r.writes, ['BNB', 'USDT', 'USDC'], r.messages);
    assert.deepEqual(r.quotes.map((q) => q.connectedWallets), [[alice], [bob], [alice]]);
    assert.equal(r.ranges.length, 1);
    const missing = await run({ balances: { USDC: 2n }, env: { PAYERS: bob },
        logs() { throw new Error('log history unavailable'); } });
    assert.deepEqual(missing.quotes[0].connectedWallets, [bob]);
    assert.match(missing.messages, /using the addresses in PAYERS/);
    const invalid = await run({ balances: { USDT: 1n }, env: { PAYERS_USDT: TOKEN.BNB } });
    assert.ok(invalid.failed && !invalid.quotes.length);
});

test('an unknown submission, replacement or malformed receipt cannot trigger another write', async () => {
    for (const arg of [{ submitError: true }, { receipt: 'replacement' }, { receipt: 'absent' }, { receipt: 'unknown' }]) {
        const r = await run({ ...arg, balances: { USDT: 5n, USDC: 3n }, env: { WATCH: '10' }, passes: 2 });
        assert.ok(r.failed, r.messages);
        assert.deepEqual(r.writes, ['USDT']);
        assert.deepEqual(r.timers, []);
        assert.match(r.messages, /status unknown/);
    }
});

test('a mined revert is never charged over and over in WATCH, the next coin is still served', async () => {
    const r = await run({ balances: { USDT: 5n, USDC: 3n }, env: { WATCH: '60' }, passes: 2,
        receipt: (coin) => coin === 'USDT' ? 'reverted' : 'success' });
    assert.deepEqual(r.writes, ['USDT', 'USDC', 'USDC'], r.messages);
    assert.match(r.messages, /USDT.*reverted/);
});
