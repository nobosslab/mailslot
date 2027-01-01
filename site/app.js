// Mailslot demo pages, invoice checks, setup and transaction records. Reads: eth_call to
// BNB Chain, quotes and status from 1Click, and on proof.html whether the source is verified on Sourcify.
// NoirWallet is asked through the provider it puts into the page: its addresses, and a public key for the backup.
// "Check forwarding quote" simulates the forward (a real 1Click quote, openAndForward checked by the contract in an
// eth_call), "Pay someone" gets a practice quote and shows the request the wallet would get. Both stop before the
// signature. Only when the page runs on the visitor's own computer (localhost) does it offer to send the visitor's money,
// from their own wallet: "Send with my wallet" (EIP-1193) and "Pay with NoirWallet" (zcash_sendTransaction).
// "Send 2 real USDT" moves OUR money into OUR slot: live/server.mjs does it, this page shows it.
import { encodeFunctionData, decodeFunctionResult, decodeErrorResult, formatUnits, parseUnits, isAddress, getAddress, keccak256, sha256, toHex } from 'viem';
import { FACTORY, ZERO, OURS, factoryAbi, forwardAbi, computeAddress, uaItems, uaReceivers, linked, checkUa, checkBackup } from './addresses.mjs';
import { TOKEN, ASSET, ZEC, same } from './records.mjs';
import { setupReceiver } from './receiver.js';
import { invoice } from './invoice.mjs';
import { setupShop } from './shop.js';
import { userSaidNo } from './shop-state.mjs';
import { setupReceipt, setupShopReceipt, AUTO, OUTSIDE } from './receipt.mjs';
import { getNoirWallet } from '@noir-wallet/sdk';

const RPC = 'https://bsc-rpc.publicnode.com';
const ONECLICK = 'https://1click.chaindefuser.com/v0/';
const TOKEN_ADDR = { ...TOKEN, BNB: ZERO };
// The visitor's own computer. Only there may the page send a transaction.
const RUN_IT = 'git clone https://github.com/nobosslab/mailslot && node mailslot/site/serve.mjs';
const LOCAL = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname);
// One plain sentence per custom error of src/Mailslot.sol, src/OneClickQuote.sol and solady's SafeTransferLib.
const WHY = {
  NotShielded: 'The Zcash address is not a unified u1 address in lower case letters and digits.',
  Stale: 'The quote is too old, or its deadline is outside what the contract allows.',
  BadPrice: 'The price breaks the rules: slippage must be 0.3 to 3 percent, and what arrives plus the payout fee must be worth 98.5 percent of what is paid in. The price drifts, so a new quote a minute later may pass.',
  BadAmount: "The quote is not for the slot's whole balance, or its refund fee is above 2 percent.",
  AlreadyUsed: 'This 1Click deposit address was paid before. A quote can be used once.',
  NotSigned: "1Click's signature does not match the text the contract rebuilt from the quote.",
  BadCharacter: 'A field of the quote is not in the form 1Click signs.',
  UnknownToken: 'Only USDT, USDC and BNB can be forwarded.',
  NotBackup: 'Only the backup may do this.',
  TransferFailed: 'The token transfer to the deposit address failed.',
  ETHTransferFailed: 'The BNB transfer to the deposit address failed.',
};
const erc20Abi = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] }];

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
};
const link = (href, text) => el('a', { href, rel: 'noopener noreferrer', class: 'tx' }, text);
const short = (h) => (h.length > 20 ? `${h.slice(0, 10)}...${h.slice(-5)}` : h);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- chain reads ----------
let rpcId = 0;
async function rpc(method, params, endpoint = RPC) {
  const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }), signal: AbortSignal.timeout(15000), credentials: 'omit', cache: 'no-store' });
  if (!r.ok) throw new Error(`BNB Chain node answered ${r.status}`);
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message || 'call failed'), { data: j.error.data });
  return j.result;
}
const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);

async function slotOf(ua, backup) {
  const data = encodeFunctionData({ abi: factoryAbi, functionName: 'slotOf', args: [ua, backup] });
  const slot = decodeFunctionResult({ abi: factoryAbi, functionName: 'slotOf', data: await call(FACTORY, data) });
  if (slot !== computeAddress(ua, backup)) throw new Error('the BNB Chain node gave another address than this page computed. Do not pay to either');
  return slot;
}
async function holdings(addr) {
  const bal = (t) => call(TOKEN[t], encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [addr] })).then((d) => decodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', data: d }));
  const [bnb, usdt, usdc, code] = await Promise.all([rpc('eth_getBalance', [addr, 'latest']).then(BigInt), bal('USDT'), bal('USDC'), rpc('eth_getCode', [addr, 'latest'])]);
  return { USDT: usdt, USDC: usdc, BNB: bnb, deployed: code && code !== '0x' };
}
const amt = (v) => {
  const s = formatUnits(v, 18);
  const [i, f = ''] = s.split('.');
  return f ? `${i}.${f.slice(0, 6).replace(/0+$/, '') || '0'}` : i;
};

function showMsg(id, text, kind) {
  const m = $(id);
  m.textContent = text || '';
  m.className = `msg${kind ? ` ${kind}` : ''}`;
}

// ---------- your slot ----------
let current = null; // { ua, backup, slot }
let slotRun = 0; // an answer for inputs that have changed since is dropped
// The address on the card always belongs to what stands in the form: any change takes it off the page.
let clearInvoice;
function dropSlot() { clearInvoice?.(); slotRun++; current = null; showMsg('ua-ours', ''); for (const id of ['slot-out', 'fwd-out', 'quote-out']) $(id).hidden = true; showMsg('fwd-err', ''); showMsg('quote-err', ''); }

// A browser can restore fields without an input event.
function stillCurrent(s) {
  if (!s || s !== current) return false;
  if (checkUa($('ua').value).ua === s.ua && checkBackup($('backup').value).backup === s.backup) return true;
  dropSlot();
  return false;
}

async function computeSlot() {
  showMsg('slot-err', ''); dropSlot(); const run = slotRun;
  const u = checkUa($('ua').value);
  const b = checkBackup($('backup').value);
  if (u.ua && u.ua !== OURS.ua && b.backup === OURS.backup) {
    b.err = 'The example backup belongs to No Boss Lab. Replace it with an address you control before computing your slot.';
  }
  showMsg('ua-msg', u.err, u.err && 'err');
  const calm = u.err && b.note; // no slot yet, so nothing to warn about
  showMsg('backup-msg', b.err || calm || b.warn, b.err ? 'err' : calm ? '' : b.warn ? 'warn' : '');
  if (u.err || b.err) return null;
  $('ua').value = u.ua;
  const btn = $('slot-btn');
  btn.disabled = true; btn.textContent = 'Computing...';
  try {
    const slot = await slotOf(u.ua, b.backup);
    if (run !== slotRun) return null;
    current = { ua: u.ua, backup: b.backup, slot };
    $('slot-label').textContent = u.ua === OURS.ua ? 'Our slot on BNB Chain, as an example. Do not pay into it: the money would be ours' : 'Your slot on BNB Chain';
    if (u.ua === OURS.ua) showMsg('ua-ours', 'This is OUR address, filled in as an example. For a slot of your own, put your address here.', 'warn');
    $('slot-addr').textContent = slot;
    $('slot-out').hidden = false;
    $('slot-state').textContent = 'Reading balances...';
    $('slot-bal').replaceChildren();
    holdings(slot).then((h) => {
      if (run !== slotRun) return;
      $('slot-state').textContent = h.deployed ? 'The slot contract exists on chain.' : 'Not deployed yet. That is fine: it can receive money now, the first forward creates it.';
      $('slot-bal').replaceChildren(...['USDT', 'USDC', 'BNB'].map((t) => el('tr', {}, el('th', {}, t), el('td', {}, amt(h[t])))));
    }).catch((e) => { if (run === slotRun) $('slot-state').textContent = `Could not read balances: ${e.message}`; });
    return current;
  } catch (e) {
    showMsg('slot-err', `No slot address: ${e.message}`, 'err');
    return null;
  } finally {
    btn.disabled = false; btn.textContent = 'Compute slot address';
  }
}

// ---------- NoirWallet ----------
// Through NoirWallet's own SDK (npm @noir-wallet/sdk, MIT): connect() for the addresses, getPublicKey() for the backup,
// sendTransaction() to pay (localhost only). The transparent address the wallet also returns is never shown or used.
const noir = () => getNoirWallet()?.zcash ?? null;
async function noirThere() { // the extension may come a moment after the page
  for (let i = 0; i < 15 && !noir(); i++) await sleep(100);
  return !!noir();
}
const payRequest = (to, amount) => ({ to, amount, fundingSource: 'shielded' }); // amount: ZEC as a decimal text
const noirLink = () => el('a', { href: 'https://zknoir.com', rel: 'noopener noreferrer' }, 'zknoir.com');
const declined = (e) => [4001, 5000].includes(e?.code) || /reject|denied|declin|cancel/i.test(String(e?.message || e));
// For money: only a clear no of the user counts. "Rejected" alone can also be a node's answer to a payment that was sent.
// NoirWallet 2.3.0 gives every zcash_ error the code -32603, so its words decide (seen Dec 24): "User rejected the
// transaction" (Reject pressed or window closed), "User cancelled the unlock request." (it was locked). Its "User cancelled
// the transaction" is no clear no: it says that when a hardware wallet's tab is closed, even while a payment goes out.
// The wallet's shielded addresses this page may see: valid u1 addresses, the active account first.
async function noirAccounts() {
  const c = await noir().connect();
  if (!c) throw new Error('no account was shared');
  const seen = new Set(); const accounts = c.accounts || [];
  const list = [{ shielded: c.shielded, label: accounts.find((a) => a.addresses?.shielded === c.shielded)?.label }, ...accounts.map((a) => ({ shielded: a.addresses?.shielded, label: a.label }))]
    .filter((a) => typeof a.shielded === 'string' && !seen.has(a.shielded) && seen.add(a.shielded))
    .map((a) => { const u = checkUa(a.shielded); return { label: a.label || '', ua: u.ua, err: u.err, recv: u.ua ? uaReceivers(u.ua) : null }; });
  if (!list.some((a) => a.ua)) throw new Error(list[0]?.err || 'it gave no shielded address');
  return list.filter((a) => a.ua);
}
function noirNote(...parts) { const m = $('noir-msg'); m.replaceChildren(...parts); m.className = 'msg'; }
async function fillFromNoir() {
  const btn = $('noir-btn');
  noirNote();
  if (!(await noirThere())) {
    noirNote('NoirWallet is not installed in this browser. It is a Zcash wallet extension: ', noirLink(), '. You can also paste a u1 address from any wallet.');
    return;
  }
  btn.disabled = true; btn.textContent = 'Waiting for NoirWallet...';
  try {
    const list = await noirAccounts();
    const pick = list.find((a) => a.recv?.includes('Orchard')) || list[0];
    $('ua').value = pick.ua;
    const recv = pick.recv ? `receivers: ${pick.recv.join(', ')}` : 'receivers could not be read';
    noirNote(`Filled from NoirWallet${pick.label ? `, account "${pick.label}"` : ''}: unified address, ${recv}.${pick.recv?.includes('Orchard') ? '' : ' It has no Orchard receiver.'} NoirWallet was asked only for its address.`);
    computeSlot();
  } catch (e) {
    showMsg('noir-msg', declined(e) ? 'NoirWallet: the connection was declined. Nothing was shared.' : `NoirWallet did not give an address: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'Fill from NoirWallet';
  }
}

// The backup as a Zcash key: the BNB address of the secp256k1 key behind the NoirWallet account's transparent address
// (signing mode 'current'), keccak256 of the uncompressed key without its 04 prefix, last 20 bytes. rescueSigned accepts
// that wallet's "Zcash Signed Message" of the rescue text. zcash_getPublicKey needs a connection but no prompt.
function noirBackupNote(text, kind) { showMsg('noir-backup-msg', text, kind); }
async function currentBackup() {
  const key = String((await noir().getPublicKey({ signingMode: 'current' }))?.pubkey ?? '').replace(/^0x/, '').toLowerCase();
  if (!/^04[0-9a-f]{128}$/.test(key)) throw new Error('NoirWallet gave no uncompressed public key.');
  return getAddress('0x' + keccak256('0x' + key.slice(2)).slice(-40));
}
async function noirPair() {
  if (!(await noirThere())) throw Error('NoirWallet was not found. Paste both addresses from your wallets.');
  const account = await noir().connect();
  const { ua } = checkUa(account?.shielded || '');
  if (!ua) throw Error('Choose an active NoirWallet account with a shielded address.');
  return { ua, backup: await currentBackup() };
}
async function backupFromNoir() {
  const btn = $('noir-backup-btn');
  noirBackupNote('');
  if (!(await noirThere())) {
    const m = $('noir-backup-msg');
    m.replaceChildren('NoirWallet is not installed in this browser: ', noirLink(), '. You can also paste a BNB address you control.');
    m.className = 'msg';
    return;
  }
  btn.disabled = true; btn.textContent = 'Waiting for NoirWallet...';
  try {
    await noir().connect();
    const backup = await currentBackup();
    $('backup').value = backup;
    showMsg('backup-msg', '');
    noirBackupNote(`Backup set to ${backup}, the key of your NoirWallet account's transparent address. Money can then leave a stuck slot only with a message signed by that Zcash wallet, so keep its recovery phrase.`);
    if (!checkUa($('ua').value).err) computeSlot();
  } catch (e) {
    noirBackupNote(declined(e) ? 'NoirWallet: the connection was declined. Nothing was shared.' : `NoirWallet did not give a key: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'Use my NoirWallet key as backup';
  }
}

// ---------- quotes ----------
// The same request as script/quote.mjs: whole amount in, 2 percent slippage, 20 minutes, refunds to the slot.
async function askQuote({ dry, coin, amount, s, connectedWallets = [] }) {
  return postQuote({ dry, swapType: 'EXACT_INPUT', slippageTolerance: 200, originAsset: ASSET[coin], depositType: 'ORIGIN_CHAIN', destinationAsset: ZEC, amount: String(amount), recipient: s.ua, recipientType: 'DESTINATION_CHAIN', refundTo: s.slot.toLowerCase(), refundType: 'ORIGIN_CHAIN', deadline: new Date(Date.now() + 20 * 60e3).toISOString(), ...(connectedWallets.length ? { connectedWallets } : {}) });
}
async function postQuote(body) {
  const r = await fetch(`${ONECLICK}quote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.quote) throw new Error(j.message || `1Click answered ${r.status}`);
  return j;
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function unbase58(str, size) { let n = 0n; for (const c of str) { const i = B58.indexOf(c); if (i < 0) throw new Error('bad signature'); n = n * 58n + BigInt(i); } return `0x${n.toString(16).padStart(size * 2, '0')}`; }
// 1Click's answer as the contract's Quote, like toQuote in script/quote.mjs.
function toQuote(a) {
  const q = a.quote; const sig = unbase58(a.signature.replace('ed25519:', ''), 64);
  return { amount: BigInt(q.amountIn), amountOut: BigInt(q.amountOut), minAmountOut: BigInt(q.minAmountOut), refundFee: BigInt(q.refundFee), withdrawFee: BigInt(q.withdrawFee), slippageBps: BigInt(a.quoteRequest.slippageTolerance), timeEstimate: BigInt(q.timeEstimate), depositAddress: q.depositAddress, amountInFormatted: q.amountInFormatted, amountInUsd: q.amountInUsd, amountOutFormatted: q.amountOutFormatted, amountOutUsd: q.amountOutUsd, deadline: q.deadline, timeWhenInactive: q.timeWhenInactive, timestamp: a.timestamp, r: sig.slice(0, 66), s: `0x${sig.slice(66)}` };
}

// Display only. Signed quotes and their deadlines keep the exact timestamps supplied by 1Click.
function utcTime(t) {
  if (typeof t !== 'string' && !Number.isFinite(t)) return 'time unavailable';
  const d = new Date(t);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : 'time unavailable';
}

// ---------- dry quote ----------
const usd = (v) => `${Number(v).toFixed(2)} USD`;
async function dryQuote() {
  showMsg('quote-err', '');
  const raw = $('amount').value.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,18})?$/.test(raw) || Number(raw) <= 0) { showMsg('quote-err', 'Enter an amount like 10 or 2.5.', 'err'); return; }
  if (Number(raw) > 1e9) { showMsg('quote-err', 'That is more than a billion.', 'err'); return; }
  const want = checkUa($('ua').value);
  if (want.err) { showMsg('quote-err', 'First enter a valid u1 address under "Your slot".', 'err'); $('ua').focus(); return; }
  let s = current;
  const bk = checkBackup($('backup').value);
  if (!s || s.ua !== want.ua || bk.err || s.backup !== bk.backup) s = await computeSlot();
  if (!s) { showMsg('quote-err', 'Fix the slot inputs first.', 'err'); return; }
  const btn = $('quote-btn'); const run = slotRun;
  btn.disabled = true; btn.textContent = 'Asking 1Click...';
  try {
    const j = await askQuote({ dry: true, coin: 'USDT', amount: parseUnits(raw, 18), s });
    if (run !== slotRun) return;
    const q = j.quote;
    const inUsd = Number(q.amountInUsd); const outUsd = Number(q.amountOutUsd);
    const feeUsd = Number(q.amountOut) > 0 ? Number(q.withdrawFee || 0) * outUsd / Number(q.amountOut) : 0;
    const floor = inUsd * 0.985;
    const valueOk = Number(q.amountOut) > 0 && outUsd + feeUsd >= floor;
    const rows = [
      ['You pay', `${q.amountInFormatted} USDT (${usd(inUsd)})`],
      ['Receiver gets', `${q.amountOutFormatted} ZEC (${usd(outUsd)})`],
      ['At least', `${formatUnits(BigInt(q.minAmountOut), 8)} ZEC, with 2 percent slippage`],
      ['Swap cost', `${usd(inUsd - outUsd)}, ${(((inUsd - outUsd) / inUsd) * 100).toFixed(1)} percent`],
      ['Estimated time', `${q.timeEstimate} seconds, about ${Math.max(1, Math.round(q.timeEstimate / 60))} minutes`],
      ['Contract value check', `${valueOk ? 'passes' : 'fails'}: ${usd(outUsd)} out plus the signed payout fee ${usd(feeUsd)}, the floor is ${usd(floor)} (98.5 percent of what is paid in)`],
      ['Refund goes to', s.slot],
      ['Asked at', `${utcTime(j.timestamp)} (dry, no deposit address)`],
    ];
    $('quote-kv').replaceChildren(...rows.map(([k, v]) => el('tr', {}, el('th', {}, k), el('td', k === 'Refund goes to' ? { class: 'addr' } : {}, v))));
    $('quote-out').hidden = false;
  } catch (e) {
    if (run !== slotRun) return;
    $('quote-out').hidden = true;
    showMsg('quote-err', `No quote: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'Get dry quote';
  }
}

// ---------- live proof ----------
// data-way="back": ZEC in, USDT out ("Pay someone on BNB Chain"). Otherwise a slot: USDT, USDC or BNB in, ZEC out.
async function readStatus(deposit) {
  const r = await fetch(ONECLICK + 'status?depositAddress=' + encodeURIComponent(deposit), {
    credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('1Click answered ' + r.status);
  return r.json();
}
async function liveStatus(box) {
  const dep = box.dataset.deposit; const back = box.dataset.way === 'back';
  const coin = back ? 'ZEC' : box.dataset.coin || 'USDT'; const out = back ? 'USDT' : 'ZEC';
  const plain = (v) => (back ? v : amt(parseUnits(v, 18)));
  try {
    const s = await readStatus(dep);
    const d = s.swapDetails || {};
    if (box.dataset.forward) {
      if (!same(s.quoteResponse?.quote?.depositAddress,dep))
        throw Error('No matching report for this deposit yet');
      if (s.status==='SUCCESS' && (!d.originChainTxHashes?.some(t=>same(t.hash,box.dataset.forward)) ||
        !d.destinationChainTxHashes?.some(t=>/^[0-9a-f]{64}$/i.test(t.hash)) ||
        !/^\d+$/.test(d.amountOut) || BigInt(d.amountOut)<BigInt(box.dataset.minimum)))
        throw Error('Incomplete payout report. Check the deposit and wallet');
    }
    const badge = el('span', { class: `badge ${String(s.status).toLowerCase()}` }, s.status);
    const lines = [el('p', {}, 'Live status from 1Click: ', badge, s.updatedAt ? ` updated ${utcTime(s.updatedAt)}` : '')];
    if (d.depositedAmountFormatted) lines.push(el('p', {}, `Deposited: ${plain(d.depositedAmountFormatted)} ${coin}`));
    if (d.amountOutFormatted) lines.push(el('p', {}, `${back ? 'Paid out' : '1Click reported'}: ${d.amountOutFormatted} ${out} (${usd(d.amountOutUsd)})`));
    if (d.refundedAmountFormatted && d.refundedAmountFormatted !== '0') lines.push(el('p', {}, `Refunded: ${plain(d.refundedAmountFormatted)} ${coin}, reason ${d.refundReason || 'not given'}`));
    for (const t of d.destinationChainTxHashes || []) {
      const h = t.hash;
      const what = s.status === 'REFUNDED' ? `Refund to ${back ? 'your u1 address' : 'the slot'}: ` : back ? 'USDT to the receiver: ' : 'Zcash transaction: ';
      if (/^0x[0-9a-fA-F]{64}$/.test(h)) lines.push(el('p', {}, what, link(`https://bscscan.com/tx/${h}`, short(h))));
      else if (/^[0-9a-f]{64}$/.test(h)) lines.push(el('p', {}, what, link(`https://cipherscan.app/tx/${h}`, short(h))));
    }
    box.replaceChildren(...lines);
    return s.status;
  } catch (e) {
    box.textContent = `Live status could not be fetched (${e.message}).${box.dataset.live ? '' : ' The receipts above are on chain.'}`;
    return null;
  }
}
// Is the source verified? Sourcify answers for itself, so the line is true whenever the page is opened.
async function sourceState() {
  const box = $('source-state');
  try {
    const j = await (await fetch(`https://sourcify.dev/server/v2/contract/56/${FACTORY}`)).json(); // unknown contract: 404 with match null
    if (j.match) box.replaceChildren(`Source code verified on Sourcify (${j.match === 'exact_match' ? 'exact match' : 'match'}): `, link(`https://repo.sourcify.dev/56/${FACTORY}`, 'read it there'), '.');
    else if (j.match === null) box.textContent = 'Source code not verified on Sourcify yet, says Sourcify just now. To compare it with the chain yourself: npx forge build && node script/verify.mjs in our repository.';
    else throw new Error('unknown answer');
  } catch { box.textContent = 'Sourcify could not be asked just now whether the source code is verified.'; }
}
async function ourSlot() {
  try {
    const h = await holdings('0x891D16318857511FD17EB89D64b08864154cEc72');
    const empty = !h.USDT && !h.USDC && !h.BNB;
    $('our-bal').textContent = `${amt(h.USDT)} USDT, ${amt(h.USDC)} USDC, ${amt(h.BNB)} BNB. ${empty ? 'Everything paid in so far has been forwarded.' : 'Waiting to be forwarded.'}`;
  } catch (e) {
    $('our-bal').textContent = `Could not read: ${e.message}`;
  }
}

// ---------- forwarding quote ----------
// Which coin to forward: the one the slot holds, the largest by 1Click's prices if it holds several.
async function pickCoin(h) {
  const held = ['USDT', 'USDC', 'BNB'].filter((t) => h[t] > 0n);
  if (held.length < 2) return held[0] || null;
  let price = {};
  try {
    const list = await (await fetch(`${ONECLICK}tokens`)).json();
    price = Object.fromEntries(held.map((t) => [t, Number(list.find((x) => x.assetId === ASSET[t])?.price) || 0]));
  } catch { /* fall back to plain amounts */ }
  const value = (t) => Number(formatUnits(h[t], 18)) * (price[t] ?? 1);
  return held.sort((a, b) => value(b) - value(a))[0];
}
// eth_call of openAndForward at the newest block. override: a state override (here the slot's BNB balance);
// bsc-rpc.publicnode.com accepts the third eth_call parameter (checked Dec 23).
async function simulate(s, coin, q, { from, override, gas, gasPrice } = {}) {
  const data = encodeFunctionData({ abi: forwardAbi, functionName: 'openAndForward', args: [s.ua, s.backup, TOKEN_ADDR[coin], q] });
  const block = await rpc('eth_blockNumber', []);
  const params = [{ to: FACTORY, data, ...(from ? { from } : {}), ...(gas ? { gas, gasPrice } : {}) }, block, ...(override ? [override] : [])];
  const silent = () => new Error('The BNB Chain node gave no usable answer, so the contract was not asked. Try again in a minute.');
  let said;
  try { said = await rpc('eth_call', params); } catch (e) {
    if (!e.data && !/revert/i.test(e.message)) throw silent();
    let name = null;
    try { if (e.data) name = decodeErrorResult({ abi: forwardAbi, data: e.data }).errorName; } catch { /* unknown error */ }
    return { ok: false, block, data, name, text: name ? WHY[name] : `the call failed: ${e.message}` };
  }
  // The factory returns the slot. Anything else did not come from it.
  if (String(said).toLowerCase() !== `0x${computeAddress(s.ua, s.backup).slice(2).toLowerCase().padStart(64, '0')}`) throw silent();
  return { ok: true, block, data };
}
// 1Click's price drifts against its own dollar values by about 1 percent within minutes (measured Dec 24), and the contract
// refuses a quote under its 98.5 percent (BadPrice). Then ask again, TRIES times at most.
const TRIES = 6;
async function askUntilFair(s, coin, amount, opts, { connectedWallets, onRefused = () => {} } = {}) {
  for (let n = 1; ; n++) {
    const q = toQuote(await askQuote({ dry: false, coin, amount, s, connectedWallets }));
    const sim = await simulate(s, coin, q, opts);
    if (sim.name !== 'BadPrice' || n === TRIES) return { q, sim, refused: n - 1 };
    onRefused(n);
    await sleep(5000);
  }
}
const askedAgain = (n) => (n ? [['Asked again', `The contract refused ${n === 1 ? 'the quote' : `${n} quotes`} before this one: a little too expensive (BadPrice). 1Click's price drifts, so the page asked for another.`]] : []);
const blockNo = (b) => Number(BigInt(b)).toLocaleString('en-US');
function showForward(s, coin, amount, simulated, q, sim, extra = []) {
  $('fwd-label').textContent = simulated ? 'Simulated, because the slot is empty: what forwarding 0.01 BNB would do' : 'Forwarding quote · nothing sent';
  const rows = [
    ['Slot holds', simulated ? 'Nothing. Simulated as if it held 0.01 BNB (a state override in the call, nothing real).' : `${amt(amount)} ${coin}`],
    ['Real quote', `${q.amountInFormatted} ${coin} (${usd(q.amountInUsd)}) for ${q.amountOutFormatted} ZEC (${usd(q.amountOutUsd)}), signed by 1Click at ${utcTime(q.timestamp)}`],
    ['Would send', `${amt(amount)} ${coin} to the 1Click deposit address ${q.depositAddress}`],
    ['Receiver gets', `${q.amountOutFormatted} ZEC, shielded, to ${short(s.ua)}`],
    ['Checked at', `BNB Chain block ${blockNo(sim.block)}`],
    ['Contract', sim.ok ? 'The contract accepts this quote.' : `Refused${sim.name ? `: ${sim.name}` : ''}. ${sim.text}`],
    ...extra,
  ];
  $('fwd-kv').replaceChildren(...rows.map(([k, v]) => el('tr', {}, el('th', {}, k), el('td', {}, v))));
  $('fwd-out').hidden = false;
}
async function forwardNow() {
  const s = current; if (!s) return;
  const btn = $('fwd-btn'); const run = slotRun;
  showMsg('fwd-err', ''); $('fwd-out').hidden = true; $('fwd-next').replaceChildren();
  btn.disabled = true; btn.textContent = 'Reading the slot...';
  try {
    const h = await holdings(s.slot);
    let coin = await pickCoin(h); let amount = coin ? h[coin] : 0n; const simulated = !coin;
    if (simulated) { coin = 'BNB'; amount = parseUnits('0.01', 18); }
    btn.textContent = 'Asking 1Click...';
    const { q, sim, refused } = await askUntilFair(s, coin, amount, { override: simulated ? { [s.slot]: { balance: toHex(amount) } } : undefined }, { onRefused: () => { btn.textContent = 'Too expensive, asking again...'; } });
    if (run !== slotRun) return; // another address stands in the form by now
    showForward(s, coin, amount, simulated, q, sim, askedAgain(refused));
    const next = $('fwd-next');
    if (!LOCAL) {
      next.append(el('p', { class: 'small' }, 'It stops here. This page sends nothing, so nobody uses a service of ours. 1Click made the deposit address for this quote; it stays unused and expires. To send it for real, run the page on your own computer (the command under "Run it yourself"):'),
        el('pre', { class: 'wrapped' }, el('code', {}, RUN_IT)));
    } else if (simulated || !sim.ok) {
      next.append(el('p', { class: 'small' }, simulated ? 'The slot is empty, so there is nothing to send yet. Pay USDT, USDC or BNB into it, then check the forwarding quote again.' : 'Nothing to send: the contract refuses this quote.'));
    } else {
      next.append(el('p', { class: 'small' }, 'This page runs on your own computer, so it can send the forward from your own wallet. Use it for your own slot only. It asks a fresh quote that names your account, checks it again from your account with the real balance, then asks your wallet to send.'),
        el('button', { type: 'button', id: 'send-btn' }, 'Send with my wallet'),
        el('p', { class: 'msg', id: 'send-msg', 'aria-live': 'polite' }),
        el('div', { class: 'status', id: 'send-status', 'data-live': '1', hidden: '' }));
      $('send-btn').addEventListener('click', () => sendWithWallet(s, coin, amount));
    }
  } catch (e) {
    if (run === slotRun) showMsg('fwd-err', `Quote check stopped: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'Check forwarding quote';
  }
}

// ---------- a real payment, started by the visitor ----------
// Our 2 USDT into our slot. The server (live/server.mjs) sends it and says how far it is. At the end the page asks 1Click itself.
// Nothing the server says is trusted beyond numbers and transaction hashes in the right form.
const LIVE = 'https://mailslot.nobosslab.com/run'; const FOR = new URLSearchParams(location.search).get('for') || '';
const HASH = /^0x[0-9a-f]{64}$/;
let offeredGas = false;
let live = null; let mine = 0; let watch = false; let liveAt = 0; let turn = ''; // turn: what the visitor's own wallet is doing
const isTime = (t) => Number.isFinite(t) && t > 0; const secs = (ms) => Math.max(0, Math.round(ms / 1000));
async function askServer(body) {
  const r = await fetch(body ? LIVE : `${LIVE}${FOR ? `?for=${encodeURIComponent(FOR)}` : ''}`, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, for: FOR }) } : {}), cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const v = await r.json(); if (!isTime(v.now)) throw new Error('no answer'); live = v; liveAt = Date.now(); return v;
}
const SHUT = { gap: 'Live payments are paused for at least 30 minutes between visitors. Each payment needs 2 USDT from our demo wallet.', day: 'Enough for today.', total: 'All of these payments have been made.', money: 'Live payments are paused. Our demo wallet needs a refill to cover another 2 USDT payment.' };
function showButton() {
  const b = $('live-btn'); const v = live; b.hidden = !v || !(v.open || v.run || v.last);
  if (b.hidden) {
    $('live-shut').textContent = 'Our payment demo is unavailable. Reload to check again. The invoice preview works separately.';
    return;
  }
  b.disabled = !!v.run && watch;
  b.textContent = v.run ? (watch ? 'In progress · updates automatically' : 'Show payment progress')
    : v.open ? 'Send 2 real USDT through it now' : 'Show the last real payment';
  $('live-hand-row').hidden = !(v.open && !v.run && window.ethereum?.request);
  $('live-shut').textContent = v.open || v.run ? '' : `${SHUT[v.why] || 'New payments are paused right now.'}${isTime(v.next) ? ` Check availability again at ${utcTime(v.next)}.` : ''}`;
}
function showRun() {
  const r = live?.run ?? (mine && live?.last?.n !== mine ? null : live?.last); $('live-out').hidden = !watch || !r; if (!watch || !r) return;
  const now = live.now + Date.now() - liveAt; const f = (r.forwards || []).at(-1); const end = r.end; const own = mine > 0 && r.n === mine;
  $('live-head').textContent = `Payment ${Number(r.n)}${own ? ', started by you' : ''} · ${utcTime(r.at)}`;
  const tx = (h) => (HASH.test(h) ? link(`https://bscscan.com/tx/${h}`, short(h)) : '');
  const step = (done, name, text, x) => el('li', done ? {} : { class: 'wait' }, el('strong', {}, name), ` ${done ? text : ''}`, done ? x : '');
  const paid = isTime(r.pay?.at); const sent = f && isTime(f.at); const out = end?.status === 'SUCCESS';
  const rows = [step(paid, 'Paid in', '2 USDT, by our wallet', tx(r.pay?.hash)), step(sent, 'Forwarded', `by ${f?.own ? 'our server' : own && turn && turn === f?.hash ? 'your wallet' : 'another wallet'}, ${sent && paid && secs(f.at - r.pay.at) ? `${secs(f.at - r.pay.at)} s later` : 'in the same second'}`, tx(f?.hash)),
    step(out, '1Click reported', `${Number(end?.zec) || '?'} ZEC, ${out && sent ? secs(end.at - f.at) : 0} s after forwarding`, /^[0-9a-f]{64}$/.test(end?.zcash) ? link(`https://cipherscan.app/tx/${end.zcash}`, short(end.zcash)) : '')];
  const key = JSON.stringify([r.n, paid, f, end, turn]); if ($('live-list').dataset.key !== key) { $('live-list').dataset.key = key; $('live-list').replaceChildren(...rows); }
  const passed = `${secs(now - r.at)} s since it was started. `;
  $('live-now').textContent = out ? `1Click reported success ${secs(end.at - r.at)} s after the start.${Number(end.usd) > 0 ? ' Its estimate was ' + usd(end.usd) + ' for 2 USDT.' : ''} The wallet credit can differ.${r.refused ? ` The contract refused ${Number(r.refused)} ${r.refused > 1 ? 'quotes' : 'quote'} on the way.` : ''}`
    : end ? 'This one took too long. The money is in our slot or with 1Click, and the next payment takes it along.'
      : passed + (!paid ? 'BNB Chain is taking the payment.' : r.wait === '1click' ? '1Click does not answer. The money waits where it is, and our server keeps asking.' : f?.back ? 'The swap failed and the money comes back into the slot. Then it is forwarded again.' : sent ? '1Click swaps it into ZEC. The report can take several minutes.'
        : r.wait === 'hand' ? (canForward(r) ? 'Your turn. After 100 seconds our server does it.' : 'The visitor who started it forwards it with their own wallet.') : r.wait === 'price' ? "The contract refused 1Click's quote: too expensive. Asking for another." : r.wait === 'chain' ? 'Waiting for BNB Chain.' : '1Click signs a quote, the contract checks it.');
  $('live-forward').hidden = !canForward(r);
  const box = $('live-status'); if (end && f && /^0x[0-9a-fA-F]{40}$/.test(f.deposit) && box.dataset.deposit !== f.deposit) { box.dataset.deposit = f.deposit; box.hidden = false; liveStatus(box); }
  if (!end) { box.hidden = true; box.dataset.deposit = ''; }
}
async function followLive() {
  for (let bad = 0; watch; await sleep(2500)) {
    try { await askServer(); bad = 0; } catch { if (++bad > 3) $('live-now').textContent = 'Our server does not answer right now. The payment goes on without this page.'; if (bad > 40) break; continue; }
    showButton(); showRun(); if (live.run) continue;
    if (mine && live.last?.n !== mine) showMsg('live-msg', 'Your payment took too long, so we put it aside. The money is in our slot or with 1Click, and the next payment takes it along.', 'err');
    break;
  }
  watch = false;
  if (live.run) showButton(); // Polling stopped. Let the visitor ask for progress again.
}
async function startLive() {
  const b = $('live-btn'); if (watch) return;
  mine = 0; offeredGas = false; turn = '';
  b.disabled = true; b.style.minWidth = `${b.offsetWidth}px`; $('live-msg').textContent = ''; // a double press must not land on the button beside it
  try {
    if (live?.open && !live.run) {
      b.textContent = 'Starting...'; offeredGas = !$('live-hand-row').hidden && $('live-hand').checked === true;
      const v = await askServer({ hand: offeredGas });
      if (v.started) mine = v.run?.n ?? 0;
      else if (!v.run) showMsg('live-msg', v.why === '1click' ? '1Click, the swap service, does not answer right now, so nothing was sent. Try again in a few minutes.' : 'It could not start right now. Nothing was sent.', 'err');
    } else await askServer();
    watch = true; showButton(); showRun(); $('live-out').scrollIntoView({ block: 'nearest' });
    if (live.run) followLive(); else watch = false;
  } catch { showMsg('live-msg', 'Our server does not answer right now. The invoice preview works separately.', 'err'); } finally { showButton(); }
}
// The forward of our own payment by the visitor's own wallet: it pays the gas and can send the money only to our Zcash address.
function canForward(r) {
  return watch && offeredGas && mine > 0 && r?.n === mine && r.hand && r.wait === 'hand' && !turn && !r.end &&
    isTime(r.pay?.at) && live.now + Date.now() - liveAt < r.pay.at + 100000;
}
async function forwardOurs() {
  if (!canForward(live?.run)) return;
  const run = mine;
  const b = $('live-forward'); const say = (t) => showMsg('live-msg', t, 'err'); let asked = false; say('');
  b.disabled = true;
  try {
    const eth = window.ethereum; const account = await bscAccount(eth); const h = await holdings(OURS.slot);
    if (!h.USDT) throw new Error('the slot is empty already, somebody was faster');
    b.textContent = 'Asking 1Click...'; const { sim } = await askUntilFair(OURS, 'USDT', h.USDT, { from: account }, { connectedWallets: isAddress(live.payer || '') ? [live.payer.toLowerCase()] : [] });
    if (!sim.ok) throw new Error(`the contract refuses this quote${sim.name ? ` (${sim.name})` : ''}`);
    await requireBsc(eth);
    if (mine !== run || !canForward(live?.run)) throw new Error('the time to forward has ended');
    b.textContent = 'Confirm in your wallet...'; asked = true;
    const hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from: account, to: FACTORY, data: sim.data, value: '0x0' }] });
    if (mine === run) { turn = HASH.test(hash) ? hash : 'unknown'; showRun(); }
  } catch (e) { say(userSaidNo(e) ? 'Your wallet declined. Nothing was sent, our server will forward it.' : asked ? `Your wallet reported an error: ${e?.message || e}. Look at its history.` : `Not sent: ${e?.message || e}.`); } finally { b.disabled = false; b.textContent = 'Forward it with my wallet'; }
}

// ---------- try it with our address ----------
// The first screen's check. The slot is empty, so the calls run as if it held 0.01 BNB (a state override, nothing real):
// the real contract judges a real 1Click quote, then the same quote with one digit of the deposit address changed.
async function tryOurs() {
  const btn = $('try-ours'); const out = $('try-list');
  const say = (...parts) => out.append(el('li', {}, ...parts));
  out.replaceChildren(); $('try-end').textContent = ''; showMsg('try-err', ''); $('try-out').hidden = false;
  const show = () => $('try-out').scrollIntoView({ block: 'nearest' }); // on a phone the card starts below the screen
  show();
  btn.disabled = true; btn.textContent = 'Checking...';
  try {
    // Never use the visitor's form as storage for an example. The backup controls rescue.
    const s = { ...OURS, slot: await slotOf(OURS.ua, OURS.backup) };
    if (s.slot !== OURS.slot) throw new Error('the address differs from the slot in step 1');
    say('Our contract on BNB Chain computed the slot: ', el('code', { class: 'addr' }, s.slot), '. The USDT in step 1 was paid to exactly this address.');
    const amount = parseUnits('0.01', 18); const override = { [s.slot]: { balance: toHex(amount) } };
    const { q, sim: good, refused } = await askUntilFair(s, 'BNB', amount, { override }, { onRefused: () => { btn.textContent = 'Too expensive, asking again...'; } });
    if (refused) say(askedAgain(refused)[0][1]);
    say(`1Click signed a real quote just now: 0.01 BNB (${usd(q.amountInUsd)}) for ${q.amountOutFormatted} ZEC (${usd(q.amountOutUsd)}).`);
    say(`The contract checked it at block ${blockNo(good.block)}: `, el('strong', {}, good.ok ? 'accepted' : `refused${good.name ? `, ${good.name}` : ''}`), good.ok ? '.' : `. ${good.text}${good.name === 'BadPrice' ? ' Try again in a minute.' : ''}`);
    if (good.ok) {
      const d = q.depositAddress.toLowerCase();
      const bad = await simulate(s, 'BNB', { ...q, depositAddress: d.slice(0, -1) + (d.endsWith('0') ? '1' : '0') }, { override });
      say('The same quote with one digit of the payment address changed: ', el('strong', {}, bad.ok ? 'accepted. It should not be' : `refused, ${bad.name || 'reason unknown'}`), '.');
    }
    $('try-end').textContent = `Nothing was sent. With 0.01 simulated BNB, the difference was about ${usd(Number(q.amountInUsd) - Number(q.amountOutUsd))} before gas.`;
    show();
  } catch (e) {
    showMsg('try-err', `The check stopped: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = TRY_LABEL;
  }
}
const TRY_LABEL = 'Check a 0.01 BNB quote';

// ---------- pay someone on BNB Chain ----------
// Shielded ZEC out of the wallet, an exact amount of USDT to the receiver: a 1Click EXACT_OUTPUT quote that refunds to the
// payer's u1 address, then zcash_sendTransaction with fundingSource 'shielded' to the t1 address 1Click makes for that
// quote. No contract stands in between here, so the page itself checks 1Click's answer (checkPay, signedPay, poolPrice).
const PAY_MAX = 25; // USDT, the most this page sends in one payment (localhost only)
const PAY_MINUTES = 60;
const zecs = (zat) => formatUnits(BigInt(zat), 8);
let pay = null; // the practice quote on screen: { to, amount, refund, amountIn }
let payRun = 0; // an answer for inputs that have changed since is dropped
function dropPay() { payRun++; pay = null; showMsg('pay-err', ''); $('pay-out').hidden = true; $('pay-next').replaceChildren(); }
// A mainnet transparent address (t1, t3) with a correct checksum: base58 of 2 bytes version, 20 bytes hash, 4 bytes checksum.
function isTransparent(a) {
  if (!/^t[13][1-9A-HJ-NP-Za-km-z]{33}$/.test(a || '')) return false;
  const h = unbase58(a, 26);
  return /^0x1cb[8d]/.test(h) && sha256(sha256(h.slice(0, 46))).slice(2, 10) === h.slice(46);
}
const near = (a, b, ms) => Math.abs(Date.parse(a) - Date.parse(b)) <= ms; // false for a missing time
function checkPay(j, b) {
  const r = j.quoteRequest || {}; const q = j.quote; const usdt = Number(formatUnits(BigInt(b.amount), 18));
  const wrong = (what) => { throw new Error(`1Click's answer does not fit what was asked (${what})`); };
  for (const k of ['dry', 'swapType', 'slippageTolerance', 'originAsset', 'destinationAsset', 'amount', 'depositType', 'recipientType', 'refundTo', 'refundType']) if (r[k] !== b[k]) wrong(k);
  if (String(r.recipient).toLowerCase() !== b.recipient.toLowerCase()) wrong('recipient');
  if (r.appFees?.length) wrong('appFees');
  if (!near(r.deadline, b.deadline, 2000)) wrong('deadline'); // 1Click may cut the milliseconds
  if (!near(j.timestamp, new Date().toISOString(), 120e3)) throw new Error("1Click's answer is old, or this computer's clock is wrong");
  if (q.amountOut !== b.amount || q.minAmountOut !== b.amount) wrong('amountOut');
  if (!/^[1-9]\d*$/.test(q.amountIn) || !/^\d+$/.test(q.minAmountIn) || BigInt(q.minAmountIn) > BigInt(q.amountIn)) wrong('amountIn');
  if (!(Number(q.amountInUsd) <= usdt * 1.05 + 0.5)) throw new Error(`the price is bad: ${usd(q.amountInUsd)} for ${usdt} USDT`);
  if (!b.dry && (!isTransparent(q.depositAddress) || q.depositMemo)) wrong('depositAddress');
  if (!b.dry && !(Date.parse(q.deadline) >= Date.parse(b.deadline) - 2000)) wrong('deadline');
  return q;
}
// 1Click signs a real quote with the key our contract knows too (src/OneClickQuote.sol): Ed25519 over the base58 text of the
// sha256 of the request and the quote, keys in alphabetical order. Rebuilt from our own request, not from its echo.
const ONECLICK_KEY = 'reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc';
const bytes = (hex) => Uint8Array.from(hex.slice(2).match(/../g), (x) => parseInt(x, 16));
function base58(hex) { let n = BigInt(hex); let out = ''; while (n) { out = B58[Number(n % 58n)] + out; n /= 58n; } return '1'.repeat(hex.slice(2).match(/^(00)*/)[0].length / 2) + out; }
async function signedPay(j, { deadline, ...asked }) {
  const all = { ...asked, ...j.quote, timestamp: j.timestamp };
  const text = JSON.stringify(Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]])));
  let ok = false;
  try {
    const key = await crypto.subtle.importKey('raw', bytes(unbase58(ONECLICK_KEY, 32)), 'Ed25519', false, ['verify']);
    ok = await crypto.subtle.verify('Ed25519', key, bytes(unbase58(j.signature.replace('ed25519:', ''), 64)), new TextEncoder().encode(base58(sha256(toHex(text)))));
  } catch (e) { throw new Error(`1Click's signature could not be checked in this browser (${e.message})`); }
  if (!ok) throw new Error("1Click's signature does not match this quote");
}
// 1Click's dollar values are its own. A second opinion from BNB Chain: the ZEC/USDT pool of PancakeSwap v3 (0.25 percent),
// Binance-Peg ZEC is token0, both have 18 decimals. Only against a grossly wrong amount, so 15 percent off is still fine.
// Dec 24: the deepest ZEC/USDT pool there, 117 ZEC and 118,600 USDT in it, within 0.1 percent of Binance. Moving it by 15
// percent takes a trade of about 40,000 USD; that alone can stop a payment here, never start or change one.
const ZEC_POOL = '0x6fAE7301f1B7c0ab83d69A855447491F2B585876';
async function poolPrice() {
  const root = BigInt((await call(ZEC_POOL, '0x3850c7bd')).slice(0, 66)); // slot0(): the square root of the price, times 2^96
  return Number((root * root * 1000000n) >> 192n) / 1e6;
}
async function askPay({ dry, to, amount, refund }) {
  const body = { dry, swapType: 'EXACT_OUTPUT', slippageTolerance: 200, originAsset: ZEC, depositType: 'ORIGIN_CHAIN', destinationAsset: ASSET.USDT, amount: String(parseUnits(amount, 18)), recipient: to, recipientType: 'DESTINATION_CHAIN', refundTo: refund, refundType: 'ORIGIN_CHAIN', deadline: new Date(Date.now() + PAY_MINUTES * 60e3).toISOString() };
  const j = await postQuote(body); const q = checkPay(j, body);
  if (!dry) await signedPay(j, body);
  const price = await poolPrice().catch((e) => { if (!dry) throw new Error(`the price could not be checked on BNB Chain (${e.message})`); return NaN; });
  const worth = Number(zecs(q.amountIn)) * price;
  if (!dry && !(worth >= Number(amount) * 0.85)) throw new Error(`PancakeSwap's price for ZEC, ${usd(price)}, is far below 1Click's, so it cannot serve as a check now`); // an empty or pushed pool must not wave everything through
  if (!dry && !(worth <= Number(amount) * 1.15 + 1)) throw new Error(`1Click wants ${zecs(q.amountIn)} ZEC, worth ${usd(worth)} on PancakeSwap, for ${amount} USDT`);
  return { ...q, timestamp: j.timestamp, price };
}
function payInputs() {
  const to = $('pay-to').value.trim(); const typed = $('pay-amount').value.trim(); const plain = typed.replace(',', '.'); const u = checkUa($('pay-refund').value);
  const toErr = !to ? 'Paste the BNB Chain address of the person you pay.' : !/^0x[0-9a-fA-F]{40}$/.test(to) || !isAddress(to) || to.toLowerCase() === ZERO ? 'This is not a valid BNB Chain address. Check for a typo.' : '';
  const amountErr = /^\d+[.,]\d{3}$/.test(typed) ? 'A thousand or a fraction? Write 25000 or 25.' : !/^\d+(\.\d{1,6})?$/.test(plain) ? 'Enter an amount like 5 or 12.50.' : Number(plain) < 1 ? '1Click pays out about 1 USDT at least.' : Number(plain) > 1e6 ? 'That is more than a million.' : '';
  // A refund address is public next to the payment (NEAR), a slot's address is public next to the income (BNB Chain).
  const slotUa = checkUa($('ua').value).ua;
  const refundErr = u.err || ((slotUa && linked(u.ua, slotUa)) || linked(u.ua, OURS.ua) ? 'This is the address of a slot, and that one is public on BNB Chain. Refund addresses are public too, so anybody could link this payment to that income. Take the u1 address of another account in your wallet.' : '');
  showMsg('pay-to-msg', toErr, 'err'); showMsg('pay-amount-msg', amountErr, 'err'); showMsg('pay-refund-msg', refundErr, 'err');
  return toErr || amountErr || refundErr ? null : { to: getAddress(to), amount: formatUnits(parseUnits(plain, 18), 18), refund: u.ua };
}
function showPay(p, q) {
  const spare = BigInt(q.amountIn) - BigInt(q.minAmountIn); const fee = BigInt(q.refundFee);
  const rows = [
    ['Receiver gets', `exactly ${p.amount} USDT on BNB Chain, at ${p.to}`],
    ['You pay', `${zecs(q.amountIn)} ZEC (${usd(q.amountInUsd)}) from your shielded balance, plus the Zcash network fee your wallet shows`],
    ['Price', `${(Number(p.amount) / Number(zecs(q.amountIn))).toFixed(0)} USDT for 1 ZEC, all of 1Click's costs included. ${q.price ? `PancakeSwap says ${q.price.toFixed(0)}` : 'PancakeSwap could not be asked'}`],
    ['Left over', `Up to about ${zecs(spare)} ZEC of that is a reserve for price moves. ${spare > fee ? `A refund of unused funds goes to your u1 address, less 1Click's fee of ${zecs(fee)} ZEC.` : `1Click's refund fee is ${zecs(fee)} ZEC, more than that reserve, so do not count on getting it back.`}`],
    ['If it fails', `A refund would go to your u1 address less a fee. The ${PAY_MINUTES}-minute request and 1Click's signed 3-day limit guarantee neither a refund nor its timing. Contact 1Click if a swap fails without a refund.`],
    ['Estimated time', `about ${Math.max(1, Math.round(q.timeEstimate / 60))} minutes, most of it waiting for Zcash`],
    ['Refund address', p.refund],
    q.depositAddress ? ['Signed by 1Click', `${q.timestamp}, pay to ${q.depositAddress}. This page checked the signature.`] : ['Asked at', `${q.timestamp} (practice quote, no address to pay)`],
  ];
  $('pay-kv').replaceChildren(...rows.map(([k, v]) => el('tr', {}, el('th', {}, k), el('td', {}, v))));
  $('pay-out').hidden = false;
}
async function payQuote(example = false) {
  dropPay(); const run = payRun;
  const p = example ? { to: $('ex-to').textContent, refund: $('ex-refund').textContent, amount: '5' } : payInputs();
  if (!p) return;
  const btn = $('pay-btn');
  btn.disabled = true; btn.textContent = 'Asking 1Click...';
  try {
    const q = await askPay({ dry: true, ...p });
    if (run !== payRun) return;
    showPay(p, q);
    if (!example) pay = { ...p, amountIn: q.amountIn };
    const next = $('pay-next');
    next.append(el('p', { class: 'small' }, 'Simulated: with a real quote, NoirWallet would get this request from the page, and the wallet would ask you before it signs.'),
      el('pre', {}, el('code', { id: 'pay-request' }, JSON.stringify({ method: 'zcash_sendTransaction', params: [payRequest('the t1 address 1Click makes for a real quote', zecs(q.amountIn))] }, null, 2))));
    if (example) {
      $('pay-kv').prepend(el('tr', {}, el('th', {}, 'Example only'), el('td', {}, 'Both addresses belong to No Boss Lab. Your form is unchanged.')));
      next.append(el('p', { class: 'small' }, 'There is no pay button on the web or for this example. For a different quote, enter your own details above.'));
      $('pay-out').scrollIntoView({ block: 'start' });
    } else if (!LOCAL) {
      next.append(el('p', { class: 'small' }, 'It stops here. There is no pay button on the web, so nobody uses a service of ours. To pay for real, run the page on your own computer (the command under "Run it yourself"):'),
        el('pre', { class: 'wrapped' }, el('code', {}, RUN_IT)));
    } else if (Number(p.amount) > PAY_MAX) {
      next.append(el('p', { class: 'small' }, `This page sends at most ${PAY_MAX} USDT in one payment.`));
    } else {
      next.append(el('p', { class: 'small' }, 'This page runs on your own computer, so it can pay from your own NoirWallet. It asks for a real quote, checks it against this one, and then your wallet asks you. A Zcash payment cannot be taken back.'),
        el('button', { type: 'button', id: 'pay-send' }, 'Pay with NoirWallet'),
        el('p', { class: 'msg', id: 'pay-msg', 'aria-live': 'polite' }));
      $('pay-send').addEventListener('click', payWithNoir);
    }
  } catch (e) {
    if (run === payRun) showMsg('pay-err', `No quote: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'Get a practice quote';
  }
}
// The last payment a wallet was asked for (localhost only). It is written down in this browser before the wallet is asked,
// so a reload, a second tab or another look at the form cannot hide it, and it blocks a second payment until 1Click
// reports the end or the visitor puts it away: { deposit, to, amount, zec, at, state: asked|sent|unsure, note, end }.
// The first record carries spare room, so that the answer still fits when the browser's storage is nearly full.
const PAY_KEY = 'mailslot-last-payment'; const ENDS = ['SUCCESS', 'REFUNDED', 'FAILED'];
const lastPay = () => JSON.parse(localStorage.getItem(PAY_KEY) || 'null');
const keepPay = (x) => (x ? localStorage.setItem(PAY_KEY, JSON.stringify(x)) : localStorage.removeItem(PAY_KEY));
const writePay = (x) => { try { keepPay({ ...x, spare: undefined }); } catch { /* the record from before the wallet was asked stays, and blocks */ } };
let watching = '';
function showLast() {
  if (!LOCAL) return;
  let x = null; try { x = lastPay(); } catch { /* no storage: payWithNoir stops before it asks the wallet */ }
  $('pay-last').hidden = !x; if (!x) { watching = ''; return; }
  $('pay-last-what').textContent = `${x.zec} ZEC to 1Click's address ${x.deposit}, for ${x.amount} USDT to ${x.to}. Asked ${String(x.at).slice(0, 16).replace('T', ' ')} UTC.`;
  const m = $('pay-last-msg'); m.className = `msg${x.state === 'sent' ? '' : ' warn'}`;
  if (x.state === 'sent') m.replaceChildren('Sent: ', link(`https://cipherscan.app/tx/${x.note}`, short(String(x.note))));
  else m.textContent = `${x.state === 'unsure' ? `NoirWallet did not confirm it: ${String(x.note).replace(/\.+$/, '')}.` : 'NoirWallet was asked, and this page has no answer yet.'} The ZEC may have left all the same, and a NoirWallet window that is still open can still send it. Look at the wallet's history before you pay again.`;
  if (watching !== x.deposit) watchLast(x.deposit);
}
async function watchLast(deposit) {
  watching = deposit; const box = $('pay-status'); box.dataset.deposit = deposit; box.textContent = 'Asking 1Click...';
  for (let i = 0; i < 540 && watching === deposit; i++) { // 90 minutes, a reload starts again
    const st = await liveStatus(box);
    if (ENDS.includes(st)) { const x = lastPay(); if (x?.deposit === deposit) writePay({ ...x, end: st }); return; }
    await sleep(10000);
  }
}
async function payWithNoir() {
  if (!LOCAL || !pay) return; // never on a public host
  const p = pay; const btn = $('pay-send'); const say = (t, k) => showMsg('pay-msg', t, k);
  const form = [...document.querySelectorAll('#pay-form input, #pay-form textarea, #pay-form button, #pay-forget')];
  const lock = (on) => { for (const x of form) x.disabled = on; }; // the form cannot change under a payment
  const free = () => { let x; try { x = lastPay(); } catch { throw new Error('this browser lets the page store nothing, so it could not remember the payment, and a second one could follow by mistake'); } if (x && !x.end) throw new Error('the payment before this one is not finished, it is shown above the form'); };
  let q = null; let asked = null; let connected = false;
  lock(true); btn.disabled = true; btn.textContent = 'Waiting for NoirWallet...'; say('');
  try {
    if (!payInputs()) throw new Error('the slot form has changed since the practice quote, and the refund address is now a slot\'s'); // the only input that can change without a new quote
    if (!(await noirThere())) throw new Error('NoirWallet is not installed in this browser');
    free();
    if (!(await noirAccounts()).some((a) => a.ua === p.refund)) throw new Error('the refund address is not one of the accounts NoirWallet shared with this page. A refund would go to somebody else. NoirWallet offers only the active account at first: press "Edit accounts" in its window to share the other one too');
    connected = true; btn.textContent = 'Asking 1Click...';
    q = await askPay({ dry: false, ...p });
    if (BigInt(q.amountIn) * 100n > BigInt(p.amountIn) * 103n) throw new Error('the price moved more than 3 percent since the practice quote. Get a new one');
    showPay(p, q); free();
    const x = { deposit: q.depositAddress, to: p.to, amount: p.amount, zec: zecs(q.amountIn), at: new Date().toISOString(), state: 'asked' };
    try { keepPay({ ...x, spare: ' '.repeat(600) }); } catch { throw new Error('this browser has no room to write the payment down, and without that a second one could follow by mistake'); }
    asked = x; // from here on the wallet may have been asked
    btn.textContent = 'Confirm in NoirWallet...';
    // NoirWallet 2.3.0 shows four digits of the amount and cuts off the rest (0.0066276 as 0.006627). It closes the prompt after
    // 2 minutes and answers "User rejected"; if sending takes long, its provider gives up after 5 minutes: then nobody knows.
    say(`NoirWallet must show the address ${asked.deposit} and ${asked.zec} ZEC, of which it leaves out the last digits. Anything else: reject. It closes its window after 2 minutes, then nothing is sent. Once confirmed, keep this page open: sending can take a few minutes.`);
    const txid = String(await noir().sendTransaction(payRequest(asked.deposit, asked.zec)));
    writePay({ ...asked, ...(/^[0-9a-f]{64}$/i.test(txid) ? { state: 'sent', note: txid } : { state: 'unsure', note: `it answered without a transaction id (${txid.slice(0, 100)})` }) });
  } catch (e) {
    if (!asked || userSaidNo(e)) {
      if (asked && lastPay()?.deposit === asked.deposit) keepPay(null);
      say(asked ? 'NoirWallet declined. Nothing was sent.' : !connected && declined(e) ? 'NoirWallet: the connection was declined. Nothing was sent.' : `Not sent: ${e.message}.`, 'err');
      btn.disabled = false; btn.textContent = 'Pay with NoirWallet'; lock(false); return;
    }
    writePay({ ...asked, state: 'unsure', note: String(e?.message || e).slice(0, 200) }); // it answered with an error: the ZEC may have left all the same
  }
  lock(false); dropPay(); showLast(); $('pay-last').scrollIntoView({ block: 'nearest' }); // one quote, one payment
}
async function refundFromNoir() {
  const btn = $('pay-noir');
  showMsg('pay-noir-msg', '');
  if (!(await noirThere())) { const m = $('pay-noir-msg'); m.className = 'msg'; m.replaceChildren('NoirWallet is not installed in this browser: ', noirLink(), '. You can also paste a u1 address.'); return; }
  btn.disabled = true; btn.textContent = 'Waiting for NoirWallet...';
  try {
    // Not the slot's address, and not the active account's if there is another: that is the one a slot was most likely made with.
    const list = await noirAccounts(); const slotUa = checkUa($('ua').value).ua;
    const others = list.filter((a) => !linked(a.ua, OURS.ua) && !(slotUa && linked(a.ua, slotUa)));
    const pick = others.find((a) => a !== list[0]) || others[0] || list[0];
    $('pay-refund').value = pick.ua; dropPay(); payInputs();
    if (pick !== list[0]) showMsg('pay-noir-msg', `Filled from NoirWallet${pick.label ? `, account "${pick.label}"` : ''}.`);
    else showMsg('pay-noir-msg', "This is your active account, the only one NoirWallet shared that fits. If you made a slot with it, do not use it here: add a second account in NoirWallet, press this button again and share both (\"Edit accounts\" in NoirWallet's window).", 'warn');
  } catch (e) {
    showMsg('pay-noir-msg', declined(e) ? 'NoirWallet: the connection was declined. Nothing was shared.' : `NoirWallet did not give an address: ${e.message}`, 'err');
  } finally {
    btn.disabled = false; btn.textContent = 'Take it from NoirWallet';
  }
}

// ---------- send (localhost only) ----------
// EIP-1193: window.ethereum. NoirWallet's extension sets it too (a router named "Noir Wallet", rdns com.zknoir,
// also announced by EIP-6963), on https and http://localhost pages.
const BSC = { chainId: '0x38', chainName: 'BNB Smart Chain', nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: [RPC], blockExplorerUrls: ['https://bscscan.com'] };
async function bscAccount(eth) {
  const [account] = await eth.request({ method: 'eth_requestAccounts' });
  if (!account) throw new Error('the wallet shared no account');
  if ((await eth.request({ method: 'eth_chainId' })) !== BSC.chainId) {
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: BSC.chainId }] }); } catch (e) {
      if (e?.code !== 4902 && !/unrecognized|not added|unknown chain/i.test(String(e?.message))) throw e;
      await eth.request({ method: 'wallet_addEthereumChain', params: [BSC] });
    }
    await requireBsc(eth); // adding a chain does not necessarily select it
  }
  return account;
}
async function requireBsc(eth) {
  if (await eth.request({ method: 'eth_chainId' }) !== BSC.chainId) throw new Error('select BNB Chain in your wallet and try again');
}
async function sendWithWallet(s, coin, amount) {
  if (!LOCAL || !stillCurrent(s)) return;
  const btn = $('send-btn');
  const showing = () => btn === $('send-btn') && stillCurrent(s);
  const say = (t, k) => { if (showing()) showMsg('send-msg', t, k); };
  const eth = window.ethereum;
  if (!eth?.request) { say('No browser wallet found (window.ethereum). Install one, for example NoirWallet or MetaMask, and reload.', 'err'); return; }
  btn.disabled = true; btn.textContent = 'Waiting for your wallet...'; let asked = false;
  try {
    const account = await bscAccount(eth);
    if (!showing()) return;
    btn.textContent = 'Reading the slot...';
    const h = await holdings(s.slot);
    if (!showing()) return;
    if (h[coin] !== amount) throw new Error(`the ${coin} balance changed. Check the forwarding quote again`);
    btn.textContent = 'Asking 1Click...';
    const { q, sim, refused } = await askUntilFair(s, coin, h[coin], { from: account }, { connectedWallets: [account.toLowerCase()], onRefused: () => { btn.textContent = 'Too expensive, asking again...'; } });
    if (!showing()) return;
    if (q.amount !== amount) throw new Error('the quoted amount changed. Check the forwarding quote again');
    showForward(s, coin, h[coin], false, q, sim, [['From', account], ...askedAgain(refused)]);
    if (!sim.ok) throw new Error(`the contract refuses this quote${sim.name ? ` (${sim.name})` : ''}, nothing was sent`);
    await requireBsc(eth);
    if (!showing()) return;
    btn.textContent = 'Confirm in your wallet...'; asked = true;
    const hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from: account, to: FACTORY, data: sim.data, value: '0x0' }] });
    if (!showing()) return;
    const m = $('send-msg'); m.className = 'msg';
    m.replaceChildren('Sent: ', link(`https://bscscan.com/tx/${hash}`, short(hash)), '. Waiting for BNB Chain and 1Click...');
    follow(eth, hash, q.depositAddress, coin);
  } catch (e) {
    const text = String(e?.message || e);
    if (userSaidNo(e)) asked = false;
    say(userSaidNo(e) ? 'Your wallet declined. Nothing was sent.' : asked ? `Your wallet reported an error: ${text}. Look at its history before you try again.` : `Not sent: ${text}`, 'err');
  } finally {
    btn.disabled = asked; btn.textContent = 'Send with my wallet';
  }
}
// The receipt, then 1Click's status for the deposit address until it ends (at most an hour). The receipt comes from the
// wallet's own node: publicnode answers 403 ("archive request") for transactions it does not hold.
async function follow(eth, hash, deposit, coin) {
  const box = $('send-status'); box.dataset.deposit = deposit; box.dataset.coin = coin; box.hidden = false;
  let mined = false;
  for (let i = 0; i < 360; i++) {
    if (!mined) {
      const r = await eth.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null);
      if (r) {
        mined = true;
        const m = $('send-msg');
        m.replaceChildren(r.status === '0x1' ? 'Mined in block ' : 'Reverted in block ', `${blockNo(r.blockNumber)}: `, link(`https://bscscan.com/tx/${hash}`, short(hash)));
        if (r.status !== '0x1') { m.className = 'msg err'; box.hidden = true; return; }
      }
    }
    const st = await liveStatus(box);
    if (['SUCCESS', 'REFUNDED', 'FAILED'].includes(st)) return;
    await sleep(10000);
  }
}

// ---------- wiring ----------
function copy(btn) {
  const text = $(btn.dataset.copy).textContent, label = btn.textContent;
  const done = () => { btn.disabled = true; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = label; btn.disabled = false; }, 1500); };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => select(btn));
  else select(btn);
}
function select(btn) {
  const r = document.createRange(); r.selectNodeContents($(btn.dataset.copy));
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  btn.textContent = 'Selected, press copy';
}

// Public page only. Reuse the receiver's amount rules, without asking for a quote or a wallet.
function setupPractice() {
  const start = $('practice-start'), card = $('practice-card'), line = $('practice-line');
  const amount = $('once-amount'), coin = $('once-coin');
  let untouched = true;
  function show() {
    untouched = false;
    if (card.hidden) return;
    try {
      const bill = invoice(coin.value, amount.value.trim().replace(',', '.'));
      line.textContent = bill.text + ' ' + bill.coin;
      line.classList.remove('invalid');
    } catch (e) {
      line.textContent = e.message;
      line.classList.add('invalid');
    }
  }
  amount.addEventListener('input', show);
  coin.addEventListener('change', show);
  // Preserve earlier edits and any pending or completed preview, including its rounding example.
  for (const id of ['once-sample', 'once-preview']) $(id).addEventListener('click', () => { untouched = false; });
  start.hidden = false;
  $('replay-start').classList.add('ghost');
  start.addEventListener('click', () => {
    if (untouched && amount.value === amount.defaultValue && coin.value === 'USDT') amount.value = '5';
    card.hidden = false;
    show();
    $('invoice-title').textContent = 'Practice invoice';
    $('once-sample').textContent = 'Preview swap costs';
    $('once-intro').textContent = 'Edit the amount or coin here. “Preview swap costs” sends them and our example addresses to 1Click.';
    location.hash = 'receive';
    $('invoice-title').focus({ preventScroll: true });
    $('receive').scrollIntoView();
  });
}

// Redraws one past invoice from the text in index.html. Asks no wallet, node or swap service.
function setupReplay() {
  const stage = $('replay-stage'), toggle = $('replay-toggle'), wallet = $('replay-wallet');
  const secs = [0, 7, 8, 9, 8, 8], END = secs.length; // 40 seconds in five steps, then the summary
  const after = { 2: 0, 3: 15, 4: 111 }; // block times, in seconds after the payment at 23:47:12 UTC
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let step = 0, spent = 0, last = 0, timer = 0;
  const draw = () => {
    if (stage.dataset.step !== String(step)) stage.dataset.step = step;
    for (const b of stage.querySelectorAll('[data-go]')) {
      const n = Number(b.dataset.go);
      if (n === step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      b.style.setProperty('--done', n < step || (n === step && !timer) ? 1 : n > step ? 0 : Math.min(spent / secs[n], 1));
    }
    if (step in after) { // the clock runs through the waiting time in two seconds
      const from = after[step - 1] ?? after[step], part = timer ? Math.min(spent / 2, 1) : 1;
      $('replay-clock').textContent = 'Dec 28, ' + new Date(Date.UTC(2026, 11, 28, 23, 47, 12 + Math.round(from + (after[step] - from) * part))).toISOString().slice(11, 19) + ' UTC';
    }
    toggle.textContent = timer ? 'Pause' : step === END ? 'Replay' : 'Play';
    const next = $('replay-next'), focused = document.activeElement === next;
    next.hidden = step === END; if (next.hidden && focused) toggle.focus();
  };
  // The summary is taller than the steps. Bring the stage back when it starts or shrinks.
  const see = () => stage.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' });
  const go = (n) => { clearInterval(timer); timer = 0; step = n; spent = 0; draw(); };
  const play = () => {
    if (!step || step === END) { step = 1; spent = 0; }
    clearInterval(timer); last = Date.now();
    timer = setInterval(() => {
      const now = Date.now(); spent += Math.min(now - last, 400) / 1000; last = now;
      if (spent < secs[step]) draw(); else if (step + 1 === END) go(END); else { step++; spent = 0; draw(); }
    }, 100);
    draw();
  };
  $('replay-start').addEventListener('click', () => {
    // The download keeps its existing assets. Its caption links to the picture on the web.
    if (!LOCAL && wallet.hidden) { wallet.src = 'invoice-credit.png?v=2'; wallet.hidden = false; }
    go(1); if (!still()) play();
    see();
  });
  toggle.addEventListener('click', () => {
    if (timer) { clearInterval(timer); timer = 0; draw(); return; }
    const again = step === END; play(); if (again) see();
  });
  $('replay-back').addEventListener('click', () => { const end = step === END; go(step - 1); if (end) see(); if (!step) $('replay-start').focus(); });
  $('replay-next').addEventListener('click', () => go(step + 1));
  stage.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) go(Number(b.dataset.go)); else if (timer && e.target.closest('a')) toggle.click();
  });
}

// Keep links to the earlier single page working. Only these public anchors can move.
function followEarlierLink() {
  const hash = location.hash;
  if (/^#(once-help|run|one-line)$/.test(hash)) location.replace('setup.html' + hash);
  else if (/^#(verify-shop|manual-invoice|paid-example|trail-label|rounding|verify-receipt|try-ours|recording|clip)$/.test(hash)) location.replace('checks.html' + hash);
  else if (hash === '#other-shop') location.replace('#report');
}

function init() {
  if ($('shop-form')) return setupShop({ $, el, link, local:LOCAL, rpc, slotOf, askQuote, toQuote, simulate, bscAccount, noirPair, status:readStatus });
  if ($('verify-shop')) {
    setupShopReceipt({ $, rpc, status:readStatus });
    const manual = $('manual-invoice');
    const reveal = () => {
      if (manual && ['#verify-shop','#manual-invoice'].includes(location.hash)) manual.open = true;
    };
    reveal();
    window.addEventListener('hashchange', reveal);
  }
  if ($('try-ours')) $('try-ours').addEventListener('click', tryOurs);
  if ($('verify-auto')) {
    if (!LOCAL) {
      followEarlierLink();
      window.addEventListener('hashchange', followEarlierLink);
    }
    // When a local receiver is running, keep the invoice and its watch status first.
    if (LOCAL) {
      $('live-demo').before($('replay')); $('live-demo').before($('verify'));
      $('page-head').append($('not-ready')); // the warning stays above the invoice
    }
    setupReplay();
    setupShopReceipt({ $, rpc, status:readStatus }, AUTO);
    if ($('verify-outside')) setupShopReceipt({ $, rpc, status:readStatus }, OUTSIDE);
    const watch=$('auto-watch'), film=$('auto-film'), movie=$('invoice-movie');
    // Keep the downloadable receiver self-contained. No media request on page load.
    if (watch && film && movie && location.origin==='https://nobosslab.com') {
      watch.setAttribute('aria-controls',film.id);
      watch.setAttribute('aria-expanded','false');
      watch.addEventListener('click', event=>{
        if(event.metaKey || event.shiftKey || event.ctrlKey || event.altKey || event.button!==0) return;
        event.preventDefault();
        if (film.hidden) {
          film.hidden=false;
          watch.textContent='Close the film';
          watch.setAttribute('aria-expanded','true');
          if (!movie.src) movie.src=watch.href;
          watch.scrollIntoView({block:'start'});
          movie.play().catch(()=>{ /* The browser may require its own play control. */ });
        } else {
          movie.pause();
          film.hidden=true;
          watch.textContent='Watch the receipt · 28 s';
          watch.setAttribute('aria-expanded','false');
        }
      });
      $('verify-auto').addEventListener('click',()=>{ if(!film.hidden) watch.click(); });
    }
  }
  if ($('verify-receipt')) setupReceipt({ $, rpc, slotOf, status:readStatus });
  for (const b of document.querySelectorAll('button.copy')) b.addEventListener('click', () => copy(b));
  for (const box of document.querySelectorAll('.status[data-deposit]')) liveStatus(box);
  if ($('source-state')) { sourceState(); ourSlot(); } // proof.html
  if (!$('slot-form')) return;
  clearInvoice = setupReceiver({ $, el, getSlot: () => stillCurrent(current) ? current : null,
    computeSlot, copy, askQuote, liveStatus, link, short });
  if (!LOCAL) setupPractice();
  $('live-btn').addEventListener('click', startLive); $('live-forward').addEventListener('click', forwardOurs);
  if (LOCAL) $('live-btn').hidden = true; // our server answers the public page only
  else { askServer().then(showButton, showButton); setInterval(() => { if (watch) showRun(); }, 1000); }
  $('slot-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('slot-btn').hidden) $('once-preview').click();
    else computeSlot();
  });
  $('noir-btn').addEventListener('click', fillFromNoir);
  $('noir-backup-btn').addEventListener('click', backupFromNoir);
  $('quote-form').addEventListener('submit', (e) => { e.preventDefault(); dryQuote(); });
  $('fwd-btn').addEventListener('click', forwardNow);
  $('ua').addEventListener('input', () => { dropSlot(); const u = checkUa($('ua').value); showMsg('ua-msg', $('ua').value.trim() && u.err ? u.err : '', 'err'); });
  $('backup').addEventListener('input', () => {
    dropSlot();
    const b = checkBackup($('backup').value);
    if ($('slot-btn').hidden && b.backup === ZERO) b.err = 'A controlled backup is required for an invoice.';
    showMsg('backup-msg', b.err || b.note || b.warn, b.err ? 'err' : b.note ? '' : 'warn');
    noirBackupNote('');
  });
  $('pay-form').addEventListener('submit', (e) => { e.preventDefault(); payQuote(); });
  $('pay-noir').addEventListener('click', refundFromNoir);
  $('pay-example').addEventListener('click', () => payQuote(true));
  for (const id of ['pay-to', 'pay-amount', 'pay-refund']) $(id).addEventListener('input', () => { dropPay(); showMsg(`${id}-msg`, ''); });
  $('pay-forget').addEventListener('click', () => { keepPay(null); showLast(); });
  showLast(); window.addEventListener('storage', showLast); // paid in another tab
  if (!$('slot-btn').hidden) showMsg('backup-msg', checkBackup('').note, '');
  if (LOCAL) {
    $('shop-start').hidden = location.hostname !== 'localhost';
    if (!$('shop-start').hidden) $('shop-start').replaceChildren(link('shop.html','Open my invoice'), ' · ', link('setup.html#once-help','Setup and automatic option'));
    $('live-title').textContent = 'Your local wallet';
    $('mode').textContent = 'On this computer you can send from your own wallet after it asks you to confirm.';
    $('live-demo').setAttribute('data-local', '1');
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
