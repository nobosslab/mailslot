// node script/slot.mjs FACTORY ZCASH_ADDRESS BACKUP -> the slot's address and what is in it
import { readFileSync } from 'node:fs';
import { createPublicClient, http, erc20Abi, formatUnits } from 'viem';
import { bsc } from 'viem/chains';
import { tokenPayers } from './history.mjs';
import { TOKEN } from './quote.mjs';

export const pub = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') });
export const factoryAbi = JSON.parse(readFileSync(new URL('../out/Mailslot.sol/MailslotFactory.json', import.meta.url))).abi;
export const slotAbi = JSON.parse(readFileSync(new URL('../out/Mailslot.sol/Mailslot.json', import.meta.url))).abi;
export const slotOf = (factory, ua, backup) => pub.readContract({ address: factory, abi: factoryAbi, functionName: 'slotOf', args: [ua, backup] });
export const coins = ['BNB', 'USDT', 'USDC'];
export function balance(slot, coin, blockNumber) {
    return coin === 'BNB' ? pub.getBalance({ address: slot, blockNumber })
        : pub.readContract({ address: TOKEN[coin], abi: erc20Abi, functionName: 'balanceOf', args: [slot], blockNumber });
}
export async function holds(slot) {
    return Object.fromEntries(await Promise.all(coins.map(async (coin) => [coin, await balance(slot, coin)])));
}

export function historyWindow() {
    const read = (key, fallback) => {
        const value = process.env[key] ?? fallback;
        if (!/^[1-9]\d*$/.test(value)) throw new Error(key + ' must be a positive number of blocks');
        return BigInt(value);
    };
    return { lookback: read('LOOKBACK', '20000'), chunk: read('CHUNK', '5000') };
}

export const payers = (...args) => tokenPayers(pub, ...args);

if (import.meta.url === `file://${process.argv[1]}`) {
    const s = await slotOf(...process.argv.slice(2));
    console.log(s);
    for (const [k, v] of Object.entries(await holds(s))) console.log(k, formatUnits(v, 18));
}
