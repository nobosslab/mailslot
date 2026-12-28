// node --test script/receive.test.mjs. No external connection, balance, deposit or real payer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { HttpRequestError, TimeoutError, decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, keccak256, parseAbiItem, parseTransaction,
    recoverTransactionAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { FACTORY, ZERO, OURS, forwardAbi } from '../site/addresses.mjs';
import { GAS, PRICE, MAX_GAS, MAX_BNB, REVIEW, WINDOW, terms, invoice, accept } from '../site/invoice.mjs';
import { localFiles, endpoint } from './local-receiver.mjs';
import { MISSES, mainnet, recipient, receiver } from './receive.mjs';
import { TOKEN } from './quote.mjs';

const address = hex => getAddress('0x' + hex.repeat(40));
const ua = readFileSync(new URL('../test/ua.txt', import.meta.url), 'utf8').trim();
const alice = address('a'), bob = address('b'), gas = address('d'), deposit = address('e');
const slot = '0x81951798595cd39994BA24FE2d7D2C35a548772f';
const form = { ua, backup: address('1'), slot, coin: 'USDT', text: '10' };
const bill = recipient(form, gas);
const quote = () => ({ amountIn: bill.amount, amountOut: '1234500', minAmountOut: '1209810',
    amountInUsd: '10.000000000000', amountOutUsd: '9.710000000000', refundFee: '10000000000000000', withdrawFee: '32000',
    amountInFormatted: '10', amountOutFormatted: '0.012345', timeEstimate: 120, depositAddress: deposit,
    deadline: new Date(Date.now() + 260400000).toISOString(), timeWhenInactive: new Date(Date.now() + 260400000).toISOString() });
const response = () => ({ quote: quote(), quoteRequest: { slippageTolerance: 200 }, timestamp: new Date().toISOString(),
    signature: 'ed25519:' + '2'.repeat(86) });
const firm = () => ({ ...response(), quote: { ...quote(), minAmountOut: '1222155' }, quoteRequest: { slippageTolerance: 100 } });
const raw = '0x1234', hash = keccak256(raw), ready = { hash, raw };
function rig(changes = {}) {
    const attempts = [], records = [];
    let now = Date.now();
    const io = { gas, preview: async () => response(), empty: async () => 99n, gasBalance: async () => MAX_GAS,
        prepare: async () => ready, record: tx => records.push(tx), send: async bytes => { attempts.push(bytes); return hash; },
        check: async () => ({ step: 'forwarded', cost: '0.00005', deposit }), ...changes };
    const w = receiver(io, null, () => now);
    const arm = async () => w.arm({ id: (await w.preview(form)).id, agree: true });
    return { ...w, io, armNow: arm, attempts, records, advance: delta => { now += delta; } };
}

test('integer invoice range, uppercase tokens and gas bound', () => {
    assert.equal(invoice('USDC','2.001').amount, '2001000000000000000');
    assert.equal(invoice('USDT','25').text, '25');
    assert.equal(MAX_BNB, '0.00009');
    for (const bad of ['1.99','25.000001','-1','1e1','2.0000009','10.',10]) assert.throws(() => invoice('USDC',bad));
    for (const coin of ['BNB','usdt','DOGE']) assert.throws(() => invoice(coin,'2'));
});
test('receiver requires an independent backup and matching locally computed slot', () => {
    for (const bad of [{ backup: ZERO }, { backup: gas }, { ua: ua + 'u' }, { slot: bob }, OURS, { backup: OURS.backup }])
        assert.throws(() => recipient({ ...form, ...bad }, gas));
    assert.throws(() => recipient(form, form.backup));
    assert.equal(bill.slot, slot);
});
test('terms include both payout cost and possible refund', () => {
    const p = terms(bill, quote());
    assert.equal(p.minimum, '1209810');
    assert.equal(p.floor, '0.0120981');
    assert.equal(p.cost, '0.29');
    assert.equal(p.refund,'0.01');
    assert.equal(p.maxRefund,'0.2');
    assert.equal(p.payoutFee, '0.00032');
    assert.equal(accept(p, firm()).minimum, '1222155');
    assert.throws(() => accept(p, response()), /quote terms/);
    for (const changes of [{ amountIn: '1' }, { amountOut: '0' }, { refundFee: '200000000000000001' },
        { amountOutUsd: '9.00' }, { minAmountOut: '1234501' }, { amountInUsd: 'nan' }, { minAmountOut: undefined }])
        assert.throws(() => terms(bill, { ...quote(), ...changes }));
    assert.throws(() => accept(p, { ...response(), quote: { ...quote(), amountOut: '1234499', minAmountOut: '1209809' } }), /minimum/);
    assert.throws(() => accept(p, { ...firm(), quoteRequest: { slippageTolerance: 100, appFees: [{}] } }));
});
test('the 5 USDT preview keeps its original minimum when the rate moves before a payment', () => {
    const order = invoice('USDT', '5');
    const q = { ...quote(), amountIn: order.amount, amountInUsd: '4.996200000000',
        amountOutUsd: '4.695041649500', amountOut: '578813', minAmountOut: '567236' };
    const accepted = terms(order, q);
    const price = (output, min, bps=100) => ({ quoteRequest: { slippageTolerance: bps },
        quote: { ...q, amountOutUsd: '4.693816813000', amountOut: String(output), minAmountOut: String(min) } });
    // The later rate from our rehearsal. With 2% on both quotes the second floor was lower by 148 zats.
    assert.throws(() => accept(accepted, price(578662, 567088, 200)), /minimum/);
    assert.equal(accept(accepted, price(578662, 572875)).minimum, '572875');
    assert.equal(accepted.minimum, '567236');
    assert.equal(accept(accepted, price(572966, 567236)).minimum, accepted.minimum);
    assert.throws(() => accept(accepted, price(572965, 567235)), /minimum/);
    assert.throws(() => accept(accepted, price(578662, 572874)), /quote terms/);
    assert.throws(() => accept(accepted, price(578662, 572875, 200)), /quote terms/);
});
test('preview grants no authority, requires exact current agreement and expires', async () => {
    const r = rig();
    await r.tick();
    const first = await r.preview(form);
    await r.tick();
    const p = await r.preview(form);
    await assert.rejects(r.arm({ id: first.id, agree: true }));
    await assert.rejects(r.arm({ id: p.id }));
    r.advance(REVIEW);
    await assert.rejects(r.arm({ id: p.id, agree: true }), /expired/);
    assert.equal(r.attempts.length, 0);
});
test('fund the separate wallet before enrollment', async () => {
    const r = rig({ gasBalance: async () => MAX_GAS - 1n });
    await assert.rejects(r.armNow(), /0.00009 BNB/);
    assert.equal(r.state().step, 'stopped');
    assert.equal(r.attempts.length, 0);
});
test('empty polls and parallel ticks produce a single durable attempt before sending', async () => {
    let count = 0;
    const r = rig({ prepare: async (_, start) => { assert.equal(start, 99n); if (++count > 1) return ready; },
        send: async bytes => { assert.equal(bytes, raw); assert.deepEqual(r.records, [{ hash, slot }]); r.attempts.push(bytes); return hash; } });
    await r.armNow();
    await r.tick();
    assert.equal(r.state().step,'waiting');
    await Promise.all([r.tick(), r.tick(), r.tick()]);
    assert.equal(r.state().step,'sent');
    await r.tick();
    assert.equal(r.state().step,'forwarded');
    await assert.rejects(r.preview(form));
    assert.throws(() => r.cancel());
    assert.equal(r.attempts.length,1);
});
test('cancellation while waiting for a quote wins over signing', async () => {
    let resume;
    const r = rig({ prepare: () => new Promise(ok => { resume = ok; }) });
    await r.armNow();
    const pending = r.tick();
    r.cancel();
    resume(ready);
    await pending;
    assert.equal(r.state().step, 'cancelled');
    assert.equal(r.records.length, 0);
    assert.equal(r.attempts.length, 0);
});
test('cancellation during the final empty check wins over arming', async () => {
    const r = rig();
    const p = await r.preview(form);
    let resolve;
    r.io.empty = () => new Promise(done => { resolve = done; });
    const check = r.arm({ id: p.id, agree: true });
    r.cancel();
    resolve(400n);
    assert.equal((await check).step,'cancelled');
    await r.tick();
    assert.deepEqual(r.attempts,[]);
});
test('expired before or during a check, never submit', async () => {
    for (const late of [false,true]) {
        const r = rig({ prepare: async () => { r.advance(WINDOW); return ready; } });
        await r.armNow();
        if (late) r.advance(WINDOW);
        await r.tick();
        assert.equal(r.state().step,'expired');
        assert.equal(r.attempts.length,0);
    }
});
test('refuse a bad journal, invalid local hash or unsuccessful simulation', async () => {
    for (const change of [{ record() { throw Error('busy'); } }, { prepare: async () => ({ hash, raw:'0x12' }) },
        { prepare: async () => { throw Error('failed simulation'); } }]) {
        const r = rig(change);
        await r.armNow();
        await r.tick();
        assert.equal(r.state().step,'stopped');
        assert.equal(r.attempts.length,0);
    }
});
test('a short outage of the node or 1Click does not end the watch, a long one does', async () => {
    const lost = [Object.assign(Error('call failed'), { name:'ContractFunctionExecutionError', cause:new TimeoutError({ body:{}, url:'x' }) }),
        new HttpRequestError({ url:'x', status:503 }), new TypeError('fetch failed'), new DOMException('late','TimeoutError')];
    let n = 0;
    const r = rig({ prepare: async () => { if (n < lost.length) throw lost[n++]; return ready; } });
    await r.armNow();
    for (const _ of lost) { await r.tick(); assert.equal(r.state().step,'waiting'); }
    assert.equal(r.attempts.length,0);
    await r.tick();
    assert.equal(r.state().step,'sent');
    const gone = rig({ prepare: async () => { throw lost[1]; } });
    await gone.armNow();
    for (let i = 1; i < MISSES; i++) await gone.tick();
    assert.equal(gone.state().step,'waiting');
    await gone.tick();
    assert.equal(gone.state().step,'stopped');
    assert.equal(gone.attempts.length,0);
});
test('uncertain broadcast, restart and failed receipt do not send again', async () => {
    let tries = 0;
    const r = rig({ send: async () => { tries++; throw Error('disconnect'); },
        check: async () => { throw Error('still pending'); } });
    await r.armNow();
    await r.tick(); await r.tick();
    assert.equal(r.state().hash, hash);
    assert.match(r.state().reason,/unknown/);
    const restart = receiver({ ...r.io, check: async () => ({ step:'reverted' }) }, r.records[0]);
    await assert.rejects(restart.preview(form));
    await restart.tick(); await restart.tick();
    assert.equal(restart.state().step,'reverted');
    assert.equal(tries,1);
});
test('private gas key stays local. A second process cannot overwrite the receipt', () => {
    const home = mkdtempSync(join(tmpdir(),'receiver-'));
    const dir = join(home,'private');
    try {
        const a = localFiles(dir), b = localFiles(dir);
        assert.equal(a.account.address,b.account.address);
        assert.equal(statSync(join(dir,'gas.key')).mode & 0o777, 0o600);
        a.record({ hash, slot });
        assert.throws(() => b.record({ hash,slot }));
        assert.deepEqual(localFiles(dir).prior,{ hash,slot });
    } finally { rmSync(home,{ recursive:true,force:true }); }
});

function payment({ coin = 'USDT', mode = '' } = {}) {
    // All network ports are substitutes. The new gas key has no funds and exists only for this check.
    const account = privateKeyToAccount(generatePrivateKey());
    const amount = BigInt(bill.amount);
    const token = TOKEN[coin];
    const topic = parseAbiItem('event Forwarded(address indexed token, uint256 amount, address indexed depositAddress, uint256 zatoshi, uint256 minZatoshi)');
    const logs = [{
        address: mode === 'wrong receipt' ? address('f') : slot,
        topics: encodeEventTopics({ abi:[topic], args: { token, depositAddress: deposit } }),
        data: encodeAbiParameters([{ type:'uint256' },{ type:'uint256' },{ type:'uint256' }],[amount,1234500n,1222155n]),
    }];
    let head = 1000n, paid = mode === 'prepaid', balance = paid ? amount : 0n;
    const calls = [], writes = [], markers = [], simulations = [];
    const pub = {
        getChainId: async () => mode === 'network' ? 97 : 56,
        getBlockNumber: async () => head,
        getTransactionCount: async ({ blockTag }) => mode === 'pending nonce' && blockTag === 'pending' ? 2 : 1,
        getBalance: async () => MAX_GAS,
        getGasPrice: async () => mode === 'gas' ? PRICE + 1n : PRICE,
        readContract: async ({ functionName, address }) => {
            if (functionName === 'slotOf') { assert.equal(address,FACTORY); return mode === 'slot' ? bob : slot; }
            assert.equal(address, token);
            return balance;
        },
        getLogs: async ({ args, fromBlock, toBlock }) => {
            assert.equal(fromBlock,1001n);
            assert.equal(toBlock,1005n);
            if (args.from || mode === 'no history') return [];
            return [alice,bob].map((from, idx) => ({ address:token, blockNumber:1001n + BigInt(idx), logIndex:idx,
                args:{ from, to:slot, value:amount / 2n } }));
        },
        simulateContract: async call => {
            simulations.push(call);
            if (mode === 'rejected') throw Error('simulation failed');
            return { result:mode === 'other slot' ? bob : slot };
        },
        sendRawTransaction: async ({ serializedTransaction }) => { writes.push(serializedTransaction); return keccak256(serializedTransaction); },
        getTransactionReceipt: async ({ hash }) => ({ status:'success', transactionHash:hash, from:account.address,
            to:FACTORY, logs, gasUsed:580000n, effectiveGasPrice:PRICE }),
    };
    const requestQuote = async q => {
        calls.push(q);
        const a = q.dry ? response() : firm();
        if (!q.dry && mode === 'stale') a.timestamp = '2000-01-01T00:00:00Z';
        if (!q.dry && mode === 'low') Object.assign(a.quote,{ amountOut:'1234499', minAmountOut:'1209809' });
        if (!q.dry && mode === 'wrong limit') a.quoteRequest.slippageTolerance = 200;
        if (!q.dry && mode === 'changed') balance++;
        return a;
    };
    const w = receiver(mainnet({ account, record: tx => markers.push(tx), pub, requestQuote }));
    const enroll = async () => w.arm({ id: (await w.preview({ ...form,coin })).id, agree:true });
    function fund() { head += 10n; balance = amount + (mode === 'wrong amount' ? 1n : 0n); }
    return { ...w, enroll, fund, account, calls, writes, markers, simulations };
}
for (const coin of ['USDT','USDC']) test(coin + ' end-to-end through the actual encoder and gas signer to a simulated node', async () => {
    const x = payment({ coin });
    await x.enroll();
    await x.tick();
    assert.equal(x.calls.length,1);
    x.fund();
    await x.tick();
    assert.equal(x.state().step, 'sent', JSON.stringify(x.state()));
    assert.equal(x.calls.length,2);
    assert.deepEqual(x.calls[1].connectedWallets,[bob.toLowerCase(),alice.toLowerCase()]);
    assert.equal(x.calls[0].dry,true);
    assert.equal(x.calls[1].dry,false);
    assert.equal(x.calls[0].slippageTolerance,200);
    assert.equal(x.calls[1].slippageTolerance,100);
    assert.equal(x.simulations[0].account,x.account.address);
    assert.equal(x.simulations[0].gas,GAS);
    assert.equal(x.writes.length,1);
    const data = x.writes[0], tx = parseTransaction(data);
    assert.equal(await recoverTransactionAddress({ serializedTransaction:data }),x.account.address);
    assert.equal(tx.chainId,56);
    assert.equal(tx.gas * tx.gasPrice, MAX_GAS);
    assert.equal(tx.to.toLowerCase(),FACTORY);
    assert.equal(tx.value ?? 0n,0n);
    const args = decodeFunctionData({ abi:forwardAbi, data:tx.data });
    assert.equal(args.functionName,'openAndForward');
    assert.equal(args.args[0],ua);
    assert.equal(args.args[1],form.backup);
    assert.equal(args.args[2].toLowerCase(),TOKEN[coin].toLowerCase());
    assert.equal(args.args[3].amount,10n**19n);
    assert.equal(args.args[3].minAmountOut,1222155n);
    assert.deepEqual(x.markers,[{ hash:keccak256(data),slot }]);
    await x.tick();
    assert.equal(x.state().deposit,deposit, JSON.stringify(x.state()));
    assert.equal(x.state().step,'forwarded');
    assert.equal(x.state().cost,'0.000058');
    assert.equal(x.state().paid,'10');
    assert.equal(x.state().coin,coin);
});
for (const mode of ['network','slot','prepaid','gas','pending nonce','no history','wrong amount','rejected','other slot','stale','low','wrong limit','changed'])
    test('reject before submit on ' + mode, async () => {
        const x = payment({ mode });
        if (['network','slot','prepaid'].includes(mode)) await assert.rejects(x.enroll());
        else { await x.enroll(); x.fund(); await x.tick(); }
        assert.equal(x.state().step,'stopped');
        assert.equal(x.writes.length,0);
        assert.equal(x.markers.length,0);
    });
test('unrelated event is never shown as a successful forward', async () => {
    const x = payment({ mode:'wrong receipt' });
    await x.enroll(); x.fund(); await x.tick(); await x.tick();
    assert.equal(x.state().step,'sent');
    assert.equal(x.state().deposit,undefined);
    assert.equal(x.writes.length,1);
});
test('private link, local POST, valid JSON and explicit opt-in are required', async () => {
    const w = rig();
    let api;
    const server = createServer((req,res) => api.handle(req,res));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const origin = 'http://127.0.0.1:' + server.address().port;
        api = endpoint(origin,w);
        const auth = 'Bearer ' + api.url.split('#once=')[1];
        const run = (action, data, headers = {}) => fetch(origin + '/mailslot/receiver', {
            method:'POST', headers:{ 'content-type':'application/json', origin, authorization:auth, ...headers },
            body: JSON.stringify({ action, data }),
        });
        assert.equal((await fetch(origin)).status,403);
        assert.equal((await run('state', {}, { origin:'null' })).status,403);
        assert.equal((await run('state', {}, { authorization:'' })).status,403);
        assert.equal((await run('preview', form, { 'content-type':'text/plain' })).status,403);
        assert.equal((await run('state', 'x'.repeat(5000))).status,413);
        const p = await (await run('preview', form)).json();
        assert.equal(p.bill.minimum,'1209810');
        assert.equal((await run('arm',{ id:p.id })).status,409);
        assert.equal((await (await run('arm',{ id:p.id, agree:true })).json()).step,'waiting');
        assert.equal((await (await run('cancel')).json()).step,'cancelled');
        assert.deepEqual(w.attempts,[]);
    } finally { server.closeAllConnections(); server.close(); }
});
