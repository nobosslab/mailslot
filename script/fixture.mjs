// The quotes the contract tests use. We store no answers of 1Click's API, because its terms limit that to a day.
//   node script/fixture.mjs          test/quotes.json: quotes with made-up numbers, signed with a test key anybody can make
//   node script/fixture.mjs chain    test/forwards.json: three real quotes, read from our public transactions on BNB Chain
// The made-up ones need a contract that trusts the test key (test/Quotes.sol puts it in). The real ones are checked with 1Click's own.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createPublicClient, decodeFunctionData, http, parseAbi } from 'viem';
import { ASSET } from './quote.mjs';
const sha = (x) => createHash('sha256').update(x).digest(), hex = (b) => `0x${Buffer.from(b).toString('hex')}`;
const save = async (file, x) => { await writeFile(file, JSON.stringify(x, null, 1) + '\n'); console.log(file, Object.keys(x).join(' ')); };

if (process.argv[2] === 'chain') {
    const abi = parseAbi(['struct Quote { uint256 amount; uint256 amountOut; uint256 minAmountOut; uint256 refundFee; uint256 withdrawFee; uint256 slippageBps; uint256 timeEstimate; address depositAddress; string amountInFormatted; string amountInUsd; string amountOutFormatted; string amountOutUsd; string deadline; string timeWhenInactive; string timestamp; bytes32 r; bytes32 s; }', 'function openAndForward(string zcash, address backup, address token, Quote q)']);
    const chain = createPublicClient({ transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') }), out = {};
    for (const [name, hash] of [['dec23', '0xd80dcad7f7fbd567a5d32bcb8553074c9f3a4a5eeb1a08d85b658225456e5b96'], ['dec24', '0x5985eb152d94837ade3ade3ffc61e2f6352349755156e0e273eb007b7d10e134'], ['dec25', '0xadfb82f772dd9d55b6d1d1a8ae58b0590483f4e8741d6fd3262cd76625782cb4']]) {
        const tx = await chain.getTransaction({ hash }), { timestamp } = await chain.getBlock({ blockNumber: tx.blockNumber });
        const [zcash, backup, token, q] = decodeFunctionData({ abi, data: tx.input }).args;
        out[name] = { transaction: hash, factory: tx.to, time: String(timestamp), zcash, backup, token, ...Object.fromEntries(Object.entries(q).map(([k, v]) => [k, typeof v === 'bigint' ? String(v) : v])) };
    }
    await save('test/forwards.json', out);
} else {
    const P = 2n ** 255n - 19n, mod = (x) => ((x % P) + P) % P;
    const pow = (b, e) => { let r = 1n; for (b = mod(b); e; e >>= 1n, b = b * b % P) if (e & 1n) r = r * b % P; return r; };
    const inverse = (x) => pow(x, P - 2n), root = (a) => { let r = pow(a, (P + 3n) / 8n); if (mod(r * r - a)) r = mod(r * pow(2n, (P - 1n) / 4n)); if (mod(r * r - a)) throw Error('no root'); return r; };
    const even = (r) => (r & 1n ? P - r : r), D = mod(-121665n * inverse(121666n));
    /** An Ed25519 key as the point the contract calculates with: Edwards to Montgomery to Weierstrass form. */
    function point(key) {
        const y = BigInt(hex(Buffer.from(key).reverse())) & (2n ** 255n - 1n);
        let x = even(root(mod((y * y - 1n) * inverse(D * y * y + 1n)))); if (key[31] >> 7) x = P - x;
        const u = mod((1n + y) * inverse(1n - y)), v = mod((P - even(root(mod(-486664n)))) * u * inverse(x));
        return { x: mod(u + 486662n * inverse(3n)), y: v };
    }
    const word = (n) => `0x${n.toString(16).padStart(64, '0')}`;
    // The same steps for 1Click's key have to give the numbers in the contract.
    const source = await readFile('src/OneClickQuote.sol', 'utf8'), known = (n) => source.match(new RegExp(`${n} = (0x[0-9a-f]{64})`))[1];
    const theirs = point(Buffer.from(known('KEY').slice(2), 'hex'));
    if (word(theirs.x) !== known('KEY_X') || word(theirs.y) !== known('KEY_Y')) throw Error('the conversion of the key is wrong');

    const secret = createPrivateKey({ format: 'der', type: 'pkcs8', key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), sha('mailslot: a test key for made-up quotes')]) });
    const key = createPublicKey(secret).export({ format: 'der', type: 'spki' }).subarray(-32), at = point(key);
    const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const base58 = (b) => { let n = BigInt(hex(b)), s = ''; for (; n; n /= 58n) s = ABC[Number(n % 58n)] + s; return '1'.repeat(b.findIndex((x) => x)) + s; };
    const slot = '0x72fe26f1a9907ed18521316513c60be06b164553'; // of test/ua.txt and backup 0xBAC0 behind the factory of the tests
    const ua = (await readFile('test/ua.txt', 'utf8')).trim(), thief = (await readFile('test/ua-thief.txt', 'utf8')).trim();
    /** COIN, amount, its dollars, zatoshi out, their dollars at 700 USD for a ZEC. The payout fee is 0.224 USD. */
    function made(coin, amount, amountInFormatted, amountInUsd, amountOut, amountOutUsd, refundFee, depositAddress, recipient = ua) {
        const q = { amount, amountOut: String(amountOut), minAmountOut: String(amountOut * 98 / 100), refundFee, withdrawFee: '32000', slippageBps: 200, timeEstimate: 150, depositAddress,
            amountInFormatted, amountInUsd, amountOutFormatted: String(amountOut / 1e8), amountOutUsd, deadline: '2026-12-25T20:36:29.000Z', timeWhenInactive: '2026-12-25T20:36:29.000Z', timestamp: '2026-12-22T20:16:29.000Z' };
        const text = JSON.stringify({ amount, amountIn: amount, amountInFormatted, amountInUsd, amountOut: q.amountOut, amountOutFormatted: q.amountOutFormatted, amountOutUsd, deadline: q.deadline, depositAddress, depositType: 'ORIGIN_CHAIN',
            destinationAsset: 'nep141:zec.omft.near', dry: false, minAmountIn: amount, minAmountOut: q.minAmountOut, originAsset: ASSET[coin], recipient, recipientType: 'DESTINATION_CHAIN', refundFee, refundTo: slot, refundType: 'ORIGIN_CHAIN',
            slippageTolerance: q.slippageBps, swapType: 'EXACT_INPUT', timeEstimate: q.timeEstimate, timeWhenInactive: q.timeWhenInactive, timestamp: q.timestamp, withdrawFee: q.withdrawFee });
        const s = sign(null, Buffer.from(base58(sha(text))), secret);
        return { ...q, r: hex(s.subarray(0, 32)), s: hex(s.subarray(32)) };
    }
    const to = ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333', '0x4444444444444444444444444444444444444444', '0x5555555555555555555555555555555555555555'];
    await save('test/quotes.json', {
        key: { x: word(at.x), y: word(at.y), bytes: hex(key) },
        usdt: made('USDT', '10000000000000000000', '10.0', '9.990000000000', 1_400_000, '9.800000000000', '10000000000000000', to[0]),
        usdt3: made('USDT', '3000000000000000000', '3.0', '2.997000000000', 396_000, '2.772000000000', '10000000000000000', to[1]),
        usdc: made('USDC', '25000000000000000000', '25.0', '25.000000000000', 3_530_000, '24.710000000000', '10000000000000000', to[2]),
        bnb: made('BNB', '50000000000000000', '0.05', '30.000000000000', 4_230_000, '29.610000000000', '200000000000000', to[3]),
        thief: made('USDT', '10000000000000000000', '10.0', '9.990000000000', 1_400_000, '9.800000000000', '10000000000000000', to[4], thief),
    });
}
