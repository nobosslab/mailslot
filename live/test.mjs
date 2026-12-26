// The real live/server.mjs on a copy of BNB Chain (anvil), with 1Click's real signed quotes and a stand-in for its status.
// No real transaction. About a minute.   node live/test.mjs [WORDS OF A TEST'S NAME]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, encodeFunctionData, erc20Abi, http, keccak256, pad, parseAbi, parseEther, parseUnits, toHex } from 'viem';
import { bsc } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { TOKEN, toQuote, ask } from '../script/quote.mjs';
const here = fileURLToPath(new URL('.', import.meta.url)); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOT = '0x228Ad8306884C4fE019DcAb68827F283B8909672'; const SITE = 'https://nobosslab.com'; const only = process.argv.slice(2).join(' ');
const port = 21000 + Math.floor(Math.random() * 20000); const node = `http://127.0.0.1:${port}`;
const anvil = spawn(join(here, '../node_modules/.bin/anvil'), ['--fork-url', 'https://bsc-rpc.publicnode.com', '--chain-id', '56', '--port', String(port), '--silent', '--gas-price', '50000000', '--base-fee', '0'], { stdio: 'inherit' });
const pub = createPublicClient({ chain: bsc, transport: http(node) }); const anv = createTestClient({ mode: 'anvil', chain: bsc, transport: http(node) });
process.on('exit', () => anvil.kill());
for (let i = 0; ; i++) { try { await pub.getBlockNumber(); break; } catch (e) { if (i > 60) throw e; await sleep(300); } }
const usdt = (a) => pub.readContract({ address: TOKEN.USDT, abi: erc20Abi, functionName: 'balanceOf', args: [a] });
const setUsdt = (a, v) => anv.setStorageAt({ address: TOKEN.USDT, index: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [a, 1n])), value: pad(toHex(v)) });

// What the server asks are three nodes: the same copy, but each can lie. The gas price is what the real network wants.
const lie = { rule: () => undefined };
const nodes = await Promise.all([0, 1, 2].map((i) => new Promise((r) => { const s = createServer(async (req, res) => {
  let t = ''; for await (const c of req) t += c; const b = JSON.parse(t); const v = b.method === 'eth_gasPrice' ? '0x2faf080' : lie.rule(b.method, b.params, i);
  res.writeHead(200, { 'content-type': 'application/json' }); if (v !== undefined) return res.end(JSON.stringify({ jsonrpc: '2.0', id: b.id, ...(v?.error ? v : { result: v }) }));
  res.end(await (await fetch(node, { method: 'POST', headers: { 'content-type': 'application/json' }, body: t }).catch(() => ({ text: () => '' }))).text());
}).listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)); s.unref(); })));

// 1Click: quotes are the real ones, the state of a swap is what the test says.
const click = { quotes: 0, dead: false, deadQuotes: false, says: () => ['SUCCESS'], seen: new Map(), out: {} };
const ZHASH = 'ab'.repeat(32);
const oneClick = createServer(async (req, res) => {
  const end = (c, b) => res.writeHead(c, { 'content-type': 'application/json' }).end(typeof b === 'string' ? b : JSON.stringify(b));
  if (click.dead) return end(503, '<html>');
  if (req.method === 'POST') {
    let t = ''; for await (const c of req) t += c; const b = JSON.parse(t); if (click.deadQuotes && !b.dry) return end(503, {});
    if (!b.dry) click.quotes++;
    const r = await fetch('https://1click.chaindefuser.com/v0/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: t }); return end(r.status, await r.text());
  }
  const d = new URL(req.url, 'http://x').searchParams.get('depositAddress'); const n = (click.seen.get(d) ?? 0) + 1; click.seen.set(d, n);
  const order = [...click.seen.keys()].indexOf(d); const [status] = click.says(order, n);
  if (status === 'REFUNDED' && n === 2) { const v = await usdt(d); await setUsdt(d, 0n); await setUsdt(SLOT, (await usdt(SLOT)) + v - 10n ** 16n); }
  return end(200, { status, updatedAt: new Date().toISOString(), swapDetails: status === 'SUCCESS' ? { amountInUsd: '2', amountOutUsd: '1.73', amountOutFormatted: '0.0022', destinationChainTxHashes: [{ hash: ZHASH, explorerUrl: '' }], ...click.out } : {} });
});
await new Promise((r) => oneClick.listen(0, '127.0.0.1', r)); const click0 = `http://127.0.0.1:${oneClick.address().port}/`;

const others = privateKeyToAccount(generatePrivateKey()); await anv.setBalance({ address: others.address, value: parseEther('1') });
async function world({ money = 10n, count = 6, runs = [], stop = false, slow = '1200000' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mailslot-live-')); const payer = generatePrivateKey(), gas = generatePrivateKey(); const P = privateKeyToAccount(payer).address, G = privateKeyToAccount(gas).address;
  await anv.setBalance({ address: P, value: parseEther('0.001') }); await anv.setBalance({ address: G, value: parseEther('0.02') }); await setUsdt(P, parseUnits(String(money), 18)); await setUsdt(SLOT, 0n);
  const signed = await new Promise((done) => { let o = ''; const c = spawn(process.execPath, [join(here, 'sign.mjs'), String(count)], { env: { ...process.env, PRIVATE_KEY: payer, FIRST: '0' }, stdio: ['ignore', 'pipe', 'inherit'] }); c.stdout.on('data', (x) => (o += x)); c.on('close', () => done(o)); });
  const put = (n, t) => writeFileSync(join(dir, n), t, { mode: 0o600 }); put('signed.json', signed); put('gas.key', gas); put('judges.word', 'JUDGE\n'); put('state.json', JSON.stringify({ runs })); if (stop) put('STOP', '');
  lie.rule = () => undefined; Object.assign(click, { quotes: 0, dead: false, deadQuotes: false, says: () => ['SUCCESS'], seen: new Map(), out: {} });
  const w = { dir, P, G, put, slow, state: () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')), out: '' };
  w.up = async () => {
    w.out = ''; w.child = spawn(process.execPath, [join(here, process.env.SERVER ?? 'server.mjs')], { env: { ...process.env, DIR: dir, PORT: '0', RPCS: nodes.join(), ONECLICK: click0, TICK: '300', SLOW: w.slow } }); w.child.stderr.on('data', (x) => process.stderr.write(x));
    await new Promise((r, bad) => { w.child.stdout.on('data', (x) => { w.out += x; const m = w.out.match(/open at (\d+)/); if (m) { w.url = `http://127.0.0.1:${m[1]}`; r(); } }); w.child.on('close', () => bad(new Error('the server ended'))); });
  };
  w.kill = () => new Promise((r) => { if (w.child.exitCode !== null || w.child.signalCode) return r(); w.child.on('close', r); w.child.kill('SIGKILL'); });
  w.press = async (body = {}, headers = {}) => { const r = await fetch(`${w.url}/run`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { code: r.status, ...(await r.json().catch(() => ({}))) }; };
  w.see = async (q = '') => (await fetch(`${w.url}/run${q}`)).json();
  w.until = async (f, what, ms = 25000) => { for (const t = Date.now(); ; await sleep(120)) { const v = await w.see('?for=JUDGE').catch(() => ({})); if (f(v)) return v; if (Date.now() - t > ms) throw new Error(`waited for ${what}, have ${JSON.stringify(v)}`); } };
  w.done = (n = 1) => w.until((v) => v.done >= n && !v.run, `${n} finished`); w.end = async () => { await w.kill(); rmSync(dir, { recursive: true }); };
  await w.up(); return w;
}
const same = (a, b, what) => { if (String(a) !== String(b)) throw new Error(`${what}: ${a}, expected ${b}`); };
const yes = (v, what) => { if (!v) throw new Error(what); };
const U = (n) => parseUnits(String(n), 18);
const SUCCESS = (at, over = {}) => ({ n: 1, at, judge: false, pay: { nonce: -1, hash: '0x' + '11'.repeat(32), at, block: 1 }, forwards: [], end: { status: 'SUCCESS', at }, lost: 0.28, ...over });

const tests = {
  'one press pays once, and says what happened': async (w) => {
    const seen = await w.see(); yes(seen.open && seen.payer === w.P && !seen.run, `closed: ${JSON.stringify(seen)}`);
    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => w.press(i % 2 ? { for: 'JUDGE' } : {})));
    same(all.filter((r) => r.code === 202).length, 1, '30 presses at once started'); yes(all.filter((r) => r.code !== 202).every((r) => r.code === 409 && r.why === 'busy'), 'the others hear busy');
    const v = await w.done(); same(await usdt(w.P), U(8), 'the payer has'); same(await usdt(SLOT), 0n, 'the slot has'); same(await usdt(v.last.forwards[0].deposit), U(2), '1Click has'); same(click.quotes, 1, 'quotes asked, before the payment');
    same(v.last.end.zcash, ZHASH, 'Zcash transaction'); const r = await pub.getTransactionReceipt({ hash: v.last.pay.hash }); same(r.status, 'success', 'payment'); yes(!JSON.stringify(v).includes('raw'), 'a signed transaction is shown');
    const again = await w.press(); same(again.why, 'gap', 'a second guest at once hears'); yes(again.next > Date.now(), 'when'); same((await w.press({ for: 'JUDGE' })).code, 202, 'a judge may'); await w.done(2); same(await usdt(w.P), U(6), 'the payer has');
  },
  'killed at any moment, it goes on and pays once': async (w) => {
    let kills = 0;
    for (const at of [(v) => v.run, (v) => v.run?.pay.at, (v) => v.run?.forwards.length, (v) => v.run?.forwards[0]?.sent]) {
      const n = w.state().runs.length + 1; click.says = () => ['PROCESSING']; const p = w.press({ for: 'JUDGE' }).catch(() => ({})); await w.until(at, 'the moment to kill'); await w.kill(); await p; await w.up(); kills++; click.says = () => ['SUCCESS'];
      await w.done(n); same(await usdt(w.P), U(10 - 2 * n), `after kill ${kills} the payer has`); same(await usdt(SLOT), 0n, 'the slot has'); same(w.state().runs.at(-1).forwards.length, 1, 'forwards');
    }
  },
  'a refund is forwarded again once, and the next payment takes the rest along': async (w) => {
    click.says = (order, n) => (order === 0 && n > 1 ? ['REFUNDED'] : order === 0 ? ['PROCESSING'] : ['SUCCESS']);
    same((await w.press()).code, 202, 'pressed'); const v = await w.done(); same(v.last.forwards.length, 2, 'forwards'); yes(v.last.forwards[0].back && !v.last.forwards[1].back, 'the first came back'); same(await usdt(w.P), U(8), 'the payer has');
    await w.kill(); w.slow = '7000'; await w.up(); click.seen.clear(); click.says = (_, n) => (n > 1 ? ['REFUNDED'] : ['PROCESSING']); await w.press({ for: 'JUDGE' }); await w.until((s) => s.run?.forwards.length > 1, 'the second try'); click.deadQuotes = true; const x = await w.until((s) => !s.run && s.why, 'the end');
    same(x.why, 'trouble', 'then it rests'); yes(x.next > Date.now() + 500e3 && x.next < Date.now() + 700e3, 'ten minutes'); same((await w.press({ for: 'JUDGE' })).code, 409, 'pressed again'); const rest = await usdt(SLOT); yes(rest > U(1.8) && rest < U(2), `in the slot: ${rest}`);
    await w.kill(); const st = w.state(); same(st.runs[1].end.status, 'STOPPED', 'it ended'); same(st.runs[1].refunds, 2, 'two refunds'); yes(st.runs[1].lost >= 2.28 && st.runs[1].lost <= 2.60, 'refund costs reserved'); st.runs[1].end.at -= 601e3; w.put('state.json', JSON.stringify(st)); w.slow = '1200000'; await w.up(); click.deadQuotes = false; click.says = () => ['SUCCESS']; same((await w.press({ for: 'JUDGE' })).code, 202, 'ten minutes later'); const y = await w.done(2); same(await usdt(SLOT), 0n, 'the slot has'); same(await usdt(y.last.forwards[0].deposit), rest + U(2), '1Click has');
  },
  '1Click dead before, or in the middle': async (w) => {
    click.dead = true; same((await w.press()).why, '1click', 'before'); click.dead = false; click.deadQuotes = true; same((await w.press()).why, '1click', 'no quotes'); same(await usdt(w.P), U(10), 'the payer has');
    click.deadQuotes = false; click.says = (order, n) => (order === 0 && n > 1 ? ['REFUNDED'] : ['PROCESSING']); same((await w.press()).code, 202, 'pressed'); click.deadQuotes = true; await w.until((v) => v.run?.wait === '1click', 'it says so'); same(await usdt(SLOT), U(1.99), 'the slot has');
    click.deadQuotes = false; await w.until((v) => v.run?.forwards[1]?.sent, 'forwarded'); click.dead = true; await w.until((v) => v.run?.wait === '1click', 'it says so again'); click.says = () => ['SUCCESS']; click.dead = false; await w.done(); same(await usdt(w.P), U(8), 'the payer has');
  },
  '1Click silent or odd: counted as lost until it speaks plainly': async (w) => {
    await w.kill(); w.slow = '5000'; await w.up(); click.says = () => ['PROCESSING']; same((await w.press()).code, 202, 'pressed'); await w.until((v) => !v.run && v.why === 'trouble', 'put aside'); let r = w.state().runs[0]; same(r.end.status, 'SLOW', 'ended'); yes(r.lost > 2, 'counted as lost'); same((await (await fetch(`${w.url}/health`)).json()).bad, 1, 'the alarm hears');
    click.says = () => ['SUCCESS']; await w.kill(); await w.up(); await w.see(); await w.kill(); const st = w.state(); st.runs[0].end.at -= 601e3; w.put('state.json', JSON.stringify(st)); await w.up(); await w.done(); r = w.state().runs[0]; same(r.end.status, 'SUCCESS', 'it did arrive'); yes(r.lost > 0.26 && r.lost < 0.4, `lost ${r.lost}`);
    click.out = { amountOutUsd: 'NaN', amountOutFormatted: '<img src=x>', amountInUsd: '-1e99' }; same((await w.press({ for: 'JUDGE' })).code, 202, 'pressed'); const v = await w.done(2); same(v.last.end.zec, null, 'an odd sum'); same(v.last.end.usd, null, 'an odd price'); yes(w.state().runs[1].lost > 2, 'counted as lost'); yes(!JSON.stringify(v).includes('<img'), 'shown to nobody');
  },
  'every cost counts, and money that comes late opens the door again': async (w) => {
    const now = Date.now(), H = 3600e3; const lost = async () => (await (await fetch(`${w.url}/health`)).json()).lostUsd; const again = async (runs, other) => { await w.kill(); w.put('state.json', JSON.stringify({ runs })); if (other !== undefined) w.put('other.json', other); await w.up(); };
    click.says = (order, n) => (order === 0 && n > 1 ? ['REFUNDED'] : order === 0 ? ['PROCESSING'] : ['SUCCESS']); same((await w.press()).code, 202, 'pressed'); await w.done(); const r = w.state().runs[0];
    const paid = await pub.getTransactionReceipt({ hash: r.pay.hash }); const gasUsd = Number(paid.gasUsed * paid.effectiveGasPrice) / 1e15; yes(gasUsd > 0 && Math.abs(r.extra - gasUsd - 0.14) < 1e-9, `the payment's gas and one refund: ${r.extra}`); yes(Math.abs(r.lost - r.gas - r.extra - 0.27) < 1e-9, `all of it: ${r.lost}`);
    const old = Array.from({ length: 32 }, (_, i) => SUCCESS(now - 20 * 24 * H + i * H, { judge: true, lost: 0.25 })); const late = { ...SUCCESS(now - 48 * H, { judge: true }), forwards: [{ hash: '0x' + '22'.repeat(32), deposit: '0x' + '33'.repeat(20), at: now, sent: true, own: true }], gas: 0.02, extra: 0.01, lost: 2.03, end: { status: 'SLOW', at: now - 47 * H } };
    click.says = () => ['PROCESSING']; click.seen.clear(); await again([...old, late]); same((await w.see('?for=JUDGE')).why, 'total', 'with 2 USD on their way it is closed'); yes(click.seen.size === 1, 'and it asked all the same');
    click.says = () => ['SUCCESS']; await again([...old, late]); const v = await w.see('?for=JUDGE'); yes(v.open, `open again: ${v.why}`); same(w.state().runs.at(-1).end.status, 'SUCCESS', 'the late one'); yes(Math.abs((await lost()) - (32 * 0.256 + 0.3)) < 0.002, `lost ${await lost()}`);
    await again([], JSON.stringify([{ at: 'x', usd: 0.15, why: 'refill' }, { usd: 0.1 }])); same(await lost(), 0.25, 'other costs'); await again([], JSON.stringify([{ usd: 9.95 }])); same((await w.press({ for: 'JUDGE' })).why, 'total', 'other costs close it'); for (const bad of ['', '{}', '[{}]', '[{"usd":-5}]', '[{"usd":"0"}]', '[{"usd":null}]']) { await again([], bad); same((await w.press({ for: 'JUDGE' })).why, 'total', `other.json ${bad}`); }
  },
  'reserve covers a refund, retry, restart and timeout': async (w) => {
    const lost = async () => (await (await fetch(`${w.url}/health`)).json()).lostUsd;
    const reserve = (usd) => w.put('other.json', JSON.stringify([{ usd }]));
    reserve(9.90); same((await w.press()).why, 'total', 'old guard admitted 9.90'); same(click.quotes, 0, 'quotes before refusal');
    reserve(9.400001); same((await w.press()).why, 'total', 'one microdollar over');
    reserve(9.4); await setUsdt(SLOT, 1n); same((await w.press()).why, 'total', 'one unit already in the slot');
    await setUsdt(SLOT, 0n); click.says = (order, n) => order === 0 && n > 1 ? ['REFUNDED'] : ['PROCESSING'];
    same((await w.press()).code, 202, 'boundary admitted'); same(await lost(), 12, 'active reserve');
    await w.until((v) => v.run?.forwards[1]?.sent, 'second forward'); await w.kill(); w.slow = '1'; await w.up();
    await w.until((v) => !v.run && v.why === 'trouble', 'timeout');
    const r = w.state().runs[0]; same(r.end.status, 'SLOW', 'held until settlement'); same(r.refunds, 1, 'one refund');
    yes(r.lost > 2.14 && r.lost + 9.4 <= 12, `all costs covered: ${r.lost}`); same(await usdt(w.P), U(8), 'one payment');
    await w.kill(); click.says = () => ['SUCCESS']; await w.up(); await w.done();
    yes(await lost() < 10, 'late receipt releases unused principal');
  },
  'gas budget keeps a dropped attempt after restart and refuses an expensive retry': async (w) => {
    await w.kill(); w.slow = '18000'; await w.up(); const withheld = new Set();
    lie.rule = (m, p) => {
      if (m === 'eth_estimateGas') return '0x271000'; // 2,560,000 plus margin costs 0.176
      if (m === 'eth_sendRawTransaction' && p[0].length > 1800) { const h = keccak256(p[0]); withheld.add(h); return h; }
    };
    same((await w.press()).code, 202, 'started');
    await w.until((v) => v.run?.forwards.length && withheld.size, 'broadcast without a receipt'); await w.kill();
    const saved = w.state().runs[0]; same(saved.gasWei, '176000000000000', 'held before send');
    await w.up(); await w.until((v) => !v.run && v.why === 'trouble', 'over budget');
    const r = w.state().runs[0]; same(r.end.status, 'STOPPED', 'stopped'); same(withheld.size, 1, 'one distinct forward');
    same(r.gas, 0.176, 'dropped gas counted once'); same(r.dropped.length, 1, 'one drop');
    yes(r.lost > 2.176 && r.lost < 2.186, `includes principal and payment gas: ${r.lost}`);
    same(await usdt(w.P), U(8), 'one payment');
  },
  'somebody else forwards first': async (w) => {
    const p = await w.press({ hand: true }); same(p.code, 202, 'pressed'); await w.until((v) => v.run?.wait === 'hand', 'it waits for the visitor'); yes(!w.state().runs[0].forwards.length, 'it did not forward');
    const OURS = { ua: 'u17qjvajj92xxqpysr5z0prngalesetqe9mw8yc8zgphsxc3fulmemqqtndw337cuwdckuke8gtpwj6pz8lsrjymmywjvwtwvlguwkm2f850k5r77xjlm74vegmmv6mdasqgdmvcv0jx93u7mc4sngy04787z067f86h99sqhhyc4z7ztf', backup: '0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6' };
    const abi = JSON.parse(readFileSync(join(here, '../out/Mailslot.sol/MailslotFactory.json'))).abi; const wallet = createWalletClient({ account: others, chain: bsc, transport: http(node) }); let hash;
    for (let i = 0; !hash && i < 8; i++) { const q = toQuote(await ask({ coin: 'USDT', amount: U(2), slot: SLOT, zcashAddress: OURS.ua })); hash = await wallet.writeContract({ address: '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7', abi, functionName: 'openAndForward', args: [OURS.ua, OURS.backup, TOKEN.USDT, q], gas: 900000n }).catch(() => null); if (hash && (await pub.getTransactionReceipt({ hash })).status !== 'success') hash = null; if (!hash) await sleep(3000); }
    yes(hash, 'no fair quote in eight tries'); const v = await w.done(); same(v.last.forwards[0].hash, hash, 'the forward shown'); yes(!v.last.forwards[0].own, 'as somebody else\'s'); same(v.last.forwards.length, 1, 'forwards');
  },
  'nodes that lag, lie or forget': async (w) => {
    // One node knows nothing of our payments, one invents a number far ahead: the middle one decides.
    lie.rule = (m, p, i) => (m === 'eth_getTransactionCount' && i !== 1 ? (i ? '0xfff' : '0x0') : undefined);
    same((await w.press({ for: 'JUDGE' })).code, 202, 'pressed'); await w.done(); same((await w.press({ for: 'JUDGE' })).code, 202, 'and again'); await w.done(2); same(await usdt(w.P), U(6), 'the payer has'); same(w.state().runs.map((r) => r.gasNonce), '0,1', 'numbers of the forwards');
    // All forget the last payment: no second one with the same number, it closes for the moment.
    lie.rule = (m, p) => (m === 'eth_getTransactionCount' ? '0x1' : undefined); const x = await w.press({ for: 'JUDGE' }); same(x.why, 'chain', 'it hears'); same(w.state().runs.length, 2, 'payments');
    // Nobody has the block yet, and the log of a stranger's worthless coin comes first.
    lie.rule = (m, p) => (m === 'eth_getBlockByNumber' && p[0] !== 'latest' ? null : undefined); same((await w.press({ for: 'JUDGE' })).code, 202, 'pressed'); await w.done(3); same(await usdt(w.P), U(4), 'the payer has');
  },
  'doors: other sites, limits, no money, strangers\' money': async (w) => {
    same((await w.press({}, { origin: 'https://evil.example' })).code, 403, 'another site'); same((await w.press({}, { 'content-type': 'text/plain' })).code, 403, 'a plain form'); same((await fetch(`${w.url}/run`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), SITE, 'allowed site'); same((await w.press({ for: 'x'.repeat(2000) })).code, 413, 'a long word');
    const now = Date.now(), H = 3600e3; const say = async (runs, judge) => { await w.kill(); w.put('state.json', JSON.stringify({ runs })); await w.up(); return (await w.press(judge ? { for: 'JUDGE' } : {})).why; };
    const many = (n, o) => Array.from({ length: n }, (_, i) => SUCCESS(now - 23 * H + i * H, { judge: true, ...o }));
    same(await say(many(12), true), 'day', '12 in a day'); same(await say(many(4, { judge: false })), 'day', '4 guests in a day'); same(await say(many(40).map((r) => ({ ...r, at: now - 9 * 24 * H })), true), 'total', '40 in all'); same(await say(many(15).map((r) => ({ ...r, judge: false, at: now - 9 * 24 * H }))), 'total', '15 guests'); same(await say([SUCCESS(now - 48 * H, { lost: 9.95 })], true), 'total', 'the next one could pass 12 USD'); same(await say([SUCCESS(now - 48 * H, { end: { status: 'STOPPED', at: now } })], true), 'trouble', 'the last one failed');
    await setUsdt(SLOT, U(50)); same(await say([], true), 'trouble', '50 USDT of somebody'); await setUsdt(SLOT, 0n); await setUsdt(w.P, U(1)); same(await say([], true), 'money', 'one USDT left'); await setUsdt(w.P, U(10)); w.put('STOP', ''); same((await w.press({ for: 'JUDGE' })).why, 'stopped', 'STOP'); same(await usdt(w.P), U(10), 'the payer has');
    await w.kill(); rmSync(join(w.dir, 'state.json')); await w.up().then(() => { throw new Error('it opened without its notes'); }, (e) => same(e.message, 'the server ended', 'without state.json'));
  },
};
let bad = 0;
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  const t = Date.now(); let w; try { w = await world(); await test(w); console.log(`PASS ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log(`FAIL ${name}: ${e.message}\n${w?.out ?? ''}`); }
  await w?.end().catch(() => {});
}
oneClick.close(); anvil.kill(); process.exit(bad ? 1 : 0);
