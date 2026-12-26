import { isAddress, parseAbiItem } from 'viem';
import { TOKEN } from './quote.mjs';

// Each successful forward or rescue empties this token. A transfer before
// the last withdrawal cannot fund today's balance, even at the same amount.
// These are direct senders. An exchange may have sent on someone else's behalf.
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const newest = (a, b) => a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1;
async function transfers(pub, slot, token, fromBlock, toBlock) {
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
export async function tokenPayers(pub, slot, coin, amount, head, { lookback, chunk }) {
    if (coin === 'BNB') throw new Error('plain BNB has no Transfer logs');
    const first = head + 1n > lookback ? head + 1n - lookback : 0n;
    const found = new Set();
    let remaining = amount;
    for (let to = head; to >= first; to -= chunk) {
        const from = to + 1n - first < chunk ? first : to + 1n - chunk;
        for (const log of await transfers(pub, slot, TOKEN[coin], from, to)) {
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
