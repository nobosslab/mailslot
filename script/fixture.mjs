// Saves real signed quotes for the tests. node script/fixture.mjs SLOT
import { readFile, writeFile } from 'node:fs/promises';
import { ask, toQuote } from './quote.mjs';
const slot = process.argv[2]; const zcashAddress = (await readFile('test/ua.txt', 'utf8')).trim();
const out = {};
for (const [k, coin, amount] of [['usdt', 'USDT', 10n * 10n ** 18n], ['usdt3', 'USDT', 3n * 10n ** 18n], ['usdc', 'USDC', 25n * 10n ** 18n], ['bnb', 'BNB', 5n * 10n ** 16n]]) {
    const a = await ask({ coin, amount, slot, zcashAddress }); await writeFile(`test/raw-${k}.json`, JSON.stringify(a, null, 1)); out[k] = toQuote(a);
}
// Someone else's quote: a different Zcash address, otherwise the same.
const other = (await readFile('test/ua-thief.txt', 'utf8')).trim();
out.thief = toQuote(await ask({ coin: 'USDT', amount: 10n * 10n ** 18n, slot, zcashAddress: other }));
await writeFile('test/quotes.json', JSON.stringify(out, null, 1)); console.log(Object.entries(out).map(([k, q]) => `${k} ${q.amountInUsd} -> ${q.amountOutUsd} fee ${q.refundFee}`).join('\n'));
