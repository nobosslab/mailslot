// Forwards what lies in one slot. PRIVATE_KEY=0x... node script/keeper.mjs FACTORY ZCASH_ADDRESS BACKUP (any account with a cent of BNB)
// Needs no permission: any account with a cent of BNB can do this for any slot.
import { createWalletClient, http, formatUnits, formatEther } from 'viem';
import { bsc } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { ask, toQuote, TOKEN } from './quote.mjs';
import { factoryAbi, holds, payers, pub, slotOf } from './slot.mjs';
const [factory, ua, backup] = process.argv.slice(2); const account = privateKeyToAccount(process.env.PRIVATE_KEY);
const w = createWalletClient({ account, chain: bsc, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') });
const slot = await slotOf(factory, ua, backup);
for (const [coin, amount] of Object.entries(await holds(slot))) {
    if (!amount) continue;
    // 1Click's terms want the originator visible: the payers go along openly, as connectedWallets.
    const from = [...new Set([...(process.env.PAYERS ?? '').split(',').filter(Boolean).map((x) => x.toLowerCase()), ...await payers(slot, coin)])];
    console.log(`${coin} paid by ${from.length ? from.join(', ') : 'nobody named (set PAYERS for plain BNB transfers)'}`);
    const a = await ask({ coin, amount, slot, zcashAddress: ua, connectedWallets: from }); const q = toQuote(a);
    console.log(`${formatUnits(amount, 18)} ${coin} = ${q.amountInUsd} USD -> ${q.amountOutFormatted} ZEC = ${q.amountOutUsd} USD, deposit ${q.depositAddress}`);
    const { request } = await pub.simulateContract({ account, address: factory, abi: factoryAbi, functionName: 'openAndForward', args: [ua, backup, TOKEN[coin], q] });
    const hash = await w.writeContract(request); const r = await pub.waitForTransactionReceipt({ hash });
    console.log(r.status, hash, 'gas', r.gasUsed, formatEther(r.gasUsed * r.effectiveGasPrice), 'BNB');
}
