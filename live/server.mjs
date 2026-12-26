// "Send 2 real USDT through it": anybody may start one payment of OUR money into OUR slot and watch it arrive as shielded ZEC.
// What this server holds: a key with about a dollar of BNB for gas, and payments of 2 USDT into the slot that were signed
// beforehand on another machine. The key that signed them is not here. So whoever steals the server can pay our slot and
// burn the gas; the slot itself pays only 1Click deposits signed for our own Zcash address.
//   DIR=/var/lib/mailslot node server.mjs      DIR holds gas.key, signed.json (live/sign.mjs), state.json, judges.word, STOP
// Every step is written down before it is taken, and every transaction has a fixed nonce, so a restart repeats nothing.
// Anybody may forward or disturb our slot for a few cents. So nothing waits for ever: a payment that takes longer than
// LIMIT.slow is put aside, its money counts as lost until 1Click says otherwise, and the door opens again after a pause.
import { createServer } from 'node:http';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPublicClient, encodeFunctionData, erc20Abi, fallback, formatEther, http, keccak256, parseAbi, parseAbiItem, parseEther, parseTransaction, parseUnits } from 'viem';
import { bsc } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { TOKEN, toQuote, ASSET } from '../script/quote.mjs';

const env = process.env; const DIR = env.DIR ?? '/var/lib/mailslot';
const ONECLICK = env.ONECLICK ?? 'https://1click.chaindefuser.com/v0/';
const RPCS = (env.RPCS ?? 'https://bsc-rpc.publicnode.com,https://bsc-dataseed.bnbchain.org,https://bsc-dataseed1.defibit.io').split(',');
const ORIGINS = (env.ORIGINS ?? 'https://nobosslab.com').split(',');
export const FACTORY = '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7';
export const OURS = { ua: 'u17qjvajj92xxqpysr5z0prngalesetqe9mw8yc8zgphsxc3fulmemqqtndw337cuwdckuke8gtpwj6pz8lsrjymmywjvwtwvlguwkm2f850k5r77xjlm74vegmmv6mdasqgdmvcv0jx93u7mc4sngy04787z067f86h99sqhhyc4z7ztf', backup: '0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6', slot: '0x228Ad8306884C4fE019DcAb68827F283B8909672' };
const AMOUNT = parseUnits('2', 18);
// Reserve the whole next payment, including anything already in the slot. The 60 cents cover
// 0.006 for payment gas, 0.30 across all forwarding attempts and two refunds at 2% of 7 USDT.
// Conversion for the counter: 1 USDT = 1 USD, 1 BNB = 1,000 USD. This does not insure exchange rates.
const LIMIT = { day: 12, total: 40, guestDay: 4, guestTotal: 15, guestGap: 30 * 60e3, lostUsd: 12, fees: 0.60, refunds: 2, gasWei: 300_000_000_000_000n, reverts: 5, slow: Number(env.SLOW ?? 20 * 60e3), pause: 10 * 60e3, hold: parseUnits('7', 18), hand: 100e3, gasPrice: BigInt(env.GAS_CAP ?? 1_000_000_000) };
const DAY = 86400e3; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const TICK = Number(env.TICK ?? 3000);

const quoteTuple = '(uint256 amount, uint256 amountOut, uint256 minAmountOut, uint256 refundFee, uint256 withdrawFee, uint256 slippageBps, uint256 timeEstimate, address depositAddress, string amountInFormatted, string amountInUsd, string amountOutFormatted, string amountOutUsd, string deadline, string timeWhenInactive, string timestamp, bytes32 r, bytes32 s)';
const abi = parseAbi([`function openAndForward(string zcashAddress, address backup, address token, ${quoteTuple} q) returns (address slot)`, ...['NotShielded', 'Stale', 'BadPrice', 'BadAmount', 'AlreadyUsed', 'NotSigned', 'BadCharacter', 'UnknownToken', 'TransferFailed'].map((e) => `error ${e}()`)]);
const forwarded = parseAbiItem('event Forwarded(address indexed token, uint256 amount, address indexed depositAddress, uint256 zatoshi, uint256 minZatoshi)');
const chain = createPublicClient({ chain: bsc, transport: fallback(RPCS.map((u) => http(u, { timeout: 8000, retryCount: 1 }))) });
const each = RPCS.map((u) => createPublicClient({ chain: bsc, transport: http(u, { timeout: 8000, retryCount: 0 }) }));
/** The middle one of the nodes' answers, so that a single node that lags or lies does not decide. */
async function count(address) { const a = (await Promise.all(each.map((c) => c.getTransactionCount({ address }).catch(() => null)))).filter((n) => n !== null).sort((x, y) => x - y); if (!a.length) throw new Error('no node answers'); return a[Math.floor((a.length - 1) / 2)]; }
const usdtOf = (a) => chain.readContract({ address: TOKEN.USDT, abi: erc20Abi, functionName: 'balanceOf', args: [a] });

// ---------- what is written down ----------
const file = (n) => join(DIR, n);
const gas = privateKeyToAccount(readFileSync(file('gas.key'), 'utf8').trim());
const signed = JSON.parse(readFileSync(file('signed.json'), 'utf8')); // { payer, to, amount, raw: { nonce: transaction } }
if (signed.to !== OURS.slot || signed.amount !== String(AMOUNT)) throw new Error('signed.json is for another slot or amount');
const word = existsSync(file('judges.word')) ? readFileSync(file('judges.word'), 'utf8').trim() : '';
const state = JSON.parse(readFileSync(file('state.json'), 'utf8')); // must exist: without it nobody knows what ran today
function save() {
  const f = openSync(file('state.json.new'), 'w', 0o600);
  try { writeFileSync(f, JSON.stringify(state)); fsyncSync(f); } finally { closeSync(f); }
  renameSync(file('state.json.new'), file('state.json'));
}
const last = () => state.runs.at(-1);
const active = () => (last() && !last().end ? last() : null);
// What a run cost besides the swap: gas of the forwards, gas of the payment, fees of refunds.
const spent = (r) => (r.gas ?? 0) + (r.extra ?? 0);
const REFUND = 0.14, PAYMENT = 0.006;
const usd = (wei) => Number(wei) / 1e15;
const risk = (r) => r.principal ?? 2;
const up = (v) => Math.ceil(v * 1e6) / 1e6;
const principal = (amount) => Number((amount + 10n ** 12n - 1n) / 10n ** 12n) / 1e6;
const fatal = (message) => Object.assign(new Error(message), { fatal: true });
function paymentFits(nonce) {
  try {
    const tx = parseTransaction(signed.raw[nonce]);
    return tx.type === 'legacy' && tx.chainId === 56 && tx.nonce === nonce && !tx.value &&
      tx.to?.toLowerCase() === TOKEN.USDT.toLowerCase() && tx.gas * tx.gasPrice <= 6_000_000_000_000n &&
      tx.data === encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [OURS.slot, AMOUNT] });
  } catch { return false; }
}
/** Costs outside the runs, such as bringing the ZEC back: other.json, a list of { at, usd, why }. One that cannot be read closes the door. */
function other() {
  if (!existsSync(file('other.json'))) return 0;
  try { return JSON.parse(readFileSync(file('other.json'), 'utf8')).reduce((n, o) => n + (Number.isFinite(o.usd) && o.usd >= 0 ? o.usd : LIMIT.lostUsd), 0); } catch { return LIMIT.lostUsd; }
}
function cost(r) {
  if (!r.end) return risk(r) + LIMIT.fees; // reserved until a terminal state, also on restart
  if (!(Number.isFinite(r.lost) && r.lost >= 0)) return LIMIT.lostUsd;
  return r.lost + (r.extra === undefined && r.pay.at ? PAYMENT : 0);
}
const lostUsd = () => other() + state.runs.reduce((n, r) => n + cost(r), 0);
const fits = (stake) => up(lostUsd()) + stake + LIMIT.fees <= LIMIT.lostUsd;
function refunded(r) {
  r.refunds = (r.refunds ?? 0) + 1;
  r.extra = (r.extra ?? PAYMENT) + REFUND;
  r.lost = spent(r);
}
const good = (r) => r.end?.status === 'SUCCESS';

// ---------- may somebody start now? ----------
// What payer, gas key and slot hold: at most a minute old for the page, read anew before a start. One question at a time, and a
// failure is remembered for ten seconds, so that many visitors never become many questions to the nodes.
let purse = { at: 0 }; let looking = null; let failed = 0;
function look(fresh) {
  if (!fresh && Date.now() - purse.at < 60e3) return purse;
  if (!fresh && Date.now() - failed < 10e3) throw new Error('no node answers');
  return (looking ??= (async () => {
    try {
      const [price, usdt, payerBnb, nonce, gasBnb, slot] = await Promise.all([chain.getGasPrice(), usdtOf(signed.payer), chain.getBalance({ address: signed.payer }), count(signed.payer), chain.getBalance({ address: gas.address }), usdtOf(OURS.slot)]);
      purse = { at: Date.now(), price, usdt, payerBnb, nonce, gasBnb, slot }; return purse;
    } catch (e) { failed = Date.now(); throw e; } finally { looking = null; }
  })());
}
/** Payments put aside: has 1Click finished them meanwhile? Only asks, sends nothing. Once a minute at most, and also while the door is
 *  closed: money counted as lost may be what closes it. */
let settled = 0;
async function settle() {
  if (Date.now() - settled < 60e3) return; settled = Date.now();
  for (const r of state.runs.filter((x) => x.end?.status === 'SLOW' && x.forwards.at(-1)?.sent).slice(-5)) {
    const s = await oneClick(`status?depositAddress=${r.forwards.at(-1).deposit}`).catch(() => null); const d = s?.swapDetails;
    if (s?.status === 'SUCCESS' && ZTX.test(d?.destinationChainTxHashes?.[0]?.hash)) { r.end = finished(r, d); save(); }
    else if (s?.status === 'REFUNDED') { r.end.status = 'REFUNDED'; refunded(r); save(); }
  }
}
function limits(judge) {
  const now = Date.now(); const today = state.runs.filter((r) => r.at > now - DAY); const guests = state.runs.filter((r) => !r.judge); const guestsToday = guests.filter((r) => r.at > now - DAY);
  if (existsSync(file('STOP'))) return { why: 'stopped' };
  if (active()) return { why: 'busy' };
  const bad = state.runs.length - 1 - state.runs.findLastIndex(good); // after failures in a row it rests: 10 minutes, 30, 90, at most 6 hours
  const rest = bad ? last().end.at + Math.min(LIMIT.pause * 3 ** (bad - 1), 6 * 3600e3) : 0; if (rest > now) return { why: 'trouble', next: rest };
  if (state.runs.length >= LIMIT.total || !fits(2)) return { why: 'total' };
  if (today.length >= LIMIT.day) return { why: 'day', next: today.at(-LIMIT.day).at + DAY };
  if (judge) return null;
  if (guests.length >= LIMIT.guestTotal) return { why: 'total' };
  if (guestsToday.length >= LIMIT.guestDay) return { why: 'day', next: guestsToday.at(-LIMIT.guestDay).at + DAY };
  if (guests.length && guests.at(-1).at > now - LIMIT.guestGap) return { why: 'gap', next: guests.at(-1).at + LIMIT.guestGap };
  return null;
}
async function door(judge, fresh) {
  await Promise.race([settle().catch(() => {}), sleep(3000)]); // a silent 1Click keeps nobody waiting
  const no = limits(judge); if (no) return no;
  const p = await look(fresh);
  if (p.price > BigInt(signed.gasPrice)) return { why: 'chain' }; // our signed payments offer less than the network wants now
  if (state.runs.some((r) => r.pay.at && r.pay.nonce >= p.nonce)) return { why: 'chain' }; // the nodes lag behind what we saw on the chain
  if (!signed.raw[p.nonce] || p.usdt < AMOUNT || p.payerBnb < parseEther('0.000006') || p.gasBnb < p.price * 2_000_000n) return { why: 'money' }; // gas for two forwards and more
  if (p.slot > LIMIT.hold - AMOUNT) return { why: 'trouble' };
  if (!fits(principal(p.slot + AMOUNT))) return { why: 'total' };
  if (!paymentFits(p.nonce)) return { why: 'money' };
  return null;
}

// ---------- one payment ----------
const slow = (run) => Date.now() - run.at > LIMIT.slow; const Slow = () => Object.assign(new Error('too slow'), { slow: true });
// The same raw transaction to every node: sending it again never pays again. Null: not on the chain within `ms`, or its number was
// used by another one. Then a new one with the same number may follow, and only one of the two can ever be mined.
async function mined(raw, from, nonce, ms) {
  const hash = keccak256(raw);
  for (let i = 0, t = Date.now(); ; i++) {
    const gone = i > 20 && i % 10 === 1 && (await count(from).catch(() => 0)) > nonce;
    if (i % 10 === 0) await Promise.allSettled(each.map((c) => c.sendRawTransaction({ serializedTransaction: raw })));
    const all = await Promise.all(each.map((c) => c.getTransactionReceipt({ hash }).catch(() => null))); const r = all.find(Boolean); if (r) return r;
    if (gone || Date.now() - t > ms) return null;
    await sleep(TICK / 3);
  }
}
async function blockTime(n) {
  for (let i = 0; i < 8; i++) { const b = await chain.getBlock({ blockNumber: n }).catch(() => null); if (b) return Number(b.timestamp) * 1000; await sleep(TICK / 3); }
  return Date.now(); // nobody has the block yet: our own clock, seconds away from it
}
async function oneClick(path, body) {
  const r = await fetch(ONECLICK + path, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
  const j = await r.json(); if (!r.ok) throw new Error(`1Click: ${j.message ?? r.status}`); return j;
}
const askFor = (amount) => oneClick('quote', { dry: false, swapType: 'EXACT_INPUT', slippageTolerance: 200, originAsset: ASSET.USDT, depositType: 'ORIGIN_CHAIN', destinationAsset: 'nep141:zec.omft.near', amount: String(amount), recipient: OURS.ua, recipientType: 'DESTINATION_CHAIN', refundTo: OURS.slot.toLowerCase(), refundType: 'ORIGIN_CHAIN', deadline: new Date(Date.now() + 20 * 60e3).toISOString(), connectedWallets: [signed.payer.toLowerCase()] });
/** Somebody else may forward the slot too, a visitor with their own wallet for example. Then the chain says where to. */
async function byOthers(run) {
  const logs = await chain.getLogs({ address: OURS.slot, event: forwarded, args: { token: TOKEN.USDT }, fromBlock: BigInt(run.pay.block), toBlock: 'latest' });
  const known = new Set(run.forwards.map((f) => f.hash)); const l = logs.find((x) => !known.has(x.transactionHash) && x.args.amount >= AMOUNT / 2n);
  return l && { hash: l.transactionHash, deposit: l.args.depositAddress, at: await blockTime(l.blockNumber), sent: true, own: !!run.dropped?.includes(l.transactionHash) };
}
let ready = null; // the quote that start() asked for before it paid: { amount, q }. So the forward follows the payment within a second or two.
async function forward(run) {
  for (let n = 0; ; n++) {
    if (n) await sleep(Math.min(TICK * 2 * n, 60e3));
    if (slow(run)) throw Slow();
    try {
      if ((run.refunds ?? 0) >= LIMIT.refunds) throw fatal('refund limit');
      const f0 = run.forwards.at(-1);
      if (f0 && !f0.sent) { if (await finishForward(run, f0)) return; continue; } // written down, and not yet seen on the chain
      const amount = await usdtOf(OURS.slot);
      if (!amount) { const o = await byOthers(run); if (o) { run.forwards.push(o); run.wait = undefined; save(); return; } run.wait = 'chain'; continue; }
      // More can arrive while a payment is on the way. Do not sign for more than we reserved.
      if (amount > LIMIT.hold || principal(amount) > risk(run)) throw fatal('balance exceeds reserve');
      if (run.hand && !run.forwards.length && Date.now() < run.pay.at + LIMIT.hand) { run.wait = 'hand'; n = 0; continue; }
      const q = ready?.amount === amount ? ready.q : toQuote(await askFor(amount)); ready = null;
      if (!/^0x[0-9a-fA-F]{40}$/.test(q.depositAddress) || BigInt(q.amount) !== amount) throw new Error('1Click: an odd quote');
      const args = [OURS.ua, OURS.backup, TOKEN.USDT, q]; const data = encodeFunctionData({ abi, functionName: 'openAndForward', args });
      try { await chain.simulateContract({ account: gas.address, address: FACTORY, abi, functionName: 'openAndForward', args }); } catch (e) {
        const name = e.walk?.((x) => x.name === 'ContractFunctionRevertedError')?.data?.errorName; if (!name) throw e;
        run.refused = (run.refused ?? 0) + 1; run.wait = name === 'BadPrice' ? 'price' : 'quote'; console.log(run.n, 'refused', name); continue;
      }
      const [need, price, counted] = await Promise.all([chain.estimateGas({ account: gas.address, to: FACTORY, data }), chain.getGasPrice(), count(gas.address)]);
      // What we saw on the chain never lags. One that was dropped is replaced: the same number, at least 15 percent more gas.
      const nonce = Math.max(counted, ...state.runs.map((r) => (r.gasNonce ?? -1) + 1)); const old = run.old?.nonce === nonce ? (BigInt(run.old.price) * 115n) / 100n : 0n;
      const gasPrice = [price * 11n / 10n, old].reduce((a, b) => (a > b ? a : b)); if (gasPrice > LIMIT.gasPrice) { run.wait = 'chain'; console.log(run.n, 'gas too dear', gasPrice); continue; }
      const units = need * 5n / 4n; const hold = units * gasPrice;
      const before = BigInt(run.gasWei ?? 0);
      if (hold <= 0n || before + hold > LIMIT.gasWei) throw fatal('forward gas limit');
      const raw = await gas.signTransaction({ chainId: 56, type: 'legacy', to: FACTORY, data, nonce, gas: units, gasPrice });
      // Hold the entire fee before broadcast. A dropped transaction can still mine later.
      const f = { raw, nonce, price: String(gasPrice), heldWei: String(hold), hash: keccak256(raw), deposit: q.depositAddress, own: true };
      run.gasWei = String(before + hold); run.gas = usd(before + hold);
      run.forwards.push(f); try { save(); } catch (e) { run.forwards.pop(); run.gasWei = String(before); run.gas = usd(before); throw e; }
      run.wait = undefined; if (await finishForward(run, f)) return;
    } catch (e) { if (e.fatal || e.slow) throw e; run.wait = /1Click|fetch|timeout|JSON/i.test(String(e.message)) ? '1click' : 'chain'; console.log(run.n, 'forward', String(e.shortMessage ?? e.message).slice(0, 160)); }
  }
}
/** True when it is on the chain and went through. */
async function finishForward(run, f) {
  const r = await mined(f.raw, gas.address, f.nonce, Math.min(LIMIT.slow / 4, 180e3));
  if (!r) { run.forwards.pop(); (run.dropped ??= []).push(f.hash); run.old = { nonce: f.nonce, price: f.price }; save(); return false; }
  const paid = r.gasUsed * BigInt(f.price);
  if (!f.heldWei || paid <= 0n || paid > BigInt(f.heldWei)) throw fatal('unexpected gas receipt');
  run.gasWei = String(BigInt(run.gasWei) - BigInt(f.heldWei) + paid);
  run.gas = usd(BigInt(run.gasWei)); run.gasNonce = f.nonce;
  if (r.status !== 'success') { run.forwards.pop(); (run.reverted ??= []).push(f.hash); save(); if (run.reverted.length >= LIMIT.reverts) throw Object.assign(new Error('the forward keeps failing on the chain'), { fatal: true }); return false; }
  f.at = await blockTime(r.blockNumber); f.sent = true; delete f.raw; save(); return true;
}
// 1Click's words go to every visitor and into the count of what is lost, so only plain numbers pass. An odd one counts as all lost.
const ZTX = /^[0-9a-f]{64}$/; const num = (v) => (/^\d{1,9}(\.\d{1,24})?$/.test(String(v)) ? Number(v) : NaN);
function finished(run, d) {
  const lost = num(d.amountInUsd) - num(d.amountOutUsd); run.lost = spent(run) + (lost >= 0 && lost <= risk(run) ? lost : risk(run));
  const h = d.destinationChainTxHashes?.[0]?.hash; return { status: 'SUCCESS', at: Date.now(), zcash: ZTX.test(h) ? h : null, zec: num(d.amountOutFormatted) || null, usd: num(d.amountOutUsd) || null };
}
/** 1Click's word on the swap. It pays out, or gives the money back to the slot. */
async function arrival(run) {
  const f = run.forwards.at(-1);
  for (let bad = 0, bare = 0; ; await sleep(Date.now() - f.at > 300e3 ? TICK * 5 : TICK)) {
    if (slow(run)) throw Slow();
    let s; try { s = await oneClick(`status?depositAddress=${f.deposit}`); if (typeof s?.status !== 'string') throw new Error('odd'); bad = 0; run.wait = undefined; } catch { if (++bad > 5) run.wait = '1click'; continue; }
    f.status = /^[A-Z_]{1,30}$/.test(s.status) ? s.status : 'ODD';
    if (s.status === 'SUCCESS') {
      if (!ZTX.test(s.swapDetails?.destinationChainTxHashes?.[0]?.hash ?? '') && bare++ < 40) continue; // paid, but it has not said in which transaction
      run.end = finished(run, s.swapDetails ?? {}); return save();
    }
    if (s.status === 'REFUNDED') { f.back = true; refunded(run); save(); return; }
  }
}
async function work(run) {
  try {
    if (!run.pay.at) {
      if (!paymentFits(run.pay.nonce)) throw fatal('payment exceeds reserve');
      const r = await mined(signed.raw[run.pay.nonce], signed.payer, run.pay.nonce, LIMIT.slow / 2); if (!r) throw new Error('the payment did not reach the chain');
      if (r.status !== 'success') throw new Error('the payment into the slot failed');
      const paid = usd(r.gasUsed * parseTransaction(signed.raw[run.pay.nonce]).gasPrice);
      if (!(paid > 0 && paid <= PAYMENT)) throw fatal('unexpected payment gas');
      run.pay.block = Number(r.blockNumber); run.pay.at = await blockTime(r.blockNumber); run.extra = paid; save();
    }
    while (!run.end) { const f = run.forwards.at(-1); if (!f?.sent || f.back) await forward(run); await arrival(run); }
  } catch (e) {
    const f = run.forwards.at(-1); console.log(run.n, 'ended', String(e.message).slice(0, 160));
    if (!run.end) { // else it did arrive, and only writing it down failed
      if (f && !f.sent) { run.forwards.pop(); (run.dropped ??= []).push(f.hash); run.old = undefined; }
      // Count all principal even if a receipt went missing, a forward stopped or we still see funds in the slot.
      run.end = { status: e.slow && f?.sent && !f.back ? 'SLOW' : 'STOPPED', at: Date.now() };
      run.extra ??= PAYMENT; run.lost = spent(run) + risk(run);
    }
  }
  delete run.wait; delete run.old; ready = null; purse.at = 0; try { save(); } catch (e) { console.log(run.n, 'could not be written down', e.code); }
  console.log(run.n, run.end.status, run.end.zcash ?? '', (run.lost ?? 0).toFixed(3));
}
let starting = false;
async function start(judge, hand) {
  if (starting) return { why: 'busy' };
  starting = true;
  try {
    const no = await door(judge, true); if (no) return no;
    const amount = AMOUNT + purse.slot; const nonce = purse.nonce; try { ready = { amount, q: toQuote(await askFor(amount)) }; } catch { return { why: '1click' }; } // better no payment than one that waits in the slot
    // A stop or an external charge can arrive while the quote is being fetched.
    const changed = limits(judge); if (changed) return changed;
    if (!fits(principal(amount))) return { why: 'total' };
    const run = { n: state.runs.length + 1, at: Date.now(), judge, hand, principal: principal(amount), pay: { nonce, hash: keccak256(signed.raw[nonce]) }, forwards: [] };
    state.runs.push(run); try { save(); } catch { state.runs.pop(); return { why: 'stopped' }; } // nothing is paid that is not written down
    work(run); return null;
  } finally { starting = false; }
}

// ---------- the door to the web ----------
const show = (r) => r && { n: r.n, at: r.at, hand: r.hand || undefined, wait: r.wait, pay: { hash: r.pay.hash, at: r.pay.at }, refused: r.refused, forwards: r.forwards.map(({ hash, deposit, at, own, back, status, sent }) => ({ hash, deposit, at, own, back, status, sent })), end: r.end };
async function view(judge) {
  let no; try { no = await door(judge); } catch { no = { why: 'chain' }; }
  const run = active(); const done = state.runs.filter(good);
  return { now: Date.now(), open: !no, ...(no ?? {}), amount: '2', payer: signed.payer, slot: OURS.slot, done: done.length, run: show(run), last: show(done.at(-1)) };
}
const isJudge = (w) => !!word && w === word;
async function health() { // for our alarm: `oldest` is how many seconds the present payment takes, `bad` how many failed since the last good one
  const no = await door(true).catch(() => ({ why: 'chain' }));
  return { at: new Date().toISOString(), why: no?.why, runs: state.runs.length, done: state.runs.filter(good).length, bad: state.runs.length - 1 - state.runs.findLastIndex(good) - (active() ? 1 : 0), lostUsd: Number(lostUsd().toFixed(3)), oldest: active() ? Math.round((Date.now() - active().at) / 1000) : 0, usdt: purse.usdt === undefined ? null : Number(purse.usdt / 10n ** 15n) / 1000, slot: purse.slot === undefined ? null : Number(purse.slot / 10n ** 15n) / 1000, gasBnb: purse.gasBnb === undefined ? null : formatEther(purse.gasBnb) };
}
createServer(async (req, res) => {
  const origin = ORIGINS.includes(req.headers.origin) ? req.headers.origin : ORIGINS[0];
  const say = (code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': origin, vary: 'origin' }).end(body && JSON.stringify(body));
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') return say(200, await health());
    if (url.pathname !== '/run') return say(404, {});
    if (req.method === 'OPTIONS') return res.writeHead(204, { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST', 'access-control-max-age': '600', vary: 'origin' }).end();
    if (req.method === 'GET') return say(200, await view(isJudge(url.searchParams.get('for'))));
    if (req.method !== 'POST') return say(405, {});
    // Another site cannot press the button for its visitors: a browser asks first (OPTIONS) and names the site it is on.
    if (!ORIGINS.includes(req.headers.origin) || !/^application\/json/.test(req.headers['content-type'] ?? '')) return say(403, {});
    let text = ''; for await (const c of req) { text += c; if (text.length > 1000) return say(413, {}); }
    let b; try { b = JSON.parse(text || '{}') ?? {}; } catch { return say(400, {}); } const judge = isJudge(b.for); const no = await start(judge, b.hand === true);
    return say(no ? 409 : 202, { ...(await view(judge)), ...(no ? { open: false, ...no } : {}), started: !no });
  } catch (e) { console.log('door', e.name); return say(500, {}); }
}).listen(Number(env.PORT ?? 8409), '127.0.0.1', function () {
  console.log(`open at ${this.address().port}, payer ${signed.payer}, gas ${gas.address}, ${state.runs.length} runs so far`);
  if (active()) work(active()); // only the one process that has the port goes on with a payment
});
