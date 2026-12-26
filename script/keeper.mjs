// PRIVATE_KEY=0x... node script/keeper.mjs FACTORY ZCASH_ADDRESS BACKUP
// WATCH=60 repeats after each pass. FEE_TO and FEE_BPS request a forwarding fee.
// PAYERS_BNB, PAYERS_USDT, PAYERS_USDC can name the known senders for one coin.
// PAYERS is a fallback when a coin's senders cannot be determined from logs.
import { createWalletClient, http, formatUnits, formatEther, isAddress } from 'viem';
import { bsc } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { ask, toQuote, TOKEN } from './quote.mjs';
import { factoryAbi, balance, coins, historyWindow, payers, pub, slotOf } from './slot.mjs';

const [factory, ua, backup] = process.argv.slice(2);
const watch = Number(process.env.WATCH ?? 0);
const fee = Number(process.env.FEE_BPS ?? 30);
const to = process.env.FEE_TO;
if (to && !(Number.isInteger(fee) && fee >= 1 && fee <= 100)) throw new Error('FEE_BPS must be 1 to 100');
if (watch !== 0 && !(Number.isInteger(watch) && watch >= 10 && watch * 1000 <= 2147483647)) {
    throw new Error('WATCH must be 0 for one pass or 10 to 2147483 whole seconds');
}
const history = historyWindow();
function named(key) {
    if (!process.env[key]) return null;
    const list = process.env[key].split(',').map((x) => x.trim());
    if (list.some((a) => !isAddress(a) || a.toLowerCase() === TOKEN.BNB)) {
        throw new Error(key + ' must be a comma-separated list of nonzero BNB Chain addresses');
    }
    return [...new Set(list.map((x) => x.toLowerCase()))];
}
const fallback = named('PAYERS');
const manual = Object.fromEntries(coins.map((coin) => [coin, named('PAYERS_' + coin)]));
const account = privateKeyToAccount(process.env.PRIVATE_KEY);
const w = createWalletClient({ account, chain: bsc, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') });
const slot = await slotOf(factory, ua, backup);
const reason = (e) => e?.shortMessage ?? e?.message ?? String(e);

async function senders(coin, amount, head) {
    if (manual[coin]) return manual[coin];
    try {
        return await payers(slot, coin, amount, head, history);
    } catch (e) {
        if (fallback) {
            console.warn(coin, reason(e), 'using the addresses in PAYERS');
            return fallback;
        }
        throw new Error(reason(e) + '. Check the senders and set PAYERS_' + coin + ' or use a node with the full history');
    }
}

// One signer for all three assets. A missing receipt is different from a
// refused quote. It could mean the transaction went out. Do not retry blindly.
class UncertainWrite extends Error {}
const paused = new Set();
async function forward(coin) {
    const head = await pub.getBlockNumber({ cacheTime: 0 });
    const amount = await balance(slot, coin, head);
    if (!amount) return;
    const from = await senders(coin, amount, head);
    console.log(coin, 'connectedWallets', from.join(', '));
    const a = await ask({ coin, amount, slot, zcashAddress: ua, connectedWallets: from, appFees: to ? [{ recipient: to, fee }] : [] });
    const q = toQuote(a);
    console.log(`${formatUnits(amount, 18)} ${coin} = ${q.amountInUsd} USD -> ${q.amountOutFormatted} ZEC = ${q.amountOutUsd} USD, deposit ${q.depositAddress}${to ? `, requested ${fee / 100} percent for ${to}` : ''}`);
    const { request, result } = await pub.simulateContract({ account, address: factory, abi: factoryAbi,
        functionName: 'openAndForward', args: [ua, backup, TOKEN[coin], q] });
    if (result?.toLowerCase() !== slot.toLowerCase()) throw new Error('simulation did not return this slot');
    let hash, receipt;
    try {
        hash = await w.writeContract(request);
        if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error('no transaction hash');
        receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120000 });
        if (receipt?.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
            !['success', 'reverted'].includes(receipt.status)) throw new Error('no matching receipt');
    } catch (e) {
        throw new UncertainWrite(`${coin} send status unknown. Check ${hash ?? 'the signing account'} before restarting. ${reason(e)}`);
    }
    const cost = typeof receipt.gasUsed === 'bigint' && typeof receipt.effectiveGasPrice === 'bigint'
        ? formatEther(receipt.gasUsed * receipt.effectiveGasPrice) + ' BNB' : 'unknown cost';
    console.log(coin, receipt.status, hash, 'gas', receipt.gasUsed, cost);
    if (receipt.status === 'reverted') {
        // A mined revert costs gas. Never repeat it on a timer.
        paused.add(coin);
        throw new Error('transaction reverted. Review it before restarting this coin');
    }
}

if (watch) console.log(`watching ${slot} every ${watch} seconds`);
for (;;) {
    for (const coin of coins) {
        if (paused.has(coin)) continue;
        try {
            await forward(coin);
        } catch (e) {
            if (e instanceof UncertainWrite) throw e;
            console.error(coin, 'not forwarded:', reason(e));
            if (!watch) process.exitCode = 1;
        }
    }
    if (paused.size === coins.length) throw new Error('all three coins paused after reverts');
    if (!watch) break;
    await new Promise((resolve) => setTimeout(resolve, watch * 1000));
}
