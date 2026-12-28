// Receiver-operated. No public registration, external signer or service fee.
// Only this process holds an invoice. Stopping it before broadcast cancels the watch.
import { randomBytes } from 'node:crypto';
import { createPublicClient, encodeFunctionData, erc20Abi, formatEther, getAddress, http, keccak256,
    parseAbiItem, parseEventLogs } from 'viem';
import { bsc } from 'viem/chains';
import { ask, TOKEN, toQuote } from './quote.mjs';
import { tokenPayers } from './history.mjs';
import { FACTORY, OURS, ZERO, factoryAbi, forwardAbi, computeAddress, uaItems, checkUa, checkBackup, linked } from '../site/addresses.mjs';
import { GAS, PRICE, MAX_GAS, MAX_BNB, WINDOW, REVIEW, invoice, terms, accept, FORWARD_BPS } from '../site/invoice.mjs';

const same = (a,b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const event = parseAbiItem('event Forwarded(address indexed token, uint256 amount, address indexed depositAddress, uint256 zatoshi, uint256 minZatoshi)');
const rid = () => randomBytes(16).toString('hex');
const goodHash = h => /^0x[0-9a-f]{64}$/i.test(h);
const minBlockDepth = 5n;
class Stop extends Error {}
function need(ok, reason) { if (!ok) throw new Stop(reason); }
// No answer from the chain node or 1Click says nothing about the invoice. Look again, up to 25 times in a row,
// five minutes or more. Any answer that does not fit, or a refused simulation, still ends the watch at once.
export const MISSES = 25;
const silent = e => { for (let i = 0; e && i < 8; i++, e = e.cause)
    if (['HttpRequestError','TimeoutError','AbortError'].includes(e.name) || (e.name === 'TypeError' && e.message === 'fetch failed')) return true;
    return false; };

// A full, locally checked receiver and backup are mandatory in this mode. Keep keys off the page.
export function recipient({ ua, backup, slot, coin, text }, gas) {
    const bill = invoice(coin, text);
    need(typeof ua === 'string' && ua && ua === checkUa(ua).ua, 'Check the shielded address.');
    need(uaItems(ua)?.some(i => ['Orchard','Sapling'].includes(i.name) && i.hex.length === 88),
        'Use a unified address with a shielded receiver.');
    need(typeof backup === 'string' && checkBackup(backup).backup && !same(backup, ZERO), 'Use a backup wallet you control.');
    need(!linked(ua, OURS.ua) && !same(backup, OURS.backup), 'Replace the example addresses with your own.');
    need(same(slot, computeAddress(ua, backup)), 'Recompute the slot and compare its address.');
    need(!same(backup, gas) && !same(slot, gas) && !same(slot, backup), 'Gas, backup and slot must be different.');
    return { ...bill, ua, backup: getAddress(backup), slot: getAddress(slot) };
}
export function mainnet({ account, record, pub = createPublicClient({ chain: bsc,
    transport: http('https://bsc-rpc.publicnode.com', { retryCount: 0, timeout: 15000 }) }), requestQuote = ask }) {
    const gas = account.address;
    const chain = async () => need(await pub.getChainId() === 56, 'Check the network. The receiver needs BNB Chain mainnet.');
    const balance = (p, blockNumber) => pub.readContract({ address: TOKEN[p.coin], abi: erc20Abi,
        functionName: 'balanceOf', args: [p.slot], blockNumber });
    async function empty(p) {
        await chain();
        const [slot, held, head] = await Promise.all([pub.readContract({ address: FACTORY, abi: factoryAbi,
            functionName: 'slotOf', args: [p.ua, p.backup] }), balance(p), pub.getBlockNumber({ cacheTime: 0 })]);
        need(same(slot, p.slot), 'The chain disagrees about this slot.');
        need(held === 0n && await balance(p, head) === 0n, 'Start with no balance in this coin. Review any existing payment manually.');
        return head;
    }
    const gasBalance = () => pub.getBalance({ address: gas, blockTag: 'pending' });
    const quote = (p, dry, connectedWallets) => requestQuote({ coin: p.coin, amount: BigInt(p.amount), slot: p.slot,
        zcashAddress: p.ua, dry, connectedWallets, slippageTolerance: dry ? 200 : FORWARD_BPS });
    async function prepare(p, start) {
        await chain();
        const head = await pub.getBlockNumber({ cacheTime: 0 });
        if (head < start + minBlockDepth) return;
        const block = head - minBlockDepth;
        const funds = await balance(p, block);
        if (!funds) return;
        need(funds === BigInt(p.amount), 'The balance differs from the invoice. Do not top up until you check the slot.');
        // Include only payers after consent. No guessed address, even for an incomplete RPC response.
        const payers = await tokenPayers(pub, p.slot, p.coin, funds, block, { lookback: block - start, chunk: 1000n });
        need(payers.length > 0 && payers.length <= 8, 'Check the payers for this invoice.');
        const answer = await quote(p, false, payers);
        try { accept(p, answer); }
        catch {
            throw new Stop('The new quote did not meet the agreed minimum or fee limits. Check the slot before taking any action.');
        }
        const q = toQuote(answer);
        const time = Date.parse(q.timestamp);
        need(Number.isFinite(time) && Math.abs(Date.now() - time) <= 120000, 'Stale signed quote. Check the slot.');
        need(await balance(p) === funds, 'The slot changed. Check its balance.');
        const call = { address: FACTORY, abi: forwardAbi, functionName: 'openAndForward',
            args: [p.ua, p.backup, TOKEN[p.coin], q] };
        const { result } = await pub.simulateContract({ ...call, account: gas, gas: GAS, gasPrice: PRICE });
        need(same(result, p.slot), 'The simulation did not return this slot.');
        const [held, price, nonce, pending] = await Promise.all([gasBalance(), pub.getGasPrice(),
            pub.getTransactionCount({ address: gas, blockTag: 'latest' }), pub.getTransactionCount({ address: gas, blockTag: 'pending' })]);
        need(price <= PRICE && held >= MAX_GAS && nonce === pending, 'Check gas price, gas balance and pending activity.');
        // Build the transaction locally. No wallet RPC or opaque transaction request is signed.
        const raw = await account.signTransaction({ type: 'legacy', chainId: 56, nonce, value: 0n,
            gas: GAS, gasPrice: PRICE, to: FACTORY, data: encodeFunctionData(call) });
        return { hash: keccak256(raw), raw };
    }
    async function check({ hash, slot }) {
        await chain();
        const r = await pub.getTransactionReceipt({ hash });
        need(same(r.transactionHash, hash) && same(r.from, gas) && same(r.to, FACTORY), 'Check this receipt manually.');
        const cost = formatEther(r.gasUsed * r.effectiveGasPrice);
        if (r.status === 'reverted') return { step: 'reverted', cost };
        const logs = parseEventLogs({ abi: [event], logs: r.logs, strict: true }).filter(x => same(x.address, slot));
        need(r.status === 'success' && logs.length === 1, 'Check the forward event on BscScan.');
        const a = logs[0].args, coin = ['USDT','USDC'].find(k => same(TOKEN[k], a.token));
        need(coin && a.amount > 0n && a.minZatoshi > 0n, 'Check the token and amount on BscScan.');
        return { step: 'forwarded', cost, deposit: a.depositAddress, coin, paid: formatEther(a.amount), minZatoshi: String(a.minZatoshi) };
    }
    return { gas, empty, gasBalance, preview: p => quote(p, true, []), prepare, record,
        send: raw => pub.sendRawTransaction({ serializedTransaction: raw }), check };
}

// Only one preview can be armed. Sending consumes it. Every asynchronous boundary checks the
// current revision before committing. A timeout after signing never starts another transaction.
export function receiver(io, prior = null, now = Date.now) {
    let v = prior ? { step: 'sent', hash: prior.hash, slot: prior.slot } : { step: 'idle' };
    let start, busy = false, misses = 0;
    const state = () => ({ ...v, gas: io.gas });
    const editable = () => ['idle','preview','cancelled','expired','stopped'].includes(v.step);
    const cancelable = () => ['opening','pricing','preview','waiting','checking'].includes(v.step);
    const stop = (step, reason) => { v = { step, reason, slot: v.slot }; };
    function cancel() {
        need(cancelable(), 'Too late to cancel. Check the transaction.');
        stop('cancelled', 'This receiver stopped before sending. Other forwarders can still act.');
        return state();
    }
    async function preview(form) {
        need(editable(), 'Finish the existing invoice first.');
        const p = recipient(form, io.gas);
        const rev = v = { step: 'pricing', slot: p.slot };
        try {
            await io.empty(p);
            if (v !== rev) return state();
            const [answer, held] = await Promise.all([io.preview(p), io.gasBalance()]);
            if (v === rev) v = { step: 'preview', slot: p.slot, bill: terms(p, answer.quote), id: rid(),
                balance: formatEther(held), reviewUntil: now() + REVIEW };
            return state();
        } catch (e) {
            if (v === rev) stop('stopped', e instanceof Stop ? e.message : 'Preview unavailable. No watch started.');
            throw e;
        }
    }
    async function arm({ id, agree }) {
        need(v.step === 'preview' && agree === true && id === v.id, 'Review the current preview first.');
        const { bill, reviewUntil } = v;
        const rev = v = { step: 'opening', slot: bill.slot };
        try {
            need(now() < reviewUntil, 'The preview expired. Preview again.');
            const [h, held] = await Promise.all([io.empty(bill), io.gasBalance()]);
            if (v !== rev) return state();
            need(held >= MAX_GAS, 'The separate gas wallet needs ' + MAX_BNB + ' BNB.');
            need(now() < reviewUntil, 'The preview expired. Preview again.');
            start = h; misses = 0;
            v = { step: 'waiting', slot: bill.slot, bill, until: now() + WINDOW };
            return state();
        } catch (e) {
            if (v === rev) stop('stopped', e instanceof Stop ? e.message : 'Could not start. No watch started.');
            throw e;
        }
    }
    async function tick() {
        if (busy) return;
        if (v.step === 'preview' && now() >= v.reviewUntil) return stop('expired', 'Preview expired. Preview again.');
        if (v.step !== 'waiting' && v.step !== 'sent') return;
        busy = true;
        try {
            if (v.step === 'sent') {
                try { v = { ...v, ...await io.check(v), reason: '' }; }
                catch (e) { v.reason = e instanceof Stop ? e.message : 'Receipt unknown. Check the hash before doing anything else.'; }
                return;
            }
            if (now() >= v.until) return stop('expired', 'One hour elapsed. Check your slot before taking other action.');
            const rev = v = { ...v, step: 'checking' };
            let prepared;
            try { prepared = await io.prepare(v.bill, start); }
            catch (e) {
                if (v === rev && silent(e) && ++misses < MISSES) { v = { ...v, step: 'waiting' }; return; }
                if (v === rev) stop('stopped', e instanceof Stop ? e.message :
                    'Could not verify the payment, quote or simulation. Check the slot. Nothing submitted by this receiver.');
                return;
            }
            if (v !== rev) return;
            misses = 0;
            if (now() >= v.until) return stop('expired', 'The time limit passed before broadcast. Check your slot.');
            if (!prepared) { v = { ...v, step: 'waiting' }; return; }
            const { hash, raw } = prepared;
            const tx = { hash, slot: v.slot };
            try {
                need(goodHash(hash) && hash === keccak256(raw), 'Invalid transaction.');
                // Synchronous create-only journal. A second process can never overwrite this attempt.
                io.record(tx);
            } catch {
                stop('stopped', 'Could not reserve the receipt file. Check for an earlier transaction. Nothing sent by this session.');
                return;
            }
            v = { step: 'sent', ...tx };
            try {
                if (!same(await io.send(raw), hash)) throw Error('hash mismatch');
            } catch { v.reason = 'Send status unknown. Check the hash. The receiver will not send twice.'; }
        } finally { busy = false; }
    }
    return { state, preview, arm, cancel, tick };
}
