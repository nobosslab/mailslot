// node script/slot.mjs FACTORY ZCASH_ADDRESS BACKUP -> the slot's address and what is in it
import { readFileSync } from 'node:fs';
import { createPublicClient, http, erc20Abi, formatUnits, parseAbiItem } from 'viem';
import { bsc } from 'viem/chains';
import { TOKEN } from './quote.mjs';
export const pub = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') });
export const factoryAbi = JSON.parse(readFileSync(new URL('../out/Mailslot.sol/MailslotFactory.json', import.meta.url))).abi;
export const slotAbi = JSON.parse(readFileSync(new URL('../out/Mailslot.sol/Mailslot.json', import.meta.url))).abi;
export const slotOf = (factory, ua, backup) => pub.readContract({ address: factory, abi: factoryAbi, functionName: 'slotOf', args: [ua, backup] });
export const holds = async (slot) => ({ BNB: await pub.getBalance({ address: slot }), ...Object.fromEntries(await Promise.all(['USDT', 'USDC'].map(async (t) => [t, await pub.readContract({ address: TOKEN[t], abi: erc20Abi, functionName: 'balanceOf', args: [slot] })]))) });
// Who paid a token into the slot lately: senders of Transfer events to it in the last LOOKBACK blocks (default 20,000, about
// four hours), read CHUNK blocks at a time (default 5,000). Free public RPCs mostly refuse such ranges: then this says so and
// returns nothing. Name payers yourself with PAYERS=0x...,0x... (always needed for plain BNB transfers, which leave no event).
export async function payers(slot, coin) {
    if (coin === 'BNB') return [];
    const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
    const lookback = BigInt(process.env.LOOKBACK ?? 20000); const chunk = BigInt(process.env.CHUNK ?? 5000); const found = new Set();
    try {
        const head = await pub.getBlockNumber();
        for (let to = head; to > head - lookback; to -= chunk) {
            const logs = await pub.getLogs({ address: TOKEN[coin], event: transfer, args: { to: slot }, fromBlock: to - chunk + 1n, toBlock: to });
            for (const l of logs) found.add(l.args.from.toLowerCase());
        }
    } catch (e) { console.log(`could not read ${coin} payers from this RPC (${e.details ?? e.shortMessage ?? e.message}); set PAYERS, or BSC_RPC_URL to one with eth_getLogs`); }
    return [...found];
}
if (import.meta.url === `file://${process.argv[1]}`) { const s = await slotOf(...process.argv.slice(2)); console.log(s); for (const [k, v] of Object.entries(await holds(s))) console.log(k, formatUnits(v, 18)); }
