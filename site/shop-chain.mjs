// Manual invoices use a fresh, unopened slot and exactly one token transfer. If someone
// opens it first, stop. A matching balance could now come from a different payment.
import { userSaidNo } from './shop-state.mjs';
import { ASSET, FACTORY, TOKEN, TRANSFER, ZEC, isAccount, isHash, need, payment, quantity, receipt, same } from './records.mjs';

const hex = n => '0x' + n.toString(16);
const padded = a => a.slice(2).toLowerCase().padStart(64,'0');
const noRepeat = ' Do not ask for a second payment.';
export const LEFT = ' To move what is there, see “Money still in the slot” below.';

// Only connection and read requests use this timer. A transaction needs the persistent journal.
export async function walletRead(promise) {
  let timeout;
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{
      timeout = setTimeout(()=>reject(Error('The wallet did not respond. Check its connection prompt, then try this check again.')),60000);
    })]);
  } finally { clearTimeout(timeout); }
}

export function checkAnswer(bill, result, dry) {
  const r = result?.quoteRequest, q = result?.quote;
  need(r && q && r.dry === dry && r.swapType === 'EXACT_INPUT' && r.slippageTolerance === 200 &&
    r.originAsset === ASSET[bill.coin] && r.destinationAsset === ZEC && r.amount === bill.amount &&
    r.depositType === 'ORIGIN_CHAIN' && r.recipientType === 'DESTINATION_CHAIN' &&
    r.refundType === 'ORIGIN_CHAIN' && same(r.refundTo,bill.slot) && r.recipient === bill.ua &&
    (!r.appFees || (Array.isArray(r.appFees) && !r.appFees.length)) && q.amountIn === bill.amount,
    'The quote differs from this invoice. Check the addresses and request a new quote.');
  if (!dry) need(isAccount(q.depositAddress) && !same(q.depositAddress,bill.slot) && !q.depositMemo &&
    /^ed25519:[1-9A-HJ-NP-Za-km-z]+$/.test(result.signature), 'Missing signed deposit. Leave the money in the slot and check again.');
}

export function shopChain({ rpc, slotOf, askQuote, toQuote, simulate, terms, wallet, gasLimit, price, now = Date.now }) {
  const head = async () => {
    const [chain,block] = await Promise.all([rpc('eth_chainId',[]),rpc('eth_blockNumber',[])]);
    need(quantity(chain) === 56n, 'Select BNB Smart Chain mainnet (56).');
    return quantity(block);
  };
  async function balance(bill, block = 'latest') {
    const data = '0x70a08231' + padded(bill.slot);
    const word = await rpc('eth_call',[{ to:TOKEN[bill.coin],data },block]);
    need(isHash(word), 'Could not read the token balance. Check the slot on BscScan.');
    return BigInt(word);
  }
  async function unopened(bill, amount, block) {
    const [slot, code, held, latest] = await Promise.all([slotOf(bill.ua,bill.backup),
      rpc('eth_getCode',[bill.slot,'latest']), balance(bill,hex(block)), balance(bill)]);
    need(same(slot,bill.slot), 'Slot mismatch. Do not use this address.');
    need(typeof code==='string' && /^0x([0-9a-f]{2})*$/i.test(code), 'Could not check the slot. Try again when the chain node responds.');
    need(code === '0x', 'This slot has already been opened. Check outgoing transfers and any swap. For a new order use fresh addresses.' + noRepeat);
    if (!amount) need(held === 0n && latest === 0n, 'This slot already has a balance. Check the transfer. Choose a fresh address for a new invoice.');
    else {
      need(latest > 0n, 'No balance yet. Ask for the payment hash and check the network and token.' + noRepeat);
      need(latest === amount, 'The slot holds ' + (latest < amount ? 'less' : 'more') + ' than this invoice. Check transfers and fees. Do not top up or pay again.' + LEFT);
      need(held === amount, 'Wait for five blocks and check again.' + noRepeat);
    }
  }
  async function gasCheck(bill, connect) {
    const eth = wallet();
    need(eth?.request, 'Open the local link in a browser with a BNB wallet.');
    const gas = connect ? await walletRead(connect(eth)) : bill.gas;
    need(isAccount(gas) && !same(gas,bill.slot), 'Check your BNB gas account.');
    const [funds,rate,mined,pending] = await Promise.all([rpc('eth_getBalance',[gas,'pending']),rpc('eth_gasPrice',[]),
      rpc('eth_getTransactionCount',[gas,'latest']),rpc('eth_getTransactionCount',[gas,'pending'])]);
    need(quantity(funds) >= gasLimit * price, 'Your existing gas wallet needs 0.00009 BNB on network 56. Fund that wallet, never the invoice slot.');
    need(quantity(rate) <= price, 'Gas exceeds 0.1 gwei. Wait for a lower price and check again.');
    need(quantity(mined) === quantity(pending), 'Your wallet has a pending transaction. Check it before continuing.');
    const [accounts,id] = await walletRead(Promise.all([eth.request({method:'eth_accounts'}),eth.request({method:'eth_chainId'})]));
    need(wallet() === eth && same(accounts?.[0],gas) && quantity(id) === 56n,
      'Reconnect the same wallet on BNB Smart Chain (56). Check its address against this invoice.');
    return { gas, eth };
  }
  async function quote(bill, dry, connectedWallets) {
    const reply = await askQuote({ s:bill, dry, coin:bill.coin, amount:BigInt(bill.amount), connectedWallets });
    checkAnswer(bill,reply,dry);
    return { reply, cost:terms(bill,reply.quote) };
  }
  async function create(bill, connect) {
    const block = await head();
    await unopened(bill,0n,block);
    const { gas } = await gasCheck(bill,connect);
    const { cost } = await quote(bill,true,[]);
    return { bill:{...bill, gas}, cost };
  }
  async function fresh(bill) {
    const block = await head();
    await Promise.all([unopened(bill,0n,block),gasCheck(bill)]);
    return { ...bill, start:String(block), created:now() };
  }
  // Old log ranges may be unavailable. A receipt hash works even if the shop was offline for days.
  async function lookup(bill, block) {
    const start = BigInt(bill.start);
    const from = block - start > 1000n ? block - 999n : start + 1n;
    let logs;
    try {
      logs = await rpc('eth_getLogs',[{ address:TOKEN[bill.coin], topics:[TRANSFER,null,'0x'+padded(bill.slot)],
        fromBlock:hex(from), toBlock:hex(block) }]);
    } catch { /* continue with the payer's receipt */ }
    need(Array.isArray(logs) && logs.length === 1 && isHash(logs[0].transactionHash),
      'Paste the customer’s transfer hash from BscScan. Automatic lookup covers only the last 1,000 blocks.' + noRepeat);
    return logs[0].transactionHash;
  }
  async function identify(bill, hash) {
    const block = await head();
    need(block > BigInt(bill.start) + 5n, 'Wait for five blocks after payment and check again.');
    await unopened(bill,BigInt(bill.amount),block - 5n);
    const id = hash || await lookup(bill,block - 5n);
    const r = await receipt(rpc,id);
    need(r, 'No mined receipt yet. Check the transaction hash in BscScan and wait.' + noRepeat);
    return payment(r,bill,id,block);
  }
  function timely(q) {
    need(Math.abs(now() - Date.parse(q.timestamp)) <= 120000 && Date.parse(q.deadline) > now() + 900000,
      'The quote is stale or the clock is wrong. Check again for a new price.');
  }
  async function simulateForward(bill, q) {
    timely(q);
    const sim = await simulate(bill,bill.coin,q,{ from:bill.gas, gas:hex(gasLimit), gasPrice:hex(price) });
    need(sim.ok, 'Forward refused. ' + sim.text + ' Check the slot and get a new quote.' + noRepeat);
    timely(q);
    return sim.data;
  }
  async function review(bill, hash, connect, savePayment) {
    const { paidHash,payer } = await identify(bill,bill.payment?.paidHash || hash);
    if (bill.payment) need(same(payer,bill.payment.payer), 'The payer changed. Check the original receipt.');
    else if (savePayment) bill = await savePayment(bill,{paidHash,payer});
    // Reconnect only on the operator's click after reopening a saved invoice.
    const { gas } = await gasCheck(bill,connect);
    need(same(gas,bill.gas), 'Use the same gas wallet you checked at setup.');
    const { reply,cost } = await quote(bill,false,[payer]);
    const q = toQuote(reply);
    const data = await simulateForward(bill,q);
    return { bill, q, data, cost, attempt:{ paidHash,payer,deposit:q.depositAddress,quoted:String(q.amountOut),minimum:String(q.minAmountOut) } };
  }
  // The wallet never answered and shows nothing. The payment must be whole, the slot unopened and no transaction pending.
  async function unsent(bill, connect) {
    const { payer } = await identify(bill,bill.attempt.paidHash);
    need(same(payer,bill.attempt.payer), 'The payer changed. Check the original receipt.');
    const { gas } = await gasCheck(bill,connect);
    need(same(gas,bill.gas), 'Use the same gas wallet you checked at setup.');
  }
  async function approve(journal, review, late = () => {}) {
    const { bill, q, data, attempt } = review;
    const match = await identify(bill,attempt.paidHash);
    need(same(match.payer,attempt.payer), 'The payer changed. Check the receipt again.');
    need(await simulateForward(bill,q) === data, 'The forward changed. Check the invoice again.');
    const {eth} = await gasCheck(bill);
    timely(q);
    const tx = { from:bill.gas, to:FACTORY, data, chainId:'0x38', value:'0x0', gas:hex(gasLimit), gasPrice:hex(price) };
    return journal.send(bill,attempt,async () => {
      // Timing out cannot cancel a wallet prompt. The saved attempt stays locked for reconciliation.
      let timeout;
      try {
        const asked = eth.request({method:'eth_sendTransaction',params:[tx]});
        return await Promise.race([asked,new Promise(resolve => { timeout = setTimeout(()=>{
          resolve(null);
          // A hardware wallet can take longer. Its answer still counts while this page is open.
          asked.then(hash => late(hash), e => { if (userSaidNo(e)) late(null); });
        },90000); })]);
      } finally { clearTimeout(timeout); }
    });
  }
  return { create, fresh, review, approve, unsent };
}
