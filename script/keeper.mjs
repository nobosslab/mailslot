// Forwards what lies in one slot. PRIVATE_KEY=0x... node script/keeper.mjs FACTORY ZCASH_ADDRESS BACKUP (any account with a cent of BNB)
// Needs no permission: any account with a cent of BNB can do this for any slot.
//   WATCH=60           stays and looks every 60 seconds, until you stop it
//   FEE_TO=you.near    a forwarder's own reward, taken by 1Click out of the swap and paid to this NEAR Intents account.
//   FEE_BPS=30         How much, in hundredths of a percent, 100 at most. The contract refuses a quote that is worth less
//                      than 98.5 percent, reward included, so a greedy forwarder gets nothing. We take none.
import { createWalletClient, http, formatUnits, formatEther } from 'viem';
import { bsc } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { ask, toQuote, TOKEN } from './quote.mjs';
import { factoryAbi, holds, payers, pub, slotOf } from './slot.mjs';
const [factory, ua, backup] = process.argv.slice(2); const account = privateKeyToAccount(process.env.PRIVATE_KEY);
const w = createWalletClient({ account, chain: bsc, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') });
const watch = Number(process.env.WATCH ?? 0); const fee = Number(process.env.FEE_BPS ?? 30); const to = process.env.FEE_TO;
if (to && !(Number.isInteger(fee) && fee >= 1 && fee <= 100)) throw new Error('FEE_BPS must be 1 to 100');
if (watch && !(watch >= 10)) throw new Error('WATCH must be 10 seconds or more');
const slot = await slotOf(factory, ua, backup);
async function forward(coin, amount) {
    // 1Click's terms want the originator visible: the payers go along openly, as connectedWallets.
    const from = [...new Set([...(process.env.PAYERS ?? '').split(',').filter(Boolean).map((x) => x.toLowerCase()), ...await payers(slot, coin)])];
    console.log(`${coin} paid by ${from.length ? from.join(', ') : 'nobody named (set PAYERS for plain BNB transfers)'}`);
    const a = await ask({ coin, amount, slot, zcashAddress: ua, connectedWallets: from, appFees: to ? [{ recipient: to, fee }] : [] }); const q = toQuote(a);
    console.log(`${formatUnits(amount, 18)} ${coin} = ${q.amountInUsd} USD -> ${q.amountOutFormatted} ZEC = ${q.amountOutUsd} USD, deposit ${q.depositAddress}${to ? `, ${fee / 100} percent of it to ${to}` : ''}`);
    const { request } = await pub.simulateContract({ account, address: factory, abi: factoryAbi, functionName: 'openAndForward', args: [ua, backup, TOKEN[coin], q] });
    const hash = await w.writeContract(request); const r = await pub.waitForTransactionReceipt({ hash });
    console.log(r.status, hash, 'gas', r.gasUsed, formatEther(r.gasUsed * r.effectiveGasPrice), 'BNB');
}
if (watch) console.log(`watching ${slot} every ${watch} seconds`);
for (;;) {
    try {
        for (const [coin, amount] of Object.entries(await holds(slot))) if (amount) await forward(coin, amount);
    } catch (e) {
        if (!watch) throw e;
        console.log('not this time:', e.shortMessage ?? e.message); // too expensive, too small, a node or 1Click away: the money stays in the slot
    }
    if (!watch) break;
    await new Promise((r) => setTimeout(r, watch * 1000));
}
