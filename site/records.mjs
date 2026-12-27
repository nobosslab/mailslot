// Public mainnet identifiers shared by the shop and the read-only receipt check.
export const FACTORY = '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7'; // v2, Dec 22. v1 was 0xb78c046421307cb799e809eaa98ef7708bb801d1
export const ZERO = '0x0000000000000000000000000000000000000000';
export const OURS = { ua: 'u17qjvajj92xxqpysr5z0prngalesetqe9mw8yc8zgphsxc3fulmemqqtndw337cuwdckuke8gtpwj6pz8lsrjymmywjvwtwvlguwkm2f850k5r77xjlm74vegmmv6mdasqgdmvcv0jx93u7mc4sngy04787z067f86h99sqhhyc4z7ztf', backup: '0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6', slot: '0x228Ad8306884C4fE019DcAb68827F283B8909672' };
export const TOKEN = { USDT: '0x55d398326f99059fF775485246999027B3197955', USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' };
export const ASSET = { USDT: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near', USDC: 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near', BNB: 'nep141:bnb.omdep.near' };
export const ZEC = 'nep141:zec.omft.near';

// Transfer(address,address,uint256) and the v2 Forwarded event in src/Mailslot.sol.
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const FORWARDED = '0x145472c7ea2f1a827b5205d5f2f681eb11c0055b770a1c4e5add51ac863d4527';
export const isHash = h => typeof h === 'string' && /^0x[0-9a-f]{64}$/i.test(h);
export const isAccount = a => typeof a === 'string' && /^0x[0-9a-f]{40}$/i.test(a) && a !== ZERO;
export const same = (a,b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
export function need(ok, reason) { if (!ok) throw Error(reason); }
const hex = s => typeof s === 'string' && /^0x[0-9a-f]+$/i.test(s);
export function quantity(s) {
  need(hex(s), 'The node did not return a valid number. Check again.');
  return BigInt(s);
}
export function checkReceipt(r, hash) {
  need(r && isHash(hash) && same(r.transactionHash, hash) && isHash(r.blockHash) &&
    hex(r.blockNumber) && hex(r.transactionIndex) && Array.isArray(r.logs), 'Cannot match this receipt to a mined transaction.');
  need(r.status === '0x1', r.status === '0x0' ? 'Transaction reverted. Check the slot and gas spent.' : 'Unknown transaction result.');
}
function account(word) {
  need(/^0x0{24}[0-9a-f]{40}$/i.test(word), 'Invalid event address.');
  return '0x' + word.slice(-40).toLowerCase();
}
function events(r, address, selector, words) {
  return r.logs.filter(l => same(l?.address,address) && same(l.topics?.[0], selector)).map(l => {
    need(l.removed === false && same(l.transactionHash,r.transactionHash) && same(l.blockHash,r.blockHash) &&
      l.blockNumber === r.blockNumber && l.transactionIndex === r.transactionIndex && hex(l.logIndex) &&
      Array.isArray(l.topics) && l.topics.length === 3 && hex(l.data) && l.data.length === 2 + 64 * words,
      'Event does not belong to this receipt or is incomplete.');
    return { a:account(l.topics[1]), b:account(l.topics[2]), values:l.data.slice(2).match(/.{64}/g).map(s => String(BigInt('0x'+s))) };
  });
}
function movement(r, coin, to, amount) {
  const transfers = events(r,TOKEN[coin],TRANSFER,1).filter(t => same(t.b,to));
  need(transfers.length === 1 && isAccount(transfers[0].a) && !same(transfers[0].a,to),
    'Expected one ' + coin + ' transfer to this address. Check the sender, token and network on BscScan.');
  if (transfers[0].values[0] !== amount)
    throw Object.assign(Error('The transfer amount does not match the invoice.'), {code:'TRANSFER_AMOUNT'});
  return transfers[0].a;
}
export function payment(r, bill, hash, head) {
  checkReceipt(r,hash);
  const block = quantity(r.blockNumber);
  need(block > BigInt(bill.start), 'This transfer was made before the invoice. Check the payment hash.');
  need(head >= block + 5n, 'Wait for five blocks after payment and check again.');
  return { payer:movement(r,bill.coin,bill.slot,bill.amount), paidHash:hash, block };
}
export function forwarded(r, { hash, slot, coin, amount, gas, attempt }) {
  checkReceipt(r,hash);
  need(same(r.from, gas) && same(r.to, FACTORY), 'Wrong gas account or factory on the forward.');
  const rows = events(r,slot,FORWARDED,3);
  const event = rows[0], { deposit, quoted, minimum } = attempt;
  need(rows.length === 1 && same(event.a,TOKEN[coin]) && isAccount(deposit) && same(event.b,deposit) &&
    event.values[0] === amount && event.values[1] === quoted && event.values[2] === minimum &&
    BigInt(minimum) > 0n && BigInt(minimum) <= BigInt(quoted), 'The slot event does not match the reviewed forward.');
  need(same(movement(r,coin,deposit,amount),slot), 'The deposit transfer did not come from this slot.');
  return { deposit, block:quantity(r.blockNumber) };
}

// The usual public node rejects historical receipts. Read them from a chain-56 node that serves them.
export const RECEIPTS = 'https://bsc-dataseed.bnbchain.org';
export async function receipt(rpc, hash) {
  need(isHash(hash), 'Use the transaction hash from BscScan, starting with 0x and 64 hex digits.');
  const [chain,r] = await Promise.all([rpc('eth_chainId',[],RECEIPTS), rpc('eth_getTransactionReceipt',[hash],RECEIPTS)]);
  need(quantity(chain) === 56n, 'The receipt service is not on BNB Smart Chain.');
  return r;
}

export function matchSwap(s, bill) {
  const {attempt,coin,hash,ua,slot,amount} = bill;
  const req = s?.quoteResponse?.quoteRequest, q = s?.quoteResponse?.quote, d = s?.swapDetails;
  need(req && q && d && same(q.depositAddress,attempt.deposit) && req.dry === false && req.swapType === 'EXACT_INPUT' &&
    req.originAsset === ASSET[coin] && req.destinationAsset === ZEC && req.recipient === ua && same(req.refundTo,slot) &&
    req.amount === amount && q.amountIn === amount && q.amountOut === attempt.quoted && q.minAmountOut === attempt.minimum &&
    d.depositedAmount === amount && d.originChainTxHashes?.some(t => same(t.hash,hash)),
    'The swap report does not yet match the forward. Check the deposit with 1Click.');
  if (s.status === 'SUCCESS') {
    need(/^\d+$/.test(d.amountOut) && BigInt(d.amountOut) >= BigInt(attempt.minimum) &&
      d.destinationChainTxHashes?.length === 1 && /^[0-9a-f]{64}$/i.test(d.destinationChainTxHashes[0]?.hash),
      'Incomplete Zcash payout report. Check your wallet and contact 1Click.');
    return { zcash:d.destinationChainTxHashes[0].hash, amount:d.amountOut };
  }
  return {};
}
