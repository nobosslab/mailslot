// node script/slot.mjs FACTORY ZCASH_ADDRESS BACKUP -> the slot's address and what is in it
import { readFileSync } from 'node:fs';
import { createPublicClient, http, erc20Abi, formatUnits, isAddress, parseAbiItem } from 'viem';
import { bsc } from 'viem/chains';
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

// Each successful forward or rescue empties this token. A transfer before
// the last withdrawal cannot fund today's balance, even at the same amount.
// These are direct senders. An exchange may have sent on someone else's behalf.
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const newest = (a, b) => a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1;
async function transfers(slot, token, fromBlock, toBlock) {
    const read = (args) => pub.getLogs({ address: token, event: transfer, args, fromBlock, toBlock, strict: true });
    const [incoming, outgoing] = await Promise.all([read({ to: slot }), read({ from: slot })]);
    const seen = new Set(), logs = [];
    for (const [direction, rows] of [['to', incoming], ['from', outgoing]]) {
        for (const log of rows) {
            const { blockNumber, logIndex, args } = log;
            if (log.removed || log.address?.toLowerCase() !== token.toLowerCase() ||
                typeof blockNumber !== 'bigint' || blockNumber < fromBlock || blockNumber > toBlock ||
                !Number.isSafeInteger(logIndex) || logIndex < 0 ||
                args?.[direction]?.toLowerCase() !== slot.toLowerCase() ||
                typeof args.value !== 'bigint' || args.value < 0n) throw new Error('inconsistent transfer history');
            if (args.value === 0n || args.from.toLowerCase() === args.to.toLowerCase()) continue;
            const id = blockNumber + ':' + logIndex;
            if (seen.has(id)) throw new Error('duplicate transfer log');
            seen.add(id);
            logs.push(log);
        }
    }
    return logs.sort(newest);
}
export async function payers(slot, coin, amount, head, { lookback, chunk }) {
    if (coin === 'BNB') throw new Error('plain BNB has no Transfer logs');
    const first = head + 1n > lookback ? head + 1n - lookback : 0n;
    const found = new Set();
    let remaining = amount;
    for (let to = head; to >= first; to -= chunk) {
        const from = to + 1n - first < chunk ? first : to + 1n - chunk;
        for (const log of await transfers(slot, TOKEN[coin], from, to)) {
            const { from: sender, value } = log.args;
            if (sender.toLowerCase() === slot.toLowerCase()) throw new Error('incomplete history since the last withdrawal');
            if (!isAddress(sender) || sender.toLowerCase() === TOKEN.BNB) throw new Error('unknown transfer sender');
            found.add(sender.toLowerCase());
            remaining -= value;
            if (remaining === 0n) return [...found];
            if (remaining < 0n) throw new Error('transfers exceed the balance');
        }
    }
    throw new Error('recent transfers do not cover the balance');
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const s = await slotOf(...process.argv.slice(2));
    console.log(s);
    for (const [k, v] of Object.entries(await holds(s))) console.log(k, formatUnits(v, 18));
}
