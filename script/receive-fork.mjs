// Optional integration test. Start a disposable Anvil fork of BNB Chain as in docs/receiver.md.
// Only ever sends to that copy on 127.0.0.1. Asks 1Click for fresh quotes. No real deposits.
// No keys, API responses, calldata or signed transactions are saved by this test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicClient, createTestClient, encodeAbiParameters, encodeFunctionData, erc20Abi, http,
    keccak256, pad, parseEther, toHex } from 'viem';
import { bsc } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { computeAddress } from '../site/addresses.mjs';
import { MAX_GAS } from '../site/invoice.mjs';
import { receiver, mainnet } from './receive.mjs';
import { TOKEN, ask } from './quote.mjs';

const transport = http('http://127.0.0.1:8653', { retryCount:0, fetchOptions:{ redirect:'error' } });
const forkClient = createPublicClient({ chain:bsc, transport });
// On this fork Anvil reports 1 gwei even with --gas-price 50000000. Read the one public
// price used by the guard from chain 56. Signing and all transfers stay on the local copy.
const readPrice = async () => createPublicClient({ chain:bsc, transport:http('https://bsc-rpc.publicnode.com') }).getGasPrice();
const pub = { ...forkClient, getGasPrice:readPrice };
const fork = createTestClient({ mode:'anvil', chain:bsc, transport });
const account = () => privateKeyToAccount(generatePrivateKey());
const origin = account(), gas = account(), backup = account().address;
const ua = readFileSync(new URL('../test/ua.txt', import.meta.url), 'utf8').trim();
const slot = computeAddress(ua, backup);
const amount = parseEther('10');
const balance = address => pub.readContract({ address:TOKEN.USDT, abi:erc20Abi, functionName:'balanceOf', args:[address] });
let at = 'checking Anvil', state;
async function run() {
    assert.match(await pub.request({ method:'web3_clientVersion' }),/anvil/i);
    assert.equal(await pub.getChainId(),56);
    const meta = await pub.request({ method:'anvil_metadata' });
    assert.ok(meta.forkedNetwork?.forkBlockNumber);
    console.log('BNB fork block', Number(meta.forkedNetwork.forkBlockNumber));
    at = 'test balances';
    await fork.setBalance({ address:origin.address, value:parseEther('0.01') });
    await fork.setBalance({ address:gas.address, value:MAX_GAS });
    await fork.setStorageAt({ address:TOKEN.USDT, index:keccak256(encodeAbiParameters(
        [{type:'address'},{type:'uint256'}],[origin.address,1n])),value:pad(toHex(amount)) });
    assert.equal(await balance(origin.address),amount);
    let attempts = 0, quotes = 0;
    const io = mainnet({ account:gas, pub, record:() => { assert.equal(++attempts,1); },
        requestQuote: async q => {
            if (!q.dry) assert.deepEqual(q.connectedWallets,[origin.address.toLowerCase()]);
            quotes++;
            at = q.dry ? 'dry quote' : 'live quote';
            const a = await ask(q);
            at = q.dry ? 'validate dry quote' : 'validate signed terms and simulate';
            return a;
        } });
    const prepare = io.prepare;
    io.prepare = async (...args) => {
        try { return await prepare(...args); }
        catch (e) {
            console.error('Preparation stopped:', [e.name,e.cause?.name,e.cause?.cause?.name, e.cause?.data?.errorName || ''].filter(Boolean).join(' '));
            if (['Error','Stop'].includes(e.name) && e.message.length<100 && !e.message.match(/0x|https|u1/)) console.error(e.message);
            throw e;
        }
    };
    state = receiver(io);
    at = 'preview';
    const p = await state.preview({ ua, backup, slot, coin:'USDT', text:'10' });
    at = 'enrollment';
    await state.arm({ id:p.id, agree:true });
    assert.equal(state.state().step,'waiting');
    at = 'payment';
    const raw = await origin.signTransaction({ type:'legacy', chainId:56, gas:100000n, gasPrice:100000000n, nonce:0,
        to:TOKEN.USDT, data:encodeFunctionData({ abi:erc20Abi,functionName:'transfer',args:[slot,amount] }) });
    const payment = await pub.sendRawTransaction({ serializedTransaction:raw });
    assert.equal((await pub.getTransactionReceipt({ hash:payment })).status,'success');
    assert.equal(await balance(slot),amount);
    await state.tick();
    assert.equal(state.state().step,'waiting');
    at = 'confirmations and logs';
    await fork.mine({ blocks:6 });
    const check = () => Promise.all([pub.getBalance({address:gas.address, blockTag:'pending'}),pub.getGasPrice(),
        pub.getTransactionCount({address:gas.address,blockTag:'latest'}),pub.getTransactionCount({address:gas.address,blockTag:'pending'})]);
    console.log('Fork gas balance, live gas price, confirmed + pending nonces', await check());
    await state.tick();
    assert.equal(state.state().step,'sent');
    at = 'check forwarded event';
    await state.tick();
    const end = state.state();
    assert.equal(end.step,'forwarded');
    assert.equal(end.paid,'10');
    assert.ok(BigInt(end.minZatoshi) >= BigInt(p.bill.minimum));
    assert.equal(await balance(slot),0n);
    assert.equal(await balance(end.deposit),amount);
    const spent = MAX_GAS - await pub.getBalance({ address:gas.address });
    assert.equal(spent,parseEther(end.cost));
    assert.ok(spent > 0n && spent <= MAX_GAS);
    await state.tick();
    assert.equal(attempts,1);
    assert.equal(quotes,2);
    console.log('PASS 10 simulated USDT, fresh preview then signed quote, matching payer, real v2 bytecode, verified empty slot and funded deposit. Gas on fork in BNB:', end.cost);
    console.log('No real payment or ZEC delivery on this fork.');
}
try { await run(); }
catch (e) {
    console.error('STOP at',at,'step',state?.state().step,'reason',state?.state().reason || e.name);
    process.exitCode = 1;
}
